package importer

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

// NewEmbeddedCoverLoader serves only artwork attached to the indexed audio file.
func NewEmbeddedCoverLoader(catalog ports.MediaCatalogPort, musicRoot string) func(context.Context, string, int) (*ports.CoverArtResponse, error) {
	return embeddedCoverLoader(catalog, musicRoot, execCommandRunner{})
}

func embeddedCoverLoader(catalog ports.MediaCatalogPort, musicRoot string, runner CommandRunner) func(context.Context, string, int) (*ports.CoverArtResponse, error) {
	type cacheKey struct {
		file string
		size int
		mod  time.Time
		len  int64
	}
	var mu sync.Mutex
	cache := make(map[cacheKey][]byte)
	slots := make(chan struct{}, 2)

	response := func(data []byte) (*ports.CoverArtResponse, error) {
		if len(data) == 0 {
			return nil, ports.ErrNotFound
		}
		return &ports.CoverArtResponse{ContentType: "image/jpeg", Body: io.NopCloser(bytes.NewReader(data))}, nil
	}
	lookup := func(key cacheKey) ([]byte, bool) {
		mu.Lock()
		defer mu.Unlock()
		data, ok := cache[key]
		return data, ok
	}

	return func(ctx context.Context, id string, size int) (*ports.CoverArtResponse, error) {
		if catalog == nil || musicRoot == "" || id == "" || strings.Contains(id, "~") {
			return nil, ports.ErrNotFound
		}
		ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
		defer cancel()
		track, err := catalog.GetTrack(ctx, id)
		if err != nil {
			return nil, err
		}
		if track == nil || track.Path == "" {
			return nil, ports.ErrNotFound
		}
		file, err := resolveSafeMusicFile(musicRoot, track.Path)
		if err != nil {
			return nil, ports.ErrNotFound
		}
		info, err := os.Stat(file)
		if err != nil {
			return nil, ports.ErrNotFound
		}
		size = max(96, min(640, size))
		key := cacheKey{file: file, size: size, mod: info.ModTime(), len: info.Size()}
		if data, ok := lookup(key); ok {
			return response(data)
		}
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
		case <-ctx.Done():
			return nil, ports.ErrUnavailable
		}
		if data, ok := lookup(key); ok {
			return response(data)
		}
		scale := strconv.Itoa(size)
		data, err := runner.Output(ctx, "ffmpeg", "-nostdin", "-v", "error",
			"-protocol_whitelist", "file,pipe", "-i", file, "-map", "0:v:disp:attached_pic",
			"-frames:v", "1", "-vf", "scale="+scale+":"+scale+":force_original_aspect_ratio=decrease",
			"-threads", "1", "-c:v", "mjpeg", "-f", "image2pipe", "pipe:1")
		if ctx.Err() != nil {
			return nil, ports.ErrUnavailable
		}
		if err != nil || len(data) > 256<<10 || http.DetectContentType(data) != "image/jpeg" {
			data = nil
		}
		mu.Lock()
		if len(cache) >= 64 {
			for old := range cache {
				delete(cache, old)
				break
			}
		}
		cache[key] = data
		mu.Unlock()
		return response(data)
	}
}
