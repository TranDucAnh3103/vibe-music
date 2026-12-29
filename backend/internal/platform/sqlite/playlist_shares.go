package sqlite

import (
	"context"
	"database/sql"
	"errors"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

func (s *MusicStore) ListPlaylistShares(ctx context.Context, owner, playlist string) ([]ports.PlaylistShare, error) {
	rows, err := s.db.Reader.QueryContext(ctx, `
		SELECT u.id, u.username, ps.can_edit FROM playlist_shares ps
		JOIN playlists p ON p.id = ps.playlist_id JOIN users u ON u.id = ps.recipient_id
		WHERE p.id = ? AND p.user_id = ? ORDER BY u.username
	`, playlist, owner)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	items := make([]ports.PlaylistShare, 0)
	for rows.Next() {
		var item ports.PlaylistShare
		if err := rows.Scan(&item.ID, &item.Username, &item.CanEdit); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (s *MusicStore) SharePlaylist(ctx context.Context, owner, playlist, username string, canEdit bool) error {
	result, err := s.db.Writer.ExecContext(ctx, `
		INSERT INTO playlist_shares (playlist_id, recipient_id, can_edit)
		SELECT p.id, u.id, ? FROM playlists p JOIN users u ON u.username = ? COLLATE NOCASE
		WHERE p.id = ? AND p.user_id = ? AND u.id <> p.user_id AND u.disabled_at IS NULL
		ON CONFLICT (playlist_id, recipient_id) DO UPDATE SET can_edit = excluded.can_edit
	`, canEdit, username, playlist, owner)
	if err != nil {
		return err
	}
	count, err := result.RowsAffected()
	if err == nil && count != 1 {
		return ports.ErrNotFound
	}
	return err
}

func (s *MusicStore) UnsharePlaylist(ctx context.Context, owner, playlist, recipient string) error {
	_, err := s.db.Writer.ExecContext(ctx, `
		DELETE FROM playlist_shares WHERE playlist_id = ? AND recipient_id = ?
		AND EXISTS (SELECT 1 FROM playlists p WHERE p.id = playlist_shares.playlist_id AND p.user_id = ?)
	`, playlist, recipient, owner)
	return err
}

func (s *MusicStore) ListSharedPlaylists(ctx context.Context, recipient string) ([]ports.SharedPlaylist, error) {
	rows, err := s.db.Reader.QueryContext(ctx, `
		SELECT
			p.id, p.name, u.username, ps.can_edit,
			(SELECT COUNT(1) FROM playlist_tracks pt WHERE pt.playlist_id = p.id) AS track_count,
			COALESCE((SELECT pt.cover_art_id FROM playlist_tracks pt WHERE pt.playlist_id = p.id AND pt.cover_art_id <> '' ORDER BY pt.position ASC LIMIT 1), '') AS cover_art_id
		FROM playlist_shares ps
		JOIN playlists p ON p.id = ps.playlist_id JOIN users u ON u.id = p.user_id
		WHERE ps.recipient_id = ? AND u.disabled_at IS NULL ORDER BY p.name, p.id
	`, recipient)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	items := make([]ports.SharedPlaylist, 0)
	for rows.Next() {
		var item ports.SharedPlaylist
		if err := rows.Scan(&item.ID, &item.Name, &item.Owner, &item.CanEdit, &item.TrackCount, &item.CoverArtID); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (s *MusicStore) GetSharedPlaylist(ctx context.Context, recipient, playlist string) (*ports.SharedPlaylistDetail, error) {
	var owner string
	var canEdit bool
	err := s.db.Reader.QueryRowContext(ctx, `
		SELECT p.user_id, ps.can_edit FROM playlist_shares ps
		JOIN playlists p ON p.id = ps.playlist_id JOIN users u ON u.id = p.user_id
		WHERE ps.recipient_id = ? AND p.id = ? AND u.disabled_at IS NULL
	`, recipient, playlist).Scan(&owner, &canEdit)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ports.ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	detail, err := s.GetPlaylist(ctx, owner, playlist)
	if err != nil {
		return nil, err
	}
	return &ports.SharedPlaylistDetail{PlaylistDetail: detail, CanEdit: canEdit}, nil
}
