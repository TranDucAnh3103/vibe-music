-- +goose Up
CREATE TABLE IF NOT EXISTS import_jobs (
    id            TEXT    PRIMARY KEY,
    user_id       TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    batch_id      TEXT    NOT NULL DEFAULT '',
    source_type   TEXT    NOT NULL,
    source_url    TEXT    NOT NULL DEFAULT '',
    title         TEXT    NOT NULL DEFAULT '',
    artist        TEXT    NOT NULL DEFAULT '',
    album         TEXT    NOT NULL DEFAULT '',
    target_folder TEXT    NOT NULL DEFAULT '',
    status        TEXT    NOT NULL,
    progress      INTEGER NOT NULL DEFAULT 0,
    output_path   TEXT    NOT NULL DEFAULT '',
    error_message TEXT    NOT NULL DEFAULT '',
    created_at    TEXT    NOT NULL,
    updated_at    TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_import_jobs_user_created ON import_jobs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_import_jobs_status_created ON import_jobs (status, created_at ASC);

-- +goose Down
DROP TABLE IF EXISTS import_jobs;
