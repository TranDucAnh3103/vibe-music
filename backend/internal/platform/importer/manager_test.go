package importer

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

type fakeImportStore struct {
	mu   sync.Mutex
	jobs map[string]*ports.ImportJob
}

func newFakeImportStore() *fakeImportStore {
	return &fakeImportStore{jobs: make(map[string]*ports.ImportJob)}
}

func (f *fakeImportStore) CreateJob(_ context.Context, j *ports.ImportJob) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	cp := *j
	f.jobs[j.ID] = &cp
	return nil
}

func (f *fakeImportStore) CreateJobs(_ context.Context, jobs []*ports.ImportJob) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, j := range jobs {
		cp := *j
		f.jobs[j.ID] = &cp
	}
	return nil
}

func (f *fakeImportStore) GetJob(_ context.Context, userID, id string) (*ports.ImportJob, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	j, ok := f.jobs[id]
	if !ok || j.UserID != userID {
		return nil, ports.ErrNotFound
	}
	cp := *j
	return &cp, nil
}

func (f *fakeImportStore) ListJobs(_ context.Context, userID string, _ int) ([]ports.ImportJob, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []ports.ImportJob
	for _, j := range f.jobs {
		if j.UserID == userID {
			out = append(out, *j)
		}
	}
	return out, nil
}

func (f *fakeImportStore) CountPendingJobs(_ context.Context) (int, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	count := 0
	for _, job := range f.jobs {
		switch job.Status {
		case ports.ImportStatusQueued, ports.ImportStatusDownloading, ports.ImportStatusConverting, ports.ImportStatusScanning:
			count++
		}
	}
	return count, nil
}

func (f *fakeImportStore) NextQueuedJob(_ context.Context) (*ports.ImportJob, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, j := range f.jobs {
		if j.SourceType == ports.ImportSourceYouTube && j.Status == ports.ImportStatusQueued {
			cp := *j
			return &cp, nil
		}
	}
	return nil, ports.ErrNotFound
}

func (f *fakeImportStore) UpdateJobProgress(_ context.Context, id string, status ports.ImportStatus, progress int, outputPath, errMsg string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if j, ok := f.jobs[id]; ok {
		j.Status = status
		j.Progress = progress
		if outputPath != "" {
			j.OutputPath = outputPath
		}
		j.ErrorMessage = errMsg
	}
	return nil
}

func (f *fakeImportStore) UpdateJobMeta(_ context.Context, id, title, artist, album string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if j, ok := f.jobs[id]; ok {
		if title != "" {
			j.Title = title
		}
		if artist != "" {
			j.Artist = artist
		}
		if album != "" {
			j.Album = album
		}
	}
	return nil
}

func (f *fakeImportStore) ResetStaleActiveJobs(_ context.Context, _ string) error { return nil }

func (f *fakeImportStore) CancelJob(_ context.Context, userID, id string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	j, ok := f.jobs[id]
	if !ok || j.UserID != userID {
		return ports.ErrNotFound
	}
	j.Status = ports.ImportStatusCancelled
	return nil
}

func (f *fakeImportStore) RetryJob(_ context.Context, userID, id string) (*ports.ImportJob, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	j, ok := f.jobs[id]
	if !ok || j.UserID != userID {
		return nil, ports.ErrNotFound
	}
	j.Status = ports.ImportStatusQueued
	j.Progress = 0
	cp := *j
	return &cp, nil
}

func (f *fakeImportStore) DeleteCompletedJobs(_ context.Context, userID string) (int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var removed int64
	for id, j := range f.jobs {
		if j.UserID == userID && (j.Status == ports.ImportStatusCompleted || j.Status == ports.ImportStatusFailed || j.Status == ports.ImportStatusCancelled) {
			delete(f.jobs, id)
			removed++
		}
	}
	return removed, nil
}

type fakeRunner struct {
	available map[string]bool
	output    []byte
	lines     []string
}

func (r *fakeRunner) LookPath(name string) (string, error) {
	if r.available[name] {
		return "/usr/bin/" + name, nil
	}
	return "", os.ErrNotExist
}

func (r *fakeRunner) Output(_ context.Context, _ string, _ ...string) ([]byte, error) {
	return r.output, nil
}

func (r *fakeRunner) Stream(_ context.Context, _ string, _ []string, onLine func(string)) error {
	for _, line := range r.lines {
		onLine(line)
	}
	return nil
}

func TestValidateYouTubeURL(t *testing.T) {
	good := []string{
		"https://www.youtube.com/watch?v=dQw4w9WgXcQ",
		"https://youtu.be/dQw4w9WgXcQ",
		"https://music.youtube.com/playlist?list=PL123456",
	}
	for _, u := range good {
		if _, err := ValidateYouTubeURL(u); err != nil {
			t.Fatalf("expected valid URL %q, got error: %v", u, err)
		}
	}

	bad := []string{
		"",
		"--exec=whoami",
		"file:///etc/passwd",
		"https://evil.example/watch?v=123",
		"https://youtube.com.evil.com/watch?v=123",
		"https://youtube.com/",
	}
	for _, u := range bad {
		if _, err := ValidateYouTubeURL(u); err == nil {
			t.Fatalf("expected rejection for bad URL %q", u)
		}
	}
}

