-- +goose Up
CREATE TABLE IF NOT EXISTS favorites (
    user_id      TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    track_id     TEXT    NOT NULL,
    title        TEXT    NOT NULL DEFAULT '',
    artist       TEXT    NOT NULL DEFAULT '',
    album        TEXT    NOT NULL DEFAULT '',
    album_id     TEXT    NOT NULL DEFAULT '',
    cover_art_id TEXT    NOT NULL DEFAULT '',
    duration_sec INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT    NOT NULL,
    PRIMARY KEY (user_id, track_id)
);

CREATE INDEX IF NOT EXISTS idx_favorites_user_created ON favorites (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS playlists (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_playlists_user_updated ON playlists (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS playlist_tracks (
    id           TEXT    PRIMARY KEY,
    playlist_id  TEXT    NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    track_id     TEXT    NOT NULL,
    position     INTEGER NOT NULL,
    title        TEXT    NOT NULL DEFAULT '',
    artist       TEXT    NOT NULL DEFAULT '',
    album        TEXT    NOT NULL DEFAULT '',
    album_id     TEXT    NOT NULL DEFAULT '',
    cover_art_id TEXT    NOT NULL DEFAULT '',
    duration_sec INTEGER NOT NULL DEFAULT 0,
    added_at     TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_playlist_tracks_playlist_pos ON playlist_tracks (playlist_id, position ASC);

CREATE TABLE IF NOT EXISTS play_history (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    track_id     TEXT    NOT NULL,
    title        TEXT    NOT NULL DEFAULT '',
    artist       TEXT    NOT NULL DEFAULT '',
    album        TEXT    NOT NULL DEFAULT '',
    album_id     TEXT    NOT NULL DEFAULT '',
    cover_art_id TEXT    NOT NULL DEFAULT '',
    duration_sec INTEGER NOT NULL DEFAULT 0,
    played_at    TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_play_history_user_played ON play_history (user_id, played_at DESC, id DESC);

-- +goose Down
DROP TABLE IF EXISTS play_history;
DROP TABLE IF EXISTS playlist_tracks;
DROP TABLE IF EXISTS playlists;
DROP TABLE IF EXISTS favorites;
