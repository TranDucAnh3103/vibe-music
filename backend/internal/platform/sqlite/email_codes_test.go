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

func TestEmailCodeLockSurvivesReissueAndConsumesOnce(t *testing.T) {
	ctx := context.Background()
	db, err := Open(ctx, filepath.Join(t.TempDir(), "otp.db"), 2)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close(ctx, nil) }()
	if err := migrations.Up(ctx, db.Writer); err != nil {
		t.Fatal(err)
	}
	store := NewAuthStore(db)
	now := time.Now().UTC()
	user := identity.User{ID: "user-1", Username: "listener", Role: identity.RoleMember, PasswordHash: "original", CreatedAt: now, UpdatedAt: now}
	if err := store.CreateUser(ctx, user); err != nil {
		t.Fatal(err)
	}
	if err := store.SetAuthEmail(ctx, user.ID, "listener@example.test", now); err != nil {
		t.Fatal(err)
	}
	issue := func(id string, at time.Time) error {
		return store.IssueEmailCode(ctx, identity.EmailCode{UserID: user.ID, Purpose: identity.CodeLogin, ChallengeID: id, Digest: []byte("digest"), IssuedAt: at, CredentialVersion: now})
	}
	verify := func(id string, at time.Time, correct bool, sessionID string) error {
		_, err := store.ConsumeEmailCode(ctx, identity.EmailCodeCheck{
			Purpose: identity.CodeLogin, Lookup: id, Now: at,
			Matches: func(string, []byte) bool { return correct },
			Session: &identity.SessionRecord{ID: sessionID, TokenHash: sessionID + "-token", CSRFTokenHash: "csrf", ExpiresAt: at.Add(time.Hour), IdleExpiresAt: at.Add(time.Hour), CreatedAt: at, LastSeenAt: at},
		})
		return err
	}
	mustMatch := func(got, want error) {
		t.Helper()
		if !errors.Is(got, want) {
			t.Fatalf("got %v, want %v", got, want)
		}
	}
	mustMatch(issue("first", now), nil)
	mustMatch(verify("first", now, false, ""), identity.ErrCodeInvalid)
	mustMatch(verify("first", now, false, ""), identity.ErrCodeInvalid)
	soonErr := issue("too-soon", now.Add(15*time.Second))
	mustMatch(soonErr, identity.ErrCodeRecentlySent)
	if wait := identity.RetryAfterSeconds(soonErr, 0); wait != 45 {
		t.Fatalf("expected remaining resend cooldown 45s, got %ds", wait)
	}
	next := now.Add(identity.CodeResendInterval)
	mustMatch(issue("second", next), nil)
	mustMatch(verify("first", next, true, "stale"), identity.ErrCodeInvalid)
	mustMatch(verify("second", next, false, ""), identity.ErrCodeLocked)
	mustMatch(verify("second", next, true, "locked"), identity.ErrCodeLocked)
	lockErr := issue("early", next.Add(identity.CodeLockDuration-time.Second))
	mustMatch(lockErr, identity.ErrCodeLocked)
	if wait := identity.RetryAfterSeconds(lockErr, 0); wait != 1 {
		t.Fatalf("expected remaining lock cooldown 1s, got %ds", wait)
	}
	unlocked := next.Add(identity.CodeLockDuration)
	mustMatch(issue("third", unlocked), nil)
	mustMatch(verify("third", unlocked, true, "verified"), nil)
	mustMatch(verify("third", unlocked, true, "replay"), identity.ErrCodeInvalid)
	if _, err := store.LookupByTokenHash(ctx, "verified-token"); err != nil {
		t.Fatalf("verified login has no session: %v", err)
	}
	mustMatch(store.IssueEmailCode(ctx, identity.EmailCode{UserID: user.ID, Purpose: identity.CodeReset, ChallengeID: "reset", Digest: []byte("digest"), IssuedAt: unlocked, CredentialVersion: now}), nil)
	_, err = store.ConsumeEmailCode(ctx, identity.EmailCodeCheck{Purpose: identity.CodeReset, Lookup: user.Username, Now: unlocked, Matches: func(string, []byte) bool { return true }, PasswordHash: "replacement"})
	mustMatch(err, nil)
	after, err := store.FindUserByID(ctx, user.ID)
	if err != nil || after.PasswordHash != "replacement" {
		t.Fatalf("reset did not update password: %v", err)
	}
	sessions, err := store.ListUserSessions(ctx, user.ID, unlocked)
	if err != nil || len(sessions) != 0 {
		t.Fatalf("reset left active sessions: %d, %v", len(sessions), err)
	}
}

type receivedCode struct {
	to, purpose, code, language string
}

type inboxFixture chan receivedCode

