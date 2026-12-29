package sqlite

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

const maxPlayHistoryPerUser = 500

// MusicStore implements ports.MusicStore over split SQLite WAL pools.
// Every query and mutation enforces strict user_id ownership (ADR-0005).
type MusicStore struct {
	db  *DB
	now func() time.Time
}

// NewMusicStore creates a SQLite-backed MusicStore.
func NewMusicStore(db *DB) *MusicStore {
	return &MusicStore{
		db:  db,
		now: func() time.Time { return time.Now().UTC() },
	}
}

// ListFavorites returns a user's liked tracks newest-first.
func (s *MusicStore) ListFavorites(ctx context.Context, userID string) ([]ports.FavoriteTrack, error) {
	rows, err := s.db.Reader.QueryContext(ctx, `
		SELECT track_id, title, artist, album, album_id, cover_art_id, duration_sec, created_at
		FROM favorites
		WHERE user_id = ?
		ORDER BY created_at DESC, track_id ASC
	`, userID)
	if err != nil {
		return nil, fmt.Errorf("list favorites: %w", err)
	}
	defer func() { _ = rows.Close() }()

	out := make([]ports.FavoriteTrack, 0)
	for rows.Next() {
		var (
			f       ports.FavoriteTrack
			created string
		)
		if err := rows.Scan(
			&f.TrackID, &f.Title, &f.Artist, &f.Album, &f.AlbumID, &f.CoverArtID, &f.DurationSec, &created,
		); err != nil {
			return nil, fmt.Errorf("scan favorite: %w", err)
		}
		if f.CreatedAt, err = parseTS(created); err != nil {
			return nil, fmt.Errorf("parse favorite created_at: %w", err)
		}
		out = append(out, f)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate favorites: %w", err)
	}
	return out, nil
}

// AddFavorite inserts or updates a liked track for userID.
func (s *MusicStore) AddFavorite(ctx context.Context, userID string, t ports.TrackSnapshot) error {
	now := formatTS(s.now())
	_, err := s.db.Writer.ExecContext(ctx, `
		INSERT INTO favorites (user_id, track_id, title, artist, album, album_id, cover_art_id, duration_sec, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(user_id, track_id) DO UPDATE SET
			title = CASE WHEN excluded.title <> '' THEN excluded.title ELSE favorites.title END,
			artist = CASE WHEN excluded.artist <> '' THEN excluded.artist ELSE favorites.artist END,
			album = CASE WHEN excluded.album <> '' THEN excluded.album ELSE favorites.album END,
			album_id = CASE WHEN excluded.album_id <> '' THEN excluded.album_id ELSE favorites.album_id END,
			cover_art_id = CASE WHEN excluded.cover_art_id <> '' THEN excluded.cover_art_id ELSE favorites.cover_art_id END,
			duration_sec = CASE WHEN excluded.duration_sec > 0 THEN excluded.duration_sec ELSE favorites.duration_sec END
	`, userID, t.TrackID, t.Title, t.Artist, t.Album, t.AlbumID, t.CoverArtID, t.DurationSec, now)
	if err != nil {
		return fmt.Errorf("add favorite: %w", err)
	}
	return nil
}

// RemoveFavorite removes a liked track for userID (idempotent).
func (s *MusicStore) RemoveFavorite(ctx context.Context, userID, trackID string) error {
	_, err := s.db.Writer.ExecContext(ctx, `
		DELETE FROM favorites WHERE user_id = ? AND track_id = ?
	`, userID, trackID)
	if err != nil {
		return fmt.Errorf("remove favorite: %w", err)
	}
	return nil
}

// ClearFavorites removes all liked tracks belonging to userID.
func (s *MusicStore) ClearFavorites(ctx context.Context, userID string) error {
	if _, err := s.db.Writer.ExecContext(ctx, `DELETE FROM favorites WHERE user_id = ?`, userID); err != nil {
		return fmt.Errorf("clear favorites: %w", err)
	}
	return nil
}

