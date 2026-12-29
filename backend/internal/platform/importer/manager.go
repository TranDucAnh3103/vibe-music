package importer

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

const (
	defaultMaxUploadBytes  int64 = 64 << 20 // 64 MiB
	maxYouTubeURLsBatch          = ports.MaxPendingImports
	maxPlaylistExpand            = ports.MaxPendingImports
	maxMixExpand                 = 20
	maxSavedPlaylistExpand       = 2000
	scanDebounceDuration         = 250 * time.Millisecond
)

var allowedAudioExts = map[string]struct{}{
	".mp3":  {},
	".flac": {},
	".m4a":  {},
	".ogg":  {},
	".opus": {},
	".wav":  {},
	".aac":  {},
}

var allowedYouTubeHosts = map[string]struct{}{
	"youtube.com":       {},
	"www.youtube.com":   {},
	"m.youtube.com":     {},
	"music.youtube.com": {},
	"youtu.be":          {},
}

var (
	ytProgressRe = regexp.MustCompile(`\[download\]\s+(\d{1,3}(?:\.\d+)?)%`)
	ytDestRe     = regexp.MustCompile(`\[(?:ExtractAudio|download)\]\s+Destination:\s+(.+)`)
	ytAlreadyRe  = regexp.MustCompile(`\[download\]\s+(.+)\s+has already been downloaded`)
)

// ValidationError signals bad client input (maps to HTTP 400).
type ValidationError struct {
	Message string
}

func (e ValidationError) Error() string { return e.Message }

// UnavailableError signals missing runtime tooling or import directory (maps to HTTP 503).
type UnavailableError struct {
	Message string
}

func (e UnavailableError) Error() string { return e.Message }

// CommandRunner abstracts external CLI execution (yt-dlp / ffmpeg / ffprobe) for clean testing.
type CommandRunner interface {
	LookPath(name string) (string, error)
	Output(ctx context.Context, name string, args ...string) ([]byte, error)
	Stream(ctx context.Context, name string, args []string, onLine func(string)) error
}

type execCommandRunner struct{}

func (execCommandRunner) LookPath(name string) (string, error) {
	return exec.LookPath(name)
}

func (r execCommandRunner) Output(ctx context.Context, name string, args ...string) ([]byte, error) {
	return r.OutputInDir(ctx, os.TempDir(), name, args...)
}

func (execCommandRunner) OutputInDir(ctx context.Context, dir, name string, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	if strings.TrimSpace(dir) != "" {
		cmd.Dir = dir
	} else {
		cmd.Dir = os.TempDir()
	}
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	if err != nil {
		msg := scrubControlChars(stderr.String())
		if msg == "" {
			msg = scrubControlChars(err.Error())
		}
		if utf8.RuneCountInString(msg) > errRingMaxChars {
			runes := []rune(msg)
			msg = string(runes[len(runes)-errRingMaxChars:])
		}
		return nil, fmt.Errorf("%s failed: %s", name, msg)
	}
	return stdout.Bytes(), nil
}

func (r execCommandRunner) Stream(ctx context.Context, name string, args []string, onLine func(string)) error {
	return r.StreamInDir(ctx, os.TempDir(), name, args, onLine)
}

func (execCommandRunner) StreamInDir(ctx context.Context, dir, name string, args []string, onLine func(string)) error {
	cmd := exec.CommandContext(ctx, name, args...)
	if strings.TrimSpace(dir) != "" {
		cmd.Dir = dir
	} else {
		cmd.Dir = os.TempDir()
	}
	pr, pw := io.Pipe()
	cmd.Stdout = pw
	cmd.Stderr = pw

	if err := cmd.Start(); err != nil {
		_ = pr.Close()
		_ = pw.Close()
		return err
	}

	var scanWG sync.WaitGroup
	errBuf := newLineRingBuffer(errRingMaxLines, errRingMaxChars)
	scanWG.Add(1)
	go func() {
		defer scanWG.Done()
		scanner := bufio.NewScanner(pr)
		scanner.Buffer(make([]byte, 16*1024), 256*1024)
		for scanner.Scan() {
			line := strings.TrimSpace(scanner.Text())
			if line == "" {
				continue
			}
			errBuf.Add(line)
			if onLine != nil {
				onLine(line)
			}
		}
	}()

	waitErr := cmd.Wait()
	_ = pw.Close()
	scanWG.Wait()
	_ = pr.Close()

	if waitErr != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if tail := errBuf.String(); tail != "" {
			return fmt.Errorf("%s failed: %s", name, tail)
		}
		return waitErr
	}
	return nil
}

type youtubeJobOpts struct {
	organize       bool
	fetchMetadata  bool
	explicitFolder bool
	isPlaylist     bool
	userMeta       audioMeta
}

// ManagerConfig configures the music import manager.
type ManagerConfig struct {
	Store          ports.ImportStore
	Catalog        ports.MediaCatalogPort
	Storage        ports.StorageService
	MusicRootDir   string
	ImportDir      string
	MaxUploadBytes int64
	Logger         *slog.Logger
	Runner         CommandRunner
}

// Manager handles file/folder audio uploads and sequential YouTube-to-MP3 queue downloads.
type Manager struct {
	store          ports.ImportStore
	catalog        ports.MediaCatalogPort
	storage        ports.StorageService
	musicRootDir   string
	importDir      string
	maxUploadBytes int64
	log            *slog.Logger
	runner         CommandRunner

	wakeCh chan struct{}
	paused atomic.Bool

	mu             sync.Mutex
	identityMu     sync.Mutex
	activeCancel   map[string]context.CancelFunc
	pauseRequested map[string]bool
	jobOpts        map[string]youtubeJobOpts
	scanTimer      *time.Timer
}

// NewManager creates an import Manager instance.
func NewManager(cfg ManagerConfig) *Manager {
	maxBytes := cfg.MaxUploadBytes
	if maxBytes <= 0 {
		maxBytes = defaultMaxUploadBytes
	}
	runner := cfg.Runner
	if runner == nil {
		runner = execCommandRunner{}
	}
	return &Manager{
		store:          cfg.Store,
		catalog:        cfg.Catalog,
		storage:        cfg.Storage,
		musicRootDir:   strings.TrimSpace(cfg.MusicRootDir),
		importDir:      strings.TrimSpace(cfg.ImportDir),
		maxUploadBytes: maxBytes,
		log:            cfg.Logger,
		runner:         runner,
		wakeCh:         make(chan struct{}, 1),
		activeCancel:   make(map[string]context.CancelFunc),
		pauseRequested: make(map[string]bool),
		jobOpts:        make(map[string]youtubeJobOpts),
	}
}

func (m *Manager) effectiveImportDir(ctx context.Context) string {
	if m.storage != nil {
		if d := strings.TrimSpace(m.storage.ResolveImportDir(ctx)); d != "" {
			return d
		}
	}
	return m.importDir
}

func (m *Manager) effectiveMaxUploadBytes(ctx context.Context) int64 {
	if m.storage != nil {
		if maxB := m.storage.MaxUploadBytes(ctx); maxB > 0 {
			return maxB
		}
	}
	return m.maxUploadBytes
}

// Capabilities reports current server-side import tooling readiness and active storage quota.
func (m *Manager) Capabilities() ports.ImportCapabilities {
	ctx := context.Background()
	_, ytErr := m.runner.LookPath("yt-dlp")
	_, ffErr := m.runner.LookPath("ffmpeg")
	caps := ports.ImportCapabilities{
		ImportDirConfigured: m.effectiveImportDir(ctx) != "",
		YtDlpAvailable:      ytErr == nil,
		FFmpegAvailable:     ffErr == nil,
		MaxUploadBytes:      m.effectiveMaxUploadBytes(ctx),
	}
	if m.storage != nil {
		if st, err := m.storage.GetStatus(ctx); err == nil && st != nil {
			caps.StorageUsedBytes = st.Usage.TotalUsedBytes
			caps.StorageQuotaBytes = st.Usage.QuotaBytes
			caps.StorageRemainingBytes = st.Usage.RemainingBytes
			caps.ImportSubpath = st.Settings.ImportSubpath
			caps.VPSRootPath = st.Settings.VPSRootPath
		}
	}
	return caps
}

// Start launches the sequential YouTube download worker goroutine.
func (m *Manager) Start(ctx context.Context, wg *sync.WaitGroup) {
	if err := m.store.ResetStaleActiveJobs(ctx, "interrupted by server restart"); err != nil && m.log != nil {
		m.log.Warn("failed to reset stale import jobs", slog.String("error", err.Error()))
	}
	if paused, err := m.store.GetQueuePaused(ctx); err != nil {
		if m.log != nil {
			m.log.Warn("failed to load import queue pause state", slog.String("error", err.Error()))
		}
	} else {
		m.paused.Store(paused)
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		defer func() {
			m.mu.Lock()
			if m.scanTimer != nil {
				m.scanTimer.Stop()
				m.scanTimer = nil
			}
			m.mu.Unlock()
		}()
		ticker := time.NewTicker(3 * time.Second)
		defer ticker.Stop()

		for {
			processed := m.processOne(ctx)
			if ctx.Err() != nil {
				return
			}
			if processed {
				continue
			}
			select {
			case <-ctx.Done():
				return
			case <-m.wakeCh:
			case <-ticker.C:
			}
		}
	}()
}

