package storage

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path"
	"path/filepath"
	"sort"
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
	maxListStorageFiles  = 1000
	maxDeleteBatchFiles  = 500
)

var audioFileExts = map[string]struct{}{
	".mp3":  {},
	".flac": {},
	".m4a":  {},
	".ogg":  {},
	".opus": {},
	".wav":  {},
	".aac":  {},
	".wma":  {},
	".alac": {},
	".aiff": {},
}

// MediaRefCleaner removes orphaned user media references after VPS file deletion.
type MediaRefCleaner interface {
	DeleteTrackRefs(ctx context.Context, trackID string) error
	PurgeAllMediaRefs(ctx context.Context) (int64, error)
}

// ImportJobCleaner removes orphaned import_jobs rows after VPS file deletion.
type ImportJobCleaner interface {
	DeleteJobsByPaths(ctx context.Context, relPaths []string) (int64, error)
	DeleteAllJobs(ctx context.Context) (int64, error)
}

// Config configures the shared storage policy and quota manager.
type Config struct {
	Store             ports.StorageSettingsStore
	MediaCleaner      MediaRefCleaner
	ImportCleaner     ImportJobCleaner
	Catalog           ports.MediaCatalogPort
	Logger            *slog.Logger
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
	mediaCleaner      MediaRefCleaner
	importCleaner     ImportJobCleaner
	catalog           ports.MediaCatalogPort
	log               *slog.Logger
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
		mediaCleaner:      cfg.MediaCleaner,
		importCleaner:     cfg.ImportCleaner,
		catalog:           cfg.Catalog,
		log:               cfg.Logger,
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

	// Enforce path immutability while stored music files exist on disk.
	current, err := m.GetSettings(ctx)
	if err != nil {
		return nil, err
	}
	musicRoot := m.effectiveMusicRoot()
	importDir := m.ResolveImportDir(ctx)
	var musicBytes, importsBytes int64
	var musicFiles, importsFiles int
	if musicRoot != "" {
		musicBytes, musicFiles = dirSize(ctx, musicRoot)
	}
	if importDir != "" {
		importsBytes, importsFiles = dirSize(ctx, importDir)
	}
	if cleanRoot != current.VPSRootPath && (musicFiles > 0 || musicBytes > 0 || importsBytes > 0) {
		return nil, fmt.Errorf("%w: vps_root_path cannot be changed while music storage contains files; delete stored files first", ports.ErrStoragePathLocked)
	}
	if cleanSub != current.ImportSubpath && (importsFiles > 0 || importsBytes > 0) {
		return nil, fmt.Errorf("%w: import_subpath cannot be changed while the import folder contains files; delete stored files first", ports.ErrStoragePathLocked)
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

	var (
		importsBytes int64
		importsFiles int
	)
	if importDir != "" {
		importsBytes, importsFiles = dirSize(ctx, importDir)
	}

	rootLocked := musicFiles > 0 || musicBytes > 0 || importsBytes > 0
	importLocked := importsFiles > 0 || importsBytes > 0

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
			MusicBytes:          musicBytes,
			ImportsBytes:        importsBytes,
			DataBytes:           dataBytes,
			BackupsBytes:        backupsBytes,
			TotalUsedBytes:      totalUsed,
			QuotaBytes:          settings.QuotaBytes,
			RemainingBytes:      remaining,
			UsedPercent:         pct,
			QuotaExceeded:       totalUsed >= settings.QuotaBytes,
			MusicFileCount:      musicFiles,
			ImportsFileCount:    importsFiles,
			RootPathLocked:      rootLocked,
			ImportSubpathLocked: importLocked,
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

func (m *Manager) effectiveMusicRoot() string {
	if m.musicRootDir != "" {
		return m.musicRootDir
	}
	return m.fallbackImportDir
}

// ListFiles returns a sorted, symlink-safe listing of regular files inside the VPS music root.
func (m *Manager) ListFiles(ctx context.Context) (*ports.StorageFileList, error) {
	settings, err := m.GetSettings(ctx)
	if err != nil {
		return nil, err
	}
	musicRoot := m.effectiveMusicRoot()
	out := &ports.StorageFileList{
		Files: make([]ports.StorageFileEntry, 0),
	}
	if musicRoot == "" {
		return out, nil
	}
	importPrefix := strings.Trim(path.Clean(strings.ReplaceAll(settings.ImportSubpath, `\`, "/")), "/")
	if importPrefix == "." {
		importPrefix = ""
	}
	if _, statErr := os.Stat(musicRoot); errors.Is(statErr, os.ErrNotExist) {
		return out, nil
	}

	err = filepath.WalkDir(musicRoot, func(fullPath string, d fs.DirEntry, walkErr error) error {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if walkErr != nil || d == nil {
			return nil
		}
		if d.Type()&fs.ModeSymlink != 0 || d.IsDir() {
			return nil
		}
		info, iErr := d.Info()
		if iErr != nil {
			return nil
		}
		rel, rErr := filepath.Rel(musicRoot, fullPath)
		if rErr != nil {
			return nil
		}
		relSlash := filepath.ToSlash(rel)
		if strings.HasPrefix(relSlash, "..") {
			return nil
		}
		out.TotalCount++
		out.TotalBytes += info.Size()
		if len(out.Files) >= maxListStorageFiles {
			out.Truncated = true
			return nil
		}
		ext := strings.ToLower(filepath.Ext(info.Name()))
		_, isAudio := audioFileExts[ext]
		inImports := importPrefix != "" && (strings.HasPrefix(relSlash, importPrefix+"/") || relSlash == importPrefix)
		out.Files = append(out.Files, ports.StorageFileEntry{
			Path:       relSlash,
			Name:       info.Name(),
			SizeBytes:  info.Size(),
			ModifiedAt: info.ModTime().UTC(),
			Ext:        ext,
			IsAudio:    isAudio,
			InImports:  inImports,
		})
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("list storage files: %w", err)
	}
	sort.Slice(out.Files, func(i, j int) bool {
		return out.Files[i].Path < out.Files[j].Path
	})
	return out, nil
}

// DeleteFiles deletes one or more selected regular files strictly inside the VPS music root
// and removes matching DB references (catalog tracks & import_jobs) to prevent orphan records.
func (m *Manager) DeleteFiles(ctx context.Context, relPaths []string) (*ports.StorageDeleteResult, error) {
	if len(relPaths) == 0 {
		return nil, fmt.Errorf("%w: paths must contain at least 1 file", ports.ErrInvalidStorageConfig)
	}
	if len(relPaths) > maxDeleteBatchFiles {
		return nil, fmt.Errorf("%w: cannot delete more than %d files at once", ports.ErrInvalidStorageConfig, maxDeleteBatchFiles)
	}
	settings, err := m.GetSettings(ctx)
	if err != nil {
		return nil, err
	}
	musicRoot := m.effectiveMusicRoot()
	if musicRoot == "" {
		return nil, fmt.Errorf("%w: music root directory is not configured", ports.ErrInvalidStorageConfig)
	}
	realRoot, err := filepath.EvalSymlinks(musicRoot)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			status, _ := m.GetStatus(ctx)
			return &ports.StorageDeleteResult{
				MissingFiles: len(relPaths),
				DeletedPaths: []string{},
				Errors:       []string{},
				Status:       status,
			}, nil
		}
		return nil, fmt.Errorf("resolve music root: %w", err)
	}
	importDir := m.ResolveImportDir(ctx)
	importPrefix := strings.Trim(path.Clean(strings.ReplaceAll(settings.ImportSubpath, `\`, "/")), "/")

	res := &ports.StorageDeleteResult{
		DeletedPaths: make([]string, 0, len(relPaths)),
		Errors:       make([]string, 0),
	}
	seen := make(map[string]struct{}, len(relPaths))
	matchSet := make(map[string]struct{}, len(relPaths)*2)
	importVariants := make([]string, 0, len(relPaths)*2)

	for _, raw := range relPaths {
		norm := strings.TrimSpace(strings.ReplaceAll(raw, `\`, "/"))
		norm = strings.TrimPrefix(norm, "./")
		if norm == "" || strings.HasPrefix(norm, "/") {
			res.Errors = append(res.Errors, fmt.Sprintf("invalid path: %q", raw))
			continue
		}
		cleaned := filepath.Clean(filepath.FromSlash(norm))
		if cleaned == "." || cleaned == ".." || strings.HasPrefix(cleaned, ".."+string(filepath.Separator)) {
			res.Errors = append(res.Errors, fmt.Sprintf("invalid path: %q", raw))
			continue
		}
		normSlash := filepath.ToSlash(cleaned)
		if _, dup := seen[normSlash]; dup {
			continue
		}
		seen[normSlash] = struct{}{}

		candidate := filepath.Join(realRoot, cleaned)
		if !insideRoot(realRoot, candidate) {
			res.Errors = append(res.Errors, fmt.Sprintf("path escapes music root: %q", normSlash))
			continue
		}
		info, lErr := os.Lstat(candidate)
		if lErr != nil {
			if errors.Is(lErr, os.ErrNotExist) {
				res.MissingFiles++
				res.DeletedPaths = append(res.DeletedPaths, normSlash)
				addPathVariants(normSlash, importPrefix, matchSet, &importVariants)
				continue
			}
			res.Errors = append(res.Errors, fmt.Sprintf("stat %q: %v", normSlash, lErr))
			continue
		}
		if info.Mode()&os.ModeSymlink != 0 || !info.Mode().IsRegular() {
			res.Errors = append(res.Errors, fmt.Sprintf("refusing to delete non-regular entry: %q", normSlash))
			continue
		}
		realTarget, rErr := filepath.EvalSymlinks(candidate)
		if rErr != nil || !insideRoot(realRoot, realTarget) {
			res.Errors = append(res.Errors, fmt.Sprintf("path symlink escapes music root: %q", normSlash))
			continue
		}
		size := info.Size()
		if rmErr := os.Remove(realTarget); rmErr != nil {
			res.Errors = append(res.Errors, fmt.Sprintf("delete %q: %v", normSlash, rmErr))
			continue
		}
		res.DeletedFiles++
		res.FreedBytes += size
		res.DeletedPaths = append(res.DeletedPaths, normSlash)
		addPathVariants(normSlash, importPrefix, matchSet, &importVariants)
		pruneEmptyDirs(realRoot, importDir, filepath.Dir(realTarget))
	}

	if m.importCleaner != nil && len(importVariants) > 0 {
		cleanedJobs, cErr := m.importCleaner.DeleteJobsByPaths(ctx, importVariants)
		if cErr != nil {
			res.Errors = append(res.Errors, "Some import job references could not be cleaned.")
			if m.log != nil {
				m.log.Warn("cleanup import jobs after storage delete failed", slog.String("error", cErr.Error()))
			}
		} else {
			res.CleanedImportJobs = cleanedJobs
		}
	}

	if m.mediaCleaner != nil && m.catalog != nil && len(matchSet) > 0 {
		var incomplete bool
		res.DeletedTrackIDs, res.CleanedTracks, incomplete = m.cleanMatchingCatalogTracks(ctx, matchSet)
		if incomplete {
			res.Errors = append(res.Errors, "Some track references could not be cleaned.")
		}
	}

	m.triggerBestEffortScan(ctx)
	status, err := m.GetStatus(ctx)
	if err != nil {
		return nil, err
	}
	res.Status = status
	return res, nil
}

// PurgeMusicStorage force-removes all files and subdirectories strictly inside the VPS music root
// and purges all user media references & import_jobs rows so zero orphan records remain.
// User accounts, sessions, playlists, backups, and storage_settings are preserved.
func (m *Manager) PurgeMusicStorage(ctx context.Context) (*ports.StoragePurgeResult, error) {
	res := &ports.StoragePurgeResult{}
	musicRoot := m.effectiveMusicRoot()
	importDir := m.ResolveImportDir(ctx)

	if musicRoot != "" {
		if realRoot, err := filepath.EvalSymlinks(musicRoot); err == nil {
			realImport := ""
			if importDir != "" {
				if ri, iErr := filepath.EvalSymlinks(importDir); iErr == nil {
					realImport = ri
				}
			}
			var dirs []string
			_ = filepath.WalkDir(realRoot, func(fullPath string, d fs.DirEntry, walkErr error) error {
				if ctx.Err() != nil {
					return ctx.Err()
				}
				if walkErr != nil || d == nil {
					return nil
				}
				if fullPath == realRoot {
					return nil
				}
				if !insideRoot(realRoot, fullPath) {
					return nil
				}
				if d.Type()&fs.ModeSymlink != 0 {
					_ = os.Remove(fullPath)
					return nil
				}
				if d.IsDir() {
					if realImport == "" || fullPath != realImport {
						dirs = append(dirs, fullPath)
					}
					return nil
				}
				info, iErr := d.Info()
				var size int64
				if iErr == nil {
					size = info.Size()
				}
				if rmErr := os.Remove(fullPath); rmErr == nil {
					res.DeletedFiles++
					res.FreedBytes += size
				}
				return nil
			})
			// Remove empty subdirectories deepest-first while keeping musicRoot & importDir roots.
			for i := len(dirs) - 1; i >= 0; i-- {
				_ = os.Remove(dirs[i])
			}
			if importDir != "" && insideRoot(musicRoot, importDir) {
				_ = os.MkdirAll(importDir, 0o755)
			}
		} else if !errors.Is(err, os.ErrNotExist) {
			return nil, fmt.Errorf("resolve music root for purge: %w", err)
		}
	}

	if m.mediaCleaner != nil {
		cleaned, err := m.mediaCleaner.PurgeAllMediaRefs(ctx)
		if err != nil {
			return nil, fmt.Errorf("purge media database references: %w", err)
		}
		res.CleanedDBRows += cleaned
	}
	if m.importCleaner != nil {
		cleaned, err := m.importCleaner.DeleteAllJobs(ctx)
		if err != nil {
			return nil, fmt.Errorf("purge import jobs: %w", err)
		}
		res.CleanedDBRows += cleaned
	}

	m.triggerBestEffortScan(ctx)
	status, err := m.GetStatus(ctx)
	if err != nil {
		return nil, err
	}
	res.Status = status
	return res, nil
}

func addPathVariants(normSlash, importPrefix string, matchSet map[string]struct{}, variants *[]string) {
	matchSet[normSlash] = struct{}{}
	*variants = append(*variants, normSlash)
	if importPrefix != "" && importPrefix != "." && strings.HasPrefix(normSlash, importPrefix+"/") {
		trimmed := strings.TrimPrefix(normSlash, importPrefix+"/")
		if trimmed != "" {
			matchSet[trimmed] = struct{}{}
			*variants = append(*variants, trimmed)
		}
	}
}

func (m *Manager) cleanMatchingCatalogTracks(ctx context.Context, matchSet map[string]struct{}) ([]string, int, bool) {
	mayHaveTracks := false
	for filename := range matchSet {
		if fileKind(strings.ToLower(path.Ext(filename))) != "image" {
			mayHaveTracks = true
			break
		}
	}
	if !mayHaveTracks {
		return nil, 0, false
	}

	var deletedIDs []string
	seen := make(map[string]struct{})
	seenAlbums := make(map[string]struct{})
	cleaned := 0
	incomplete := false
	getAlbum := m.catalog.GetAlbum
	if indexed, ok := m.catalog.(interface {
		GetIndexedAlbum(context.Context, string) (*ports.AlbumDetail, error)
	}); ok {
		getAlbum = indexed.GetIndexedAlbum
	}
	const pageSize = 200
	for offset := 0; ; offset += pageSize {
		if ctx.Err() != nil {
			return deletedIDs, cleaned, true
		}
		albums, err := m.catalog.GetAlbumList(ctx, ports.AlbumListQuery{
			Type:   "alphabeticalByName",
			Size:   pageSize,
			Offset: offset,
		})
		if err != nil {
			return deletedIDs, cleaned, true
		}
		if len(albums) == 0 {
			break
		}
		previousAlbums := len(seenAlbums)
		for _, al := range albums {
			if _, duplicate := seenAlbums[al.ID]; duplicate {
				continue
			}
			seenAlbums[al.ID] = struct{}{}
			detail, dErr := getAlbum(ctx, al.ID)
			if dErr != nil || detail == nil {
				incomplete = true
				continue
			}
			for _, tr := range detail.Tracks {
				trPath := strings.TrimPrefix(filepath.ToSlash(strings.TrimSpace(tr.Path)), "/")
				if trPath == "" {
					continue
				}
				if _, hit := matchSet[trPath]; !hit {
					continue
				}
				if _, duplicate := seen[tr.ID]; duplicate {
					continue
				}
				seen[tr.ID] = struct{}{}
				deletedIDs = append(deletedIDs, tr.ID)
				if cErr := m.mediaCleaner.DeleteTrackRefs(ctx, tr.ID); cErr != nil {
					incomplete = true
					if m.log != nil {
						m.log.Warn("cleanup deleted track refs failed", slog.String("track_id", tr.ID), slog.String("error", cErr.Error()))
					}
					continue
				}
				cleaned++
			}
		}
		if len(albums) < pageSize {
			break
		}
		if len(seenAlbums) == previousAlbums {
			return deletedIDs, cleaned, true
		}
	}
	return deletedIDs, cleaned, incomplete
}

func (m *Manager) triggerBestEffortScan(ctx context.Context) {
	if m.catalog == nil {
		return
	}
	if _, err := m.catalog.StartScan(ctx); err != nil && !errors.Is(err, ports.ErrForbidden) && m.log != nil {
		m.log.Warn("best-effort library scan after storage cleanup failed", slog.String("error", err.Error()))
	}
}

func pruneEmptyDirs(realRoot, importDir, startDir string) {
	realImport := ""
	if importDir != "" {
		if ri, err := filepath.EvalSymlinks(importDir); err == nil {
			realImport = ri
		}
	}
	cur := filepath.Clean(startDir)
	for cur != realRoot && insideRoot(realRoot, cur) {
		if realImport != "" && cur == realImport {
			break
		}
		entries, err := os.ReadDir(cur)
		if err != nil || len(entries) > 0 {
			break
		}
		if err := os.Remove(cur); err != nil {
			break
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			break
		}
		cur = parent
	}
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
