package httpx

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

var libraryFolderID = regexp.MustCompile(`^library-[a-z0-9][a-z0-9-]{0,23}$`)

const maxCoverArtBytes = 4 << 20 // 4 MiB cover art safety bound

// LibraryHandlers exposes authenticated catalog, search, cover-art proxy,
// and admin scan endpoints over ports.MediaCatalogPort.
type LibraryHandlers struct {
	catalog       ports.MediaCatalogPort
	log           *slog.Logger
	embeddedCover func(context.Context, string, int) (*ports.CoverArtResponse, error)
}

func (h *LibraryHandlers) SetEmbeddedCover(loader func(context.Context, string, int) (*ports.CoverArtResponse, error)) {
	h.embeddedCover = loader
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
	folder := r.URL.Query().Get("folder")
	if folder != "" && !libraryFolderID.MatchString(folder) {
		if parsed, err := strconv.ParseUint(folder, 10, 31); err != nil || strconv.FormatUint(parsed, 10) != folder {
			WriteError(w, r, http.StatusBadRequest, "INVALID_FOLDER", "invalid library folder")
			return
		}
	}
	albums, err := h.catalog.GetAlbumList(r.Context(), ports.AlbumListQuery{
		FolderID: folder,
		Type:     q.Get("type"),
		Size:     size,
		Offset:   offset,
	})
	if err != nil {
		h.handleCatalogError(w, r, "list_albums", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"albums": albums})
}

type singlesCatalog interface {
	GetSingles(context.Context, int, int) ([]ports.Track, bool, error)
}

func (h *LibraryHandlers) HandleListSingles(w http.ResponseWriter, r *http.Request) {
	if !h.ensureCatalog(w, r) {
		return
	}
	catalog, ok := h.catalog.(singlesCatalog)
	if !ok {
		h.handleCatalogError(w, r, "list_singles", ports.ErrUnavailable)
		return
	}
	size, _ := strconv.Atoi(r.URL.Query().Get("size"))
	if size < 1 {
		size = 24
	}
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	tracks, more, err := catalog.GetSingles(r.Context(), size, offset)
	if err != nil {
		h.handleCatalogError(w, r, "list_singles", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"tracks": tracks, "has_more": more})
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

// HandleSearch handles GET /api/v1/library/search?q=&limit=&kind=&offset=.
func (h *LibraryHandlers) HandleSearch(w http.ResponseWriter, r *http.Request) {
	if !h.ensureCatalog(w, r) {
		return
	}
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if chars := []rune(q); len(chars) > 200 {
		q = string(chars[:200])
	}
	kind := r.URL.Query().Get("kind")
	if kind != "" && kind != "tracks" && kind != "albums" && kind != "artists" {
		WriteError(w, r, http.StatusBadRequest, "INVALID_SEARCH_KIND", "Unknown search result group.")
		return
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	offset, err := strconv.Atoi(r.URL.Query().Get("offset"))
	if r.URL.Query().Has("offset") && (err != nil || offset < 0) {
		WriteError(w, r, http.StatusBadRequest, "INVALID_SEARCH_OFFSET", "Search offset must be a non-negative integer.")
		return
	}
	res, err := h.catalog.Search(r.Context(), ports.SearchQuery{Text: q, Kind: kind, Limit: limit, Offset: offset})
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
	var art *ports.CoverArtResponse
	var err error
	if trackID, embedded := strings.CutPrefix(coverID, ports.EmbeddedCoverPrefix); embedded {
		if h.embeddedCover == nil {
			err = ports.ErrNotFound
		} else {
			art, err = h.embeddedCover(r.Context(), trackID, size)
		}
	} else {
		art, err = h.catalog.GetCoverArt(r.Context(), coverID, size)
	}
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
		if errors.Is(err, ports.ErrForbidden) {
			WriteError(w, r, http.StatusForbidden, "SCAN_FORBIDDEN", "manual scan requires Gonic admin privileges; automatic file-watcher indexing is active")
			return
		}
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

func (h *LibraryHandlers) HandleMusicFolders(w http.ResponseWriter, r *http.Request) {
	if !h.ensureCatalog(w, r) {
		return
	}
	source, ok := h.catalog.(ports.MusicFolderCatalog)
	if !ok {
		WriteJSON(w, http.StatusOK, map[string]any{"folders": []ports.MusicFolder{}})
		return
	}
	folders, err := source.GetMusicFolders(r.Context())
	if err != nil {
		h.handleCatalogError(w, r, "get_music_folders", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"folders": folders})
}
