package app

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/config"
	"github.com/mypop-music/mypop-music/backend/internal/health"
	"github.com/mypop-music/mypop-music/backend/internal/identity"
	"github.com/mypop-music/mypop-music/backend/internal/platform/gonic"
	"github.com/mypop-music/mypop-music/backend/internal/platform/httpx"
	"github.com/mypop-music/mypop-music/backend/internal/platform/logger"
	"github.com/mypop-music/mypop-music/backend/internal/platform/migrations"
	"github.com/mypop-music/mypop-music/backend/internal/platform/sqlite"
	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

// Application holds wired runtime components for clean lifecycle management.
type Application struct {
	Config        config.Config
	Logger        *slog.Logger
	DB            *sqlite.DB
	Health        *health.Handler
	Server        *http.Server
	cancelStreams context.CancelFunc
	streamWG      *sync.WaitGroup
}

// Run is the single entrypoint invoked by cmd/server/main.go.
func Run(args []string) int {
	log := logger.New(os.Stdout, slog.LevelInfo)

	if len(args) > 0 {
		switch args[0] {
		case "backup":
			return runBackupCLI(args[1:], log)
		case "bootstrap-admin":
			return runBootstrapAdminCLI(log)
		case "healthcheck":
			return runHealthcheckCLI(args[1:])
		}
	}

	fs := flag.NewFlagSet("server", flag.ContinueOnError)
	migrateOnly := fs.Bool("migrate-only", false, "run embedded goose migrations and exit")
	if err := fs.Parse(args); err != nil {
		log.Error("invalid flags", slog.String("error", err.Error()))
		return 2
	}

	cfg, err := config.Load(os.Getenv)
	if err != nil {
		log.Error("configuration validation failed", slog.String("error", err.Error()))
		return 1
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	application, err := New(ctx, cfg, log, nil)
	if err != nil {
		log.Error("failed to initialize application", slog.String("error", err.Error()))
		return 1
	}

	if *migrateOnly {
		log.Info("migrations applied successfully")
		_ = application.DB.Close(context.Background(), log)
		return 0
	}

	errCh := make(chan error, 1)
	go func() {
		log.Info("server starting", slog.String("addr", cfg.HTTPAddr), slog.String("env", cfg.AppEnv))
		if serveErr := application.Server.ListenAndServe(); serveErr != nil && !errors.Is(serveErr, http.ErrServerClosed) {
			errCh <- serveErr
		}
	}()

	select {
	case serveErr := <-errCh:
		log.Error("server error", slog.String("error", serveErr.Error()))
		_ = application.Shutdown(context.Background(), 0)
		return 1
	case <-ctx.Done():
		log.Info("shutdown signal received")
	}

	if err := application.Shutdown(context.Background(), 1*time.Second); err != nil {
		log.Error("graceful shutdown error", slog.String("error", err.Error()))
		return 1
	}
	log.Info("server exited cleanly")
	return 0
}

// New wires all BaseCore dependencies manually (ADR-0003).
// If streamPort is non-nil, it overrides the default Gonic adapter (used by tests).
func New(ctx context.Context, cfg config.Config, log *slog.Logger, streamPort ports.MediaStreamPort) (*Application, error) {
	if log == nil {
		log = logger.New(io.Discard, slog.LevelInfo)
	}

	db, err := sqlite.Open(ctx, cfg.SQLitePath, cfg.SQLiteMaxReadConns)
	if err != nil {
		return nil, err
	}
	if err := migrations.Up(ctx, db.Writer); err != nil {
		_ = db.Close(ctx, log)
		return nil, err
	}

	var gonicCheck health.CheckFunc
	if streamPort == nil && cfg.GonicEnabled() {
		gonicClient := gonic.NewClient(cfg)
		streamPort = gonicClient
		gonicCheck = gonicClient.Ping
	}

	healthHandler := health.New(health.Options{
		DBCheck:        db.Ping,
		MigrationCheck: func(c context.Context) error { return migrations.VerifyUpToDate(c, db.Writer) },
		GonicCheck:     gonicCheck,
		GonicTimeout:   time.Second,
		GonicCacheTTL:  5 * time.Second,
	})

	streamCtx, cancelStreams := context.WithCancel(context.Background())
	streamWG := &sync.WaitGroup{}

	apiLimiter := httpx.NewRateLimiter(10, 20, httpx.DefaultRateLimitMaxEntries)
	seekLimiter := httpx.NewRateLimiter(15, 30, httpx.DefaultRateLimitMaxEntries)

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", healthHandler.Healthz)
	mux.HandleFunc("GET /readyz", healthHandler.Readyz)

	// Streaming proxy route uses its own higher-burst seek rate limiter (ADR-0010).
	streamProxy := gonic.NewStreamProxy(gonic.StreamProxyConfig{
		Port:            streamPort,
		Logger:          log,
		StreamShutdown:  streamCtx,
		ActiveWG:        streamWG,
		MaxGlobal:       cfg.StreamMaxGlobal,
		MaxPerUser:      cfg.StreamMaxPerUser,
		ChunkTimeout:    30 * time.Second,
		RequestIDLookup: httpx.RequestIDFromContext,
		ExtractUserKey: func(r *http.Request) string {
			if p, ok := identity.PrincipalFromContext(r.Context()); ok {
				return p.UserID
			}
			return httpx.ClientIPFromContext(r.Context())
		},
	})
	streamChain := httpx.Chain(streamProxy, seekLimiter.Middleware())
	mux.Handle("GET /api/v1/stream/{trackID}", streamChain)
	mux.Handle("HEAD /api/v1/stream/{trackID}", streamChain)

	// Minimal API ping probe (non-mutating BaseCore route with standard API limiter).
	mux.Handle("GET /api/v1/ping", apiLimiter.Middleware()(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		httpx.WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})))

	// Unified single-origin SPA serving via os.DirFS(cfg.StaticDir) when configured (G-005).
	if cfg.StaticDir != "" {
		mux.Handle("/", httpx.SPAHandler(cfg.StaticDir))
	} else {
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "route not found")
		})
	}

	rootHandler := httpx.Chain(
		mux,
		httpx.Recovery(log),
		httpx.RequestID(),
		httpx.RealIP(cfg.TrustedProxies),
		httpx.AccessLog(log),
		httpx.SecurityHeaders(),
		httpx.MaxBytes(httpx.DefaultMaxJSONBytes),
		httpx.PreAuthCSRF(cfg.AllowedOrigins),
	)

	// Deliberately omit global WriteTimeout so active audio streams are never killed mid-track (ADR-0010).
	srv := &http.Server{
		Addr:              cfg.HTTPAddr,
		Handler:           rootHandler,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	return &Application{
		Config:        cfg,
		Logger:        log,
		DB:            db,
		Health:        healthHandler,
		Server:        srv,
		cancelStreams: cancelStreams,
		streamWG:      streamWG,
	}, nil
}

