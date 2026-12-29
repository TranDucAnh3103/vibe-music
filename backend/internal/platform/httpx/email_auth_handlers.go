package httpx

import (
	"errors"
	"net/http"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
)

type emailCodeRequest struct {
	Username    string `json:"username"`
	Language    string `json:"language"`
	ChallengeID string `json:"challenge_id"`
	Code        string `json:"code"`
	Password    string `json:"password"`
}

func (h *AuthHandlers) HandleVerifyCode(w http.ResponseWriter, r *http.Request) {
	var req emailCodeRequest
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	res, err := h.emailAuth.VerifyLogin(r.Context(), req.ChallengeID, req.Code)
	if err != nil {
		h.writeEmailAuthError(w, r, err)
		return
	}
	h.writeSession(w, res)
}

func (h *AuthHandlers) HandleRequestReset(w http.ResponseWriter, r *http.Request) {
	var req emailCodeRequest
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	if !h.emailAuth.MailEnabled() {
		h.writeEmailAuthError(w, r, identity.ErrMailUnavailable)
		return
	}
	h.emailAuth.RequestReset(req.Username, req.Language)
	WriteJSON(w, http.StatusAccepted, map[string]any{
		"status":               "accepted",
		"resend_after_seconds": int(identity.CodeResendInterval.Seconds()),
		"expires_in_seconds":   int(identity.CodeTTL.Seconds()),
	})
}

func (h *AuthHandlers) HandleConfirmReset(w http.ResponseWriter, r *http.Request) {
	var req emailCodeRequest
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	if err := h.emailAuth.ResetPassword(r.Context(), req.Username, req.Code, req.Password); err != nil {
		h.writeEmailAuthError(w, r, err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *AuthHandlers) HandleSetAuthEmail(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email *string `json:"email"`
	}
	if err := decodeStrictJSON(r, &req); err != nil || req.Email == nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "an email field is required")
		return
	}
	if err := h.emailAuth.SetEmail(r.Context(), r.PathValue("id"), *req.Email); err != nil {
		h.writeEmailAuthError(w, r, err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *AuthHandlers) writeEmailAuthError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, identity.ErrCodeInvalid):
		WriteError(w, r, http.StatusUnauthorized, "OTP_INVALID", "invalid or expired verification code")
	case errors.Is(err, identity.ErrCodeLocked):
		wait := identity.RetryAfterSeconds(err, int(identity.CodeLockDuration.Seconds()))
		WriteErrorWithRetry(w, r, http.StatusTooManyRequests, "OTP_LOCKED", "verification locked for 15 minutes", wait)
	case errors.Is(err, identity.ErrCodeRecentlySent):
		wait := identity.RetryAfterSeconds(err, int(identity.CodeResendInterval.Seconds()))
		WriteErrorWithRetry(w, r, http.StatusTooManyRequests, "OTP_RECENTLY_SENT", "wait before requesting another code", wait)
	case errors.Is(err, identity.ErrMailUnavailable):
		WriteError(w, r, http.StatusServiceUnavailable, "MAIL_UNAVAILABLE", "authentication email unavailable")
	case errors.Is(err, identity.ErrInvalidEmail):
		WriteError(w, r, http.StatusBadRequest, "INVALID_EMAIL", "invalid email address")
	case errors.Is(err, identity.ErrUserNotFound):
		WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "user not found")
	case errors.Is(err, identity.ErrWeakPassword):
		WriteError(w, r, http.StatusBadRequest, "WEAK_PASSWORD", err.Error())
	case errors.Is(err, identity.ErrHasherBusy):
		WriteError(w, r, http.StatusServiceUnavailable, "AUTH_BUSY", "authentication service busy")
	default:
		WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "authentication failed")
	}
}
