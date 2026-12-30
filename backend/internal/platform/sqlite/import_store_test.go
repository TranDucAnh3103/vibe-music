package sqlite

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"testing"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/platform/migrations"
	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

func TestImportArchiveSurvivesClearingQueue(t *testing.T) {
	ctx := context.Background()
	db, err := Open(ctx, filepath.Join(t.TempDir(), "import.db"), 2)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close(ctx, nil) }()
	if err := migrations.Up(ctx, db.Writer); err != nil {
		t.Fatal(err)
	}
	now := formatTS(time.Now().UTC())
	if _, err := db.Writer.ExecContext(ctx, "INSERT INTO users (id, username, password_hash, role, created_at, updated_at) VALUES ('u1', 'alice', 'h1', 'member', ?, ?)", now, now); err != nil {
		t.Fatal(err)
	}
	store := NewImportStore(db)
	job := &ports.ImportJob{
		ID: "job-1", UserID: "u1", SourceType: ports.ImportSourceYouTube, Status: ports.ImportStatusCompleted,
		SourceURL: "https://youtu.be/abcdefghijk", Title: "Title", Artist: "Artist", OutputPath: "Singles/song.mp3",
	}
	if err := store.CreateJob(ctx, job); err != nil {
		t.Fatal(err)
	}
	if _, err := store.DeleteCompletedJobs(ctx, "u1"); err != nil {
		t.Fatal(err)
	}
	if jobs, err := store.ListJobs(ctx, "u1", 20); err != nil || len(jobs) != 0 {
		t.Fatalf("visible queue: %+v err=%v", jobs, err)
	}
	if candidates, err := store.ListImportIdentities(ctx); err != nil || len(candidates) != 1 || candidates[0].SourceURL != job.SourceURL {
		t.Fatalf("archive: %+v err=%v", candidates, err)
	}
	if _, err := store.DeleteJobsByPaths(ctx, []string{job.OutputPath}); err != nil {
		t.Fatal(err)
	}
	if candidates, err := store.ListImportIdentities(ctx); err != nil || len(candidates) != 0 {
		t.Fatalf("deleted media still indexed as import: %+v err=%v", candidates, err)
	}
}

