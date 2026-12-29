package identity

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

type memAuthStore struct {
	users    map[string]User
	sessions map[string]SessionRecord
}

func newMemAuthStore() *memAuthStore {
	return &memAuthStore{
		users:    make(map[string]User),
		sessions: make(map[string]SessionRecord),
	}
}

func (m *memAuthStore) CreateUser(_ context.Context, u User) error {
	key := strings.ToLower(u.Username)
	if _, exists := m.users[key]; exists {
		return ErrUserExists
	}
	m.users[key] = u
	return nil
}

func (m *memAuthStore) FindUserByID(_ context.Context, userID string) (*User, error) {
	for _, u := range m.users {
		if u.ID == userID {
			cp := u
			return &cp, nil
		}
	}
	return nil, ErrUserNotFound
}

func (m *memAuthStore) FindUserByUsername(_ context.Context, username string) (*User, error) {
	u, ok := m.users[strings.ToLower(username)]
	if !ok {
		return nil, ErrUserNotFound
	}
	cp := u
	return &cp, nil
}

func (m *memAuthStore) ListUsers(_ context.Context) ([]User, error) {
	out := make([]User, 0, len(m.users))
	for _, u := range m.users {
		out = append(out, u)
	}
	return out, nil
}

func (m *memAuthStore) UpdateUserPassword(_ context.Context, userID, passwordHash string, updatedAt time.Time) error {
	for k, u := range m.users {
		if u.ID == userID {
			u.PasswordHash = passwordHash
			u.UpdatedAt = updatedAt
			m.users[k] = u
			return nil
		}
	}
	return ErrUserNotFound
}

func (m *memAuthStore) SetUserDisabled(_ context.Context, userID string, disabledAt *time.Time, updatedAt time.Time) error {
	for k, u := range m.users {
		if u.ID == userID {
			u.DisabledAt = disabledAt
			u.UpdatedAt = updatedAt
			m.users[k] = u
			return nil
		}
	}
	return ErrUserNotFound
}

func (m *memAuthStore) UpdateUserAccount(_ context.Context, userID, username string, role Role, updatedAt time.Time) error {
	for k, u := range m.users {
		if u.ID == userID {
			delete(m.users, k)
			u.Username = username
			u.Role = role
			u.UpdatedAt = updatedAt
			m.users[username] = u
			return nil
		}
	}
	return ErrUserNotFound
}

func (m *memAuthStore) DeleteUser(_ context.Context, userID string) error {
	for k, u := range m.users {
		if u.ID == userID {
			delete(m.users, k)
			return nil
		}
	}
	return ErrUserNotFound
}

func (m *memAuthStore) CountAdmins(_ context.Context) (int, error) {
	count := 0
	for _, u := range m.users {
		if u.Role == RoleAdmin {
			count++
		}
	}
	return count, nil
}

func (m *memAuthStore) CountActiveAdmins(_ context.Context) (int, error) {
	count := 0
	for _, u := range m.users {
		if u.Role == RoleAdmin && u.DisabledAt == nil {
			count++
		}
	}
	return count, nil
}

func (m *memAuthStore) ListUserSessions(_ context.Context, userID string, now time.Time) ([]SessionRecord, error) {
	out := make([]SessionRecord, 0)
	for _, s := range m.sessions {
		if s.UserID == userID && s.RevokedAt == nil && s.ExpiresAt.After(now) && s.IdleExpiresAt.After(now) {
			out = append(out, s)
		}
	}
	return out, nil
}

func (m *memAuthStore) RevokeUserSessionByID(_ context.Context, userID, sessionID string, revokedAt time.Time) error {
	s, ok := m.sessions[sessionID]
	if !ok || s.UserID != userID || s.RevokedAt != nil {
		return ErrSessionNotFound
	}
	s.RevokedAt = &revokedAt
	m.sessions[sessionID] = s
	return nil
}

func (m *memAuthStore) RevokeOtherUserSessions(_ context.Context, userID, keepSessionID string, revokedAt time.Time) error {
	for id, s := range m.sessions {
		if s.UserID == userID && id != keepSessionID && s.RevokedAt == nil {
			s.RevokedAt = &revokedAt
			m.sessions[id] = s
		}
	}
	return nil
}

func (m *memAuthStore) CreateSession(_ context.Context, s SessionRecord) error {
	m.sessions[s.ID] = s
	return nil
}

func (m *memAuthStore) LookupByTokenHash(_ context.Context, tokenHash string) (*SessionRecord, error) {
	for _, s := range m.sessions {
		if s.TokenHash == tokenHash {
			cp := s
			return &cp, nil
		}
	}
	return nil, ErrSessionNotFound
}

func (m *memAuthStore) TouchLastSeen(_ context.Context, sessionID string, now, newIdle time.Time) error {
	s, ok := m.sessions[sessionID]
	if !ok {
		return ErrSessionNotFound
	}
	s.LastSeenAt = now
	s.IdleExpiresAt = newIdle
	m.sessions[sessionID] = s
	return nil
}

