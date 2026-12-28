package httpx

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
)

type fakeSessionStore struct {
	rec     *identity.SessionRecord
	touched int
}

func (f *fakeSessionStore) LookupByTokenHash(_ context.Context, tokenHash string) (*identity.SessionRecord, error) {
	if f.rec != nil && f.rec.TokenHash == tokenHash {
		return f.rec, nil
	}
	return nil, identity.ErrSessionNotFound
}

func (f *fakeSessionStore) TouchLastSeen(_ context.Context, _ string, now, newIdle time.Time) error {
	f.touched++
	f.rec.LastSeenAt = now
	f.rec.IdleExpiresAt = newIdle
	return nil
}

func TestTwoLayerCSRFAndSessionAuth(t *testing.T) {
	rawSess := "opaque-session-token"
	rawCSRF := "csrf-secret-token"
	store := &fakeSessionStore{
		rec: &identity.SessionRecord{
			ID:            "sess-1",
			UserID:        "user-1",
			Username:      "alice",
			Role:          identity.RoleMember,
			TokenHash:     identity.HashToken(rawSess),
			CSRFTokenHash: identity.HashToken(rawCSRF),
			ExpiresAt:     time.Now().Add(24 * time.Hour),
			IdleExpiresAt: time.Now().Add(12 * time.Hour),
			LastSeenAt:    time.Now(), // fresh: should NOT trigger TouchLastSeen
		},
	}

	h := Chain(
		http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			WriteJSON(w, http.StatusOK, map[string]string{"ok": "true"})
		}),
		PreAuthCSRF([]string{"https://music.example.com"}),
		RequireSession(store, true, 12*time.Hour, nil),
		PostAuthCSRF(),
	)

	// 1. Step 8 blocks bad Origin BEFORE session lookup.
	reqBadOrigin := httptest.NewRequest(http.MethodPost, "/api/v1/test", strings.NewReader(`{}`))
	reqBadOrigin.Header.Set("Origin", "https://evil.example")
	reqBadOrigin.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, reqBadOrigin)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for bad Origin, got %d", rec.Code)
	}

	// 2. Step 8 blocks non-JSON Content-Type.
	reqBadCT := httptest.NewRequest(http.MethodPost, "/api/v1/test", strings.NewReader(`a=1`))
	reqBadCT.Header.Set("Origin", "https://music.example.com")
	reqBadCT.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	rec2 := httptest.NewRecorder()
	h.ServeHTTP(rec2, reqBadCT)
	if rec2.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("expected 415 for bad Content-Type, got %d", rec2.Code)
	}

	// 3. Step 9 rejects missing session cookie.
	reqNoAuth := httptest.NewRequest(http.MethodPost, "/api/v1/test", strings.NewReader(`{}`))
	reqNoAuth.Header.Set("Origin", "https://music.example.com")
	reqNoAuth.Header.Set("Content-Type", "application/json")
	rec3 := httptest.NewRecorder()
	h.ServeHTTP(rec3, reqNoAuth)
	if rec3.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without session cookie, got %d", rec3.Code)
	}

	// 4. Step 10 rejects missing/wrong X-CSRF-Token after valid session.
	reqNoCSRF := httptest.NewRequest(http.MethodPost, "/api/v1/test", strings.NewReader(`{}`))
	reqNoCSRF.Header.Set("Origin", "https://music.example.com")
	reqNoCSRF.Header.Set("Content-Type", "application/json")
	reqNoCSRF.AddCookie(&http.Cookie{Name: "__Host-mypop_session", Value: rawSess})
	rec4 := httptest.NewRecorder()
	h.ServeHTTP(rec4, reqNoCSRF)
	if rec4.Code != http.StatusForbidden {
		t.Fatalf("expected 403 without CSRF token, got %d", rec4.Code)
	}

	// 5. All valid passes cleanly and does not touch throttled last_seen_at.
	reqOK := httptest.NewRequest(http.MethodPost, "/api/v1/test", strings.NewReader(`{}`))
	reqOK.Header.Set("Origin", "https://music.example.com")
	reqOK.Header.Set("Content-Type", "application/json")
	reqOK.Header.Set("Sec-Fetch-Site", "same-origin")
	reqOK.Header.Set(HeaderCSRFToken, rawCSRF)
	reqOK.AddCookie(&http.Cookie{Name: "__Host-mypop_session", Value: rawSess})
	rec5 := httptest.NewRecorder()
	h.ServeHTTP(rec5, reqOK)
	if rec5.Code != http.StatusOK {
		t.Fatalf("expected 200 for valid request, got %d (%s)", rec5.Code, rec5.Body.String())
	}
	if store.touched != 0 {
		t.Fatalf("expected last_seen_at write throttled, got %d touches", store.touched)
	}
}

