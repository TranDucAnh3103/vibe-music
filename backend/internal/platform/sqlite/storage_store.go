package sqlite

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

// StorageStore implements ports.StorageSettingsStore over split SQLite WAL pools.
type StorageStore struct {
	db  *DB
	now func() time.Time
}

// NewStorageStore constructs a SQLite-backed StorageStore.
func NewStorageStore(db *DB) *StorageStore {
	return &StorageStore{
		db:  db,
		now: func() time.Time { return time.Now().UTC() },
	}
}

// GetStorageSettings returns the singleton admin storage policy row, or ports.ErrNotFound if unset.
func (s *StorageStore) GetStorageSettings(ctx context.Context) (*ports.StorageSettings, error) {
	var (
		st      ports.StorageSettings
		updated string
	)
	err := s.db.Reader.QueryRowContext(ctx, `
		SELECT vps_root_path, import_subpath, quota_bytes, max_upload_bytes, updated_at
		FROM storage_settings
		WHERE id = 1
		LIMIT 1
	`).Scan(&st.VPSRootPath, &st.ImportSubpath, &st.QuotaBytes, &st.MaxUploadBytes, &updated)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ports.ErrNotFound
		}
		return nil, fmt.Errorf("get storage settings: %w", err)
	}
	if st.UpdatedAt, err = parseTS(updated); err != nil {
		return nil, fmt.Errorf("parse storage settings updated_at: %w", err)
	}
	return &st, nil
}

// UpsertStorageSettings persists the singleton admin storage policy row (id = 1).
func (s *StorageStore) UpsertStorageSettings(ctx context.Context, settings *ports.StorageSettings) error {
	now := s.now()
	if settings.UpdatedAt.IsZero() {
		settings.UpdatedAt = now
	}
	_, err := s.db.Writer.ExecContext(ctx, `
		INSERT INTO storage_settings (id, vps_root_path, import_subpath, quota_bytes, max_upload_bytes, updated_at)
		VALUES (1, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			vps_root_path = excluded.vps_root_path,
			import_subpath = excluded.import_subpath,
			quota_bytes = excluded.quota_bytes,
			max_upload_bytes = excluded.max_upload_bytes,
			updated_at = excluded.updated_at
	`, settings.VPSRootPath, settings.ImportSubpath, settings.QuotaBytes, settings.MaxUploadBytes, formatTS(settings.UpdatedAt))
	if err != nil {
		return fmt.Errorf("upsert storage settings: %w", err)
	}
	return nil
}
