-- +goose Up
ALTER TABLE playlists ADD COLUMN kind TEXT NOT NULL DEFAULT 'music' CHECK (kind IN ('music', 'audiobook', 'podcast'));
CREATE TABLE spoken_resume (
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
	track_id TEXT NOT NULL,
	position_sec REAL NOT NULL,
	PRIMARY KEY (user_id, playlist_id)
);

-- +goose Down
DROP TABLE spoken_resume;
ALTER TABLE playlists DROP COLUMN kind;