func TestImportUploadSanitizesPathsAndRejectsBadExt(t *testing.T) {
	dir := t.TempDir()
	store := newFakeImportStore()
	mgr := NewManager(ManagerConfig{
		Store:     store,
		ImportDir: dir,
		Runner:    &fakeRunner{available: map[string]bool{}},
	})

	if _, err := mgr.ImportUpload(context.Background(), ports.ImportUploadRequest{
		UserID:   "u1",
		Filename: "evil.sh",
		Body:     strings.NewReader("echo hi"),
	}); err == nil {
		t.Fatal("expected rejection for .sh extension")
	}

	job, err := mgr.ImportUpload(context.Background(), ports.ImportUploadRequest{
		UserID:       "u1",
		Filename:     "../../track:01?.mp3",
		RelativePath: "../../My Album/track:01?.mp3",
		Body:         strings.NewReader("FAKE-MP3"),
	})
	if err != nil {
		t.Fatalf("ImportUpload failed: %v", err)
	}
	if job.Status != ports.ImportStatusCompleted || job.Progress != 100 {
		t.Fatalf("unexpected job state: %+v", job)
	}
	saved := filepath.Join(dir, filepath.FromSlash(job.OutputPath))
	if _, err := os.Stat(saved); err != nil {
		t.Fatalf("expected saved file at %q, err=%v", saved, err)
	}
	if strings.Contains(job.OutputPath, "..") {
		t.Fatalf("output path contains traversal: %q", job.OutputPath)
	}
}

func TestEnqueueYouTubeExpandsPlaylistAndProcessesQueue(t *testing.T) {
	dir := t.TempDir()
	store := newFakeImportStore()
	runner := &fakeRunner{
		available: map[string]bool{"yt-dlp": true, "ffmpeg": true},
		output:    []byte(`{"title":"Demo Mix","entries":[{"id":"vid1","title":"Track A","uploader":"Artist A"},{"id":"vid2","title":"Track B","uploader":"Artist B"}]}`),
		lines: []string{
			"[download] 42.5% of 3.0MiB",
			"[ExtractAudio] Destination: " + filepath.Join(dir, "Demo Mix", "Track_A.mp3"),
		},
	}
	mgr := NewManager(ManagerConfig{
		Store:     store,
		ImportDir: dir,
		Runner:    runner,
	})

	jobs, expanded, err := mgr.EnqueueYouTube(context.Background(), ports.ImportYouTubeRequest{
		UserID: "u1",
		URLs:   []string{"https://www.youtube.com/playlist?list=PL999"},
	})
	if err != nil {
		t.Fatalf("EnqueueYouTube: %v", err)
	}
	if expanded != 2 || len(jobs) != 2 {
		t.Fatalf("expected 2 expanded jobs, got expanded=%d len=%d", expanded, len(jobs))
	}

	ctx, cancel := context.WithCancel(context.Background())
	var wg sync.WaitGroup
	mgr.Start(ctx, &wg)

	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		list, sum, _ := mgr.ListJobs(context.Background(), "u1", 10)
		if sum.Completed == 2 && len(list) == 2 {
			cancel()
			wg.Wait()
			return
		}
		time.Sleep(25 * time.Millisecond)
	}
	cancel()
	wg.Wait()
	t.Fatal("timed out waiting for fake yt-dlp queue jobs to complete")
}

type fakeQuotaStorage struct {
	err error
	dir string
}

func (f *fakeQuotaStorage) GetStatus(_ context.Context) (*ports.StorageStatus, error) {
	return &ports.StorageStatus{
		Settings: ports.StorageSettings{VPSRootPath: "/srv/vibe-music", ImportSubpath: "imports", QuotaBytes: 10 << 30, MaxUploadBytes: 64 << 20},
		Usage:    ports.StorageUsage{QuotaBytes: 10 << 30, RemainingBytes: 10 << 30},
	}, nil
}
func (f *fakeQuotaStorage) GetSettings(_ context.Context) (ports.StorageSettings, error) {
	return ports.StorageSettings{VPSRootPath: "/srv/vibe-music", ImportSubpath: "imports", QuotaBytes: 10 << 30, MaxUploadBytes: 64 << 20}, nil
}
func (f *fakeQuotaStorage) UpdateSettings(_ context.Context, _ ports.StorageSettingsUpdate) (*ports.StorageStatus, error) {
	return f.GetStatus(context.Background())
}
func (f *fakeQuotaStorage) ResolveImportDir(_ context.Context) string { return f.dir }
func (f *fakeQuotaStorage) MaxUploadBytes(_ context.Context) int64    { return 64 << 20 }
func (f *fakeQuotaStorage) CheckQuota(_ context.Context, _ int64) error {
	return f.err
}

func TestImportUploadAndYouTubeEnforceQuota(t *testing.T) {
	dir := t.TempDir()
	mgr := NewManager(ManagerConfig{
		Store:   newFakeImportStore(),
		Storage: &fakeQuotaStorage{dir: dir, err: ports.ErrStorageQuotaExceeded},
		Runner:  &fakeRunner{available: map[string]bool{"yt-dlp": true}},
	})

	if _, err := mgr.ImportUpload(context.Background(), ports.ImportUploadRequest{
		UserID:   "u1",
		Filename: "big.mp3",
		Body:     strings.NewReader("AUDIO"),
	}); !errors.Is(err, ports.ErrStorageQuotaExceeded) {
		t.Fatalf("expected ErrStorageQuotaExceeded on upload, got %v", err)
	}

	if _, _, err := mgr.EnqueueYouTube(context.Background(), ports.ImportYouTubeRequest{
		UserID: "u1",
		URLs:   []string{"https://youtu.be/dQw4w9WgXcQ"},
	}); !errors.Is(err, ports.ErrStorageQuotaExceeded) {
		t.Fatalf("expected ErrStorageQuotaExceeded on YouTube enqueue, got %v", err)
	}
}