// ListPlaylists returns all playlists owned by userID with track count and first track cover art.
func (s *MusicStore) ListPlaylists(ctx context.Context, userID string) ([]ports.Playlist, error) {
	rows, err := s.db.Reader.QueryContext(ctx, `
		SELECT
			p.id, p.name, p.description, p.created_at, p.updated_at, p.kind,
			(SELECT COUNT(1) FROM playlist_tracks pt WHERE pt.playlist_id = p.id) AS track_count,
			COALESCE((SELECT pt.cover_art_id FROM playlist_tracks pt WHERE pt.playlist_id = p.id AND pt.cover_art_id <> '' ORDER BY pt.position ASC LIMIT 1), '') AS cover_art_id
		FROM playlists p
		WHERE p.user_id = ?
		ORDER BY p.updated_at DESC, p.created_at DESC
	`, userID)
	if err != nil {
		return nil, fmt.Errorf("list playlists: %w", err)
	}
	defer func() { _ = rows.Close() }()

	out := make([]ports.Playlist, 0)
	for rows.Next() {
		var (
			p       ports.Playlist
			created string
			updated string
		)
		if err := rows.Scan(&p.ID, &p.Name, &p.Description, &created, &updated, &p.Kind, &p.TrackCount, &p.CoverArtID); err != nil {
			return nil, fmt.Errorf("scan playlist: %w", err)
		}
		if p.CreatedAt, err = parseTS(created); err != nil {
			return nil, fmt.Errorf("parse playlist created_at: %w", err)
		}
		if p.UpdatedAt, err = parseTS(updated); err != nil {
			return nil, fmt.Errorf("parse playlist updated_at: %w", err)
		}
		out = append(out, p)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate playlists: %w", err)
	}
	return out, nil
}

// CreatePlaylist inserts a new playlist owned by userID.
func (s *MusicStore) CreatePlaylist(ctx context.Context, userID, id, name, description string) (*ports.Playlist, error) {
	now := s.now()
	ts := formatTS(now)
	_, err := s.db.Writer.ExecContext(ctx, `
		INSERT INTO playlists (id, user_id, name, description, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?)
	`, id, userID, name, description, ts, ts)
	if err != nil {
		return nil, fmt.Errorf("create playlist: %w", err)
	}
	return &ports.Playlist{
		ID:          id,
		Kind:        "music",
		Name:        name,
		Description: description,
		TrackCount:  0,
		CreatedAt:   now,
		UpdatedAt:   now,
	}, nil
}

// GetPlaylist returns a playlist and its ordered tracks if owned by userID, else ports.ErrNotFound.
func (s *MusicStore) GetPlaylist(ctx context.Context, userID, playlistID string) (*ports.PlaylistDetail, error) {
	var (
		p       ports.Playlist
		created string
		updated string
	)
	err := s.db.Reader.QueryRowContext(ctx, `
		SELECT id, name, description, created_at, updated_at, kind
		FROM playlists
		WHERE id = ? AND user_id = ?
		LIMIT 1
	`, playlistID, userID).Scan(&p.ID, &p.Name, &p.Description, &created, &updated, &p.Kind)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ports.ErrNotFound
		}
		return nil, fmt.Errorf("get playlist: %w", err)
	}
	if p.CreatedAt, err = parseTS(created); err != nil {
		return nil, fmt.Errorf("parse playlist created_at: %w", err)
	}
	if p.UpdatedAt, err = parseTS(updated); err != nil {
		return nil, fmt.Errorf("parse playlist updated_at: %w", err)
	}

	rows, err := s.db.Reader.QueryContext(ctx, `
		SELECT id, position, track_id, title, artist, album, album_id, cover_art_id, duration_sec, added_at
		FROM playlist_tracks
		WHERE playlist_id = ?
		ORDER BY position ASC, added_at ASC
	`, playlistID)
	if err != nil {
		return nil, fmt.Errorf("list playlist tracks: %w", err)
	}
	defer func() { _ = rows.Close() }()

	tracks := make([]ports.PlaylistTrack, 0)
	for rows.Next() {
		var (
			pt    ports.PlaylistTrack
			added string
		)
		if err := rows.Scan(
			&pt.EntryID, &pt.Position, &pt.TrackID, &pt.Title, &pt.Artist, &pt.Album, &pt.AlbumID, &pt.CoverArtID, &pt.DurationSec, &added,
		); err != nil {
			return nil, fmt.Errorf("scan playlist track: %w", err)
		}
		if pt.AddedAt, err = parseTS(added); err != nil {
			return nil, fmt.Errorf("parse playlist track added_at: %w", err)
		}
		if p.CoverArtID == "" && pt.CoverArtID != "" {
			p.CoverArtID = pt.CoverArtID
		}
		tracks = append(tracks, pt)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate playlist tracks: %w", err)
	}
	p.TrackCount = len(tracks)

	return &ports.PlaylistDetail{
		Playlist: p,
		Tracks:   tracks,
	}, nil
}

