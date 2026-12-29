package importer

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

func TestResolveSafeMusicFileBlocksTraversal(t *testing.T) {
	root := t.TempDir()
	sub := filepath.Join(root, "imports", "Artist")
	if err := os.MkdirAll(sub, 0o755); err != nil {
		t.Fatal(err)
	}
	song := filepath.Join(sub, "song.mp3")
	if err := os.WriteFile(song, []byte("ID3"), 0o644); err != nil {
		t.Fatal(err)
	}

	got, err := resolveSafeMusicFile(root, "imports/Artist/song.mp3")
	if err != nil {
		t.Fatalf("expected valid path, got err: %v", err)
	}
	if got == "" {
		t.Fatal("expected resolved path")
	}

	for _, bad := range []string{"", "../secret.mp3", "imports/../../etc/passwd", "/etc/passwd"} {
		if _, err := resolveSafeMusicFile(root, bad); err == nil {
			t.Fatalf("expected traversal error for %q", bad)
		}
	}
}

func TestDeleteTrackFilePrunesEmptyFolderButKeepsRoots(t *testing.T) {
	root := t.TempDir()
	imp := filepath.Join(root, "imports")
	albumDir := filepath.Join(imp, "ArtistX", "AlbumY")
	if err := os.MkdirAll(albumDir, 0o755); err != nil {
		t.Fatal(err)
	}
	song := filepath.Join(albumDir, "track.mp3")
	cover := filepath.Join(albumDir, "cover.jpg")
	if err := os.WriteFile(song, []byte("audio"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(cover, []byte("jpg"), 0o644); err != nil {
		t.Fatal(err)
	}

	mgr := NewManager(ManagerConfig{
		Store:        newFakeImportStore(),
		MusicRootDir: root,
		ImportDir:    imp,
	})
	if err := mgr.DeleteTrackFile(context.Background(), "imports/ArtistX/AlbumY/track.mp3"); err != nil {
		t.Fatalf("delete track failed: %v", err)
	}
	if _, err := os.Stat(song); !os.IsNotExist(err) {
		t.Fatalf("expected song removed, stat err=%v", err)
	}
	if _, err := os.Stat(albumDir); !os.IsNotExist(err) {
		t.Fatalf("expected empty album dir pruned, stat err=%v", err)
	}
	if _, err := os.Stat(imp); err != nil {
		t.Fatalf("expected imports root preserved, got err=%v", err)
	}
}

func TestUpdateAndDeleteImportJob(t *testing.T) {
	store := newFakeImportStore()
	_ = store.CreateJob(context.Background(), &ports.ImportJob{
		ID:         "j1",
		UserID:     "u1",
		SourceType: ports.ImportSourceYouTube,
		Title:      "Old",
		Status:     ports.ImportStatusQueued,
	})
	mgr := NewManager(ManagerConfig{Store: store})

	updated, err := mgr.UpdateJob(context.Background(), "u1", "j1", ports.ImportJobMetaUpdate{
		Title:        "New Title",
		Artist:       "Artist",
		Album:        "Album",
		Genre:        "Pop",
		Year:         2025,
		TrackNumber:  3,
		TargetFolder: "Artist/Album",
	})
	if err != nil {
		t.Fatalf("update job failed: %v", err)
	}
	if updated.Title != "New Title" || updated.Year != 2025 || updated.TrackNumber != 3 {
		t.Fatalf("unexpected updated job: %+v", updated)
	}
	if err := mgr.DeleteJob(context.Background(), "other-user", "j1"); err == nil {
		t.Fatal("expected ownership error deleting another user's job")
	}
	if err := mgr.DeleteJob(context.Background(), "u1", "j1"); err != nil {
		t.Fatalf("delete own job failed: %v", err)
	}
}
