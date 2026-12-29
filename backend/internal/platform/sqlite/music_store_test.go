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

func TestPlayHistoryDeduplicatesPerTrack(t *testing.T) {
	ctx := context.Background()
	_, _, store := setupTestMusicDB(t)

	tick := time.Date(2026, 12, 29, 7, 0, 0, 0, time.UTC)
	store.now = func() time.Time {
		tick = tick.Add(time.Second)
		return tick
	}

	first, err := store.RecordPlay(ctx, "u-a", ports.TrackSnapshot{
		TrackID: "t-dup", Title: "Chuyện Rằng 1", Artist: "Thịnh Suy", Album: "Single", CoverArtID: "c-dup", DurationSec: 272,
	})
	if err != nil {
		t.Fatalf("RecordPlay first: %v", err)
	}
	if _, err := store.RecordPlay(ctx, "u-a", ports.TrackSnapshot{
		TrackID: "t-other", Title: "Other Song", Artist: "Artist B", DurationSec: 200,
	}); err != nil {
		t.Fatalf("RecordPlay other: %v", err)
	}
	// Replay t-dup with sparse metadata: should move back to top, keep 1 row, and preserve metadata.
	replayed, err := store.RecordPlay(ctx, "u-a", ports.TrackSnapshot{
		TrackID: "t-dup",
	})
	if err != nil {
		t.Fatalf("RecordPlay replay: %v", err)
	}
	if replayed.ID != first.ID {
		t.Fatalf("expected upsert to keep row id %d, got %d", first.ID, replayed.ID)
	}
	if replayed.Title != "Chuyện Rằng 1" || replayed.Artist != "Thịnh Suy" || replayed.CoverArtID != "c-dup" || replayed.DurationSec != 272 {
		t.Fatalf("expected existing metadata preserved, got %+v", replayed)
	}
	if !replayed.PlayedAt.After(first.PlayedAt) {
		t.Fatalf("expected newer played_at %v > %v", replayed.PlayedAt, first.PlayedAt)
	}

	// Second user can independently track the same song.
	if _, err := store.RecordPlay(ctx, "u-b", ports.TrackSnapshot{TrackID: "t-dup", Title: "Chuyện Rằng 1"}); err != nil {
		t.Fatalf("RecordPlay u-b: %v", err)
	}

	items, err := store.ListHistory(ctx, "u-a", 10, 0)
	if err != nil {
		t.Fatalf("ListHistory: %v", err)
	}
	if len(items) != 2 {
		t.Fatalf("expected 2 unique history rows for u-a, got %d: %+v", len(items), items)
	}
	if items[0].TrackID != "t-dup" || items[1].TrackID != "t-other" {
		t.Fatalf("unexpected history order: %+v", items)
	}

	// Raw duplicate insert must be rejected by unique index.
	if _, err := store.db.Writer.ExecContext(ctx, `
		INSERT INTO play_history (user_id, track_id, title, artist, album, album_id, cover_art_id, duration_sec, played_at)
		VALUES ('u-a', 't-dup', 'Dup', '', '', '', '', 0, ?)
	`, formatTS(tick.Add(time.Minute))); err == nil {
		t.Fatal("expected unique index violation on duplicate (user_id, track_id)")
	}
}