func (m *Manager) notifyWorker() {
	select {
	case m.wakeCh <- struct{}{}:
	default:
	}
}

func (m *Manager) scheduleScan() {
	if m.catalog == nil {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.scanTimer != nil {
		m.scanTimer.Stop()
	}
	m.scanTimer = time.AfterFunc(scanDebounceDuration, func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if _, err := m.catalog.StartScan(ctx); err != nil && m.log != nil {
			if isScanAuthError(err) {
				m.log.Info("gonic automatic scan watcher will index imported track")
			} else {
				m.log.Warn("auto library scan after import failed", slog.String("error", err.Error()))
			}
		}
	})
}

// ListJobs returns recent import jobs and summary counts for userID.
func (m *Manager) ListJobs(ctx context.Context, userID string, limit int) ([]ports.ImportJob, ports.ImportQueueSummary, error) {
	jobs, err := m.store.ListJobs(ctx, userID, limit)
	if err != nil {
		return nil, ports.ImportQueueSummary{}, err
	}
	used, err := m.store.CountPendingJobs(ctx)
	if err != nil {
		return nil, ports.ImportQueueSummary{}, err
	}
	sum := ports.ImportQueueSummary{
		Total:      len(jobs),
		Paused:     m.paused.Load(),
		QueueLimit: ports.MaxPendingImports,
		QueueUsed:  used,
	}
	for _, j := range jobs {
		switch j.Status {
		case ports.ImportStatusQueued:
			sum.Queued++
		case ports.ImportStatusDownloading, ports.ImportStatusConverting, ports.ImportStatusScanning:
			sum.Active++
		case ports.ImportStatusCompleted:
			sum.Completed++
		case ports.ImportStatusFailed:
			sum.Failed++
		}
	}
	return jobs, sum, nil
}

// ValidateYouTubeURL enforces strict scheme, host allowlist, and anti-flag-injection checks.
func ValidateYouTubeURL(raw string) (string, error) {
	cleaned := strings.TrimSpace(raw)
	if cleaned == "" {
		return "", ValidationError{Message: "URL must not be empty"}
	}
	if strings.HasPrefix(cleaned, "-") {
		return "", ValidationError{Message: "URL must not start with '-'"}
	}
	u, err := url.Parse(cleaned)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return "", ValidationError{Message: "URL must be a valid http(s) YouTube link"}
	}
	host := strings.ToLower(u.Hostname())
	if _, ok := allowedYouTubeHosts[host]; !ok {
		return "", ValidationError{Message: fmt.Sprintf("unsupported host %q (only YouTube URLs are allowed)", host)}
	}
	if (u.Path == "" || u.Path == "/") && u.RawQuery == "" {
		return "", ValidationError{Message: "YouTube URL must point to a video or playlist"}
	}
	return u.String(), nil
}

func isPlaylistCandidate(rawURL string) bool {
	u, err := url.Parse(rawURL)
	if err != nil {
		return false
	}
	return strings.Contains(strings.ToLower(u.Path), "/playlist") || u.Query().Get("list") != ""
}

func isMixPlaylistURL(rawURL string) bool {
	u, err := url.Parse(rawURL)
	if err != nil {
		return false
	}
	q := u.Query()
	if strings.TrimSpace(q.Get("start_radio")) == "1" {
		return true
	}
	listID := strings.ToUpper(strings.TrimSpace(q.Get("list")))
	if listID == "" {
		return false
	}
	for _, prefix := range []string{"RD", "UL", "PU"} {
		if strings.HasPrefix(listID, prefix) {
			return true
		}
	}
	return false
}

