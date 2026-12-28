package sqlite

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
	"github.com/mypop-music/mypop-music/backend/internal/platform/migrations"
)

func TestAuthStoreLifecycle(t *testing.T) {
	ctx := context.Background()
	db, err := Open(ctx, filepath.Join(t.TempDir(), "auth.db"), 2)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer func() { _ = db.Close(ctx, nil) }()

	if err := migrations.Up(ctx, db.Writer); err != nil {
		t.Fatalf("migrations.Up: %v", err)
	}

	store := NewAuthStore(db)
	now := time.Now().UTC().Truncate(time.Millisecond)

	u := identity.User{
		ID:           "u-1",
		Username:     "AdminUser",
		PasswordHash: "$argon2id$v=19$m=32768,t=2,p=1$c2FsdA$a2V5",
		Role:         identity.RoleAdmin,
		CreatedAt:    now,
		UpdatedAt:    now,
	}
	if err := store.CreateUser(ctx, u); err != nil {
		t.Fatalf("CreateUser: %v", err)
	}

	// Case-insensitive uniqueness enforcement.
	dup := u
	dup.ID = "u-2"
	dup.Username = "adminuser"
	if err := store.CreateUser(ctx, dup); !errors.Is(err, identity.ErrUserExists) {
		t.Fatalf("expected ErrUserExists, got %v", err)
	}

	// Lookup case-insensitively on Reader pool.
	found, err := store.FindUserByUsername(ctx, "adminuser")
	if err != nil || found.ID != "u-1" {
		t.Fatalf("FindUserByUsername failed: user=%+v err=%v", found, err)
	}

	count, err := store.CountAdmins(ctx)
	if err != nil || count != 1 {
		t.Fatalf("expected 1 admin, got %d err=%v", count, err)
	}

	rawToken := "test-raw-token"
	sess := identity.SessionRecord{
		ID:            "s-1",
		UserID:        "u-1",
		TokenHash:     identity.HashToken(rawToken),
		CSRFTokenHash: identity.HashToken(identity.DeriveCSRFToken(rawToken)),
		ExpiresAt:     now.Add(24 * time.Hour),
		IdleExpiresAt: now.Add(time.Hour),
		LastSeenAt:    now,
		CreatedAt:     now,
	}
	if err := store.CreateSession(ctx, sess); err != nil {
		t.Fatalf("CreateSession: %v", err)
	}

	got, err := store.LookupByTokenHash(ctx, sess.TokenHash)
	if err != nil || got.Username != "AdminUser" || got.Role != identity.RoleAdmin {
		t.Fatalf("LookupByTokenHash failed: rec=%+v err=%v", got, err)
	}

	newSeen := now.Add(15 * time.Minute)
	newIdle := newSeen.Add(time.Hour)
	if err := store.TouchLastSeen(ctx, "s-1", newSeen, newIdle); err != nil {
		t.Fatalf("TouchLastSeen: %v", err)
	}

	if err := store.RevokeSession(ctx, "s-1", newSeen); err != nil {
		t.Fatalf("RevokeSession: %v", err)
	}
	deleted, err := store.DeleteExpiredSessions(ctx, newSeen)
	if err != nil || deleted != 1 {
		t.Fatalf("expected 1 deleted session, got %d err=%v", deleted, err)
	}
	if _, err := store.LookupByTokenHash(ctx, sess.TokenHash); !errors.Is(err, identity.ErrSessionNotFound) {
		t.Fatalf("expected ErrSessionNotFound after deletion, got %v", err)
	}
}