func TestDeleteTrackAndAlbumRefsCleansResumeAndHistory(t *testing.T) {
	ctx := context.Background()
	_, _, store := setupTestMusicDB(t)

	tr := ports.TrackSnapshot{TrackID: "tr-36", Title: "jR song_phone.mp3", AlbumID: "al-3", DurationSec: 19}
	if err := store.AddFavorite(ctx, "u-a", tr); err != nil {
		t.Fatal(err)
	}
	if _, err := store.RecordPlay(ctx, "u-a", tr); err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreatePlaylist(ctx, "u-a", "pl-r", "Mix", ""); err != nil {
		t.Fatal(err)
	}
	if err := store.SetPlaylistKind(ctx, "u-a", "pl-r", "podcast"); err != nil {
		t.Fatal(err)
	}
	if _, err := store.AddPlaylistTrack(ctx, "u-a", "pl-r", "e-1", tr); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveResume(ctx, "u-a", ports.PlaybackResume{Track: tr, Position: 12, PlaylistID: "pl-r"}); err != nil {
		t.Fatal(err)
	}

	if err := store.DeleteTrackRefs(ctx, "tr-36"); err != nil {
		t.Fatalf("DeleteTrackRefs: %v", err)
	}
	if hist, _ := store.ListHistory(ctx, "u-a", 10, 0); len(hist) != 0 {
		t.Fatalf("expected history cleared, got %+v", hist)
	}
	if favs, _ := store.ListFavorites(ctx, "u-a"); len(favs) != 0 {
		t.Fatalf("expected favorites cleared, got %+v", favs)
	}
	if res, _ := store.GetResume(ctx, "u-a"); res != nil {
		t.Fatalf("expected playback resume cleared, got %+v", res)
	}
	if sres, _ := store.GetSpokenResume(ctx, "u-a", "pl-r"); sres != nil {
		t.Fatalf("expected spoken resume cleared, got %+v", sres)
	}

	// Re-seed under album al-9 and verify DeleteCollectionRefs cascades by album_id too.
	tr2 := ports.TrackSnapshot{TrackID: "tr-99", Title: "Ghost", AlbumID: "al-9", DurationSec: 30}
	if err := store.SaveCollection(ctx, "u-a", ports.SavedCollection{Kind: "album", ID: "al-9", Name: "Ghost Album"}); err != nil {
		t.Fatal(err)
	}
	if _, err := store.RecordPlay(ctx, "u-a", tr2); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveResume(ctx, "u-a", ports.PlaybackResume{Track: tr2, Position: 5}); err != nil {
		t.Fatal(err)
	}
	if err := store.DeleteCollectionRefs(ctx, "album", "al-9"); err != nil {
		t.Fatalf("DeleteCollectionRefs: %v", err)
	}
	if hist, _ := store.ListHistory(ctx, "u-a", 10, 0); len(hist) != 0 {
		t.Fatalf("expected album history cleared, got %+v", hist)
	}
	if res, _ := store.GetResume(ctx, "u-a"); res != nil {
		t.Fatalf("expected album resume cleared, got %+v", res)
	}

	// Verify PurgeAllMediaRefs clears every media reference table atomically.
	tr3 := ports.TrackSnapshot{TrackID: "tr-p", Title: "Purge", AlbumID: "al-p", DurationSec: 20}
	if err := store.AddFavorite(ctx, "u-a", tr3); err != nil {
		t.Fatal(err)
	}
	if _, err := store.RecordPlay(ctx, "u-a", tr3); err != nil {
		t.Fatal(err)
	}
	if err := store.SaveCollection(ctx, "u-a", ports.SavedCollection{Kind: "album", ID: "al-p", Name: "Purge Album"}); err != nil {
		t.Fatal(err)
	}
	if _, err := store.AddPlaylistTrack(ctx, "u-a", "pl-r", "e-2", tr3); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveResume(ctx, "u-a", ports.PlaybackResume{Track: tr3, Position: 3, PlaylistID: "pl-r"}); err != nil {
		t.Fatal(err)
	}
	removed, err := store.PurgeAllMediaRefs(ctx)
	if err != nil {
		t.Fatalf("PurgeAllMediaRefs: %v", err)
	}
	if removed < 5 {
		t.Fatalf("expected at least 5 purged rows, got %d", removed)
	}
	if favs, _ := store.ListFavorites(ctx, "u-a"); len(favs) != 0 {
		t.Fatalf("expected favorites empty after purge, got %+v", favs)
	}
	if hist, _ := store.ListHistory(ctx, "u-a", 10, 0); len(hist) != 0 {
		t.Fatalf("expected history empty after purge, got %+v", hist)
	}
	if res, _ := store.GetResume(ctx, "u-a"); res != nil {
		t.Fatalf("expected resume empty after purge, got %+v", res)
	}
	if sres, _ := store.GetSpokenResume(ctx, "u-a", "pl-r"); sres != nil {
		t.Fatalf("expected spoken resume empty after purge, got %+v", sres)
	}
}
