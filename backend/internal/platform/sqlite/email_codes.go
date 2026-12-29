package sqlite

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
)

func (s *AuthStore) SetAuthEmail(ctx context.Context, userID, email string, now time.Time) error {
	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var oldEmail string
	if err := tx.QueryRowContext(ctx, "SELECT auth_email FROM users WHERE id = ?", userID).Scan(&oldEmail); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return identity.ErrUserNotFound
		}
		return err
	}
	if oldEmail == email {
		return nil
	}
	ts := formatTS(now)
	if _, err := tx.ExecContext(ctx, "UPDATE users SET auth_email = ?, updated_at = ? WHERE id = ?", email, ts, userID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM email_codes WHERE user_id = ?", userID); err != nil {
		return err
	}
	if err := revokeEmailAuthSessions(ctx, tx, userID, ts); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *AuthStore) IssueEmailCode(ctx context.Context, code identity.EmailCode) error {
	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var version, email string
	err = tx.QueryRowContext(ctx, "SELECT updated_at, auth_email FROM users WHERE id = ? AND disabled_at IS NULL", code.UserID).Scan(&version, &email)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && (email == "" || version != formatTS(code.CredentialVersion))) {
		return identity.ErrInvalidCredentials
	}
	if err != nil {
		return err
	}
	var issued, locked string
	var attempts int
	err = tx.QueryRowContext(ctx, "SELECT issued_at, locked_until, attempts FROM email_codes WHERE user_id = ? AND purpose = ?", code.UserID, code.Purpose).Scan(&issued, &locked, &attempts)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	now := formatTS(code.IssuedAt)
	if locked > now {
		return identity.WithCooldown(identity.ErrCodeLocked, remainingCooldown(locked, code.IssuedAt, identity.CodeLockDuration))
	}
	if issued > formatTS(code.IssuedAt.Add(-identity.CodeResendInterval)) {
		return identity.WithCooldown(identity.ErrCodeRecentlySent, remainingResendWait(issued, code.IssuedAt))
	}
	if locked != "" {
		attempts = 0
	}
	_, err = tx.ExecContext(ctx, `
		INSERT INTO email_codes (user_id, purpose, challenge_id, digest, issued_at, expires_at, credential_version, attempts)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (user_id, purpose) DO UPDATE SET challenge_id = excluded.challenge_id, digest = excluded.digest,
			issued_at = excluded.issued_at, expires_at = excluded.expires_at, credential_version = excluded.credential_version,
			attempts = excluded.attempts, locked_until = ''
	`, code.UserID, code.Purpose, code.ChallengeID, code.Digest, now, formatTS(code.IssuedAt.Add(identity.CodeTTL)), version, attempts)
	if err != nil {
		return err
	}
	return tx.Commit()
}

func (s *AuthStore) ConsumeEmailCode(ctx context.Context, check identity.EmailCodeCheck) (*identity.User, error) {
	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	predicate := "c.challenge_id = ?"
	if check.Purpose == identity.CodeReset {
		predicate = accountIdentifierPredicate(check.Lookup)
	}
	var userID, challenge, expires, locked string
	var attempts int
	var digest []byte
	err = tx.QueryRowContext(ctx, `
		SELECT c.user_id, c.challenge_id, c.digest, c.expires_at, c.locked_until, c.attempts
		FROM email_codes c JOIN users u ON u.id = c.user_id
		WHERE c.purpose = ? AND u.disabled_at IS NULL AND u.auth_email <> '' AND u.updated_at = c.credential_version
		AND `+predicate, check.Purpose, check.Lookup).Scan(&userID, &challenge, &digest, &expires, &locked, &attempts)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, identity.ErrCodeInvalid
	}
	if err != nil {
		return nil, err
	}
	now := formatTS(check.Now)
	if locked > now {
		return nil, identity.WithCooldown(identity.ErrCodeLocked, remainingCooldown(locked, check.Now, identity.CodeLockDuration))
	}
	if expires <= now {
		return nil, identity.ErrCodeInvalid
	}
	if !check.Matches(challenge, digest) {
		attempts++
		result := identity.ErrCodeInvalid
		if attempts >= identity.CodeMaxAttempts {
			locked = formatTS(check.Now.Add(identity.CodeLockDuration))
			result = identity.WithCooldown(identity.ErrCodeLocked, identity.CodeLockDuration)
		}
		if _, err := tx.ExecContext(ctx, "UPDATE email_codes SET attempts = ?, locked_until = ? WHERE challenge_id = ?", attempts, locked, challenge); err != nil {
			return nil, err
		}
		if err := tx.Commit(); err != nil {
			return nil, err
		}
		return nil, result
	}
	user, err := scanUser(tx.QueryRowContext(ctx, `
		SELECT id, username, password_hash, role, disabled_at, created_at, updated_at, auth_email FROM users WHERE id = ?
	`, userID))
	if err != nil {
		return nil, err
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM email_codes WHERE challenge_id = ?", challenge); err != nil {
		return nil, err
	}
	if check.Session != nil {
		rec := check.Session
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO sessions (id, user_id, token_hash, csrf_token_hash, expires_at, idle_expires_at, last_seen_at, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		`, rec.ID, userID, rec.TokenHash, rec.CSRFTokenHash, formatTS(rec.ExpiresAt), formatTS(rec.IdleExpiresAt), formatTS(rec.LastSeenAt), formatTS(rec.CreatedAt)); err != nil {
			return nil, err
		}
	} else {
		if _, err := tx.ExecContext(ctx, "UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?", check.PasswordHash, now, userID); err != nil {
			return nil, err
		}
		if err := revokeEmailAuthSessions(ctx, tx, userID, now); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return user, nil
}

func (s *AuthStore) CreatePasswordSession(ctx context.Context, rec identity.SessionRecord, version time.Time) error {
	result, err := s.db.Writer.ExecContext(ctx, `
		INSERT INTO sessions (id, user_id, token_hash, csrf_token_hash, expires_at, idle_expires_at, last_seen_at, created_at)
		SELECT ?, id, ?, ?, ?, ?, ?, ? FROM users WHERE id = ? AND updated_at = ? AND disabled_at IS NULL AND auth_email = ''
	`, rec.ID, rec.TokenHash, rec.CSRFTokenHash, formatTS(rec.ExpiresAt), formatTS(rec.IdleExpiresAt), formatTS(rec.LastSeenAt), formatTS(rec.CreatedAt), rec.UserID, formatTS(version))
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err == nil && n != 1 {
		return identity.ErrInvalidCredentials
	}
	return err
}

func revokeEmailAuthSessions(ctx context.Context, tx *sql.Tx, userID, now string) error {
	_, err := tx.ExecContext(ctx, "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", now, userID)
	return err
}

func remainingCooldown(untilTS string, now time.Time, fallback time.Duration) time.Duration {
	if until, err := parseTS(untilTS); err == nil {
		if wait := until.Sub(now); wait > 0 {
			return wait
		}
	}
	return fallback
}

func remainingResendWait(issuedTS string, now time.Time) time.Duration {
	if issued, err := parseTS(issuedTS); err == nil {
		if wait := issued.Add(identity.CodeResendInterval).Sub(now); wait > 0 {
			return wait
		}
	}
	return identity.CodeResendInterval
}
