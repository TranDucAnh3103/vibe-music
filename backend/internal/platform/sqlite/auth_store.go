package sqlite

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
)

// Fixed-width UTC RFC3339Nano format guarantees chronological lexicographical comparisons in SQLite.
const tsLayout = "2006-01-02T15:04:05.000000000Z"

// AuthStore implements identity.AuthStore over the split Writer(1)/Reader(N) SQLite WAL pools.
type AuthStore struct {
	db *DB
}

// NewAuthStore creates a SQLite-backed AuthStore.
func NewAuthStore(db *DB) *AuthStore {
	return &AuthStore{db: db}
}

func formatTS(t time.Time) string {
	return t.UTC().Format(tsLayout)
}

func formatNullTS(t *time.Time) sql.NullString {
	if t == nil {
		return sql.NullString{}
	}
	return sql.NullString{String: formatTS(*t), Valid: true}
}

func parseTS(raw string) (time.Time, error) {
	if t, err := time.Parse(tsLayout, raw); err == nil {
		return t, nil
	}
	return time.Parse(time.RFC3339Nano, raw)
}

func parseNullTS(ns sql.NullString) (*time.Time, error) {
	if !ns.Valid || ns.String == "" {
		return nil, nil
	}
	t, err := parseTS(ns.String)
	if err != nil {
		return nil, err
	}
	return &t, nil
}

// CreateUser inserts a new user row using the single Writer pool.
func (s *AuthStore) CreateUser(ctx context.Context, u identity.User) error {
	_, err := s.db.Writer.ExecContext(ctx, `
		INSERT INTO users (id, username, password_hash, role, disabled_at, created_at, updated_at, auth_email)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
	`,
		u.ID,
		u.Username,
		u.PasswordHash,
		string(u.Role),
		formatNullTS(u.DisabledAt),
		formatTS(u.CreatedAt),
		formatTS(u.UpdatedAt),
		u.AuthEmail,
	)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique constraint failed") {
			return identity.ErrUserExists
		}
		return fmt.Errorf("insert user: %w", err)
	}
	return nil
}

// FindUserByID looks up a user by ID on the Reader pool.
func (s *AuthStore) FindUserByID(ctx context.Context, userID string) (*identity.User, error) {
	row := s.db.Reader.QueryRowContext(ctx, `
		SELECT id, username, password_hash, role, disabled_at, created_at, updated_at, auth_email
		FROM users
		WHERE id = ?
		LIMIT 1
	`, userID)
	return scanUser(row)
}

func accountIdentifierPredicate(identifier string) string {
	if strings.Contains(identifier, "@") {
		return "u.auth_email = ? COLLATE NOCASE AND (SELECT COUNT(*) FROM users WHERE auth_email = u.auth_email COLLATE NOCASE) = 1"
	}
	return "u.username = ? COLLATE NOCASE"
}

// FindUserByUsername matches username case-insensitively first (supporting email-format
// usernames without OTP), then falls back to an unambiguous enrolled recovery address.
func (s *AuthStore) FindUserByUsername(ctx context.Context, identifier string) (*identity.User, error) {
	row := s.db.Reader.QueryRowContext(ctx, `
		SELECT id, username, password_hash, role, disabled_at, created_at, updated_at, auth_email
		FROM users u WHERE u.username = ? COLLATE NOCASE LIMIT 1`, identifier)
	user, err := scanUser(row)
	if !errors.Is(err, identity.ErrUserNotFound) || !strings.Contains(identifier, "@") {
		return user, err
	}
	row = s.db.Reader.QueryRowContext(ctx, `
		SELECT id, username, password_hash, role, disabled_at, created_at, updated_at, auth_email
		FROM users u WHERE `+accountIdentifierPredicate(identifier), identifier)
	return scanUser(row)
}

type rowScanner interface {
	Scan(dest ...any) error
}

