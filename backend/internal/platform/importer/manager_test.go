package importer

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

type fakeImportStore struct {
	mu     sync.Mutex
	jobs   map[string]*ports.ImportJob
	order  []string
	paused bool
}

func newFakeImportStore() *fakeImportStore {
	return &fakeImportStore{jobs: make(map[string]*ports.ImportJob)}
}

func (f *fakeImportStore) CreateJob(_ context.Context, j *ports.ImportJob) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if _, exists := f.jobs[j.ID]; !exists {
		f.order = append(f.order, j.ID)
	}
	cp := *j
	f.jobs[j.ID] = &cp
	return nil
}

func (f *fakeImportStore) CreateJobs(_ context.Context, jobs []*ports.ImportJob) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, j := range jobs {
		if _, exists := f.jobs[j.ID]; !exists {
			f.order = append(f.order, j.ID)
		}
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
	for _, id := range f.order {
		j, ok := f.jobs[id]
		if !ok {
			continue
		}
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
	return f.UpdateJobMetadata(context.Background(), id, ports.ImportJobMetaUpdate{
		Title:  title,
		Artist: artist,
		Album:  album,
	})
}

func (f *fakeImportStore) UpdateJobMetadata(_ context.Context, id string, meta ports.ImportJobMetaUpdate) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if j, ok := f.jobs[id]; ok {
		if meta.Title != "" {
			j.Title = meta.Title
		}
		if meta.Artist != "" {
			j.Artist = meta.Artist
		}
		if meta.AlbumArtist != "" {
			j.AlbumArtist = meta.AlbumArtist
		}
		if meta.Album != "" {
			j.Album = meta.Album
		}
		if meta.Genre != "" {
			j.Genre = meta.Genre
		}
		if meta.Year > 0 {
			j.Year = meta.Year
		}
		if meta.TrackNumber > 0 {
			j.TrackNumber = meta.TrackNumber
		}
		if meta.TargetFolder != "" {
			j.TargetFolder = meta.TargetFolder
		}
		if meta.UpdateCover {
			j.CoverPath = meta.CoverPath
			j.HasCover = meta.HasCover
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

func (f *fakeImportStore) UpdateJobUser(_ context.Context, userID, id string, meta ports.ImportJobMetaUpdate) (*ports.ImportJob, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	j, ok := f.jobs[id]
	if !ok || j.UserID != userID {
		return nil, ports.ErrNotFound
	}
	j.Title = meta.Title
	j.Artist = meta.Artist
	j.AlbumArtist = meta.AlbumArtist
	j.Album = meta.Album
	j.Genre = meta.Genre
	j.Year = meta.Year
	j.TrackNumber = meta.TrackNumber
	if meta.TargetFolder != "" {
		j.TargetFolder = meta.TargetFolder
	}
	cp := *j
	return &cp, nil
}

func (f *fakeImportStore) DeleteJob(_ context.Context, userID, id string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	j, ok := f.jobs[id]
	if !ok || j.UserID != userID {
		return ports.ErrNotFound
	}
	delete(f.jobs, id)
	return nil
}

func (f *fakeImportStore) DeleteCompletedJobs(_ context.Context, userID string) (int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var removed int64
	for id, j := range f.jobs {
		if j.UserID == userID && j.Status == ports.ImportStatusCompleted {
			delete(f.jobs, id)
			removed++
		}
	}
	return removed, nil
}

func (f *fakeImportStore) RequeueJob(_ context.Context, id string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if j, ok := f.jobs[id]; ok {
		j.Status = ports.ImportStatusQueued
		j.Progress = 0
		j.ErrorMessage = ""
	}
	return nil
}

func (f *fakeImportStore) CancelJobs(_ context.Context, userID string, ids []string, allPending bool) ([]string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	set := make(map[string]struct{}, len(ids))
	for _, id := range ids {
		set[id] = struct{}{}
	}
	var out []string
	for id, j := range f.jobs {
		if j.UserID != userID {
			continue
		}
		if j.Status != ports.ImportStatusQueued && j.Status != ports.ImportStatusDownloading && j.Status != ports.ImportStatusConverting && j.Status != ports.ImportStatusScanning {
			continue
		}
		if allPending {
			j.Status = ports.ImportStatusCancelled
			out = append(out, id)
		} else if _, ok := set[id]; ok {
			j.Status = ports.ImportStatusCancelled
			out = append(out, id)
		}
	}
	return out, nil
}

func (f *fakeImportStore) DeleteJobs(_ context.Context, userID string, ids []string, all bool) ([]string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	set := make(map[string]struct{}, len(ids))
	for _, id := range ids {
		set[id] = struct{}{}
	}
	var out []string
	for id, j := range f.jobs {
		if j.UserID != userID {
			continue
		}
		if all {
			delete(f.jobs, id)
			out = append(out, id)
		} else if _, ok := set[id]; ok {
			delete(f.jobs, id)
			out = append(out, id)
		}
	}
	return out, nil
}

func (f *fakeImportStore) RetryJobs(_ context.Context, userID string, ids []string, allFailed bool) (int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	set := make(map[string]struct{}, len(ids))
	for _, id := range ids {
		set[id] = struct{}{}
	}
	var n int64
	for id, j := range f.jobs {
		if j.UserID != userID || j.SourceType != ports.ImportSourceYouTube {
			continue
		}
		if j.Status != ports.ImportStatusFailed && j.Status != ports.ImportStatusCancelled {
			continue
		}
		if allFailed {
			j.Status = ports.ImportStatusQueued
			j.Progress = 0
			n++
		} else if _, ok := set[id]; ok {
			j.Status = ports.ImportStatusQueued
			j.Progress = 0
			n++
		}
	}
	return n, nil
}

func (f *fakeImportStore) GetQueuePaused(_ context.Context) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.paused, nil
}

func (f *fakeImportStore) SetQueuePaused(_ context.Context, paused bool) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.paused = paused
	return nil
}

type recordedCall struct {
	dir  string
	name string
	args []string
}

type fakeRunner struct {
	streamFn    func(dir string, args []string, onLine func(string)) error
	mu          sync.Mutex
	available   map[string]bool
	output      []byte
	outputFn    func(name string, args []string) ([]byte, error)
	lines       []string
	streamErr   error
	outputCalls []recordedCall
	streamCalls []recordedCall
}

func TestEnqueueRejectsDuplicateVideoAndTrackMetadata(t *testing.T) {
	ctx := context.Background()
	store := newFakeImportStore()
	mgr := NewManager(ManagerConfig{
		Store: store, ImportDir: t.TempDir(),
		Runner: &fakeRunner{available: map[string]bool{"yt-dlp": true}},
	})
	req := ports.ImportYouTubeRequest{
		UserID: "listener", URLs: []string{"https://www.youtube.com/watch?v=abcdefghijk"},
		Title: "Summer Light", Artist: "Example Artist",
	}
	jobs, _, err := mgr.EnqueueYouTube(ctx, req)
	if err != nil || len(jobs) != 1 {
		t.Fatalf("first enqueue: jobs=%d err=%v", len(jobs), err)
	}
	for _, duplicate := range []ports.ImportYouTubeRequest{
		{UserID: req.UserID, URLs: []string{"https://youtu.be/abcdefghijk?si=tracking"}},
		{UserID: req.UserID, URLs: []string{"https://www.youtube.com/watch?v=another1234"}, Title: " summer   LIGHT ", Artist: "EXAMPLE ARTIST"},
	} {
		if _, _, err := mgr.EnqueueYouTube(ctx, duplicate); !errors.Is(err, ports.ErrImportDuplicate) {
			t.Fatalf("expected duplicate rejection, got %v", err)
		}
	}
	jobs, _, err = mgr.EnqueueYouTube(ctx, ports.ImportYouTubeRequest{
		UserID: req.UserID,
		URLs:   []string{"https://www.youtube.com/shorts/abcdefghijk", "https://www.youtube.com/watch?v=another1234"},
	})
	if err != nil || len(jobs) != 1 || jobs[0].SourceURL != "https://www.youtube.com/watch?v=another1234" {
		t.Fatalf("mixed enqueue should keep only the new URL: %+v err=%v", jobs, err)
	}
}

func (r *fakeRunner) LookPath(name string) (string, error) {
	if r.available[name] {
		return "/usr/bin/" + name, nil
	}
	return "", os.ErrNotExist
}

func (r *fakeRunner) Output(ctx context.Context, name string, args ...string) ([]byte, error) {
	return r.OutputInDir(ctx, "", name, args...)
}

func (r *fakeRunner) OutputInDir(_ context.Context, dir, name string, args ...string) ([]byte, error) {
	r.mu.Lock()
	cp := append([]string(nil), args...)
	r.outputCalls = append(r.outputCalls, recordedCall{dir: dir, name: name, args: cp})
	fn := r.outputFn
	out := r.output
	r.mu.Unlock()
	if fn != nil {
		return fn(name, cp)
	}
	return out, nil
}

func (r *fakeRunner) Stream(ctx context.Context, name string, args []string, onLine func(string)) error {
	return r.StreamInDir(ctx, "", name, args, onLine)
}

func (r *fakeRunner) StreamInDir(_ context.Context, dir, name string, args []string, onLine func(string)) error {
	r.mu.Lock()
	cp := append([]string(nil), args...)
	r.streamCalls = append(r.streamCalls, recordedCall{dir: dir, name: name, args: cp})
	lines := append([]string(nil), r.lines...)
	sErr := r.streamErr
	fn := r.streamFn
	r.mu.Unlock()
	if fn != nil {
		return fn(dir, cp, onLine)
	}
	for _, line := range lines {
		onLine(line)
	}
	return sErr
}

func fakeJPEGBytes() []byte {
	return []byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 'J', 'F', 'I', 'F', 0x00, 0x01, 0x01, 0x00, 0x00, 0x01}
}

