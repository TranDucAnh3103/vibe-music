package httpx

import (
	"net/http"
	"strings"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

type CollectionHandlers struct {
	Store ports.CollectionStore
}

func (h CollectionHandlers) List(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	items, err := h.Store.ListCollections(r.Context(), principal.UserID)
	if err != nil {
		WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to load saved collections")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"collections": items})
}

func (h CollectionHandlers) Mutate(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	kind, id := r.PathValue("kind"), r.PathValue("id")
	if (kind != "album" && kind != "artist") || (strings.TrimSpace(id) == "" || len(id) > maxTrackIDLen) {
		WriteError(w, r, http.StatusBadRequest, "INVALID_COLLECTION", "invalid collection")
		return
	}
	var err error
	if r.Method == http.MethodDelete {
		err = h.Store.RemoveCollection(r.Context(), principal.UserID, kind, id)
	} else {
		var item ports.SavedCollection
		if err := decodeStrictJSON(r, &item); err != nil || strings.TrimSpace(item.Name) == "" || len(item.Name) > 512 || len(item.Subtitle) > 512 || len(item.CoverArtID) > 256 {
			WriteError(w, r, http.StatusBadRequest, "INVALID_COLLECTION", "invalid collection metadata")
			return
		}
		item.Kind, item.ID = kind, id
		err = h.Store.SaveCollection(r.Context(), principal.UserID, item)
	}
	if err != nil {
		WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to update saved collection")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}
