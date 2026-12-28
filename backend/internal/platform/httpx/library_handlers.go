package httpx

import (
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

const maxCoverArtBytes = 4 << 20 // 4 MiB cover art safety bound

// LibraryHandlers exposes authenticated catalog, search, cover-art proxy,
// and admin scan endpoints over ports.MediaCatalogPort.
type LibraryHandlers struct {
	catalog ports.MediaCatalogPort
	log     *slog.Logger
}

// NewLibraryHandlers constructs LibraryHandlers. catalog may be nil when Gonic is unconfigured.
func NewLibraryHandlers(catalog ports.MediaCatalogPort, log *slog.Logger) *LibraryHandlers {
	return &LibraryHandlers{catalog: catalog, log: log}
}

func (h *LibraryHandlers) ensureCatalog(w http.ResponseWriter, r *http.Request) bool {
	if h.catalog == nil {
		WriteError(w, r, http.StatusServiceUnavailable, "MEDIA_UNAVAILABLE", "media backend is not configured")
		return false
	}
	return true
}

func (h *LibraryHandlers) handleCatalogError(w http.ResponseWriter, r *http.Request, op string, err error) {
	if errors.Is(err, ports.ErrNotFound) {
		WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "resource not found")
		return
	}
	if errors.Is(err, ports.ErrUnavailable) {
		WriteError(w, r, http.StatusServiceUnavailable, "MEDIA_UNAVAILABLE", "media backend unavailable")
		return
	}
	if h.log != nil {
		h.log.Error("catalog request failed",
			slog.String("op", op),
			slog.String("request_id", RequestIDFromContext(r.Context())),
			slog.String("error", err.Error()),
		)
	}
	WriteError(w, r, http.StatusBadGateway, "UPSTREAM_ERROR", "media backend request failed")
}

// HandleListAlbums handles GET /api/v1/library/albums?type=&size=&offset=.
func (h *LibraryHandlers) HandleListAlbums(w http.ResponseWriter, r *http.Request) {
	if !h.ensureCatalog(w, r) {
		return
	}
	q := r.URL.Query()
	size, _ := strconv.Atoi(q.Get("size"))
	offset, _ := strconv.Atoi(q.Get("offset"))
	albums, err := h.catalog.GetAlbumList(r.Context(), ports.AlbumListQuery{
		Type:   q.Get("type"),
		Size:   size,
		Offset: offset,
	})
	if err != nil {
		h.handleCatalogError(w, r, "list_albums", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"albums": albums})
}

// HandleGetAlbum handles GET /api/v1/library/albums/{id}.
func (h *LibraryHandlers) HandleGetAlbum(w http.ResponseWriter, r *http.Request) {
	if !h.ensureCatalog(w, r) {
		return
	}
	albumID := strings.TrimSpace(r.PathValue("id"))
	if albumID == "" {
		WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "album id is required")
		return
	}
	detail, err := h.catalog.GetAlbum(r.Context(), albumID)
	if err != nil {
		h.handleCatalogError(w, r, "get_album", err)
		return
	}
	WriteJSON(w, http.StatusOK, detail)
}

// HandleListArtists handles GET /api/v1/library/artists.
func (h *LibraryHandlers) HandleListArtists(w http.ResponseWriter, r *http.Request) {
	if !h.ensureCatalog(w, r) {
		return
	}
	artists, err := h.catalog.GetArtists(r.Context())
	if err != nil {
		h.handleCatalogError(w, r, "list_artists", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"artists": artists})
}

// HandleGetArtist handles GET /api/v1/library/artists/{id}.
func (h *LibraryHandlers) HandleGetArtist(w http.ResponseWriter, r *http.Request) {
	if !h.ensureCatalog(w, r) {
		return
	}
	artistID := strings.TrimSpace(r.PathValue("id"))
	if artistID == "" {
		WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "artist id is required")
		return
	}
	detail, err := h.catalog.GetArtist(r.Context(), artistID)
	if err != nil {
		h.handleCatalogError(w, r, "get_artist", err)
		return
	}
	WriteJSON(w, http.StatusOK, detail)
}

// HandleGetTrack handles GET /api/v1/library/tracks/{id}.
func (h *LibraryHandlers) HandleGetTrack(w http.ResponseWriter, r *http.Request) {
	if !h.ensureCatalog(w, r) {
		return
	}
	trackID := strings.TrimSpace(r.PathValue("id"))
	if trackID == "" {
		WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "track id is required")
		return
	}
	track, err := h.catalog.GetTrack(r.Context(), trackID)
	if err != nil {
		h.handleCatalogError(w, r, "get_track", err)
		return
	}
	WriteJSON(w, http.StatusOK, track)
}

// HandleSearch handles GET /api/v1/library/search?q=&limit=.
func (h *LibraryHandlers) HandleSearch(w http.ResponseWriter, r *http.Request) {
	if !h.ensureCatalog(w, r) {
		return
	}
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if len(q) > 200 {
		q = q[:200]
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	res, err := h.catalog.Search(r.Context(), q, limit)
	if err != nil {
		h.handleCatalogError(w, r, "search", err)
		return
	}
	WriteJSON(w, http.StatusOK, res)
}

// HandleCoverArt handles GET /api/v1/library/cover/{coverID}?size=.
// Responses remain private, no-store (never cached in shared SW Cache Storage per ADR-0002).
func (h *LibraryHandlers) HandleCoverArt(w http.ResponseWriter, r *http.Request) {
	if !h.ensureCatalog(w, r) {
		return
	}
	coverID := strings.TrimSpace(r.PathValue("coverID"))
	if coverID == "" {
		WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "cover id is required")
		return
	}
	size, _ := strconv.Atoi(r.URL.Query().Get("size"))
	art, err := h.catalog.GetCoverArt(r.Context(), coverID, size)
	if err != nil {
		h.handleCatalogError(w, r, "cover_art", err)
		return
	}
	defer func() { _ = art.Body.Close() }()

	ct := art.ContentType
	if !strings.HasPrefix(strings.ToLower(ct), "image/") {
		WriteError(w, r, http.StatusBadGateway, "UPSTREAM_ERROR", "invalid cover art content type")
		return
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "private, no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, io.LimitReader(art.Body, maxCoverArtBytes))
}

// HandleStartScan handles POST /api/v1/admin/library/scan (admin + CSRF).
func (h *LibraryHandlers) HandleStartScan(w http.ResponseWriter, r *http.Request) {
	if !h.ensureCatalog(w, r) {
		return
	}
	status, err := h.catalog.StartScan(r.Context())
	if err != nil {
		h.handleCatalogError(w, r, "start_scan", err)
		return
	}
	WriteJSON(w, http.StatusOK, status)
}

// HandleScanStatus handles GET /api/v1/admin/library/scan/status (admin).
func (h *LibraryHandlers) HandleScanStatus(w http.ResponseWriter, r *http.Request) {
	if !h.ensureCatalog(w, r) {
		return
	}
	status, err := h.catalog.GetScanStatus(r.Context())
	if err != nil {
		h.handleCatalogError(w, r, "scan_status", err)
		return
	}
	WriteJSON(w, http.StatusOK, status)
}
