package identity

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"time"
)

// Role enumerates supported family account roles (ADR-0001).
type Role string

const (
	RoleAdmin  Role = "admin"
	RoleMember Role = "member"
)

// Domain errors for identity, authentication, and bootstrap flows.
var (
	ErrSessionNotFound        = errors.New("session not found")
	ErrUserNotFound           = errors.New("user not found")
	ErrUserExists             = errors.New("username already exists")
	ErrAdminAlreadyExists     = errors.New("admin user already exists")
	ErrInvalidCredentials     = errors.New("invalid username or password")
	ErrInvalidCurrentPassword = errors.New("current password is incorrect")
	ErrInvalidUsername        = errors.New("username must be 3-32 characters matching [a-zA-Z0-9._-]")
	ErrWeakPassword           = errors.New("password must be between 12 and 128 characters")
	ErrInvalidRole            = errors.New("role must be admin or member")
	ErrCannotDisableSelf      = errors.New("cannot disable your own account")
	ErrCannotDeleteSelf       = errors.New("cannot delete your own account")
	ErrCannotDemoteSelf       = errors.New("cannot demote your own admin role")
	ErrLastActiveAdmin        = errors.New("cannot disable the last active admin account")
	ErrForbidden              = errors.New("forbidden")
)

// Principal represents the authenticated user placed in request context.
type Principal struct {
	UserID    string
	Username  string
	Role      Role
	SessionID string
}

// User represents a persisted account record including its Argon2id password hash.
// Never serialize User directly to HTTP responses; use SafeUser.
type User struct {
	AuthEmail    string
	ID           string
	Username     string
	PasswordHash string
	Role         Role
	DisabledAt   *time.Time
	CreatedAt    time.Time
	UpdatedAt    time.Time
}

// SafeUser is the JSON-safe projection returned to API callers.
type SafeUser struct {
	AuthEmail string    `json:"auth_email,omitempty"`
	ID        string    `json:"id"`
	Username  string    `json:"username"`
	Role      Role      `json:"role"`
	Disabled  bool      `json:"disabled"`
	CreatedAt time.Time `json:"created_at,omitempty"`
}

// ToSafe strips credential material before serialization.
func (u User) ToSafe() SafeUser {
	return SafeUser{
		ID:        u.ID,
		Username:  u.Username,
		Role:      u.Role,
		Disabled:  u.DisabledAt != nil,
		CreatedAt: u.CreatedAt,
	}
}

// SafeSession is the JSON-safe projection of an active session (no token hashes exposed).
type SafeSession struct {
	ID            string    `json:"id"`
	CreatedAt     time.Time `json:"created_at"`
	LastSeenAt    time.Time `json:"last_seen_at"`
	IdleExpiresAt time.Time `json:"idle_expires_at"`
	ExpiresAt     time.Time `json:"expires_at"`
	Current       bool      `json:"current"`
}

// SessionRecord stores hashed session & CSRF material plus lifecycle timestamps.
// Raw opaque tokens are never stored server-side (ADR-0005).
type SessionRecord struct {
	ID            string
	UserID        string
	Username      string
	Role          Role
	TokenHash     string
	CSRFTokenHash string
	ExpiresAt     time.Time
	IdleExpiresAt time.Time
	LastSeenAt    time.Time
	RevokedAt     *time.Time
	CreatedAt     time.Time
}

// LoginResult returns the newly minted opaque session token, session-derived CSRF token,
// and JSON-safe user projection.
type LoginResult struct {
	User         SafeUser
	SessionID    string
	SessionToken string
	CSRFToken    string
	ExpiresAt    time.Time
}

// SessionStore is the minimal middleware contract used by RequireSession.
type SessionStore interface {
	LookupByTokenHash(ctx context.Context, tokenHash string) (*SessionRecord, error)
	TouchLastSeen(ctx context.Context, sessionID string, now time.Time, newIdleExpiry time.Time) error
}

// AuthStore extends SessionStore with full user/session persistence.
type AuthStore interface {
	SessionStore
	CreateUser(ctx context.Context, u User) error
	FindUserByID(ctx context.Context, userID string) (*User, error)
	FindUserByUsername(ctx context.Context, username string) (*User, error)
	ListUsers(ctx context.Context) ([]User, error)
	UpdateUserPassword(ctx context.Context, userID, passwordHash string, updatedAt time.Time) error
	SetUserDisabled(ctx context.Context, userID string, disabledAt *time.Time, updatedAt time.Time) error
	UpdateUserAccount(ctx context.Context, userID, username string, role Role, updatedAt time.Time) error
	DeleteUser(ctx context.Context, userID string) error
	CountAdmins(ctx context.Context) (int, error)
	CountActiveAdmins(ctx context.Context) (int, error)
	CreateSession(ctx context.Context, s SessionRecord) error
	ListUserSessions(ctx context.Context, userID string, now time.Time) ([]SessionRecord, error)
	RevokeSession(ctx context.Context, sessionID string, revokedAt time.Time) error
	RevokeUserSessionByID(ctx context.Context, userID, sessionID string, revokedAt time.Time) error
	RevokeOtherUserSessions(ctx context.Context, userID, keepSessionID string, revokedAt time.Time) error
	RevokeUserSessions(ctx context.Context, userID string, revokedAt time.Time) error
	DeleteExpiredSessions(ctx context.Context, now time.Time) (int64, error)
}

// HashToken returns the hex-encoded SHA-256 hash of a raw opaque token.
func HashToken(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

// DeriveCSRFToken deterministically derives a session-bound synchronizer CSRF token
// from the raw opaque session token using HMAC-SHA256. This avoids persisting raw CSRF
// secrets in SQLite while allowing /api/v1/auth/me to restore the CSRF token across reloads.
func DeriveCSRFToken(rawSessionToken string) string {
	mac := hmac.New(sha256.New, []byte(rawSessionToken))
	_, _ = mac.Write([]byte("mypop-csrf-v1"))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

// VerifyCSRFToken compares the SHA-256 hash of presentedToken against expectedHash
// in constant time.
func VerifyCSRFToken(presentedToken, expectedHash string) bool {
	if presentedToken == "" || expectedHash == "" {
		return false
	}
	actual := HashToken(presentedToken)
	if len(actual) != len(expectedHash) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(actual), []byte(expectedHash)) == 1
}

type principalKey struct{}

// WithPrincipal attaches an authenticated Principal to ctx.
func WithPrincipal(ctx context.Context, p Principal) context.Context {
	return context.WithValue(ctx, principalKey{}, p)
}

// PrincipalFromContext retrieves the authenticated Principal if present.
func PrincipalFromContext(ctx context.Context) (Principal, bool) {
	p, ok := ctx.Value(principalKey{}).(Principal)
	return p, ok
}