// ImportUpload saves a streamed audio file into the configured import directory,
// optionally converts to MP3, embeds ID3v2.3 metadata + cover art, writes cover.jpg,
// and ensures 0o755/0o644 permissions for Gonic UID 1000.
func (m *Manager) ImportUpload(ctx context.Context, req ports.ImportUploadRequest) (*ports.ImportJob, error) {
	importDir := m.effectiveImportDir(ctx)
	if importDir == "" {
		return nil, UnavailableError{Message: "MUSIC_IMPORT_DIR is not configured on the server"}
	}
	maxUploadBytes := m.effectiveMaxUploadBytes(ctx)
	if m.storage != nil {
		if err := m.storage.CheckQuota(ctx, 1); err != nil {
			return nil, err
		}
	}
	if err := validateMetaFields(req.Year, req.TrackNumber); err != nil {
		return nil, err
	}
	ext := strings.ToLower(filepath.Ext(strings.TrimSpace(req.Filename)))
	if _, ok := allowedAudioExts[ext]; !ok {
		return nil, ValidationError{Message: fmt.Sprintf("unsupported audio format %q (allowed: mp3, flac, m4a, ogg, opus, wav, aac)", ext)}
	}

	var (
		coverExt  string
		coverData []byte
	)
	if req.CoverBody != nil {
		var cErr error
		coverExt, coverData, cErr = validateCoverImage(req.CoverBody, req.CoverContentType, ports.MaxCoverUploadBytes)
		if cErr != nil {
			return nil, cErr
		}
	}

	if err := mkdirAllPublic(importDir, importDir); err != nil {
		return nil, fmt.Errorf("create import directory: %w", err)
	}

	userMeta := cleanAudioMeta(audioMeta{
		Title:       req.Title,
		Artist:      req.Artist,
		AlbumArtist: req.AlbumArtist,
		Album:       req.Album,
		Genre:       req.Genre,
		Year:        req.Year,
		TrackNumber: req.TrackNumber,
	})
	if userMeta.Album != "" && isSyntheticAlbumName(userMeta.Album) {
		userMeta.Album = ""
		userMeta.AlbumArtist = ""
	}

	baseTitle := strings.TrimSuffix(filepath.Base(req.Filename), filepath.Ext(req.Filename))
	finalExt := ext
	_, ffErr := m.runner.LookPath("ffmpeg")
	ffmpegAvailable := ffErr == nil
	convertToMP3 := req.ConvertMP3 && ext != ".mp3" && ffmpegAvailable
	if convertToMP3 {
		finalExt = ".mp3"
	}

	id, err := randomHexID()
	if err != nil {
		return nil, err
	}

	initialTitle := userMeta.Title
	if initialTitle == "" {
		initialTitle = strings.TrimSpace(baseTitle)
	}
	if initialTitle == "" {
		initialTitle = "imported-track"
	}
	initialFolder := resolveUploadFolder(req, userMeta, userMeta)
	now := time.Now().UTC()
	job := &ports.ImportJob{
		ID:           id,
		UserID:       req.UserID,
		BatchID:      sanitizeSegment(req.BatchID),
		SourceType:   ports.ImportSourceUpload,
		Title:        initialTitle,
		Artist:       userMeta.Artist,
		AlbumArtist:  userMeta.AlbumArtist,
		Album:        userMeta.Album,
		Genre:        userMeta.Genre,
		Year:         userMeta.Year,
		TrackNumber:  userMeta.TrackNumber,
		TargetFolder: initialFolder,
		Status:       ports.ImportStatusDownloading,
		Progress:     15,
		CreatedAt:    now,
		UpdatedAt:    now,
	}
	ctx, cancel := context.WithCancel(ctx)
	m.mu.Lock()
	m.activeCancel[id] = cancel
	m.mu.Unlock()
	defer func() {
		cancel()
		m.mu.Lock()
		delete(m.activeCancel, id)
		m.mu.Unlock()
	}()
	if err := m.store.CreateJob(ctx, job); err != nil {
		return nil, err
	}

	// Stage uploads strictly outside MUSIC_ROOT_DIR so Gonic's watcher never
	// indexes half-written or temporary .mp3 files.
	stageDir, stageCleanup, err := createStageDir(id)
	if err != nil {
		_ = m.store.UpdateJobProgress(context.WithoutCancel(ctx), id, ports.ImportStatusFailed, 0, "", err.Error())
		return nil, fmt.Errorf("create staging directory: %w", err)
	}
	defer stageCleanup()
	tmpPath := filepath.Join(stageDir, "upload"+ext)

	out, err := os.OpenFile(tmpPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		_ = m.store.UpdateJobProgress(context.WithoutCancel(ctx), id, ports.ImportStatusFailed, 0, "", err.Error())
		return nil, fmt.Errorf("create temp upload file: %w", err)
	}
	if _, err := io.Copy(out, io.LimitReader(req.Body, maxUploadBytes+1)); err != nil {
		_ = out.Close()
		_ = m.store.UpdateJobProgress(context.WithoutCancel(ctx), id, ports.ImportStatusFailed, 0, "", err.Error())
		return nil, fmt.Errorf("write upload file: %w", err)
	}
	if err := out.Close(); err != nil {
		_ = m.store.UpdateJobProgress(context.WithoutCancel(ctx), id, ports.ImportStatusFailed, 0, "", err.Error())
		return nil, fmt.Errorf("close upload file: %w", err)
	}

	if fi, statErr := os.Stat(tmpPath); statErr == nil && fi.Size() > maxUploadBytes {
		_ = m.store.UpdateJobProgress(context.WithoutCancel(ctx), id, ports.ImportStatusFailed, 0, "", "file exceeds maximum upload size")
		return nil, ValidationError{Message: "file exceeds maximum upload size"}
	}
	if m.storage != nil {
		if qErr := m.storage.CheckQuota(ctx, 0); qErr != nil {
			_ = m.store.UpdateJobProgress(context.WithoutCancel(ctx), id, ports.ImportStatusFailed, 0, "", qErr.Error())
			return nil, qErr
		}
	}

	// Best-effort read existing tags so Artist/Album organization and job metadata populate when fields are blank.
	var existingTags audioMeta
	if !userMeta.TitleIsComplete() {
		existingTags = probeAudioTags(ctx, m.runner, tmpPath)
	}
	effectiveMeta := mergeAudioMeta(userMeta, existingTags)
	if effectiveMeta.Title == "" {
		effectiveMeta.Title = initialTitle
	}
	m.identityMu.Lock()
	defer m.identityMu.Unlock()
	if err := m.checkPublishedDuplicate(ctx, importDir, ports.ImportJob{
		ID: id, UserID: req.UserID, Title: effectiveMeta.Title, Artist: effectiveMeta.Artist,
	}); err != nil {
		_ = m.store.UpdateJobProgress(context.WithoutCancel(ctx), id, ports.ImportStatusFailed, 0, "", err.Error())
		return nil, err
	}

	// Standalone single rule: if no explicit album/folder/folder-tree was supplied
	// AND the file does not already carry a genuine embedded album tag, keep the
	// track as a standalone single in Singles/ unless another track by the same
	// artist already exists — only then create/promote the artist album.
	hasExplicitAlbum := userMeta.Album != ""
	hasRealEmbeddedAlbum := !isSyntheticAlbumName(existingTags.Album)
	hasFolderTree := relativePathDir(req.RelativePath) != ""
	var (
		promoteJobs    []ports.ImportJob
		promoteCatalog []string
		groupedSingle  bool
	)
	if !hasExplicitAlbum && !hasRealEmbeddedAlbum && strings.TrimSpace(req.Folder) == "" && !hasFolderTree && req.Organize && effectiveMeta.Artist != "" {
		promoteJobs, promoteCatalog = m.findExistingArtistSingles(ctx, req.UserID, effectiveMeta.Artist, id, "")
		if len(promoteJobs)+len(promoteCatalog) > 0 {
			effectiveMeta.Album = effectiveMeta.Artist
			effectiveMeta.AlbumArtist = effectiveMeta.Artist
			userMeta.Album = effectiveMeta.Artist
			userMeta.AlbumArtist = effectiveMeta.Artist
			groupedSingle = true
		} else {
			effectiveMeta.Album = ""
			effectiveMeta.AlbumArtist = ""
		}
	}

	destFolder := resolveUploadFolder(req, userMeta, effectiveMeta)
	if !hasExplicitAlbum && !hasRealEmbeddedAlbum && strings.TrimSpace(req.Folder) == "" && !hasFolderTree && req.Organize && !groupedSingle && effectiveMeta.Album == "" {
		destFolder = singlesFolderName
	}
	destDir := importDir
	if destFolder != "" {
		destDir = filepath.Join(importDir, filepath.FromSlash(destFolder))
	}
	if err := ensureInsideRoot(importDir, destDir); err != nil {
		_ = m.store.UpdateJobProgress(context.WithoutCancel(ctx), id, ports.ImportStatusFailed, 0, "", "invalid destination folder path")
		return nil, ValidationError{Message: "invalid destination folder path"}
	}
	if err := mkdirAllPublic(importDir, destDir); err != nil {
		_ = m.store.UpdateJobProgress(context.WithoutCancel(ctx), id, ports.ImportStatusFailed, 0, "", err.Error())
		return nil, fmt.Errorf("create import directory: %w", err)
	}

	stemBase := userMeta.Title
	if stemBase == "" {
		stemBase = baseTitle
	}
	safeStem := sanitizeSegment(stemBase)
	if safeStem == "" {
		safeStem = "imported-track"
	}
	safeStem = formatTrackStem(safeStem, effectiveMeta.TrackNumber)
	if safeStem == "" {
		safeStem = "imported-track"
	}

	var (
		coverJPGPath   string
		extractedCover string
		coverCleanup   func()
	)
	if len(coverData) > 0 {
		var cErr error
		coverJPGPath, coverCleanup, cErr = writeCoverTempJPEG(ctx, m.runner, stageDir, id, coverExt, coverData)
		if cErr != nil {
			_ = m.store.UpdateJobProgress(context.WithoutCancel(ctx), id, ports.ImportStatusFailed, 0, "", cErr.Error())
			return nil, cErr
		}
		defer coverCleanup()
	} else if convertToMP3 && ffmpegAvailable {
		// Extract embedded artwork BEFORE non-MP3 -vn conversion strips it.
		tmpCover := filepath.Join(stageDir, "extracted.jpg")
		if extractEmbeddedCover(ctx, m.runner, stageDir, tmpPath, tmpCover) {
			extractedCover = tmpCover
		}
	}

	embedCoverPath := coverJPGPath
	if embedCoverPath == "" {
		embedCoverPath = extractedCover
	}

	stagedPath := tmpPath
	needMetadataPass := finalExt == ".mp3" && ffmpegAvailable && (userMeta.hasAny() || embedCoverPath != "")
	if convertToMP3 || needMetadataPass {
		if err := m.store.UpdateJobProgress(ctx, id, ports.ImportStatusConverting, 70, "", ""); err != nil {
			_ = m.store.UpdateJobProgress(context.WithoutCancel(ctx), id, ports.ImportStatusFailed, 0, "", err.Error())
			return nil, err
		}
		stagedPath = filepath.Join(stageDir, "processed.mp3")
		ffArgs := buildFFmpegMetadataArgs(tmpPath, embedCoverPath, stagedPath, convertToMP3, userMeta)
		if _, err := runOutputInDir(ctx, m.runner, stageDir, "ffmpeg", ffArgs...); err != nil {
			_ = m.store.UpdateJobProgress(context.WithoutCancel(ctx), id, ports.ImportStatusFailed, 0, "", err.Error())
			return nil, fmt.Errorf("process audio with ffmpeg: %w", err)
		}
	}

	var (
		relCover string
		hasCover bool
	)
	inSinglesDir := isSameDirName(importDir, destDir, singlesFolderName)
	if inSinglesDir {
		// Multiple unrelated artists share Singles/: keep cover embedded in the MP3 only.
		hasCover = embedCoverPath != ""
		if !hasCover && ffmpegAvailable {
			tmpCover := filepath.Join(stageDir, "checkcover.jpg")
			if extractEmbeddedCover(ctx, m.runner, stageDir, stagedPath, tmpCover) {
				hasCover = true
			}
		}
	} else if coverJPGPath != "" {
		if writtenPath, _, cErr := writeCoverFileAtomic(destDir, coverJPGPath, true); cErr == nil {
			if r, rErr := filepath.Rel(importDir, writtenPath); rErr == nil && !strings.HasPrefix(r, "..") {
				relCover = filepath.ToSlash(r)
				hasCover = true
			}
		}
	} else {
		existingCover := filepath.Join(destDir, "cover.jpg")
		if fi, statErr := os.Stat(existingCover); statErr == nil && fi.Size() > 0 {
			_ = chmodPublicFile(existingCover)
			if r, rErr := filepath.Rel(importDir, existingCover); rErr == nil && !strings.HasPrefix(r, "..") {
				relCover = filepath.ToSlash(r)
				hasCover = true
			}
		} else if extractedCover != "" {
			if writtenPath, _, cErr := writeCoverFileAtomic(destDir, extractedCover, false); cErr == nil {
				if r, rErr := filepath.Rel(importDir, writtenPath); rErr == nil && !strings.HasPrefix(r, "..") {
					relCover = filepath.ToSlash(r)
					hasCover = true
				}
			}
		} else if ffmpegAvailable {
			tmpCover := filepath.Join(stageDir, "extracted.jpg")
			if extractEmbeddedCover(ctx, m.runner, stageDir, stagedPath, tmpCover) {
				if writtenPath, _, cErr := writeCoverFileAtomic(destDir, tmpCover, false); cErr == nil {
					if r, rErr := filepath.Rel(importDir, writtenPath); rErr == nil && !strings.HasPrefix(r, "..") {
						relCover = filepath.ToSlash(r)
						hasCover = true
					}
				}
			}
		}
	}

	// Serialize finalization and cancellation so a cancelled upload cannot move
	// its temporary file into the library after releasing its queue slot.
	finalizeErr := func() error {
		m.mu.Lock()
		defer m.mu.Unlock()
		if err := ctx.Err(); err != nil {
			return err
		}
		finalPath := uniqueDestPath(destDir, safeStem, finalExt)
		relOut, err := filepath.Rel(importDir, finalPath)
		if err != nil {
			return err
		}
		if err := moveFileAtomicSafe(stagedPath, finalPath); err != nil {
			return fmt.Errorf("finalize uploaded file: %w", err)
		}
		_ = m.store.UpdateJobMetadata(context.WithoutCancel(ctx), id, ports.ImportJobMetaUpdate{
			Title:        effectiveMeta.Title,
			Artist:       effectiveMeta.Artist,
			AlbumArtist:  effectiveMeta.AlbumArtist,
			Album:        effectiveMeta.Album,
			Genre:        effectiveMeta.Genre,
			Year:         effectiveMeta.Year,
			TrackNumber:  effectiveMeta.TrackNumber,
			TargetFolder: destFolder,
			CoverPath:    relCover,
			HasCover:     hasCover,
			UpdateCover:  hasCover,
		})
		return m.store.UpdateJobProgress(context.WithoutCancel(ctx), id, ports.ImportStatusCompleted, 100, filepath.ToSlash(relOut), "")
	}()
	if finalizeErr != nil {
		_ = m.store.UpdateJobProgress(context.WithoutCancel(ctx), id, ports.ImportStatusFailed, 0, "", finalizeErr.Error())
		return nil, finalizeErr
	}
	if groupedSingle {
		m.promoteExistingSinglesToArtistAlbum(ctx, effectiveMeta.Artist, importDir, id, promoteJobs, promoteCatalog)
	}
	m.scheduleScan()

	return m.store.GetJob(ctx, req.UserID, id)
}

