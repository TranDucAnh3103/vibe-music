package httpx

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

const (
	maxPlaylistNameLen = 120
	maxPlaylistDescLen = 500
	maxTrackIDLen      = 128
	maxMetaFieldLen    = 256
)

// MusicHandlers exposes user-scoped favorites, playlists, and play history endpoints.
type MusicHandlers struct {
	store   ports.MusicStore
	catalog trackLookup
	log     *slog.Logger
}

// NewMusicHandlers constructs MusicHandlers backed by ports.MusicStore.
func NewMusicHandlers(store ports.MusicStore, log *slog.Logger) *MusicHandlers {
	return &MusicHandlers{store: store, log: log}
}

func (h *MusicHandlers) WithCatalog(catalog trackLookup) *MusicHandlers {
	h.catalog = catalog
	return h
}

func sanitizeTrackSnapshot(t ports.TrackSnapshot) ports.TrackSnapshot {
	clip := func(s string, maxLen int) string {
		s = strings.TrimSpace(s)
		if len(s) > maxLen {
			return s[:maxLen]
		}
		return s
	}
	dur := t.DurationSec
	if dur < 0 {
		dur = 0
	}
	return ports.TrackSnapshot{
		TrackID:     clip(t.TrackID, maxTrackIDLen),
		Title:       clip(t.Title, maxMetaFieldLen),
		Artist:      clip(t.Artist, maxMetaFieldLen),
		Album:       clip(t.Album, maxMetaFieldLen),
		AlbumID:     clip(t.AlbumID, maxTrackIDLen),
		CoverArtID:  clip(t.CoverArtID, maxTrackIDLen),
		DurationSec: dur,
	}
}

func (h *MusicHandlers) internalErr(w http.ResponseWriter, r *http.Request, op string, err error) {
	if h.log != nil {
		h.log.Error("music store operation failed",
			slog.String("op", op),
			slog.String("request_id", RequestIDFromContext(r.Context())),
			slog.String("error", err.Error()),
		)
	}
	WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "operation failed")
}

// HandleListFavorites handles GET /api/v1/favorites.
func (h *MusicHandlers) HandleListFavorites(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	items, err := h.store.ListFavorites(r.Context(), principal.UserID)
	if err != nil {
		h.internalErr(w, r, "list_favorites", err)
		return
	}
	items = availableSnapshots(r.Context(), h.catalog, items, func(track ports.FavoriteTrack) string { return track.TrackID })
	WriteJSON(w, http.StatusOK, map[string]any{"favorites": items})
}

// HandleAddFavorite handles PUT /api/v1/favorites/{trackID}.
func (h *MusicHandlers) HandleAddFavorite(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	trackID := strings.TrimSpace(r.PathValue("trackID"))
	if trackID == "" || len(trackID) > maxTrackIDLen {
		WriteError(w, r, http.StatusBadRequest, "INVALID_TRACK_ID", "track id is invalid")
		return
	}

	var body ports.TrackSnapshot
	if r.ContentLength > 0 {
		if err := decodeStrictJSON(r, &body); err != nil {
			WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
			return
		}
	}
	body.TrackID = trackID
	snap := sanitizeTrackSnapshot(body)
	if err := h.store.AddFavorite(r.Context(), principal.UserID, snap); err != nil {
		h.internalErr(w, r, "add_favorite", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"status": "ok", "track_id": trackID})
}

