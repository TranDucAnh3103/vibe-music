package importer

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

func (m *Manager) effectiveMusicRoot(ctx context.Context) string {
	if r := strings.TrimSpace(m.musicRootDir); r != "" {
		return r
	}
	if imp := m.effectiveImportDir(ctx); imp != "" {
		return filepath.Dir(imp)
	}
	return ""
}

// resolveSafeMusicFile validates that relPath resolves strictly to a regular file
// inside musicRoot (blocking traversal, absolute paths, and symlink escapes).
func resolveSafeMusicFile(musicRoot, relPath string) (string, error) {
	musicRoot = strings.TrimSpace(musicRoot)
	relPath = strings.TrimSpace(strings.ReplaceAll(relPath, "\\", "/"))
	if musicRoot == "" {
		return "", UnavailableError{Message: "MUSIC_ROOT_DIR is not configured on the server"}
	}
	if relPath == "" || strings.HasPrefix(relPath, "/") {
		return "", ValidationError{Message: "invalid track file path"}
	}
	cleaned := filepath.Clean(filepath.FromSlash(relPath))
	if cleaned == "." || cleaned == ".." || strings.HasPrefix(cleaned, ".."+string(filepath.Separator)) {
		return "", ValidationError{Message: "invalid track file path"}
	}
	absRoot, err := filepath.Abs(musicRoot)
	if err != nil {
		return "", err
	}
	realRoot, err := filepath.EvalSymlinks(absRoot)
	if err != nil {
		return "", fmt.Errorf("resolve music root: %w", err)
	}
	candidate := filepath.Join(realRoot, cleaned)
	if err := ensureInsideRoot(realRoot, candidate); err != nil {
		return "", ValidationError{Message: "track path escapes music root"}
	}
	info, err := os.Lstat(candidate)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return "", ports.ErrNotFound
		}
		return "", fmt.Errorf("stat track file: %w", err)
	}
	if info.Mode()&os.ModeSymlink != 0 || !info.Mode().IsRegular() {
		return "", ValidationError{Message: "track path is not a regular file"}
	}
	realTarget, err := filepath.EvalSymlinks(candidate)
	if err != nil {
		return "", fmt.Errorf("resolve track path: %w", err)
	}
	if err := ensureInsideRoot(realRoot, realTarget); err != nil {
		return "", ValidationError{Message: "track symlink escapes music root"}
	}
	return realTarget, nil
}