func scanUser(row rowScanner) (*identity.User, error) {
	var (
		u        identity.User
		role     string
		disabled sql.NullString
		created  string
		updated  string
	)
	if err := row.Scan(&u.ID, &u.Username, &u.PasswordHash, &role, &disabled, &created, &updated, &u.AuthEmail); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, identity.ErrUserNotFound
		}
		return nil, fmt.Errorf("scan user: %w", err)
	}

	var err error
	u.Role = identity.Role(role)
	if u.DisabledAt, err = parseNullTS(disabled); err != nil {
		return nil, fmt.Errorf("parse disabled_at: %w", err)
	}
	if u.CreatedAt, err = parseTS(created); err != nil {
		return nil, fmt.Errorf("parse created_at: %w", err)
	}
	if u.UpdatedAt, err = parseTS(updated); err != nil {
		return nil, fmt.Errorf("parse updated_at: %w", err)
	}
	return &u, nil
}

// ListUsers returns all users ordered by creation time.
func (s *AuthStore) ListUsers(ctx context.Context) ([]identity.User, error) {
	rows, err := s.db.Reader.QueryContext(ctx, `
		SELECT id, username, password_hash, role, disabled_at, created_at, updated_at, auth_email
		FROM users
		ORDER BY created_at ASC, username ASC
	`)
	if err != nil {
		return nil, fmt.Errorf("list users: %w", err)
	}
	defer func() { _ = rows.Close() }()

	users := make([]identity.User, 0)
	for rows.Next() {
		u, sErr := scanUser(rows)
		if sErr != nil {
			return nil, sErr
		}
		users = append(users, *u)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate users: %w", err)
	}
	return users, nil
}

// UpdateUserPassword replaces a user's Argon2id password hash.
func (s *AuthStore) UpdateUserPassword(ctx context.Context, userID, passwordHash string, updatedAt time.Time) error {
	res, err := s.db.Writer.ExecContext(ctx, `
		UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?
	`, passwordHash, formatTS(updatedAt), userID)
	if err != nil {
		return fmt.Errorf("update user password: %w", err)
	}
	if affected, aErr := res.RowsAffected(); aErr == nil && affected == 0 {
		return identity.ErrUserNotFound
	}
	return nil
}

// SetUserDisabled enables or disables a user account.
func (s *AuthStore) SetUserDisabled(ctx context.Context, userID string, disabledAt *time.Time, updatedAt time.Time) error {
	res, err := s.db.Writer.ExecContext(ctx, `
		UPDATE users SET disabled_at = ?, updated_at = ? WHERE id = ?
	`, formatNullTS(disabledAt), formatTS(updatedAt), userID)
	if err != nil {
		return fmt.Errorf("set user disabled: %w", err)
	}
	if affected, aErr := res.RowsAffected(); aErr == nil && affected == 0 {
		return identity.ErrUserNotFound
	}
	return nil
}

// UpdateUserAccount updates username and role on an existing user account.
func (s *AuthStore) UpdateUserAccount(ctx context.Context, userID, username string, role identity.Role, updatedAt time.Time) error {
	res, err := s.db.Writer.ExecContext(ctx, `
		UPDATE users SET username = ?, role = ?, updated_at = ? WHERE id = ?
	`, username, string(role), formatTS(updatedAt), userID)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique constraint failed") {
			return identity.ErrUserExists
		}
		return fmt.Errorf("update user account: %w", err)
	}
	if affected, aErr := res.RowsAffected(); aErr == nil && affected == 0 {
		return identity.ErrUserNotFound
	}
	return nil
}

// DeleteUser removes a user account (cascading sessions, playlists, favorites, history, imports).
func (s *AuthStore) DeleteUser(ctx context.Context, userID string) error {
	res, err := s.db.Writer.ExecContext(ctx, `DELETE FROM users WHERE id = ?`, userID)
	if err != nil {
		return fmt.Errorf("delete user: %w", err)
	}
	if affected, aErr := res.RowsAffected(); aErr == nil && affected == 0 {
		return identity.ErrUserNotFound
	}
	return nil
}

// CountAdmins counts existing admin accounts on the Reader pool.
func (s *AuthStore) CountAdmins(ctx context.Context) (int, error) {
	var count int
	if err := s.db.Reader.QueryRowContext(ctx, `SELECT COUNT(1) FROM users WHERE role = 'admin'`).Scan(&count); err != nil {
		return 0, fmt.Errorf("count admins: %w", err)
	}
	return count, nil
}