// UpdatePlaylist updates name and description strictly if owned by userID.
func (s *MusicStore) UpdatePlaylist(ctx context.Context, userID, playlistID, name, description string) (*ports.Playlist, error) {
	now := s.now()
	ts := formatTS(now)
	res, err := s.db.Writer.ExecContext(ctx, `
		UPDATE playlists
		SET name = ?, description = ?, updated_at = ?
		WHERE id = ? AND user_id = ?
	`, name, description, ts, playlistID, userID)
	if err != nil {
		return nil, fmt.Errorf("update playlist: %w", err)
	}
	if affected, aErr := res.RowsAffected(); aErr != nil {
		return nil, fmt.Errorf("update playlist rows affected: %w", aErr)
	} else if affected == 0 {
		return nil, ports.ErrNotFound
	}

	detail, err := s.GetPlaylist(ctx, userID, playlistID)
	if err != nil {
		return nil, err
	}
	p := detail.Playlist
	return &p, nil
}

// DeletePlaylist removes a playlist strictly if owned by userID.
func (s *MusicStore) DeletePlaylist(ctx context.Context, userID, playlistID string) error {
	res, err := s.db.Writer.ExecContext(ctx, `
		DELETE FROM playlists WHERE id = ? AND user_id = ?
	`, playlistID, userID)
	if err != nil {
		return fmt.Errorf("delete playlist: %w", err)
	}
	if affected, aErr := res.RowsAffected(); aErr != nil {
		return fmt.Errorf("delete playlist rows affected: %w", aErr)
	} else if affected == 0 {
		return ports.ErrNotFound
	}
	return nil
}

