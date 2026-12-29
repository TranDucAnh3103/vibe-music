-- +goose Up
CREATE TABLE saved_collections (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('album', 'artist')),
    media_id TEXT NOT NULL,
    name TEXT NOT NULL,
    subtitle TEXT NOT NULL,
    cover_art_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, kind, media_id)
);
CREATE INDEX idx_saved_collections_recency ON saved_collections(user_id, created_at DESC);

-- +goose Down
DROP TABLE saved_collections;
