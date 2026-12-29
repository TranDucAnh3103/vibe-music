-- +goose Up
ALTER TABLE import_jobs ADD COLUMN album_artist TEXT NOT NULL DEFAULT '';
ALTER TABLE import_jobs ADD COLUMN genre TEXT NOT NULL DEFAULT '';
ALTER TABLE import_jobs ADD COLUMN year INTEGER NOT NULL DEFAULT 0;
ALTER TABLE import_jobs ADD COLUMN track_number INTEGER NOT NULL DEFAULT 0;
ALTER TABLE import_jobs ADD COLUMN cover_path TEXT NOT NULL DEFAULT '';
ALTER TABLE import_jobs ADD COLUMN has_cover INTEGER NOT NULL DEFAULT 0;

-- +goose Down
ALTER TABLE import_jobs DROP COLUMN has_cover;
ALTER TABLE import_jobs DROP COLUMN cover_path;
ALTER TABLE import_jobs DROP COLUMN track_number;
ALTER TABLE import_jobs DROP COLUMN year;
ALTER TABLE import_jobs DROP COLUMN genre;
ALTER TABLE import_jobs DROP COLUMN album_artist;
