package httpx

import (
	"errors"
	"net/http"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
)

func (h *AuthHandlers) RegisterRequest(store identity.RegistrationStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Email    string `json:"email"`
			Language string `json:"language"`
		}
		if err := decodeStrictJSON(r, &req); err != nil {
			WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
			return
		}
		challenge, err := h.emailAuth.RegisterRequest(r.Context(), store, req.Email, req.Language)
		if err != nil {
			h.writeEmailAuthError(w, r, err)
			return
		}
		WriteJSON(w, http.StatusAccepted, map[string]any{
			"challenge_id":         challenge,
			"resend_after_seconds": int(identity.CodeResendInterval.Seconds()),
			"expires_in_seconds":   int(identity.CodeTTL.Seconds()),
		})
	}
}

func (h *AuthHandlers) RegisterConfirm(store identity.RegistrationStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req emailCodeRequest
		if err := decodeStrictJSON(r, &req); err != nil {
			WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
			return
		}
		result, err := h.emailAuth.RegisterConfirm(r.Context(), store, req.ChallengeID, req.Code, req.Username, req.Password)
		switch {
		case errors.Is(err, identity.ErrInvalidUsername):
			WriteError(w, r, http.StatusBadRequest, "INVALID_USERNAME", err.Error())
		case errors.Is(err, identity.ErrUserExists):
			WriteError(w, r, http.StatusConflict, "USER_EXISTS", err.Error())
		case errors.Is(err, identity.ErrRegistrationUnavailable):
			WriteError(w, r, http.StatusConflict, "REGISTRATION_UNAVAILABLE", err.Error())
		case err != nil:
			h.writeEmailAuthError(w, r, err)
		default:
			h.writeSession(w, result)
		}
	}
}