func (m audioMeta) TitleIsComplete() bool {
	return m.Title != "" && m.Artist != "" && m.AlbumArtist != "" &&
		m.Album != "" && m.Genre != "" && m.Year > 0 && m.TrackNumber > 0
}

type ytPlaylistJSON struct {
	Title   string `json:"title"`
	Entries []struct {
		ID       string `json:"id"`
		Title    string `json:"title"`
		URL      string `json:"url"`
		Uploader string `json:"uploader"`
		Channel  string `json:"channel"`
	} `json:"entries"`
}

// ProbeYouTube fetches metadata for a YouTube video or playlist URL without downloading media.
// Mix/Radio playlists are capped at 20 videos; saved playlists expand up to 2000 child links.
func (m *Manager) ProbeYouTube(ctx context.Context, rawURL string) (*ports.YouTubeProbeResult, error) {
	validURL, err := ValidateYouTubeURL(rawURL)
	if err != nil {
		return nil, err
	}
	if _, err := m.runner.LookPath("yt-dlp"); err != nil {
		return nil, UnavailableError{Message: "yt-dlp is not available in this server environment"}
	}

	isPl := isPlaylistCandidate(validURL)
	isMix := isMixPlaylistURL(validURL)
	maxLimit := 0
	timeout := 20 * time.Second
	if isPl {
		if isMix {
			maxLimit = maxMixExpand
			timeout = 25 * time.Second
		} else {
			maxLimit = maxSavedPlaylistExpand
			timeout = 45 * time.Second
		}
	}

	probeCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	args := []string{
		"--dump-single-json",
		"--no-download",
		"--no-cache-dir",
		"--no-warnings",
		"--ignore-errors",
	}
	if rt := detectJSRuntime(m.runner); rt != "" {
		args = append(args, "--js-runtimes", rt)
	}
	if isPl {
		args = append(args, "--flat-playlist", "--playlist-end", strconv.Itoa(maxLimit))
	}
	args = append(args, "--", validURL)

	out, err := runOutputInDir(probeCtx, m.runner, os.TempDir(), "yt-dlp", args...)
	if err != nil {
		return nil, err
	}
	res, err := parseProbeJSON(out, isPl)
	if err != nil {
		return nil, err
	}
	if isMix {
		res.IsPlaylist = true
		res.IsMix = true
		res.MaxApplied = maxMixExpand
		if len(res.Entries) > maxMixExpand {
			res.Entries = res.Entries[:maxMixExpand]
			res.EntryCount = len(res.Entries)
			res.Truncated = true
		} else if res.EntryCount >= maxMixExpand {
			res.Truncated = true
		}
	} else if res.IsPlaylist {
		res.MaxApplied = maxSavedPlaylistExpand
		if res.EntryCount > len(res.Entries) && len(res.Entries) > 0 {
			res.EntryCount = len(res.Entries)
		}
	}
	return res, nil
}

// EnqueueYouTube validates URLs, expands YouTube playlists via yt-dlp when available,
// and writes queued jobs for the sequential background worker.
func (m *Manager) EnqueueYouTube(ctx context.Context, req ports.ImportYouTubeRequest) ([]ports.ImportJob, int, error) {
	if m.effectiveImportDir(ctx) == "" {
		return nil, 0, UnavailableError{Message: "MUSIC_IMPORT_DIR is not configured on the server"}
	}
	if m.storage != nil {
		if err := m.storage.CheckQuota(ctx, 1); err != nil {
			return nil, 0, err
		}
	}
	if _, err := m.runner.LookPath("yt-dlp"); err != nil {
		return nil, 0, UnavailableError{Message: "yt-dlp is not available in this server environment"}
	}
	if err := validateMetaFields(req.Year, req.TrackNumber); err != nil {
		return nil, 0, err
	}
	if len(req.URLs) == 0 {
		return nil, 0, ValidationError{Message: "provide at least one YouTube URL"}
	}
	if len(req.URLs) > maxYouTubeURLsBatch {
		return nil, 0, ValidationError{Message: fmt.Sprintf("maximum %d URLs per batch", maxYouTubeURLsBatch)}
	}

	pending, err := m.store.CountPendingJobs(ctx)
	if err != nil {
		return nil, 0, err
	}
	if pending >= ports.MaxPendingImports {
		return nil, 0, ports.ErrImportQueueFull
	}

	batchID := sanitizeSegment(req.BatchID)
	if batchID == "" {
		var err error
		batchID, err = randomHexID()
		if err != nil {
			return nil, 0, err
		}
	}
	safeFolder := buildSafeRelativeFolder(req.Folder, "")
	organize := true
	if req.Organize != nil {
		organize = *req.Organize
	}
	fetchMeta := true
	if req.FetchMetadata != nil {
		fetchMeta = *req.FetchMetadata
	}
	userMeta := cleanAudioMeta(audioMeta{
		Title:       req.Title,
		Artist:      req.Artist,
		AlbumArtist: req.AlbumArtist,
		Album:       req.Album,
		Genre:       req.Genre,
		Year:        req.Year,
		TrackNumber: req.TrackNumber,
	})
	singleURL := len(req.URLs) == 1
	dedupedURLs := dedupeYouTubeURLs(req.URLs)
	jsRT := detectJSRuntime(m.runner)

	var (
		jobs          []*ports.ImportJob
		optsByJob     = make(map[string]youtubeJobOpts)
		seenVideoKeys = make(map[string]struct{}, len(dedupedURLs))
		expandedCount int
	)

	for _, raw := range dedupedURLs {
		validURL, err := ValidateYouTubeURL(raw)
		if err != nil {
			return nil, 0, err
		}

		// Expand playlist links so the user sees every track individually in the queue.
		// Mix/Radio lists are capped at 20 videos; saved playlists cap at 50 per direct API call.
		if isPlaylistCandidate(validURL) {
			expLimit := maxPlaylistExpand
			if isMixPlaylistURL(validURL) {
				expLimit = maxMixExpand
			}
			expandCtx, cancel := context.WithTimeout(ctx, 25*time.Second)
			expArgs := []string{"--flat-playlist", "--dump-single-json", "--no-cache-dir", "--no-warnings", "--ignore-errors", "--playlist-end", strconv.Itoa(expLimit)}
			if jsRT != "" {
				expArgs = append(expArgs, "--js-runtimes", jsRT)
			}
			expArgs = append(expArgs, "--", validURL)
			out, expErr := runOutputInDir(expandCtx, m.runner, os.TempDir(), "yt-dlp", expArgs...)
			cancel()
			if expErr == nil && len(out) > 0 {
				var parsed ytPlaylistJSON
				if jErr := json.Unmarshal(out, &parsed); jErr == nil && len(parsed.Entries) > 0 {
					standaloneEntry := len(parsed.Entries) == 1 && userMeta.Album == "" && safeFolder == ""
					plOwner := commonChannel(parsed.Entries)
					sharedAlbum, sharedAlbumArtist := resolvePlaylistAlbumMeta(parsed.Title, plOwner, safeFolder, userMeta)
					if standaloneEntry {
						sharedAlbum, sharedAlbumArtist = "", ""
					}
					plFolder := safeFolder
					if plFolder == "" && organize && !standaloneEntry {
						plFolder = buildArtistAlbumFolder(audioMeta{
							AlbumArtist: sharedAlbumArtist,
							Album:       sharedAlbum,
						})
					}
					for i, ent := range parsed.Entries {
						entryURL := canonicalizePlaylistEntryURL(ent.ID, ent.URL)
						if _, vErr := ValidateYouTubeURL(entryURL); vErr != nil {
							continue
						}
						key := youtubeDedupeKey(entryURL)
						if _, dup := seenVideoKeys[key]; dup {
							continue
						}
						seenVideoKeys[key] = struct{}{}

						id, idErr := randomHexID()
						if idErr != nil {
							return nil, 0, idErr
						}
						title := strings.TrimSpace(ent.Title)
						if title == "" {
							title = entryURL
						}
						// Per-track Artist strictly uses this video's own YouTube channel/uploader.
						// Never overwrite it with the playlist owner, album_artist, or a shared override.
						entryArtist := cleanMetaText(firstNonEmpty(ent.Channel, ent.Uploader), 160)
						trackNum := i + 1
						if standaloneEntry {
							trackNum = 0
						}
						jobOverride := userMeta
						jobOverride.Title = ""
						jobOverride.Artist = ""
						jobOverride.TrackNumber = 0
						jobOverride.Album = sharedAlbum
						jobOverride.AlbumArtist = sharedAlbumArtist
						if userMeta.TrackNumber > 0 && len(parsed.Entries) == 1 {
							jobOverride.TrackNumber = userMeta.TrackNumber
							trackNum = userMeta.TrackNumber
						}
						jobs = append(jobs, &ports.ImportJob{
							ID:           id,
							UserID:       req.UserID,
							BatchID:      batchID,
							SourceType:   ports.ImportSourceYouTube,
							SourceURL:    entryURL,
							Title:        title,
							Artist:       entryArtist,
							AlbumArtist:  sharedAlbumArtist,
							Album:        sharedAlbum,
							Genre:        userMeta.Genre,
							Year:         userMeta.Year,
							TrackNumber:  trackNum,
							TargetFolder: plFolder,
							Status:       ports.ImportStatusQueued,
							Progress:     0,
						})
						optsByJob[id] = youtubeJobOpts{
							organize:       organize,
							fetchMetadata:  fetchMeta,
							explicitFolder: safeFolder != "",
							isPlaylist:     !standaloneEntry,
							userMeta:       jobOverride,
						}
						if len(jobs) > ports.MaxPendingImports {
							return nil, 0, ports.ErrImportQueueFull
						}
						expandedCount++
					}
					continue
				}
			}
		}

		key := youtubeDedupeKey(validURL)
		if _, dup := seenVideoKeys[key]; dup {
			continue
		}
		seenVideoKeys[key] = struct{}{}

		id, idErr := randomHexID()
		if idErr != nil {
			return nil, 0, idErr
		}
		jobOverride := userMeta
		if !singleURL {
			jobOverride.Title = ""
			// Multi-URL batches always take each video's own YouTube channel as artist.
			jobOverride.Artist = ""
		}
		title := validURL
		if jobOverride.Title != "" {
			title = jobOverride.Title
		}
		// When multiple URLs are submitted in one batch with an explicit Album or Folder,
		// ensure a uniform Album + AlbumArtist so Gonic keeps the entire batch in ONE album.
		isBatchAlbum := !singleURL && (jobOverride.Album != "" || safeFolder != "")
		if isBatchAlbum {
			jobOverride.Album = firstNonEmpty(jobOverride.Album, safeFolder)
			if jobOverride.AlbumArtist == "" {
				jobOverride.AlbumArtist = "Various Artists"
			}
		}
		// Only set an album folder up front if the user explicitly supplied Album/Folder.
		// Standalone singles stay album-less in Singles/ until a second track by the same artist arrives.
		targetFolder := safeFolder
		if targetFolder == "" && organize && jobOverride.Album != "" {
			targetFolder = buildArtistAlbumFolder(audioMeta{
				AlbumArtist: jobOverride.AlbumArtist,
				Album:       jobOverride.Album,
			})
		}
		jobs = append(jobs, &ports.ImportJob{
			ID:           id,
			UserID:       req.UserID,
			BatchID:      batchID,
			SourceType:   ports.ImportSourceYouTube,
			SourceURL:    validURL,
			Title:        title,
			Artist:       jobOverride.Artist,
			AlbumArtist:  jobOverride.AlbumArtist,
			Album:        jobOverride.Album,
			Genre:        jobOverride.Genre,
			Year:         jobOverride.Year,
			TrackNumber:  jobOverride.TrackNumber,
			TargetFolder: targetFolder,
			Status:       ports.ImportStatusQueued,
			Progress:     0,
		})
		optsByJob[id] = youtubeJobOpts{
			organize:       organize,
			fetchMetadata:  fetchMeta,
			explicitFolder: safeFolder != "",
			isPlaylist:     isBatchAlbum,
			userMeta:       jobOverride,
		}
	}

	if len(jobs) == 0 {
		return nil, 0, ValidationError{Message: "no valid YouTube tracks found"}
	}
	m.identityMu.Lock()
	defer m.identityMu.Unlock()
	known, err := m.importIdentities(ctx, req.UserID)
	if err != nil {
		return nil, 0, err
	}
	importDir := m.effectiveImportDir(ctx)
	unique := jobs[:0]
	for _, job := range jobs {
		if m.matchesStoredImport(importDir, known, *job, true) {
			delete(optsByJob, job.ID)
			continue
		}
		unique = append(unique, job)
		known = append(known, *job)
	}
	if len(unique) == 0 {
		return nil, 0, ports.ErrImportDuplicate
	}
	jobs = unique
	m.mu.Lock()
	if err := m.store.CreateJobs(ctx, jobs); err != nil {
		m.mu.Unlock()
		return nil, 0, err
	}
	for id, opts := range optsByJob {
		m.jobOpts[id] = opts
	}
	m.mu.Unlock()
	m.notifyWorker()

	out := make([]ports.ImportJob, len(jobs))
	for i, j := range jobs {
		out[i] = *j
	}
	return out, expandedCount, nil
}

