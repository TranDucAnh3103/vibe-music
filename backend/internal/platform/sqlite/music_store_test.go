package sqlite

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"testing"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
	"github.com/mypop-music/mypop-music/backend/internal/platform/migrations"
	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

func setupTestMusicDB(t *testing.T) (*DB, *AuthStore, *MusicStore) {
	t.Helper()
	ctx := context.Background()
	db, err := Open(ctx, filepath.Join(t.TempDir(), "music.db"), 2)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { _ = db.Close(ctx, nil) })
	if err := migrations.Up(ctx, db.Writer); err != nil {
		t.Fatalf("migrations.Up: %v", err)
	}
	auth := NewAuthStore(db)
	now := time.Now().UTC().Truncate(time.Millisecond)
	for _, u := range []identity.User{
		{ID: "u-a", Username: "alice", PasswordHash: "h", Role: identity.RoleAdmin, CreatedAt: now, UpdatedAt: now},
		{ID: "u-b", Username: "bob", PasswordHash: "h", Role: identity.RoleMember, CreatedAt: now, UpdatedAt: now},
	} {
		if err := auth.CreateUser(ctx, u); err != nil {
			t.Fatalf("CreateUser(%s): %v", u.ID, err)
		}
	}
	return db, auth, NewMusicStore(db)
}

func TestSharedPlaylistChangesRequireCurrentEditGrantAndTrackAccess(t *testing.T) {
	ctx := context.Background()
	_, _, store := setupTestMusicDB(t)
	const playlist = "family"
	if _, err := store.CreatePlaylist(ctx, "u-a", playlist, "Family mix", ""); err != nil {
		t.Fatal(err)
	}
	private := ports.TrackSnapshot{TrackID: "private", Title: "Private track"}
	if _, err := store.AddPlaylistTrack(ctx, "u-a", playlist, "private-entry", private); err != nil {
		t.Fatal(err)
	}
	grant := func(editable bool) {
		t.Helper()
		if err := store.SharePlaylist(ctx, "u-a", playlist, "bob", editable); err != nil {
			t.Fatal(err)
		}
	}
	current := func() *ports.SharedPlaylistDetail {
		t.Helper()
		detail, err := store.GetSharedPlaylist(ctx, "u-b", playlist)
		if err != nil {
			t.Fatal(err)
		}
		return detail
	}
	check := func(changes ports.PlaylistTrackChanges, want error) {
		t.Helper()
		canRead := func(id string) bool { return id != private.TrackID }
		if err := store.ApplySharedPlaylistTrackChanges(ctx, "u-b", playlist, changes, canRead); !errors.Is(err, want) {
			t.Fatalf("apply shared playlist changes: got %v, want %v", err, want)
		}
	}

	grant(false)
	changes := ports.PlaylistTrackChanges{
		Version: formatTS(current().UpdatedAt),
		Insert: []ports.PlaylistTrack{{EntryID: "public-entry", Position: -1,
			TrackSnapshot: ports.TrackSnapshot{TrackID: "public", Title: "Public track"}}},
	}
	check(changes, ports.ErrNotFound)
	grant(true)
	if !current().CanEdit {
		t.Fatal("edit grant missing from playlist detail")
	}
	check(ports.PlaylistTrackChanges{Version: changes.Version, Remove: []string{"private-entry"}}, ports.ErrNotFound)
	check(changes, nil)
	check(changes, ports.ErrPlaylistChanged)
	changes = ports.PlaylistTrackChanges{Version: formatTS(current().UpdatedAt), Remove: []string{"public-entry"}}
	if err := store.UnsharePlaylist(ctx, "u-a", playlist, "u-b"); err != nil {
		t.Fatal(err)
	}
	check(changes, ports.ErrNotFound)
	detail, err := store.GetPlaylist(ctx, "u-a", playlist)
	if err != nil || len(detail.Tracks) != 2 {
		t.Fatalf("playlist tracks after edit and revoke: %+v, %v", detail, err)
	}
}