func (m *memAuthStore) RevokeSession(_ context.Context, sessionID string, revokedAt time.Time) error {
	s, ok := m.sessions[sessionID]
	if !ok {
		return ErrSessionNotFound
	}
	s.RevokedAt = &revokedAt
	m.sessions[sessionID] = s
	return nil
}

func (m *memAuthStore) RevokeUserSessions(_ context.Context, userID string, revokedAt time.Time) error {
	for id, s := range m.sessions {
		if s.UserID == userID {
			s.RevokedAt = &revokedAt
			m.sessions[id] = s
		}
	}
	return nil
}

func (m *memAuthStore) DeleteExpiredSessions(_ context.Context, now time.Time) (int64, error) {
	var deleted int64
	for id, s := range m.sessions {
		if s.RevokedAt != nil || !s.ExpiresAt.After(now) || !s.IdleExpiresAt.After(now) {
			delete(m.sessions, id)
			deleted++
		}
	}
	return deleted, nil
}

func TestServiceBootstrapLoginLogoutLifecycle(t *testing.T) {
	store := newMemAuthStore()
	// Small Argon2id cost strictly for fast unit test execution.
	hasher := NewHasherWithOptions(8192, 1, 1, 2, 2*time.Second)
	svc := NewService(store, hasher, time.Hour, 24*time.Hour)
	now := time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)
	svc.now = func() time.Time { return now }

	// Reject weak password & bad username.
	if _, err := svc.BootstrapAdmin(context.Background(), "ab", "valid-password-123"); !errors.Is(err, ErrInvalidUsername) {
		t.Fatalf("expected ErrInvalidUsername, got %v", err)
	}
	if _, err := svc.BootstrapAdmin(context.Background(), "admin", "short"); !errors.Is(err, ErrWeakPassword) {
		t.Fatalf("expected ErrWeakPassword, got %v", err)
	}

	// Bootstrap first admin succeeds.
	admin, err := svc.BootstrapAdmin(context.Background(), "admin", "super-strong-password-123")
	if err != nil {
		t.Fatalf("BootstrapAdmin failed: %v", err)
	}
	if admin.Role != RoleAdmin || admin.Username != "admin" {
		t.Fatalf("unexpected admin user: %+v", admin)
	}

	// Second bootstrap is rejected.
	if _, err := svc.BootstrapAdmin(context.Background(), "admin2", "another-strong-pass-456"); !errors.Is(err, ErrAdminAlreadyExists) {
		t.Fatalf("expected ErrAdminAlreadyExists, got %v", err)
	}

	// Unknown user and wrong password both return ErrInvalidCredentials.
	if _, err := svc.Login(context.Background(), "nobody", "super-strong-password-123"); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("expected ErrInvalidCredentials for unknown user, got %v", err)
	}
	if _, err := svc.Login(context.Background(), "admin", "wrong-password-123"); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("expected ErrInvalidCredentials for wrong password, got %v", err)
	}

	// Valid login mints opaque session & deterministic derived CSRF token.
	res, err := svc.Login(context.Background(), "ADMIN", "super-strong-password-123")
	if err != nil {
		t.Fatalf("Login failed: %v", err)
	}
	if res.SessionToken == "" || res.CSRFToken == "" {
		t.Fatal("expected non-empty session & csrf tokens")
	}
	if derived := DeriveCSRFToken(res.SessionToken); derived != res.CSRFToken {
		t.Fatal("DeriveCSRFToken was not deterministic")
	}
	rec, err := store.LookupByTokenHash(context.Background(), HashToken(res.SessionToken))
	if err != nil {
		t.Fatalf("session not persisted: %v", err)
	}
	if !VerifyCSRFToken(res.CSRFToken, rec.CSRFTokenHash) {
		t.Fatal("stored CSRF hash did not verify derived CSRF token")
	}

	// Logout revokes and cleanup removes revoked session.
	if err := svc.Logout(context.Background(), res.SessionID); err != nil {
		t.Fatalf("Logout failed: %v", err)
	}
	removed, err := svc.CleanupExpiredSessions(context.Background())
	if err != nil || removed != 1 {
		t.Fatalf("expected 1 revoked session cleaned up, got %d err=%v", removed, err)
	}

	// Disabled user cannot log in.
	u := store.users["admin"]
	disabledAt := now
	u.DisabledAt = &disabledAt
	store.users["admin"] = u
	if _, err := svc.Login(context.Background(), "admin", "super-strong-password-123"); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("expected ErrInvalidCredentials for disabled user, got %v", err)
	}
}