// AddPlaylistTrack appends a track snapshot to a user-owned playlist atomically.
func (s *MusicStore) AddPlaylistTrack(ctx context.Context, userID, playlistID, entryID string, t ports.TrackSnapshot) (*ports.PlaylistTrack, error) {
	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("begin add playlist track tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var exists int
	if err := tx.QueryRowContext(ctx, `SELECT 1 FROM playlists WHERE id = ? AND user_id = ?`, playlistID, userID).Scan(&exists); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ports.ErrNotFound
		}
		return nil, fmt.Errorf("verify playlist owner: %w", err)
	}

	var nextPos int
	if err := tx.QueryRowContext(ctx, `SELECT COALESCE(MAX(position), -1) + 1 FROM playlist_tracks WHERE playlist_id = ?`, playlistID).Scan(&nextPos); err != nil {
		return nil, fmt.Errorf("compute next track position: %w", err)
	}

	now := s.now()
	ts := formatTS(now)
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO playlist_tracks (id, playlist_id, track_id, position, title, artist, album, album_id, cover_art_id, duration_sec, added_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, entryID, playlistID, t.TrackID, nextPos, t.Title, t.Artist, t.Album, t.AlbumID, t.CoverArtID, t.DurationSec, ts); err != nil {
		return nil, fmt.Errorf("insert playlist track: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE playlists SET updated_at = ? WHERE id = ?`, ts, playlistID); err != nil {
		return nil, fmt.Errorf("touch playlist updated_at: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("commit add playlist track: %w", err)
	}

	return &ports.PlaylistTrack{
		EntryID:       entryID,
		Position:      nextPos,
		TrackSnapshot: t,
		AddedAt:       now,
	}, nil
}

// RemovePlaylistTrack removes an entry from a user-owned playlist and compacts positions.
func (s *MusicStore) RemovePlaylistTrack(ctx context.Context, userID, playlistID, entryID string) error {
	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin remove playlist track tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var exists int
	if err := tx.QueryRowContext(ctx, `SELECT 1 FROM playlists WHERE id = ? AND user_id = ?`, playlistID, userID).Scan(&exists); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ports.ErrNotFound
		}
		return fmt.Errorf("verify playlist owner: %w", err)
	}

	res, err := tx.ExecContext(ctx, `DELETE FROM playlist_tracks WHERE id = ? AND playlist_id = ?`, entryID, playlistID)
	if err != nil {
		return fmt.Errorf("delete playlist track: %w", err)
	}
	if affected, aErr := res.RowsAffected(); aErr != nil {
		return fmt.Errorf("delete playlist track rows affected: %w", aErr)
	} else if affected == 0 {
		return ports.ErrNotFound
	}

	ids, err := listPlaylistTrackIDs(ctx, tx, playlistID, true)
	if err != nil {
		return err
	}

	for i, id := range ids {
		if _, err := tx.ExecContext(ctx, `UPDATE playlist_tracks SET position = ? WHERE id = ? AND playlist_id = ?`, i, id, playlistID); err != nil {
			return fmt.Errorf("compact track position: %w", err)
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE playlists SET updated_at = ? WHERE id = ?`, formatTS(s.now()), playlistID); err != nil {
		return fmt.Errorf("touch playlist updated_at: %w", err)
	}
	return tx.Commit()
}

// ReorderPlaylistTracks updates track positions transactionally after verifying
// every entryID matches the exact set belonging to the user-owned playlist.
func (s *MusicStore) ReorderPlaylistTracks(ctx context.Context, userID, playlistID string, orderedEntryIDs []string) error {
	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin reorder playlist tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var exists int
	if err := tx.QueryRowContext(ctx, `SELECT 1 FROM playlists WHERE id = ? AND user_id = ?`, playlistID, userID).Scan(&exists); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ports.ErrNotFound
		}
		return fmt.Errorf("verify playlist owner: %w", err)
	}

	existingIDs, err := listPlaylistTrackIDs(ctx, tx, playlistID, false)
	if err != nil {
		return err
	}
	existing := make(map[string]struct{}, len(existingIDs))
	for _, id := range existingIDs {
		existing[id] = struct{}{}
	}

	if len(orderedEntryIDs) != len(existing) {
		return fmt.Errorf("entry count mismatch: expected %d, got %d", len(existing), len(orderedEntryIDs))
	}
	seen := make(map[string]struct{}, len(orderedEntryIDs))
	for _, id := range orderedEntryIDs {
		if _, ok := existing[id]; !ok {
			return fmt.Errorf("unknown playlist entry id %q", id)
		}
		if _, dup := seen[id]; dup {
			return fmt.Errorf("duplicate playlist entry id %q", id)
		}
		seen[id] = struct{}{}
	}

	for pos, id := range orderedEntryIDs {
		if _, err := tx.ExecContext(ctx, `UPDATE playlist_tracks SET position = ? WHERE id = ? AND playlist_id = ?`, pos, id, playlistID); err != nil {
			return fmt.Errorf("update track position: %w", err)
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE playlists SET updated_at = ? WHERE id = ?`, formatTS(s.now()), playlistID); err != nil {
		return fmt.Errorf("touch playlist updated_at: %w", err)
	}
	return tx.Commit()
}

