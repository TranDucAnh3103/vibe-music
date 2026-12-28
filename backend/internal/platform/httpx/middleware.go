package httpx

import (
	"container/list"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
)

const (
	// HeaderRequestID propagates correlation IDs across responses and logs.
	HeaderRequestID = "X-Request-ID"
	// HeaderCSRFToken carries the session-bound synchronizer token (Step 10).
	HeaderCSRFToken = "X-CSRF-Token"
	// DefaultMaxJSONBytes enforces the 1 MiB body limit on JSON API routes (ADR-0006).
	DefaultMaxJSONBytes int64 = 1 << 20
	// DefaultRateLimitMaxEntries caps in-memory LRU rate-limiter keys (ADR-0005 / ARCH-009).
	DefaultRateLimitMaxEntries = 10000
	// LastSeenThrottle limits SQLite last_seen_at writes (ADR-0005).
	LastSeenThrottle = 10 * time.Minute
)

type ctxKeyRequestID struct{}
type ctxKeyClientIP struct{}
type ctxKeySession struct{}

// RequestIDFromContext returns the correlation ID attached by RequestID middleware.
func RequestIDFromContext(ctx context.Context) string {
	id, _ := ctx.Value(ctxKeyRequestID{}).(string)
	return id
}

// ClientIPFromContext returns the trusted real client IP string.
func ClientIPFromContext(ctx context.Context) string {
	ip, _ := ctx.Value(ctxKeyClientIP{}).(string)
	return ip
}

// SessionFromContext returns the authenticated SessionRecord placed by RequireSession.
func SessionFromContext(ctx context.Context) (*identity.SessionRecord, bool) {
	rec, ok := ctx.Value(ctxKeySession{}).(*identity.SessionRecord)
	return rec, ok && rec != nil
}

// SessionCookieName returns __Host-mypop_session when Secure is enabled (ADR-0005).
func SessionCookieName(secure bool) string {
	if secure {
		return "__Host-mypop_session"
	}
	return "mypop_session"
}

// Chain composes middlewares in execution order (first listed executes outermost).
func Chain(h http.Handler, mws ...func(http.Handler) http.Handler) http.Handler {
	for i := len(mws) - 1; i >= 0; i-- {
		h = mws[i](h)
	}
	return h
}

// Recovery catches panics, logs internally, and returns a safe 500 JSON envelope.
func Recovery(log *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			defer func() {
				if rec := recover(); rec != nil {
					if log != nil {
						log.Error("panic recovered",
							slog.String("request_id", RequestIDFromContext(r.Context())),
							slog.String("method", r.Method),
							slog.String("path", r.URL.Path),
							slog.Any("panic", rec),
						)
					}
					WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "internal server error")
				}
			}()
			next.ServeHTTP(w, r)
		})
	}
}

// RequestID validates an inbound X-Request-ID or generates a 16-byte random hex ID.
func RequestID() func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			id := strings.TrimSpace(r.Header.Get(HeaderRequestID))
			if !isValidRequestID(id) {
				var buf [16]byte
				_, _ = rand.Read(buf[:])
				id = hex.EncodeToString(buf[:])
			}
			w.Header().Set(HeaderRequestID, id)
			ctx := context.WithValue(r.Context(), ctxKeyRequestID{}, id)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

func isValidRequestID(id string) bool {
	if len(id) < 8 || len(id) > 64 {
		return false
	}
	for i := 0; i < len(id); i++ {
		c := id[i]
		if (c < 'a' || c > 'z') && (c < 'A' || c > 'Z') && (c < '0' || c > '9') && c != '-' && c != '_' {
			return false
		}
	}
	return true
}

// RealIP trusts X-Forwarded-For ONLY when the direct peer IP belongs to trustedProxies.
func RealIP(trustedProxies []netip.Prefix) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			host, _, err := net.SplitHostPort(r.RemoteAddr)
			if err != nil {
				host = r.RemoteAddr
			}
			clientIP := host
			if peer, parseErr := netip.ParseAddr(host); parseErr == nil && isTrusted(peer, trustedProxies) {
				if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
					parts := strings.Split(xff, ",")
					for i := len(parts) - 1; i >= 0; i-- {
						candStr := strings.TrimSpace(parts[i])
						cand, cErr := netip.ParseAddr(candStr)
						if cErr != nil {
							break
						}
						clientIP = cand.String()
						if !isTrusted(cand, trustedProxies) {
							break
						}
					}
				}
			}
			ctx := context.WithValue(r.Context(), ctxKeyClientIP{}, clientIP)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

func isTrusted(addr netip.Addr, prefixes []netip.Prefix) bool {
	addr = addr.Unmap()
	for _, pfx := range prefixes {
		if pfx.Contains(addr) {
			return true
		}
	}
	return false
}

