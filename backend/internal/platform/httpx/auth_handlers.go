package httpx

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
)

// AuthHandlers exposes Phase 3 authentication endpoints behind the hardened middleware stack.
type AuthHandlers struct {
	emailAuth    *identity.EmailAuth
	service      *identity.Service
	cookieSecure bool
	idleTTL      time.Duration
	log          *slog.Logger
}

// NewAuthHandlers constructs HTTP handlers for /api/v1/auth/{login,me,logout}.
func NewAuthHandlers(svc *identity.Service, cookieSecure bool, idleTTL time.Duration, log *slog.Logger, emailAuth *identity.EmailAuth) *AuthHandlers {
	return &AuthHandlers{
		service:      svc,
		emailAuth:    emailAuth,
		cookieSecure: cookieSecure,
		idleTTL:      idleTTL,
		log:          log,
	}
}

type loginRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
	Language string `json:"language"`
}

type authSessionResponse struct {
	User      identity.SafeUser `json:"user"`
	CSRFToken string            `json:"csrf_token"`
}

// HandleLogin authenticates username/password, rotates a fresh opaque session cookie,
// and returns the SafeUser projection + session-derived CSRF token.
func (h *AuthHandlers) HandleLogin(w http.ResponseWriter, r *http.Request) {
	var req loginRequest
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	if err := dec.Decode(&struct{}{}); err != io.EOF {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "unexpected trailing data")
		return
	}

	req.Username = strings.TrimSpace(req.Username)
	res, challenge, err := h.emailAuth.Login(r.Context(), req.Username, req.Password, req.Language)
	if err != nil {
		switch {
		case errors.Is(err, identity.ErrCodeLocked), errors.Is(err, identity.ErrCodeRecentlySent), errors.Is(err, identity.ErrMailUnavailable):
			h.writeEmailAuthError(w, r, err)
		case errors.Is(err, identity.ErrHasherBusy):
			WriteErrorWithRetry(w, r, http.StatusServiceUnavailable, "AUTH_BUSY", "authentication service busy; retry shortly", 2)
		case errors.Is(err, identity.ErrInvalidCredentials):
			WriteError(w, r, http.StatusUnauthorized, "INVALID_CREDENTIALS", "invalid username or password")
		default:
			if h.log != nil {
				h.log.Error("login failed",
					slog.String("request_id", RequestIDFromContext(r.Context())),
					slog.String("error", err.Error()),
				)
			}
			WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "authentication failed")
		}
		return
	}

	if challenge != "" {
		WriteJSON(w, http.StatusAccepted, map[string]any{
			"challenge_id":         challenge,
			"resend_after_seconds": int(identity.CodeResendInterval.Seconds()),
			"expires_in_seconds":   int(identity.CodeTTL.Seconds()),
		})
		return
	}
	h.writeSession(w, res)
}

func (h *AuthHandlers) writeSession(w http.ResponseWriter, res *identity.LoginResult) {
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName(h.cookieSecure),
		Value:    res.SessionToken,
		Path:     "/",
		HttpOnly: true,
		Secure:   h.cookieSecure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(time.Until(res.ExpiresAt).Seconds()),
		Expires:  res.ExpiresAt.UTC(),
	})

	WriteJSON(w, http.StatusOK, authSessionResponse{
		User:      res.User,
		CSRFToken: res.CSRFToken,
	})
}

// HandleMe returns the active authenticated session user and derived CSRF token.
// Must sit behind RequireSession middleware.
func (h *AuthHandlers) HandleMe(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	rec, ok := SessionFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	c, err := r.Cookie(SessionCookieName(h.cookieSecure))
	if err != nil || c.Value == "" {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}

	csrfToken := identity.DeriveCSRFToken(c.Value)
	if !identity.VerifyCSRFToken(csrfToken, rec.CSRFTokenHash) {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "session token invalid")
		return
	}

	WriteJSON(w, http.StatusOK, authSessionResponse{
		User: identity.SafeUser{
			ID:       principal.UserID,
			Username: principal.Username,
			Role:     principal.Role,
		},
		CSRFToken: csrfToken,
	})
}

// HandleLogout revokes the current session and clears the session cookie.
// Must sit behind RequireSession + PostAuthCSRF middleware.
func (h *AuthHandlers) HandleLogout(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	if err := h.service.Logout(r.Context(), principal.SessionID); err != nil && h.log != nil {
		h.log.Warn("logout revoke failed",
			slog.String("request_id", RequestIDFromContext(r.Context())),
			slog.String("error", err.Error()),
		)
	}

	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName(h.cookieSecure),
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		Secure:   h.cookieSecure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
		Expires:  time.Unix(0, 0).UTC(),
	})

	WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}
