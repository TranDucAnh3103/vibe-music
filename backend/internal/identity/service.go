package identity

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"
)

const (
	sessionTokenBytes = 32
	minPasswordLen    = 12
	maxPasswordLen    = 128
)

// Service coordinates account bootstrapping, login, session rotation, logout, and cleanup.
type Service struct {
	store   AuthStore
	hasher  *Hasher
	idleTTL time.Duration
	absTTL  time.Duration
	now     func() time.Time
}

// NewService creates an authentication Service using the provided AuthStore and Hasher.
func NewService(store AuthStore, hasher *Hasher, idleTTL, absTTL time.Duration) *Service {
	if hasher == nil {
		hasher = NewHasher()
	}
	if idleTTL <= 0 {
		idleTTL = 7 * 24 * time.Hour
	}
	if absTTL <= 0 {
		absTTL = 30 * 24 * time.Hour
	}
	if idleTTL > absTTL {
		idleTTL = absTTL
	}
	return &Service{
		store:   store,
		hasher:  hasher,
		idleTTL: idleTTL,
		absTTL:  absTTL,
		now:     func() time.Time { return time.Now().UTC() },
	}
}

// Store exposes the underlying AuthStore (used by session middleware wiring).
func (s *Service) Store() AuthStore {
	return s.store
}

// GenerateID creates a 128-bit random hex identifier.
func GenerateID() (string, error) {
	var buf [16]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return "", fmt.Errorf("generate id: %w", err)
	}
	return hex.EncodeToString(buf[:]), nil
}