// Shutdown executes the deterministic ADR-0003 / ARCH-013 lifecycle:
//  1. Mark /readyz = 503 Not Ready immediately.
//  2. Wait preDrainDelay (1s in prod) so proxies stop sending new traffic.
//  3. Cancel dedicated streamShutdownCtx (active streams exit promptly) and call
//     http.Server.Shutdown (short JSON requests drain cleanly under BaseContext).
//  4. Wait for active stream goroutines.
//  5. Close SQLite Reader -> wal_checkpoint(TRUNCATE) (2s) -> close Writer.
func (a *Application) Shutdown(parent context.Context, preDrainDelay time.Duration) error {
	a.Health.MarkNotReady()
	if preDrainDelay > 0 {
		t := time.NewTimer(preDrainDelay)
		select {
		case <-t.C:
		case <-parent.Done():
			t.Stop()
		}
	}

	a.cancelStreams()

	shutdownCtx, cancel := context.WithTimeout(parent, a.Config.ShutdownTimeout)
	defer cancel()
	srvErr := a.Server.Shutdown(shutdownCtx)
	a.streamWG.Wait()
	dbErr := a.DB.Close(parent, a.Logger)
	return errors.Join(srvErr, dbErr)
}

func runBackupCLI(args []string, log *slog.Logger) int {
	fs := flag.NewFlagSet("backup", flag.ContinueOnError)
	dest := fs.String("dest", "", "destination snapshot path (required)")
	if err := fs.Parse(args); err != nil {
		log.Error("invalid backup flags", slog.String("error", err.Error()))
		return 2
	}
	if strings.TrimSpace(*dest) == "" {
		log.Error("backup --dest is required")
		return 2
	}

	sqlitePath := strings.TrimSpace(os.Getenv("SQLITE_PATH"))
	if sqlitePath == "" {
		sqlitePath = "./data/app.db"
	}
	start := time.Now()
	checksum, err := sqlite.BackupAndVerify(context.Background(), sqlitePath, *dest)
	if err != nil {
		log.Error("backup failed", slog.String("error", err.Error()))
		return 1
	}
	log.Info("backup completed",
		slog.String("dest", *dest),
		slog.String("sha256", checksum),
		slog.Int64("duration_ms", time.Since(start).Milliseconds()),
	)
	return 0
}

func runHealthcheckCLI(args []string) int {
	fs := flag.NewFlagSet("healthcheck", flag.ContinueOnError)
	targetURL := fs.String("url", "", "healthz URL override (defaults to HTTP_ADDR loopback /healthz)")
	if err := fs.Parse(args); err != nil {
		return 2
	}

	u := strings.TrimSpace(*targetURL)
	if u == "" {
		addr := strings.TrimSpace(os.Getenv("HTTP_ADDR"))
		if addr == "" {
			addr = ":8080"
		}
		if strings.HasPrefix(addr, ":") {
			addr = "127.0.0.1" + addr
		} else if strings.HasPrefix(addr, "0.0.0.0:") {
			addr = "127.0.0.1:" + strings.TrimPrefix(addr, "0.0.0.0:")
		}
		u = "http://" + addr + "/healthz"
	}

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return 1
	}
	client := &http.Client{Timeout: 2 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return 1
	}
	_, _ = io.Copy(io.Discard, resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode == http.StatusOK {
		return 0
	}
	return 1
}

func runBootstrapAdminCLI(log *slog.Logger) int {
	// G-004: Initial admin creation is CLI-only (never store passwords in .env).
	// Persistent users/sessions tables ship in Phase 3 (00002_auth_users_sessions.sql).
	log.Info("bootstrap-admin requires Phase 3 auth schema (00002_auth_users_sessions.sql); no changes made")
	_ = bufio.NewReader(os.Stdin)
	fmt.Fprintln(os.Stderr, "bootstrap-admin is reserved for Phase 3 once users/sessions migration is enabled.")
	return 2
}
