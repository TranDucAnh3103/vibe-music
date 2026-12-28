package app

import (
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"runtime"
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
		defer pw.Close()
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

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	go func() { _ = application.Server.Serve(ln) }()

	// Start an active long-running audio stream.
	streamDone := make(chan struct{})
	go func() {
		defer close(streamDone)
		resp, err := http.Get("http://" + ln.Addr().String() + "/api/v1/stream/t1")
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
	pingResp, err := http.Get("http://" + ln.Addr().String() + "/api/v1/ping")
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
	ln, err := net.Listen("tcp", "127.0.0.1:0")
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