func TestMusicStoreFavoritesPlaylistsHistoryAndIDOR(t *testing.T) {
	ctx := context.Background()
	_, _, store := setupTestMusicDB(t)

	track1 := ports.TrackSnapshot{TrackID: "t-1", Title: "Song One", Artist: "Artist A", Album: "Album 1", AlbumID: "al-1", CoverArtID: "c-1", DurationSec: 210}
	track2 := ports.TrackSnapshot{TrackID: "t-2", Title: "Song Two", Artist: "Artist A", Album: "Album 1", AlbumID: "al-1", CoverArtID: "c-1", DurationSec: 185}

	// Favorites scoped by user.
	if err := store.AddFavorite(ctx, "u-a", track1); err != nil {
		t.Fatalf("AddFavorite: %v", err)
	}
	favsA, err := store.ListFavorites(ctx, "u-a")
	if err != nil || len(favsA) != 1 || favsA[0].TrackID != "t-1" {
		t.Fatalf("unexpected favsA: %+v err=%v", favsA, err)
	}
	favsB, err := store.ListFavorites(ctx, "u-b")
	if err != nil || len(favsB) != 0 {
		t.Fatalf("expected empty favsB, got %+v err=%v", favsB, err)
	}
	if err := store.RemoveFavorite(ctx, "u-b", "t-1"); err != nil {
		t.Fatalf("RemoveFavorite other user: %v", err)
	}
	if favsA, _ = store.ListFavorites(ctx, "u-a"); len(favsA) != 1 {
		t.Fatal("user B must not be able to remove user A favorite")
	}

	// Playlists CRUD + reorder + IDOR protection.
	pl, err := store.CreatePlaylist(ctx, "u-a", "pl-1", "Evening Mix", "Calm tunes")
	if err != nil || pl.Name != "Evening Mix" {
		t.Fatalf("CreatePlaylist: %+v err=%v", pl, err)
	}
	if _, err := store.GetPlaylist(ctx, "u-b", "pl-1"); !errors.Is(err, ports.ErrNotFound) {
		t.Fatalf("IDOR GetPlaylist expected ErrNotFound, got %v", err)
	}
	if _, err := store.UpdatePlaylist(ctx, "u-b", "pl-1", "Hacked", ""); !errors.Is(err, ports.ErrNotFound) {
		t.Fatalf("IDOR UpdatePlaylist expected ErrNotFound, got %v", err)
	}
	if err := store.DeletePlaylist(ctx, "u-b", "pl-1"); !errors.Is(err, ports.ErrNotFound) {
		t.Fatalf("IDOR DeletePlaylist expected ErrNotFound, got %v", err)
	}

	if _, err := store.AddPlaylistTrack(ctx, "u-a", "pl-1", "e-1", track1); err != nil {
		t.Fatalf("AddPlaylistTrack 1: %v", err)
	}
	if _, err := store.AddPlaylistTrack(ctx, "u-a", "pl-1", "e-2", track2); err != nil {
		t.Fatalf("AddPlaylistTrack 2: %v", err)
	}
	if err := store.ReorderPlaylistTracks(ctx, "u-a", "pl-1", []string{"e-2", "e-1"}); err != nil {
		t.Fatalf("ReorderPlaylistTracks: %v", err)
	}
	detail, err := store.GetPlaylist(ctx, "u-a", "pl-1")
	if err != nil || len(detail.Tracks) != 2 || detail.Tracks[0].EntryID != "e-2" || detail.Tracks[1].EntryID != "e-1" {
		t.Fatalf("unexpected reordered detail: %+v err=%v", detail, err)
	}
	if err := store.RemovePlaylistTrack(ctx, "u-a", "pl-1", "e-2"); err != nil {
		t.Fatalf("RemovePlaylistTrack: %v", err)
	}
	detail, err = store.GetPlaylist(ctx, "u-a", "pl-1")
	if err != nil || len(detail.Tracks) != 1 || detail.Tracks[0].Position != 0 {
		t.Fatalf("expected compacted position 0, got %+v err=%v", detail, err)
	}

	// Play history recording & trimming.
	for i := 0; i < 510; i++ {
		if _, err := store.RecordPlay(ctx, "u-a", ports.TrackSnapshot{TrackID: fmt.Sprintf("tr-%d", i), Title: "S"}); err != nil {
			t.Fatalf("RecordPlay %d: %v", i, err)
		}
	}
	var count int
	if err := store.db.Reader.QueryRowContext(ctx, `SELECT COUNT(1) FROM play_history WHERE user_id = 'u-a'`).Scan(&count); err != nil {
		t.Fatalf("count history: %v", err)
	}
	if count != maxPlayHistoryPerUser {
		t.Fatalf("expected history trimmed to %d, got %d", maxPlayHistoryPerUser, count)
	}
	recent, err := store.ListHistory(ctx, "u-a", 5, 0)
	if err != nil || len(recent) != 5 || recent[0].TrackID != "tr-509" {
		t.Fatalf("unexpected recent history: %+v err=%v", recent, err)
	}
}