// HandleRemoveFavorite handles DELETE /api/v1/favorites/{trackID}.
func (h *MusicHandlers) HandleRemoveFavorite(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	trackID := strings.TrimSpace(r.PathValue("trackID"))
	if trackID == "" || len(trackID) > maxTrackIDLen {
		WriteError(w, r, http.StatusBadRequest, "INVALID_TRACK_ID", "track id is invalid")
		return
	}
	if err := h.store.RemoveFavorite(r.Context(), principal.UserID, trackID); err != nil {
		h.internalErr(w, r, "remove_favorite", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// HandleClearFavorites handles DELETE /api/v1/favorites.
func (h *MusicHandlers) HandleClearFavorites(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	if err := h.store.ClearFavorites(r.Context(), principal.UserID); err != nil {
		h.internalErr(w, r, "clear_favorites", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// HandleListPlaylists handles GET /api/v1/playlists.
func (h *MusicHandlers) HandleListPlaylists(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	playlists, err := h.store.ListPlaylists(r.Context(), principal.UserID)
	if err != nil {
		h.internalErr(w, r, "list_playlists", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"playlists": playlists})
}

type playlistInput struct {
	Name        string `json:"name"`
	Description string `json:"description"`
}

func validatePlaylistInput(in playlistInput) (string, string, string) {
	name := strings.TrimSpace(in.Name)
	desc := strings.TrimSpace(in.Description)
	if len(name) < 1 || len(name) > maxPlaylistNameLen {
		return "", "", "playlist name must be between 1 and 120 characters"
	}
	if len(desc) > maxPlaylistDescLen {
		return "", "", "playlist description must be at most 500 characters"
	}
	return name, desc, ""
}

// HandleCreatePlaylist handles POST /api/v1/playlists.
func (h *MusicHandlers) HandleCreatePlaylist(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	var req playlistInput
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	name, desc, vErr := validatePlaylistInput(req)
	if vErr != "" {
		WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", vErr)
		return
	}
	id, err := identity.GenerateID()
	if err != nil {
		h.internalErr(w, r, "generate_playlist_id", err)
		return
	}
	pl, err := h.store.CreatePlaylist(r.Context(), principal.UserID, id, name, desc)
	if err != nil {
		h.internalErr(w, r, "create_playlist", err)
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"playlist": pl})
}

// HandleGetPlaylist handles GET /api/v1/playlists/{id}.
func (h *MusicHandlers) HandleGetPlaylist(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	detail, err := h.store.GetPlaylist(r.Context(), principal.UserID, id)
	if err != nil {
		if errors.Is(err, ports.ErrNotFound) {
			WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "playlist not found")
			return
		}
		h.internalErr(w, r, "get_playlist", err)
		return
	}
	WriteJSON(w, http.StatusOK, detail)
}

// HandleUpdatePlaylist handles PATCH /api/v1/playlists/{id}.
func (h *MusicHandlers) HandleUpdatePlaylist(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	var req playlistInput
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	name, desc, vErr := validatePlaylistInput(req)
	if vErr != "" {
		WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", vErr)
		return
	}
	pl, err := h.store.UpdatePlaylist(r.Context(), principal.UserID, id, name, desc)
	if err != nil {
		if errors.Is(err, ports.ErrNotFound) {
			WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "playlist not found")
			return
		}
		h.internalErr(w, r, "update_playlist", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"playlist": pl})
}

// HandleDeletePlaylist handles DELETE /api/v1/playlists/{id}.
func (h *MusicHandlers) HandleDeletePlaylist(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if err := h.store.DeletePlaylist(r.Context(), principal.UserID, id); err != nil {
		if errors.Is(err, ports.ErrNotFound) {
			WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "playlist not found")
			return
		}
		h.internalErr(w, r, "delete_playlist", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// HandleAddPlaylistTrack handles POST /api/v1/playlists/{id}/tracks.
func (h *MusicHandlers) HandleAddPlaylistTrack(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	playlistID := strings.TrimSpace(r.PathValue("id"))
	var req ports.TrackSnapshot
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	snap := sanitizeTrackSnapshot(req)
	if snap.TrackID == "" {
		WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "track_id is required")
		return
	}
	entryID, err := identity.GenerateID()
	if err != nil {
		h.internalErr(w, r, "generate_entry_id", err)
		return
	}
	entry, err := h.store.AddPlaylistTrack(r.Context(), principal.UserID, playlistID, entryID, snap)
	if err != nil {
		if errors.Is(err, ports.ErrNotFound) {
			WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "playlist not found")
			return
		}
		h.internalErr(w, r, "add_playlist_track", err)
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"track": entry})
}

// HandleRemovePlaylistTrack handles DELETE /api/v1/playlists/{id}/tracks/{entryID}.
func (h *MusicHandlers) HandleRemovePlaylistTrack(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	playlistID := strings.TrimSpace(r.PathValue("id"))
	entryID := strings.TrimSpace(r.PathValue("entryID"))
	if err := h.store.RemovePlaylistTrack(r.Context(), principal.UserID, playlistID, entryID); err != nil {
		if errors.Is(err, ports.ErrNotFound) {
			WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "playlist track not found")
			return
		}
		h.internalErr(w, r, "remove_playlist_track", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

type reorderPlaylistRequest struct {
	EntryIDs []string `json:"entry_ids"`
}

// HandleReorderPlaylistTracks handles PUT /api/v1/playlists/{id}/tracks/order.
func (h *MusicHandlers) HandleReorderPlaylistTracks(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	playlistID := strings.TrimSpace(r.PathValue("id"))
	var req reorderPlaylistRequest
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	if err := h.store.ReorderPlaylistTracks(r.Context(), principal.UserID, playlistID, req.EntryIDs); err != nil {
		if errors.Is(err, ports.ErrNotFound) {
			WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "playlist not found")
			return
		}
		WriteError(w, r, http.StatusBadRequest, "INVALID_ORDER", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// HandleListHistory handles GET /api/v1/history?limit=.
func (h *MusicHandlers) HandleListHistory(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	items, err := h.store.ListHistory(r.Context(), principal.UserID, limit, offset)
	if err != nil {
		h.internalErr(w, r, "list_history", err)
		return
	}
	nextOffset := offset + len(items)
	items = availableSnapshots(r.Context(), h.catalog, items, func(track ports.HistoryEntry) string { return track.TrackID })
	WriteJSON(w, http.StatusOK, map[string]any{"history": items, "next_offset": nextOffset})
}

// HandleRecordHistory handles POST /api/v1/history.
func (h *MusicHandlers) HandleRecordHistory(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	var req ports.TrackSnapshot
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	snap := sanitizeTrackSnapshot(req)
	if snap.TrackID == "" {
		WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "track_id is required")
		return
	}
	if h.catalog != nil {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		_, err := h.catalog.GetTrack(ctx, snap.TrackID)
		cancel()
		if errors.Is(err, ports.ErrNotFound) {
			WriteError(w, r, http.StatusNotFound, "TRACK_NOT_FOUND", "track no longer exists")
			return
		}
	}
	entry, err := h.store.RecordPlay(r.Context(), principal.UserID, snap)
	if err != nil {
		h.internalErr(w, r, "record_history", err)
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"entry": entry})
}

// HandleDeleteHistoryEntry handles DELETE /api/v1/history/{id}.
func (h *MusicHandlers) HandleDeleteHistoryEntry(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	id, err := strconv.ParseInt(strings.TrimSpace(r.PathValue("id")), 10, 64)
	if err != nil || id <= 0 {
		WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "history entry id is invalid")
		return
	}
	if err := h.store.DeleteHistoryEntry(r.Context(), principal.UserID, id); err != nil {
		if errors.Is(err, ports.ErrNotFound) {
			WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "history entry not found")
			return
		}
		h.internalErr(w, r, "delete_history_entry", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// HandleClearHistory handles DELETE /api/v1/history.
func (h *MusicHandlers) HandleClearHistory(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	if err := h.store.ClearHistory(r.Context(), principal.UserID); err != nil {
		h.internalErr(w, r, "clear_history", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}