// CountActiveAdmins counts enabled admin accounts on the Reader pool.
func (s *AuthStore) CountActiveAdmins(ctx context.Context) (int, error) {
	var count int
	if err := s.db.Reader.QueryRowContext(ctx, `SELECT COUNT(1) FROM users WHERE role = 'admin' AND disabled_at IS NULL`).Scan(&count); err != nil {
		return 0, fmt.Errorf("count active admins: %w", err)
	}
	return count, nil
}

// CreateSession inserts a hashed opaque session record via the Writer pool.
func (s *AuthStore) CreateSession(ctx context.Context, rec identity.SessionRecord) error {
	created := rec.CreatedAt
	if created.IsZero() {
		created = rec.LastSeenAt
	}
	_, err := s.db.Writer.ExecContext(ctx, `
		INSERT INTO sessions (id, user_id, token_hash, csrf_token_hash, expires_at, idle_expires_at, last_seen_at, revoked_at, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
	`,
		rec.ID,
		rec.UserID,
		rec.TokenHash,
		rec.CSRFTokenHash,
		formatTS(rec.ExpiresAt),
		formatTS(rec.IdleExpiresAt),
		formatTS(rec.LastSeenAt),
		formatNullTS(rec.RevokedAt),
		formatTS(created),
	)
	if err != nil {
		return fmt.Errorf("insert session: %w", err)
	}
	return nil
}

// LookupByTokenHash fetches an active session joined with its non-disabled user via Reader.
func (s *AuthStore) LookupByTokenHash(ctx context.Context, tokenHash string) (*identity.SessionRecord, error) {
	row := s.db.Reader.QueryRowContext(ctx, `
		SELECT s.id, s.user_id, u.username, u.role, s.token_hash, s.csrf_token_hash,
		       s.expires_at, s.idle_expires_at, s.last_seen_at, s.revoked_at, s.created_at
		FROM sessions s
		INNER JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = ? AND u.disabled_at IS NULL
		LIMIT 1
	`, tokenHash)

	var (
		rec     identity.SessionRecord
		role    string
		expRaw  string
		idleRaw string
		seenRaw string
		revRaw  sql.NullString
		creRaw  string
	)
	if err := row.Scan(
		&rec.ID,
		&rec.UserID,
		&rec.Username,
		&role,
		&rec.TokenHash,
		&rec.CSRFTokenHash,
		&expRaw,
		&idleRaw,
		&seenRaw,
		&revRaw,
		&creRaw,
	); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, identity.ErrSessionNotFound
		}
		return nil, fmt.Errorf("scan session: %w", err)
	}

	var err error
	rec.Role = identity.Role(role)
	if rec.ExpiresAt, err = parseTS(expRaw); err != nil {
		return nil, fmt.Errorf("parse expires_at: %w", err)
	}
	if rec.IdleExpiresAt, err = parseTS(idleRaw); err != nil {
		return nil, fmt.Errorf("parse idle_expires_at: %w", err)
	}
	if rec.LastSeenAt, err = parseTS(seenRaw); err != nil {
		return nil, fmt.Errorf("parse last_seen_at: %w", err)
	}
	if rec.RevokedAt, err = parseNullTS(revRaw); err != nil {
		return nil, fmt.Errorf("parse revoked_at: %w", err)
	}
	if rec.CreatedAt, err = parseTS(creRaw); err != nil {
		return nil, fmt.Errorf("parse created_at: %w", err)
	}
	return &rec, nil
}

// TouchLastSeen updates last_seen_at and idle_expires_at (called throttled every 10m).
func (s *AuthStore) TouchLastSeen(ctx context.Context, sessionID string, now time.Time, newIdleExpiry time.Time) error {
	res, err := s.db.Writer.ExecContext(ctx, `
		UPDATE sessions
		SET last_seen_at = ?, idle_expires_at = ?
		WHERE id = ? AND revoked_at IS NULL
	`, formatTS(now), formatTS(newIdleExpiry), sessionID)
	if err != nil {
		return fmt.Errorf("touch session: %w", err)
	}
	affected, err := res.RowsAffected()
	if err == nil && affected == 0 {
		return identity.ErrSessionNotFound
	}
	return nil
}

