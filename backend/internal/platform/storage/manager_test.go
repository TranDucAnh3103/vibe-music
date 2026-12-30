package storage

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"testing"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

type memStorageStore struct {
	settings *ports.StorageSettings
}

func TestBrowseFilesFoldersTypesAndPagination(t *testing.T) {
	ctx := context.Background()
	root := t.TempDir()
	album := filepath.Join(root, "imports", "Album")
	if err := os.MkdirAll(album, 0o750); err != nil {
		t.Fatal(err)
	}
	write := func(name string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(album, name), []byte("fixture"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("thumb.webp")
	write("notes.txt")
	for i := 0; i <= storageBrowsePageSize; i++ {
		write(fmt.Sprintf("song-%03d.mp3", i))
	}
	manager := NewManager(Config{MusicRootDir: root, Store: &memStorageStore{}})
	browse := func(query ports.StorageBrowseQuery) *ports.StorageBrowsePage {
		t.Helper()
		page, err := manager.BrowseFiles(ctx, query)
		if err != nil {
			t.Fatal(err)
		}
		return page
	}

	top := browse(ports.StorageBrowseQuery{})
	if len(top.Entries) != 1 || !top.Entries[0].Directory || top.Entries[0].Path != "imports" {
		t.Fatalf("root must expose the actual directory: %+v", top)
	}
	nested := browse(ports.StorageBrowseQuery{Folder: "imports"})
	if len(nested.Entries) != 1 || nested.Entries[0].Name != "Album" || !nested.Entries[0].Directory {
		t.Fatalf("want nested album: %+v", nested)
	}
	mp3 := browse(ports.StorageBrowseQuery{Folder: "imports/Album", Kind: "mp3"})
	if len(mp3.Entries) != storageBrowsePageSize || mp3.Total != storageBrowsePageSize+1 || !mp3.HasMore {
		t.Fatalf("incorrect first page: count=%d total=%d more=%v", len(mp3.Entries), mp3.Total, mp3.HasMore)
	}
	mp3Tail := browse(ports.StorageBrowseQuery{Kind: "mp3", Offset: storageBrowsePageSize})
	if len(mp3Tail.Entries) != 1 || mp3Tail.HasMore || mp3Tail.Entries[0].Name != "song-100.mp3" {
		t.Fatalf("incorrect second page: %+v", mp3Tail)
	}
	covers := browse(ports.StorageBrowseQuery{Kind: "image", Search: "THUMB"})
	if len(covers.Entries) != 1 || covers.Entries[0].Path != "imports/Album/thumb.webp" {
		t.Fatalf("incorrect thumbnail result: %+v", covers)
	}
	if _, err := manager.BrowseFiles(ctx, ports.StorageBrowseQuery{Folder: "../outside"}); !errors.Is(err, ports.ErrInvalidStorageConfig) {
		t.Fatalf("non-local folder should be rejected: %v", err)
	}
	if _, err := manager.BrowseFiles(ctx, ports.StorageBrowseQuery{Folder: "imports/Album/thumb.webp"}); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("file cannot be opened as a folder: %v", err)
	}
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

	// While song.mp3 exists, changing either path must fail with ErrStoragePathLocked,
	// while changing quota and upload limit remains allowed.
	if !status.Usage.RootPathLocked || !status.Usage.ImportSubpathLocked {
		t.Fatalf("expected both path locks true when files exist, got %+v", status.Usage)
	}
	if _, err := mgr.UpdateSettings(ctx, ports.StorageSettingsUpdate{
		VPSRootPath:    "/mnt/media/vibe",
		ImportSubpath:  "imports",
		QuotaBytes:     25 << 30,
		MaxUploadBytes: 128 << 20,
	}); !errors.Is(err, ports.ErrStoragePathLocked) {
		t.Fatalf("expected ErrStoragePathLocked when changing root with files, got %v", err)
	}
	if _, err := mgr.UpdateSettings(ctx, ports.StorageSettingsUpdate{
		VPSRootPath:    "/srv/vibe-music",
		ImportSubpath:  "uploads/inbox",
		QuotaBytes:     25 << 30,
		MaxUploadBytes: 128 << 20,
	}); !errors.Is(err, ports.ErrStoragePathLocked) {
		t.Fatalf("expected ErrStoragePathLocked when changing import_subpath with files, got %v", err)
	}
	quotaOnly, err := mgr.UpdateSettings(ctx, ports.StorageSettingsUpdate{
		VPSRootPath:    "/srv/vibe-music",
		ImportSubpath:  "imports",
		QuotaBytes:     25 << 30,
		MaxUploadBytes: 128 << 20,
	})
	if err != nil {
		t.Fatalf("expected quota-only update to succeed while locked, got %v", err)
	}
	if quotaOnly.Settings.QuotaBytes != 25<<30 {
		t.Fatalf("expected updated 25 GiB quota, got %d", quotaOnly.Settings.QuotaBytes)
	}

	// Once music storage is empty, both path fields unlock and can be changed.
	if err := os.Remove(filepath.Join(importDir, "song.mp3")); err != nil {
		t.Fatal(err)
	}
	emptyStatus, err := mgr.GetStatus(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if emptyStatus.Usage.RootPathLocked || emptyStatus.Usage.ImportSubpathLocked {
		t.Fatalf("expected both path locks false when empty, got %+v", emptyStatus.Usage)
	}

	// Update VPS root & import subfolder now that storage is empty.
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

type fakeMediaCleaner struct {
	deletedTrackIDs []string
	purgedCount     int64
}

func (f *fakeMediaCleaner) DeleteTrackRefs(_ context.Context, trackID string) error {
	f.deletedTrackIDs = append(f.deletedTrackIDs, trackID)
	return nil
}

func (f *fakeMediaCleaner) PurgeAllMediaRefs(_ context.Context) (int64, error) {
	f.purgedCount = 7
	return 7, nil
}

type fakeImportCleaner struct {
	deletedPaths []string
	purgedAll    int64
}

func (f *fakeImportCleaner) DeleteJobsByPaths(_ context.Context, relPaths []string) (int64, error) {
	f.deletedPaths = append(f.deletedPaths, relPaths...)
	return int64(len(relPaths) / 2), nil
}

func (f *fakeImportCleaner) DeleteAllJobs(_ context.Context) (int64, error) {
	f.purgedAll = 3
	return 3, nil
}

type staleStorageCatalog struct {
	ports.MediaCatalogPort
}

func (staleStorageCatalog) GetAlbumList(context.Context, ports.AlbumListQuery) ([]ports.Album, error) {
	return []ports.Album{{ID: "album-1"}}, nil
}

func (staleStorageCatalog) GetAlbum(context.Context, string) (*ports.AlbumDetail, error) {
	return nil, ports.ErrNotFound
}

func (staleStorageCatalog) GetIndexedAlbum(context.Context, string) (*ports.AlbumDetail, error) {
	return &ports.AlbumDetail{Tracks: []ports.Track{{ID: "track-1", Path: "imports/Artist/Album/one.mp3"}}}, nil
}

func (staleStorageCatalog) StartScan(context.Context) (*ports.ScanStatus, error) {
	return &ports.ScanStatus{}, nil
}

func TestListDeleteFilesAndPurgeMusicStorage(t *testing.T) {
	ctx := context.Background()
	tmp := t.TempDir()
	musicDir := filepath.Join(tmp, "music")
	importDir := filepath.Join(musicDir, "imports")
	albumDir := filepath.Join(importDir, "Artist", "Album")
	if err := os.MkdirAll(albumDir, 0o755); err != nil {
		t.Fatal(err)
	}
	f1 := filepath.Join(albumDir, "one.mp3")
	f2 := filepath.Join(albumDir, "cover.jpg")
	f3 := filepath.Join(importDir, "two.mp3")
	for _, p := range []string{f1, f2, f3} {
		if err := os.WriteFile(p, make([]byte, 512), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	mediaCleaner := &fakeMediaCleaner{}
	importCleaner := &fakeImportCleaner{}
	mgr := NewManager(Config{
		Store:             &memStorageStore{},
		MediaCleaner:      mediaCleaner,
		ImportCleaner:     importCleaner,
		Catalog:           staleStorageCatalog{},
		DefaultQuotaBytes: DefaultQuotaBytes,
		MusicRootDir:      musicDir,
	})

	listed, err := mgr.ListFiles(ctx)
	if err != nil {
		t.Fatalf("ListFiles failed: %v", err)
	}
	if listed.TotalCount != 3 || len(listed.Files) != 3 {
		t.Fatalf("expected 3 files, got %+v", listed)
	}

	// Targeted delete rejects traversal and deletes selected file + cleans import_jobs.
	delRes, err := mgr.DeleteFiles(ctx, []string{"../escape.mp3", "imports/Artist/Album/one.mp3"})
	if err != nil {
		t.Fatalf("DeleteFiles failed: %v", err)
	}
	if delRes.DeletedFiles != 1 || len(delRes.Errors) != 1 {
		t.Fatalf("unexpected DeleteFiles result: %+v", delRes)
	}
	if len(delRes.DeletedTrackIDs) != 1 || delRes.DeletedTrackIDs[0] != "track-1" || delRes.CleanedTracks != 1 {
		t.Fatalf("expected deleted track ID from the stale index: %+v", delRes)
	}
	if _, err := os.Stat(f1); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected %q removed", f1)
	}
	if !delRes.Status.Usage.RootPathLocked {
		t.Fatal("expected root path still locked while remaining files exist")
	}

	// Force purge wipes remaining files + DB refs + unlocks path inputs.
	purgeRes, err := mgr.PurgeMusicStorage(ctx)
	if err != nil {
		t.Fatalf("PurgeMusicStorage failed: %v", err)
	}
	if purgeRes.DeletedFiles != 2 || purgeRes.CleanedDBRows != 10 {
		t.Fatalf("unexpected purge result: %+v", purgeRes)
	}
	if purgeRes.Status.Usage.MusicFileCount != 0 || purgeRes.Status.Usage.RootPathLocked || purgeRes.Status.Usage.ImportSubpathLocked {
		t.Fatalf("expected empty unlocked storage after purge, got %+v", purgeRes.Status.Usage)
	}
	// Root and importDir folders remain intact.
	if _, err := os.Stat(importDir); err != nil {
		t.Fatalf("expected importDir preserved after purge: %v", err)
	}
}
