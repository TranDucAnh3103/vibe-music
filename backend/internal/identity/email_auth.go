package identity

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
	"log/slog"
	"math/big"
	"net/mail"
	"strings"
	"time"
)

const (
	CodeLogin          = "login"
	CodeReset          = "reset"
	CodeTTL            = 10 * time.Minute
	CodeResendInterval = time.Minute
	CodeLockDuration   = 15 * time.Minute
	CodeMaxAttempts    = 3
)

var (
	ErrCodeInvalid      = errors.New("invalid or expired verification code")
	ErrCodeLocked       = errors.New("verification locked for 15 minutes")
	ErrCodeRecentlySent = errors.New("wait before requesting another code")
	ErrMailUnavailable  = errors.New("authentication email unavailable")
	ErrInvalidEmail     = errors.New("invalid email address")
)

// CooldownError wraps a rate-limit or lockout sentinel error with the exact
// remaining wait duration so HTTP handlers can emit Retry-After headers.
type CooldownError struct {
	Err        error
	RetryAfter time.Duration
}

func (e *CooldownError) Error() string { return e.Err.Error() }
func (e *CooldownError) Unwrap() error { return e.Err }

// WithCooldown wraps err with a positive RetryAfter duration.
func WithCooldown(err error, wait time.Duration) error {
	if err == nil {
		return nil
	}
	if wait < time.Second {
		wait = time.Second
	}
	return &CooldownError{Err: err, RetryAfter: wait}
}

// RetryAfterSeconds returns the rounded-up wait duration in whole seconds
// encoded in err, or fallback if err carries no cooldown metadata.
func RetryAfterSeconds(err error, fallback int) int {
	var ce *CooldownError
	if errors.As(err, &ce) && ce.RetryAfter > 0 {
		secs := int((ce.RetryAfter + time.Second - 1) / time.Second)
		if secs < 1 {
			return 1
		}
		return secs
	}
	return fallback
}

type EmailCode struct {
	UserID, Purpose, ChallengeID string
	Digest                       []byte
	IssuedAt, CredentialVersion  time.Time
}

type EmailCodeCheck struct {
	Purpose, Lookup string
	Now             time.Time
	Matches         func(string, []byte) bool
	Session         *SessionRecord
	PasswordHash    string
}

type EmailCodeStore interface {
	IssueEmailCode(context.Context, EmailCode) error
	ConsumeEmailCode(context.Context, EmailCodeCheck) (*User, error)
	SetAuthEmail(context.Context, string, string, time.Time) error
	CreatePasswordSession(context.Context, SessionRecord, time.Time) error
}

type CodeMailer interface {
	SendCode(ctx context.Context, recipient, purpose, code, language string) error
}

type EmailAuth struct {
	auth       *Service
	store      EmailCodeStore
	mailer     CodeMailer
	key        []byte
	resetSlots chan struct{}
	log        *slog.Logger
}

func NewEmailAuth(auth *Service, store EmailCodeStore, mailer CodeMailer, key string) *EmailAuth {
	return &EmailAuth{auth: auth, store: store, mailer: mailer, key: []byte(key), resetSlots: make(chan struct{}, 4)}
}

func (a *EmailAuth) SetLogger(log *slog.Logger) { a.log = log }

func (a *EmailAuth) MailEnabled() bool { return a.mailer != nil }

func (a *EmailAuth) Login(ctx context.Context, username, password, language string) (*LoginResult, string, error) {
	user, err := a.auth.verifyCredentials(ctx, username, password)
	if err != nil {
		return nil, "", err
	}
	if user.AuthEmail == "" {
		result, record, err := a.auth.prepareSession()
		if err != nil {
			return nil, "", err
		}
		record.UserID = user.ID
		if err := a.store.CreatePasswordSession(ctx, record, user.UpdatedAt); err != nil {
			return nil, "", err
		}
		result.User = user.ToSafe()
		return result, "", nil
	}
	challenge, err := a.issue(ctx, user, CodeLogin, language)
	return nil, challenge, err
}

func (a *EmailAuth) VerifyLogin(ctx context.Context, challenge, code string) (*LoginResult, error) {
	result, record, err := a.auth.prepareSession()
	if err != nil {
		return nil, err
	}
	check := a.check(CodeLogin, challenge, code)
	check.Session = &record
	user, err := a.store.ConsumeEmailCode(ctx, check)
	if err != nil {
		return nil, err
	}
	result.User = user.ToSafe()
	return result, nil
}

