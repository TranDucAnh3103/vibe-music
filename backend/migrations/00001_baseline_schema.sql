-- +goose Up
-- BaseCore baseline schema ONLY (ADR-0004, ADR-0005 / ARCH-014).
-- Persistent users/sessions tables belong to Phase 3 (00002_auth_users_sessions.sql)
-- alongside persistent Auth HTTP endpoints.
CREATE TABLE IF NOT EXISTS app_meta (
    key        TEXT PRIMARY KEY NOT NULL,
    value      TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT INTO app_meta (key, value)
VALUES ('schema_baseline', 'basecore-v1')
ON CONFLICT(key) DO NOTHING;

-- +goose Down
DROP TABLE IF EXISTS app_meta;
