package httpx

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strings"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

type ShareHandlers struct {
	Store        ports.PlaylistShareStore
	CanReadTrack func(context.Context, string) bool
}

func (h ShareHandlers) Manage(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	id := r.PathValue("id")
	var result any = map[string]string{"status": "ok"}
	var err error
	switch r.Method {
	case http.MethodGet:
		var shares []ports.PlaylistShare
		shares, err = h.Store.ListPlaylistShares(r.Context(), principal.UserID, id)
		result = map[string]any{"shares": shares}
	case http.MethodPost:
		var req struct {
			Username string `json:"username"`
			CanEdit  bool   `json:"can_edit"`
		}
		if err := decodeStrictJSON(r, &req); err != nil || identity.ValidateUsername(strings.TrimSpace(req.Username)) != nil {
			WriteError(w, r, http.StatusBadRequest, "INVALID_USERNAME", "enter a valid username")
			return
		}
		err = h.Store.SharePlaylist(r.Context(), principal.UserID, id, strings.TrimSpace(req.Username), req.CanEdit)
	case http.MethodDelete:
		err = h.Store.UnsharePlaylist(r.Context(), principal.UserID, id, r.PathValue("recipient"))
	}
	writeShareResult(w, r, result, err)
}

func (h ShareHandlers) Read(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	if id := r.PathValue("id"); id != "" {
		item, err := h.Store.GetSharedPlaylist(r.Context(), principal.UserID, id)
		if err == nil && h.CanReadTrack != nil {
			item.Tracks = slices.DeleteFunc(item.Tracks, func(track ports.PlaylistTrack) bool {
				return !h.CanReadTrack(r.Context(), track.TrackID)
			})
			item.TrackCount = len(item.Tracks)
			if !h.CanReadTrack(r.Context(), item.CoverArtID) {
				item.CoverArtID = ""
			}
		}
		writeShareResult(w, r, item, err)
		return
	}
	items, err := h.Store.ListSharedPlaylists(r.Context(), principal.UserID)
	if err == nil && h.CanReadTrack != nil {
		for i := range items {
			if items[i].CoverArtID != "" && !h.CanReadTrack(r.Context(), items[i].CoverArtID) {
				items[i].CoverArtID = ""
			}
		}
	}
	writeShareResult(w, r, map[string]any{"playlists": items}, err)
}

func writeShareResult(w http.ResponseWriter, r *http.Request, result any, err error) {
	switch {
	case errors.Is(err, ports.ErrNotFound):
		WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "playlist or recipient not found")
	case err != nil:
		WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to load or update shared playlists")
	default:
		WriteJSON(w, http.StatusOK, result)
	}
}