// CancelJob cancels a queued or active job owned by userID.
func (m *Manager) CancelJob(ctx context.Context, userID, id string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := m.store.CancelJob(ctx, userID, id); err != nil {
		return err
	}
	delete(m.jobOpts, id)
	if cancel, ok := m.activeCancel[id]; ok {
		cancel()
	}
	return nil
}

// RetryJob re-queues a failed or cancelled YouTube job owned by userID.
func (m *Manager) RetryJob(ctx context.Context, userID, id string) (*ports.ImportJob, error) {
	j, err := m.store.RetryJob(ctx, userID, id)
	if err != nil {
		return nil, err
	}
	m.notifyWorker()
	return j, nil
}

// UpdateJob updates user-editable metadata/target folder on an import job owned by userID.
func (m *Manager) UpdateJob(ctx context.Context, userID, id string, meta ports.ImportJobMetaUpdate) (*ports.ImportJob, error) {
	if err := validateMetaFields(meta.Year, meta.TrackNumber); err != nil {
		return nil, err
	}
	cleaned := cleanAudioMeta(audioMeta{
		Title:       meta.Title,
		Artist:      meta.Artist,
		AlbumArtist: meta.AlbumArtist,
		Album:       meta.Album,
		Genre:       meta.Genre,
		Year:        meta.Year,
		TrackNumber: meta.TrackNumber,
	})
	folder := ""
	if strings.TrimSpace(meta.TargetFolder) != "" {
		folder = buildSafeRelativeFolder(meta.TargetFolder, "")
	}
	return m.store.UpdateJobUser(ctx, userID, id, ports.ImportJobMetaUpdate{
		Title:        cleaned.Title,
		Artist:       cleaned.Artist,
		AlbumArtist:  cleaned.AlbumArtist,
		Album:        cleaned.Album,
		Genre:        cleaned.Genre,
		Year:         cleaned.Year,
		TrackNumber:  cleaned.TrackNumber,
		TargetFolder: folder,
	})
}

// DeleteJob cancels (if active) and deletes a single import job owned by userID.
func (m *Manager) DeleteJob(ctx context.Context, userID, id string) error {
	if err := m.store.DeleteJob(ctx, userID, id); err != nil {
		return err
	}
	m.mu.Lock()
	delete(m.jobOpts, id)
	delete(m.pauseRequested, id)
	if cancel, ok := m.activeCancel[id]; ok {
		cancel()
	}
	m.mu.Unlock()
	return nil
}

// SetQueuePaused pauses or resumes the sequential YouTube download worker.
// Pausing immediately aborts any in-flight download and returns it to queued state
// so zero slots or playlist progress are lost.
func (m *Manager) SetQueuePaused(ctx context.Context, paused bool) error {
	if err := m.store.SetQueuePaused(ctx, paused); err != nil {
		return err
	}
	m.paused.Store(paused)
	if paused {
		m.mu.Lock()
		for id, cancel := range m.activeCancel {
			m.pauseRequested[id] = true
			cancel()
		}
		m.mu.Unlock()
	} else {
		m.notifyWorker()
	}
	return nil
}

func (m *Manager) consumePauseRequest(id string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.pauseRequested[id] {
		delete(m.pauseRequested, id)
		return true
	}
	return false
}

// CancelJobs cancels selected or all pending jobs strictly owned by userID.
func (m *Manager) CancelJobs(ctx context.Context, userID string, ids []string, allPending bool) (int64, error) {
	cancelled, err := m.store.CancelJobs(ctx, userID, ids, allPending)
	if err != nil {
		return 0, err
	}
	m.mu.Lock()
	for _, id := range cancelled {
		delete(m.jobOpts, id)
		delete(m.pauseRequested, id)
		if cancel, ok := m.activeCancel[id]; ok {
			cancel()
		}
	}
	m.mu.Unlock()
	return int64(len(cancelled)), nil
}

// DeleteJobs deletes selected or all jobs strictly owned by userID and aborts any matching active downloads.
func (m *Manager) DeleteJobs(ctx context.Context, userID string, ids []string, all bool) (int64, error) {
	deleted, err := m.store.DeleteJobs(ctx, userID, ids, all)
	if err != nil {
		return 0, err
	}
	m.mu.Lock()
	for _, id := range deleted {
		delete(m.jobOpts, id)
		delete(m.pauseRequested, id)
		if cancel, ok := m.activeCancel[id]; ok {
			cancel()
		}
	}
	m.mu.Unlock()
	return int64(len(deleted)), nil
}