// ListHistory returns the caller's most recent played tracks.
func (s *MusicStore) ListHistory(ctx context.Context, userID string, limit, offset int) ([]ports.HistoryEntry, error) {
	if limit < 1 || limit > 100 {
		limit = 30
	}
	rows, err := s.db.Reader.QueryContext(ctx, `
		SELECT id, track_id, title, artist, album, album_id, cover_art_id, duration_sec, played_at
		FROM play_history
		WHERE user_id = ?
		ORDER BY played_at DESC, id DESC
		LIMIT ? OFFSET ?
	`, userID, limit, max(0, offset))
	if err != nil {
		return nil, fmt.Errorf("list play history: %w", err)
	}
	defer func() { _ = rows.Close() }()

	out := make([]ports.HistoryEntry, 0)
	for rows.Next() {
		var (
			h      ports.HistoryEntry
			played string
		)
		if err := rows.Scan(
			&h.ID, &h.TrackID, &h.Title, &h.Artist, &h.Album, &h.AlbumID, &h.CoverArtID, &h.DurationSec, &played,
		); err != nil {
			return nil, fmt.Errorf("scan play history: %w", err)
		}
		if h.PlayedAt, err = parseTS(played); err != nil {
			return nil, fmt.Errorf("parse played_at: %w", err)
		}
		out = append(out, h)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate play history: %w", err)
	}
	return out, nil
}

