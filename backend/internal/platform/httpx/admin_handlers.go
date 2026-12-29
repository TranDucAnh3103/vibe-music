package httpx

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
)

func decodeStrictJSON(r *http.Request, dst any) error {
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return err
	}
	if err := dec.Decode(&struct{}{}); err != io.EOF {
		return errors.New("unexpected trailing data")
	}
	return nil
}

// AccountHandlers exposes authenticated self-service account & admin user endpoints.
type AccountHandlers struct {
	emailAuth *identity.EmailAuth
	service   *identity.Service
	log       *slog.Logger
}

// NewAccountHandlers constructs handlers for password change, session listing/revoking,
// and admin family account management.
func NewAccountHandlers(svc *identity.Service, log *slog.Logger, emailAuth *identity.EmailAuth) *AccountHandlers {
	return &AccountHandlers{service: svc, log: log, emailAuth: emailAuth}
}

type changePasswordRequest struct {
	CurrentPassword string `json:"current_password"`
	NewPassword     string `json:"new_password"`
}

// HandleChangePassword updates the authenticated user's password and revokes other sessions.
func (h *AccountHandlers) HandleChangePassword(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	var req changePasswordRequest
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}

	err := h.service.ChangePassword(r.Context(), principal.UserID, principal.SessionID, req.CurrentPassword, req.NewPassword)
	if err != nil {
		switch {
		case errors.Is(err, identity.ErrHasherBusy):
			w.Header().Set("Retry-After", "2")
			WriteError(w, r, http.StatusServiceUnavailable, "AUTH_BUSY", "authentication service busy; retry shortly")
		case errors.Is(err, identity.ErrInvalidCurrentPassword):
			WriteError(w, r, http.StatusUnauthorized, "INVALID_CURRENT_PASSWORD", "current password is incorrect")
		case errors.Is(err, identity.ErrWeakPassword):
			WriteError(w, r, http.StatusBadRequest, "WEAK_PASSWORD", err.Error())
		default:
			if h.log != nil {
				h.log.Error("change password failed", slog.String("request_id", RequestIDFromContext(r.Context())), slog.String("error", err.Error()))
			}
			WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to update password")
		}
		return
	}
	WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// HandleListSessions returns active sessions belonging to the authenticated caller.
