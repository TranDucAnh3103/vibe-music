package sqlite

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	"github.com/mypop-music/mypop-music/backend/internal/platform/migrations"
	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

func TestStorageStoreRoundTrip(t *testing.T) {
	ctx := context.Background()
	db, err := Open(ctx, filepath.Join(t.TempDir(), "app.db"), 2)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close(ctx, nil) }()
	if err := migrations.Up(ctx, db.Writer); err != nil {
		t.Fatal(err)
	}

	store := NewStorageStore(db)
	if _, err := store.GetStorageSettings(ctx); !errors.Is(err, ports.ErrNotFound) {
		t.Fatalf("expected ErrNotFound before first save, got %v", err)
	}

	initial := &ports.StorageSettings{
		VPSRootPath:    "/srv/vibe-music",
		ImportSubpath:  "imports",
		QuotaBytes:     10 << 30,
		MaxUploadBytes: 64 << 20,
	}
	if err := store.UpsertStorageSettings(ctx, initial); err != nil {
		t.Fatal(err)
	}
	got, err := store.GetStorageSettings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if got.QuotaBytes != 10<<30 || got.VPSRootPath != "/srv/vibe-music" || got.ImportSubpath != "imports" {
		t.Fatalf("unexpected stored settings: %+v", got)
	}

	updated := &ports.StorageSettings{
		VPSRootPath:    "/data/vibe",
		ImportSubpath:  "incoming",
		QuotaBytes:     50 << 30,
		MaxUploadBytes: 128 << 20,
	}
	if err := store.UpsertStorageSettings(ctx, updated); err != nil {
		t.Fatal(err)
	}
	got2, err := store.GetStorageSettings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if got2.QuotaBytes != 50<<30 || got2.VPSRootPath != "/data/vibe" || got2.ImportSubpath != "incoming" || got2.MaxUploadBytes != 128<<20 {
		t.Fatalf("unexpected updated settings: %+v", got2)
	}
}
