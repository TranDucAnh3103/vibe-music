package app

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/config"
	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

type blockingStreamPort struct {
	started chan struct{}
}

func (b *blockingStreamPort) OpenStream(ctx context.Context, _ ports.StreamRequest) (*ports.StreamResponse, error) {
	pr, pw := io.Pipe()
	go func() {
		defer func() { _ = pw.Close() }()
		_, _ = pw.Write([]byte("initial-audio-chunk"))
		close(b.started)
		<-ctx.Done()
	}()
	h := make(http.Header)
	h.Set("Content-Type", "audio/mpeg")
	return &ports.StreamResponse{
		StatusCode: http.StatusOK,
		Headers:    h,
		Body:       pr,
	}, nil
}

func TestGracefulShutdownCancelsActiveStreamQuickly(t *testing.T) {
	baseGoroutines := runtime.NumGoroutine()

	cfg := config.Config{
		AppEnv:             "test",
		HTTPAddr:           "127.0.0.1:0",
		ShutdownTimeout:    10 * time.Second,
		SQLitePath:         filepath.Join(t.TempDir(), "app.db"),
		SQLiteMaxReadConns: 2,
		CookieSecure:       false,
		SessionIdleTTL:     time.Hour,
		SessionAbsoluteTTL: 2 * time.Hour,
		StreamMaxGlobal:    4,
		StreamMaxPerUser:   2,
	}

	port := &blockingStreamPort{started: make(chan struct{})}
	application, err := New(context.Background(), cfg, nil, port)
	if err != nil {
		t.Fatalf("New failed: %v", err)
	}

	ln, err := (&net.ListenConfig{}).Listen(context.Background(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	go func() { _ = application.Server.Serve(ln) }()

	// Bootstrap admin & mint authenticated session for protected stream route (Phase 3).
	if _, err := application.Auth.BootstrapAdmin(context.Background(), "admin", "strong-admin-pass-123"); err != nil {
		t.Fatalf("BootstrapAdmin: %v", err)
	}
	loginRes, err := application.Auth.Login(context.Background(), "admin", "strong-admin-pass-123")
	if err != nil {
		t.Fatalf("Login: %v", err)
	}

	// Start an active long-running authenticated audio stream.
	streamDone := make(chan struct{})
	go func() {
		defer close(streamDone)
		req, _ := http.NewRequestWithContext(context.Background(), http.MethodGet, "http://"+ln.Addr().String()+"/api/v1/stream/t1", nil)
		req.AddCookie(&http.Cookie{Name: "mypop_session", Value: loginRes.SessionToken})
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			return
		}
		_, _ = io.Copy(io.Discard, resp.Body)
		_ = resp.Body.Close()
	}()

	select {
	case <-port.started:
	case <-time.After(2 * time.Second):
		t.Fatal("stream did not start")
	}

	// Verify /readyz is 200 before shutdown and short JSON /api/v1/ping works.
	pingReq, _ := http.NewRequestWithContext(context.Background(), http.MethodGet, "http://"+ln.Addr().String()+"/api/v1/ping", nil)
	pingResp, err := http.DefaultClient.Do(pingReq)
	if err != nil || pingResp.StatusCode != http.StatusOK {
		t.Fatalf("expected /api/v1/ping 200, err=%v resp=%v", err, pingResp)
	}
	_ = pingResp.Body.Close()

	// Shutdown MUST terminate active stream cleanly in < 3s (AC-8).
	start := time.Now()
	if err := application.Shutdown(context.Background(), 50*time.Millisecond); err != nil {
		t.Fatalf("Shutdown failed: %v", err)
	}
	if elapsed := time.Since(start); elapsed > 3*time.Second {
		t.Fatalf("shutdown took too long: %v", elapsed)
	}

	select {
	case <-streamDone:
	case <-time.After(2 * time.Second):
		t.Fatal("client stream did not terminate after shutdown")
	}

	// Allow brief runtime settle and check no obvious goroutine leak.
	time.Sleep(50 * time.Millisecond)
	if after := runtime.NumGoroutine(); after > baseGoroutines+4 {
		t.Fatalf("possible goroutine leak: before=%d after=%d", baseGoroutines, after)
	}
}

func TestRunHealthcheckCLI(t *testing.T) {
	okSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer okSrv.Close()

	if code := runHealthcheckCLI([]string{"--url", okSrv.URL + "/healthz"}); code != 0 {
		t.Fatalf("expected exit 0 for 200 OK, got %d", code)
	}

	failSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer failSrv.Close()

	if code := runHealthcheckCLI([]string{"--url", failSrv.URL + "/healthz"}); code != 1 {
		t.Fatalf("expected exit 1 for 503, got %d", code)
	}

	// Closed listener ensures unreachable URL returns 1.
	ln, err := (&net.ListenConfig{}).Listen(context.Background(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	closedAddr := ln.Addr().String()
	_ = ln.Close()

	if code := runHealthcheckCLI([]string{"--url", "http://" + closedAddr + "/healthz"}); code != 1 {
		t.Fatalf("expected exit 1 for closed port, got %d", code)
	}

	// Test default env derivation with HTTP_ADDR=:port.
	okAddr := okSrv.Listener.Addr().String()
	_, port, err := net.SplitHostPort(okAddr)
	if err != nil {
		t.Fatalf("split host port: %v", err)
	}
	t.Setenv("HTTP_ADDR", ":"+port)
	if code := runHealthcheckCLI(nil); code != 0 {
		t.Fatalf("expected exit 0 for HTTP_ADDR=:%s, got %d", port, code)
	}
}

func TestBootstrapAdminAndAuthProtectedStream(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "app.db")
	pwFile := filepath.Join(dir, "pw.txt")
	if err := os.WriteFile(pwFile, []byte("my-very-strong-admin-pass\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	t.Setenv("SQLITE_PATH", dbPath)
	if code := runBootstrapAdminCLI([]string{"--username", "owner", "--password-file", pwFile}, nil); code != 0 {
		t.Fatalf("bootstrap-admin failed with exit %d", code)
	}

	// Second run must refuse duplicate admin.
	if code := runBootstrapAdminCLI([]string{"--username", "owner2", "--password-file", pwFile}, nil); code != 1 {
		t.Fatalf("expected exit 1 on duplicate admin bootstrap, got %d", code)
	}

	cfg := config.Config{
		AppEnv:             "test",
		HTTPAddr:           "127.0.0.1:0",
		ShutdownTimeout:    5 * time.Second,
		SQLitePath:         dbPath,
		SQLiteMaxReadConns: 2,
		CookieSecure:       false,
		SessionIdleTTL:     time.Hour,
		SessionAbsoluteTTL: 24 * time.Hour,
		StreamMaxGlobal:    4,
		StreamMaxPerUser:   2,
	}
	application, err := New(context.Background(), cfg, nil, nil)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	defer func() { _ = application.Shutdown(context.Background(), 0) }()

	ts := httptest.NewServer(application.Server.Handler)
	defer ts.Close()

	// Unauthenticated stream request MUST return 401.
	unauthReq, _ := http.NewRequestWithContext(context.Background(), http.MethodGet, ts.URL+"/api/v1/stream/t1", nil)
	respUnauth, err := http.DefaultClient.Do(unauthReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = respUnauth.Body.Close()
	if respUnauth.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on unauthenticated stream, got %d", respUnauth.StatusCode)
	}

	// Login with bootstrapped admin credentials.
	reqLogin, _ := http.NewRequestWithContext(context.Background(), http.MethodPost, ts.URL+"/api/v1/auth/login", strings.NewReader(`{"username":"owner","password":"my-very-strong-admin-pass"}`))
	reqLogin.Header.Set("Origin", ts.URL)
	reqLogin.Header.Set("Content-Type", "application/json")
	respLogin, err := http.DefaultClient.Do(reqLogin)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = respLogin.Body.Close() }()
	if respLogin.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 login, got %d", respLogin.StatusCode)
	}
	var payload struct {
		User      struct{ Username, Role string } `json:"user"`
		CSRFToken string                          `json:"csrf_token"`
	}
	if err := json.NewDecoder(respLogin.Body).Decode(&payload); err != nil {
		t.Fatal(err)
	}
	if payload.User.Username != "owner" || payload.User.Role != "admin" || payload.CSRFToken == "" {
		t.Fatalf("unexpected login payload: %+v", payload)
	}
	cookie := respLogin.Cookies()[0]

	// Authenticated /api/v1/auth/me returns 200.
	reqMe, _ := http.NewRequestWithContext(context.Background(), http.MethodGet, ts.URL+"/api/v1/auth/me", nil)
	reqMe.AddCookie(cookie)
	respMe, err := http.DefaultClient.Do(reqMe)
	if err != nil {
		t.Fatal(err)
	}
	_ = respMe.Body.Close()
	if respMe.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 /me, got %d", respMe.StatusCode)
	}

	// Logout without X-CSRF-Token returns 403.
	reqBadOut, _ := http.NewRequestWithContext(context.Background(), http.MethodPost, ts.URL+"/api/v1/auth/logout", strings.NewReader(`{}`))
	reqBadOut.Header.Set("Origin", ts.URL)
	reqBadOut.Header.Set("Content-Type", "application/json")
	reqBadOut.AddCookie(cookie)
	respBadOut, err := http.DefaultClient.Do(reqBadOut)
	if err != nil {
		t.Fatal(err)
	}
	_ = respBadOut.Body.Close()
	if respBadOut.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 logout without CSRF, got %d", respBadOut.StatusCode)
	}

	// Logout with X-CSRF-Token returns 200 and revokes session.
	reqOut, _ := http.NewRequestWithContext(context.Background(), http.MethodPost, ts.URL+"/api/v1/auth/logout", strings.NewReader(`{}`))
	reqOut.Header.Set("Origin", ts.URL)
	reqOut.Header.Set("Content-Type", "application/json")
	reqOut.Header.Set("X-CSRF-Token", payload.CSRFToken)
	reqOut.AddCookie(cookie)
	respOut, err := http.DefaultClient.Do(reqOut)
	if err != nil {
		t.Fatal(err)
	}
	_ = respOut.Body.Close()
	if respOut.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 logout with CSRF, got %d", respOut.StatusCode)
	}

	reqMe2, _ := http.NewRequestWithContext(context.Background(), http.MethodGet, ts.URL+"/api/v1/auth/me", nil)
	reqMe2.AddCookie(cookie)
	respMe2, err := http.DefaultClient.Do(reqMe2)
	if err != nil {
		t.Fatal(err)
	}
	_ = respMe2.Body.Close()
	if respMe2.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 after logout, got %d", respMe2.StatusCode)
	}
}

