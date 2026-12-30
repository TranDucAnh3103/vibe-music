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
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/config"
	"github.com/mypop-music/mypop-music/backend/internal/health"
	"github.com/mypop-music/mypop-music/backend/internal/identity"
	"github.com/mypop-music/mypop-music/backend/internal/platform/gonic"
	"github.com/mypop-music/mypop-music/backend/internal/platform/httpx"
	"github.com/mypop-music/mypop-music/backend/internal/platform/importer"
	"github.com/mypop-music/mypop-music/backend/internal/platform/logger"
	"github.com/mypop-music/mypop-music/backend/internal/platform/migrations"
	"github.com/mypop-music/mypop-music/backend/internal/platform/oxmail"
	"github.com/mypop-music/mypop-music/backend/internal/platform/sqlite"
	"github.com/mypop-music/mypop-music/backend/internal/platform/storage"
	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

// Application holds wired runtime components for clean lifecycle management.
type Application struct {
	Config        config.Config
	Logger        *slog.Logger
	DB            *sqlite.DB
	Auth          *identity.Service
	Health        *health.Handler
	Server        *http.Server
	cancelStreams context.CancelFunc
	cancelCleanup context.CancelFunc
	streamWG      *sync.WaitGroup
	bgWG          *sync.WaitGroup
}

