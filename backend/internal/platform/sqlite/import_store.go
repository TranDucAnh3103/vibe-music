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

const (
	importJobColumns = `id, user_id, batch_id, source_type, source_url, title, artist, album_artist, album,
		       genre, year, track_number, cover_path, has_cover,
		       target_folder, status, progress, output_path, error_message, created_at, updated_at`

	countPendingImportsSQL = `
		SELECT COUNT(*) FROM import_jobs
		WHERE status IN ('queued', 'downloading', 'converting', 'scanning')
	`
)

func boolToInt(v bool) int {
	if v {
		return 1
	}
	return 0
}

func (s *ImportStore) CountPendingJobs(ctx context.Context) (int, error) {
	var count int
	if err := s.db.Reader.QueryRowContext(ctx, countPendingImportsSQL).Scan(&count); err != nil {
		return 0, fmt.Errorf("count pending imports: %w", err)
	}
	return count, nil
}

// ListImportIdentities returns only fields used to compare shared library imports.
// Archived jobs have left the visible queue while their output may still exist.
func (s *ImportStore) ListImportIdentities(ctx context.Context) ([]ports.ImportJob, error) {
	rows, err := s.db.Reader.QueryContext(ctx, `
		SELECT id, source_url, title, artist, album, output_path, status
		FROM import_jobs
		WHERE status IN ('queued', 'downloading', 'converting', 'scanning', 'completed')
		UNION ALL
		SELECT id, source_url, title, artist, album, output_path, 'completed'
		FROM import_archive
	`)
	if err != nil {
		return nil, fmt.Errorf("list import identities: %w", err)
	}
	defer func() { _ = rows.Close() }()
	var result []ports.ImportJob
	for rows.Next() {
		var job ports.ImportJob
		if err := rows.Scan(&job.ID, &job.SourceURL, &job.Title, &job.Artist, &job.Album, &job.OutputPath, &job.Status); err != nil {
			return nil, fmt.Errorf("read import identity: %w", err)
		}
		result = append(result, job)
	}
	return result, rows.Err()
}

func (s *ImportStore) MoveArchivedImport(ctx context.Context, id, outputPath, artist, album string) error {
	_, err := s.db.Writer.ExecContext(ctx,
		"UPDATE import_archive SET output_path = ?, artist = ?, album = ? WHERE id = ?",
		outputPath, artist, album, id)
	return err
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
			id, user_id, batch_id, source_type, source_url, title, artist, album_artist, album,
			genre, year, track_number, cover_path, has_cover,
			target_folder, status, progress, output_path, error_message, created_at, updated_at
		)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
			job.Title, job.Artist, job.AlbumArtist, job.Album,
			job.Genre, job.Year, job.TrackNumber, job.CoverPath, boolToInt(job.HasCover),
			job.TargetFolder, string(job.Status),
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
		hasCover   int
		status     string
		created    string
		updated    string
	)
	if err := scanner.Scan(
		&j.ID, &j.UserID, &j.BatchID, &sourceType, &j.SourceURL,
		&j.Title, &j.Artist, &j.AlbumArtist, &j.Album,
		&j.Genre, &j.Year, &j.TrackNumber, &j.CoverPath, &hasCover,
		&j.TargetFolder, &status,
		&j.Progress, &j.OutputPath, &j.ErrorMessage, &created, &updated,
	); err != nil {
		return nil, err
	}
	j.SourceType = ports.ImportSourceType(sourceType)
	j.Status = ports.ImportStatus(status)
	j.HasCover = hasCover != 0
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
		SELECT `+importJobColumns+`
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
		SELECT `+importJobColumns+`
		FROM import_jobs
		WHERE user_id = ?
		ORDER BY CASE
			WHEN status IN ('queued', 'downloading', 'converting', 'scanning') THEN 0
			WHEN status IN ('failed', 'cancelled') THEN 1 ELSE 2 END, created_at DESC, rowid DESC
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
		SELECT `+importJobColumns+`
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
	return s.UpdateJobMetadata(ctx, id, ports.ImportJobMetaUpdate{
		Title:  title,
		Artist: artist,
		Album:  album,
	})
}

