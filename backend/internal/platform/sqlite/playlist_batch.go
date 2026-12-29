package sqlite

import (
	"context"
	"database/sql"
	"errors"
	"slices"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

func (s *MusicStore) ApplyPlaylistTrackChanges(ctx context.Context, userID, playlistID string, changes ports.PlaylistTrackChanges) error {
	return s.applyPlaylistTrackChanges(ctx, userID, playlistID, changes, false, nil)
}

func (s *MusicStore) ApplySharedPlaylistTrackChanges(ctx context.Context, userID, playlistID string, changes ports.PlaylistTrackChanges, canRead func(string) bool) error {
	return s.applyPlaylistTrackChanges(ctx, userID, playlistID, changes, true, canRead)
}

func (s *MusicStore) applyPlaylistTrackChanges(ctx context.Context, userID, playlistID string, changes ports.PlaylistTrackChanges, shared bool, canRead func(string) bool) error {
	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var updatedAt string
	access := "SELECT updated_at FROM playlists WHERE id = ? AND user_id = ?"
	if shared {
		access = `SELECT p.updated_at FROM playlists p
			JOIN playlist_shares ps ON ps.playlist_id = p.id
			JOIN users owner ON owner.id = p.user_id
			WHERE p.id = ? AND ps.recipient_id = ? AND ps.can_edit = 1 AND owner.disabled_at IS NULL`
	}
	err = tx.QueryRowContext(ctx, access, playlistID, userID).Scan(&updatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return ports.ErrNotFound
	}
	if err != nil {
		return err
	}
	if updatedAt != changes.Version {
		return ports.ErrPlaylistChanged
	}
	for _, entryID := range changes.Remove {
		if canRead != nil {
			var trackID string
			err := tx.QueryRowContext(ctx, "SELECT track_id FROM playlist_tracks WHERE playlist_id = ? AND id = ?", playlistID, entryID).Scan(&trackID)
			if errors.Is(err, sql.ErrNoRows) {
				return ports.ErrPlaylistChanged
			}
			if err != nil {
				return err
			}
			if !canRead(trackID) {
				return ports.ErrNotFound
			}
		}
		result, err := tx.ExecContext(ctx, "DELETE FROM playlist_tracks WHERE playlist_id = ? AND id = ?", playlistID, entryID)
		if err != nil {
			return err
		}
		count, err := result.RowsAffected()
		if err != nil {
			return err
		}
		if count != 1 {
			return ports.ErrPlaylistChanged
		}
	}
	ids, err := listPlaylistTrackIDs(ctx, tx, playlistID, true)
	if err != nil {
		return err
	}
	now := formatTS(s.now())
	for _, track := range changes.Insert {
		if canRead != nil && !canRead(track.TrackID) {
			return ports.ErrNotFound
		}
		pos := track.Position
		if pos < 0 || pos > len(ids) {
			pos = len(ids)
		}
		ids = slices.Insert(ids, pos, track.EntryID)
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO playlist_tracks (id, playlist_id, track_id, position, title, artist, album, album_id, cover_art_id, duration_sec, added_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		`, track.EntryID, playlistID, track.TrackID, pos, track.Title, track.Artist, track.Album, track.AlbumID, track.CoverArtID, track.DurationSec, now); err != nil {
			return err
		}
	}
	for position, id := range ids {
		if _, err := tx.ExecContext(ctx, "UPDATE playlist_tracks SET position = ? WHERE id = ? AND playlist_id = ?", position, id, playlistID); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, "UPDATE playlists SET updated_at = ? WHERE id = ?", now, playlistID); err != nil {
		return err
	}
	return tx.Commit()
}
