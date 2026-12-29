package httpx

import (
	"errors"
	"net/http"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

func ResumeHandler(store ports.ResumeStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		principal, ok := identity.PrincipalFromContext(r.Context())
		if !ok {
			WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
			return
		}
		var result *ports.PlaybackResume
		var err error
		if r.Method == http.MethodGet {
			result, err = store.GetResume(r.Context(), principal.UserID)
		} else {
			var req ports.PlaybackResume
			if err := decodeStrictJSON(r, &req); err != nil || req.Version < 0 || req.Position < 0 || req.Position > 604800 {
				WriteError(w, r, http.StatusBadRequest, "INVALID_RESUME", "invalid playback resume")
				return
			}
			req.Track = sanitizeTrackSnapshot(req.Track)
			if req.Track.TrackID == "" {
				WriteError(w, r, http.StatusBadRequest, "INVALID_RESUME", "track id is required")
				return
			}
			result, err = store.SaveResume(r.Context(), principal.UserID, req)
		}
		switch {
		case errors.Is(err, ports.ErrResumeConflict):
			WriteError(w, r, http.StatusConflict, "RESUME_CONFLICT", "playback resume updated elsewhere")
		case err != nil:
			WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "could not sync playback resume")
		default:
			WriteJSON(w, http.StatusOK, map[string]any{"resume": result})
		}
	}
}

func SpokenHandler(store ports.SpokenStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		principal, ok := identity.PrincipalFromContext(r.Context())
		if !ok {
			WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
			return
		}
		id := r.PathValue("id")
		var result any = map[string]string{"status": "ok"}
		var err error
		if r.Method == http.MethodGet {
			var progress *ports.PlaybackResume
			progress, err = store.GetSpokenResume(r.Context(), principal.UserID, id)
			result = map[string]any{"resume": progress}
		} else {
			var req struct {
				Kind string `json:"kind"`
			}
			if err := decodeStrictJSON(r, &req); err != nil ||
				(req.Kind != "music" && req.Kind != "audiobook" && req.Kind != "podcast") {
				WriteError(w, r, http.StatusBadRequest, "INVALID_KIND", "invalid playlist kind")
				return
			}
			err = store.SetPlaylistKind(r.Context(), principal.UserID, id, req.Kind)
		}
		writeShareResult(w, r, result, err)
	}
}