func fakePNGBytes() []byte {
	return []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 'I', 'H', 'D', 'R'}
}

func fakeWebPBytes() []byte {
	return []byte{'R', 'I', 'F', 'F', 0x10, 0x00, 0x00, 0x00, 'W', 'E', 'B', 'P', 'V', 'P', '8', ' '}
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

func TestSanitizeSegmentPreservesUnicodeVietnamese(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"Sơn Tùng M-TP", "Sơn Tùng M-TP"},
		{"../../Chúng Ta (2024):?", "Chúng Ta (2024)"},
		{"Rock & Roll_v2.0\x00\n", "Rock & Roll_v2.0"},
		{"a/b\\c", "a b c"},
	}
	for _, tc := range cases {
		if got := sanitizeSegment(tc.in); got != tc.want {
			t.Fatalf("sanitizeSegment(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
	long := strings.Repeat("ệ", 120)
	got := sanitizeSegment(long)
	if len([]rune(got)) != 96 {
		t.Fatalf("expected 96 runes after truncation, got %d", len([]rune(got)))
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
		Organize:     true,
		Body:         strings.NewReader("FAKE-MP3"),
	})
	if err != nil {
		t.Fatalf("ImportUpload failed: %v", err)
	}
	if job.Status != ports.ImportStatusCompleted || job.Progress != 100 {
		t.Fatalf("unexpected job state: %+v", job)
	}
	if job.TargetFolder != "My Album" {
		t.Fatalf("expected relative_path folder preserved as 'My Album', got %q", job.TargetFolder)
	}
	saved := filepath.Join(dir, filepath.FromSlash(job.OutputPath))
	fi, err := os.Stat(saved)
	if err != nil {
		t.Fatalf("expected saved file at %q, err=%v", saved, err)
	}
	if runtime.GOOS != "windows" {
		if fi.Mode().Perm() != 0o644 {
			t.Fatalf("expected 0644 file perm, got %o", fi.Mode().Perm())
		}
		dfi, err := os.Stat(filepath.Dir(saved))
		if err != nil {
			t.Fatal(err)
		}
		if dfi.Mode().Perm() != 0o755 {
			t.Fatalf("expected 0755 dir perm, got %o", dfi.Mode().Perm())
		}
	}
	if strings.Contains(job.OutputPath, "..") {
		t.Fatalf("output path contains traversal: %q", job.OutputPath)
	}
}

func TestImportUploadMetadataCoverAndOrganize(t *testing.T) {
	dir := t.TempDir()
	store := newFakeImportStore()
	runner := &fakeRunner{
		available: map[string]bool{"ffmpeg": true},
		outputFn: func(name string, args []string) ([]byte, error) {
			if name == "ffmpeg" && len(args) > 0 {
				outPath := args[len(args)-1]
				if err := os.WriteFile(outPath, []byte("TAGGED-MP3"), 0o600); err != nil {
					return nil, err
				}
			}
			return nil, nil
		},
	}
	mgr := NewManager(ManagerConfig{
		Store:     store,
		ImportDir: dir,
		Runner:    runner,
	})

	job, err := mgr.ImportUpload(context.Background(), ports.ImportUploadRequest{
		UserID:           "u1",
		Filename:         "Nơi Này Có Anh.mp3",
		Title:            "Nơi Này Có Anh",
		Artist:           "Sơn Tùng M-TP",
		AlbumArtist:      "Sơn Tùng M-TP",
		Album:            "m-tp M-TP",
		Genre:            "V-Pop",
		Year:             2017,
		TrackNumber:      3,
		Organize:         true,
		Body:             strings.NewReader("RAW-MP3"),
		CoverBody:        bytes.NewReader(fakeJPEGBytes()),
		CoverContentType: "image/jpeg",
		CoverFilename:    "cover.jpg",
	})
	if err != nil {
		t.Fatalf("ImportUpload with metadata+cover failed: %v", err)
	}
	wantRel := "Sơn Tùng M-TP/m-tp M-TP/03 Nơi Này Có Anh.mp3"
	if job.OutputPath != wantRel {
		t.Fatalf("got OutputPath %q, want %q", job.OutputPath, wantRel)
	}
	if !job.HasCover || job.AlbumArtist != "Sơn Tùng M-TP" || job.Genre != "V-Pop" || job.Year != 2017 || job.TrackNumber != 3 {
		t.Fatalf("unexpected metadata on job: %+v", job)
	}
	coverPath := filepath.Join(dir, filepath.FromSlash("Sơn Tùng M-TP/m-tp M-TP/cover.jpg"))
	if _, err := os.Stat(coverPath); err != nil {
		t.Fatalf("expected cover.jpg at %q: %v", coverPath, err)
	}
	if runtime.GOOS != "windows" {
		cfi, _ := os.Stat(coverPath)
		if cfi.Mode().Perm() != 0o644 {
			t.Fatalf("expected cover.jpg perm 0644, got %o", cfi.Mode().Perm())
		}
		ffi, _ := os.Stat(filepath.Join(dir, filepath.FromSlash(wantRel)))
		if ffi.Mode().Perm() != 0o644 {
			t.Fatalf("expected audio perm 0644, got %o", ffi.Mode().Perm())
		}
	}

	runner.mu.Lock()
	calls := append([]recordedCall(nil), runner.outputCalls...)
	runner.mu.Unlock()
	if len(calls) != 1 || calls[0].name != "ffmpeg" {
		t.Fatalf("expected 1 ffmpeg call, got %+v", calls)
	}
	joined := strings.Join(calls[0].args, " ")
	for _, want := range []string{
		"-map 0:a:0",
		"-map 1:0",
		"-c:v mjpeg",
		"-disposition:v attached_pic",
		"-c:a copy",
		"-id3v2_version 3",
		"title=Nơi Này Có Anh",
		"artist=Sơn Tùng M-TP",
		"album_artist=Sơn Tùng M-TP",
		"album=m-tp M-TP",
		"genre=V-Pop",
		"date=2017",
		"track=3",
	} {
		if !strings.Contains(joined, want) {
			t.Fatalf("expected ffmpeg args to contain %q, got %q", want, joined)
		}
	}
}

func TestValidateCoverImage(t *testing.T) {
	if ext, _, err := validateCoverImage(bytes.NewReader(fakeJPEGBytes()), "image/jpeg", ports.MaxCoverUploadBytes); err != nil || ext != ".jpg" {
		t.Fatalf("jpeg validation failed: ext=%s err=%v", ext, err)
	}
	if ext, _, err := validateCoverImage(bytes.NewReader(fakePNGBytes()), "image/png", ports.MaxCoverUploadBytes); err != nil || ext != ".png" {
		t.Fatalf("png validation failed: ext=%s err=%v", ext, err)
	}
	if ext, _, err := validateCoverImage(bytes.NewReader(fakeWebPBytes()), "image/webp", ports.MaxCoverUploadBytes); err != nil || ext != ".webp" {
		t.Fatalf("webp validation failed: ext=%s err=%v", ext, err)
	}
	if _, _, err := validateCoverImage(strings.NewReader("<svg></svg>"), "image/svg+xml", ports.MaxCoverUploadBytes); err == nil {
		t.Fatal("expected SVG rejection")
	}
	if _, _, err := validateCoverImage(strings.NewReader("not-an-image"), "image/jpeg", ports.MaxCoverUploadBytes); err == nil {
		t.Fatal("expected spoofed JPEG magic-byte rejection")
	}
	big := make([]byte, ports.MaxCoverUploadBytes+10)
	copy(big, fakeJPEGBytes())
	if _, _, err := validateCoverImage(bytes.NewReader(big), "image/jpeg", ports.MaxCoverUploadBytes); err == nil {
		t.Fatal("expected oversize cover rejection")
	}
}

func TestPlaylistFolderDoesNotCreateAnAlbum(t *testing.T) {
	dir := t.TempDir()
	runner := &fakeRunner{
		available: map[string]bool{"yt-dlp": true},
		outputFn: func(_ string, _ []string) ([]byte, error) {
			return []byte(`{"title":"Saved links","entries":[{"id":"vid1","channel":"Artist A"},{"id":"vid2","channel":"Artist B"}]}`), nil
		},
	}
	mgr := NewManager(ManagerConfig{Store: newFakeImportStore(), MusicRootDir: dir, ImportDir: dir, Runner: runner})
	jobs, _, err := mgr.EnqueueYouTube(t.Context(), ports.ImportYouTubeRequest{
		UserID: "u1", URLs: []string{"https://www.youtube.com/playlist?list=PLtest"}, Folder: "Saved links",
	})
	if err != nil || len(jobs) != 2 {
		t.Fatalf("queue playlist: %v, %v", jobs, err)
	}
	for _, job := range jobs {
		if job.Album != "" || job.AlbumArtist != "" || job.TargetFolder != "Saved links" {
			t.Fatalf("folder imports preserve the destination without creating album tags: %+v", job)
		}
	}
	if jobs[0].Artist != "Artist A" || jobs[1].Artist != "Artist B" {
		t.Fatalf("each track must retain its own artist, got %q and %q", jobs[0].Artist, jobs[1].Artist)
	}
}
func TestEnqueueYouTubeExpandsPlaylistAndProcessesQueue(t *testing.T) {
	dir := t.TempDir()
	store := newFakeImportStore()
	runner := &fakeRunner{
		available: map[string]bool{"yt-dlp": true, "ffmpeg": true, "node": true},
		outputFn: func(name string, args []string) ([]byte, error) {
			if name == "yt-dlp" {
				return []byte(`{"title":"Demo Mix","entries":[{"id":"vid1","title":"Track A","uploader":"Artist A"},{"id":"vid2","title":"Track B","uploader":"Artist B"}]}`), nil
			}
			if name == "ffmpeg" && slices.Contains(args, "-frames:v") {
				outPath := args[len(args)-1]
				return nil, os.WriteFile(outPath, fakeJPEGBytes(), 0o600)
			}
			return nil, nil
		},
		streamFn: func(dir string, args []string, onLine func(string)) error {
			name := "Track A [vid1].mp3"
			if strings.HasSuffix(args[len(args)-1], "vid2") {
				name = "Track B [vid2].mp3"
			}
			file := filepath.Join(dir, name)
			if err := os.WriteFile(file, []byte("MP3 fixture"), 0o600); err != nil {
				return err
			}
			onLine("[download] 42.5% of 3.0MiB")
			onLine("[ExtractAudio] Destination: " + file)
			onLine(file)
			return nil
		},
	}
	audioDir := filepath.Join(dir, "Various Artists", "Demo Mix")

	mgr := NewManager(ManagerConfig{
		Store:     store,
		ImportDir: dir,
		Runner:    runner,
	})

	jobs, expanded, err := mgr.EnqueueYouTube(context.Background(), ports.ImportYouTubeRequest{
		UserID: "u1",
		URLs:   []string{"https://www.youtube.com/playlist?list=PL999"},
		Album:  "Demo Mix",
	})
	if err != nil {
		t.Fatalf("EnqueueYouTube: %v", err)
	}
	if expanded != 2 || len(jobs) != 2 {
		t.Fatalf("expected 2 expanded jobs, got expanded=%d len=%d", expanded, len(jobs))
	}
	if jobs[0].TargetFolder != "Various Artists/Demo Mix" || jobs[1].TargetFolder != "Various Artists/Demo Mix" {
		t.Fatalf("expected unified playlist TargetFolder Various Artists/Demo Mix, got %q and %q", jobs[0].TargetFolder, jobs[1].TargetFolder)
	}
	if jobs[0].Album != "Demo Mix" || jobs[1].Album != "Demo Mix" || jobs[0].AlbumArtist != "Various Artists" || jobs[1].AlbumArtist != "Various Artists" {
		t.Fatalf("expected unified Album/AlbumArtist across playlist, got %+v and %+v", jobs[0], jobs[1])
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

			runner.mu.Lock()
			sc := append([]recordedCall(nil), runner.streamCalls...)
			runner.mu.Unlock()
			if len(sc) < 1 {
				t.Fatal("expected yt-dlp stream calls")
			}
			args := sc[0].args
			joined := strings.Join(args, " ")
			for _, want := range []string{
				"--no-cache-dir",
				"--js-runtimes node",
				"--convert-thumbnails jpg",
				"--embed-thumbnail",
				"--embed-metadata",
				"-P home:",
				"mypop-stage-",
				"-P temp:",
				"--postprocessor-args ExtractAudio+ffmpeg_o:-id3v2_version 3",
				"--postprocessor-args Metadata+ffmpeg_o:-id3v2_version 3",
				"--no-quiet",
				"--print after_move:filepath",
				"-o %(title).100s [%(id)s].%(ext)s",
			} {
				if !strings.Contains(joined, want) {
					t.Fatalf("expected yt-dlp args to contain %q, got %q", want, joined)
				}
			}
			if strings.Contains(joined, "ffmpeg:-id3v2_version 3") {
				t.Fatalf("did not expect unscoped ffmpeg:-id3v2_version 3 in %q", joined)
			}
			if slices.Contains(args, "--restrict-filenames") {
				t.Fatalf("did not expect --restrict-filenames in yt-dlp args: %q", joined)
			}
			if sc[0].dir == "" {
				t.Fatal("expected non-empty cmd.Dir passed to runner")
			}
			if _, err := os.Stat(filepath.Join(audioDir, "cover.jpg")); err != nil {
				t.Fatalf("expected extracted cover.jpg in %q: %v", audioDir, err)
			}
			// Verify extractEmbeddedCover uses JPEG transcode (#3).
			runner.mu.Lock()
			oc := append([]recordedCall(nil), runner.outputCalls...)
			runner.mu.Unlock()
			foundExtract := false
			for _, c := range oc {
				if c.name == "ffmpeg" && slices.Contains(c.args, "-frames:v") && slices.Contains(c.args, "mjpeg") {
					foundExtract = true
					break
				}
			}
			if !foundExtract {
				t.Fatalf("expected extractEmbeddedCover ffmpeg call with -frames:v 1 -c:v mjpeg, got %+v", oc)
			}
			return
		}
		time.Sleep(25 * time.Millisecond)
	}
	cancel()
	wg.Wait()
	t.Fatal("timed out waiting for fake yt-dlp queue jobs to complete")
}

