package httpx

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

func PlaylistBatchHandler(store ports.PlaylistBatchStore) http.HandlerFunc {
	return playlistBatchHandler(store.ApplyPlaylistTrackChanges)
}

func (h ShareHandlers) Batch() http.HandlerFunc {
	return playlistBatchHandler(func(ctx context.Context, user, playlist string, changes ports.PlaylistTrackChanges) error {
		var canRead func(string) bool
		if h.CanReadTrack != nil {
			canRead = func(id string) bool { return h.CanReadTrack(ctx, id) }
		}
		return h.Store.ApplySharedPlaylistTrackChanges(ctx, user, playlist, changes, canRead)
	})
}

func playlistBatchHandler(apply func(context.Context, string, string, ports.PlaylistTrackChanges) error) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		principal, ok := identity.PrincipalFromContext(r.Context())
		if !ok {
			WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
			return
		}
		var changes ports.PlaylistTrackChanges
		if err := decodeStrictJSON(r, &changes); err != nil || len(changes.Insert)+len(changes.Remove) == 0 || len(changes.Insert)+len(changes.Remove) > 100 {
			WriteError(w, r, http.StatusBadRequest, "INVALID_BATCH", "provide between 1 and 100 changes")
			return
		}
		version, err := time.Parse(time.RFC3339Nano, changes.Version)
		if err != nil {
			WriteError(w, r, http.StatusBadRequest, "INVALID_BATCH", "invalid playlist version")
			return
		}
		changes.Version = version.UTC().Format("2006-01-02T15:04:05.000000000Z")
		for i := range changes.Insert {
			track := &changes.Insert[i]
			track.TrackSnapshot = sanitizeTrackSnapshot(track.TrackSnapshot)
			if track.TrackID == "" {
				WriteError(w, r, http.StatusBadRequest, "INVALID_BATCH", "track id is required")
				return
			}
			track.EntryID, err = identity.GenerateID()
			if err != nil {
				WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to prepare playlist update")
				return
			}
		}
		err = apply(r.Context(), principal.UserID, r.PathValue("id"), changes)
		switch {
		case errors.Is(err, ports.ErrNotFound):
			WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "playlist not found")
		case errors.Is(err, ports.ErrPlaylistChanged):
			WriteError(w, r, http.StatusConflict, "PLAYLIST_CHANGED", "playlist changed; reload and retry")
		case err != nil:
			WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to update playlist")
		default:
			WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
		}
	}
}
