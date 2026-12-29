package sqlite

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
)

func (s *AuthStore) IssueRegistrationCode(ctx context.Context, code identity.RegistrationCode) error {
	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var existing bool
	if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM users WHERE auth_email = ? COLLATE NOCASE)", code.Email).Scan(&existing); err != nil {
		return err
	}
	if existing {
		return identity.ErrRegistrationUnavailable
	}
	var issued, locked string
	var attempts int
	err = tx.QueryRowContext(ctx, "SELECT issued_at, locked_until, attempts FROM registration_codes WHERE email = ?", code.Email).Scan(&issued, &locked, &attempts)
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
	if locked != "" || issued < formatTS(code.IssuedAt.Add(-24*time.Hour)) {
		attempts = 0
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM registration_codes WHERE expires_at < ? AND locked_until <= ?", formatTS(code.IssuedAt.Add(-24*time.Hour)), now); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO registration_codes (email, challenge_id, digest, issued_at, expires_at, attempts)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT (email) DO UPDATE SET challenge_id = excluded.challenge_id, digest = excluded.digest,
			issued_at = excluded.issued_at, expires_at = excluded.expires_at, attempts = excluded.attempts, locked_until = ''
	`, code.Email, code.ChallengeID, code.Digest, now, formatTS(code.IssuedAt.Add(identity.CodeTTL)), attempts); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *AuthStore) CompleteRegistration(ctx context.Context, challenge string, at time.Time, match func([]byte) bool, user identity.User, rec identity.SessionRecord) (*identity.User, error) {
	tx, err := s.db.Writer.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	var email, expires, locked string
	var digest []byte
	var attempts int
	err = tx.QueryRowContext(ctx, `
		SELECT email, digest, expires_at, locked_until, attempts FROM registration_codes WHERE challenge_id = ?
	`, challenge).Scan(&email, &digest, &expires, &locked, &attempts)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, identity.ErrCodeInvalid
	}
	if err != nil {
		return nil, err
	}
	now := formatTS(at)
	if locked > now {
		return nil, identity.WithCooldown(identity.ErrCodeLocked, remainingCooldown(locked, at, identity.CodeLockDuration))
	}
	if expires <= now {
		return nil, identity.ErrCodeInvalid
	}
	if !match(digest) {
		attempts++
		result := identity.ErrCodeInvalid
		if attempts >= identity.CodeMaxAttempts {
			locked = formatTS(at.Add(identity.CodeLockDuration))
			result = identity.WithCooldown(identity.ErrCodeLocked, identity.CodeLockDuration)
		}
		if _, err := tx.ExecContext(ctx, "UPDATE registration_codes SET attempts = ?, locked_until = ? WHERE challenge_id = ?", attempts, locked, challenge); err != nil {
			return nil, err
		}
		if err := tx.Commit(); err != nil {
			return nil, err
		}
		return nil, result
	}
	var occupied, populated bool
	err = tx.QueryRowContext(ctx, `
		SELECT EXISTS(SELECT 1 FROM users WHERE auth_email = ? COLLATE NOCASE), EXISTS(SELECT 1 FROM users)
	`, email).Scan(&occupied, &populated)
	if err != nil {
		return nil, err
	}
	if occupied {
		return nil, identity.ErrRegistrationUnavailable
	}

	user.Role = identity.RoleMember
	if !populated {
		user.Role = identity.RoleAdmin
	}
	user.AuthEmail = email
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO users (id, username, password_hash, role, created_at, updated_at, auth_email) VALUES (?, ?, ?, ?, ?, ?, ?)
	`, user.ID, user.Username, user.PasswordHash, user.Role, now, now, user.AuthEmail); err != nil {
		if strings.Contains(err.Error(), "users.username") {
			return nil, identity.ErrUserExists
		}
		return nil, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO sessions (id, user_id, token_hash, csrf_token_hash, expires_at, idle_expires_at, last_seen_at, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
	`, rec.ID, user.ID, rec.TokenHash, rec.CSRFTokenHash, formatTS(rec.ExpiresAt), formatTS(rec.IdleExpiresAt), formatTS(rec.LastSeenAt), formatTS(rec.CreatedAt)); err != nil {
		return nil, err
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM registration_codes WHERE challenge_id = ?", challenge); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return &user, nil
}
