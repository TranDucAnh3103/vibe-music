-- +goose Up
CREATE TABLE import_archive (
    id TEXT PRIMARY KEY,
    source_url TEXT NOT NULL,
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    album TEXT NOT NULL,
    output_path TEXT NOT NULL
);
CREATE INDEX idx_import_archive_output_path ON import_archive(output_path);

-- +goose StatementBegin
CREATE TRIGGER archive_finished_import BEFORE DELETE ON import_jobs
WHEN OLD.status = 'completed' AND OLD.output_path <> ''
BEGIN
    INSERT OR REPLACE INTO import_archive (id, source_url, title, artist, album, output_path)
    VALUES (OLD.id, OLD.source_url, OLD.title, OLD.artist, OLD.album, OLD.output_path);
END;
-- +goose StatementEnd

-- +goose Down
DROP TRIGGER archive_finished_import;
DROP TABLE import_archive;