func (h *AccountHandlers) HandleListSessions(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	sessions, err := h.service.ListUserSessions(r.Context(), principal.UserID, principal.SessionID)
	if err != nil {
		if h.log != nil {
			h.log.Error("list sessions failed", slog.String("request_id", RequestIDFromContext(r.Context())), slog.String("error", err.Error()))
		}
		WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to load sessions")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"sessions": sessions})
}

// HandleRevokeSession revokes one of the authenticated caller's active sessions.
func (h *AccountHandlers) HandleRevokeSession(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	sessionID := strings.TrimSpace(r.PathValue("id"))
	if sessionID == "" {
		WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "session id is required")
		return
	}
	if err := h.service.RevokeOwnSession(r.Context(), principal.UserID, sessionID); err != nil {
		if errors.Is(err, identity.ErrSessionNotFound) {
			WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "session not found")
			return
		}
		if h.log != nil {
			h.log.Error("revoke session failed", slog.String("request_id", RequestIDFromContext(r.Context())), slog.String("error", err.Error()))
		}
		WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to revoke session")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// HandleListUsers returns all family accounts (admin-only).
func (h *AccountHandlers) HandleListUsers(w http.ResponseWriter, r *http.Request) {
	users, err := h.service.ListUsers(r.Context())
	if err != nil {
		if h.log != nil {
			h.log.Error("list users failed", slog.String("request_id", RequestIDFromContext(r.Context())), slog.String("error", err.Error()))
		}
		WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to load users")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"users": users})
}

type createUserRequest struct {
	Email    string `json:"email"`
	Username string `json:"username"`
	Password string `json:"password"`
	Role     string `json:"role"`
}

// HandleCreateUser creates a new family account (admin-only).
func (h *AccountHandlers) HandleCreateUser(w http.ResponseWriter, r *http.Request) {
	var req createUserRequest
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	role := identity.Role(strings.TrimSpace(req.Role))
	if role == "" {
		role = identity.RoleMember
	}

	user, err := h.emailAuth.CreateUser(r.Context(), req.Username, req.Password, role, req.Email)
	if err != nil {
		switch {
		case errors.Is(err, identity.ErrHasherBusy):
			w.Header().Set("Retry-After", "2")
			WriteError(w, r, http.StatusServiceUnavailable, "AUTH_BUSY", "authentication service busy; retry shortly")
		case errors.Is(err, identity.ErrInvalidUsername), errors.Is(err, identity.ErrWeakPassword), errors.Is(err, identity.ErrInvalidRole):
			WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		case errors.Is(err, identity.ErrMailUnavailable):
			WriteError(w, r, http.StatusServiceUnavailable, "MAIL_UNAVAILABLE", err.Error())
		case errors.Is(err, identity.ErrInvalidEmail):
			WriteError(w, r, http.StatusBadRequest, "INVALID_EMAIL", err.Error())
		case errors.Is(err, identity.ErrUserExists):
			WriteError(w, r, http.StatusConflict, "USER_EXISTS", err.Error())
		default:
			if h.log != nil {
				h.log.Error("create user failed", slog.String("request_id", RequestIDFromContext(r.Context())), slog.String("error", err.Error()))
			}
			WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to create user")
		}
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"user": user})
}

type updateUserRequest struct {
	Username *string `json:"username,omitempty"`
	Role     *string `json:"role,omitempty"`
	Disabled *bool   `json:"disabled,omitempty"`
}

// HandleUpdateUser updates username, role, and/or disabled status on a family account (admin-only).
func (h *AccountHandlers) HandleUpdateUser(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	targetID := strings.TrimSpace(r.PathValue("id"))
	if targetID == "" {
		WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "user id is required")
		return
	}
	var req updateUserRequest
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	if req.Username == nil && req.Role == nil && req.Disabled == nil {
		WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "no account fields provided")
		return
	}
	var rolePtr *identity.Role
	if req.Role != nil {
		rv := identity.Role(strings.TrimSpace(*req.Role))
		rolePtr = &rv
	}

	updated, err := h.service.AdminUpdateUser(r.Context(), principal.UserID, targetID, identity.AdminUpdateUserInput{
		Username: req.Username,
		Role:     rolePtr,
		Disabled: req.Disabled,
	})
	if err != nil {
		switch {
		case errors.Is(err, identity.ErrUserNotFound):
			WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "user not found")
		case errors.Is(err, identity.ErrUserExists):
			WriteError(w, r, http.StatusConflict, "USER_EXISTS", err.Error())
		case errors.Is(err, identity.ErrInvalidUsername), errors.Is(err, identity.ErrInvalidRole):
			WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		case errors.Is(err, identity.ErrCannotDisableSelf), errors.Is(err, identity.ErrCannotDemoteSelf), errors.Is(err, identity.ErrLastActiveAdmin):
			WriteError(w, r, http.StatusBadRequest, "OPERATION_NOT_ALLOWED", err.Error())
		default:
			if h.log != nil {
				h.log.Error("update user failed", slog.String("request_id", RequestIDFromContext(r.Context())), slog.String("error", err.Error()))
			}
			WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to update user")
		}
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"user": updated})
}

// HandleDeleteUser permanently removes a family account (admin-only).
func (h *AccountHandlers) HandleDeleteUser(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	targetID := strings.TrimSpace(r.PathValue("id"))
	if targetID == "" {
		WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "user id is required")
		return
	}
	if err := h.service.AdminDeleteUser(r.Context(), principal.UserID, targetID); err != nil {
		switch {
		case errors.Is(err, identity.ErrUserNotFound):
			WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "user not found")
		case errors.Is(err, identity.ErrCannotDeleteSelf), errors.Is(err, identity.ErrLastActiveAdmin):
			WriteError(w, r, http.StatusBadRequest, "OPERATION_NOT_ALLOWED", err.Error())
		default:
			if h.log != nil {
				h.log.Error("delete user failed", slog.String("request_id", RequestIDFromContext(r.Context())), slog.String("error", err.Error()))
			}
			WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to delete user")
		}
		return
	}
	WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

type resetPasswordRequest struct {
	NewPassword string `json:"new_password"`
}

// HandleResetUserPassword resets a target user's password and revokes all their sessions (admin-only).
func (h *AccountHandlers) HandleResetUserPassword(w http.ResponseWriter, r *http.Request) {
	targetID := strings.TrimSpace(r.PathValue("id"))
	if targetID == "" {
		WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "user id is required")
		return
	}
	var req resetPasswordRequest
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}

	if err := h.service.AdminResetPassword(r.Context(), targetID, req.NewPassword); err != nil {
		switch {
		case errors.Is(err, identity.ErrHasherBusy):
			w.Header().Set("Retry-After", "2")
			WriteError(w, r, http.StatusServiceUnavailable, "AUTH_BUSY", "authentication service busy; retry shortly")
		case errors.Is(err, identity.ErrUserNotFound):
			WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "user not found")
		case errors.Is(err, identity.ErrWeakPassword):
			WriteError(w, r, http.StatusBadRequest, "WEAK_PASSWORD", err.Error())
		default:
			if h.log != nil {
				h.log.Error("reset user password failed", slog.String("request_id", RequestIDFromContext(r.Context())), slog.String("error", err.Error()))
			}
			WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to reset password")
		}
		return
	}
	WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}