func TestProbeYouTubeParsesSingleAndPlaylist(t *testing.T) {
	runner := &fakeRunner{
		available: map[string]bool{"yt-dlp": true, "node": true},
		output: []byte(`{
			"title": "Bài Hát Hay",
			"artist": "Ca Sĩ",
			"album": "Album 1",
			"genre": "Pop",
			"release_year": 2024,
			"duration": 215.6,
			"thumbnail": "https://i.ytimg.com/vi/abc/hqdefault.jpg"
		}`),
	}
	mgr := NewManager(ManagerConfig{
		Store:     newFakeImportStore(),
		ImportDir: t.TempDir(),
		Runner:    runner,
	})
	res, err := mgr.ProbeYouTube(context.Background(), "https://www.youtube.com/watch?v=abc123")
	if err != nil {
		t.Fatalf("ProbeYouTube failed: %v", err)
	}
	if res.Title != "Bài Hát Hay" || res.Artist != "Ca Sĩ" || res.Album != "Album 1" ||
		res.AlbumArtist != "Ca Sĩ" || res.Genre != "Pop" || res.Year != 2024 ||
		res.DurationSec != 216 || res.IsPlaylist || res.EntryCount != 1 {
		t.Fatalf("unexpected probe result: %+v", res)
	}

	// Reject javascript:/file: thumbnail URLs
	badThumb, err := parseProbeJSON([]byte(`{"title":"X","thumbnail":"file:///etc/passwd"}`), false)
	if err != nil || badThumb.ThumbnailURL != "" {
		t.Fatalf("expected unsafe thumbnail URL scrubbed, got %q err=%v", badThumb.ThumbnailURL, err)
	}

	// Playlist URL passes --flat-playlist
	runner.output = []byte(`{"_type":"playlist","title":"Mix","entries":[{"title":"One","uploader":"A"},{"title":"Two","uploader":"B"}]}`)
	plRes, err := mgr.ProbeYouTube(context.Background(), "https://www.youtube.com/playlist?list=PL123")
	if err != nil {
		t.Fatalf("playlist ProbeYouTube failed: %v", err)
	}
	if !plRes.IsPlaylist || plRes.EntryCount != 2 || plRes.Album != "Mix" {
		t.Fatalf("unexpected playlist probe result: %+v", plRes)
	}
	runner.mu.Lock()
	lastCall := runner.outputCalls[len(runner.outputCalls)-1]
	runner.mu.Unlock()
	if !slices.Contains(lastCall.args, "--flat-playlist") || !slices.Contains(lastCall.args, "--js-runtimes") {
		t.Fatalf("expected --flat-playlist and --js-runtimes, got %v", lastCall.args)
	}
}

