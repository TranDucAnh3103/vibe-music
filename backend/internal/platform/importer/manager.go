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
	"time"
	"unicode"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

const (
	defaultMaxUploadBytes int64 = 64 << 20 // 64 MiB
	maxYouTubeURLsBatch         = ports.MaxPendingImports
	maxPlaylistExpand           = ports.MaxPendingImports
	scanDebounceDuration        = 2 * time.Second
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

// CommandRunner abstracts external CLI execution (yt-dlp / ffmpeg) for clean testing.
type CommandRunner interface {
	LookPath(name string) (string, error)
	Output(ctx context.Context, name string, args ...string) ([]byte, error)
	Stream(ctx context.Context, name string, args []string, onLine func(string)) error
}

type execCommandRunner struct{}

func (execCommandRunner) LookPath(name string) (string, error) {
	return exec.LookPath(name)
}

func (execCommandRunner) Output(ctx context.Context, name string, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	if err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg == "" {
			msg = err.Error()
		}
		if len(msg) > 240 {
			msg = msg[:240]
		}
		return nil, fmt.Errorf("%s failed: %s", name, msg)
	}
	return stdout.Bytes(), nil
}

func (execCommandRunner) Stream(ctx context.Context, name string, args []string, onLine func(string)) error {
	cmd := exec.CommandContext(ctx, name, args...)
	pr, pw := io.Pipe()
	cmd.Stdout = pw
	cmd.Stderr = pw

	if err := cmd.Start(); err != nil {
		_ = pr.Close()
		_ = pw.Close()
		return err
	}

	var (
		scanWG   sync.WaitGroup
		lastLine string
		lineMu   sync.Mutex
	)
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
			lineMu.Lock()
			lastLine = line
			lineMu.Unlock()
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
		lineMu.Lock()
		tail := lastLine
		lineMu.Unlock()
		if tail != "" {
			if len(tail) > 240 {
				tail = tail[:240]
			}
			return fmt.Errorf("%s failed: %s", name, tail)
		}
		return waitErr
	}
	return nil
}

