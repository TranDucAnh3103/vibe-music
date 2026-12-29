-- +goose Up
ALTER TABLE playlist_shares ADD COLUMN can_edit INTEGER NOT NULL DEFAULT 0 CHECK (can_edit IN (0, 1));

-- +goose Down
ALTER TABLE playlist_shares DROP COLUMN can_edit;
