-- +goose Up
CREATE TABLE registration_codes (
    email TEXT PRIMARY KEY COLLATE NOCASE,
    challenge_id TEXT NOT NULL UNIQUE,
    digest BLOB NOT NULL,
    issued_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT NOT NULL DEFAULT ''
);

-- +goose Down
DROP TABLE registration_codes;