func TestRateLimiterEnforcesHardCapAndRealIPTrustsOnlyCIDR(t *testing.T) {
	rl := NewRateLimiter(1, 2, 3)
	for _, ip := range []string{"1.1.1.1", "2.2.2.2", "3.3.3.3", "4.4.4.4", "5.5.5.5"} {
		_ = rl.Allow(ip)
	}
	if rl.Len() != 3 {
		t.Fatalf("expected LRU cap 3, got %d", rl.Len())
	}

	trusted := []netip.Prefix{netip.MustParsePrefix("10.0.0.0/8")}
	var gotIP string
	mw := RealIP(trusted)(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		gotIP = ClientIPFromContext(r.Context())
	}))

	// Spoofed X-Forwarded-For from untrusted peer MUST be ignored.
	reqUntrusted := httptest.NewRequest(http.MethodGet, "/", nil)
	reqUntrusted.RemoteAddr = "203.0.113.5:1234"
	reqUntrusted.Header.Set("X-Forwarded-For", "198.51.100.9")
	mw.ServeHTTP(httptest.NewRecorder(), reqUntrusted)
	if gotIP != "203.0.113.5" {
		t.Fatalf("expected untrusted peer IP preserved, got %q", gotIP)
	}

	// Trusted proxy forwards real client IP.
	reqTrusted := httptest.NewRequest(http.MethodGet, "/", nil)
	reqTrusted.RemoteAddr = "10.0.0.2:5555"
	reqTrusted.Header.Set("X-Forwarded-For", "198.51.100.9, 10.0.0.3")
	mw.ServeHTTP(httptest.NewRecorder(), reqTrusted)
	if gotIP != "198.51.100.9" {
		t.Fatalf("expected real client IP from trusted chain, got %q", gotIP)
	}
}

func TestStatusRecorderUnwrap(t *testing.T) {
	base := httptest.NewRecorder()
	rec := NewStatusRecorder(base)
	if rec.Unwrap() != base {
		t.Fatal("StatusRecorder.Unwrap did not return underlying ResponseWriter")
	}
	rc := http.NewResponseController(rec)
	if err := rc.Flush(); err != nil {
		t.Fatalf("expected Flush via ResponseController to succeed, got %v", err)
	}
}

func TestSPAHandlerStrictDenylistAndCacheHeaders(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "assets"), 0o750); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("<html>SPA</html>"), 0o640); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "sw.js"), []byte("// sw"), 0o640); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "assets", "app-abc123.js"), []byte("console.log(1)"), 0o640); err != nil {
		t.Fatal(err)
	}

	h := SPAHandler(dir)

	// Reserved API route MUST return 404 (never index.html).
	recAPI := httptest.NewRecorder()
	h.ServeHTTP(recAPI, httptest.NewRequest(http.MethodGet, "/api/v1/unknown", nil))
	if recAPI.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for /api/v1/unknown, got %d", recAPI.Code)
	}

	// /healthz MUST return 404 from SPA fallback.
	recHealth := httptest.NewRecorder()
	h.ServeHTTP(recHealth, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if recHealth.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for /healthz, got %d", recHealth.Code)
	}

	// Missing .js file MUST return 404 (never index.html).
	recMissing := httptest.NewRecorder()
	h.ServeHTTP(recMissing, httptest.NewRequest(http.MethodGet, "/assets/missing.js", nil))
	if recMissing.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for missing asset, got %d", recMissing.Code)
	}

	// Hashed asset gets immutable cache header.
	recAsset := httptest.NewRecorder()
	h.ServeHTTP(recAsset, httptest.NewRequest(http.MethodGet, "/assets/app-abc123.js", nil))
	if recAsset.Code != http.StatusOK || !strings.Contains(recAsset.Header().Get("Cache-Control"), "immutable") {
		t.Fatalf("expected 200 immutable asset, got %d %q", recAsset.Code, recAsset.Header().Get("Cache-Control"))
	}

	// sw.js gets no-cache.
	recSW := httptest.NewRecorder()
	h.ServeHTTP(recSW, httptest.NewRequest(http.MethodGet, "/sw.js", nil))
	if recSW.Code != http.StatusOK || recSW.Header().Get("Cache-Control") != "no-cache" {
		t.Fatalf("expected 200 no-cache sw.js, got %d %q", recSW.Code, recSW.Header().Get("Cache-Control"))
	}

	// Extensionless client route falls back to index.html with no-cache.
	recRoute := httptest.NewRecorder()
	h.ServeHTTP(recRoute, httptest.NewRequest(http.MethodGet, "/settings/appearance", nil))
	if recRoute.Code != http.StatusOK || recRoute.Header().Get("Cache-Control") != "no-cache" || !strings.Contains(recRoute.Body.String(), "SPA") {
		t.Fatalf("expected SPA fallback, got %d %q %q", recRoute.Code, recRoute.Header().Get("Cache-Control"), recRoute.Body.String())
	}
}