// GenerateOpaqueToken creates a cryptographically random 32-byte URL-safe opaque token.
func GenerateOpaqueToken() (string, error) {
	buf := make([]byte, sessionTokenBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("generate opaque token: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}

// ValidateUsername enforces a conservative ASCII handle matching 3..32 [a-zA-Z0-9._-]
// or a valid single email address (<= 254 chars) for email-style password sign-in.
func ValidateUsername(username string) error {
	if strings.Contains(username, "@") {
		if err := validateAuthEmail(username); err != nil {
			return ErrInvalidUsername
		}
		return nil
	}
	if len(username) < 3 || len(username) > 32 {
		return ErrInvalidUsername
	}
	for i := 0; i < len(username); i++ {
		c := username[i]
		valid := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' || c == '_' || c == '-'
		if !valid {
			return ErrInvalidUsername
		}
	}
	return nil
}

// ValidatePassword enforces minimum 12 and maximum 128 byte length (mitigates Argon2id abuse).
func ValidatePassword(password string) error {
	if len(password) < minPasswordLen || len(password) > maxPasswordLen {
		return ErrWeakPassword
	}
	return nil
}

// BootstrapAdmin creates the initial administrator account (CLI-only per G-004).
// Refuses to proceed if any admin account already exists.
func (s *Service) BootstrapAdmin(ctx context.Context, username, password string) (*SafeUser, error) {
	username = strings.TrimSpace(username)
	if err := ValidateUsername(username); err != nil {
		return nil, err
	}
	if err := ValidatePassword(password); err != nil {
		return nil, err
	}

	count, err := s.store.CountAdmins(ctx)
	if err != nil {
		return nil, fmt.Errorf("count admins: %w", err)
	}
	if count > 0 {
		return nil, ErrAdminAlreadyExists
	}

	id, err := GenerateID()
	if err != nil {
		return nil, err
	}
	hash, err := s.hasher.Hash(ctx, password)
	if err != nil {
		return nil, err
	}

	now := s.now()
	user := User{
		ID:           id,
		Username:     username,
		PasswordHash: hash,
		Role:         RoleAdmin,
		CreatedAt:    now,
		UpdatedAt:    now,
	}
	if err := s.store.CreateUser(ctx, user); err != nil {
		return nil, err
	}
	safe := user.ToSafe()
	return &safe, nil
}

// Login authenticates credentials and mints a fresh rotated opaque session + CSRF token.
// Unknown or disabled accounts trigger a constant-time dummy Argon2id check (ADR-0005).
func (s *Service) Login(ctx context.Context, username, password string) (*LoginResult, error) {
	user, err := s.verifyCredentials(ctx, username, password)
	if err != nil {
		return nil, err
	}
	return s.startSession(ctx, user)
}

func (s *Service) verifyCredentials(ctx context.Context, username, password string) (*User, error) {
	username = strings.TrimSpace(username)
	if username == "" || password == "" || len(password) > maxPasswordLen {
		if err := s.hasher.DummyVerify(ctx, password); err != nil {
			return nil, err
		}
		return nil, ErrInvalidCredentials
	}

	user, err := s.store.FindUserByUsername(ctx, username)
	if err != nil {
		if errors.Is(err, ErrUserNotFound) {
			if dErr := s.hasher.DummyVerify(ctx, password); dErr != nil {
				return nil, dErr
			}
			return nil, ErrInvalidCredentials
		}
		return nil, fmt.Errorf("find user: %w", err)
	}

	if user.DisabledAt != nil {
		if dErr := s.hasher.DummyVerify(ctx, password); dErr != nil {
			return nil, dErr
		}
		return nil, ErrInvalidCredentials
	}

	ok, err := s.hasher.Verify(ctx, password, user.PasswordHash)
	if err != nil {
		if errors.Is(err, ErrInvalidHashFormat) {
			return nil, ErrInvalidCredentials
		}
		return nil, err
	}
	if !ok {
		return nil, ErrInvalidCredentials
	}

	return user, nil
}

func (s *Service) startSession(ctx context.Context, user *User) (*LoginResult, error) {
	result, record, err := s.prepareSession()
	if err != nil {
		return nil, err
	}
	record.UserID, record.Username, record.Role = user.ID, user.Username, user.Role
	if err := s.store.CreateSession(ctx, record); err != nil {
		return nil, fmt.Errorf("create session: %w", err)
	}
	result.User = user.ToSafe()
	return result, nil
}

func (s *Service) prepareSession() (*LoginResult, SessionRecord, error) {
	sessID, err := GenerateID()
	if err != nil {
		return nil, SessionRecord{}, err
	}
	rawToken, err := GenerateOpaqueToken()
	if err != nil {
		return nil, SessionRecord{}, err
	}
	csrfToken := DeriveCSRFToken(rawToken)
	now := s.now()
	absExp := now.Add(s.absTTL)
	idleExp := now.Add(s.idleTTL)
	if idleExp.After(absExp) {
		idleExp = absExp
	}

	rec := SessionRecord{
		ID: sessID,

		TokenHash:     HashToken(rawToken),
		CSRFTokenHash: HashToken(csrfToken),
		ExpiresAt:     absExp,
		IdleExpiresAt: idleExp,
		LastSeenAt:    now,
		CreatedAt:     now,
	}

	return &LoginResult{
		SessionID:    sessID,
		SessionToken: rawToken,
		CSRFToken:    csrfToken,
		ExpiresAt:    absExp,
	}, rec, nil
}

// Logout revokes the active session.
func (s *Service) Logout(ctx context.Context, sessionID string) error {
	if sessionID == "" {
		return nil
	}
	return s.store.RevokeSession(ctx, sessionID, s.now())
}

// CleanupExpiredSessions removes expired/idle/revoked session rows (G-006 periodic ticker).
func (s *Service) CleanupExpiredSessions(ctx context.Context) (int64, error) {
	return s.store.DeleteExpiredSessions(ctx, s.now())
}

// ChangePassword verifies the caller's current password, updates the Argon2id hash,
// and revokes all other active sessions belonging to the caller.
func (s *Service) ChangePassword(ctx context.Context, userID, currentSessionID, currentPassword, newPassword string) error {
	if err := ValidatePassword(newPassword); err != nil {
		return err
	}
	user, err := s.store.FindUserByID(ctx, userID)
	if err != nil {
		return err
	}
	if currentPassword == "" || len(currentPassword) > maxPasswordLen {
		if dErr := s.hasher.DummyVerify(ctx, currentPassword); dErr != nil {
			return dErr
		}
		return ErrInvalidCurrentPassword
	}
	ok, err := s.hasher.Verify(ctx, currentPassword, user.PasswordHash)
	if err != nil {
		if errors.Is(err, ErrInvalidHashFormat) {
			return ErrInvalidCurrentPassword
		}
		return err
	}
	if !ok {
		return ErrInvalidCurrentPassword
	}

	newHash, err := s.hasher.Hash(ctx, newPassword)
	if err != nil {
		return err
	}
	now := s.now()
	if err := s.store.UpdateUserPassword(ctx, userID, newHash, now); err != nil {
		return err
	}
	if err := s.store.RevokeOtherUserSessions(ctx, userID, currentSessionID, now); err != nil {
		return fmt.Errorf("revoke other sessions: %w", err)
	}
	return nil
}

// ListUserSessions returns active, non-expired sessions owned by userID.
func (s *Service) ListUserSessions(ctx context.Context, userID, currentSessionID string) ([]SafeSession, error) {
	rows, err := s.store.ListUserSessions(ctx, userID, s.now())
	if err != nil {
		return nil, err
	}
	out := make([]SafeSession, 0, len(rows))
	for _, r := range rows {
		out = append(out, SafeSession{
			ID:            r.ID,
			CreatedAt:     r.CreatedAt,
			LastSeenAt:    r.LastSeenAt,
			IdleExpiresAt: r.IdleExpiresAt,
			ExpiresAt:     r.ExpiresAt,
			Current:       r.ID == currentSessionID,
		})
	}
	return out, nil
}

// RevokeOwnSession revokes a specific session belonging strictly to userID.
func (s *Service) RevokeOwnSession(ctx context.Context, userID, sessionID string) error {
	if strings.TrimSpace(sessionID) == "" {
		return ErrSessionNotFound
	}
	return s.store.RevokeUserSessionByID(ctx, userID, sessionID, s.now())
}

// ListUsers returns JSON-safe projections of all family accounts (admin-only).
func (s *Service) ListUsers(ctx context.Context) ([]SafeUser, error) {
	users, err := s.store.ListUsers(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]SafeUser, 0, len(users))
	for _, u := range users {
		safe := u.ToSafe()
		safe.AuthEmail = u.AuthEmail
		out = append(out, safe)
	}
	return out, nil
}

// CreateUser creates a new family account (admin-only).
func (s *Service) CreateUser(ctx context.Context, username, password string, role Role) (*SafeUser, error) {
	return s.createUser(ctx, username, password, role, "")
}

func (s *Service) createUser(ctx context.Context, username, password string, role Role, email string) (*SafeUser, error) {
	username = strings.TrimSpace(username)
	if err := ValidateUsername(username); err != nil {
		return nil, err
	}
	if err := ValidatePassword(password); err != nil {
		return nil, err
	}
	if role != RoleAdmin && role != RoleMember {
		return nil, ErrInvalidRole
	}

	id, err := GenerateID()
	if err != nil {
		return nil, err
	}
	hash, err := s.hasher.Hash(ctx, password)
	if err != nil {
		return nil, err
	}
	now := s.now()
	u := User{
		ID:           id,
		AuthEmail:    email,
		Username:     username,
		PasswordHash: hash,
		Role:         role,
		CreatedAt:    now,
		UpdatedAt:    now,
	}
	if err := s.store.CreateUser(ctx, u); err != nil {
		return nil, err
	}
	safe := u.ToSafe()
	safe.AuthEmail = email
	return &safe, nil
}

// SetUserDisabled enables or disables an account (admin-only).
// Prevents self-disable and disabling the last active admin; revokes sessions on disable.
func (s *Service) SetUserDisabled(ctx context.Context, actorUserID, targetUserID string, disabled bool) (*SafeUser, error) {
	target, err := s.store.FindUserByID(ctx, targetUserID)
	if err != nil {
		return nil, err
	}
	now := s.now()
	if disabled {
		if actorUserID == targetUserID {
			return nil, ErrCannotDisableSelf
		}
		if target.Role == RoleAdmin && target.DisabledAt == nil {
			activeAdmins, cErr := s.store.CountActiveAdmins(ctx)
			if cErr != nil {
				return nil, fmt.Errorf("count active admins: %w", cErr)
			}
			if activeAdmins <= 1 {
				return nil, ErrLastActiveAdmin
			}
		}
		if err := s.store.SetUserDisabled(ctx, targetUserID, &now, now); err != nil {
			return nil, err
		}
		if err := s.store.RevokeUserSessions(ctx, targetUserID, now); err != nil {
			return nil, fmt.Errorf("revoke disabled user sessions: %w", err)
		}
		target.DisabledAt = &now
	} else {
		if err := s.store.SetUserDisabled(ctx, targetUserID, nil, now); err != nil {
			return nil, err
		}
		target.DisabledAt = nil
	}
	target.UpdatedAt = now
	safe := target.ToSafe()
	return &safe, nil
}

// AdminUpdateUserInput holds optional fields editable by an administrator.
type AdminUpdateUserInput struct {
	Username *string
	Role     *Role
	Disabled *bool
}

// AdminUpdateUser edits username, role, and/or disabled state with self & last-admin guards.
func (s *Service) AdminUpdateUser(ctx context.Context, actorUserID, targetUserID string, in AdminUpdateUserInput) (*SafeUser, error) {
	target, err := s.store.FindUserByID(ctx, targetUserID)
	if err != nil {
		return nil, err
	}
	now := s.now()
	nextUsername := target.Username
	if in.Username != nil {
		trimmed := strings.TrimSpace(*in.Username)
		if err := ValidateUsername(trimmed); err != nil {
			return nil, err
		}
		nextUsername = trimmed
	}
	nextRole := target.Role
	if in.Role != nil {
		r := Role(strings.TrimSpace(string(*in.Role)))
		if r != RoleAdmin && r != RoleMember {
			return nil, ErrInvalidRole
		}
		if actorUserID == targetUserID && r != RoleAdmin {
			return nil, ErrCannotDemoteSelf
		}
		if target.Role == RoleAdmin && r != RoleAdmin && target.DisabledAt == nil {
			activeAdmins, cErr := s.store.CountActiveAdmins(ctx)
			if cErr != nil {
				return nil, fmt.Errorf("count active admins: %w", cErr)
			}
			if activeAdmins <= 1 {
				return nil, ErrLastActiveAdmin
			}
		}
		nextRole = r
	}
	if in.Username != nil || in.Role != nil {
		if err := s.store.UpdateUserAccount(ctx, targetUserID, nextUsername, nextRole, now); err != nil {
			return nil, err
		}
		if target.Role == RoleAdmin && nextRole != RoleAdmin {
			if err := s.store.RevokeUserSessions(ctx, targetUserID, now); err != nil {
				return nil, fmt.Errorf("revoke demoted user sessions: %w", err)
			}
		}
		target.Username = nextUsername
		target.Role = nextRole
		target.UpdatedAt = now
	}
	if in.Disabled != nil {
		safe, err := s.SetUserDisabled(ctx, actorUserID, targetUserID, *in.Disabled)
		if err != nil {
			return nil, err
		}
		safe.AuthEmail = target.AuthEmail
		return safe, nil
	}
	safe := target.ToSafe()
	safe.AuthEmail = target.AuthEmail
	return &safe, nil
}

// AdminDeleteUser permanently removes a user account (cascading owned rows)
// while preventing self-deletion or removing the last active admin.
func (s *Service) AdminDeleteUser(ctx context.Context, actorUserID, targetUserID string) error {
	if actorUserID == targetUserID {
		return ErrCannotDeleteSelf
	}
	target, err := s.store.FindUserByID(ctx, targetUserID)
	if err != nil {
		return err
	}
	if target.Role == RoleAdmin && target.DisabledAt == nil {
		activeAdmins, cErr := s.store.CountActiveAdmins(ctx)
		if cErr != nil {
			return fmt.Errorf("count active admins: %w", cErr)
		}
		if activeAdmins <= 1 {
			return ErrLastActiveAdmin
		}
	}
	return s.store.DeleteUser(ctx, targetUserID)
}

// AdminResetPassword resets a target user's password and revokes all of their sessions.
func (s *Service) AdminResetPassword(ctx context.Context, targetUserID, newPassword string) error {
	if err := ValidatePassword(newPassword); err != nil {
		return err
	}
	if _, err := s.store.FindUserByID(ctx, targetUserID); err != nil {
		return err
	}
	newHash, err := s.hasher.Hash(ctx, newPassword)
	if err != nil {
		return err
	}
	now := s.now()
	if err := s.store.UpdateUserPassword(ctx, targetUserID, newHash, now); err != nil {
		return err
	}
	if err := s.store.RevokeUserSessions(ctx, targetUserID, now); err != nil {
		return fmt.Errorf("revoke reset user sessions: %w", err)
	}
	return nil
}