// RetryJobs re-queues failed or cancelled YouTube jobs strictly owned by userID.
func (m *Manager) RetryJobs(ctx context.Context, userID string, ids []string, allFailed bool) (int64, error) {
	retried, err := m.store.RetryJobs(ctx, userID, ids, allFailed)
	if err != nil {
		return 0, err
	}
	if retried > 0 && !m.paused.Load() {
		m.notifyWorker()
	}
	return retried, nil
}

// ClearCompleted removes finished jobs owned by userID.
func (m *Manager) ClearCompleted(ctx context.Context, userID string) (int64, error) {
	return m.store.DeleteCompletedJobs(ctx, userID)
}

func (m *Manager) popJobOpts(job *ports.ImportJob) youtubeJobOpts {
	m.mu.Lock()
	opts, ok := m.jobOpts[job.ID]
	if ok {
		delete(m.jobOpts, job.ID)
	}
	m.mu.Unlock()
	if ok {
		return opts
	}
	// Defaults after process restart (recover metadata overrides already stored on the job row).
	isBatch := job.BatchID != "" && job.Album != ""
	artistOverride := job.Artist
	if isBatch {
		// Never allow a recovered playlist/batch job to overwrite per-track YouTube channel artist.
		artistOverride = ""
	}
	return youtubeJobOpts{
		organize:       true,
		fetchMetadata:  true,
		explicitFolder: false,
		isPlaylist:     isBatch,
		userMeta: audioMeta{
			Title:       nonURLTitle(job.Title),
			Artist:      artistOverride,
			AlbumArtist: job.AlbumArtist,
			Album:       job.Album,
			Genre:       job.Genre,
			Year:        job.Year,
			TrackNumber: job.TrackNumber,
		},
	}
}

func nonURLTitle(title string) string {
	if strings.HasPrefix(title, "http://") || strings.HasPrefix(title, "https://") {
		return ""
	}
	return title
}

// findExistingArtistSingles locates other standalone tracks by the exact same artist
// across both Gonic's catalog and recently completed import jobs (covering Gonic's
// 5-second watcher indexing delay on back-to-back imports).
func (m *Manager) findExistingArtistSingles(ctx context.Context, userID, artist, excludeJobID, excludeRelPath string) ([]ports.ImportJob, []string) {
	normArtist := normalizeImportText(artist)
	if normArtist == "" || normArtist == "unknown artist" {
		return nil, nil
	}
	importDir := m.effectiveImportDir(ctx)
	var jobMatches []ports.ImportJob
	seenPaths := make(map[string]struct{})

	if m.store != nil && userID != "" {
		if jobs, err := m.importIdentities(ctx, userID); err == nil {
			for _, j := range jobs {
				if j.ID == excludeJobID || j.Status != ports.ImportStatusCompleted || j.OutputPath == "" {
					continue
				}
				if normalizeImportText(j.Artist) != normArtist {
					continue
				}
				// Only group standalone singles (not tracks already placed in a named album/playlist).
				if !isSyntheticAlbumName(j.Album) && !strings.EqualFold(strings.TrimSpace(j.Album), strings.TrimSpace(artist)) {
					continue
				}
				if !existingMediaFile(importDir, j.OutputPath) {
					continue
				}
				cleanOut := filepath.ToSlash(j.OutputPath)
				if cleanOut == excludeRelPath {
					continue
				}
				fullPath := filepath.Join(importDir, filepath.FromSlash(cleanOut))
				if _, seen := seenPaths[fullPath]; seen {
					continue
				}
				seenPaths[fullPath] = struct{}{}
				jobMatches = append(jobMatches, j)
			}
		}
	}

	var catalogPaths []string
	if m.catalog != nil {
		musicRoot := m.effectiveMusicRoot(ctx)
		if sr, err := m.catalog.Search(ctx, ports.SearchQuery{Text: artist, Kind: "tracks", Limit: 50}); err == nil && sr != nil {
			for _, tr := range sr.Tracks {
				if normalizeImportText(tr.Artist) != normArtist {
					continue
				}
				if !isSyntheticAlbumName(tr.Album) && !strings.EqualFold(strings.TrimSpace(tr.Album), strings.TrimSpace(artist)) {
					continue
				}
				rel := strings.TrimPrefix(filepath.ToSlash(strings.TrimSpace(tr.Path)), "/")
				if rel == "" || rel == excludeRelPath || !existingMediaFile(musicRoot, rel) {
					continue
				}
				fullPath := filepath.Join(musicRoot, filepath.FromSlash(rel))
				if _, seen := seenPaths[fullPath]; seen {
					continue
				}
				seenPaths[fullPath] = struct{}{}
				seenPaths[rel] = struct{}{}
				catalogPaths = append(catalogPaths, rel)
			}
		}
	}

	return jobMatches, catalogPaths
}

// promoteExistingSinglesToArtistAlbum moves and re-tags previously standalone singles
// of artist into <Artist>/<Artist>/ with album=<Artist> and album_artist=<Artist>
// so the newly grouped artist forms a single clean album inside Gonic.
func (m *Manager) promoteExistingSinglesToArtistAlbum(ctx context.Context, artist, importDir, excludeJobID string, jobMatches []ports.ImportJob, catalogPaths []string) {
	artistClean := cleanMetaText(artist, 160)
	if artistClean == "" || importDir == "" {
		return
	}
	musicRoot := m.effectiveMusicRoot(ctx)
	importPrefix := ""
	if musicRoot != "" {
		if rel, err := filepath.Rel(musicRoot, importDir); err == nil && !strings.HasPrefix(rel, "..") {
			p := filepath.ToSlash(rel)
			if p != "." {
				importPrefix = strings.Trim(p, "/") + "/"
			}
		}
	}

	promotedRel := make(map[string]string)
	promoteOne := func(musicRel string) string {
		norm := strings.TrimPrefix(filepath.ToSlash(strings.TrimSpace(musicRel)), "/")
		if norm == "" {
			return ""
		}
		if prev, ok := promotedRel[norm]; ok {
			return prev
		}
		newRel, err := m.UpdateTrackFile(ctx, norm, ports.LibraryFileUpdateRequest{
			Artist:      artistClean,
			AlbumArtist: artistClean,
			Album:       artistClean,
			Organize:    true,
		})
		if err != nil {
			if m.log != nil {
				m.log.Warn("failed to promote standalone single into artist album",
					slog.String("artist", artistClean),
					slog.String("path", norm),
					slog.String("error", err.Error()),
				)
			}
			return ""
		}
		promotedRel[norm] = newRel
		return newRel
	}

	for _, j := range jobMatches {
		if j.ID == excludeJobID || j.OutputPath == "" {
			continue
		}
		// Only re-tag/move if not already in the target artist album.
		if strings.EqualFold(strings.TrimSpace(j.Album), artistClean) && strings.EqualFold(strings.TrimSpace(j.AlbumArtist), artistClean) {
			continue
		}
		musicRel := strings.TrimPrefix(filepath.ToSlash(j.OutputPath), "/")
		if importPrefix != "" && !strings.HasPrefix(musicRel, importPrefix) {
			musicRel = importPrefix + musicRel
		}
		newMusicRel := promoteOne(musicRel)
		newOut := strings.TrimPrefix(newMusicRel, importPrefix)
		newFolder := buildArtistAlbumFolder(audioMeta{Artist: artistClean, AlbumArtist: artistClean, Album: artistClean})
		_ = m.store.UpdateJobMetadata(context.WithoutCancel(ctx), j.ID, ports.ImportJobMetaUpdate{
			Artist:       artistClean,
			AlbumArtist:  artistClean,
			Album:        artistClean,
			TargetFolder: newFolder,
		})
		if newOut != "" && newOut != j.OutputPath {
			_ = m.store.UpdateJobProgress(context.WithoutCancel(ctx), j.ID, ports.ImportStatusCompleted, 100, newOut, "")
			if store, ok := m.store.(importIdentityStore); ok {
				_ = store.MoveArchivedImport(context.WithoutCancel(ctx), j.ID, newOut, artistClean, artistClean)
			}
		}
	}

	for _, catPath := range catalogPaths {
		promoteOne(catPath)
	}
}

