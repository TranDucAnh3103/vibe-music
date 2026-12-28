package sqlite

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/platform/migrations"
	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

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
		ID:         "job-1",
		UserID:     "u1",
		SourceType: ports.ImportSourceYouTube,
		SourceURL:  "https://www.youtube.com/watch?v=abc123",
		Title:      "Song 1",
		Status:     ports.ImportStatusQueued,
		Progress:   0,
	}
	if err := store.CreateJob(ctx, j1); err != nil {
		t.Fatalf("CreateJob: %v", err)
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
	if err != nil || removed != 1 {
		t.Fatalf("DeleteCompletedJobs removed=%d err=%v", removed, err)
	}
}
