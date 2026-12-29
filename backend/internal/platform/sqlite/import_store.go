package sqlite

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

// ImportStore implements ports.ImportStore over split SQLite WAL pools.
// Every user-facing operation enforces strict user_id ownership to prevent IDOR.
type ImportStore struct {
	db  *DB
	now func() time.Time
}

// NewImportStore constructs a SQLite-backed ImportStore.
func NewImportStore(db *DB) *ImportStore {
	return &ImportStore{
		db:  db,
		now: func() time.Time { return time.Now().UTC() },
	}
}

const countPendingImportsSQL = `
	SELECT COUNT(*) FROM import_jobs
	WHERE status IN ('queued', 'downloading', 'converting', 'scanning')
`

func (s *ImportStore) CountPendingJobs(ctx context.Context) (int, error) {
	var count int
	if err := s.db.Reader.QueryRowContext(ctx, countPendingImportsSQL).Scan(&count); err != nil {
		return 0, fmt.Errorf("count pending imports: %w", err)
	}
	return count, nil
}

// Check while holding the immediate writer transaction so concurrent uploads,
// multi-track batches and retries cannot claim the same slots.
func checkImportCapacity(ctx context.Context, tx *sql.Tx, incoming int) error {
	if incoming == 0 {
		return nil
	}
	var count int
	if err := tx.QueryRowContext(ctx, countPendingImportsSQL).Scan(&count); err != nil {
		return fmt.Errorf("check import capacity: %w", err)
	}
	if incoming > ports.MaxPendingImports-count {
		return fmt.Errorf("%w: need %d slots, %d available (limit %d)", ports.ErrImportQueueFull,
			incoming, max(0, ports.MaxPendingImports-count), ports.MaxPendingImports)
	}
	return nil
}

// CreateJob inserts a single import job row.
func (s *ImportStore) CreateJob(ctx context.Context, job *ports.ImportJob) error {
	return s.CreateJobs(ctx, []*ports.ImportJob{job})
}