func (m *Manager) processOne(parentCtx context.Context) bool {
	if m.paused.Load() {
		return false
	}
	job, err := m.store.NextQueuedJob(parentCtx)
	if err != nil {
		if !errors.Is(err, ports.ErrNotFound) && m.log != nil {
			m.log.Warn("failed to fetch next queued import job", slog.String("error", err.Error()))
		}
		return false
	}
	opts := m.popJobOpts(job)

	jobCtx, cancel := context.WithTimeout(parentCtx, 15*time.Minute)
	m.mu.Lock()
	m.activeCancel[job.ID] = cancel
	m.mu.Unlock()
	defer func() {
		cancel()
		m.mu.Lock()
		delete(m.activeCancel, job.ID)
		m.mu.Unlock()
	}()

	if err := m.store.UpdateJobProgress(jobCtx, job.ID, ports.ImportStatusDownloading, 5, "", ""); err != nil {
		return true
	}

	if m.storage != nil {
		if qErr := m.storage.CheckQuota(jobCtx, 1); qErr != nil {
			_ = m.store.UpdateJobProgress(context.Background(), job.ID, ports.ImportStatusFailed, 0, "", qErr.Error())
			return true
		}
	}

	importDir := m.effectiveImportDir(jobCtx)
	destDir := importDir
	if job.TargetFolder != "" {
		destDir = filepath.Join(importDir, filepath.FromSlash(job.TargetFolder))
	}
	if err := ensureInsideRoot(importDir, destDir); err != nil {
		_ = m.store.UpdateJobProgress(context.Background(), job.ID, ports.ImportStatusFailed, 0, "", "invalid destination folder")
		return true
	}
	if err := mkdirAllPublic(importDir, destDir); err != nil {
		_ = m.store.UpdateJobProgress(context.Background(), job.ID, ports.ImportStatusFailed, 0, "", err.Error())
		return true
	}

	// Stage yt-dlp download, thumbnail conversion, and ffmpeg re-tagging strictly
	// outside MUSIC_ROOT_DIR so Gonic's scan watcher never indexes partial or dot-temp
	// .mp3 files (which previously caused duplicate unplayable ghost albums).
	stageDir, stageCleanup, err := createStageDir(job.ID)
	if err != nil {
		_ = m.store.UpdateJobProgress(context.Background(), job.ID, ports.ImportStatusFailed, 0, "", err.Error())
		return true
	}
	defer stageCleanup()

	args := []string{
		"--no-cache-dir",
		"--no-playlist",
		"--retries", "3",
		"--fragment-retries", "3",
		"--retry-sleep", "2",
		"--socket-timeout", "30",
		"--write-info-json",
		"-x",
		"--audio-format", "mp3",
		"--audio-quality", "0",
		"--convert-thumbnails", "jpg",
		"--embed-thumbnail",
		"-P", "home:" + stageDir,
		"-P", "temp:" + stageDir,
		"--postprocessor-args", "ExtractAudio+ffmpeg_o:-id3v2_version 3",
		"--no-quiet",
		"--newline",
		"--progress",
		"--print", "after_move:filepath",
	}
	if opts.fetchMetadata {
		args = append(args,
			"--embed-metadata",
			"--postprocessor-args", "Metadata+ffmpeg_o:-id3v2_version 3",
		)
	}
	if rt := detectJSRuntime(m.runner); rt != "" {
		args = append(args, "--js-runtimes", rt)
	}
	args = append(args, "-o", "%(title).100s [%(id)s].%(ext)s", "--", job.SourceURL)

	var (
		lastPct     int
		lastDest    string
		printedDest string
	)
	runErr := runStreamInDir(jobCtx, m.runner, stageDir, "yt-dlp", args, func(line string) {
		if match := ytProgressRe.FindStringSubmatch(line); len(match) == 2 {
			if pctF, pErr := strconv.ParseFloat(match[1], 64); pErr == nil {
				pct := int(pctF * 0.85)
				if pct < 5 {
					pct = 5
				}
				if pct >= lastPct+3 || pct == 85 {
					lastPct = pct
					_ = m.store.UpdateJobProgress(jobCtx, job.ID, ports.ImportStatusDownloading, pct, "", "")
				}
			}
		} else if strings.Contains(line, "[ExtractAudio]") {
			_ = m.store.UpdateJobProgress(jobCtx, job.ID, ports.ImportStatusConverting, 94, "", "")
		}
		if dm := ytDestRe.FindStringSubmatch(line); len(dm) == 2 {
			lastDest = strings.TrimSpace(dm[1])
		} else if am := ytAlreadyRe.FindStringSubmatch(line); len(am) == 2 {
			lastDest = strings.TrimSpace(am[1])
		} else if !strings.HasPrefix(line, "[") && !strings.HasPrefix(line, "WARNING:") && !strings.HasPrefix(line, "ERROR:") {
			if _, ok := allowedAudioExts[strings.ToLower(filepath.Ext(line))]; ok {
				printedDest = strings.TrimSpace(line)
			}
		}
	})

	if runErr != nil {
		if m.consumePauseRequest(job.ID) {
			m.mu.Lock()
			m.jobOpts[job.ID] = opts
			m.mu.Unlock()
			_ = m.store.RequeueJob(context.Background(), job.ID)
			return false
		}
		if parentCtx.Err() != nil {
			_ = m.store.UpdateJobProgress(context.Background(), job.ID, ports.ImportStatusFailed, 0, "", "interrupted by server shutdown")
			return true
		}
		if errors.Is(jobCtx.Err(), context.Canceled) {
			_ = m.store.UpdateJobProgress(context.Background(), job.ID, ports.ImportStatusCancelled, 0, "", "cancelled by user")
			return true
		}
		_ = m.store.UpdateJobProgress(context.Background(), job.ID, ports.ImportStatusFailed, 0, "", runErr.Error())
		return true
	}

	if m.consumePauseRequest(job.ID) {
		m.mu.Lock()
		m.jobOpts[job.ID] = opts
		m.mu.Unlock()
		_ = m.store.RequeueJob(context.Background(), job.ID)
		return false
	}

	if printedDest != "" {
		lastDest = printedDest
	}

	var (
		relOut         string
		resolvedFolder string
		relCover       string
		hasCover       bool
		promoteJobs    []ports.ImportJob
		promoteCatalog []string
		groupedSingle  bool
	)
	metaUpdate := mergeAudioMeta(opts.userMeta, audioMeta{
		Title:       nonURLTitle(job.Title),
		Artist:      job.Artist,
		AlbumArtist: job.AlbumArtist,
		Album:       job.Album,
		Genre:       job.Genre,
		Year:        job.Year,
		TrackNumber: job.TrackNumber,
	})

	if lastDest != "" {
		stagedFile := lastDest
		if !filepath.IsAbs(stagedFile) {
			stagedFile = filepath.Join(stageDir, stagedFile)
		}
		fileExists := false
		if fi, statErr := os.Stat(stagedFile); statErr == nil && !fi.IsDir() {
			fileExists = true
		}

		// Read exact YouTube channel/uploader metadata from yt-dlp's .info.json inside stageDir
		// so each track ALWAYS gets the true channel name from its own URL (never synced across an album).
		ytInfo := readYtInfoJSON(stageDir, stagedFile)
		var probed audioMeta
		if fileExists && opts.fetchMetadata {
			probed = probeAudioTags(jobCtx, m.runner, stagedFile)
			metaUpdate = mergeAudioMeta(opts.userMeta, mergeAudioMeta(ytInfo, mergeAudioMeta(probed, metaUpdate)))
		} else if ytInfo.hasAny() {
			metaUpdate = mergeAudioMeta(opts.userMeta, mergeAudioMeta(ytInfo, metaUpdate))
		}
		channelArtist := firstNonEmpty(ytInfo.Artist, probed.Artist)

		isPlaylistOrBatch := opts.isPlaylist
		retagMeta := opts.userMeta
		if isPlaylistOrBatch {
			// Playlist / batch jobs always preserve their shared Album + AlbumArtist
			// so every track in the list lands in ONE album folder inside Gonic,
			// while each track's Artist stays locked to its own YouTube channel name.
			sharedAlbum := firstNonEmpty(opts.userMeta.Album, job.Album, metaUpdate.Album)
			sharedAlbumArtist := firstNonEmpty(opts.userMeta.AlbumArtist, job.AlbumArtist, metaUpdate.AlbumArtist, "Various Artists")
			metaUpdate.Album = sharedAlbum
			metaUpdate.AlbumArtist = sharedAlbumArtist
			retagMeta.Album = sharedAlbum
			retagMeta.AlbumArtist = sharedAlbumArtist
			if channelArtist != "" {
				metaUpdate.Artist = channelArtist
				retagMeta.Artist = channelArtist
			} else {
				retagMeta.Artist = ""
			}
		} else {
			if opts.userMeta.Artist == "" && channelArtist != "" {
				metaUpdate.Artist = channelArtist
				retagMeta.Artist = channelArtist
			}
		}
		m.identityMu.Lock()
		defer m.identityMu.Unlock()
		if fileExists {
			if err := m.checkPublishedDuplicate(jobCtx, importDir, ports.ImportJob{
				ID: job.ID, UserID: job.UserID, SourceURL: job.SourceURL, Title: metaUpdate.Title, Artist: metaUpdate.Artist,
			}); err != nil {
				_ = m.store.UpdateJobProgress(context.WithoutCancel(jobCtx), job.ID, ports.ImportStatusFailed, 0, "", err.Error())
				return true
			}
		}
		if !isPlaylistOrBatch && opts.userMeta.Album == "" {
			if opts.organize && !opts.explicitFolder {
				// Single YouTube video rule: stay standalone in Singles/ (no album!) unless
				// another track by the exact same artist already exists in the library.
				promoteJobs, promoteCatalog = m.findExistingArtistSingles(jobCtx, job.UserID, metaUpdate.Artist, job.ID, "")
			}
			if len(promoteJobs)+len(promoteCatalog) > 0 {
				metaUpdate.Album = metaUpdate.Artist
				metaUpdate.AlbumArtist = metaUpdate.Artist
				retagMeta.Album = metaUpdate.Artist
				retagMeta.AlbumArtist = metaUpdate.Artist
				groupedSingle = true
			} else {
				metaUpdate.Album = ""
				metaUpdate.AlbumArtist = ""
				retagMeta.Album = ""
				retagMeta.AlbumArtist = ""
				retagMeta.ClearAlbum = true
			}
		}

		// Re-tag audio cleanly via stream-copy inside stageDir (NEVER inside /music!).
		_, ffErr := m.runner.LookPath("ffmpeg")
		ffmpegAvailable := ffErr == nil
		if fileExists && ffmpegAvailable && retagMeta.hasAny() && strings.EqualFold(filepath.Ext(stagedFile), ".mp3") {
			taggedPath := filepath.Join(stageDir, "retag.mp3")
			ffArgs := buildFFmpegMetadataArgs(stagedFile, "", taggedPath, false, retagMeta)
			if _, tagErr := runOutputInDir(jobCtx, m.runner, stageDir, "ffmpeg", ffArgs...); tagErr == nil {
				if rErr := os.Rename(taggedPath, stagedFile); rErr != nil {
					_ = os.Remove(taggedPath)
				}
			} else {
				_ = os.Remove(taggedPath)
			}
		}

		// Decide final destination folder inside importDir.
		finalDir := destDir
		if opts.organize && !opts.explicitFolder && job.TargetFolder == "" {
			if isPlaylistOrBatch {
				orgFolder := buildArtistAlbumFolder(audioMeta{
					AlbumArtist: firstNonEmpty(metaUpdate.AlbumArtist, "Various Artists"),
					Album:       metaUpdate.Album,
				})
				if orgFolder != "" {
					cand := filepath.Join(importDir, filepath.FromSlash(orgFolder))
					if ensureInsideRoot(importDir, cand) == nil {
						finalDir = cand
					}
				}
			} else if groupedSingle || metaUpdate.Album != "" {
				orgFolder := buildArtistAlbumFolder(metaUpdate)
				if orgFolder != "" {
					cand := filepath.Join(importDir, filepath.FromSlash(orgFolder))
					if ensureInsideRoot(importDir, cand) == nil {
						finalDir = cand
					}
				}
			} else {
				cand := filepath.Join(importDir, singlesFolderName)
				if ensureInsideRoot(importDir, cand) == nil {
					finalDir = cand
				}
			}
		}
		if err := mkdirAllPublic(importDir, finalDir); err != nil {
			_ = m.store.UpdateJobProgress(context.Background(), job.ID, ports.ImportStatusFailed, 0, "", err.Error())
			return true
		}

		// Move finalized MP3 into importDir atomically (uses non-audio `.mypop-tmp` if cross-device).
		finalPath := ""
		if fileExists {
			ext := filepath.Ext(stagedFile)
			stem := strings.TrimSuffix(filepath.Base(stagedFile), ext)
			if opts.userMeta.Title != "" {
				stem = opts.userMeta.Title
			}
			safeStem := sanitizeSegment(stem)
			if safeStem == "" {
				safeStem = "imported-track"
			}
			safeStem = formatTrackStem(safeStem, metaUpdate.TrackNumber)
			finalPath = uniqueDestPath(finalDir, safeStem, ext)
			if mvErr := moveFileAtomicSafe(stagedFile, finalPath); mvErr != nil {
				_ = m.store.UpdateJobProgress(context.Background(), job.ID, ports.ImportStatusFailed, 0, "", mvErr.Error())
				return true
			}
		}

		// Extract embedded artwork into <albumDir>/cover.jpg (0o644) only for album folders.
		// Singles/ is shared across unrelated artists so cover art stays embedded in the MP3.
		if finalPath != "" {
			inSinglesDir := isSameDirName(importDir, finalDir, singlesFolderName)
			if inSinglesDir {
				if ffmpegAvailable {
					tmpCover := filepath.Join(stageDir, "ytcover.jpg")
					if extractEmbeddedCover(jobCtx, m.runner, stageDir, finalPath, tmpCover) {
						hasCover = true
					}
				}
			} else {
				existingCover := filepath.Join(finalDir, "cover.jpg")
				if fi, statErr := os.Stat(existingCover); statErr == nil && fi.Size() > 0 {
					_ = chmodPublicFile(existingCover)
					if r, rErr := filepath.Rel(importDir, existingCover); rErr == nil && !strings.HasPrefix(r, "..") {
						relCover = filepath.ToSlash(r)
						hasCover = true
					}
				} else if ffmpegAvailable {
					tmpCover := filepath.Join(stageDir, "ytcover.jpg")
					if extractEmbeddedCover(jobCtx, m.runner, stageDir, finalPath, tmpCover) {
						if writtenPath, _, cErr := writeCoverFileAtomic(finalDir, tmpCover, false); cErr == nil {
							if r, rErr := filepath.Rel(importDir, writtenPath); rErr == nil && !strings.HasPrefix(r, "..") {
								relCover = filepath.ToSlash(r)
								hasCover = true
							}
						}
					}
				}
			}

			if r, rErr := filepath.Rel(importDir, finalPath); rErr == nil && !strings.HasPrefix(r, "..") {
				relOut = filepath.ToSlash(r)
				if dirRel := filepath.ToSlash(filepath.Dir(r)); dirRel != "." && dirRel != "/" {
					resolvedFolder = dirRel
				}
			}
			if metaUpdate.Title == "" {
				title := strings.TrimSuffix(filepath.Base(finalPath), filepath.Ext(finalPath))
				metaUpdate.Title = strings.TrimSpace(title)
			}
		}
	}

	_ = m.store.UpdateJobMetadata(context.Background(), job.ID, ports.ImportJobMetaUpdate{
		Title:        metaUpdate.Title,
		Artist:       metaUpdate.Artist,
		AlbumArtist:  metaUpdate.AlbumArtist,
		Album:        metaUpdate.Album,
		Genre:        metaUpdate.Genre,
		Year:         metaUpdate.Year,
		TrackNumber:  metaUpdate.TrackNumber,
		TargetFolder: resolvedFolder,
		CoverPath:    relCover,
		HasCover:     hasCover,
		UpdateCover:  hasCover,
	})

	_ = m.store.UpdateJobProgress(context.Background(), job.ID, ports.ImportStatusScanning, 98, relOut, "")
	if groupedSingle {
		m.promoteExistingSinglesToArtistAlbum(jobCtx, metaUpdate.Artist, importDir, job.ID, promoteJobs, promoteCatalog)
	}
	m.scheduleScan()
	_ = m.store.UpdateJobProgress(context.Background(), job.ID, ports.ImportStatusCompleted, 100, relOut, "")
	return true
}

