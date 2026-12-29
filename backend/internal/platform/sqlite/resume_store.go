package sqlite

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

func (s *MusicStore) GetResume(ctx context.Context, userID string) (*ports.PlaybackResume, error) {
	var resume ports.PlaybackResume
	var updatedAt, snapshot string
	err := s.db.Reader.QueryRowContext(ctx, `
		SELECT version, updated_at, snapshot, position_sec FROM playback_resume WHERE user_id = ?
	`, userID).Scan(&resume.Version, &updatedAt, &snapshot, &resume.Position)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	resume.UpdatedAt, err = parseTS(updatedAt)
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal([]byte(snapshot), &resume.Track); err != nil {
		return nil, err
	}
	return &resume, nil
}

func (s *MusicStore) SaveResume(ctx context.Context, userID string, resume ports.PlaybackResume) (*ports.PlaybackResume, error) {
	snapshot, err := json.Marshal(resume.Track)
	if err != nil {
		return nil, err
	}
	now := s.now()
	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	var result sql.Result
	if resume.Version == 0 {
		result, err = tx.ExecContext(ctx, `
			INSERT INTO playback_resume (user_id, version, updated_at, snapshot, position_sec)
			VALUES (?, 1, ?, ?, ?) ON CONFLICT (user_id) DO NOTHING
		`, userID, formatTS(now), string(snapshot), resume.Position)
	} else {
		result, err = tx.ExecContext(ctx, `
			UPDATE playback_resume SET version = version + 1, updated_at = ?, snapshot = ?, position_sec = ?
			WHERE user_id = ? AND version = ?
		`, formatTS(now), string(snapshot), resume.Position, userID, resume.Version)
	}
	if err != nil {
		return nil, err
	}
	count, err := result.RowsAffected()
	if err != nil {
		return nil, err
	}
	if count != 1 {
		return nil, ports.ErrResumeConflict
	}
	if resume.PlaylistID != "" {
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO spoken_resume (user_id, playlist_id, track_id, position_sec)
			SELECT p.user_id, p.id, pt.track_id, ? FROM playlists p
			JOIN playlist_tracks pt ON pt.playlist_id = p.id
			WHERE p.user_id = ? AND p.id = ? AND p.kind <> 'music' AND pt.track_id = ?
			LIMIT 1
			ON CONFLICT (user_id, playlist_id) DO UPDATE SET
				track_id = excluded.track_id, position_sec = excluded.position_sec
		`, resume.Position, userID, resume.PlaylistID, resume.Track.TrackID); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	resume.Version++
	resume.UpdatedAt = now
	return &resume, nil
}

func (s *MusicStore) SetPlaylistKind(ctx context.Context, userID, id, kind string) error {
	res, err := s.db.Writer.ExecContext(ctx, `
		UPDATE playlists SET kind = ?, updated_at = ? WHERE id = ? AND user_id = ?
	`, kind, formatTS(s.now()), id, userID)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err == nil && n != 1 {
		return ports.ErrNotFound
	}
	return err
}

func (s *MusicStore) GetSpokenResume(ctx context.Context, userID, id string) (*ports.PlaybackResume, error) {
	var data ports.PlaybackResume
	err := s.db.Reader.QueryRowContext(ctx, `
		SELECT s.track_id, s.position_sec FROM spoken_resume s JOIN playlists p ON p.id = s.playlist_id
		WHERE s.user_id = ? AND s.playlist_id = ? AND p.kind <> 'music'
		  AND EXISTS (SELECT 1 FROM playlist_tracks pt WHERE pt.playlist_id = p.id AND pt.track_id = s.track_id)
	`, userID, id).Scan(&data.Track.TrackID, &data.Position)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &data, nil
}
