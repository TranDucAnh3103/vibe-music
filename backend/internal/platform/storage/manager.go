package storage

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

const (
	// DefaultQuotaBytes is the default shared storage quota (10 GiB).
	DefaultQuotaBytes int64 = 10 << 30
	// MinQuotaBytes is the minimum admin-selectable storage quota (1 GiB).
	MinQuotaBytes int64 = 1 << 30
	// MaxQuotaBytes is the maximum admin-selectable storage quota (10 TiB).
	MaxQuotaBytes int64 = 10 << 40

	// DefaultMaxUploadBytes is the default per-file audio upload limit (64 MiB).
	DefaultMaxUploadBytes int64 = 64 << 20
	// MinUploadBytes is the minimum per-file audio upload limit (1 MiB).
	MinUploadBytes int64 = 1 << 20
	// MaxUploadBytes is the maximum per-file audio upload limit (256 MiB).
	MaxUploadBytes int64 = 256 << 20

	defaultVPSRootPath   = "/srv/vibe-music"
	defaultImportSubpath = "imports"
)

// Config configures the shared storage policy and quota manager.
type Config struct {
	Store             ports.StorageSettingsStore
	DefaultVPSRoot    string
	DefaultQuotaBytes int64
	DefaultMaxUpload  int64
	MusicRootDir      string
	FallbackImportDir string
	DataDir           string
	BackupsDir        string
}

// Manager implements ports.StorageService with live disk-usage scanning and DB-backed overrides.
type Manager struct {
	store             ports.StorageSettingsStore
	defaultVPSRoot    string
	defaultQuotaBytes int64
	defaultMaxUpload  int64
	musicRootDir      string
	fallbackImportDir string
	dataDir           string
	backupsDir        string

	mu     sync.RWMutex
	cached *ports.StorageSettings
}

// NewManager constructs a storage Manager with safe 10 GiB defaults.
func NewManager(cfg Config) *Manager {
	vpsRoot := strings.TrimSpace(cfg.DefaultVPSRoot)
	if vpsRoot == "" {
		vpsRoot = defaultVPSRootPath
	}
	quota := cfg.DefaultQuotaBytes
	if quota < MinQuotaBytes || quota > MaxQuotaBytes {
		quota = DefaultQuotaBytes
	}
	maxUp := cfg.DefaultMaxUpload
	if maxUp < MinUploadBytes || maxUp > MaxUploadBytes {
		maxUp = DefaultMaxUploadBytes
	}
	return &Manager{
		store:             cfg.Store,
		defaultVPSRoot:    vpsRoot,
		defaultQuotaBytes: quota,
		defaultMaxUpload:  maxUp,
		musicRootDir:      strings.TrimSpace(cfg.MusicRootDir),
		fallbackImportDir: strings.TrimSpace(cfg.FallbackImportDir),
		dataDir:           strings.TrimSpace(cfg.DataDir),
		backupsDir:        strings.TrimSpace(cfg.BackupsDir),
	}
}

func (m *Manager) defaults() ports.StorageSettings {
	return ports.StorageSettings{
		VPSRootPath:    m.defaultVPSRoot,
		ImportSubpath:  defaultImportSubpath,
		QuotaBytes:     m.defaultQuotaBytes,
		MaxUploadBytes: m.defaultMaxUpload,
	}
}

// GetSettings returns the active policy (persisted override or env/10 GiB defaults).
func (m *Manager) GetSettings(ctx context.Context) (ports.StorageSettings, error) {
	m.mu.RLock()
	if m.cached != nil {
		cp := *m.cached
		m.mu.RUnlock()
		return cp, nil
	}
	m.mu.RUnlock()

	if m.store == nil {
		return m.defaults(), nil
	}
	st, err := m.store.GetStorageSettings(ctx)
	if err != nil {
		if errors.Is(err, ports.ErrNotFound) {
			return m.defaults(), nil
		}
		return ports.StorageSettings{}, err
	}
	m.mu.Lock()
	cp := *st
	m.cached = &cp
	m.mu.Unlock()
	return *st, nil
}