// CreateJobs inserts multiple import jobs atomically in one transaction.
func (s *ImportStore) CreateJobs(ctx context.Context, jobs []*ports.ImportJob) error {
	if len(jobs) == 0 {
		return nil
	}
	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin create import jobs tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	incoming := 0
	for _, job := range jobs {
		switch job.Status {
		case ports.ImportStatusQueued, ports.ImportStatusDownloading, ports.ImportStatusConverting, ports.ImportStatusScanning:
			incoming++
		}
	}
	if err := checkImportCapacity(ctx, tx, incoming); err != nil {
		return err
	}

	stmt, err := tx.PrepareContext(ctx, `
		INSERT INTO import_jobs (
			id, user_id, batch_id, source_type, source_url, title, artist, album,
			target_folder, status, progress, output_path, error_message, created_at, updated_at
		)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`)
	if err != nil {
		return fmt.Errorf("prepare create import jobs: %w", err)
	}
	defer func() { _ = stmt.Close() }()

	now := s.now()
	for i, job := range jobs {
		if job.CreatedAt.IsZero() {
			job.CreatedAt = now.Add(time.Duration(i) * time.Millisecond)
		}
		if job.UpdatedAt.IsZero() {
			job.UpdatedAt = job.CreatedAt
		}
		if _, err := stmt.ExecContext(ctx,
			job.ID, job.UserID, job.BatchID, string(job.SourceType), job.SourceURL,
			job.Title, job.Artist, job.Album, job.TargetFolder, string(job.Status),
			job.Progress, job.OutputPath, job.ErrorMessage,
			formatTS(job.CreatedAt), formatTS(job.UpdatedAt),
		); err != nil {
			return fmt.Errorf("insert import job %d: %w", i, err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit create import jobs: %w", err)
	}
	return nil
}

func scanImportJob(scanner interface{ Scan(dest ...any) error }) (*ports.ImportJob, error) {
	var (
		j          ports.ImportJob
		sourceType string
		status     string
		created    string
		updated    string
	)
	if err := scanner.Scan(
		&j.ID, &j.UserID, &j.BatchID, &sourceType, &j.SourceURL,
		&j.Title, &j.Artist, &j.Album, &j.TargetFolder, &status,
		&j.Progress, &j.OutputPath, &j.ErrorMessage, &created, &updated,
	); err != nil {
		return nil, err
	}
	j.SourceType = ports.ImportSourceType(sourceType)
	j.Status = ports.ImportStatus(status)
	var err error
	if j.CreatedAt, err = parseTS(created); err != nil {
		return nil, fmt.Errorf("parse import job created_at: %w", err)
	}
	if j.UpdatedAt, err = parseTS(updated); err != nil {
		return nil, fmt.Errorf("parse import job updated_at: %w", err)
	}
	return &j, nil
}

// GetJob returns a single import job strictly if owned by userID.
func (s *ImportStore) GetJob(ctx context.Context, userID, id string) (*ports.ImportJob, error) {
	row := s.db.Reader.QueryRowContext(ctx, `
		SELECT id, user_id, batch_id, source_type, source_url, title, artist, album,
		       target_folder, status, progress, output_path, error_message, created_at, updated_at
		FROM import_jobs
		WHERE id = ? AND user_id = ?
		LIMIT 1
	`, id, userID)
	j, err := scanImportJob(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ports.ErrNotFound
		}
		return nil, fmt.Errorf("get import job: %w", err)
	}
	return j, nil
}

// ListJobs returns recent import jobs belonging to userID newest-first.
func (s *ImportStore) ListJobs(ctx context.Context, userID string, limit int) ([]ports.ImportJob, error) {
	if limit < 1 || limit > 200 {
		limit = 100
	}
	rows, err := s.db.Reader.QueryContext(ctx, `
		SELECT id, user_id, batch_id, source_type, source_url, title, artist, album,
		       target_folder, status, progress, output_path, error_message, created_at, updated_at
		FROM import_jobs
		WHERE user_id = ?
		ORDER BY (status IN ('queued', 'downloading', 'converting', 'scanning')) DESC, created_at DESC, rowid DESC
		LIMIT ?
	`, userID, limit)
	if err != nil {
		return nil, fmt.Errorf("list import jobs: %w", err)
	}
	defer func() { _ = rows.Close() }()

	out := make([]ports.ImportJob, 0)
	for rows.Next() {
		j, err := scanImportJob(rows)
		if err != nil {
			return nil, fmt.Errorf("scan import job: %w", err)
		}
		out = append(out, *j)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate import jobs: %w", err)
	}
	return out, nil
}

// NextQueuedJob returns the oldest queued YouTube import job for the background worker.
func (s *ImportStore) NextQueuedJob(ctx context.Context) (*ports.ImportJob, error) {
	row := s.db.Reader.QueryRowContext(ctx, `
		SELECT id, user_id, batch_id, source_type, source_url, title, artist, album,
		       target_folder, status, progress, output_path, error_message, created_at, updated_at
		FROM import_jobs
		WHERE source_type = 'youtube' AND status = 'queued'
		ORDER BY created_at ASC, rowid ASC
		LIMIT 1
	`)
	j, err := scanImportJob(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ports.ErrNotFound
		}
		return nil, fmt.Errorf("next queued import job: %w", err)
	}
	return j, nil
}

// UpdateJobProgress updates status, progress (0..100), output_path, and error_message.
func (s *ImportStore) UpdateJobProgress(ctx context.Context, id string, status ports.ImportStatus, progress int, outputPath, errMsg string) error {
	if progress < 0 {
		progress = 0
	} else if progress > 100 {
		progress = 100
	}
	result, err := s.db.Writer.ExecContext(ctx, `
		UPDATE import_jobs
		SET status = ?,
		    progress = ?,
		    output_path = CASE WHEN ? <> '' THEN ? ELSE output_path END,
		    error_message = ?,
		    updated_at = ?
		WHERE id = ? AND status IN ('queued', 'downloading', 'converting', 'scanning')
	`, string(status), progress, outputPath, outputPath, errMsg, formatTS(s.now()), id)
	if err != nil {
		return fmt.Errorf("update import job progress: %w", err)
	}
	updated, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("import progress rows affected: %w", err)
	}
	if updated == 0 {
		return ports.ErrNotFound
	}
	return nil
}

