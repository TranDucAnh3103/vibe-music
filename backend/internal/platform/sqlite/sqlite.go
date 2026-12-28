package sqlite

import (
	"context"
	"database/sql"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"time"

	_ "modernc.org/sqlite" // Pure-Go SQLite driver (CGO_ENABLED=0).
)

// DB encapsulates split Writer(1) and Reader(N) SQLite WAL pools (ADR-0004).
type DB struct {
	Path   string
	Writer *sql.DB
	Reader *sql.DB
}

// Open initializes a WAL-mode SQLite database with hardened split DSNs:
//   - Writer: single connection, _txlock=immediate, cache_size(-8000)
//   - Reader: pooled connections, query_only(ON), cache_size(-4000)
//
// Deliberately omits temp_store(MEMORY) to protect the 512M container budget.
func Open(ctx context.Context, path string, maxReadConns int) (*DB, error) {
	if maxReadConns < 1 {
		maxReadConns = 4
	}
	absPath, err := filepath.Abs(path)
	if err != nil {
		return nil, fmt.Errorf("resolve sqlite path: %w", err)
	}
	if err := os.MkdirAll(filepath.Dir(absPath), 0o750); err != nil {
		return nil, fmt.Errorf("ensure sqlite directory: %w", err)
	}

	writerDSN := fmt.Sprintf(
		"file:%s?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)&_pragma=synchronous(NORMAL)&_pragma=cache_size(-8000)&_txlock=immediate",
		filepath.ToSlash(absPath),
	)
	writer, err := sql.Open("sqlite", writerDSN)
	if err != nil {
		return nil, fmt.Errorf("open sqlite writer: %w", err)
	}
	writer.SetMaxOpenConns(1)
	writer.SetMaxIdleConns(1)
	writer.SetConnMaxLifetime(0)

	if err := writer.PingContext(ctx); err != nil {
		_ = writer.Close()
		return nil, fmt.Errorf("ping sqlite writer: %w", err)
	}

	readerDSN := fmt.Sprintf(
		"file:%s?_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)&_pragma=query_only(ON)&_pragma=cache_size(-4000)",
		filepath.ToSlash(absPath),
	)
	reader, err := sql.Open("sqlite", readerDSN)
	if err != nil {
		_ = writer.Close()
		return nil, fmt.Errorf("open sqlite reader: %w", err)
	}
	reader.SetMaxOpenConns(maxReadConns)
	reader.SetMaxIdleConns(maxReadConns)
	reader.SetConnMaxLifetime(0)

	if err := reader.PingContext(ctx); err != nil {
		_ = reader.Close()
		_ = writer.Close()
		return nil, fmt.Errorf("ping sqlite reader: %w", err)
	}

	return &DB{
		Path:   absPath,
		Writer: writer,
		Reader: reader,
	}, nil
}

// Ping verifies both Writer and Reader pools are responsive.
func (d *DB) Ping(ctx context.Context) error {
	if err := d.Writer.PingContext(ctx); err != nil {
		return fmt.Errorf("writer ping: %w", err)
	}
	if err := d.Reader.PingContext(ctx); err != nil {
		return fmt.Errorf("reader ping: %w", err)
	}
	return nil
}

// Close closes Reader first, runs a bounded PRAGMA wal_checkpoint(TRUNCATE) (2s),
// and then closes Writer (ADR-0004 / ARCH-004).
func (d *DB) Close(ctx context.Context, log *slog.Logger) error {
	readErr := d.Reader.Close()

	ckptCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	if _, err := d.Writer.ExecContext(ckptCtx, "PRAGMA wal_checkpoint(TRUNCATE);"); err != nil && log != nil {
		log.Warn("sqlite shutdown checkpoint incomplete", slog.String("error", err.Error()))
	}

	writeErr := d.Writer.Close()
	if readErr != nil {
		return fmt.Errorf("close reader: %w", readErr)
	}
	if writeErr != nil {
		return fmt.Errorf("close writer: %w", writeErr)
	}
	return nil
}