// UpdateTrackFile safely edits an indexed audio file's ID3v2.3 tags, optional cover art,
// and optional Artist/Album/ folder placement inside MUSIC_ROOT_DIR.
func (m *Manager) UpdateTrackFile(ctx context.Context, relPath string, req ports.LibraryFileUpdateRequest) (string, error) {
	if err := validateMetaFields(req.Year, req.TrackNumber); err != nil {
		return "", err
	}
	musicRoot := m.effectiveMusicRoot(ctx)
	absPath, err := resolveSafeMusicFile(musicRoot, relPath)
	if err != nil {
		return "", err
	}

	var coverExt string
	var coverBytes []byte
	if len(req.CoverData) > 0 {
		coverExt, coverBytes, err = validateCoverImage(bytes.NewReader(req.CoverData), req.CoverMIME, ports.MaxCoverUploadBytes)
		if err != nil {
			return "", err
		}
	}

	existing := probeAudioTags(ctx, m.runner, absPath)
	userMeta := cleanAudioMeta(audioMeta{
		Title:       req.Title,
		Artist:      req.Artist,
		AlbumArtist: req.AlbumArtist,
		Album:       req.Album,
		Genre:       req.Genre,
		Year:        req.Year,
		TrackNumber: req.TrackNumber,
	})
	effective := mergeAudioMeta(userMeta, existing)

	id, err := randomHexID()
	if err != nil {
		return "", err
	}

	var (
		coverJPGPath string
		coverCleanup func()
	)
	if len(coverBytes) > 0 {
		coverJPGPath, coverCleanup, err = writeCoverTempJPEG(ctx, m.runner, os.TempDir(), id, coverExt, coverBytes)
		if err != nil {
			return "", err
		}
		defer coverCleanup()
	}

	ext := strings.ToLower(filepath.Ext(absPath))
	srcDir := filepath.Dir(absPath)
	targetDir := srcDir
	importDir := m.effectiveImportDir(ctx)
	if req.Organize && importDir != "" && effective.hasOrgFields() {
		orgFolder := buildArtistAlbumFolder(effective)
		if orgFolder != "" {
			cand := filepath.Join(importDir, filepath.FromSlash(orgFolder))
			if ensureInsideRoot(musicRoot, cand) == nil {
				targetDir = cand
			}
		}
	}
	if err := mkdirAllPublic(musicRoot, targetDir); err != nil {
		return "", fmt.Errorf("prepare target album directory: %w", err)
	}

	stem := strings.TrimSuffix(filepath.Base(absPath), filepath.Ext(absPath))
	if effective.Title != "" && (userMeta.Title != "" || req.Organize) {
		if sanitized := sanitizeSegment(effective.Title); sanitized != "" {
			stem = formatTrackStem(sanitized, effective.TrackNumber)
		}
	} else if userMeta.TrackNumber > 0 {
		stem = formatTrackStem(stem, userMeta.TrackNumber)
	}
	if stem == "" {
		stem = "track"
	}

	finalPath := absPath
	if targetDir != srcDir || stem != strings.TrimSuffix(filepath.Base(absPath), filepath.Ext(absPath)) {
		cand := filepath.Join(targetDir, stem+ext)
		if !strings.EqualFold(cand, absPath) {
			finalPath = uniqueDestPath(targetDir, stem, ext)
		}
	}

	needsFFmpeg := userMeta.hasAny() || coverJPGPath != ""
	if needsFFmpeg {
		if _, ffErr := m.runner.LookPath("ffmpeg"); ffErr != nil {
			return "", UnavailableError{Message: "ffmpeg is not available to update track metadata"}
		}
		stageDir, stageCleanup, sErr := createStageDir(id)
		if sErr != nil {
			return "", fmt.Errorf("create staging directory: %w", sErr)
		}
		defer stageCleanup()
		stagedPath := filepath.Join(stageDir, "edit"+ext)
		ffArgs := buildFFmpegMetadataArgs(absPath, coverJPGPath, stagedPath, false, userMeta)
		if _, ffErr := runOutputInDir(ctx, m.runner, stageDir, "ffmpeg", ffArgs...); ffErr != nil {
			return "", fmt.Errorf("update track metadata: %w", ffErr)
		}
		if err := moveFileAtomicSafe(stagedPath, finalPath); err != nil {
			return "", fmt.Errorf("finalize updated track: %w", err)
		}
		if !strings.EqualFold(finalPath, absPath) {
			_ = os.Remove(absPath)
		}
	} else if !strings.EqualFold(finalPath, absPath) {
		if err := moveFileAtomicSafe(absPath, finalPath); err != nil {
			return "", fmt.Errorf("move track file: %w", err)
		}
	}

	if coverJPGPath != "" {
		if _, _, wErr := writeCoverFileAtomic(targetDir, coverJPGPath, true); wErr != nil && m.log != nil {
			m.log.Warn("failed to write updated album cover.jpg", slog.String("error", wErr.Error()))
		}
	}
	if !strings.EqualFold(filepath.Dir(finalPath), srcDir) {
		pruneEmptyParents(musicRoot, importDir, srcDir)
	}
	m.scheduleScan()

	realRoot, _ := filepath.EvalSymlinks(musicRoot)
	if realRoot == "" {
		realRoot = musicRoot
	}
	newRel, rErr := filepath.Rel(realRoot, finalPath)
	if rErr != nil {
		return filepath.ToSlash(relPath), nil
	}
	return filepath.ToSlash(newRel), nil
}