func TestLineRingBufferCapturesLastLines(t *testing.T) {
	buf := newLineRingBuffer(10, 1024)
	for i := 1; i <= 15; i++ {
		buf.Add("line\x00 " + string(rune('A'+i-1)))
	}
	got := buf.String()
	if strings.Contains(got, "\x00") {
		t.Fatalf("control char leaked: %q", got)
	}
	if strings.Contains(got, "line A") || !strings.Contains(got, "line O") || !strings.Contains(got, "line F") {
		t.Fatalf("expected last 10 lines F..O, got %q", got)
	}
}

func TestImportUploadFlacConvertPreservesEmbeddedCoverAndUpdatesTargetFolder(t *testing.T) {
	dir := t.TempDir()
	store := newFakeImportStore()
	runner := &fakeRunner{
		available: map[string]bool{"ffmpeg": true, "ffprobe": true},
		outputFn: func(name string, args []string) ([]byte, error) {
			if name == "ffprobe" {
				return []byte(`{"format":{"tags":{"title":"Probed Song","artist":"Probed Artist","album":"Probed Album","date":"2023","track":"2/10"}}}`), nil
			}
			if name == "ffmpeg" {
				outPath := args[len(args)-1]
				if slices.Contains(args, "-frames:v") {
					return nil, os.WriteFile(outPath, fakeJPEGBytes(), 0o600)
				}
				return nil, os.WriteFile(outPath, []byte("CONVERTED-MP3"), 0o600)
			}
			return nil, nil
		},
	}
	mgr := NewManager(ManagerConfig{
		Store:     store,
		ImportDir: dir,
		Runner:    runner,
	})
	job, err := mgr.ImportUpload(context.Background(), ports.ImportUploadRequest{
		UserID:     "u1",
		Filename:   "track.flac",
		ConvertMP3: true,
		Organize:   true,
		Body:       strings.NewReader("FAKE-FLAC"),
	})
	if err != nil {
		t.Fatalf("ImportUpload flac failed: %v", err)
	}
	if job.TargetFolder != "Probed Artist/Probed Album" {
		t.Fatalf("expected TargetFolder updated from ffprobe to 'Probed Artist/Probed Album', got %q", job.TargetFolder)
	}
	if !job.HasCover {
		t.Fatalf("expected HasCover=true after embedded cover extraction from FLAC")
	}
	coverPath := filepath.Join(dir, filepath.FromSlash("Probed Artist/Probed Album/cover.jpg"))
	if _, err := os.Stat(coverPath); err != nil {
		t.Fatalf("expected cover.jpg at %q: %v", coverPath, err)
	}
	runner.mu.Lock()
	calls := append([]recordedCall(nil), runner.outputCalls...)
	runner.mu.Unlock()
	extractIdx, convertIdx := -1, -1
	for i, c := range calls {
		if c.name == "ffmpeg" && slices.Contains(c.args, "-frames:v") && slices.Contains(c.args, "mjpeg") {
			extractIdx = i
		}
		if c.name == "ffmpeg" && slices.Contains(c.args, "libmp3lame") {
			convertIdx = i
			joined := strings.Join(c.args, " ")
			if !strings.Contains(joined, "-map 1:0") || !strings.Contains(joined, "attached_pic") {
				t.Fatalf("expected extracted cover re-embedded during FLAC->MP3 conversion, got %q", joined)
			}
		}
	}
	if extractIdx < 0 || convertIdx < 0 || extractIdx > convertIdx {
		t.Fatalf("expected cover extract before FLAC->MP3 convert (extract=%d convert=%d)", extractIdx, convertIdx)
	}
}

