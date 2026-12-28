package migrations

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/mypop-music/mypop-music/backend/internal/platform/sqlite"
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
