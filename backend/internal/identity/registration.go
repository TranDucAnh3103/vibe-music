package identity

import (
	"context"
	"crypto/hmac"
	"errors"
	"strings"
	"time"
)

const CodeRegister = "register"

var ErrRegistrationUnavailable = errors.New("registration unavailable for this email")

type RegistrationCode struct {
	Email, ChallengeID string
	Digest             []byte
	IssuedAt           time.Time
}

type RegistrationStore interface {
	IssueRegistrationCode(context.Context, RegistrationCode) error
	CompleteRegistration(context.Context, string, time.Time, func([]byte) bool, User, SessionRecord) (*User, error)
}

func (a *EmailAuth) RegisterRequest(ctx context.Context, store RegistrationStore, email, language string) (string, error) {
	email = strings.ToLower(strings.TrimSpace(email))
	if email == "" {
		return "", ErrInvalidEmail
	}
	if err := a.checkEmail(email); err != nil {
		return "", err
	}
	challenge, err := GenerateOpaqueToken()
	if err != nil {
		return "", err
	}
	code, err := generateEmailCode()
	if err != nil {
		return "", err
	}
	err = store.IssueRegistrationCode(ctx, RegistrationCode{Email: email, ChallengeID: challenge, Digest: a.digest(challenge, code), IssuedAt: a.auth.now()})
	if errors.Is(err, ErrRegistrationUnavailable) {
		// Keep the public response identical for addresses already associated with an account.
		return challenge, nil
	}
	if err != nil {
		return "", err
	}
	if err := a.mailer.SendCode(ctx, email, CodeRegister, code, language); err != nil {
		if a.log != nil {
			a.log.Warn("registration email delivery failed", mailErrorAttrs(CodeRegister, err)...)
		}
		return "", ErrMailUnavailable
	}
	return challenge, nil
}

func (a *EmailAuth) RegisterConfirm(ctx context.Context, store RegistrationStore, challenge, code, username, password string) (*LoginResult, error) {
	username = strings.TrimSpace(username)
	if err := ValidateUsername(username); err != nil {
		return nil, err
	}
	if err := ValidatePassword(password); err != nil {
		return nil, err
	}
	hash, err := a.auth.hasher.Hash(ctx, password)
	if err != nil {
		return nil, err
	}
	id, err := GenerateID()
	if err != nil {
		return nil, err
	}
	result, session, err := a.auth.prepareSession()
	if err != nil {
		return nil, err
	}
	now := a.auth.now()
	user, err := store.CompleteRegistration(ctx, challenge, now, func(expected []byte) bool {
		return hmac.Equal(expected, a.digest(challenge, code))
	}, User{ID: id, Username: username, PasswordHash: hash, CreatedAt: now, UpdatedAt: now}, session)
	if err != nil {
		return nil, err
	}
	result.User = user.ToSafe()
	return result, nil
}
