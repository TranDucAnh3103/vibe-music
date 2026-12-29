-- +goose Up
CREATE TABLE playback_resume (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    version INTEGER NOT NULL CHECK (version > 0),
    updated_at TEXT NOT NULL,
    snapshot TEXT NOT NULL,
    position_sec REAL NOT NULL CHECK (position_sec >= 0)
);

-- +goose Down
DROP TABLE playback_resume;
