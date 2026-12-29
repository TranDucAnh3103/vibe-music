-- +goose Up
CREATE TABLE playlist_shares (
    playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (playlist_id, recipient_id)
);

CREATE INDEX idx_playlist_shares_recipient ON playlist_shares(recipient_id);

-- +goose Down
DROP TABLE playlist_shares;