// AccessLog emits structured JSON access logs without query strings (prevents token leakage).
func AccessLog(log *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			start := time.Now()
			rec := NewStatusRecorder(w)
			next.ServeHTTP(rec, r)
			if log != nil {
				log.Info("http request",
					slog.String("request_id", RequestIDFromContext(r.Context())),
					slog.String("client_ip", ClientIPFromContext(r.Context())),
					slog.String("method", r.Method),
					slog.String("path", r.URL.Path),
					slog.Int("status", rec.Status),
					slog.Int64("bytes", rec.Bytes),
					slog.Int64("duration_ms", time.Since(start).Milliseconds()),
				)
			}
		})
	}
}

// SecurityHeaders applies baseline browser security headers (ADR-0007).
func SecurityHeaders() func(http.Handler) http.Handler {
	const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			h := w.Header()
			h.Set("X-Content-Type-Options", "nosniff")
			h.Set("X-Frame-Options", "DENY")
			h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
			h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
			h.Set("Content-Security-Policy", csp)
			if strings.HasPrefix(r.URL.Path, "/api/") {
				h.Set("Cache-Control", "private, no-store")
				h.Add("Vary", "Cookie")
				h.Add("Vary", "Origin")
			}
			next.ServeHTTP(w, r)
		})
	}
}

// MaxBytes limits request body size on non-streaming JSON routes (1 MiB for JSON API).
// The dedicated audio upload endpoint enforces its own larger limit in HandleUpload.
func MaxBytes(limit int64) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Body != nil && limit > 0 && r.URL.Path != "/api/v1/imports/upload" {
				r.Body = http.MaxBytesReader(w, r.Body, limit)
			}
			next.ServeHTTP(w, r)
		})
	}
}

// RateLimiter is a bounded token-bucket limiter with a hard max-entries cap + LRU eviction
// so distributed IPv6 scans cannot grow RAM unbounded (ADR-0005 / ARCH-009).
type RateLimiter struct {
	mu         sync.Mutex
	rate       float64 // tokens per second
	burst      float64
	maxEntries int
	entries    map[string]*list.Element
	order      *list.List // front = most recently used
	now        func() time.Time
}

type rateEntry struct {
	key    string
	tokens float64
	last   time.Time
}

// NewRateLimiter creates a bounded LRU token-bucket rate limiter.
func NewRateLimiter(ratePerSec float64, burst int, maxEntries int) *RateLimiter {
	if maxEntries < 1 {
		maxEntries = DefaultRateLimitMaxEntries
	}
	if burst < 1 {
		burst = 1
	}
	return &RateLimiter{
		rate:       ratePerSec,
		burst:      float64(burst),
		maxEntries: maxEntries,
		entries:    make(map[string]*list.Element),
		order:      list.New(),
		now:        time.Now,
	}
}

// Allow consumes one token for key, evicting the least-recently-used entry if at cap.
func (rl *RateLimiter) Allow(key string) bool {
	if key == "" {
		key = "unknown"
	}
	now := rl.now()

	rl.mu.Lock()
	defer rl.mu.Unlock()

	if elem, ok := rl.entries[key]; ok {
		ent := elem.Value.(*rateEntry)
		elapsed := now.Sub(ent.last).Seconds()
		if elapsed > 0 {
			ent.tokens += elapsed * rl.rate
			if ent.tokens > rl.burst {
				ent.tokens = rl.burst
			}
			ent.last = now
		}
		rl.order.MoveToFront(elem)
		if ent.tokens < 1 {
			return false
		}
		ent.tokens--
		return true
	}

	for len(rl.entries) >= rl.maxEntries {
		oldest := rl.order.Back()
		if oldest == nil {
			break
		}
		rl.order.Remove(oldest)
		delete(rl.entries, oldest.Value.(*rateEntry).key)
	}

	ent := &rateEntry{
		key:    key,
		tokens: rl.burst - 1,
		last:   now,
	}
	rl.entries[key] = rl.order.PushFront(ent)
	return true
}

// Len returns the current number of tracked keys (used in tests).
func (rl *RateLimiter) Len() int {
	rl.mu.Lock()
	defer rl.mu.Unlock()
	return len(rl.entries)
}

