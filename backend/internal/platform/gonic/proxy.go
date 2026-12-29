package gonic

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

const streamChunkSize = 32 * 1024 // Fixed 32 KB buffer — zero full-audio RAM buffering (ADR-0010).

var safeStreamResponseHeaders = []string{
	"Accept-Ranges",
	"Content-Range",
	"Content-Length",
	"Content-Type",
	"ETag",
}

// StreamProxyConfig configures the backend-controlled streaming handler (ADR-0010).
type StreamProxyConfig struct {
	Port            ports.MediaStreamPort
	Logger          *slog.Logger
	StreamShutdown  context.Context
	ActiveWG        *sync.WaitGroup
	MaxGlobal       int
	MaxPerUser      int
	ChunkTimeout    time.Duration
	ExtractUserKey  func(r *http.Request) string
	ExtractTrackID  func(r *http.Request) string
	RequestIDLookup func(ctx context.Context) string
}

// StreamProxy enforces concurrency limits, strips sensitive headers, handles
// GET/HEAD + Range/If-Range + 200/206/304/416, uses 32 KB chunks with per-chunk
// ResponseController.SetWriteDeadline, and cancels upstream on disconnect or shutdown.
type StreamProxy struct {
	cfg       StreamProxyConfig
	globalSem chan struct{}

	mu      sync.Mutex
	perUser map[string]int
}

// NewStreamProxy constructs a bounded streaming HTTP handler.
func NewStreamProxy(cfg StreamProxyConfig) *StreamProxy {
	if cfg.MaxGlobal < 1 {
		cfg.MaxGlobal = 16
	}
	if cfg.MaxPerUser < 1 {
		cfg.MaxPerUser = 4
	}
	if cfg.ChunkTimeout <= 0 {
		cfg.ChunkTimeout = 30 * time.Second
	}
	if cfg.StreamShutdown == nil {
		cfg.StreamShutdown = context.Background()
	}
	return &StreamProxy{
		cfg:       cfg,
		globalSem: make(chan struct{}, cfg.MaxGlobal),
		perUser:   make(map[string]int),
	}
}

func (p *StreamProxy) acquireSlot(userKey string) bool {
	select {
	case p.globalSem <- struct{}{}:
	default:
		return false
	}

	p.mu.Lock()
	defer p.mu.Unlock()
	if p.perUser[userKey] >= p.cfg.MaxPerUser {
		<-p.globalSem
		return false
	}
	p.perUser[userKey]++
	return true
}

func (p *StreamProxy) releaseSlot(userKey string) {
	p.mu.Lock()
	if n := p.perUser[userKey]; n <= 1 {
		delete(p.perUser, userKey)
	} else {
		p.perUser[userKey] = n - 1
	}
	p.mu.Unlock()
	<-p.globalSem
}