// UpdateSettings validates and persists updated VPS root path, import subfolder, quota, and max upload size.
func (m *Manager) UpdateSettings(ctx context.Context, upd ports.StorageSettingsUpdate) (*ports.StorageStatus, error) {
	cleanRoot, err := validateVPSRoot(upd.VPSRootPath)
	if err != nil {
		return nil, err
	}
	cleanSub, err := validateImportSubpath(upd.ImportSubpath)
	if err != nil {
		return nil, err
	}
	if upd.QuotaBytes < MinQuotaBytes || upd.QuotaBytes > MaxQuotaBytes {
		return nil, fmt.Errorf("%w: quota_bytes must be between 1 GiB and 10 TiB", ports.ErrInvalidStorageConfig)
	}
	if upd.MaxUploadBytes < MinUploadBytes || upd.MaxUploadBytes > MaxUploadBytes {
		return nil, fmt.Errorf("%w: max_upload_bytes must be between 1 MiB and 256 MiB", ports.ErrInvalidStorageConfig)
	}

	next := &ports.StorageSettings{
		VPSRootPath:    cleanRoot,
		ImportSubpath:  cleanSub,
		QuotaBytes:     upd.QuotaBytes,
		MaxUploadBytes: upd.MaxUploadBytes,
		UpdatedAt:      time.Now().UTC(),
	}
	if m.store != nil {
		if err := m.store.UpsertStorageSettings(ctx, next); err != nil {
			return nil, err
		}
	}
	m.mu.Lock()
	cp := *next
	m.cached = &cp
	m.mu.Unlock()

	return m.GetStatus(ctx)
}

// ResolveImportDir returns the active container import directory under MusicRootDir (or fallback).
func (m *Manager) ResolveImportDir(ctx context.Context) string {
	settings, err := m.GetSettings(ctx)
	if err != nil {
		settings = m.defaults()
	}
	if m.musicRootDir != "" {
		sub := settings.ImportSubpath
		if sub == "" {
			sub = defaultImportSubpath
		}
		candidate := filepath.Join(m.musicRootDir, filepath.FromSlash(sub))
		if insideRoot(m.musicRootDir, candidate) {
			return candidate
		}
		return filepath.Join(m.musicRootDir, defaultImportSubpath)
	}
	return m.fallbackImportDir
}

// MaxUploadBytes returns the active per-file upload limit.
func (m *Manager) MaxUploadBytes(ctx context.Context) int64 {
	settings, err := m.GetSettings(ctx)
	if err != nil || settings.MaxUploadBytes < MinUploadBytes {
		return m.defaultMaxUpload
	}
	return settings.MaxUploadBytes
}

// GetStatus measures live usage across music, data, and backup directories against the active quota.
func (m *Manager) GetStatus(ctx context.Context) (*ports.StorageStatus, error) {
	settings, err := m.GetSettings(ctx)
	if err != nil {
		return nil, err
	}
	importDir := m.ResolveImportDir(ctx)

	musicRoot := m.musicRootDir
	if musicRoot == "" {
		musicRoot = m.fallbackImportDir
	}

	var (
		musicBytes int64
		musicFiles int
	)
	if musicRoot != "" {
		musicBytes, musicFiles = dirSize(ctx, musicRoot)
	}

	var importsBytes int64
	if importDir != "" {
		importsBytes, _ = dirSize(ctx, importDir)
	}

	var dataBytes int64
	if m.dataDir != "" {
		dataBytes, _ = dirSize(ctx, m.dataDir)
	}

	var backupsBytes int64
	if m.backupsDir != "" {
		backupsBytes, _ = dirSize(ctx, m.backupsDir)
	}

	totalUsed := musicBytes + dataBytes + backupsBytes
	remaining := settings.QuotaBytes - totalUsed
	if remaining < 0 {
		remaining = 0
	}
	pct := 0.0
	if settings.QuotaBytes > 0 {
		pct = float64(totalUsed) * 100.0 / float64(settings.QuotaBytes)
		if pct > 100.0 {
			pct = 100.0
		}
	}

	vpsRoot := strings.TrimRight(settings.VPSRootPath, "/")
	if vpsRoot == "" {
		vpsRoot = defaultVPSRootPath
	}
	vpsMusic := path.Join(vpsRoot, "music")
	vpsImports := path.Join(vpsMusic, settings.ImportSubpath)

	return &ports.StorageStatus{
		Settings: settings,
		Usage: ports.StorageUsage{
			MusicBytes:     musicBytes,
			ImportsBytes:   importsBytes,
			DataBytes:      dataBytes,
			BackupsBytes:   backupsBytes,
			TotalUsedBytes: totalUsed,
			QuotaBytes:     settings.QuotaBytes,
			RemainingBytes: remaining,
			UsedPercent:    pct,
			QuotaExceeded:  totalUsed >= settings.QuotaBytes,
			MusicFileCount: musicFiles,
		},
		Paths: ports.StoragePaths{
			ContainerMusicRoot:  musicRoot,
			ContainerImportDir:  importDir,
			ContainerDataDir:    m.dataDir,
			ContainerBackupsDir: m.backupsDir,
			VPSMusicDir:         vpsMusic,
			VPSImportsDir:       vpsImports,
			VPSDataDir:          path.Join(vpsRoot, "data"),
			VPSBackupsDir:       path.Join(vpsRoot, "backups"),
			VPSGonicDataDir:     path.Join(vpsRoot, "gonic/data"),
			VPSGonicCacheDir:    path.Join(vpsRoot, "gonic/cache"),
		},
	}, nil
}