// RecordPlay upserts one listening history row per (user_id, track_id), updating played_at
// to move replayed tracks to the top without creating duplicates, and trims beyond maxPlayHistoryPerUser.
func (s *MusicStore) RecordPlay(ctx context.Context, userID string, t ports.TrackSnapshot) (*ports.HistoryEntry, error) {
	now := s.now()
	ts := formatTS(now)

	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("begin record play tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var (
		id     int64
		merged = t
	)
	if err := tx.QueryRowContext(ctx, `
		INSERT INTO play_history (user_id, track_id, title, artist, album, album_id, cover_art_id, duration_sec, played_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(user_id, track_id) DO UPDATE SET
			title = CASE WHEN excluded.title <> '' THEN excluded.title ELSE play_history.title END,
			artist = CASE WHEN excluded.artist <> '' THEN excluded.artist ELSE play_history.artist END,
			album = CASE WHEN excluded.album <> '' THEN excluded.album ELSE play_history.album END,
			album_id = CASE WHEN excluded.album_id <> '' THEN excluded.album_id ELSE play_history.album_id END,
			cover_art_id = CASE WHEN excluded.cover_art_id <> '' THEN excluded.cover_art_id ELSE play_history.cover_art_id END,
			duration_sec = CASE WHEN excluded.duration_sec > 0 THEN excluded.duration_sec ELSE play_history.duration_sec END,
			played_at = excluded.played_at
		RETURNING id, title, artist, album, album_id, cover_art_id, duration_sec
	`, userID, t.TrackID, t.Title, t.Artist, t.Album, t.AlbumID, t.CoverArtID, t.DurationSec, ts).Scan(
		&id, &merged.Title, &merged.Artist, &merged.Album, &merged.AlbumID, &merged.CoverArtID, &merged.DurationSec,
	); err != nil {
		return nil, fmt.Errorf("upsert play history: %w", err)
	}

	if _, err := tx.ExecContext(ctx, `
		DELETE FROM play_history
		WHERE user_id = ? AND id NOT IN (
			SELECT id FROM play_history
			WHERE user_id = ?
			ORDER BY played_at DESC, id DESC
			LIMIT ?
		)
	`, userID, userID, maxPlayHistoryPerUser); err != nil {
		return nil, fmt.Errorf("trim play history: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("commit record play: %w", err)
	}
	return &ports.HistoryEntry{
		ID:            id,
		TrackSnapshot: merged,
		PlayedAt:      now,
	}, nil
}

// DeleteHistoryEntry deletes a single play history entry strictly owned by userID.
func (s *MusicStore) DeleteHistoryEntry(ctx context.Context, userID string, id int64) error {
	res, err := s.db.Writer.ExecContext(ctx, `DELETE FROM play_history WHERE id = ? AND user_id = ?`, id, userID)
	if err != nil {
		return fmt.Errorf("delete history entry: %w", err)
	}
	if affected, aErr := res.RowsAffected(); aErr == nil && affected == 0 {
		return ports.ErrNotFound
	}
	return nil
}

// ClearHistory removes all listening history entries belonging to userID.
func (s *MusicStore) ClearHistory(ctx context.Context, userID string) error {
	if _, err := s.db.Writer.ExecContext(ctx, `DELETE FROM play_history WHERE user_id = ?`, userID); err != nil {
		return fmt.Errorf("clear history: %w", err)
	}
	return nil
}

// SyncTrackSnapshot updates cached title/artist/album snapshots across user tables after track edits.
func (s *MusicStore) SyncTrackSnapshot(ctx context.Context, trackID, title, artist, album string) error {
	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin sync track snapshot tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	for _, table := range []string{"favorites", "playlist_tracks", "play_history"} {
		query := fmt.Sprintf(`
			UPDATE %s
			SET title = CASE WHEN ? <> '' THEN ? ELSE title END,
			    artist = CASE WHEN ? <> '' THEN ? ELSE artist END,
			    album = CASE WHEN ? <> '' THEN ? ELSE album END
			WHERE track_id = ?`, table)
		if _, err := tx.ExecContext(ctx, query, title, title, artist, artist, album, album, trackID); err != nil {
			return fmt.Errorf("sync %s snapshot: %w", table, err)
		}
	}
	return tx.Commit()
}

// DeleteTrackRefs removes references to a deleted library track across favorites,
// playlists, play history, spoken resume, and cross-device playback resume.
func (s *MusicStore) DeleteTrackRefs(ctx context.Context, trackID string) error {
	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin delete track refs tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.ExecContext(ctx, `DELETE FROM favorites WHERE track_id = ?`, trackID); err != nil {
		return fmt.Errorf("delete favorites track refs: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM play_history WHERE track_id = ?`, trackID); err != nil {
		return fmt.Errorf("delete history track refs: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM spoken_resume WHERE track_id = ?`, trackID); err != nil {
		return fmt.Errorf("delete spoken resume track refs: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM playback_resume WHERE json_extract(snapshot, '$.track_id') = ?`, trackID); err != nil {
		return fmt.Errorf("delete playback resume track refs: %w", err)
	}
	affectedPlaylists, err := listAffectedPlaylistIDs(ctx, tx, trackID)
	if err != nil {
		return err
	}

	if _, err := tx.ExecContext(ctx, `DELETE FROM playlist_tracks WHERE track_id = ?`, trackID); err != nil {
		return fmt.Errorf("delete playlist track refs: %w", err)
	}
	if err := compactPlaylists(ctx, tx, affectedPlaylists); err != nil {
		return err
	}
	return tx.Commit()
}

func compactPlaylists(ctx context.Context, tx *sql.Tx, playlistIDs []string) error {
	for _, pid := range playlistIDs {
		ids, lErr := listPlaylistTrackIDs(ctx, tx, pid, true)
		if lErr != nil {
			return lErr
		}
		for pos, eid := range ids {
			if _, uErr := tx.ExecContext(ctx, `UPDATE playlist_tracks SET position = ? WHERE id = ? AND playlist_id = ?`, pos, eid, pid); uErr != nil {
				return fmt.Errorf("compact playlist after delete: %w", uErr)
			}
		}
	}
	return nil
}

func listAffectedPlaylistIDsByAlbum(ctx context.Context, tx *sql.Tx, albumID string) ([]string, error) {
	pRows, err := tx.QueryContext(ctx, `SELECT DISTINCT playlist_id FROM playlist_tracks WHERE album_id = ?`, albumID)
	if err != nil {
		return nil, fmt.Errorf("find affected playlists by album: %w", err)
	}
	defer func() { _ = pRows.Close() }()

	var affected []string
	for pRows.Next() {
		var pid string
		if err := pRows.Scan(&pid); err != nil {
			return nil, fmt.Errorf("scan affected playlist by album: %w", err)
		}
		affected = append(affected, pid)
	}
	if err := pRows.Err(); err != nil {
		return nil, fmt.Errorf("iterate affected playlists by album: %w", err)
	}
	return affected, nil
}

func listAffectedPlaylistIDs(ctx context.Context, tx *sql.Tx, trackID string) ([]string, error) {
	pRows, err := tx.QueryContext(ctx, `SELECT DISTINCT playlist_id FROM playlist_tracks WHERE track_id = ?`, trackID)
	if err != nil {
		return nil, fmt.Errorf("find affected playlists: %w", err)
	}
	defer func() { _ = pRows.Close() }()

	var affected []string
	for pRows.Next() {
		var pid string
		if err := pRows.Scan(&pid); err != nil {
			return nil, fmt.Errorf("scan affected playlist: %w", err)
		}
		affected = append(affected, pid)
	}
	if err := pRows.Err(); err != nil {
		return nil, fmt.Errorf("iterate affected playlists: %w", err)
	}
	return affected, nil
}

// DeleteCollectionRefs removes stale saved album/artist rows after library deletion.
// For albums, it also purges any remaining orphaned track snapshots sharing album_id.
func (s *MusicStore) DeleteCollectionRefs(ctx context.Context, kind, mediaID string) error {
	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin delete collection refs tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.ExecContext(ctx, `DELETE FROM saved_collections WHERE kind = ? AND media_id = ?`, kind, mediaID); err != nil {
		return fmt.Errorf("delete collection refs: %w", err)
	}
	if kind == "album" {
		if _, err := tx.ExecContext(ctx, `DELETE FROM favorites WHERE album_id = ?`, mediaID); err != nil {
			return fmt.Errorf("delete favorites album refs: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM play_history WHERE album_id = ?`, mediaID); err != nil {
			return fmt.Errorf("delete history album refs: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM playback_resume WHERE json_extract(snapshot, '$.album_id') = ?`, mediaID); err != nil {
			return fmt.Errorf("delete playback resume album refs: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `
			DELETE FROM spoken_resume
			WHERE track_id IN (SELECT track_id FROM playlist_tracks WHERE album_id = ?)
		`, mediaID); err != nil {
			return fmt.Errorf("delete spoken resume album refs: %w", err)
		}
		affected, err := listAffectedPlaylistIDsByAlbum(ctx, tx, mediaID)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM playlist_tracks WHERE album_id = ?`, mediaID); err != nil {
			return fmt.Errorf("delete playlist album refs: %w", err)
		}
		if err := compactPlaylists(ctx, tx, affected); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// PurgeAllMediaRefs deletes all track, album, artist, history, resume, and saved
// references across user media tables inside one atomic transaction. User accounts,
// sessions, and empty playlist containers are preserved.
func (s *MusicStore) PurgeAllMediaRefs(ctx context.Context) (int64, error) {
	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("begin purge media refs tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	tables := []string{
		"favorites",
		"playlist_tracks",
		"play_history",
		"saved_collections",
		"playback_resume",
		"spoken_resume",
	}
	var total int64
	for _, table := range tables {
		res, execErr := tx.ExecContext(ctx, fmt.Sprintf(`DELETE FROM %s`, table))
		if execErr != nil {
			return 0, fmt.Errorf("purge %s: %w", table, execErr)
		}
		if affected, aErr := res.RowsAffected(); aErr == nil {
			total += affected
		}
	}
	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("commit purge media refs tx: %w", err)
	}
	return total, nil
}

func listPlaylistTrackIDs(ctx context.Context, tx *sql.Tx, playlistID string, ordered bool) ([]string, error) {
	query := `SELECT id FROM playlist_tracks WHERE playlist_id = ?`
	if ordered {
		query += ` ORDER BY position ASC, added_at ASC`
	}
	rows, err := tx.QueryContext(ctx, query, playlistID)
	if err != nil {
		return nil, fmt.Errorf("list playlist track ids: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("scan playlist track id: %w", err)
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate playlist track ids: %w", err)
	}
	return ids, nil
}
