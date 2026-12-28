package storage

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

type memStorageStore struct {
	settings *ports.StorageSettings
}

func (s *memStorageStore) GetStorageSettings(_ context.Context) (*ports.StorageSettings, error) {
	if s.settings == nil {
		return nil, ports.ErrNotFound
	}
	cp := *s.settings
	return &cp, nil
}

func (s *memStorageStore) UpsertStorageSettings(_ context.Context, st *ports.StorageSettings) error {
	cp := *st
	s.settings = &cp
	return nil
}

func TestManagerDefaultsAndUpdates(t *testing.T) {
	ctx := context.Background()
	tmp := t.TempDir()
	musicDir := filepath.Join(tmp, "music")
	importDir := filepath.Join(musicDir, "imports")
	dataDir := filepath.Join(tmp, "data")
	backupsDir := filepath.Join(tmp, "backups")
	for _, d := range []string{importDir, dataDir, backupsDir} {
		if err := os.MkdirAll(d, 0o750); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(importDir, "song.mp3"), make([]byte, 4096), 0o640); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dataDir, "app.db"), make([]byte, 2048), 0o640); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(backupsDir, "snap.db"), make([]byte, 1024), 0o640); err != nil {
		t.Fatal(err)
	}

	store := &memStorageStore{}
	mgr := NewManager(Config{
		Store:             store,
		DefaultVPSRoot:    "/srv/vibe-music",
		DefaultQuotaBytes: DefaultQuotaBytes,
		DefaultMaxUpload:  DefaultMaxUploadBytes,
		MusicRootDir:      musicDir,
		DataDir:           dataDir,
		BackupsDir:        backupsDir,
	})

	status, err := mgr.GetStatus(ctx)
	if err != nil {
		t.Fatalf("GetStatus failed: %v", err)
	}
	if status.Settings.QuotaBytes != 10<<30 {
		t.Fatalf("expected default 10 GiB quota, got %d", status.Settings.QuotaBytes)
	}
	if status.Settings.VPSRootPath != "/srv/vibe-music" {
		t.Fatalf("unexpected default VPS root: %s", status.Settings.VPSRootPath)
	}
	if status.Usage.MusicBytes != 4096 || status.Usage.DataBytes != 2048 || status.Usage.BackupsBytes != 1024 {
		t.Fatalf("unexpected usage breakdown: %+v", status.Usage)
	}
	if status.Usage.TotalUsedBytes != 7168 {
		t.Fatalf("expected total 7168 bytes, got %d", status.Usage.TotalUsedBytes)
	}
	if status.Usage.MusicFileCount != 1 {
		t.Fatalf("expected 1 music file, got %d", status.Usage.MusicFileCount)
	}

	// Update quota to 25 GiB and customize VPS root & import subfolder.
	updated, err := mgr.UpdateSettings(ctx, ports.StorageSettingsUpdate{
		VPSRootPath:    "/mnt/media/vibe",
		ImportSubpath:  "uploads/inbox",
		QuotaBytes:     25 << 30,
		MaxUploadBytes: 128 << 20,
	})
	if err != nil {
		t.Fatalf("UpdateSettings failed: %v", err)
	}
	if updated.Settings.QuotaBytes != 25<<30 {
		t.Fatalf("expected updated 25 GiB quota, got %d", updated.Settings.QuotaBytes)
	}
	if updated.Paths.VPSImportsDir != "/mnt/media/vibe/music/uploads/inbox" {
		t.Fatalf("unexpected VPS imports path: %s", updated.Paths.VPSImportsDir)
	}
	if got := mgr.ResolveImportDir(ctx); got != filepath.Join(musicDir, "uploads", "inbox") {
		t.Fatalf("unexpected resolved import dir: %s", got)
	}
	if got := mgr.MaxUploadBytes(ctx); got != 128<<20 {
		t.Fatalf("unexpected max upload bytes: %d", got)
	}

	// Reject invalid paths & quota values.
	for _, bad := range []ports.StorageSettingsUpdate{
		{VPSRootPath: "relative/path", ImportSubpath: "imports", QuotaBytes: 10 << 30, MaxUploadBytes: 64 << 20},
		{VPSRootPath: "/", ImportSubpath: "imports", QuotaBytes: 10 << 30, MaxUploadBytes: 64 << 20},
		{VPSRootPath: "/srv/../etc", ImportSubpath: "imports", QuotaBytes: 10 << 30, MaxUploadBytes: 64 << 20},
		{VPSRootPath: "/srv/vibe", ImportSubpath: "../escape", QuotaBytes: 10 << 30, MaxUploadBytes: 64 << 20},
		{VPSRootPath: "/srv/vibe", ImportSubpath: "imports", QuotaBytes: 512 << 20, MaxUploadBytes: 64 << 20},
		{VPSRootPath: "/srv/vibe", ImportSubpath: "imports", QuotaBytes: 10 << 30, MaxUploadBytes: 512 << 20},
	} {
		if _, err := mgr.UpdateSettings(ctx, bad); !errors.Is(err, ports.ErrInvalidStorageConfig) {
			t.Fatalf("expected ErrInvalidStorageConfig for %+v, got %v", bad, err)
		}
	}
}

func TestCheckQuotaExceeded(t *testing.T) {
	ctx := context.Background()
	tmp := t.TempDir()
	musicDir := filepath.Join(tmp, "music")
	if err := os.MkdirAll(musicDir, 0o750); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(musicDir, "track.mp3"), make([]byte, 1024), 0o640); err != nil {
		t.Fatal(err)
	}
	mgr := NewManager(Config{
		DefaultQuotaBytes: 1 << 30, // 1 GiB minimum
		MusicRootDir:      musicDir,
	})
	if err := mgr.CheckQuota(ctx, 1024); err != nil {
		t.Fatalf("expected quota check to pass, got %v", err)
	}
	if err := mgr.CheckQuota(ctx, 2<<30); !errors.Is(err, ports.ErrStorageQuotaExceeded) {
		t.Fatalf("expected ErrStorageQuotaExceeded, got %v", err)
	}
}