// ManagerConfig configures the music import manager.
type ManagerConfig struct {
	Store          ports.ImportStore
	Catalog        ports.MediaCatalogPort
	Storage        ports.StorageService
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
	importDir      string
	maxUploadBytes int64
	log            *slog.Logger
	runner         CommandRunner

	wakeCh chan struct{}

	mu           sync.Mutex
	activeCancel map[string]context.CancelFunc
	scanTimer    *time.Timer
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
		importDir:      strings.TrimSpace(cfg.ImportDir),
		maxUploadBytes: maxBytes,
		log:            cfg.Logger,
		runner:         runner,
		wakeCh:         make(chan struct{}, 1),
		activeCancel:   make(map[string]context.CancelFunc),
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
			m.log.Warn("auto library scan after import failed", slog.String("error", err.Error()))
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
	sum := ports.ImportQueueSummary{Total: len(jobs), QueueLimit: ports.MaxPendingImports, QueueUsed: used}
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

// ImportUpload saves a streamed audio file into the configured import directory (optionally converting to MP3).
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
	ext := strings.ToLower(filepath.Ext(strings.TrimSpace(req.Filename)))
	if _, ok := allowedAudioExts[ext]; !ok {
		return nil, ValidationError{Message: fmt.Sprintf("unsupported audio format %q (allowed: mp3, flac, m4a, ogg, opus, wav, aac)", ext)}
	}

	destFolder := buildSafeRelativeFolder(req.Folder, req.RelativePath)
	destDir := importDir
	if destFolder != "" {
		destDir = filepath.Join(importDir, filepath.FromSlash(destFolder))
	}
	if err := ensureInsideRoot(importDir, destDir); err != nil {
		return nil, ValidationError{Message: "invalid destination folder path"}
	}
	if err := os.MkdirAll(destDir, 0o750); err != nil {
		return nil, fmt.Errorf("create import directory: %w", err)
	}

	baseTitle := strings.TrimSuffix(filepath.Base(req.Filename), filepath.Ext(req.Filename))
	safeStem := sanitizeSegment(baseTitle)
	if safeStem == "" {
		safeStem = "imported-track"
	}

	finalExt := ext
	convertToMP3 := req.ConvertMP3 && ext != ".mp3"
	if convertToMP3 {
		if _, err := m.runner.LookPath("ffmpeg"); err != nil {
			convertToMP3 = false
		} else {
			finalExt = ".mp3"
		}
	}

	id, err := randomHexID()
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	job := &ports.ImportJob{
		ID:           id,
		UserID:       req.UserID,
		BatchID:      sanitizeSegment(req.BatchID),
		SourceType:   ports.ImportSourceUpload,
		Title:        strings.TrimSpace(baseTitle),
		TargetFolder: destFolder,
		Status:       ports.ImportStatusDownloading,
		Progress:     15,
		CreatedAt:    now,
		UpdatedAt:    now,
	}
	if job.Title == "" {
		job.Title = safeStem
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

	tmpPath := filepath.Join(destDir, "."+id+".upload"+ext)
	defer func() { _ = os.Remove(tmpPath) }()

	out, err := os.OpenFile(tmpPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o640)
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

	stagedPath := tmpPath
	if convertToMP3 {
		if err := m.store.UpdateJobProgress(ctx, id, ports.ImportStatusConverting, 70, "", ""); err != nil {
			_ = m.store.UpdateJobProgress(context.WithoutCancel(ctx), id, ports.ImportStatusFailed, 0, "", err.Error())
			return nil, err
		}
		stagedPath = filepath.Join(destDir, "."+id+".converted.mp3")
		defer func() { _ = os.Remove(stagedPath) }()
		if _, err := m.runner.Output(ctx, "ffmpeg", "-y", "-i", tmpPath, "-vn", "-codec:a", "libmp3lame", "-qscale:a", "2", stagedPath); err != nil {
			_ = m.store.UpdateJobProgress(context.WithoutCancel(ctx), id, ports.ImportStatusFailed, 0, "", err.Error())
			return nil, fmt.Errorf("convert to mp3: %w", err)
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
		if err := os.Rename(stagedPath, finalPath); err != nil {
			return fmt.Errorf("finalize uploaded file: %w", err)
		}
		return m.store.UpdateJobProgress(context.WithoutCancel(ctx), id, ports.ImportStatusCompleted, 100, filepath.ToSlash(relOut), "")
	}()
	if finalizeErr != nil {
		_ = m.store.UpdateJobProgress(context.WithoutCancel(ctx), id, ports.ImportStatusFailed, 0, "", finalizeErr.Error())
		return nil, finalizeErr
	}
	m.scheduleScan()

	return m.store.GetJob(ctx, req.UserID, id)
}

type ytPlaylistJSON struct {
	Title   string `json:"title"`
	Entries []struct {
		ID       string `json:"id"`
		Title    string `json:"title"`
		URL      string `json:"url"`
		Uploader string `json:"uploader"`
	} `json:"entries"`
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

	var (
		jobs          []*ports.ImportJob
		expandedCount int
	)

	for _, raw := range req.URLs {
		validURL, err := ValidateYouTubeURL(raw)
		if err != nil {
			return nil, 0, err
		}

		// Expand playlist links so the user sees every track individually in the queue.
		if isPlaylistCandidate(validURL) {
			expandCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
			out, expErr := m.runner.Output(expandCtx, "yt-dlp", "--flat-playlist", "--dump-single-json", "--no-warnings", "--playlist-end", strconv.Itoa(maxPlaylistExpand), "--", validURL)
			cancel()
			if expErr == nil && len(out) > 0 {
				var parsed ytPlaylistJSON
				if jErr := json.Unmarshal(out, &parsed); jErr == nil && len(parsed.Entries) > 0 {
					plFolder := safeFolder
					if plFolder == "" && parsed.Title != "" {
						plFolder = sanitizeSegment(parsed.Title)
					}
					for _, ent := range parsed.Entries {
						entryURL := strings.TrimSpace(ent.URL)
						if entryURL == "" && ent.ID != "" {
							entryURL = "https://www.youtube.com/watch?v=" + ent.ID
						} else if entryURL != "" && !strings.HasPrefix(entryURL, "http") {
							entryURL = "https://www.youtube.com/watch?v=" + entryURL
						}
						if _, vErr := ValidateYouTubeURL(entryURL); vErr != nil {
							continue
						}
						id, idErr := randomHexID()
						if idErr != nil {
							return nil, 0, idErr
						}
						title := strings.TrimSpace(ent.Title)
						if title == "" {
							title = entryURL
						}
						jobs = append(jobs, &ports.ImportJob{
							ID:           id,
							UserID:       req.UserID,
							BatchID:      batchID,
							SourceType:   ports.ImportSourceYouTube,
							SourceURL:    entryURL,
							Title:        title,
							Artist:       strings.TrimSpace(ent.Uploader),
							Album:        strings.TrimSpace(parsed.Title),
							TargetFolder: plFolder,
							Status:       ports.ImportStatusQueued,
							Progress:     0,
						})
						if len(jobs) > ports.MaxPendingImports {
							return nil, 0, ports.ErrImportQueueFull
						}
						expandedCount++
					}
					continue
				}
			}
		}

		id, idErr := randomHexID()
		if idErr != nil {
			return nil, 0, idErr
		}
		jobs = append(jobs, &ports.ImportJob{
			ID:           id,
			UserID:       req.UserID,
			BatchID:      batchID,
			SourceType:   ports.ImportSourceYouTube,
			SourceURL:    validURL,
			Title:        validURL,
			TargetFolder: safeFolder,
			Status:       ports.ImportStatusQueued,
			Progress:     0,
		})
	}

	if len(jobs) == 0 {
		return nil, 0, ValidationError{Message: "no valid YouTube tracks found"}
	}
	if err := m.store.CreateJobs(ctx, jobs); err != nil {
		return nil, 0, err
	}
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

// ClearCompleted removes finished jobs owned by userID.
func (m *Manager) ClearCompleted(ctx context.Context, userID string) (int64, error) {
	return m.store.DeleteCompletedJobs(ctx, userID)
}

func (m *Manager) processOne(parentCtx context.Context) bool {
	job, err := m.store.NextQueuedJob(parentCtx)
	if err != nil {
		if !errors.Is(err, ports.ErrNotFound) && m.log != nil {
			m.log.Warn("failed to fetch next queued import job", slog.String("error", err.Error()))
		}
		return false
	}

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
	if err := os.MkdirAll(destDir, 0o750); err != nil {
		_ = m.store.UpdateJobProgress(context.Background(), job.ID, ports.ImportStatusFailed, 0, "", err.Error())
		return true
	}

	outTemplate := filepath.Join(destDir, "%(title).100s [%(id)s].%(ext)s")
	args := []string{
		"--no-playlist",
		"-x",
		"--audio-format", "mp3",
		"--audio-quality", "0",
		"--embed-thumbnail",
		"--add-metadata",
		"--newline",
		"--progress",
		"--restrict-filenames",
		"-o", outTemplate,
		"--", job.SourceURL,
	}

	var (
		lastPct  int
		lastDest string
	)
	runErr := m.runner.Stream(jobCtx, "yt-dlp", args, func(line string) {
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
		}
	})

	if runErr != nil {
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

	relOut := ""
	if lastDest != "" {
		if r, rErr := filepath.Rel(importDir, lastDest); rErr == nil && !strings.HasPrefix(r, "..") {
			relOut = filepath.ToSlash(r)
		}
		title := strings.TrimSuffix(filepath.Base(lastDest), filepath.Ext(lastDest))
		if strings.HasPrefix(job.Title, "http") && title != "" {
			_ = m.store.UpdateJobMeta(context.Background(), job.ID, strings.ReplaceAll(title, "_", " "), "", "")
		}
	}

	_ = m.store.UpdateJobProgress(context.Background(), job.ID, ports.ImportStatusScanning, 98, relOut, "")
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
	if len(out) > 96 {
		out = strings.TrimSpace(out[:96])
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
