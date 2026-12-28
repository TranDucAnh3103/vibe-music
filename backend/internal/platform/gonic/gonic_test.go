package gonic

import (
	"bytes"
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/config"
	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

func TestDoSanitizedNeverLeaksSubsonicCredentials(t *testing.T) {
	client := NewClient(config.Config{
		GonicBaseURL:  "http://127.0.0.1:1", // Closed port triggers dial error containing *url.Error
		GonicUser:     "svc-user-secret",
		GonicPassword: "svc-password-secret",
	})

	var logBuf bytes.Buffer
	log := slog.New(slog.NewJSONHandler(&logBuf, nil))

	_, err := client.OpenStream(context.Background(), ports.StreamRequest{TrackID: "track-99"})
	if err == nil {
		t.Fatal("expected dial error from closed port")
	}
	log.Error("stream failed", slog.String("error", err.Error()))

	combined := err.Error() + " " + logBuf.String()
	for _, forbidden := range []string{"u=", "t=", "s=", "p=", "svc-user-secret", "svc-password-secret"} {
		if strings.Contains(combined, forbidden) {
			t.Fatalf("leaked credential substring %q in error/log: %s", forbidden, combined)
		}
	}
}

func TestStreamProxyRangeHeadersStrippingAndStatusCodes(t *testing.T) {
	payload := []byte("0123456789abcdef")
	mockGonic := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if q.Get("v") != "1.16.1" || q.Get("format") != "raw" || q.Get("t") == "" || q.Get("s") == "" {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		w.Header().Set("Server", "gonic-secret-banner")
		w.Header().Add("Set-Cookie", "gonic_internal=1")
		w.Header().Set("Accept-Ranges", "bytes")
		w.Header().Set("Content-Type", "audio/flac")
		w.Header().Set("ETag", `"abc"`)

		switch r.Header.Get("Range") {
		case "bytes=0-3":
			w.Header().Set("Content-Range", "bytes 0-3/16")
			w.Header().Set("Content-Length", "4")
			w.WriteHeader(http.StatusPartialContent)
			if r.Method != http.MethodHead {
				_, _ = w.Write(payload[:4])
			}
		case "bytes=999-":
			w.Header().Set("Content-Range", "bytes */16")
			w.WriteHeader(http.StatusRequestedRangeNotSatisfiable)
		default:
			// Simulate transcode cache-miss returning 200 OK
			w.Header().Set("Content-Length", strconv.Itoa(len(payload)))
			w.WriteHeader(http.StatusOK)
			if r.Method != http.MethodHead {
				_, _ = w.Write(payload)
			}
		}
	}))
	defer mockGonic.Close()

	client := NewClient(config.Config{
		GonicBaseURL:  mockGonic.URL,
		GonicUser:     "svc",
		GonicPassword: "pw",
	})
	proxy := NewStreamProxy(StreamProxyConfig{
		Port:       client,
		MaxGlobal:  4,
		MaxPerUser: 2,
	})

	// 1. 206 Partial Content + header stripping + X-Accel-Buffering: no
	req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/v1/stream/t1", nil)
	req.SetPathValue("trackID", "t1")
	req.Header.Set("Range", "bytes=0-3")
	rec := httptest.NewRecorder()
	proxy.ServeHTTP(rec, req)
	if rec.Code != http.StatusPartialContent {
		t.Fatalf("expected 206, got %d", rec.Code)
	}
	if rec.Body.String() != "0123" {
		t.Fatalf("expected body 0123, got %q", rec.Body.String())
	}
	if rec.Header().Get("Server") != "" || rec.Header().Get("Set-Cookie") != "" {
		t.Fatalf("expected upstream Server/Set-Cookie stripped, got %v", rec.Header())
	}
	if rec.Header().Get("X-Accel-Buffering") != "no" || rec.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatalf("missing streaming safety headers: %v", rec.Header())
	}

	// 2. HEAD probe compatibility (Safari)
	reqHead := httptest.NewRequestWithContext(context.Background(), http.MethodHead, "/api/v1/stream/t1", nil)
	reqHead.SetPathValue("trackID", "t1")
	reqHead.Header.Set("Range", "bytes=0-3")
	recHead := httptest.NewRecorder()
	proxy.ServeHTTP(recHead, reqHead)
	if recHead.Code != http.StatusPartialContent || recHead.Body.Len() != 0 {
		t.Fatalf("expected 206 empty HEAD response, got %d len=%d", recHead.Code, recHead.Body.Len())
	}

	// 3. 416 Range Not Satisfiable
	req416 := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/v1/stream/t1", nil)
	req416.SetPathValue("trackID", "t1")
	req416.Header.Set("Range", "bytes=999-")
	rec416 := httptest.NewRecorder()
	proxy.ServeHTTP(rec416, req416)
	if rec416.Code != http.StatusRequestedRangeNotSatisfiable {
		t.Fatalf("expected 416, got %d", rec416.Code)
	}

	// 4. 200 OK transcode cache-miss
	req200 := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/v1/stream/t1", nil)
	req200.SetPathValue("trackID", "t1")
	rec200 := httptest.NewRecorder()
	proxy.ServeHTTP(rec200, req200)
	if rec200.Code != http.StatusOK || rec200.Body.String() != string(payload) {
		t.Fatalf("expected 200 full payload, got %d %q", rec200.Code, rec200.Body.String())
	}
}

func TestStreamProxyCancelsUpstreamOnShutdownAndEnforcesSemaphore(t *testing.T) {
	upstreamCanceled := make(chan struct{})
	mockGonic := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "audio/mpeg")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("chunk"))
		if f, ok := w.(http.Flusher); ok {
			f.Flush()
		}
		<-r.Context().Done()
		close(upstreamCanceled)
	}))
	defer mockGonic.Close()

	streamCtx, cancelStreams := context.WithCancel(context.Background())
	var wg sync.WaitGroup
	proxy := NewStreamProxy(StreamProxyConfig{
		Port:           NewClient(config.Config{GonicBaseURL: mockGonic.URL, GonicUser: "u", GonicPassword: "p"}),
		StreamShutdown: streamCtx,
		ActiveWG:       &wg,
		MaxGlobal:      1,
		MaxPerUser:     1,
	})

	req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/v1/stream/live", nil)
	req.SetPathValue("trackID", "live")
	done := make(chan struct{})
	go func() {
		defer close(done)
		proxy.ServeHTTP(httptest.NewRecorder(), req)
	}()

	time.Sleep(50 * time.Millisecond)

	// 2nd stream should be rejected by MaxGlobal=1 semaphore.
	req2 := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/v1/stream/live2", nil)
	req2.SetPathValue("trackID", "live2")
	rec2 := httptest.NewRecorder()
	proxy.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 from stream semaphore, got %d", rec2.Code)
	}

	cancelStreams()
	select {
	case <-upstreamCanceled:
	case <-time.After(2 * time.Second):
		t.Fatal("upstream stream was not canceled on streamShutdownCtx cancel")
	}
	<-done
	wg.Wait()
}