func TestYouTubeFetchMetadataFalseAndCancelCleansJobOpts(t *testing.T) {
	dir := t.TempDir()
	store := newFakeImportStore()
	runner := &fakeRunner{
		available: map[string]bool{"yt-dlp": true, "node": true},
		lines:     []string{filepath.Join(dir, "Song [abc].mp3")},
	}
	mgr := NewManager(ManagerConfig{
		Store:     store,
		ImportDir: dir,
		Runner:    runner,
	})
	fetchFalse := false
	jobs, _, err := mgr.EnqueueYouTube(context.Background(), ports.ImportYouTubeRequest{
		UserID:        "u1",
		URLs:          []string{"https://youtu.be/abc", "https://youtu.be/def"},
		FetchMetadata: &fetchFalse,
	})
	if err != nil || len(jobs) != 2 {
		t.Fatalf("EnqueueYouTube failed: %v len=%d", err, len(jobs))
	}
	// Cancel second job before worker picks it up and verify m.jobOpts cleaned (#10).
	if err := mgr.CancelJob(context.Background(), "u1", jobs[1].ID); err != nil {
		t.Fatalf("CancelJob failed: %v", err)
	}
	mgr.mu.Lock()
	_, stillPresent := mgr.jobOpts[jobs[1].ID]
	mgr.mu.Unlock()
	if stillPresent {
		t.Fatalf("expected CancelJob to delete m.jobOpts[%q]", jobs[1].ID)
	}
	// Process first job and verify --embed-metadata is omitted (#6).
	if !mgr.processOne(context.Background()) {
		t.Fatal("expected processOne to process queued job")
	}
	runner.mu.Lock()
	args := runner.streamCalls[0].args
	runner.mu.Unlock()
	joined := strings.Join(args, " ")
	if slices.Contains(args, "--embed-metadata") {
		t.Fatalf("did not expect --embed-metadata when fetch_metadata=false: %q", joined)
	}
	if strings.Contains(joined, "Metadata+ffmpeg_o") {
		t.Fatalf("did not expect Metadata+ffmpeg_o postprocessor args when fetch_metadata=false: %q", joined)
	}
}