// ServeHTTP handles GET/HEAD streaming proxy requests.
func (p *StreamProxy) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		p.writeJSONErr(w, r, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "method not allowed")
		return
	}
	if p.cfg.Port == nil {
		p.writeJSONErr(w, r, http.StatusServiceUnavailable, "MEDIA_UNAVAILABLE", "media backend not configured")
		return
	}

	trackID := ""
	if p.cfg.ExtractTrackID != nil {
		trackID = p.cfg.ExtractTrackID(r)
	} else {
		trackID = r.PathValue("trackID")
	}
	if trackID == "" {
		p.writeJSONErr(w, r, http.StatusBadRequest, "INVALID_TRACK_ID", "track id is required")
		return
	}

	userKey := "anonymous"
	if p.cfg.ExtractUserKey != nil {
		if k := p.cfg.ExtractUserKey(r); k != "" {
			userKey = k
		}
	}

	if !p.acquireSlot(userKey) {
		p.writeJSONErr(w, r, http.StatusTooManyRequests, "STREAM_LIMIT_REACHED", "too many concurrent streams")
		return
	}
	defer p.releaseSlot(userKey)

	if p.cfg.ActiveWG != nil {
		p.cfg.ActiveWG.Add(1)
		defer p.cfg.ActiveWG.Done()
	}

	// Tie upstream lifecycle to BOTH client disconnect (r.Context()) AND SIGTERM streamShutdownCtx.
	streamCtx, cancel := context.WithCancel(r.Context())
	defer cancel()
	stopShutdownWatch := context.AfterFunc(p.cfg.StreamShutdown, cancel)
	defer stopShutdownWatch()

	format, bitrate := "raw", 0
	if r.URL.Query().Get("quality") == "saver" {
		format, bitrate = "mp3", 96
	}
	upstreamResp, err := p.cfg.Port.OpenStream(streamCtx, ports.StreamRequest{
		TrackID:    trackID,
		Method:     r.Method,
		Range:      r.Header.Get("Range"),
		IfRange:    r.Header.Get("If-Range"),
		Format:     format,
		MaxBitRate: bitrate,
	})
	if errors.Is(err, ports.ErrNotFound) {
		p.writeJSONErr(w, r, http.StatusNotFound, "NOT_FOUND", "track not found")
		return
	}
	if err != nil {
		if p.cfg.Logger != nil {
			p.cfg.Logger.Error("upstream stream failed",
				slog.String("track_id", trackID),
				slog.String("error", err.Error()),
			)
		}
		p.writeJSONErr(w, r, http.StatusBadGateway, "UPSTREAM_ERROR", "failed to open audio stream")
		return
	}
	defer func() { _ = upstreamResp.Body.Close() }()

	if upstreamResp.StatusCode == http.StatusNotFound || upstreamResp.StatusCode == http.StatusGone {
		p.writeJSONErr(w, r, http.StatusNotFound, "NOT_FOUND", "track not found")
		return
	}

	switch upstreamResp.StatusCode {
	case http.StatusOK, http.StatusPartialContent, http.StatusNotModified, http.StatusRequestedRangeNotSatisfiable:
	default:
		p.writeJSONErr(w, r, http.StatusBadGateway, "UPSTREAM_ERROR", "upstream returned unexpected status")
		return
	}

	dst := w.Header()
	for _, hdr := range safeStreamResponseHeaders {
		if val := upstreamResp.Headers.Get(hdr); val != "" {
			dst.Set(hdr, val)
		}
	}
	dst.Set("X-Accel-Buffering", "no")
	dst.Set("Cache-Control", "private, no-store")
	w.WriteHeader(upstreamResp.StatusCode)

	if r.Method == http.MethodHead || upstreamResp.StatusCode == http.StatusNotModified || upstreamResp.StatusCode == http.StatusRequestedRangeNotSatisfiable {
		return
	}

	rc := http.NewResponseController(w)
	buf := make([]byte, streamChunkSize)
	for {
		if streamCtx.Err() != nil {
			return
		}
		n, readErr := upstreamResp.Body.Read(buf)
		if n > 0 {
			if err := rc.SetWriteDeadline(time.Now().Add(p.cfg.ChunkTimeout)); err != nil && !errors.Is(err, http.ErrNotSupported) {
				return
			}
			if _, writeErr := w.Write(buf[:n]); writeErr != nil {
				return
			}
			if err := rc.Flush(); err != nil && !errors.Is(err, http.ErrNotSupported) {
				return
			}
		}
		if readErr != nil {
			if readErr != io.EOF && streamCtx.Err() == nil && p.cfg.Logger != nil {
				p.cfg.Logger.Warn("stream copy ended with error", slog.String("track_id", trackID))
			}
			return
		}
	}
}

func (p *StreamProxy) writeJSONErr(w http.ResponseWriter, r *http.Request, status int, code, msg string) {
	reqID := ""
	if p.cfg.RequestIDLookup != nil {
		reqID = p.cfg.RequestIDLookup(r.Context())
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "private, no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"error": map[string]any{
			"code":       code,
			"message":    msg,
			"request_id": reqID,
			"details":    []string{},
		},
	})
}
