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
	reqBadOrigin := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/api/v1/test", strings.NewReader(`{}`))
	reqBadOrigin.Header.Set("Origin", "https://evil.example")
	reqBadOrigin.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, reqBadOrigin)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for bad Origin, got %d", rec.Code)
	}

	// 2. Step 8 blocks non-JSON Content-Type.
	reqBadCT := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/api/v1/test", strings.NewReader(`a=1`))
	reqBadCT.Header.Set("Origin", "https://music.example.com")
	reqBadCT.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	rec2 := httptest.NewRecorder()
	h.ServeHTTP(rec2, reqBadCT)
	if rec2.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("expected 415 for bad Content-Type, got %d", rec2.Code)
	}

	// 3. Step 9 rejects missing session cookie.
	reqNoAuth := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/api/v1/test", strings.NewReader(`{}`))
	reqNoAuth.Header.Set("Origin", "https://music.example.com")
	reqNoAuth.Header.Set("Content-Type", "application/json")
	rec3 := httptest.NewRecorder()
	h.ServeHTTP(rec3, reqNoAuth)
	if rec3.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without session cookie, got %d", rec3.Code)
	}

	// 4. Step 10 rejects missing/wrong X-CSRF-Token after valid session.
	reqNoCSRF := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/api/v1/test", strings.NewReader(`{}`))
	reqNoCSRF.Header.Set("Origin", "https://music.example.com")
	reqNoCSRF.Header.Set("Content-Type", "application/json")
	reqNoCSRF.AddCookie(&http.Cookie{Name: "__Host-mypop_session", Value: rawSess})
	rec4 := httptest.NewRecorder()
	h.ServeHTTP(rec4, reqNoCSRF)
	if rec4.Code != http.StatusForbidden {
		t.Fatalf("expected 403 without CSRF token, got %d", rec4.Code)
	}

	// 5. All valid passes cleanly and does not touch throttled last_seen_at.
	reqOK := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/api/v1/test", strings.NewReader(`{}`))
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

	// 6. multipart/form-data is allowed ONLY on /api/v1/imports/upload with same-origin + CSRF.
	reqUploadBadOrigin := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/api/v1/imports/upload", strings.NewReader("--b--"))
	reqUploadBadOrigin.Header.Set("Origin", "https://evil.example")
	reqUploadBadOrigin.Header.Set("Content-Type", "multipart/form-data; boundary=b")
	recUploadBadOrigin := httptest.NewRecorder()
	h.ServeHTTP(recUploadBadOrigin, reqUploadBadOrigin)
	if recUploadBadOrigin.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for cross-origin upload, got %d", recUploadBadOrigin.Code)
	}

	reqUploadOK := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/api/v1/imports/upload", strings.NewReader("--b--"))
	reqUploadOK.Header.Set("Origin", "https://music.example.com")
	reqUploadOK.Header.Set("Content-Type", "multipart/form-data; boundary=b")
	reqUploadOK.Header.Set("Sec-Fetch-Site", "same-origin")
	reqUploadOK.Header.Set(HeaderCSRFToken, rawCSRF)
	reqUploadOK.AddCookie(&http.Cookie{Name: "__Host-mypop_session", Value: rawSess})
	recUploadOK := httptest.NewRecorder()
	h.ServeHTTP(recUploadOK, reqUploadOK)
	if recUploadOK.Code != http.StatusOK {
		t.Fatalf("expected 200 for same-origin multipart upload with CSRF, got %d (%s)", recUploadOK.Code, recUploadOK.Body.String())
	}

	// 7. Non-upload endpoints MUST still reject multipart/form-data with 415.
	reqNonUploadMultipart := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/api/v1/test", strings.NewReader("--b--"))
	reqNonUploadMultipart.Header.Set("Origin", "https://music.example.com")
	reqNonUploadMultipart.Header.Set("Content-Type", "multipart/form-data; boundary=b")
	recNonUpload := httptest.NewRecorder()
	h.ServeHTTP(recNonUpload, reqNonUploadMultipart)
	if recNonUpload.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("expected 415 for multipart on non-upload route, got %d", recNonUpload.Code)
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
	reqUntrusted := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/", nil)
	reqUntrusted.RemoteAddr = "203.0.113.5:1234"
	reqUntrusted.Header.Set("X-Forwarded-For", "198.51.100.9")
	mw.ServeHTTP(httptest.NewRecorder(), reqUntrusted)
	if gotIP != "203.0.113.5" {
		t.Fatalf("expected untrusted peer IP preserved, got %q", gotIP)
	}

	// Trusted proxy forwards real client IP.
	reqTrusted := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/", nil)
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
	h.ServeHTTP(recAPI, httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/v1/unknown", nil))
	if recAPI.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for /api/v1/unknown, got %d", recAPI.Code)
	}

	// /healthz MUST return 404 from SPA fallback.
	recHealth := httptest.NewRecorder()
	h.ServeHTTP(recHealth, httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/healthz", nil))
	if recHealth.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for /healthz, got %d", recHealth.Code)
	}

	// Missing .js file MUST return 404 (never index.html).
	recMissing := httptest.NewRecorder()
	h.ServeHTTP(recMissing, httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/assets/missing.js", nil))
	if recMissing.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for missing asset, got %d", recMissing.Code)
	}

	// Hashed asset gets immutable cache header.
	recAsset := httptest.NewRecorder()
	h.ServeHTTP(recAsset, httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/assets/app-abc123.js", nil))
	if recAsset.Code != http.StatusOK || !strings.Contains(recAsset.Header().Get("Cache-Control"), "immutable") {
		t.Fatalf("expected 200 immutable asset, got %d %q", recAsset.Code, recAsset.Header().Get("Cache-Control"))
	}

	// sw.js gets no-cache.
	recSW := httptest.NewRecorder()
	h.ServeHTTP(recSW, httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/sw.js", nil))
	if recSW.Code != http.StatusOK || recSW.Header().Get("Cache-Control") != "no-cache" {
		t.Fatalf("expected 200 no-cache sw.js, got %d %q", recSW.Code, recSW.Header().Get("Cache-Control"))
	}

	// Extensionless client route falls back to index.html with no-cache.
	recRoute := httptest.NewRecorder()
	h.ServeHTTP(recRoute, httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/settings/appearance", nil))
	if recRoute.Code != http.StatusOK || recRoute.Header().Get("Cache-Control") != "no-cache" || !strings.Contains(recRoute.Body.String(), "SPA") {
		t.Fatalf("expected SPA fallback, got %d %q %q", recRoute.Code, recRoute.Header().Get("Cache-Control"), recRoute.Body.String())
	}
}

type memHandlerStore struct {
	users    map[string]identity.User
	sessions map[string]identity.SessionRecord
}

func (m *memHandlerStore) CreateUser(_ context.Context, u identity.User) error {
	m.users[strings.ToLower(u.Username)] = u
	return nil
}

func (m *memHandlerStore) FindUserByID(_ context.Context, userID string) (*identity.User, error) {
	for _, u := range m.users {
		if u.ID == userID {
			cp := u
			return &cp, nil
		}
	}
	return nil, identity.ErrUserNotFound
}

func (m *memHandlerStore) FindUserByUsername(_ context.Context, username string) (*identity.User, error) {
	u, ok := m.users[strings.ToLower(username)]
	if !ok {
		return nil, identity.ErrUserNotFound
	}
	cp := u
	return &cp, nil
}

func (m *memHandlerStore) ListUsers(_ context.Context) ([]identity.User, error) {
	out := make([]identity.User, 0, len(m.users))
	for _, u := range m.users {
		out = append(out, u)
	}
	return out, nil
}

func (m *memHandlerStore) UpdateUserPassword(_ context.Context, userID, passwordHash string, updatedAt time.Time) error {
	for k, u := range m.users {
		if u.ID == userID {
			u.PasswordHash = passwordHash
			u.UpdatedAt = updatedAt
			m.users[k] = u
			return nil
		}
	}
	return identity.ErrUserNotFound
}

func (m *memHandlerStore) SetUserDisabled(_ context.Context, userID string, disabledAt *time.Time, updatedAt time.Time) error {
	for k, u := range m.users {
		if u.ID == userID {
			u.DisabledAt = disabledAt
			u.UpdatedAt = updatedAt
			m.users[k] = u
			return nil
		}
	}
	return identity.ErrUserNotFound
}

func (m *memHandlerStore) UpdateUserAccount(_ context.Context, userID, username string, role identity.Role, updatedAt time.Time) error {
	for k, u := range m.users {
		if u.ID == userID {
			delete(m.users, k)
			u.Username = username
			u.Role = role
			u.UpdatedAt = updatedAt
			m.users[username] = u
			return nil
		}
	}
	return identity.ErrUserNotFound
}

func (m *memHandlerStore) DeleteUser(_ context.Context, userID string) error {
	for k, u := range m.users {
		if u.ID == userID {
			delete(m.users, k)
			return nil
		}
	}
	return identity.ErrUserNotFound
}

func (m *memHandlerStore) CountAdmins(_ context.Context) (int, error) {
	return len(m.users), nil
}

func (m *memHandlerStore) CountActiveAdmins(_ context.Context) (int, error) {
	count := 0
	for _, u := range m.users {
		if u.Role == identity.RoleAdmin && u.DisabledAt == nil {
			count++
		}
	}
	return count, nil
}

func (m *memHandlerStore) ListUserSessions(_ context.Context, userID string, now time.Time) ([]identity.SessionRecord, error) {
	out := make([]identity.SessionRecord, 0)
	for _, s := range m.sessions {
		if s.UserID == userID && s.RevokedAt == nil && s.ExpiresAt.After(now) && s.IdleExpiresAt.After(now) {
			out = append(out, s)
		}
	}
	return out, nil
}

func (m *memHandlerStore) RevokeUserSessionByID(_ context.Context, userID, sessionID string, revokedAt time.Time) error {
	s, ok := m.sessions[sessionID]
	if !ok || s.UserID != userID {
		return identity.ErrSessionNotFound
	}
	s.RevokedAt = &revokedAt
	m.sessions[sessionID] = s
	return nil
}

func (m *memHandlerStore) RevokeOtherUserSessions(_ context.Context, userID, keepSessionID string, revokedAt time.Time) error {
	for id, s := range m.sessions {
		if s.UserID == userID && id != keepSessionID {
			s.RevokedAt = &revokedAt
			m.sessions[id] = s
		}
	}
	return nil
}

func (m *memHandlerStore) CreateSession(_ context.Context, s identity.SessionRecord) error {
	m.sessions[s.ID] = s
	return nil
}

func (m *memHandlerStore) LookupByTokenHash(_ context.Context, tokenHash string) (*identity.SessionRecord, error) {
	for _, s := range m.sessions {
		if s.TokenHash == tokenHash {
			cp := s
			return &cp, nil
		}
	}
	return nil, identity.ErrSessionNotFound
}

func (m *memHandlerStore) TouchLastSeen(_ context.Context, id string, now, idle time.Time) error {
	s := m.sessions[id]
	s.LastSeenAt = now
	s.IdleExpiresAt = idle
	m.sessions[id] = s
	return nil
}

func (m *memHandlerStore) RevokeSession(_ context.Context, id string, at time.Time) error {
	s := m.sessions[id]
	s.RevokedAt = &at
	m.sessions[id] = s
	return nil
}

func (m *memHandlerStore) RevokeUserSessions(_ context.Context, _ string, _ time.Time) error {
	return nil
}

func (m *memHandlerStore) DeleteExpiredSessions(_ context.Context, _ time.Time) (int64, error) {
	return 0, nil
}

func TestAuthHandlersAndSameOriginPreAuthCSRF(t *testing.T) {
	store := &memHandlerStore{
		users:    make(map[string]identity.User),
		sessions: make(map[string]identity.SessionRecord),
	}
	hasher := identity.NewHasherWithOptions(8192, 1, 1, 2, 2*time.Second)
	svc := identity.NewService(store, hasher, time.Hour, 24*time.Hour)
	if _, err := svc.BootstrapAdmin(context.Background(), "admin", "strong-password-123"); err != nil {
		t.Fatalf("BootstrapAdmin: %v", err)
	}

	ah := NewAuthHandlers(svc, true, time.Hour, nil, identity.NewEmailAuth(svc, store, nil, ""))
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/v1/auth/login", ah.HandleLogin)
	mux.Handle("GET /api/v1/auth/me", RequireSession(store, true, time.Hour, nil)(http.HandlerFunc(ah.HandleMe)))
	mux.Handle("POST /api/v1/auth/logout", Chain(
		http.HandlerFunc(ah.HandleLogout),
		RequireSession(store, true, time.Hour, nil),
		PostAuthCSRF(),
	))

	// Empty allowedOrigins MUST still permit exact same-origin Origin == Host.
	handler := PreAuthCSRF(nil)(mux)

	// Bad credentials -> 401
	badReq := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "https://vibe.local/api/v1/auth/login", strings.NewReader(`{"username":"admin","password":"wrong-password-123"}`))
	badReq.Header.Set("Origin", "https://vibe.local")
	badReq.Header.Set("Content-Type", "application/json")
	badRec := httptest.NewRecorder()
	handler.ServeHTTP(badRec, badReq)
	if badRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on bad password, got %d", badRec.Code)
	}

	// Valid credentials -> 200 + __Host- cookie + csrf_token
	okReq := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "https://vibe.local/api/v1/auth/login", strings.NewReader(`{"username":"admin","password":"strong-password-123"}`))
	okReq.Header.Set("Origin", "https://vibe.local")
	okReq.Header.Set("Content-Type", "application/json")
	okRec := httptest.NewRecorder()
	handler.ServeHTTP(okRec, okReq)
	if okRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on login, got %d: %s", okRec.Code, okRec.Body.String())
	}
	cookies := okRec.Result().Cookies()
	if len(cookies) != 1 || cookies[0].Name != "__Host-mypop_session" || !cookies[0].HttpOnly || !cookies[0].Secure {
		t.Fatalf("unexpected session cookie: %+v", cookies)
	}
	csrf := extractJSONString(t, okRec.Body.String(), "csrf_token")
	if csrf == "" {
		t.Fatalf("missing csrf_token in login response: %s", okRec.Body.String())
	}

	// /me restores same derived CSRF token
	meReq := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "https://vibe.local/api/v1/auth/me", nil)
	meReq.AddCookie(cookies[0])
	meRec := httptest.NewRecorder()
	handler.ServeHTTP(meRec, meReq)
	if meRec.Code != http.StatusOK || extractJSONString(t, meRec.Body.String(), "csrf_token") != csrf {
		t.Fatalf("unexpected /me response: %d %s", meRec.Code, meRec.Body.String())
	}

	// Logout without CSRF -> 403
	outNoCSRF := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "https://vibe.local/api/v1/auth/logout", strings.NewReader(`{}`))
	outNoCSRF.Header.Set("Origin", "https://vibe.local")
	outNoCSRF.Header.Set("Content-Type", "application/json")
	outNoCSRF.AddCookie(cookies[0])
	outNoCSRFRec := httptest.NewRecorder()
	handler.ServeHTTP(outNoCSRFRec, outNoCSRF)
	if outNoCSRFRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 logout without CSRF, got %d", outNoCSRFRec.Code)
	}

	// Logout with CSRF -> 200
	outReq := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "https://vibe.local/api/v1/auth/logout", strings.NewReader(`{}`))
	outReq.Header.Set("Origin", "https://vibe.local")
	outReq.Header.Set("Content-Type", "application/json")
	outReq.Header.Set(HeaderCSRFToken, csrf)
	outReq.AddCookie(cookies[0])
	outRec := httptest.NewRecorder()
	handler.ServeHTTP(outRec, outReq)
	if outRec.Code != http.StatusOK {
		t.Fatalf("expected 200 logout with CSRF, got %d", outRec.Code)
	}

	// Subsequent /me -> 401
	meAfter := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "https://vibe.local/api/v1/auth/me", nil)
	meAfter.AddCookie(cookies[0])
	meAfterRec := httptest.NewRecorder()
	handler.ServeHTTP(meAfterRec, meAfter)
	if meAfterRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 after logout, got %d", meAfterRec.Code)
	}
}

func extractJSONString(t *testing.T, body, key string) string {
	t.Helper()
	needle := `"` + key + `":"`
	idx := strings.Index(body, needle)
	if idx == -1 {
		return ""
	}
	rest := body[idx+len(needle):]
	end := strings.Index(rest, `"`)
	if end == -1 {
		return ""
	}
	return rest[:end]
}

func (m *memHandlerStore) CreatePasswordSession(ctx context.Context, rec identity.SessionRecord, _ time.Time) error {
	user, err := m.FindUserByID(ctx, rec.UserID)
	if err != nil {
		return err
	}
	rec.Username, rec.Role = user.Username, user.Role
	return m.CreateSession(ctx, rec)
}
func (m *memHandlerStore) IssueEmailCode(context.Context, identity.EmailCode) error {
	return identity.ErrMailUnavailable
}
func (m *memHandlerStore) ConsumeEmailCode(context.Context, identity.EmailCodeCheck) (*identity.User, error) {
	return nil, identity.ErrMailUnavailable
}
func (m *memHandlerStore) SetAuthEmail(context.Context, string, string, time.Time) error {
	return identity.ErrMailUnavailable
}