func TestServiceAccountManagementAndPasswordChange(t *testing.T) {
	ctx := context.Background()
	store := newMemAuthStore()
	hasher := NewHasherWithOptions(8192, 1, 1, 2, 2*time.Second)
	svc := NewService(store, hasher, time.Hour, 24*time.Hour)
	now := time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)
	svc.now = func() time.Time { return now }

	admin, err := svc.BootstrapAdmin(ctx, "admin", "admin-password-123")
	if err != nil {
		t.Fatalf("BootstrapAdmin: %v", err)
	}
	member, err := svc.CreateUser(ctx, "alice", "alice-password-123", RoleMember)
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}

	// Self-disable blocked.
	if _, err := svc.SetUserDisabled(ctx, admin.ID, admin.ID, true); !errors.Is(err, ErrCannotDisableSelf) {
		t.Fatalf("expected ErrCannotDisableSelf, got %v", err)
	}
	// Last active admin disable blocked even by another actor ID.
	if _, err := svc.SetUserDisabled(ctx, member.ID, admin.ID, true); !errors.Is(err, ErrLastActiveAdmin) {
		t.Fatalf("expected ErrLastActiveAdmin, got %v", err)
	}

	// Two sessions for alice.
	s1, err := svc.Login(ctx, "alice", "alice-password-123")
	if err != nil {
		t.Fatalf("Login s1: %v", err)
	}
	s2, err := svc.Login(ctx, "alice", "alice-password-123")
	if err != nil {
		t.Fatalf("Login s2: %v", err)
	}
	sessions, err := svc.ListUserSessions(ctx, member.ID, s1.SessionID)
	if err != nil || len(sessions) != 2 {
		t.Fatalf("expected 2 sessions, got %d err=%v", len(sessions), err)
	}

	// Wrong current password rejected.
	if err := svc.ChangePassword(ctx, member.ID, s1.SessionID, "wrong-password-123", "new-alice-pass-456"); !errors.Is(err, ErrInvalidCurrentPassword) {
		t.Fatalf("expected ErrInvalidCurrentPassword, got %v", err)
	}
	// Change password revokes s2 while keeping s1.
	if err := svc.ChangePassword(ctx, member.ID, s1.SessionID, "alice-password-123", "new-alice-pass-456"); err != nil {
		t.Fatalf("ChangePassword: %v", err)
	}
	sessions, err = svc.ListUserSessions(ctx, member.ID, s1.SessionID)
	if err != nil || len(sessions) != 1 || sessions[0].ID != s1.SessionID || !sessions[0].Current {
		t.Fatalf("expected only current session s1 active, got %+v err=%v", sessions, err)
	}
	// Cannot revoke another user's session.
	if err := svc.RevokeOwnSession(ctx, admin.ID, s1.SessionID); !errors.Is(err, ErrSessionNotFound) {
		t.Fatalf("expected ErrSessionNotFound for cross-user revoke, got %v", err)
	}
	// Admin disables alice -> revokes s1 and blocks login.
	if _, err := svc.SetUserDisabled(ctx, admin.ID, member.ID, true); err != nil {
		t.Fatalf("SetUserDisabled(true): %v", err)
	}
	if _, err := svc.Login(ctx, "alice", "new-alice-pass-456"); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("expected ErrInvalidCredentials for disabled member, got %v", err)
	}
	// Re-enable and admin reset password.
	if _, err := svc.SetUserDisabled(ctx, admin.ID, member.ID, false); err != nil {
		t.Fatalf("SetUserDisabled(false): %v", err)
	}
	if err := svc.AdminResetPassword(ctx, member.ID, "reset-alice-pass-789"); err != nil {
		t.Fatalf("AdminResetPassword: %v", err)
	}
	if _, err := svc.Login(ctx, "alice", "reset-alice-pass-789"); err != nil {
		t.Fatalf("expected login with reset password to succeed, got %v", err)
	}
	_ = s2
}

func TestServiceEmailFormatUsernameBootstrapAndLogin(t *testing.T) {
	ctx := context.Background()
	store := newMemAuthStore()
	hasher := NewHasherWithOptions(8192, 1, 1, 2, 2*time.Second)
	svc := NewService(store, hasher, time.Hour, 24*time.Hour)

	for _, bad := range []string{"bad@", "@example.com", "Name <a@example.com>", "a b@example.com"} {
		if _, err := svc.BootstrapAdmin(ctx, bad, "valid-password-123"); !errors.Is(err, ErrInvalidUsername) {
			t.Fatalf("expected ErrInvalidUsername for %q, got %v", bad, err)
		}
	}

	admin, err := svc.BootstrapAdmin(ctx, "admin@example.com", "super-strong-password-123")
	if err != nil {
		t.Fatalf("BootstrapAdmin with email username failed: %v", err)
	}
	if admin.Role != RoleAdmin || admin.Username != "admin@example.com" {
		t.Fatalf("unexpected admin user: %+v", admin)
	}

	res, err := svc.Login(ctx, "ADMIN@EXAMPLE.COM", "super-strong-password-123")
	if err != nil {
		t.Fatalf("case-insensitive email username login failed: %v", err)
	}
	if res.User.ID != admin.ID {
		t.Fatalf("unexpected logged-in user ID: %s", res.User.ID)
	}
}