// Middleware rejects excess requests per real client IP with 429.
func (rl *RateLimiter) Middleware() func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			key := ClientIPFromContext(r.Context())
			if key == "" {
				key = r.RemoteAddr
			}
			if !rl.Allow(key) {
				WriteError(w, r, http.StatusTooManyRequests, "RATE_LIMITED", "too many requests")
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

// PreAuthCSRF implements Step 8 (stateless, zero DB hit): for mutating HTTP methods,
// validates Sec-Fetch-Site (Fetch Metadata), Origin against allowedOrigins, and enforces
// Content-Type: application/json when a body is present (ADR-0005 / G-004).
func PreAuthCSRF(allowedOrigins []string) func(http.Handler) http.Handler {
	allowed := make(map[string]struct{}, len(allowedOrigins))
	for _, o := range allowedOrigins {
		allowed[strings.TrimRight(strings.ToLower(strings.TrimSpace(o)), "/")] = struct{}{}
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if isMutatingMethod(r.Method) {
				sfs := strings.ToLower(strings.TrimSpace(r.Header.Get("Sec-Fetch-Site")))
				if sfs != "" && sfs != "same-origin" && sfs != "none" {
					WriteError(w, r, http.StatusForbidden, "CSRF_ORIGIN_REJECTED", "cross-site request blocked")
					return
				}
				origin := strings.TrimRight(strings.ToLower(strings.TrimSpace(r.Header.Get("Origin"))), "/")
				if origin != "" {
					if _, ok := allowed[origin]; !ok {
						sameOrigin := false
						if u, err := url.Parse(origin); err == nil && u.Host != "" && strings.EqualFold(u.Host, r.Host) {
							sameOrigin = true
						}
						if !sameOrigin {
							WriteError(w, r, http.StatusForbidden, "CSRF_ORIGIN_REJECTED", "origin not allowed")
							return
						}
					}
				}
				if r.ContentLength != 0 {
					ct := r.Header.Get("Content-Type")
					mediaType, _, err := mime.ParseMediaType(ct)
					allowMultipart := r.URL.Path == "/api/v1/imports/upload" && mediaType == "multipart/form-data"
					if err != nil || (mediaType != "application/json" && !allowMultipart) {
						WriteError(w, r, http.StatusUnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE", "Content-Type must be application/json")
						return
					}
				}
			}
			next.ServeHTTP(w, r)
		})
	}
}

// RequireSession implements Step 9 (AuthN): verifies the opaque session cookie hash
// against SessionStore, enforces idle & absolute expiry + revocation, and throttles
// last_seen_at writes (ADR-0005).
func RequireSession(store identity.SessionStore, cookieSecure bool, idleTTL time.Duration, log *slog.Logger) func(http.Handler) http.Handler {
	cookieName := SessionCookieName(cookieSecure)
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			c, err := r.Cookie(cookieName)
			if err != nil || c.Value == "" {
				WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
				return
			}
			now := time.Now().UTC()
			rec, err := store.LookupByTokenHash(r.Context(), identity.HashToken(c.Value))
			if err != nil || rec == nil {
				if err != nil && !errors.Is(err, identity.ErrSessionNotFound) && log != nil {
					log.Error("session lookup failed", slog.String("request_id", RequestIDFromContext(r.Context())))
				}
				WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
				return
			}
			if rec.RevokedAt != nil || now.After(rec.ExpiresAt) || now.After(rec.IdleExpiresAt) {
				WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "session expired")
				return
			}

			if now.Sub(rec.LastSeenAt) >= LastSeenThrottle {
				newIdle := now.Add(idleTTL)
				if newIdle.After(rec.ExpiresAt) {
					newIdle = rec.ExpiresAt
				}
				if touchErr := store.TouchLastSeen(r.Context(), rec.ID, now, newIdle); touchErr != nil && log != nil {
					log.Warn("session touch failed", slog.String("request_id", RequestIDFromContext(r.Context())))
				}
			}

			principal := identity.Principal{
				UserID:    rec.UserID,
				Username:  rec.Username,
				Role:      rec.Role,
				SessionID: rec.ID,
			}
			ctx := identity.WithPrincipal(r.Context(), principal)
			ctx = context.WithValue(ctx, ctxKeySession{}, rec)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

// PostAuthCSRF implements Step 10 (stateful synchronizer CSRF check): runs AFTER
// RequireSession and verifies X-CSRF-Token against the session's stored CSRFTokenHash.
func PostAuthCSRF() func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if isMutatingMethod(r.Method) {
				rec, ok := r.Context().Value(ctxKeySession{}).(*identity.SessionRecord)
				if !ok || rec == nil {
					WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
					return
				}
				if !identity.VerifyCSRFToken(r.Header.Get(HeaderCSRFToken), rec.CSRFTokenHash) {
					WriteError(w, r, http.StatusForbidden, "CSRF_TOKEN_INVALID", "invalid csrf token")
					return
				}
			}
			next.ServeHTTP(w, r)
		})
	}
}

// RequireAdmin enforces RoleAdmin after RequireSession has verified identity.
func RequireAdmin() func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			principal, ok := identity.PrincipalFromContext(r.Context())
			if !ok {
				WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
				return
			}
			if principal.Role != identity.RoleAdmin {
				WriteError(w, r, http.StatusForbidden, "FORBIDDEN", "administrator privileges required")
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

func isMutatingMethod(method string) bool {
	switch method {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return true
	default:
		return false
	}
}
