package health

import (
	"context"
	"encoding/json"
	"net/http"
	"sync"
	"sync/atomic"
	"time"
)

// CheckFunc is a stdlib-only dependency health check function (ADR-0003 / ARCH-007).
type CheckFunc func(ctx context.Context) error

// Options configures readiness checks and Gonic soft-status caching (ADR-0007 / ARCH-008).
type Options struct {
	DBCheck        CheckFunc
	MigrationCheck CheckFunc
	GonicCheck     CheckFunc
	GonicTimeout   time.Duration
	GonicCacheTTL  time.Duration
}

// Handler serves /healthz (liveness) and /readyz (readiness).
type Handler struct {
	opts     Options
	stopping atomic.Bool

	mu              sync.Mutex
	cachedGonic     string
	cachedGonicTime time.Time
}

// New creates a health Handler with safe defaults for Gonic probing.
func New(opts Options) *Handler {
	if opts.GonicTimeout <= 0 {
		opts.GonicTimeout = time.Second
	}
	if opts.GonicCacheTTL <= 0 {
		opts.GonicCacheTTL = 5 * time.Second
	}
	return &Handler{opts: opts}
}

// MarkNotReady marks the instance shutting down so /readyz returns 503 immediately.
func (h *Handler) MarkNotReady() {
	h.stopping.Store(true)
}

// Healthz is liveness-only and intentionally has zero external dependencies.
func (h *Handler) Healthz(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(map[string]string{"status": "ok"})
}

// Readyz returns 503 ONLY when shutting down, App DB fails, or migration check fails.
// Gonic is reported strictly as a non-blocking soft status with 1s timeout + TTL cache.
func (h *Handler) Readyz(w http.ResponseWriter, r *http.Request) {
	type readyPayload struct {
		Status       string            `json:"status"`
		Dependencies map[string]string `json:"dependencies"`
	}

	deps := map[string]string{
		"database":   "ok",
		"migrations": "ok",
		"gonic":      h.checkGonicSoft(r.Context()),
	}

	ready := true
	if h.stopping.Load() {
		ready = false
		deps["lifecycle"] = "shutting_down"
	} else {
		if h.opts.DBCheck != nil {
			dbCtx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
			err := h.opts.DBCheck(dbCtx)
			cancel()
			if err != nil {
				ready = false
				deps["database"] = "error"
			}
		}
		if h.opts.MigrationCheck != nil {
			migCtx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
			err := h.opts.MigrationCheck(migCtx)
			cancel()
			if err != nil {
				ready = false
				deps["migrations"] = "error"
			}
		}
	}

	status := http.StatusOK
	overall := "ready"
	if !ready {
		status = http.StatusServiceUnavailable
		overall = "not_ready"
	}

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(readyPayload{
		Status:       overall,
		Dependencies: deps,
	})
}

func (h *Handler) checkGonicSoft(parent context.Context) string {
	if h.opts.GonicCheck == nil {
		return "disabled"
	}

	h.mu.Lock()
	if h.cachedGonic != "" && time.Since(h.cachedGonicTime) < h.opts.GonicCacheTTL {
		val := h.cachedGonic
		h.mu.Unlock()
		return val
	}
	h.mu.Unlock()

	ctx, cancel := context.WithTimeout(parent, h.opts.GonicTimeout)
	defer cancel()

	status := "ok"
	if err := h.opts.GonicCheck(ctx); err != nil {
		status = "degraded"
	}

	h.mu.Lock()
	h.cachedGonic = status
	h.cachedGonicTime = time.Now()
	h.mu.Unlock()

	return status
}