// ListUserSessions returns active, non-expired sessions owned by userID.
func (s *AuthStore) ListUserSessions(ctx context.Context, userID string, now time.Time) ([]identity.SessionRecord, error) {
	ts := formatTS(now)
	rows, err := s.db.Reader.QueryContext(ctx, `
		SELECT id, user_id, token_hash, csrf_token_hash, expires_at, idle_expires_at, last_seen_at, revoked_at, created_at
		FROM sessions
		WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? AND idle_expires_at > ?
		ORDER BY last_seen_at DESC, created_at DESC
	`, userID, ts, ts)
	if err != nil {
		return nil, fmt.Errorf("list user sessions: %w", err)
	}
	defer func() { _ = rows.Close() }()

	out := make([]identity.SessionRecord, 0)
	for rows.Next() {
		var (
			rec     identity.SessionRecord
			expRaw  string
			idleRaw string
			seenRaw string
			revRaw  sql.NullString
			creRaw  string
		)
		if err := rows.Scan(&rec.ID, &rec.UserID, &rec.TokenHash, &rec.CSRFTokenHash, &expRaw, &idleRaw, &seenRaw, &revRaw, &creRaw); err != nil {
			return nil, fmt.Errorf("scan user session: %w", err)
		}
		if rec.ExpiresAt, err = parseTS(expRaw); err != nil {
			return nil, fmt.Errorf("parse expires_at: %w", err)
		}
		if rec.IdleExpiresAt, err = parseTS(idleRaw); err != nil {
			return nil, fmt.Errorf("parse idle_expires_at: %w", err)
		}
		if rec.LastSeenAt, err = parseTS(seenRaw); err != nil {
			return nil, fmt.Errorf("parse last_seen_at: %w", err)
		}
		if rec.RevokedAt, err = parseNullTS(revRaw); err != nil {
			return nil, fmt.Errorf("parse revoked_at: %w", err)
		}
		if rec.CreatedAt, err = parseTS(creRaw); err != nil {
			return nil, fmt.Errorf("parse created_at: %w", err)
		}
		out = append(out, rec)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate user sessions: %w", err)
	}
	return out, nil
}

// RevokeSession marks a single session revoked.
func (s *AuthStore) RevokeSession(ctx context.Context, sessionID string, revokedAt time.Time) error {
	_, err := s.db.Writer.ExecContext(ctx, `
		UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL
	`, formatTS(revokedAt), sessionID)
	if err != nil {
		return fmt.Errorf("revoke session: %w", err)
	}
	return nil
}

// RevokeUserSessionByID revokes a session strictly if owned by userID.
func (s *AuthStore) RevokeUserSessionByID(ctx context.Context, userID, sessionID string, revokedAt time.Time) error {
	res, err := s.db.Writer.ExecContext(ctx, `
		UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL
	`, formatTS(revokedAt), sessionID, userID)
	if err != nil {
		return fmt.Errorf("revoke user session: %w", err)
	}
	if affected, aErr := res.RowsAffected(); aErr == nil && affected == 0 {
		return identity.ErrSessionNotFound
	}
	return nil
}

// RevokeOtherUserSessions revokes all active sessions for userID except keepSessionID.
func (s *AuthStore) RevokeOtherUserSessions(ctx context.Context, userID, keepSessionID string, revokedAt time.Time) error {
	_, err := s.db.Writer.ExecContext(ctx, `
		UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id <> ? AND revoked_at IS NULL
	`, formatTS(revokedAt), userID, keepSessionID)
	if err != nil {
		return fmt.Errorf("revoke other user sessions: %w", err)
	}
	return nil
}

// RevokeUserSessions revokes every active session belonging to userID.
func (s *AuthStore) RevokeUserSessions(ctx context.Context, userID string, revokedAt time.Time) error {
	_, err := s.db.Writer.ExecContext(ctx, `
		UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL
	`, formatTS(revokedAt), userID)
	if err != nil {
		return fmt.Errorf("revoke user sessions: %w", err)
	}
	return nil
}

// DeleteExpiredSessions deletes expired, idle-expired, or revoked sessions.
func (s *AuthStore) DeleteExpiredSessions(ctx context.Context, now time.Time) (int64, error) {
	ts := formatTS(now)
	res, err := s.db.Writer.ExecContext(ctx, `
		DELETE FROM sessions
		WHERE revoked_at IS NOT NULL OR expires_at <= ? OR idle_expires_at <= ?
	`, ts, ts)
	if err != nil {
		return 0, fmt.Errorf("delete expired sessions: %w", err)
	}
	return res.RowsAffected()
}
