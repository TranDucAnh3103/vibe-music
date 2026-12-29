package httpx

import (
	"encoding/json"
	"net/http"
	"strconv"
)

// ErrorBody is the canonical safe JSON error envelope (ADR-0007).
// Stack traces and internal error details are never sent to clients.
type ErrorBody struct {
	Code              string   `json:"code"`
	Message           string   `json:"message"`
	RequestID         string   `json:"request_id,omitempty"`
	RetryAfterSeconds int      `json:"retry_after_seconds,omitempty"`
	Details           []string `json:"details"`
}

type errorEnvelope struct {
	Error ErrorBody `json:"error"`
}

// WriteError emits the canonical JSON error envelope with Cache-Control: no-store.
func WriteError(w http.ResponseWriter, r *http.Request, status int, code, message string) {
	WriteErrorWithRetry(w, r, status, code, message, 0)
}

// WriteErrorWithRetry emits the canonical JSON error envelope and, when retryAfterSec > 0,
// includes both the HTTP Retry-After header and error.retry_after_seconds.
func WriteErrorWithRetry(w http.ResponseWriter, r *http.Request, status int, code, message string, retryAfterSec int) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "private, no-store")
	if retryAfterSec > 0 {
		w.Header().Set("Retry-After", strconv.Itoa(retryAfterSec))
	}
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(errorEnvelope{
		Error: ErrorBody{
			Code:              code,
			Message:           message,
			RequestID:         RequestIDFromContext(r.Context()),
			RetryAfterSeconds: retryAfterSec,
			Details:           []string{},
		},
	})
}

// WriteJSON writes a JSON response using stdlib encoding/json (v1).
func WriteJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "private, no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