func TestImportStoreLifecycleAndIDOR(t *testing.T) {
	ctx := context.Background()
	db, err := Open(ctx, filepath.Join(t.TempDir(), "import.db"), 2)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer func() { _ = db.Close(ctx, nil) }()

	if err := migrations.Up(ctx, db.Writer); err != nil {
		t.Fatalf("migrations.Up: %v", err)
	}

	now := formatTS(time.Now().UTC())
	if _, err := db.Writer.ExecContext(ctx, `INSERT INTO users (id, username, password_hash, role, created_at, updated_at) VALUES ('u1', 'alice', 'h1', 'member', ?, ?)`, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Writer.ExecContext(ctx, `INSERT INTO users (id, username, password_hash, role, created_at, updated_at) VALUES ('u2', 'bob', 'h2', 'member', ?, ?)`, now, now); err != nil {
		t.Fatal(err)
	}

	store := NewImportStore(db)
	j1 := &ports.ImportJob{
		ID:          "job-1",
		UserID:      "u1",
		SourceType:  ports.ImportSourceYouTube,
		SourceURL:   "https://www.youtube.com/watch?v=abc123",
		Title:       "Song 1",
		Artist:      "Artist 1",
		AlbumArtist: "Album Artist 1",
		Album:       "Album 1",
		Genre:       "Pop",
		Year:        2025,
		TrackNumber: 4,
		CoverPath:   "Artist 1/Album 1/cover.jpg",
		HasCover:    true,
		Status:      ports.ImportStatusQueued,
		Progress:    0,
	}
	if err := store.CreateJob(ctx, j1); err != nil {
		t.Fatalf("CreateJob: %v", err)
	}
	loaded, err := store.GetJob(ctx, "u1", "job-1")
	if err != nil {
		t.Fatalf("GetJob: %v", err)
	}
	if loaded.AlbumArtist != "Album Artist 1" || loaded.Genre != "Pop" || loaded.Year != 2025 ||
		loaded.TrackNumber != 4 || loaded.CoverPath != "Artist 1/Album 1/cover.jpg" || !loaded.HasCover {
		t.Fatalf("metadata round-trip mismatch: %+v", loaded)
	}
	if err := store.UpdateJobMetadata(ctx, "job-1", ports.ImportJobMetaUpdate{
		Genre:        "Indie",
		Year:         2026,
		TrackNumber:  7,
		TargetFolder: "New/Album",
		CoverPath:    "New/cover.jpg",
		HasCover:     true,
		UpdateCover:  true,
	}); err != nil {
		t.Fatalf("UpdateJobMetadata: %v", err)
	}
	loaded, err = store.GetJob(ctx, "u1", "job-1")
	if err != nil || loaded.Genre != "Indie" || loaded.Year != 2026 || loaded.TrackNumber != 7 || loaded.TargetFolder != "New/Album" || loaded.CoverPath != "New/cover.jpg" || !loaded.HasCover {
		t.Fatalf("metadata update mismatch: %+v err=%v", loaded, err)
	}

	// IDOR: u2 cannot view, cancel, or retry u1's job.
	if _, err := store.GetJob(ctx, "u2", "job-1"); !errors.Is(err, ports.ErrNotFound) {
		t.Fatalf("expected ErrNotFound for IDOR GetJob, got %v", err)
	}
	if err := store.CancelJob(ctx, "u2", "job-1"); !errors.Is(err, ports.ErrNotFound) {
		t.Fatalf("expected ErrNotFound for IDOR CancelJob, got %v", err)
	}

	next, err := store.NextQueuedJob(ctx)
	if err != nil || next.ID != "job-1" {
		t.Fatalf("NextQueuedJob got %+v err=%v", next, err)
	}

	if err := store.UpdateJobProgress(ctx, "job-1", ports.ImportStatusDownloading, 45, "", ""); err != nil {
		t.Fatal(err)
	}
	if err := store.ResetStaleActiveJobs(ctx, "restarted"); err != nil {
		t.Fatal(err)
	}
	got, err := store.GetJob(ctx, "u1", "job-1")
	if err != nil || got.Status != ports.ImportStatusFailed || got.ErrorMessage != "restarted" {
		t.Fatalf("unexpected after ResetStaleActiveJobs: %+v err=%v", got, err)
	}

	retried, err := store.RetryJob(ctx, "u1", "job-1")
	if err != nil || retried.Status != ports.ImportStatusQueued || retried.Progress != 0 {
		t.Fatalf("RetryJob unexpected: %+v err=%v", retried, err)
	}

	if err := store.CancelJob(ctx, "u1", "job-1"); err != nil {
		t.Fatal(err)
	}
	removed, err := store.DeleteCompletedJobs(ctx, "u1")
	if err != nil || removed != 0 {
		t.Fatalf("DeleteCompletedJobs removed=%d err=%v", removed, err)
	}
	if job, err := store.GetJob(ctx, "u1", "job-1"); err != nil || job.Status != ports.ImportStatusCancelled {
		t.Fatalf("cancelled job must remain recoverable: %+v err=%v", job, err)
	}

	// Verify DeleteJobsByPaths and DeleteAllJobs.
	if err := store.CreateJobs(ctx, []*ports.ImportJob{
		{ID: "jp-1", UserID: "u1", SourceType: ports.ImportSourceYouTube, Status: ports.ImportStatusCompleted, OutputPath: "A/song1.mp3", CoverPath: "A/cover.jpg"},
		{ID: "jp-2", UserID: "u1", SourceType: ports.ImportSourceUpload, Status: ports.ImportStatusCompleted, OutputPath: "B/song2.mp3"},
	}); err != nil {
		t.Fatal(err)
	}
	byPath, err := store.DeleteJobsByPaths(ctx, []string{"A/song1.mp3"})
	if err != nil || byPath != 1 {
		t.Fatalf("DeleteJobsByPaths removed=%d err=%v", byPath, err)
	}
	allRemoved, err := store.DeleteAllJobs(ctx)
	if err != nil || allRemoved != 2 {
		t.Fatalf("DeleteAllJobs removed=%d err=%v", allRemoved, err)
	}

	// Verify persisted pause flag + bulk cancel/retry/delete + IDOR isolation.
	if paused, err := store.GetQueuePaused(ctx); err != nil || paused {
		t.Fatalf("expected default paused=false, got %v err=%v", paused, err)
	}
	if err := store.SetQueuePaused(ctx, true); err != nil {
		t.Fatalf("SetQueuePaused(true): %v", err)
	}
	if paused, err := store.GetQueuePaused(ctx); err != nil || !paused {
		t.Fatalf("expected paused=true after SetQueuePaused, got %v err=%v", paused, err)
	}
	if err := store.CreateJobs(ctx, []*ports.ImportJob{
		{ID: "b1", UserID: "u1", SourceType: ports.ImportSourceYouTube, Status: ports.ImportStatusDownloading, Progress: 50},
		{ID: "b2", UserID: "u1", SourceType: ports.ImportSourceYouTube, Status: ports.ImportStatusQueued},
		{ID: "b3", UserID: "u2", SourceType: ports.ImportSourceYouTube, Status: ports.ImportStatusQueued},
	}); err != nil {
		t.Fatal(err)
	}
	if err := store.RequeueJob(ctx, "b1"); err != nil {
		t.Fatalf("RequeueJob: %v", err)
	}
	b1, err := store.GetJob(ctx, "u1", "b1")
	if err != nil || b1.Status != ports.ImportStatusQueued || b1.Progress != 0 {
		t.Fatalf("expected b1 requeued at 0%%, got %+v err=%v", b1, err)
	}
	cancelled, err := store.CancelJobs(ctx, "u1", []string{"b1", "b3"}, false)
	if err != nil || len(cancelled) != 1 || cancelled[0] != "b1" {
		t.Fatalf("expected only u1's b1 cancelled (IDOR guard), got %v err=%v", cancelled, err)
	}
	retriedN, err := store.RetryJobs(ctx, "u1", nil, true)
	if err != nil || retriedN != 1 {
		t.Fatalf("expected 1 failed/cancelled job retried for u1, got %d err=%v", retriedN, err)
	}
	deleted, err := store.DeleteJobs(ctx, "u1", nil, true)
	if err != nil || len(deleted) != 2 {
		t.Fatalf("expected 2 u1 jobs deleted, got %v err=%v", deleted, err)
	}
	if _, err := store.GetJob(ctx, "u2", "b3"); err != nil {
		t.Fatalf("expected u2 job b3 untouched, got %v", err)
	}
}

func TestImportQueueBoundAcrossBatchUploadAndRetry(t *testing.T) {
	ctx := context.Background()
	db, err := Open(ctx, filepath.Join(t.TempDir(), "queue.db"), 2)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close(ctx, nil) }()
	if err := migrations.Up(ctx, db.Writer); err != nil {
		t.Fatal(err)
	}
	now := formatTS(time.Now().UTC())
	if _, err := db.Writer.ExecContext(ctx, `INSERT INTO users (id, username, password_hash, role, created_at, updated_at)
		VALUES ('one', 'alice', 'h1', 'member', ?, ?), ('two', 'bob', 'h2', 'member', ?, ?)`, now, now, now, now); err != nil {
		t.Fatal(err)
	}
	store := NewImportStore(db)
	active := &ports.ImportJob{ID: "upload", UserID: "two", SourceType: ports.ImportSourceUpload, Status: ports.ImportStatusDownloading}
	retry := &ports.ImportJob{ID: "retry", UserID: "two", SourceType: ports.ImportSourceYouTube, Status: ports.ImportStatusFailed}
	if err := store.CreateJobs(ctx, []*ports.ImportJob{active, retry}); err != nil {
		t.Fatal(err)
	}
	batch := make([]*ports.ImportJob, ports.MaxPendingImports)
	for i := range batch {
		batch[i] = &ports.ImportJob{ID: fmt.Sprintf("queued-%d", i), UserID: "one", SourceType: ports.ImportSourceYouTube, Status: ports.ImportStatusQueued}
	}
	if err := store.CreateJobs(ctx, batch); !errors.Is(err, ports.ErrImportQueueFull) {
		t.Fatalf("expected rejection of whole oversized batch, got %v", err)
	}
	if count, err := store.CountPendingJobs(ctx); err != nil || count != 1 {
		t.Fatalf("oversized batch partially enqueued: count=%d, err=%v", count, err)
	}
	if err := store.CreateJobs(ctx, batch[:len(batch)-2]); err != nil {
		t.Fatal(err)
	}
	var results = make(chan error, 2)
	for i := range 2 {
		go func() {
			results <- store.CreateJob(ctx, &ports.ImportJob{
				ID: fmt.Sprintf("concurrent-%d", i), UserID: "two", SourceType: ports.ImportSourceUpload, Status: ports.ImportStatusDownloading,
			})
		}()
	}
	var accepted int
	for range 2 {
		if err := <-results; err == nil {
			accepted++
		} else if !errors.Is(err, ports.ErrImportQueueFull) {
			t.Fatalf("concurrent admission: %v", err)
		}
	}
	if accepted != 1 {
		t.Fatalf("accepted %d concurrent uploads for one free slot", accepted)
	}
	if _, err := store.RetryJob(ctx, "two", retry.ID); !errors.Is(err, ports.ErrImportQueueFull) {
		t.Fatalf("retry should hit queue capacity, got %v", err)
	}
	if err := store.CancelJob(ctx, "two", active.ID); err != nil {
		t.Fatal(err)
	}
	if err := store.UpdateJobProgress(ctx, active.ID, ports.ImportStatusConverting, 80, "", ""); !errors.Is(err, ports.ErrNotFound) {
		t.Fatalf("cancelled job regained a slot: %v", err)
	}
	if _, err := store.RetryJob(ctx, "two", retry.ID); err != nil {
		t.Fatalf("retry should use newly freed slot: %v", err)
	}
	if count, err := store.CountPendingJobs(ctx); err != nil || count != ports.MaxPendingImports {
		t.Fatalf("unexpected pending count: %d, %v", count, err)
	}
}