// RequestReset performs account lookup and delivery off the request path so
// public responses do not identify accounts by success or SMTP latency.
func (a *EmailAuth) RequestReset(username, language string) {
	username = strings.TrimSpace(username)
	if a.mailer == nil || !validAccountIdentifier(username) {
		return
	}
	select {
	case a.resetSlots <- struct{}{}:
	default:
		return
	}
	go func() {
		defer func() { <-a.resetSlots }()
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		user, err := a.auth.store.FindUserByUsername(ctx, username)
		if err == nil && user.AuthEmail != "" && user.DisabledAt == nil {
			_, err := a.issue(ctx, user, CodeReset, language)
			if err != nil && !errors.Is(err, ErrMailUnavailable) && !errors.Is(err, ErrCodeRecentlySent) && !errors.Is(err, ErrCodeLocked) && a.log != nil {
				a.log.Warn("password reset code could not be issued", slog.String("error_type", fmt.Sprintf("%T", err)))
			}
		}
	}()
}

func (a *EmailAuth) ResetPassword(ctx context.Context, username, code, password string) error {
	if err := ValidatePassword(password); err != nil {
		return err
	}
	hash, err := a.auth.hasher.Hash(ctx, password)
	if err != nil {
		return err
	}
	check := a.check(CodeReset, strings.TrimSpace(username), code)
	check.PasswordHash = hash
	_, err = a.store.ConsumeEmailCode(ctx, check)
	return err
}

func validAccountIdentifier(identifier string) bool {
	if strings.Contains(identifier, "@") {
		return validateAuthEmail(identifier) == nil
	}
	return ValidateUsername(identifier) == nil
}

func validateAuthEmail(email string) error {
	address, err := mail.ParseAddress(email)
	if err != nil || address.Address != email || len(email) > 254 {
		return ErrInvalidEmail
	}
	return nil
}

func (a *EmailAuth) checkEmail(email string) error {
	if email == "" {
		return nil
	}
	if err := validateAuthEmail(email); err != nil {
		return err
	}
	if !a.MailEnabled() {
		return ErrMailUnavailable
	}
	return nil
}

func (a *EmailAuth) CreateUser(ctx context.Context, username, password string, role Role, email string) (*SafeUser, error) {
	email = strings.TrimSpace(email)
	if err := a.checkEmail(email); err != nil {
		return nil, err
	}
	return a.auth.createUser(ctx, username, password, role, email)
}

func (a *EmailAuth) SetEmail(ctx context.Context, userID, email string) error {
	email = strings.TrimSpace(email)
	if err := a.checkEmail(email); err != nil {
		return err
	}
	return a.store.SetAuthEmail(ctx, userID, email, a.auth.now())
}

func (a *EmailAuth) issue(ctx context.Context, user *User, purpose, language string) (string, error) {
	if a.mailer == nil {
		return "", ErrMailUnavailable
	}
	challenge, err := GenerateOpaqueToken()
	if err != nil {
		return "", err
	}
	code, err := generateEmailCode()
	if err != nil {
		return "", err
	}
	now := a.auth.now()
	err = a.store.IssueEmailCode(ctx, EmailCode{
		UserID: user.ID, Purpose: purpose, ChallengeID: challenge,
		Digest: a.digest(challenge, code), IssuedAt: now, CredentialVersion: user.UpdatedAt,
	})
	if err != nil {
		return "", err
	}
	if err := a.mailer.SendCode(ctx, user.AuthEmail, purpose, code, language); err != nil {
		if a.log != nil {
			a.log.Warn("authentication email delivery failed", mailErrorAttrs(purpose, err)...)
		}
		return "", ErrMailUnavailable
	}
	if a.log != nil {
		a.log.Info("authentication email accepted by SMTP", slog.String("purpose", purpose))
	}
	return challenge, nil
}

func mailErrorAttrs(purpose string, err error) []any {
	attrs := []any{
		slog.String("purpose", purpose),
		slog.String("error_type", fmt.Sprintf("%T", err)),
		slog.String("error", err.Error()),
	}
	return attrs
}

func (a *EmailAuth) check(purpose, lookup, code string) EmailCodeCheck {
	return EmailCodeCheck{
		Purpose: purpose, Lookup: lookup, Now: a.auth.now(),
		Matches: func(challenge string, digest []byte) bool {
			return hmac.Equal(a.digest(challenge, code), digest)
		},
	}
}

func (a *EmailAuth) digest(challenge, code string) []byte {
	mac := hmac.New(sha256.New, a.key)
	_, _ = mac.Write([]byte(challenge + ":" + code))
	return mac.Sum(nil)
}

func generateEmailCode() (string, error) {
	value, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", value.Int64()), nil
}