// UpdateJobMetadata updates extended display/tag metadata and cover state for a job.
func (s *ImportStore) UpdateJobMetadata(ctx context.Context, id string, meta ports.ImportJobMetaUpdate) error {
	_, err := s.db.Writer.ExecContext(ctx, `
		UPDATE import_jobs
		SET title = CASE WHEN ? <> '' THEN ? ELSE title END,
		    artist = CASE WHEN ? <> '' THEN ? ELSE artist END,
		    album_artist = CASE WHEN ? <> '' THEN ? ELSE album_artist END,
		    album = CASE WHEN ? <> '' THEN ? ELSE album END,
		    genre = CASE WHEN ? <> '' THEN ? ELSE genre END,
		    year = CASE WHEN ? > 0 THEN ? ELSE year END,
		    track_number = CASE WHEN ? > 0 THEN ? ELSE track_number END,
		    target_folder = CASE WHEN ? <> '' THEN ? ELSE target_folder END,
		    cover_path = CASE WHEN ? = 1 THEN ? ELSE cover_path END,
		    has_cover = CASE WHEN ? = 1 THEN ? ELSE has_cover END,
		    updated_at = ?
		WHERE id = ?
	`,
		meta.Title, meta.Title,
		meta.Artist, meta.Artist,
		meta.AlbumArtist, meta.AlbumArtist,
		meta.Album, meta.Album,
		meta.Genre, meta.Genre,
		meta.Year, meta.Year,
		meta.TrackNumber, meta.TrackNumber,
		meta.TargetFolder, meta.TargetFolder,
		boolToInt(meta.UpdateCover), meta.CoverPath,
		boolToInt(meta.UpdateCover), boolToInt(meta.HasCover),
		formatTS(s.now()), id,
	)
	if err != nil {
		return fmt.Errorf("update import job metadata: %w", err)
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

// UpdateJobUser updates display/tag metadata on a job strictly owned by userID.
func (s *ImportStore) UpdateJobUser(ctx context.Context, userID, id string, meta ports.ImportJobMetaUpdate) (*ports.ImportJob, error) {
	res, err := s.db.Writer.ExecContext(ctx, `
		UPDATE import_jobs
		SET title = ?,
		    artist = ?,
		    album_artist = ?,
		    album = ?,
		    genre = ?,
		    year = ?,
		    track_number = ?,
		    target_folder = CASE WHEN ? <> '' THEN ? ELSE target_folder END,
		    updated_at = ?
		WHERE id = ? AND user_id = ?
	`,
		meta.Title, meta.Artist, meta.AlbumArtist, meta.Album,
		meta.Genre, meta.Year, meta.TrackNumber,
		meta.TargetFolder, meta.TargetFolder,
		formatTS(s.now()), id, userID,
	)
	if err != nil {
		return nil, fmt.Errorf("update user import job: %w", err)
	}
	if affected, aErr := res.RowsAffected(); aErr == nil && affected == 0 {
		return nil, ports.ErrNotFound
	}
	return s.GetJob(ctx, userID, id)
}

// DeleteJob removes a single import job strictly owned by userID.
func (s *ImportStore) DeleteJob(ctx context.Context, userID, id string) error {
	res, err := s.db.Writer.ExecContext(ctx, `DELETE FROM import_jobs WHERE id = ? AND user_id = ?`, id, userID)
	if err != nil {
		return fmt.Errorf("delete import job: %w", err)
	}
	if affected, aErr := res.RowsAffected(); aErr == nil && affected == 0 {
		return ports.ErrNotFound
	}
	return nil
}

// DeleteCompletedJobs clears successful jobs and preserves failed jobs for recovery.
func (s *ImportStore) DeleteCompletedJobs(ctx context.Context, userID string) (int64, error) {
	res, err := s.db.Writer.ExecContext(ctx, `
		DELETE FROM import_jobs
		WHERE user_id = ? AND status = 'completed'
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

// DeleteJobsByPaths removes any import jobs whose output_path or cover_path matches
// one of the supplied normalized relative paths.
func (s *ImportStore) DeleteJobsByPaths(ctx context.Context, relPaths []string) (int64, error) {
	unique := make([]string, 0, len(relPaths))
	seen := make(map[string]struct{}, len(relPaths))
	for _, p := range relPaths {
		if p == "" {
			continue
		}
		if _, ok := seen[p]; ok {
			continue
		}
		seen[p] = struct{}{}
		unique = append(unique, p)
	}
	if len(unique) == 0 {
		return 0, nil
	}

	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("begin delete import jobs by paths tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	stmt, err := tx.PrepareContext(ctx, `DELETE FROM import_jobs WHERE output_path = ? OR cover_path = ?`)
	if err != nil {
		return 0, fmt.Errorf("prepare delete import jobs by paths: %w", err)
	}
	defer func() { _ = stmt.Close() }()

	var total int64
	for _, p := range unique {
		res, execErr := stmt.ExecContext(ctx, p, p)
		if execErr != nil {
			return 0, fmt.Errorf("delete import jobs for %q: %w", p, execErr)
		}
		if affected, aErr := res.RowsAffected(); aErr == nil {
			total += affected
		}
	}
	for _, p := range unique {
		if _, err := tx.ExecContext(ctx, `DELETE FROM import_archive WHERE output_path = ?`, p); err != nil {
			return 0, fmt.Errorf("delete archived import identity: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("commit delete import jobs by paths: %w", err)
	}
	return total, nil
}

// DeleteAllJobs removes every row from import_jobs across all users during an admin storage purge.
func (s *ImportStore) DeleteAllJobs(ctx context.Context) (int64, error) {
	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("begin purge imports: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	res, err := tx.ExecContext(ctx, `DELETE FROM import_jobs`)
	if err != nil {
		return 0, fmt.Errorf("delete all import jobs: %w", err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return 0, fmt.Errorf("delete all import jobs rows affected: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM import_archive`); err != nil {
		return 0, fmt.Errorf("purge archived imports: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("commit purge imports: %w", err)
	}
	return affected, nil
}

const importQueuePausedMetaKey = "import_queue_paused"

// GetQueuePaused reads the persisted global import queue pause flag from app_meta.
func (s *ImportStore) GetQueuePaused(ctx context.Context) (bool, error) {
	var val string
	err := s.db.Reader.QueryRowContext(ctx, `SELECT value FROM app_meta WHERE key = ? LIMIT 1`, importQueuePausedMetaKey).Scan(&val)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return false, nil
		}
		return false, fmt.Errorf("get import queue paused: %w", err)
	}
	return val == "1" || val == "true", nil
}

// SetQueuePaused persists the global import queue pause flag in app_meta.
func (s *ImportStore) SetQueuePaused(ctx context.Context, paused bool) error {
	val := "0"
	if paused {
		val = "1"
	}
	if _, err := s.db.Writer.ExecContext(ctx, `
		INSERT INTO app_meta (key, value, updated_at)
		VALUES (?, ?, ?)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
	`, importQueuePausedMetaKey, val, formatTS(s.now())); err != nil {
		return fmt.Errorf("set import queue paused: %w", err)
	}
	return nil
}

// RequeueJob returns an in-flight YouTube job back to queued (used when pausing the queue).
func (s *ImportStore) RequeueJob(ctx context.Context, id string) error {
	_, err := s.db.Writer.ExecContext(ctx, `
		UPDATE import_jobs
		SET status = 'queued', progress = 0, error_message = '', updated_at = ?
		WHERE id = ? AND source_type = 'youtube' AND status IN ('downloading', 'converting', 'scanning')
	`, formatTS(s.now()), id)
	if err != nil {
		return fmt.Errorf("requeue import job: %w", err)
	}
	return nil
}

func dedupeNonEmptyIDs(ids []string) []string {
	out := make([]string, 0, len(ids))
	seen := make(map[string]struct{}, len(ids))
	for _, raw := range ids {
		if raw == "" {
			continue
		}
		if _, ok := seen[raw]; ok {
			continue
		}
		seen[raw] = struct{}{}
		out = append(out, raw)
	}
	return out
}

// CancelJobs cancels matching queued/active jobs owned by userID in one transaction.
func (s *ImportStore) CancelJobs(ctx context.Context, userID string, ids []string, allPending bool) ([]string, error) {
	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("begin cancel import jobs tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	now := formatTS(s.now())
	var cancelled []string
	if allPending {
		rows, qErr := tx.QueryContext(ctx, `
			SELECT id FROM import_jobs
			WHERE user_id = ? AND status IN ('queued', 'downloading', 'converting', 'scanning')
		`, userID)
		if qErr != nil {
			return nil, fmt.Errorf("select pending import jobs to cancel: %w", qErr)
		}
		defer func() { _ = rows.Close() }()
		for rows.Next() {
			var id string
			if scanErr := rows.Scan(&id); scanErr != nil {
				return nil, fmt.Errorf("scan pending import job id: %w", scanErr)
			}
			cancelled = append(cancelled, id)
		}
		if rErr := rows.Err(); rErr != nil {
			return nil, fmt.Errorf("iterate pending import jobs: %w", rErr)
		}
		_ = rows.Close()

		if _, err := tx.ExecContext(ctx, `
			UPDATE import_jobs
			SET status = 'cancelled', error_message = 'cancelled by user', updated_at = ?
			WHERE user_id = ? AND status IN ('queued', 'downloading', 'converting', 'scanning')
		`, now, userID); err != nil {
			return nil, fmt.Errorf("cancel all pending import jobs: %w", err)
		}
	} else {
		unique := dedupeNonEmptyIDs(ids)
		if len(unique) == 0 {
			return nil, nil
		}
		stmt, pErr := tx.PrepareContext(ctx, `
			UPDATE import_jobs
			SET status = 'cancelled', error_message = 'cancelled by user', updated_at = ?
			WHERE id = ? AND user_id = ? AND status IN ('queued', 'downloading', 'converting', 'scanning')
		`)
		if pErr != nil {
			return nil, fmt.Errorf("prepare cancel import jobs: %w", pErr)
		}
		defer func() { _ = stmt.Close() }()
		for _, id := range unique {
			res, eErr := stmt.ExecContext(ctx, now, id, userID)
			if eErr != nil {
				return nil, fmt.Errorf("cancel import job %q: %w", id, eErr)
			}
			if aff, _ := res.RowsAffected(); aff > 0 {
				cancelled = append(cancelled, id)
			}
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("commit cancel import jobs: %w", err)
	}
	return cancelled, nil
}

// DeleteJobs deletes matching import jobs owned by userID atomically in one transaction.
func (s *ImportStore) DeleteJobs(ctx context.Context, userID string, ids []string, all bool) ([]string, error) {
	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("begin delete import jobs tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var deleted []string
	if all {
		rows, qErr := tx.QueryContext(ctx, `SELECT id FROM import_jobs WHERE user_id = ?`, userID)
		if qErr != nil {
			return nil, fmt.Errorf("select import jobs to delete: %w", qErr)
		}
		defer func() { _ = rows.Close() }()
		for rows.Next() {
			var id string
			if scanErr := rows.Scan(&id); scanErr != nil {
				return nil, fmt.Errorf("scan import job id: %w", scanErr)
			}
			deleted = append(deleted, id)
		}
		if rErr := rows.Err(); rErr != nil {
			return nil, fmt.Errorf("iterate import jobs to delete: %w", rErr)
		}
		_ = rows.Close()

		if _, err := tx.ExecContext(ctx, `DELETE FROM import_jobs WHERE user_id = ?`, userID); err != nil {
			return nil, fmt.Errorf("delete all user import jobs: %w", err)
		}
	} else {
		unique := dedupeNonEmptyIDs(ids)
		if len(unique) == 0 {
			return nil, nil
		}
		stmt, pErr := tx.PrepareContext(ctx, `DELETE FROM import_jobs WHERE id = ? AND user_id = ?`)
		if pErr != nil {
			return nil, fmt.Errorf("prepare delete import jobs: %w", pErr)
		}
		defer func() { _ = stmt.Close() }()
		for _, id := range unique {
			res, eErr := stmt.ExecContext(ctx, id, userID)
			if eErr != nil {
				return nil, fmt.Errorf("delete import job %q: %w", id, eErr)
			}
			if aff, _ := res.RowsAffected(); aff > 0 {
				deleted = append(deleted, id)
			}
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("commit delete import jobs: %w", err)
	}
	return deleted, nil
}

// RetryJobs re-queues failed or cancelled YouTube jobs owned by userID up to available queue capacity.
func (s *ImportStore) RetryJobs(ctx context.Context, userID string, ids []string, allFailed bool) (int64, error) {
	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("begin retry import jobs tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var pending int
	if err := tx.QueryRowContext(ctx, countPendingImportsSQL).Scan(&pending); err != nil {
		return 0, fmt.Errorf("check import capacity for bulk retry: %w", err)
	}
	avail := ports.MaxPendingImports - pending
	if avail <= 0 {
		return 0, ports.ErrImportQueueFull
	}

	var candidates []string
	if allFailed {
		rows, qErr := tx.QueryContext(ctx, `
			SELECT id FROM import_jobs
			WHERE user_id = ? AND source_type = 'youtube' AND status IN ('failed', 'cancelled')
			ORDER BY created_at ASC, rowid ASC
			LIMIT ?
		`, userID, avail)
		if qErr != nil {
			return 0, fmt.Errorf("select failed import jobs to retry: %w", qErr)
		}
		defer func() { _ = rows.Close() }()
		for rows.Next() {
			var id string
			if scanErr := rows.Scan(&id); scanErr != nil {
				return 0, fmt.Errorf("scan failed import job id: %w", scanErr)
			}
			candidates = append(candidates, id)
		}
		if rErr := rows.Err(); rErr != nil {
			return 0, fmt.Errorf("iterate failed import jobs: %w", rErr)
		}
		_ = rows.Close()
	} else {
		candidates = dedupeNonEmptyIDs(ids)
		if len(candidates) > avail {
			candidates = candidates[:avail]
		}
	}
	if len(candidates) == 0 {
		return 0, nil
	}

	now := formatTS(s.now())
	stmt, pErr := tx.PrepareContext(ctx, `
		UPDATE import_jobs
		SET status = 'queued', progress = 0, error_message = '', updated_at = ?
		WHERE id = ? AND user_id = ? AND source_type = 'youtube' AND status IN ('failed', 'cancelled')
	`)
	if pErr != nil {
		return 0, fmt.Errorf("prepare bulk retry import jobs: %w", pErr)
	}
	defer func() { _ = stmt.Close() }()

	var retried int64
	for _, id := range candidates {
		res, eErr := stmt.ExecContext(ctx, now, id, userID)
		if eErr != nil {
			return 0, fmt.Errorf("retry import job %q: %w", id, eErr)
		}
		if aff, _ := res.RowsAffected(); aff > 0 {
			retried += aff
		}
	}
	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("commit bulk retry import jobs: %w", err)
	}
	return retried, nil
}
