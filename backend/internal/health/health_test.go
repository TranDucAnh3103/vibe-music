package health

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func TestHealthzAlwaysOK(t *testing.T) {
	h := New(Options{
		DBCheck: func(context.Context) error { return errors.New("db down") },
	})
	h.MarkNotReady()

	rec := httptest.NewRecorder()
	h.Healthz(rec, httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/healthz", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /healthz, got %d", rec.Code)
	}
}

func TestReadyzGonicDegradedStays200AndCaches(t *testing.T) {
	var calls atomic.Int32
	h := New(Options{
		DBCheck:        func(context.Context) error { return nil },
		MigrationCheck: func(context.Context) error { return nil },
		GonicCheck: func(ctx context.Context) error {
			calls.Add(1)
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(150 * time.Millisecond):
				return errors.New("gonic busy scanning")
			}
		},
		GonicTimeout:  50 * time.Millisecond,
		GonicCacheTTL: 5 * time.Second,
	})

	for i := 0; i < 3; i++ {
		rec := httptest.NewRecorder()
		h.Readyz(rec, httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/readyz", nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("expected /readyz 200 when only Gonic degraded, got %d", rec.Code)
		}
		var body struct {
			Status       string            `json:"status"`
			Dependencies map[string]string `json:"dependencies"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("invalid json: %v", err)
		}
		if body.Dependencies["gonic"] != "degraded" {
			t.Fatalf("expected gonic degraded, got %q", body.Dependencies["gonic"])
		}
	}
	if calls.Load() != 1 {
		t.Fatalf("expected Gonic probe cached (1 call), got %d", calls.Load())
	}
}

func TestReadyzFailsOnDBErrorOrShutdown(t *testing.T) {
	h := New(Options{
		DBCheck: func(context.Context) error { return errors.New("sqlite error") },
	})
	rec := httptest.NewRecorder()
	h.Readyz(rec, httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/readyz", nil))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 on DB error, got %d", rec.Code)
	}

	h2 := New(Options{DBCheck: func(context.Context) error { return nil }})
	h2.MarkNotReady()
	rec2 := httptest.NewRecorder()
	h2.Readyz(rec2, httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/readyz", nil))
	if rec2.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 after MarkNotReady, got %d", rec2.Code)
	}
}
