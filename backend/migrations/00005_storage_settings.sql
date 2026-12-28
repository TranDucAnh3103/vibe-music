-- +goose Up
-- Admin-configurable shared VPS storage root & quota policy (default 10 GiB = 10737418240 bytes).
CREATE TABLE IF NOT EXISTS storage_settings (
    id               INTEGER PRIMARY KEY CHECK (id = 1),
    vps_root_path    TEXT    NOT NULL DEFAULT '/srv/vibe-music',
    import_subpath   TEXT    NOT NULL DEFAULT 'imports',
    quota_bytes      INTEGER NOT NULL DEFAULT 10737418240 CHECK (quota_bytes >= 1073741824),
    max_upload_bytes INTEGER NOT NULL DEFAULT 67108864 CHECK (max_upload_bytes >= 1048576),
    updated_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- +goose Down
DROP TABLE IF EXISTS storage_settings;