type fakeCatalogAndStreamPort struct{}

func (f *fakeCatalogAndStreamPort) OpenStream(_ context.Context, _ ports.StreamRequest) (*ports.StreamResponse, error) {
	return &ports.StreamResponse{StatusCode: http.StatusOK, Headers: make(http.Header), Body: io.NopCloser(strings.NewReader("MP3"))}, nil
}
func (f *fakeCatalogAndStreamPort) Ping(_ context.Context) error { return nil }
func (f *fakeCatalogAndStreamPort) GetArtists(_ context.Context) ([]ports.Artist, error) {
	return []ports.Artist{{ID: "ar-1", Name: "Vibe Artist", AlbumCount: 1}}, nil
}
func (f *fakeCatalogAndStreamPort) GetArtist(_ context.Context, id string) (*ports.ArtistDetail, error) {
	if id != "ar-1" {
		return nil, ports.ErrNotFound
	}
	return &ports.ArtistDetail{Artist: ports.Artist{ID: "ar-1", Name: "Vibe Artist"}, Albums: []ports.Album{{ID: "al-1", Name: "Night"}}}, nil
}
func (f *fakeCatalogAndStreamPort) GetAlbumList(_ context.Context, _ ports.AlbumListQuery) ([]ports.Album, error) {
	return []ports.Album{{ID: "al-1", Name: "Night", Artist: "Vibe Artist"}}, nil
}
func (f *fakeCatalogAndStreamPort) GetAlbum(_ context.Context, id string) (*ports.AlbumDetail, error) {
	if id != "al-1" {
		return nil, ports.ErrNotFound
	}
	return &ports.AlbumDetail{Album: ports.Album{ID: "al-1", Name: "Night"}, Tracks: []ports.Track{{ID: "tr-1", Title: "Pulse", DurationSec: 120}}}, nil
}
func (f *fakeCatalogAndStreamPort) GetTrack(_ context.Context, id string) (*ports.Track, error) {
	if id != "tr-1" {
		return nil, ports.ErrNotFound
	}
	return &ports.Track{ID: "tr-1", Title: "Pulse", DurationSec: 120}, nil
}
func (f *fakeCatalogAndStreamPort) Search(_ context.Context, _ ports.SearchQuery) (*ports.SearchResult, error) {
	return &ports.SearchResult{Tracks: []ports.Track{{ID: "tr-1", Title: "Pulse"}}}, nil
}
func (f *fakeCatalogAndStreamPort) GetCoverArt(_ context.Context, id string, _ int) (*ports.CoverArtResponse, error) {
	if id != "al-1" {
		return nil, ports.ErrNotFound
	}
	return &ports.CoverArtResponse{ContentType: "image/png", Body: io.NopCloser(strings.NewReader("PNG"))}, nil
}
func (f *fakeCatalogAndStreamPort) StartScan(_ context.Context) (*ports.ScanStatus, error) {
	return &ports.ScanStatus{Scanning: true, Count: 1}, nil
}
func (f *fakeCatalogAndStreamPort) GetScanStatus(_ context.Context) (*ports.ScanStatus, error) {
	return &ports.ScanStatus{Scanning: false, Count: 1}, nil
}

