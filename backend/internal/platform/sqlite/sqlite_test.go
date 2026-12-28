package sqlite

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestOpenEnforcesQueryOnlyOnReaderAndBackupRestore(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "app.db")

	db, err := Open(ctx, dbPath, 4)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	closed := false
	defer func() {
		if !closed {
			_ = db.Close(ctx, nil)
		}
	}()

	if _, err := db.Writer.ExecContext(ctx, "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL)"); err != nil {
		t.Fatalf("create table on writer: %v", err)
	}
	if _, err := db.Writer.ExecContext(ctx, "INSERT INTO notes (body) VALUES (?)", "hello"); err != nil {
		t.Fatalf("insert on writer: %v", err)
	}

	// Reader pool MUST reject writes via PRAGMA query_only(ON).
	if _, err := db.Reader.ExecContext(ctx, "INSERT INTO notes (body) VALUES (?)", "forbidden"); err == nil {
		t.Fatal("expected Reader pool to reject INSERT via query_only(ON)")
	}

	var got string
	if err := db.Reader.QueryRowContext(ctx, "SELECT body FROM notes WHERE id = 1").Scan(&got); err != nil || got != "hello" {
		t.Fatalf("expected hello from reader, got %q err=%v", got, err)
	}

	backupPath := filepath.Join(dir, "backups", "app-snap.db")
	checksum, err := BackupAndVerify(ctx, dbPath, backupPath)
	if err != nil {
		t.Fatalf("BackupAndVerify failed: %v", err)
	}
	if len(checksum) != 64 {
		t.Fatalf("expected 64-char sha256 hex, got %q", checksum)
	}
	sumBytes, err := os.ReadFile(backupPath + ".sha256")
	if err != nil || !strings.HasPrefix(string(sumBytes), checksum) {
		t.Fatalf("checksum file mismatch: %q err=%v", string(sumBytes), err)
	}

	closed = true
	if err := db.Close(ctx, nil); err != nil {
		t.Fatalf("Close failed: %v", err)
	}

	// Simulate restore to a clean directory and verify subsequent read & write succeed.
	restoredPath := filepath.Join(dir, "restored", "app.db")
	if err := os.MkdirAll(filepath.Dir(restoredPath), 0o750); err != nil {
		t.Fatalf("mkdir restored: %v", err)
	}
	data, err := os.ReadFile(backupPath)
	if err != nil {
		t.Fatalf("read backup: %v", err)
	}
	if err := os.WriteFile(restoredPath, data, 0o640); err != nil {
		t.Fatalf("write restored: %v", err)
	}
	restoredDB, err := Open(ctx, restoredPath, 2)
	if err != nil {
		t.Fatalf("open restored db: %v", err)
	}
	defer func() { _ = restoredDB.Close(ctx, nil) }()

	if _, err := restoredDB.Writer.ExecContext(ctx, "INSERT INTO notes (body) VALUES (?)", "after-restore"); err != nil {
		t.Fatalf("write after restore failed: %v", err)
	}
	var count int
	if err := restoredDB.Reader.QueryRowContext(ctx, "SELECT COUNT(*) FROM notes").Scan(&count); err != nil || count != 2 {
		t.Fatalf("expected 2 rows after restore, got %d err=%v", count, err)
	}
}