// Run is the single entrypoint invoked by cmd/server/main.go.
func Run(args []string) int {
	log := logger.New(os.Stdout, slog.LevelInfo)

	if len(args) > 0 {
		switch args[0] {
		case "backup":
			return runBackupCLI(args[1:], log)
		case "bootstrap-admin":
			return runBootstrapAdminCLI(args[1:], log)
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

	var codeMailer identity.CodeMailer
	if cfg.OxmailAddress != "" || cfg.OxmailUsername != "" || cfg.OxmailPassword != "" || cfg.OxmailFrom != "" || cfg.EmailCodeKey != "" {
		if len(cfg.EmailCodeKey) < 32 {
			return nil, errors.New("EMAIL_CODE_KEY must have at least 32 bytes when Oxmail is configured")
		}
		sender, err := oxmail.New(cfg.OxmailAddress, cfg.OxmailUsername, cfg.OxmailPassword, cfg.OxmailFrom)
		if err != nil {
			return nil, err
		}
		codeMailer = sender
		log.Info("authentication email enabled", slog.String("smtp_address", cfg.OxmailAddress))
	} else {
		log.Info("authentication email disabled (SMTP env vars not configured)")
	}

	db, err := sqlite.Open(ctx, cfg.SQLitePath, cfg.SQLiteMaxReadConns)
	if err != nil {
		return nil, err
	}
	if err := migrations.Up(ctx, db.Writer); err != nil {
		_ = db.Close(ctx, log)
		return nil, err
	}

	var (
		gonicCheck     health.CheckFunc
		catalogPort    ports.MediaCatalogPort
		storageCatalog ports.MediaCatalogPort
	)
	if streamPort == nil && cfg.GonicEnabled() {
		gonicClient := gonic.NewClient(cfg)
		streamPort = gonicClient
		catalogPort = gonicClient
		storageCatalog = gonicClient
		if len(cfg.MusicSources) > 0 {
			multi := gonic.NewMultiLibrary(gonicClient, cfg, func(ctx context.Context, usernames []string) bool {
				principal, ok := identity.PrincipalFromContext(ctx)
				if !ok {
					return false
				}
				for _, name := range usernames {
					if strings.EqualFold(name, principal.Username) {
						return true
					}
				}
				return false
			})
			catalogPort, streamPort = multi, multi
		}
		gonicCheck = gonicClient.Ping
	} else if cp, ok := streamPort.(ports.MediaCatalogPort); ok {
		catalogPort = cp
		storageCatalog = cp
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
	cleanupCtx, cancelCleanup := context.WithCancel(context.Background())
	bgWG := &sync.WaitGroup{}

	// AuthN/AuthZ + user music stores + shared storage policy + media import engine wiring.
	authStore := sqlite.NewAuthStore(db)
	musicStore := sqlite.NewMusicStore(db)
	importStore := sqlite.NewImportStore(db)
	storageStore := sqlite.NewStorageStore(db)
	storageMgr := storage.NewManager(storage.Config{
		Store:             storageStore,
		MediaCleaner:      musicStore,
		ImportCleaner:     importStore,
		Catalog:           storageCatalog,
		Logger:            log,
		DefaultVPSRoot:    cfg.VPSStorageRoot,
		DefaultQuotaBytes: cfg.StorageQuotaBytes,
		DefaultMaxUpload:  cfg.ImportMaxUploadBytes,
		MusicRootDir:      cfg.MusicRootDir,
		FallbackImportDir: cfg.MusicImportDir,
		DataDir:           filepath.Dir(cfg.SQLitePath),
		BackupsDir:        cfg.BackupsDir,
	})
	hasher := identity.NewHasher()
	authSvc := identity.NewService(authStore, hasher, cfg.SessionIdleTTL, cfg.SessionAbsoluteTTL)
	importMgr := importer.NewManager(importer.ManagerConfig{
		Store:          importStore,
		Catalog:        catalogPort,
		Storage:        storageMgr,
		MusicRootDir:   cfg.MusicRootDir,
		ImportDir:      cfg.MusicImportDir,
		MaxUploadBytes: cfg.ImportMaxUploadBytes,
		Logger:         log,
	})
	emailAuth := identity.NewEmailAuth(authSvc, authStore, codeMailer, cfg.EmailCodeKey)
	authHandlers := httpx.NewAuthHandlers(authSvc, cfg.CookieSecure, cfg.SessionIdleTTL, log, emailAuth)
	emailAuth.SetLogger(log)
	accountHandlers := httpx.NewAccountHandlers(authSvc, log, emailAuth)
	libraryHandlers := httpx.NewLibraryHandlers(catalogPort, log)
	libraryHandlers.SetEmbeddedCover(importer.NewEmbeddedCoverLoader(catalogPort, cfg.MusicRootDir))
	libraryCRUDHandlers := httpx.NewLibraryCRUDHandlers(catalogPort, importMgr, musicStore, log)
	musicHandlers := httpx.NewMusicHandlers(musicStore, log).WithCatalog(catalogPort)
	importHandlers := httpx.NewImportHandlers(importMgr, cfg.ImportMaxUploadBytes, log)
	storageHandlers := httpx.NewStorageHandlers(storageMgr, log)

	// Start sequential YouTube/MP3 import queue worker (cancels cleanly on Shutdown).
	importMgr.Start(cleanupCtx, bgWG)

	// Lightweight periodic expired-session cleanup goroutine (G-006: no worker package).
	bgWG.Add(1)
	go func() {
		defer bgWG.Done()
		ticker := time.NewTicker(15 * time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-cleanupCtx.Done():
				return
			case <-ticker.C:
				if removed, cErr := authSvc.CleanupExpiredSessions(cleanupCtx); cErr != nil && !errors.Is(cErr, context.Canceled) {
					log.Warn("session cleanup failed", slog.String("error", cErr.Error()))
				} else if removed > 0 {
					log.Info("expired sessions cleaned up", slog.Int64("removed", removed))
				}
			}
		}
	}()

	loginLimiter := httpx.NewRateLimiter(0.2, 5, httpx.DefaultRateLimitMaxEntries)
	apiLimiter := httpx.NewRateLimiter(10, 30, httpx.DefaultRateLimitMaxEntries)
	seekLimiter := httpx.NewRateLimiter(15, 60, httpx.DefaultRateLimitMaxEntries)
	requireAuth := httpx.RequireSession(authStore, cfg.CookieSecure, cfg.SessionIdleTTL, log)
	requireAdmin := httpx.RequireAdmin()
	csrfCheck := httpx.PostAuthCSRF()

	authRead := func(fn http.HandlerFunc) http.Handler {
		return httpx.Chain(fn, apiLimiter.Middleware(), requireAuth)
	}
	authMut := func(fn http.HandlerFunc) http.Handler {
		return httpx.Chain(fn, apiLimiter.Middleware(), requireAuth, csrfCheck)
	}
	adminRead := func(fn http.HandlerFunc) http.Handler {
		return httpx.Chain(fn, apiLimiter.Middleware(), requireAuth, requireAdmin)
	}
	adminMut := func(fn http.HandlerFunc) http.Handler {
		return httpx.Chain(fn, apiLimiter.Middleware(), requireAuth, requireAdmin, csrfCheck)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", healthHandler.Healthz)
	mux.HandleFunc("GET /readyz", healthHandler.Readyz)

	// Authentication & account self-service endpoints.
	mux.Handle("POST /api/v1/auth/login", loginLimiter.Middleware()(http.HandlerFunc(authHandlers.HandleLogin)))
	codeLimiter := httpx.NewRateLimiter(0.2, 6, httpx.DefaultRateLimitMaxEntries)
	mux.Handle("POST /api/v1/auth/verify-code", codeLimiter.Middleware()(http.HandlerFunc(authHandlers.HandleVerifyCode)))
	mux.Handle("POST /api/v1/auth/register/request", loginLimiter.Middleware()(authHandlers.RegisterRequest(authStore)))
	mux.Handle("POST /api/v1/auth/register/confirm", codeLimiter.Middleware()(authHandlers.RegisterConfirm(authStore)))
	mux.Handle("POST /api/v1/auth/reset/request", loginLimiter.Middleware()(http.HandlerFunc(authHandlers.HandleRequestReset)))
	mux.Handle("POST /api/v1/auth/reset/confirm", codeLimiter.Middleware()(http.HandlerFunc(authHandlers.HandleConfirmReset)))
	mux.Handle("GET /api/v1/auth/me", authRead(authHandlers.HandleMe))
	mux.Handle("POST /api/v1/auth/logout", authMut(authHandlers.HandleLogout))
	mux.Handle("POST /api/v1/auth/password", httpx.Chain(http.HandlerFunc(accountHandlers.HandleChangePassword), loginLimiter.Middleware(), requireAuth, csrfCheck))
	mux.Handle("GET /api/v1/auth/sessions", authRead(accountHandlers.HandleListSessions))
	mux.Handle("DELETE /api/v1/auth/sessions/{id}", authMut(accountHandlers.HandleRevokeSession))

	// Media catalog & cover art facade endpoints (never expose Gonic URLs or credentials).
	mux.Handle("GET /api/v1/library/folders", authRead(libraryHandlers.HandleMusicFolders))
	mux.Handle("GET /api/v1/library/albums", authRead(libraryHandlers.HandleListAlbums))
	mux.Handle("GET /api/v1/library/singles", authRead(libraryHandlers.HandleListSingles))
	mux.Handle("GET /api/v1/library/albums/{id}", authRead(libraryHandlers.HandleGetAlbum))
	mux.Handle("PATCH /api/v1/library/albums/{id}", adminMut(libraryCRUDHandlers.HandleUpdateAlbum))
	mux.Handle("DELETE /api/v1/library/albums/{id}", adminMut(libraryCRUDHandlers.HandleDeleteAlbum))
	mux.Handle("GET /api/v1/library/artists", authRead(libraryHandlers.HandleListArtists))
	mux.Handle("GET /api/v1/library/artists/{id}", authRead(libraryHandlers.HandleGetArtist))
	mux.Handle("PATCH /api/v1/library/artists/{id}", adminMut(libraryCRUDHandlers.HandleUpdateArtist))
	mux.Handle("DELETE /api/v1/library/artists/{id}", adminMut(libraryCRUDHandlers.HandleDeleteArtist))
	mux.Handle("GET /api/v1/library/tracks/{id}", authRead(libraryHandlers.HandleGetTrack))
	mux.Handle("PATCH /api/v1/library/tracks/{id}", adminMut(libraryCRUDHandlers.HandleUpdateTrack))
	mux.Handle("DELETE /api/v1/library/tracks/{id}", adminMut(libraryCRUDHandlers.HandleDeleteTrack))
	mux.Handle("GET /api/v1/library/search", authRead(libraryHandlers.HandleSearch))
	mux.Handle("GET /api/v1/library/cover/{coverID}", httpx.Chain(http.HandlerFunc(libraryHandlers.HandleCoverArt), seekLimiter.Middleware(), requireAuth))

	// App-owned user data endpoints (strictly scoped to caller user_id).
	collections := httpx.CollectionHandlers{Store: musicStore}
	mux.Handle("GET /api/v1/collections", authRead(collections.List))
	mux.Handle("PUT /api/v1/collections/{kind}/{id}", authMut(collections.Mutate))
	mux.Handle("DELETE /api/v1/collections/{kind}/{id}", authMut(collections.Mutate))
	mux.Handle("GET /api/v1/favorites", authRead(musicHandlers.HandleListFavorites))
	mux.Handle("DELETE /api/v1/favorites", authMut(musicHandlers.HandleClearFavorites))
	mux.Handle("PUT /api/v1/favorites/{trackID}", authMut(musicHandlers.HandleAddFavorite))
	mux.Handle("DELETE /api/v1/favorites/{trackID}", authMut(musicHandlers.HandleRemoveFavorite))

	shares := httpx.ShareHandlers{Store: musicStore}
	if multi, ok := catalogPort.(*gonic.MultiLibrary); ok {
		shares.CanReadTrack = multi.CanRead
	}
	mux.Handle("GET /api/v1/playlists/{id}/shares", authRead(shares.Manage))
	mux.Handle("POST /api/v1/playlists/{id}/shares", authMut(shares.Manage))
	mux.Handle("DELETE /api/v1/playlists/{id}/shares/{recipient}", authMut(shares.Manage))
	mux.Handle("GET /api/v1/shared-playlists", authRead(shares.Read))
	mux.Handle("GET /api/v1/shared-playlists/{id}", authRead(shares.Read))
	mux.Handle("POST /api/v1/shared-playlists/{id}/batch", authMut(shares.Batch()))
	mux.Handle("POST /api/v1/playlists/{id}/batch", authMut(httpx.PlaylistBatchHandler(musicStore)))
	mux.Handle("GET /api/v1/playlists", authRead(musicHandlers.HandleListPlaylists))
	mux.Handle("POST /api/v1/playlists", authMut(musicHandlers.HandleCreatePlaylist))
	mux.Handle("GET /api/v1/playlists/{id}", authRead(musicHandlers.HandleGetPlaylist))
	mux.Handle("PATCH /api/v1/playlists/{id}", authMut(musicHandlers.HandleUpdatePlaylist))
	mux.Handle("DELETE /api/v1/playlists/{id}", authMut(musicHandlers.HandleDeletePlaylist))
	mux.Handle("POST /api/v1/playlists/{id}/tracks", authMut(musicHandlers.HandleAddPlaylistTrack))
	mux.Handle("DELETE /api/v1/playlists/{id}/tracks/{entryID}", authMut(musicHandlers.HandleRemovePlaylistTrack))
	mux.Handle("PUT /api/v1/playlists/{id}/tracks/order", authMut(musicHandlers.HandleReorderPlaylistTracks))

	remote := &httpx.RemotePlayback{}
	mux.Handle("GET /api/v1/remote", authRead(remote.ServeHTTP))
	mux.Handle("PUT /api/v1/remote/{device}", authMut(remote.ServeHTTP))
	mux.Handle("POST /api/v1/remote/{device}", authMut(remote.ServeHTTP))
	mux.Handle("DELETE /api/v1/remote/{device}", authMut(remote.ServeHTTP))
	mux.Handle("GET /api/v1/playlists/{id}/spoken", authRead(httpx.SpokenHandler(musicStore)))
	mux.Handle("PUT /api/v1/playlists/{id}/spoken", authMut(httpx.SpokenHandler(musicStore)))
	mux.Handle("GET /api/v1/resume", authRead(httpx.ResumeHandler(musicStore)))
	mux.Handle("PUT /api/v1/resume", authMut(httpx.ResumeHandler(musicStore)))
	mux.Handle("GET /api/v1/history", authRead(musicHandlers.HandleListHistory))
	mux.Handle("POST /api/v1/history", authMut(musicHandlers.HandleRecordHistory))
	mux.Handle("DELETE /api/v1/history", authMut(musicHandlers.HandleClearHistory))
	mux.Handle("DELETE /api/v1/history/{id}", authMut(musicHandlers.HandleDeleteHistoryEntry))

	// Music import endpoints (file/folder uploads & YouTube-to-MP3 queue).
	mux.Handle("GET /api/v1/imports", authRead(importHandlers.HandleListImports))
	mux.Handle("POST /api/v1/imports/upload", authMut(importHandlers.HandleUpload))
	mux.Handle("POST /api/v1/imports/youtube", authMut(importHandlers.HandleEnqueueYouTube))
	mux.Handle("POST /api/v1/imports/youtube/probe", authMut(importHandlers.HandleProbeYouTube))
	mux.Handle("POST /api/v1/imports/queue/pause", authMut(importHandlers.HandleSetQueuePaused))
	mux.Handle("POST /api/v1/imports/bulk/cancel", authMut(importHandlers.HandleBulkCancel))
	mux.Handle("POST /api/v1/imports/bulk/delete", authMut(importHandlers.HandleBulkDelete))
	mux.Handle("POST /api/v1/imports/bulk/retry", authMut(importHandlers.HandleBulkRetry))
	mux.Handle("PATCH /api/v1/imports/{id}", authMut(importHandlers.HandleUpdateImport))
	mux.Handle("DELETE /api/v1/imports/{id}", authMut(importHandlers.HandleDeleteImport))
	mux.Handle("POST /api/v1/imports/{id}/cancel", authMut(importHandlers.HandleCancelImport))
	mux.Handle("POST /api/v1/imports/{id}/retry", authMut(importHandlers.HandleRetryImport))
	mux.Handle("DELETE /api/v1/imports/completed", authMut(importHandlers.HandleClearCompleted))

	// Admin-only family management & Gonic library scan endpoints.
	mux.Handle("GET /api/v1/admin/users", adminRead(accountHandlers.HandleListUsers))
	mux.Handle("POST /api/v1/admin/users", adminMut(accountHandlers.HandleCreateUser))
	mux.Handle("PATCH /api/v1/admin/users/{id}", adminMut(accountHandlers.HandleUpdateUser))
	mux.Handle("DELETE /api/v1/admin/users/{id}", adminMut(accountHandlers.HandleDeleteUser))
	mux.Handle("PUT /api/v1/admin/users/{id}/email", adminMut(authHandlers.HandleSetAuthEmail))
	mux.Handle("POST /api/v1/admin/users/{id}/password", adminMut(accountHandlers.HandleResetUserPassword))
	mux.Handle("POST /api/v1/admin/library/scan", adminMut(libraryHandlers.HandleStartScan))
	mux.Handle("GET /api/v1/admin/library/scan/status", adminRead(libraryHandlers.HandleScanStatus))
	mux.Handle("GET /api/v1/admin/storage", adminRead(storageHandlers.HandleGetStorage))
	mux.Handle("PUT /api/v1/admin/storage", adminMut(storageHandlers.HandleUpdateStorage))
	mux.Handle("GET /api/v1/admin/storage/files", adminRead(storageHandlers.HandleListStorageFiles))
	mux.Handle("POST /api/v1/admin/storage/files/delete", adminMut(storageHandlers.HandleDeleteStorageFiles))
	mux.Handle("POST /api/v1/admin/storage/purge", adminMut(storageHandlers.HandlePurgeStorage))

	// Streaming proxy route is now protected behind Step 9 AuthN (Phase 3) and seek rate limiter.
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
	streamChain := httpx.Chain(streamProxy, seekLimiter.Middleware(), requireAuth)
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
		Auth:          authSvc,
		Health:        healthHandler,
		Server:        srv,
		cancelStreams: cancelStreams,
		cancelCleanup: cancelCleanup,
		streamWG:      streamWG,
		bgWG:          bgWG,
	}, nil
}

// Shutdown executes the deterministic ADR-0003 / ARCH-013 lifecycle:
//  1. Mark /readyz = 503 Not Ready immediately.
//  2. Wait preDrainDelay (1s in prod) so proxies stop sending new traffic.
//  3. Cancel dedicated streamShutdownCtx (active streams exit promptly), cancel cleanup ticker,
//     and call http.Server.Shutdown (short JSON requests drain cleanly under BaseContext).
//  4. Wait for active stream & background goroutines.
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
	a.cancelCleanup()

	shutdownCtx, cancel := context.WithTimeout(parent, a.Config.ShutdownTimeout)
	defer cancel()
	srvErr := a.Server.Shutdown(shutdownCtx)
	a.streamWG.Wait()
	a.bgWG.Wait()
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

func runBootstrapAdminCLI(args []string, log *slog.Logger) int {
	if log == nil {
		log = logger.New(io.Discard, slog.LevelInfo)
	}
	// The CLI also supports initial provisioning without an SMTP connection.
	fs := flag.NewFlagSet("bootstrap-admin", flag.ContinueOnError)
	username := fs.String("username", "", "initial admin username (3-32 chars [a-zA-Z0-9._-] or valid email address)")
	passwordFile := fs.String("password-file", "", "path to file containing initial admin password")
	if err := fs.Parse(args); err != nil {
		log.Error("invalid bootstrap-admin flags", slog.String("error", err.Error()))
		return 2
	}

	user := strings.TrimSpace(*username)
	if user == "" {
		fmt.Fprintln(os.Stderr, "usage: server bootstrap-admin --username <name> [--password-file <path>]")
		return 2
	}

	pwFile := strings.TrimSpace(*passwordFile)
	if pwFile == "" {
		pwFile = strings.TrimSpace(os.Getenv("MYPOP_BOOTSTRAP_PASSWORD_FILE"))
	}

	var password string
	if pwFile != "" {
		raw, err := os.ReadFile(pwFile)
		if err != nil {
			log.Error("failed to read password file", slog.String("error", err.Error()))
			return 1
		}
		password = strings.TrimRight(string(raw), "\r\n")
	} else {
		fmt.Fprint(os.Stderr, "Enter initial admin password (12-128 chars): ")
		line, err := bufio.NewReader(os.Stdin).ReadString('\n')
		if err != nil && !errors.Is(err, io.EOF) {
			log.Error("failed to read password from stdin", slog.String("error", err.Error()))
			return 1
		}
		password = strings.TrimRight(line, "\r\n")
	}

	sqlitePath := strings.TrimSpace(os.Getenv("SQLITE_PATH"))
	if sqlitePath == "" {
		sqlitePath = "./data/app.db"
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	db, err := sqlite.Open(ctx, sqlitePath, 2)
	if err != nil {
		log.Error("failed to open database", slog.String("error", err.Error()))
		return 1
	}
	defer func() { _ = db.Close(context.Background(), log) }()

	if err := migrations.Up(ctx, db.Writer); err != nil {
		log.Error("failed to apply migrations", slog.String("error", err.Error()))
		return 1
	}

	svc := identity.NewService(sqlite.NewAuthStore(db), identity.NewHasher(), 7*24*time.Hour, 30*24*time.Hour)
	created, err := svc.BootstrapAdmin(ctx, user, password)
	if err != nil {
		log.Error("bootstrap-admin failed", slog.String("error", err.Error()))
		return 1
	}
	log.Info("admin account bootstrapped",
		slog.String("user_id", created.ID),
		slog.String("username", created.Username),
		slog.String("role", string(created.Role)),
	)
	return 0
}