// WriteAlbumCover writes an explicit cover image as cover.jpg (0644) in each distinct album directory.
func (m *Manager) WriteAlbumCover(ctx context.Context, relTrackPaths []string, coverData []byte, coverMIME, coverName string) error {
	if len(coverData) == 0 {
		return nil
	}
	musicRoot := m.effectiveMusicRoot(ctx)
	coverExt, coverBytes, err := validateCoverImage(bytes.NewReader(coverData), coverMIME, ports.MaxCoverUploadBytes)
	if err != nil {
		return err
	}
	id, err := randomHexID()
	if err != nil {
		return err
	}
	coverJPGPath, cleanup, err := writeCoverTempJPEG(ctx, m.runner, os.TempDir(), id, coverExt, coverBytes)
	if err != nil {
		return err
	}
	defer cleanup()

	seenDirs := make(map[string]struct{})
	for _, rel := range relTrackPaths {
		absPath, rErr := resolveSafeMusicFile(musicRoot, rel)
		if rErr != nil {
			continue
		}
		dir := filepath.Dir(absPath)
		if _, ok := seenDirs[dir]; ok {
			continue
		}
		seenDirs[dir] = struct{}{}
		if _, _, wErr := writeCoverFileAtomic(dir, coverJPGPath, true); wErr != nil {
			return wErr
		}
	}
	return nil
}

// DeleteTrackFile removes a single audio file inside MUSIC_ROOT_DIR, cleans orphaned
// cover.jpg/empty parent folders, and schedules a Gonic rescan.
func (m *Manager) DeleteTrackFile(ctx context.Context, relPath string) error {
	musicRoot := m.effectiveMusicRoot(ctx)
	importDir := m.effectiveImportDir(ctx)
	absPath, err := resolveSafeMusicFile(musicRoot, relPath)
	if err != nil {
		return err
	}
	if err := os.Remove(absPath); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return ports.ErrNotFound
		}
		return fmt.Errorf("remove track file: %w", err)
	}
	if store, ok := m.store.(interface {
		DeleteJobsByPaths(context.Context, []string) (int64, error)
	}); ok {
		paths := []string{filepath.ToSlash(filepath.Clean(filepath.FromSlash(relPath)))}
		if realImport, err := filepath.EvalSymlinks(importDir); err == nil && importDir != "" {
			if relative, err := filepath.Rel(realImport, absPath); err == nil && filepath.IsLocal(relative) && relative != "." {
				paths = append(paths, filepath.ToSlash(relative))
			}
		}
		if _, err := store.DeleteJobsByPaths(context.WithoutCancel(ctx), paths); err != nil && m.log != nil {
			m.log.Warn("cleanup import queue after track deletion failed", slog.String("error", err.Error()))
		}
	}
	pruneEmptyParents(musicRoot, importDir, filepath.Dir(absPath))
	m.scheduleScan()
	return nil
}

func isAudioExt(name string) bool {
	_, ok := allowedAudioExts[strings.ToLower(filepath.Ext(name))]
	return ok
}

func pruneEmptyParents(musicRoot, importDir, startDir string) {
	realRoot, err := filepath.EvalSymlinks(musicRoot)
	if err != nil {
		return
	}
	realImport := ""
	if importDir != "" {
		if ri, iErr := filepath.EvalSymlinks(importDir); iErr == nil {
			realImport = ri
		}
	}
	cur := filepath.Clean(startDir)
	for depth := 0; depth < 6; depth++ {
		if cur == realRoot || (realImport != "" && cur == realImport) {
			return
		}
		if ensureInsideRoot(realRoot, cur) != nil {
			return
		}
		entries, err := os.ReadDir(cur)
		if err != nil {
			return
		}
		hasAudio := false
		for _, e := range entries {
			if e.IsDir() || isAudioExt(e.Name()) {
				hasAudio = true
				break
			}
		}
		if hasAudio {
			return
		}
		// Remove orphaned artwork/metadata files only when zero audio files or subdirs remain.
		for _, e := range entries {
			if !e.IsDir() {
				low := strings.ToLower(e.Name())
				if low == "cover.jpg" || low == "cover.png" || low == "folder.jpg" || low == "front.jpg" {
					_ = os.Remove(filepath.Join(cur, e.Name()))
				}
			}
		}
		if err := os.Remove(cur); err != nil {
			return
		}
		cur = filepath.Dir(cur)
	}
}
