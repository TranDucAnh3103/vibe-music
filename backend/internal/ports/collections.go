package ports

import "context"

type SavedCollection struct {
	Kind       string `json:"kind"`
	ID         string `json:"id"`
	Name       string `json:"name"`
	Subtitle   string `json:"subtitle"`
	CoverArtID string `json:"cover_art_id"`
}

type CollectionStore interface {
	ListCollections(ctx context.Context, userID string) ([]SavedCollection, error)
	SaveCollection(ctx context.Context, userID string, item SavedCollection) error
	RemoveCollection(ctx context.Context, userID, kind, id string) error
}