func buildSafeRelativeFolder(explicitFolder, relativePath string) string {
	var parts []string
	for _, seg := range strings.Split(strings.ReplaceAll(explicitFolder, "\\", "/"), "/") {
		if s := sanitizeSegment(seg); s != "" {
			parts = append(parts, s)
		}
	}
	if relativePath != "" {
		dir := filepath.ToSlash(filepath.Dir(strings.ReplaceAll(relativePath, "\\", "/")))
		if dir != "." && dir != "/" {
			for _, seg := range strings.Split(dir, "/") {
				if s := sanitizeSegment(seg); s != "" {
					parts = append(parts, s)
				}
			}
		}
	}
	if len(parts) > 4 {
		parts = parts[:4]
	}
	return strings.Join(parts, "/")
}

// sanitizeSegment preserves Unicode letters (including Vietnamese diacritics),
// digits, spaces, '-', '_', '.', '()', and '&', while stripping traversal,
// separators, control characters, and reserved filesystem characters.
func sanitizeSegment(raw string) string {
	s := strings.TrimSpace(raw)
	s = strings.ReplaceAll(s, "..", "")
	s = strings.ReplaceAll(s, "/", " ")
	s = strings.ReplaceAll(s, "\\", " ")
	var b strings.Builder
	for _, r := range s {
		if unicode.IsControl(r) {
			continue
		}
		switch r {
		case '<', '>', ':', '"', '|', '?', '*':
			continue
		default:
			b.WriteRune(r)
		}
	}
	out := strings.Trim(strings.Join(strings.Fields(b.String()), " "), ". ")
	if utf8.RuneCountInString(out) > 96 {
		runes := []rune(out)
		out = strings.TrimSpace(string(runes[:96]))
	}
	return out
}

func ensureInsideRoot(root, target string) error {
	absRoot, err := filepath.Abs(root)
	if err != nil {
		return err
	}
	absTarget, err := filepath.Abs(target)
	if err != nil {
		return err
	}
	rel, err := filepath.Rel(absRoot, absTarget)
	if err != nil {
		return err
	}
	if rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return errors.New("path escapes import root")
	}
	return nil
}

func uniqueDestPath(dir, stem, ext string) string {
	cand := filepath.Join(dir, stem+ext)
	if _, err := os.Stat(cand); errors.Is(err, os.ErrNotExist) {
		return cand
	}
	for i := 2; i < 1000; i++ {
		cand = filepath.Join(dir, fmt.Sprintf("%s-%d%s", stem, i, ext))
		if _, err := os.Stat(cand); errors.Is(err, os.ErrNotExist) {
			return cand
		}
	}
	return filepath.Join(dir, fmt.Sprintf("%s-%d%s", stem, time.Now().UnixNano(), ext))
}

func randomHexID() (string, error) {
	var buf [12]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf[:]), nil
}
