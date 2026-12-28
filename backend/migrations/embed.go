package migrations

import "embed"

// FS holds all embedded SQL migration files for goose.
//
//go:embed *.sql
var FS embed.FS