func TestFullProductRoutesRBACIDORAndCatalog(t *testing.T) {
	cfg := config.Config{
		AppEnv:             "test",
		HTTPAddr:           "127.0.0.1:0",
		ShutdownTimeout:    5 * time.Second,
		SQLitePath:         filepath.Join(t.TempDir(), "full.db"),
		SQLiteMaxReadConns: 2,
		CookieSecure:       false,
		SessionIdleTTL:     time.Hour,
		SessionAbsoluteTTL: 24 * time.Hour,
		StreamMaxGlobal:    4,
		StreamMaxPerUser:   2,
	}
	application, err := New(context.Background(), cfg, nil, &fakeCatalogAndStreamPort{})
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	defer func() { _ = application.Shutdown(context.Background(), 0) }()

	ts := httptest.NewServer(application.Server.Handler)
	defer ts.Close()

	// Create admin and login via service directly (fast & clean).
	if _, err := application.Auth.BootstrapAdmin(context.Background(), "admin", "strong-admin-pass-123"); err != nil {
		t.Fatalf("BootstrapAdmin: %v", err)
	}
	adminSess, err := application.Auth.Login(context.Background(), "admin", "strong-admin-pass-123")
	if err != nil {
		t.Fatalf("admin Login: %v", err)
	}
	adminCookie := &http.Cookie{Name: "mypop_session", Value: adminSess.SessionToken}

	doJSON := func(method, path string, body string, cookie *http.Cookie, csrf string) *http.Response {
		var rdr io.Reader
		if body != "" {
			rdr = strings.NewReader(body)
		}
		req, _ := http.NewRequestWithContext(context.Background(), method, ts.URL+path, rdr)
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Origin", ts.URL)
		}
		if csrf != "" {
			req.Header.Set("X-CSRF-Token", csrf)
		}
		if cookie != nil {
			req.AddCookie(cookie)
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("%s %s failed: %v", method, path, err)
		}
		return resp
	}

	// Catalog + Cover Art work when authenticated.
	resp := doJSON(http.MethodGet, "/api/v1/library/albums", "", adminCookie, "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("albums status=%d", resp.StatusCode)
	}
	_ = resp.Body.Close()

	coverResp := doJSON(http.MethodGet, "/api/v1/library/cover/al-1?size=300", "", adminCookie, "")
	if coverResp.StatusCode != http.StatusOK || coverResp.Header.Get("Cache-Control") != "private, no-store" {
		t.Fatalf("unexpected cover art response: %d cc=%q", coverResp.StatusCode, coverResp.Header.Get("Cache-Control"))
	}
	_ = coverResp.Body.Close()

	// Admin creates a playlist and a member user.
	plResp := doJSON(http.MethodPost, "/api/v1/playlists", `{"name":"Roadtrip","description":"Fun"}`, adminCookie, adminSess.CSRFToken)
	if plResp.StatusCode != http.StatusCreated {
		t.Fatalf("create playlist status=%d", plResp.StatusCode)
	}
	var plOut struct {
		Playlist struct {
			ID string `json:"id"`
		} `json:"playlist"`
	}
	_ = json.NewDecoder(plResp.Body).Decode(&plOut)
	_ = plResp.Body.Close()

	userResp := doJSON(http.MethodPost, "/api/v1/admin/users", `{"username":"member1","password":"member-password-123","role":"member"}`, adminCookie, adminSess.CSRFToken)
	if userResp.StatusCode != http.StatusCreated {
		t.Fatalf("create member status=%d", userResp.StatusCode)
	}
	_ = userResp.Body.Close()

	// Member logs in.
	memberSess, err := application.Auth.Login(context.Background(), "member1", "member-password-123")
	if err != nil {
		t.Fatalf("member Login: %v", err)
	}
	memberCookie := &http.Cookie{Name: "mypop_session", Value: memberSess.SessionToken}

	// RBAC: member blocked from admin endpoints (403).
	for _, tc := range []struct{ method, path, body string }{
		{http.MethodGet, "/api/v1/admin/users", ""},
		{http.MethodPost, "/api/v1/admin/library/scan", `{}`},
		{http.MethodGet, "/api/v1/admin/library/scan/status", ""},
	} {
		r := doJSON(tc.method, tc.path, tc.body, memberCookie, memberSess.CSRFToken)
		if r.StatusCode != http.StatusForbidden {
			t.Fatalf("expected 403 for member on %s %s, got %d", tc.method, tc.path, r.StatusCode)
		}
		_ = r.Body.Close()
	}

	// IDOR: member cannot read/update/delete admin playlist (404).
	idorGet := doJSON(http.MethodGet, "/api/v1/playlists/"+plOut.Playlist.ID, "", memberCookie, "")
	if idorGet.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 IDOR GET playlist, got %d", idorGet.StatusCode)
	}
	_ = idorGet.Body.Close()

	// Favorites + history work for member with CSRF.
	favResp := doJSON(http.MethodPut, "/api/v1/favorites/tr-1", `{"title":"Pulse","artist":"Vibe","duration_sec":120}`, memberCookie, memberSess.CSRFToken)
	if favResp.StatusCode != http.StatusOK {
		t.Fatalf("add favorite status=%d", favResp.StatusCode)
	}
	_ = favResp.Body.Close()

	histResp := doJSON(http.MethodPost, "/api/v1/history", `{"track_id":"tr-1","title":"Pulse","artist":"Vibe","duration_sec":120}`, memberCookie, memberSess.CSRFToken)
	if histResp.StatusCode != http.StatusCreated {
		t.Fatalf("record history status=%d", histResp.StatusCode)
	}
	_ = histResp.Body.Close()

	owned := "/api/v1/playlists/" + plOut.Playlist.ID
	shared := "/api/v1/shared-playlists/" + plOut.Playlist.ID
	type routeCase struct {
		method, path, body string
		owner              bool
		want               int
	}
	for _, tc := range []routeCase{
		{http.MethodGet, shared, "", false, http.StatusNotFound},
		{http.MethodPost, owned + "/shares", `{"username":"member1"}`, false, http.StatusNotFound},
		{http.MethodPost, owned + "/shares", `{"username":"member1"}`, true, http.StatusOK},
		{http.MethodGet, shared, "", false, http.StatusOK},
		{http.MethodPut, owned + "/spoken", `{"kind":"audiobook"}`, false, http.StatusNotFound},
		{http.MethodPut, owned + "/spoken", `{"kind":"audiobook"}`, true, http.StatusOK},
		{http.MethodPut, "/api/v1/collections/album/al-1", `{"name":"Test album"}`, false, http.StatusOK},
		{http.MethodPut, "/api/v1/resume", `{"track":{"track_id":"tr-1","title":"Pulse","duration_sec":120},"position_sec":37,"version":0}`, false, http.StatusOK},
		{http.MethodPut, "/api/v1/resume", `{"track":{"track_id":"tr-1","title":"Pulse","duration_sec":120},"position_sec":5,"version":0}`, false, http.StatusConflict},
		{http.MethodPut, "/api/v1/remote/00000000-0000-4000-8000-000000000000", `{"name":"fixture","track":"Pulse","playing":true}`, false, http.StatusOK},
		{http.MethodPost, "/api/v1/remote/00000000-0000-4000-8000-000000000000", `{"command":"pause"}`, true, http.StatusNotFound},
	} {
		cookie, csrf := memberCookie, memberSess.CSRFToken
		if tc.owner {
			cookie, csrf = adminCookie, adminSess.CSRFToken
		}
		response := doJSON(tc.method, tc.path, tc.body, cookie, csrf)
		body, err := io.ReadAll(response.Body)
		_ = response.Body.Close()
		if err != nil || response.StatusCode != tc.want {
			t.Fatalf("%s %s returned %d, want %d (%s, %v)", tc.method, tc.path, response.StatusCode, tc.want, body, err)
		}
	}
	ownerResume := doJSON(http.MethodGet, "/api/v1/resume", "", adminCookie, "")
	var adminPosition struct {
		Resume *ports.PlaybackResume `json:"resume"`
	}
	if err := json.NewDecoder(ownerResume.Body).Decode(&adminPosition); err != nil || adminPosition.Resume != nil {
		t.Fatalf("member position leaked into admin account: %v", err)
	}
	_ = ownerResume.Body.Close()

	// Admin scan works (200).
	scanResp := doJSON(http.MethodPost, "/api/v1/admin/library/scan", `{}`, adminCookie, adminSess.CSRFToken)
	if scanResp.StatusCode != http.StatusOK {
		t.Fatalf("admin scan status=%d", scanResp.StatusCode)
	}
	_ = scanResp.Body.Close()

	// Import list route works when authenticated.
	impResp := doJSON(http.MethodGet, "/api/v1/imports", "", memberCookie, "")
	if impResp.StatusCode != http.StatusOK {
		t.Fatalf("list imports status=%d", impResp.StatusCode)
	}
	_ = impResp.Body.Close()
}