func (in inboxFixture) SendCode(ctx context.Context, to, purpose, code, language string) error {
	select {
	case in <- receivedCode{to, purpose, code, language}:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func TestEmailAuthLoginAndPasswordRecovery(t *testing.T) {
	ctx := context.Background()
	db, err := Open(ctx, filepath.Join(t.TempDir(), "email-auth.db"), 2)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close(ctx, nil) }()
	if err := migrations.Up(ctx, db.Writer); err != nil {
		t.Fatal(err)
	}
	store := NewAuthStore(db)
	auth := identity.NewService(store, identity.NewHasherWithOptions(8192, 1, 1, 2, 2*time.Second), time.Hour, 24*time.Hour)
	account, err := auth.BootstrapAdmin(ctx, "family-owner", "original-password-fixture")
	if err != nil {
		t.Fatal(err)
	}
	inbox := make(inboxFixture, 2)
	service := identity.NewEmailAuth(auth, store, inbox, "a-private-fixed-key-only-for-this-test")
	if err := service.SetEmail(ctx, account.ID, "listener@example.test"); err != nil {
		t.Fatal(err)
	}
	readCode := func() receivedCode {
		t.Helper()
		select {
		case message := <-inbox:
			if len(message.code) != 6 || message.to != "listener@example.test" || message.language != "vi" {
				t.Fatalf("unexpected message metadata: %s, %s", message.purpose, message.language)
			}
			return message
		case <-time.After(3 * time.Second):
			t.Fatal("no email was delivered")
			return receivedCode{}
		}
	}
	login, challenge, err := service.Login(ctx, "Listener@Example.Test", "original-password-fixture", "vi")
	if err != nil || login != nil || challenge == "" {
		t.Fatalf("password step did not issue a challenge: %v", err)
	}
	if sessions, err := store.ListUserSessions(ctx, account.ID, time.Now()); err != nil || len(sessions) > 0 {
		t.Fatalf("password step minted a session: %v", err)
	}
	message := readCode()
	if message.purpose != identity.CodeLogin {
		t.Fatal("wrong login email type")
	}
	result, err := service.VerifyLogin(ctx, challenge, message.code)
	if err != nil || result.User.ID != account.ID || result.User.AuthEmail != "" {
		t.Fatalf("verification did not return a safe session: %v", err)
	}
	if _, err := service.VerifyLogin(ctx, challenge, message.code); !errors.Is(err, identity.ErrCodeInvalid) {
		t.Fatalf("OTP reused: %v", err)
	}
	service.RequestReset("listener@example.test", "vi")
	message = readCode()
	if message.purpose != identity.CodeReset {
		t.Fatal("wrong reset email type")
	}
	if err := service.ResetPassword(ctx, "Listener@Example.Test", message.code, "replacement-fixture-password"); err != nil {
		t.Fatal(err)
	}
	if record, err := store.LookupByTokenHash(ctx, identity.HashToken(result.SessionToken)); err != nil || record.RevokedAt == nil {
		t.Fatalf("pre-reset session still valid or unexpected lookup failure: %v", err)
	}
	if _, _, err := service.Login(ctx, "Listener@Example.Test", "original-password-fixture", "vi"); !errors.Is(err, identity.ErrInvalidCredentials) {
		t.Fatalf("pre-reset password did not fail: %v", err)
	}
}

func TestVerifiedRegistrationAllocatesSingleFirstAdmin(t *testing.T) {
	ctx := context.Background()
	db, err := Open(ctx, filepath.Join(t.TempDir(), "registration.db"), 2)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close(ctx, nil) }()
	if err := migrations.Up(ctx, db.Writer); err != nil {
		t.Fatal(err)
	}
	store := NewAuthStore(db)
	auth := identity.NewService(store, identity.NewHasherWithOptions(8192, 1, 1, 2, 2*time.Second), time.Hour, 24*time.Hour)
	inbox := make(inboxFixture, 2)
	service := identity.NewEmailAuth(auth, store, inbox, "a-private-fixed-key-only-for-this-test")
	type signup struct{ challenge, code, username string }
	var pending []signup
	for _, name := range []string{"first", "second"} {
		challenge, err := service.RegisterRequest(ctx, store, name+"@example.test", "vi")
		if err != nil {
			t.Fatal(err)
		}
		email := <-inbox
		if email.purpose != identity.CodeRegister {
			t.Fatal("unexpected template purpose")
		}
		pending = append(pending, signup{challenge, email.code, name})
	}
	first := pending[0]
	if _, err := service.RegisterConfirm(ctx, store, first.challenge, first.code, first.username, "12345678"); !errors.Is(err, identity.ErrWeakPassword) {
		t.Fatalf("short password returned %v", err)
	}
	type outcome struct {
		login *identity.LoginResult
		err   error
	}
	results := make(chan outcome, 2)
	for _, attempt := range pending {
		go func() {
			login, err := service.RegisterConfirm(ctx, store, attempt.challenge, attempt.code, attempt.username, "long-fixture-password")
			results <- outcome{login, err}
		}()
	}
	roles := map[identity.Role]int{}
	for range pending {
		result := <-results
		if result.err != nil {
			t.Fatal(result.err)
		}
		roles[result.login.User.Role]++
	}
	if roles[identity.RoleAdmin] != 1 || roles[identity.RoleMember] != 1 {
		t.Fatalf("unexpected roles: %v", roles)
	}
	if _, err := service.RegisterConfirm(ctx, store, first.challenge, first.code, "replayed", "long-fixture-password"); !errors.Is(err, identity.ErrCodeInvalid) {
		t.Fatalf("registration code replay returned %v", err)
	}
}