// CheckQuota verifies that TotalUsedBytes + incomingBytes does not exceed QuotaBytes.
func (m *Manager) CheckQuota(ctx context.Context, incomingBytes int64) error {
	if incomingBytes < 0 {
		incomingBytes = 0
	}
	status, err := m.GetStatus(ctx)
	if err != nil {
		return err
	}
	if status.Usage.TotalUsedBytes+incomingBytes > status.Usage.QuotaBytes {
		return fmt.Errorf(
			"%w: used %s of %s limit; ask an admin to increase storage quota in Settings",
			ports.ErrStorageQuotaExceeded,
			formatGiB(status.Usage.TotalUsedBytes),
			formatGiB(status.Usage.QuotaBytes),
		)
	}
	return nil
}

func validateVPSRoot(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if s == "" || !strings.HasPrefix(s, "/") {
		return "", fmt.Errorf("%w: vps_root_path must be an absolute Unix path starting with '/'", ports.ErrInvalidStorageConfig)
	}
	if strings.Contains(s, "..") || strings.Contains(s, `\`) || strings.ContainsAny(s, "\r\n\t") {
		return "", fmt.Errorf("%w: vps_root_path must not contain '..', backslashes, or control characters", ports.ErrInvalidStorageConfig)
	}
	for _, r := range s {
		if unicode.IsControl(r) {
			return "", fmt.Errorf("%w: vps_root_path contains control characters", ports.ErrInvalidStorageConfig)
		}
	}
	cleaned := path.Clean(s)
	if cleaned == "/" || len(cleaned) < 2 || len(cleaned) > 256 {
		return "", fmt.Errorf("%w: vps_root_path must be a dedicated directory (not '/') between 2 and 256 characters", ports.ErrInvalidStorageConfig)
	}
	return cleaned, nil
}

func validateImportSubpath(raw string) (string, error) {
	s := strings.TrimSpace(strings.ReplaceAll(raw, `\`, "/"))
	if s == "" {
		return defaultImportSubpath, nil
	}
	if strings.HasPrefix(s, "/") || strings.Contains(s, "..") || strings.ContainsAny(s, "\r\n\t") {
		return "", fmt.Errorf("%w: import_subpath must be a relative folder path without '..'", ports.ErrInvalidStorageConfig)
	}
	parts := strings.Split(s, "/")
	cleanParts := make([]string, 0, len(parts))
	for _, seg := range parts {
		seg = strings.TrimSpace(seg)
		if seg == "" || seg == "." {
			continue
		}
		if seg == ".." {
			return "", fmt.Errorf("%w: import_subpath must not contain '..'", ports.ErrInvalidStorageConfig)
		}
		for _, r := range seg {
			if unicode.IsControl(r) || r == '<' || r == '>' || r == ':' || r == '"' || r == '|' || r == '?' || r == '*' {
				return "", fmt.Errorf("%w: import_subpath contains invalid characters", ports.ErrInvalidStorageConfig)
			}
		}
		cleanParts = append(cleanParts, seg)
	}
	if len(cleanParts) == 0 {
		return defaultImportSubpath, nil
	}
	if len(cleanParts) > 3 {
		return "", fmt.Errorf("%w: import_subpath supports at most 3 nested folder levels", ports.ErrInvalidStorageConfig)
	}
	return strings.Join(cleanParts, "/"), nil
}

func insideRoot(root, target string) bool {
	absRoot, err := filepath.Abs(root)
	if err != nil {
		return false
	}
	absTarget, err := filepath.Abs(target)
	if err != nil {
		return false
	}
	rel, err := filepath.Rel(absRoot, absTarget)
	if err != nil {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

func dirSize(ctx context.Context, root string) (int64, int) {
	var (
		total int64
		count int
	)
	_ = filepath.WalkDir(root, func(_ string, d fs.DirEntry, err error) error {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil || d == nil {
			return nil
		}
		// Skip symlinks to prevent double counting or escaping mount boundaries.
		if d.Type()&fs.ModeSymlink != 0 {
			return nil
		}
		if d.IsDir() {
			return nil
		}
		info, iErr := d.Info()
		if iErr != nil {
			return nil
		}
		total += info.Size()
		count++
		return nil
	})
	return total, count
}

func formatGiB(b int64) string {
	const gib = float64(1 << 30)
	return fmt.Sprintf("%.2f GiB", float64(b)/gib)
}
