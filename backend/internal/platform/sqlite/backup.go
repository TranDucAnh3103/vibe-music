package sqlite

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// BackupAndVerify creates a consistent, defragmented single-file snapshot of sourcePath
// at destPath using SQLite VACUUM INTO (pure-Go modernc.org/sqlite, UID 65532-safe per G-001).
// It runs PRAGMA integrity_check on the temp snapshot, fsyncs, atomically renames it to
// destPath, and writes a sibling "<destPath>.sha256" checksum file.
func BackupAndVerify(ctx context.Context, sourcePath, destPath string) (string, error) {
	if strings.TrimSpace(sourcePath) == "" || strings.TrimSpace(destPath) == "" {
		return "", errors.New("source and destination paths are required")
	}
	absSrc, err := filepath.Abs(sourcePath)
	if err != nil {
		return "", fmt.Errorf("resolve source path: %w", err)
	}
	absDest, err := filepath.Abs(destPath)
	if err != nil {
		return "", fmt.Errorf("resolve destination path: %w", err)
	}
	if err := os.MkdirAll(filepath.Dir(absDest), 0o750); err != nil {
		return "", fmt.Errorf("ensure backup directory: %w", err)
	}

	tmpPath := absDest + ".tmp"
	_ = os.Remove(tmpPath)

	// NOTE: SQLite rejects `VACUUM INTO` if `PRAGMA query_only(ON)` is enabled on the
	// source connection, even though the write targets tmpPath (not sourcePath).
	srcDSN := fmt.Sprintf("file:%s?_pragma=busy_timeout(5000)", filepath.ToSlash(absSrc))
	srcDB, err := sql.Open("sqlite", srcDSN)
	if err != nil {
		return "", fmt.Errorf("open source sqlite: %w", err)
	}
	defer func() { _ = srcDB.Close() }()
	srcDB.SetMaxOpenConns(1)

	if _, err := srcDB.ExecContext(ctx, "VACUUM INTO ?", tmpPath); err != nil {
		_ = os.Remove(tmpPath)
		return "", fmt.Errorf("vacuum into snapshot: %w", err)
	}

	if err := IntegrityCheck(ctx, tmpPath); err != nil {
		_ = os.Remove(tmpPath)
		return "", fmt.Errorf("snapshot integrity check failed: %w", err)
	}

	if err := syncFile(tmpPath); err != nil {
		_ = os.Remove(tmpPath)
		return "", fmt.Errorf("fsync snapshot: %w", err)
	}

	if err := os.Rename(tmpPath, absDest); err != nil {
		_ = os.Remove(tmpPath)
		return "", fmt.Errorf("atomic finalize snapshot: %w", err)
	}

	checksum, err := fileSHA256(absDest)
	if err != nil {
		return "", fmt.Errorf("hash snapshot: %w", err)
	}
	if err := os.WriteFile(absDest+".sha256", []byte(fmt.Sprintf("%s  %s\n", checksum, filepath.Base(absDest))), 0o640); err != nil {
		return "", fmt.Errorf("write checksum file: %w", err)
	}

	return checksum, nil
}

// IntegrityCheck opens dbPath read-only and verifies PRAGMA integrity_check == "ok".
func IntegrityCheck(ctx context.Context, dbPath string) error {
	absPath, err := filepath.Abs(dbPath)
	if err != nil {
		return fmt.Errorf("resolve db path: %w", err)
	}
	dsn := fmt.Sprintf("file:%s?_pragma=busy_timeout(5000)&_pragma=query_only(ON)", filepath.ToSlash(absPath))
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return fmt.Errorf("open db for integrity check: %w", err)
	}
	defer func() { _ = db.Close() }()
	db.SetMaxOpenConns(1)

	var result string
	if err := db.QueryRowContext(ctx, "PRAGMA integrity_check;").Scan(&result); err != nil {
		return fmt.Errorf("run integrity_check: %w", err)
	}
	if strings.ToLower(strings.TrimSpace(result)) != "ok" {
		return fmt.Errorf("integrity_check returned %q", result)
	}
	return nil
}

func syncFile(path string) error {
	// Open O_RDWR because Windows FlushFileBuffers requires write access on the handle.
	f, err := os.OpenFile(path, os.O_RDWR, 0)
	if err != nil {
		return err
	}
	syncErr := f.Sync()
	closeErr := f.Close()
	if syncErr != nil {
		return syncErr
	}
	return closeErr
}

func fileSHA256(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer func() { _ = f.Close() }()

	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}