// UpdateJobMeta updates display metadata for a job.
func (s *ImportStore) UpdateJobMeta(ctx context.Context, id, title, artist, album string) error {
	_, err := s.db.Writer.ExecContext(ctx, `
		UPDATE import_jobs
		SET title = CASE WHEN ? <> '' THEN ? ELSE title END,
		    artist = CASE WHEN ? <> '' THEN ? ELSE artist END,
		    album = CASE WHEN ? <> '' THEN ? ELSE album END,
		    updated_at = ?
		WHERE id = ?
	`, title, title, artist, artist, album, album, formatTS(s.now()), id)
	if err != nil {
		return fmt.Errorf("update import job meta: %w", err)
	}
	return nil
}

// ResetStaleActiveJobs marks any mid-flight jobs as failed after a restart.
func (s *ImportStore) ResetStaleActiveJobs(ctx context.Context, errMsg string) error {
	_, err := s.db.Writer.ExecContext(ctx, `
		UPDATE import_jobs
		SET status = 'failed', error_message = ?, updated_at = ?
		WHERE status IN ('downloading', 'converting', 'scanning')
	`, errMsg, formatTS(s.now()))
	if err != nil {
		return fmt.Errorf("reset stale import jobs: %w", err)
	}
	return nil
}

// CancelJob marks a queued or active job owned by userID as cancelled.
func (s *ImportStore) CancelJob(ctx context.Context, userID, id string) error {
	res, err := s.db.Writer.ExecContext(ctx, `
		UPDATE import_jobs
		SET status = 'cancelled', error_message = 'cancelled by user', updated_at = ?
		WHERE id = ? AND user_id = ? AND status IN ('queued', 'downloading', 'converting', 'scanning')
	`, formatTS(s.now()), id, userID)
	if err != nil {
		return fmt.Errorf("cancel import job: %w", err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("cancel import job rows affected: %w", err)
	}
	if affected == 0 {
		// Verify existence / ownership
		if _, gErr := s.GetJob(ctx, userID, id); gErr != nil {
			return gErr
		}
	}
	return nil
}

// RetryJob moves a failed or cancelled YouTube job owned by userID back to queued.
func (s *ImportStore) RetryJob(ctx context.Context, userID, id string) (*ports.ImportJob, error) {
	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("begin import retry: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	res, err := tx.ExecContext(ctx, `
		UPDATE import_jobs
		SET status = 'queued', progress = 0, error_message = '', updated_at = ?
		WHERE id = ? AND user_id = ? AND source_type = 'youtube' AND status IN ('failed', 'cancelled')
	`, formatTS(s.now()), id, userID)
	if err != nil {
		return nil, fmt.Errorf("retry import job: %w", err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return nil, fmt.Errorf("retry import job rows affected: %w", err)
	}
	if affected == 0 {
		return nil, ports.ErrNotFound
	}
	// Include the retried row in the transactional count before committing.
	var pending int
	if err := tx.QueryRowContext(ctx, countPendingImportsSQL).Scan(&pending); err != nil {
		return nil, fmt.Errorf("check import retry capacity: %w", err)
	}
	if pending > ports.MaxPendingImports {
		return nil, ports.ErrImportQueueFull
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("commit import retry: %w", err)
	}
	return s.GetJob(ctx, userID, id)
}

// DeleteCompletedJobs clears finished (completed/failed/cancelled) jobs for userID.
func (s *ImportStore) DeleteCompletedJobs(ctx context.Context, userID string) (int64, error) {
	res, err := s.db.Writer.ExecContext(ctx, `
		DELETE FROM import_jobs
		WHERE user_id = ? AND status IN ('completed', 'failed', 'cancelled')
	`, userID)
	if err != nil {
		return 0, fmt.Errorf("delete completed import jobs: %w", err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return 0, fmt.Errorf("delete completed import jobs rows affected: %w", err)
	}
	return affected, nil
}
