package identity

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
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

// ErrSessionNotFound indicates an absent, expired, or revoked session.
var ErrSessionNotFound = errors.New("session not found")

// Principal represents the authenticated user placed in request context.
type Principal struct {
	UserID    string
	Username  string
	Role      Role
	SessionID string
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
}

// SessionStore is the persistence contract implemented by SQLite in Phase 3
// and by fake/in-memory stores in BaseCore tests (ADR-0004 / ADR-0005 / ARCH-014).
type SessionStore interface {
	LookupByTokenHash(ctx context.Context, tokenHash string) (*SessionRecord, error)
	TouchLastSeen(ctx context.Context, sessionID string, now time.Time, newIdleExpiry time.Time) error
}

// HashToken returns the hex-encoded SHA-256 hash of a raw opaque token.
func HashToken(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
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
