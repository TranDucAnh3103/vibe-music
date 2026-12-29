-- +goose Up
ALTER TABLE users ADD COLUMN auth_email TEXT NOT NULL DEFAULT '';

CREATE TABLE email_codes (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK (purpose IN ('login', 'reset')),
    challenge_id TEXT NOT NULL UNIQUE,
    digest BLOB NOT NULL,
    issued_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    credential_version TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (user_id, purpose)
);

-- +goose Down
DROP TABLE email_codes;
ALTER TABLE users DROP COLUMN auth_email;
