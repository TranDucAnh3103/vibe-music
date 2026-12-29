package migrations

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/pressly/goose/v3"

	"github.com/mypop-music/mypop-music/backend/internal/platform/sqlite"
	embeddedmigrations "github.com/mypop-music/mypop-music/backend/migrations"
)

func TestUpAppliesBaselineSchemaOnly(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "app.db")
	db, err := sqlite.Open(ctx, dbPath, 2)
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer func() { _ = db.Close(ctx, nil) }()

	if err := Up(ctx, db.Writer); err != nil {
		t.Fatalf("Up failed: %v", err)
	}
	if err := VerifyUpToDate(ctx, db.Writer); err != nil {
		t.Fatalf("VerifyUpToDate failed: %v", err)
	}

	var val string
	if err := db.Reader.QueryRowContext(ctx, "SELECT value FROM app_meta WHERE key = 'schema_baseline'").Scan(&val); err != nil {
		t.Fatalf("query app_meta failed: %v", err)
	}
	if val != "basecore-v1" {
		t.Fatalf("expected basecore-v1, got %q", val)
	}
}

func TestDedupePlayHistoryMigrationKeepsNewestPerTrack(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "dedupe.db")
	db, err := sqlite.Open(ctx, dbPath, 2)
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer func() { _ = db.Close(ctx, nil) }()

	provider, err := goose.NewProvider(goose.DialectSQLite3, db.Writer, embeddedmigrations.FS)
	if err != nil {
		t.Fatalf("create goose provider: %v", err)
	}
	if _, err := provider.UpTo(ctx, 13); err != nil {
		t.Fatalf("UpTo 13 failed: %v", err)
	}
	if _, err := db.Writer.ExecContext(ctx, `
		INSERT INTO users (id, username, password_hash, role, created_at, updated_at)
		VALUES ('u-1', 'owner', 'hash', 'admin', '2026-12-29T00:00:00.000000000Z', '2026-12-29T00:00:00.000000000Z');
		INSERT INTO play_history (user_id, track_id, title, played_at) VALUES
			('u-1', 'tr-1', 'Old', '2026-12-29T01:00:00.000000000Z'),
			('u-1', 'tr-1', 'New', '2026-12-29T02:00:00.000000000Z'),
			('u-1', 'tr-1', 'TieNewestID', '2026-12-29T02:00:00.000000000Z'),
			('u-1', 'tr-2', 'Other', '2026-12-29T01:30:00.000000000Z');
	`); err != nil {
		t.Fatalf("seed duplicates: %v", err)
	}

	if err := Up(ctx, db.Writer); err != nil {
		t.Fatalf("Up migration 14 failed: %v", err)
	}

	var count int
	if err := db.Reader.QueryRowContext(ctx, `SELECT COUNT(1) FROM play_history WHERE user_id = 'u-1'`).Scan(&count); err != nil {
		t.Fatalf("count rows: %v", err)
	}
	if count != 2 {
		t.Fatalf("expected 2 deduplicated rows, got %d", count)
	}
	var keptTitle string
	if err := db.Reader.QueryRowContext(ctx, `SELECT title FROM play_history WHERE user_id = 'u-1' AND track_id = 'tr-1'`).Scan(&keptTitle); err != nil {
		t.Fatalf("query kept row: %v", err)
	}
	if keptTitle != "TieNewestID" {
		t.Fatalf("expected newest tie-breaker row TieNewestID, got %q", keptTitle)
	}
}