func TestBuildFFmpegMetadataArgsPreservesCoverOnRetag(t *testing.T) {
	args := buildFFmpegMetadataArgs("in.mp3", "", "out.mp3", false, audioMeta{Title: "New Title"})
	joined := strings.Join(args, " ")
	for _, want := range []string{"-map 0:a:0", "-map 0:v?", "-c:v copy", "-map_metadata 0", "-c:a copy", "-id3v2_version 3", "title=New Title"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("expected %q in %q", want, joined)
		}
	}
	if strings.Contains(joined, "artist=") {
		t.Fatalf("did not expect blank artist tag in %q", joined)
	}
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
func (f *fakeQuotaStorage) ListFiles(_ context.Context) (*ports.StorageFileList, error) {
	return &ports.StorageFileList{Files: []ports.StorageFileEntry{}}, nil
}
func (f *fakeQuotaStorage) DeleteFiles(_ context.Context, _ []string) (*ports.StorageDeleteResult, error) {
	return &ports.StorageDeleteResult{}, nil
}
func (f *fakeQuotaStorage) PurgeMusicStorage(_ context.Context) (*ports.StoragePurgeResult, error) {
	return &ports.StoragePurgeResult{}, nil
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

func TestYouTubeSinglesStaySeparateForTheSameArtist(t *testing.T) {
	dir := t.TempDir()
	store := newFakeImportStore()
	currentProbe := []byte(`{"format":{"tags":{"title":"Memories","artist":"Maroon 5","date":"2019","genre":"Pop"}}}`)
	stageSource := filepath.Join(t.TempDir(), "Memories [yt1].mp3")
	if err := os.WriteFile(stageSource, []byte("MP3-1"), 0o600); err != nil {
		t.Fatal(err)
	}

	var mu sync.Mutex
	var watchedDirTempFiles []string
	runner := &fakeRunner{
		available: map[string]bool{"yt-dlp": true, "ffmpeg": true, "ffprobe": true, "node": true},
		lines:     []string{stageSource},
		outputFn: func(name string, args []string) ([]byte, error) {
			mu.Lock()
			probe := currentProbe
			mu.Unlock()
			if name == "ffprobe" {
				return probe, nil
			}
			if name == "ffmpeg" && len(args) > 0 {
				outPath := args[len(args)-1]
				if strings.HasPrefix(outPath, dir) && strings.HasSuffix(strings.ToLower(outPath), ".mp3") {
					mu.Lock()
					watchedDirTempFiles = append(watchedDirTempFiles, outPath)
					mu.Unlock()
				}
				return nil, os.WriteFile(outPath, []byte("RETAGGED"), 0o600)
			}
			return nil, nil
		},
	}

	mgr := NewManager(ManagerConfig{
		Store:        store,
		MusicRootDir: dir,
		ImportDir:    dir,
		Runner:       runner,
	})

	// 1) First single by Maroon 5: NO other track by Maroon 5 exists -> NO album, lives in Singles/
	jobs1, _, err := mgr.EnqueueYouTube(context.Background(), ports.ImportYouTubeRequest{
		UserID: "u1",
		URLs:   []string{"https://www.youtube.com/watch?v=yt1"},
	})
	if err != nil || len(jobs1) != 1 {
		t.Fatalf("EnqueueYouTube #1 failed: %v", err)
	}
	if !mgr.processOne(context.Background()) {
		t.Fatal("expected processOne to handle first single")
	}
	got1, err := store.GetJob(context.Background(), "u1", jobs1[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if got1.Album != "" || got1.AlbumArtist != "" {
		t.Fatalf("expected standalone single #1 to have NO album, got album=%q album_artist=%q", got1.Album, got1.AlbumArtist)
	}
	if got1.TargetFolder != "Singles" {
		t.Fatalf("expected standalone single #1 in Singles, got %q", got1.TargetFolder)
	}

	// Ensure NO ffmpeg temp .mp3 was ever written inside Gonic-watched dir!
	mu.Lock()
	leaked := append([]string(nil), watchedDirTempFiles...)
	mu.Unlock()
	if len(leaked) > 0 {
		t.Fatalf("temp .mp3 files MUST NOT be written inside watched importDir, got: %v", leaked)
	}

	// A second song by the same artist must leave both singles in place.
	secondStage := filepath.Join(t.TempDir(), "Sugar [yt2].mp3")
	if err := os.WriteFile(secondStage, []byte("MP3-2"), 0o600); err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	currentProbe = []byte(`{"format":{"tags":{"title":"Sugar","artist":"Maroon 5","date":"2015"}}}`)
	runner.lines = []string{secondStage}
	mu.Unlock()

	jobs2, _, err := mgr.EnqueueYouTube(context.Background(), ports.ImportYouTubeRequest{
		UserID: "u1",
		URLs:   []string{"https://www.youtube.com/watch?v=yt2"},
	})
	if err != nil || len(jobs2) != 1 {
		t.Fatalf("EnqueueYouTube #2 failed: %v", err)
	}
	if !mgr.processOne(context.Background()) {
		t.Fatal("expected processOne to handle second single")
	}
	got2, err := store.GetJob(context.Background(), "u1", jobs2[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if got2.Album != "" || got2.AlbumArtist != "" || got2.TargetFolder != "Singles" {
		t.Fatalf("expected single #2 without an album in Singles, got album=%q artist=%q folder=%q", got2.Album, got2.AlbumArtist, got2.TargetFolder)
	}
	// Verify the first song kept its metadata and file path.
	got1After, err := store.GetJob(context.Background(), "u1", jobs1[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if got1After.Album != "" || got1After.TargetFolder != "Singles" || got1After.OutputPath != got1.OutputPath {
		t.Fatalf("expected single #1 to remain in Singles, got album=%q folder=%q", got1After.Album, got1After.TargetFolder)
	}
	if _, statErr := os.Stat(filepath.Join(dir, filepath.FromSlash(got1After.OutputPath))); statErr != nil {
		t.Fatalf("expected unchanged single #1 file to exist at %q: %v", got1After.OutputPath, statErr)
	}
	// Verify yt-dlp downloaded outside watched dir!
	runner.mu.Lock()
	sc := append([]recordedCall(nil), runner.streamCalls...)
	oc := append([]recordedCall(nil), runner.outputCalls...)
	runner.mu.Unlock()
	if len(sc) > 0 && strings.Contains(strings.Join(sc[0].args, " "), "home:"+dir) {
		t.Fatalf("expected yt-dlp -P home outside watched importDir %q, got args: %v", dir, sc[0].args)
	}
	// The importer retains the performer but clears album tags on both singles.
	retagged := 0
	for _, c := range oc {
		if c.name == "ffmpeg" && slices.Contains(c.args, "copy") &&
			slices.Contains(c.args, "artist=Maroon 5") && slices.Contains(c.args, "album=") &&
			slices.Contains(c.args, "album_artist=") {
			retagged++
		}
	}
	if retagged != 2 {
		t.Fatalf("expected two standalone tracks with the original artist, got %d matching retags", retagged)
	}
}
func TestIsMixPlaylistURLAndDedupeAndSharedAlbum(t *testing.T) {
	if !isMixPlaylistURL("https://www.youtube.com/watch?v=abc&list=RDabc&start_radio=1") {
		t.Fatal("expected RD start_radio link to be detected as mix")
	}
	if !isMixPlaylistURL("https://www.youtube.com/watch?v=abc&list=RDMM") {
		t.Fatal("expected RDMM link to be detected as mix")
	}
	if isMixPlaylistURL("https://www.youtube.com/playlist?list=PL1234567890") {
		t.Fatal("expected saved PL playlist NOT to be detected as mix")
	}

	deduped := dedupeYouTubeURLs([]string{
		"# comment",
		"",
		"https://www.youtube.com/watch?v=abc123&t=12s",
		"https://youtu.be/abc123",
		"https://www.youtube.com/watch?v=xyz789",
	})
	if len(deduped) != 2 {
		t.Fatalf("expected 2 unique URLs, got %d: %v", len(deduped), deduped)
	}

	album, albumArtist := resolvePlaylistAlbumMeta("Chill Night", "", "", audioMeta{Artist: "Wrong First Uploader"})
	if album != "Chill Night" || albumArtist != "Various Artists" {
		t.Fatalf("unexpected shared playlist album meta: album=%q albumArtist=%q", album, albumArtist)
	}
	album2, albumArtist2 := resolvePlaylistAlbumMeta("Chill Night", "Artist A", "", audioMeta{Album: "My Mix Tape"})
	if album2 != "My Mix Tape" || albumArtist2 != "Artist A" {
		t.Fatalf("unexpected overridden playlist album meta: album=%q albumArtist=%q", album2, albumArtist2)
	}
	album3, albumArtist3 := resolvePlaylistAlbumMeta("", "", "Other music", audioMeta{})
	if album3 != "Other music" || albumArtist3 != "Various Artists" {
		t.Fatalf("expected folder fallback for playlist album meta, got album=%q albumArtist=%q", album3, albumArtist3)
	}
}

func TestProbeYouTubeCapsMixAt20AndExtractsSavedPlaylistEntries(t *testing.T) {
	var seenArgs []string
	var rawMixEntries strings.Builder
	rawMixEntries.WriteString(`{"_type":"playlist","title":"Mix - Test","entries":[`)
	for i := 0; i < 25; i++ {
		if i > 0 {
			rawMixEntries.WriteString(",")
		}
		rawMixEntries.WriteString(`{"id":"vid`)
		rawMixEntries.WriteString(string(rune('a' + (i % 26))))
		rawMixEntries.WriteString(string(rune('0' + (i / 10))))
		rawMixEntries.WriteString(`","title":"Song `)
		rawMixEntries.WriteString(string(rune('A' + (i % 26))))
		rawMixEntries.WriteString(`","uploader":"Uploader `)
		rawMixEntries.WriteString(string(rune('A' + (i % 3))))
		rawMixEntries.WriteString(`"}`)
	}
	rawMixEntries.WriteString(`]}`)

	runner := &fakeRunner{
		available: map[string]bool{"yt-dlp": true},
		outputFn: func(name string, args []string) ([]byte, error) {
			if name == "yt-dlp" {
				seenArgs = append([]string(nil), args...)
				return []byte(rawMixEntries.String()), nil
			}
			return nil, nil
		},
	}
	mgr := NewManager(ManagerConfig{Store: newFakeImportStore(), ImportDir: t.TempDir(), Runner: runner})
	res, err := mgr.ProbeYouTube(context.Background(), "https://www.youtube.com/watch?v=v1&list=RDv1&start_radio=1")
	if err != nil {
		t.Fatalf("ProbeYouTube mix failed: %v", err)
	}
	joinedArgs := strings.Join(seenArgs, " ")
	if !strings.Contains(joinedArgs, "--playlist-end 20") {
		t.Fatalf("expected mix probe to pass --playlist-end 20, got: %s", joinedArgs)
	}
	if !res.IsMix || !res.Truncated || res.MaxApplied != 20 {
		t.Fatalf("unexpected mix flags: %+v", res)
	}
	if len(res.Entries) != 20 {
		t.Fatalf("expected 20 mix entries, got %d", len(res.Entries))
	}
	if res.Album != "Mix - Test" || res.AlbumArtist != "Various Artists" {
		t.Fatalf("expected unified playlist album/artist, got album=%q albumArtist=%q", res.Album, res.AlbumArtist)
	}

	// Saved playlist should NOT cap at 20 or 50 during probe.
	resSaved, err := mgr.ProbeYouTube(context.Background(), "https://www.youtube.com/playlist?list=PLsaved123")
	if err != nil {
		t.Fatalf("ProbeYouTube saved playlist failed: %v", err)
	}
	joinedSaved := strings.Join(seenArgs, " ")
	if !strings.Contains(joinedSaved, "--playlist-end 2000") {
		t.Fatalf("expected saved playlist probe to pass --playlist-end 2000, got: %s", joinedSaved)
	}
	if resSaved.IsMix || len(resSaved.Entries) != 25 {
		t.Fatalf("expected 25 saved playlist entries (is_mix=false), got is_mix=%v count=%d", resSaved.IsMix, len(resSaved.Entries))
	}
}

func TestPlaylistTracksKeepPerTrackChannelArtistAndSingleAlbum(t *testing.T) {
	dir := t.TempDir()
	stageBase := t.TempDir()
	store := newFakeImportStore()

	// Create fake downloaded audio + companion yt-dlp .info.json proving channel takes precedence.
	songPath := filepath.Join(stageBase, "Fly Away [cMg8KaMdDYo].mp3")
	if err := os.WriteFile(songPath, []byte("MP3-DATA"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(
		filepath.Join(stageBase, "Fly Away [cMg8KaMdDYo].info.json"),
		[]byte(`{"title":"TheFatRat - Fly Away feat. Anjulie","channel":"TheFatRat","uploader":"TheFatRat","artist":"Credited Performer"}`),
		0o600,
	); err != nil {
		t.Fatal(err)
	}

	var mu sync.Mutex
	var ffmpegCalls [][]string
	runner := &fakeRunner{
		available: map[string]bool{"yt-dlp": true, "ffmpeg": true, "ffprobe": true, "node": true},
		lines:     []string{songPath},
		outputFn: func(name string, args []string) ([]byte, error) {
			if name == "yt-dlp" {
				return []byte(`{"title":"Other music","entries":[
					{"id":"cMg8KaMdDYo","title":"Fly Away","channel":"TheFatRat"},
					{"id":"K_7To_y9IAM","title":"","channel":""},
					{"id":"vu001","title":"Lạ Lùng","uploader":"Vũ Official"}
				]}`), nil
			}
			if name == "ffprobe" {
				return []byte(`{"format":{"tags":{"title":"Fly Away","artist":"Nightcore Venyx","album":"Mix Wrong"}}}`), nil
			}
			if name == "ffmpeg" {
				mu.Lock()
				ffmpegCalls = append(ffmpegCalls, append([]string(nil), args...))
				mu.Unlock()
				outPath := args[len(args)-1]
				return nil, os.WriteFile(outPath, []byte("RETAGGED"), 0o600)
			}
			return nil, nil
		},
	}

	mgr := NewManager(ManagerConfig{Store: store, MusicRootDir: dir, ImportDir: dir, Runner: runner})
	// Even if a caller passes a leaked playlist-level Artist ("Nightcore Venyx"),
	// every track MUST keep its own channel artist and land in ONE folder: Various Artists/Other music.
	jobs, expanded, err := mgr.EnqueueYouTube(context.Background(), ports.ImportYouTubeRequest{
		UserID: "u1",
		URLs:   []string{"https://www.youtube.com/playlist?list=PLother"},
		Album:  "Other music",
		Artist: "Nightcore Venyx",
	})
	if err != nil || expanded != 3 || len(jobs) != 3 {
		t.Fatalf("EnqueueYouTube playlist failed: err=%v expanded=%d len=%d", err, expanded, len(jobs))
	}
	for i, j := range jobs {
		if j.TargetFolder != "Various Artists/Other music" {
			t.Fatalf("job[%d] expected unified folder Various Artists/Other music, got %q", i, j.TargetFolder)
		}
		if j.Album != "Other music" || j.AlbumArtist != "Various Artists" {
			t.Fatalf("job[%d] expected album=Other music album_artist=Various Artists, got %+v", i, j)
		}
	}
	if jobs[0].Artist != "TheFatRat" || jobs[1].Artist != "" || jobs[2].Artist != "Vũ Official" {
		t.Fatalf("expected per-track channel artists (TheFatRat, '', Vũ Official), got %q, %q, %q", jobs[0].Artist, jobs[1].Artist, jobs[2].Artist)
	}

	// The video artist credit takes precedence over channel and shared album metadata.
	// alongside album=Other music and album_artist=Various Artists.
	if !mgr.processOne(context.Background()) {
		t.Fatal("expected processOne to complete job 0")
	}
	got0, _ := store.GetJob(context.Background(), "u1", jobs[0].ID)
	if got0.Artist != "Credited Performer" || got0.Album != "Other music" || got0.AlbumArtist != "Various Artists" {
		t.Fatalf("processed job 0 metadata mismatch: %+v", got0)
	}
	if !strings.HasPrefix(got0.OutputPath, "Various Artists/Other music/") {
		t.Fatalf("expected output inside Various Artists/Other music/, got %q", got0.OutputPath)
	}

	mu.Lock()
	calls := append([][]string(nil), ffmpegCalls...)
	mu.Unlock()
	found := false
	for _, args := range calls {
		joined := strings.Join(args, " ")
		if strings.Contains(joined, "artist=Credited Performer") &&
			strings.Contains(joined, "album=Other music") &&
			strings.Contains(joined, "album_artist=Various Artists") {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("expected ffmpeg retag with artist=TheFatRat, album=Other music, album_artist=Various Artists; got %v", calls)
	}
}

func TestQueuePauseAndBulkOperationsRespectOwnership(t *testing.T) {
	dir := t.TempDir()
	store := newFakeImportStore()
	runner := &fakeRunner{available: map[string]bool{"yt-dlp": true}}
	mgr := NewManager(ManagerConfig{Store: store, ImportDir: dir, Runner: runner})

	_ = store.CreateJobs(context.Background(), []*ports.ImportJob{
		{ID: "j1", UserID: "u1", SourceType: ports.ImportSourceYouTube, Status: ports.ImportStatusQueued},
		{ID: "j2", UserID: "u1", SourceType: ports.ImportSourceYouTube, Status: ports.ImportStatusFailed},
		{ID: "j3", UserID: "u2", SourceType: ports.ImportSourceYouTube, Status: ports.ImportStatusQueued},
	})

	if err := mgr.SetQueuePaused(context.Background(), true); err != nil {
		t.Fatalf("SetQueuePaused(true): %v", err)
	}
	_, sum, _ := mgr.ListJobs(context.Background(), "u1", 10)
	if !sum.Paused {
		t.Fatal("expected summary.Paused=true")
	}
	if mgr.processOne(context.Background()) {
		t.Fatal("expected processOne to return false while queue is paused")
	}

	if cancelled, err := mgr.CancelJobs(context.Background(), "u1", nil, true); err != nil || cancelled != 1 {
		t.Fatalf("expected 1 cancelled job for u1, got %d err=%v", cancelled, err)
	}
	if retried, err := mgr.RetryJobs(context.Background(), "u1", []string{"j1", "j2"}, false); err != nil || retried != 2 {
		t.Fatalf("expected 2 retried jobs for u1, got %d err=%v", retried, err)
	}
	if deleted, err := mgr.DeleteJobs(context.Background(), "u1", nil, true); err != nil || deleted != 2 {
		t.Fatalf("expected 2 deleted jobs for u1, got %d err=%v", deleted, err)
	}
	// u2's job MUST remain untouched.
	if _, err := store.GetJob(context.Background(), "u2", "j3"); err != nil {
		t.Fatalf("expected u2's job untouched, got %v", err)
	}
}
func TestProcessOneFailsIfDownloaderProducesNoFile(t *testing.T) {
	store := newFakeImportStore()
	runner := &fakeRunner{available: map[string]bool{"yt-dlp": true}}
	mgr := NewManager(ManagerConfig{Store: store, ImportDir: t.TempDir(), Runner: runner})
	jobs, _, err := mgr.EnqueueYouTube(t.Context(), ports.ImportYouTubeRequest{
		UserID: "u1",
		URLs:   []string{"https://youtu.be/abcdefghijk"},
	})
	if err != nil || len(jobs) != 1 {
		t.Fatalf("enqueue: jobs=%d err=%v", len(jobs), err)
	}
	if !mgr.processOne(t.Context()) {
		t.Fatal("worker did not process the job")
	}
	failed, err := store.GetJob(t.Context(), "u1", jobs[0].ID)
	if err != nil || failed.Status != ports.ImportStatusFailed || failed.OutputPath != "" || failed.ErrorMessage == "" {
		t.Fatalf("expected a recoverable failure, got %+v err=%v", failed, err)
	}
	retried, err := mgr.RetryJob(t.Context(), "u1", jobs[0].ID)
	if err != nil || retried.Status != ports.ImportStatusQueued || retried.SourceURL != jobs[0].SourceURL {
		t.Fatalf("retry: %+v err=%v", retried, err)
	}
}