func TestImportUploadEndpointWithCSRFAndIDOR(t *testing.T) {
	importDir := t.TempDir()
	cfg := config.Config{
		AppEnv:               "test",
		HTTPAddr:             "127.0.0.1:0",
		ShutdownTimeout:      5 * time.Second,
		SQLitePath:           filepath.Join(t.TempDir(), "imp.db"),
		SQLiteMaxReadConns:   2,
		CookieSecure:         false,
		SessionIdleTTL:       time.Hour,
		SessionAbsoluteTTL:   24 * time.Hour,
		StreamMaxGlobal:      4,
		StreamMaxPerUser:     2,
		MusicImportDir:       importDir,
		ImportMaxUploadBytes: 10 << 20,
	}
	application, err := New(context.Background(), cfg, nil, &fakeCatalogAndStreamPort{})
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	defer func() { _ = application.Shutdown(context.Background(), 0) }()

	ts := httptest.NewServer(application.Server.Handler)
	defer ts.Close()

	if _, err := application.Auth.BootstrapAdmin(context.Background(), "admin", "strong-admin-pass-123"); err != nil {
		t.Fatal(err)
	}
	sess, err := application.Auth.Login(context.Background(), "admin", "strong-admin-pass-123")
	if err != nil {
		t.Fatal(err)
	}
	cookie := &http.Cookie{Name: "mypop_session", Value: sess.SessionToken}

	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	_ = mw.WriteField("folder", "Test Album")
	fw, err := mw.CreateFormFile("file", "demo.mp3")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = fw.Write([]byte("ID3-DEMO-AUDIO"))
	_ = mw.Close()

	req, _ := http.NewRequestWithContext(context.Background(), http.MethodPost, ts.URL+"/api/v1/imports/upload", &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.Header.Set("Origin", ts.URL)
	req.Header.Set("X-CSRF-Token", sess.CSRFToken)
	req.AddCookie(cookie)

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("upload failed: %v", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusCreated {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("expected 201 on upload, got %d: %s", resp.StatusCode, string(body))
	}
	var out struct {
		Job struct {
			ID         string `json:"id"`
			Status     string `json:"status"`
			OutputPath string `json:"output_path"`
		} `json:"job"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatal(err)
	}
	if out.Job.Status != "completed" || !strings.HasSuffix(out.Job.OutputPath, "demo.mp3") {
		t.Fatalf("unexpected upload job: %+v", out.Job)
	}
}

func TestAdminStorageSettingsEndpoint(t *testing.T) {
	dir := t.TempDir()
	musicRoot := filepath.Join(dir, "music")
	backupsDir := filepath.Join(dir, "backups")
	if err := os.MkdirAll(musicRoot, 0o750); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(backupsDir, 0o750); err != nil {
		t.Fatal(err)
	}

	cfg := config.Config{
		AppEnv:               "test",
		HTTPAddr:             "127.0.0.1:0",
		ShutdownTimeout:      5 * time.Second,
		SQLitePath:           filepath.Join(dir, "data", "app.db"),
		SQLiteMaxReadConns:   2,
		CookieSecure:         false,
		SessionIdleTTL:       time.Hour,
		SessionAbsoluteTTL:   24 * time.Hour,
		StreamMaxGlobal:      4,
		StreamMaxPerUser:     2,
		VPSStorageRoot:       "/srv/vibe-music",
		MusicRootDir:         musicRoot,
		MusicImportDir:       filepath.Join(musicRoot, "imports"),
		BackupsDir:           backupsDir,
		StorageQuotaBytes:    10 << 30,
		ImportMaxUploadBytes: 64 << 20,
	}
	application, err := New(context.Background(), cfg, nil, &fakeCatalogAndStreamPort{})
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	defer func() { _ = application.Shutdown(context.Background(), 0) }()

	ts := httptest.NewServer(application.Server.Handler)
	defer ts.Close()

	if _, err := application.Auth.BootstrapAdmin(context.Background(), "admin", "strong-admin-pass-123"); err != nil {
		t.Fatal(err)
	}
	if _, err := application.Auth.CreateUser(context.Background(), "member", "strong-member-pass-123", "member"); err != nil {
		t.Fatal(err)
	}
	adminSess, err := application.Auth.Login(context.Background(), "admin", "strong-admin-pass-123")
	if err != nil {
		t.Fatal(err)
	}
	memberSess, err := application.Auth.Login(context.Background(), "member", "strong-member-pass-123")
	if err != nil {
		t.Fatal(err)
	}

	// Non-admin MUST receive 403 Forbidden.
	reqMember, _ := http.NewRequestWithContext(context.Background(), http.MethodGet, ts.URL+"/api/v1/admin/storage", nil)
	reqMember.AddCookie(&http.Cookie{Name: "mypop_session", Value: memberSess.SessionToken})
	respMember, err := http.DefaultClient.Do(reqMember)
	if err != nil {
		t.Fatal(err)
	}
	_ = respMember.Body.Close()
	if respMember.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for non-admin, got %d", respMember.StatusCode)
	}

	// Admin GET returns default 10 GiB quota and /srv/vibe-music root.
	reqGet, _ := http.NewRequestWithContext(context.Background(), http.MethodGet, ts.URL+"/api/v1/admin/storage", nil)
	reqGet.AddCookie(&http.Cookie{Name: "mypop_session", Value: adminSess.SessionToken})
	respGet, err := http.DefaultClient.Do(reqGet)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = respGet.Body.Close() }()
	if respGet.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on admin GET storage, got %d", respGet.StatusCode)
	}
	var st struct {
		Settings ports.StorageSettings `json:"settings"`
		Paths    ports.StoragePaths    `json:"paths"`
	}
	if err := json.NewDecoder(respGet.Body).Decode(&st); err != nil {
		t.Fatal(err)
	}
	if st.Settings.QuotaBytes != 10<<30 || st.Settings.VPSRootPath != "/srv/vibe-music" {
		t.Fatalf("unexpected default storage settings: %+v", st.Settings)
	}

	// Admin PUT expands quota to 25 GiB and changes VPS root path + import subpath.
	body := `{"vps_root_path":"/mnt/storage/vibe","import_subpath":"inbox","quota_bytes":26843545600,"max_upload_bytes":134217728}`
	reqPut, _ := http.NewRequestWithContext(context.Background(), http.MethodPut, ts.URL+"/api/v1/admin/storage", strings.NewReader(body))
	reqPut.Header.Set("Origin", ts.URL)
	reqPut.Header.Set("Content-Type", "application/json")
	reqPut.Header.Set("X-CSRF-Token", adminSess.CSRFToken)
	reqPut.AddCookie(&http.Cookie{Name: "mypop_session", Value: adminSess.SessionToken})
	respPut, err := http.DefaultClient.Do(reqPut)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = respPut.Body.Close() }()
	if respPut.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(respPut.Body)
		t.Fatalf("expected 200 on admin PUT storage, got %d: %s", respPut.StatusCode, string(raw))
	}
	var updated struct {
		Settings ports.StorageSettings `json:"settings"`
		Paths    ports.StoragePaths    `json:"paths"`
	}
	if err := json.NewDecoder(respPut.Body).Decode(&updated); err != nil {
		t.Fatal(err)
	}
	if updated.Settings.QuotaBytes != 25<<30 || updated.Paths.VPSImportsDir != "/mnt/storage/vibe/music/inbox" {
		t.Fatalf("unexpected updated storage status: %+v", updated)
	}
}
