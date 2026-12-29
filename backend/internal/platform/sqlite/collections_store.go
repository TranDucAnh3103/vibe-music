package sqlite

import (
	"context"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

func (s *MusicStore) ListCollections(ctx context.Context, userID string) ([]ports.SavedCollection, error) {
	rows, err := s.db.Reader.QueryContext(ctx, `
		SELECT kind, media_id, name, subtitle, cover_art_id
		FROM saved_collections WHERE user_id = ? ORDER BY created_at DESC, media_id
	`, userID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	items := make([]ports.SavedCollection, 0)
	for rows.Next() {
		var item ports.SavedCollection
		if err := rows.Scan(&item.Kind, &item.ID, &item.Name, &item.Subtitle, &item.CoverArtID); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (s *MusicStore) SaveCollection(ctx context.Context, userID string, item ports.SavedCollection) error {
	_, err := s.db.Writer.ExecContext(ctx, `
		INSERT INTO saved_collections (user_id, kind, media_id, name, subtitle, cover_art_id, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (user_id, kind, media_id) DO UPDATE SET
			name = excluded.name, subtitle = excluded.subtitle, cover_art_id = excluded.cover_art_id
	`, userID, item.Kind, item.ID, item.Name, item.Subtitle, item.CoverArtID, formatTS(s.now()))
	return err
}

func (s *MusicStore) RemoveCollection(ctx context.Context, userID, kind, id string) error {
	_, err := s.db.Writer.ExecContext(ctx, "DELETE FROM saved_collections WHERE user_id = ? AND kind = ? AND media_id = ?", userID, kind, id)
	return err
}
