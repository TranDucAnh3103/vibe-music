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

// LibraryCRUDHandlers exposes admin-only Edit (PATCH) and Delete (DELETE) operations
// for tracks, albums, and artists stored inside MUSIC_ROOT_DIR.
type LibraryCRUDHandlers struct {
	catalog ports.MediaCatalogPort
	editor  ports.LibraryFileEditor
	music   ports.MusicStore
	log     *slog.Logger
}

// NewLibraryCRUDHandlers constructs LibraryCRUDHandlers.
func NewLibraryCRUDHandlers(catalog ports.MediaCatalogPort, editor ports.LibraryFileEditor, music ports.MusicStore, log *slog.Logger) *LibraryCRUDHandlers {
	return &LibraryCRUDHandlers{catalog: catalog, editor: editor, music: music, log: log}
}

type parsedLibraryPatch struct {
	Title       string
	Name        string
	Artist      string
	AlbumArtist string
	Album       string
	Genre       string
	Year        int
	TrackNumber int
	Organize    bool
	CoverData   []byte
	CoverMIME   string
	CoverName   string
}

func parseLibraryPatch(w http.ResponseWriter, r *http.Request) (parsedLibraryPatch, bool) {
	var out parsedLibraryPatch
	ct := strings.ToLower(r.Header.Get("Content-Type"))
	if strings.HasPrefix(ct, "multipart/form-data") {
		r.Body = http.MaxBytesReader(w, r.Body, ports.MaxCoverUploadBytes+(2<<20))
		if err := r.ParseMultipartForm(4 << 20); err != nil {
			WriteError(w, r, http.StatusBadRequest, "INVALID_FORM", "invalid multipart metadata payload")
			return out, false
		}
		defer func() {
			if r.MultipartForm != nil {
				_ = r.MultipartForm.RemoveAll()
			}
		}()
		out.Title = strings.TrimSpace(r.FormValue("title"))
		out.Name = strings.TrimSpace(r.FormValue("name"))
		out.Artist = strings.TrimSpace(r.FormValue("artist"))
		out.AlbumArtist = strings.TrimSpace(r.FormValue("album_artist"))
		out.Album = strings.TrimSpace(r.FormValue("album"))
		out.Genre = strings.TrimSpace(r.FormValue("genre"))
		if rawY := strings.TrimSpace(r.FormValue("year")); rawY != "" {
			y, err := strconv.Atoi(rawY)
			if err != nil || (y != 0 && (y < 1900 || y > 2100)) {
				WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "invalid year: must be 0 or between 1900 and 2100")
				return out, false
			}
			out.Year = y
		}
		if rawT := strings.TrimSpace(r.FormValue("track_number")); rawT != "" {
			tn, err := strconv.Atoi(rawT)
			if err != nil || tn < 0 || tn > 999 {
				WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "invalid track_number: must be between 0 and 999")
				return out, false
			}
			out.TrackNumber = tn
		}
		if rawOrg := strings.TrimSpace(r.FormValue("organize")); rawOrg != "" {
			out.Organize = strings.EqualFold(rawOrg, "true") || rawOrg == "1"
		}
		if file, header, err := r.FormFile("cover"); err == nil {
			defer func() { _ = file.Close() }()
			data, rErr := io.ReadAll(io.LimitReader(file, ports.MaxCoverUploadBytes+1))
			if rErr != nil {
				WriteError(w, r, http.StatusBadRequest, "INVALID_COVER", "failed to read cover image")
				return out, false
			}
			if int64(len(data)) > ports.MaxCoverUploadBytes {
				WriteError(w, r, http.StatusBadRequest, "INVALID_COVER", "cover image exceeds 4 MiB limit")
				return out, false
			}
			out.CoverData = data
			out.CoverMIME = header.Header.Get("Content-Type")
			out.CoverName = header.Filename
		}
		return out, true
	}

	var body struct {
		Title       string `json:"title"`
		Name        string `json:"name"`
		Artist      string `json:"artist"`
		AlbumArtist string `json:"album_artist"`
		Album       string `json:"album"`
		Genre       string `json:"genre"`
		Year        int    `json:"year"`
		TrackNumber int    `json:"track_number"`
		Organize    bool   `json:"organize"`
	}
	if err := decodeStrictJSON(r, &body); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return out, false
	}
	if body.Year != 0 && (body.Year < 1900 || body.Year > 2100) {
		WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "invalid year: must be 0 or between 1900 and 2100")
		return out, false
	}
	if body.TrackNumber < 0 || body.TrackNumber > 999 {
		WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "invalid track_number: must be between 0 and 999")
		return out, false
	}
	return parsedLibraryPatch{
		Title:       strings.TrimSpace(body.Title),
		Name:        strings.TrimSpace(body.Name),
		Artist:      strings.TrimSpace(body.Artist),
		AlbumArtist: strings.TrimSpace(body.AlbumArtist),
		Album:       strings.TrimSpace(body.Album),
		Genre:       strings.TrimSpace(body.Genre),
		Year:        body.Year,
		TrackNumber: body.TrackNumber,
		Organize:    body.Organize,
	}, true
}

func (h *LibraryCRUDHandlers) ready(w http.ResponseWriter, r *http.Request) bool {
	if h.catalog == nil || h.editor == nil {
		WriteError(w, r, http.StatusServiceUnavailable, "MEDIA_UNAVAILABLE", "library management is not configured")
		return false
	}
	return true
}

func (h *LibraryCRUDHandlers) mapErr(w http.ResponseWriter, r *http.Request, op string, err error) {
	if errors.Is(err, ports.ErrNotFound) {
		WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "library item not found")
		return
	}
	msg := err.Error()
	switch {
	case strings.Contains(msg, "not configured"), strings.Contains(msg, "not available"):
		WriteError(w, r, http.StatusServiceUnavailable, "MEDIA_UNAVAILABLE", msg)
		return
	case strings.Contains(msg, "invalid"), strings.Contains(msg, "escapes"), strings.Contains(msg, "must be"), strings.Contains(msg, "unsupported"), strings.Contains(msg, "exceeds"):
		WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", msg)
		return
	}
	if h.log != nil {
		h.log.Error("library CRUD failed", slog.String("op", op), slog.String("request_id", RequestIDFromContext(r.Context())), slog.String("error", msg))
	}
	WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "library operation failed")
}

// HandleUpdateTrack handles PATCH /api/v1/library/tracks/{id} (admin + CSRF).
func (h *LibraryCRUDHandlers) HandleUpdateTrack(w http.ResponseWriter, r *http.Request) {
	if !h.ready(w, r) {
		return
	}
	trackID := strings.TrimSpace(r.PathValue("id"))
	if trackID == "" {
		WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "track id is required")
		return
	}
	patch, ok := parseLibraryPatch(w, r)
	if !ok {
		return
	}
	track, err := h.catalog.GetTrack(r.Context(), trackID)
	if err != nil {
		h.mapErr(w, r, "get_track_for_update", err)
		return
	}
	if _, err := h.editor.UpdateTrackFile(r.Context(), track.Path, ports.LibraryFileUpdateRequest{
		Title:       patch.Title,
		Artist:      patch.Artist,
		AlbumArtist: patch.AlbumArtist,
		Album:       patch.Album,
		Genre:       patch.Genre,
		Year:        patch.Year,
		TrackNumber: patch.TrackNumber,
		Organize:    patch.Organize,
		CoverData:   patch.CoverData,
		CoverMIME:   patch.CoverMIME,
		CoverName:   patch.CoverName,
	}); err != nil {
		h.mapErr(w, r, "update_track_file", err)
		return
	}
	if h.music != nil {
		if sErr := h.music.SyncTrackSnapshot(r.Context(), trackID, patch.Title, patch.Artist, patch.Album); sErr != nil && h.log != nil {
			h.log.Warn("failed to sync track snapshot after update", slog.String("track_id", trackID), slog.String("error", sErr.Error()))
		}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"status": "ok", "scanning": true})
}

// HandleDeleteTrack handles DELETE /api/v1/library/tracks/{id} (admin + CSRF).
// It is idempotent: if the track or file is already absent from Gonic/disk, it still
// purges stale app-owned references (favorites, playlists, history, resume) and returns 200.
func (h *LibraryCRUDHandlers) HandleDeleteTrack(w http.ResponseWriter, r *http.Request) {
	if !h.ready(w, r) {
		return
	}
	trackID := strings.TrimSpace(r.PathValue("id"))
	if trackID == "" {
		WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "track id is required")
		return
	}
	deleted := 0
	fileMissing := false
	track, err := h.catalog.GetTrack(r.Context(), trackID)
	switch {
	case errors.Is(err, ports.ErrNotFound):
		fileMissing = true
	case err != nil:
		h.mapErr(w, r, "get_track_for_delete", err)
		return
	case track.Path != "":
		if dErr := h.editor.DeleteTrackFile(r.Context(), track.Path); dErr != nil {
			if errors.Is(dErr, ports.ErrNotFound) {
				fileMissing = true
			} else {
				h.mapErr(w, r, "delete_track_file", dErr)
				return
			}
		} else {
			deleted = 1
		}
	default:
		fileMissing = true
	}
	if h.music != nil {
		if cErr := h.music.DeleteTrackRefs(r.Context(), trackID); cErr != nil {
			h.mapErr(w, r, "delete_track_refs", cErr)
			return
		}
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"status":       "ok",
		"deleted":      deleted,
		"cleaned_refs": h.music != nil,
		"file_missing": fileMissing,
	})
}

// HandleUpdateAlbum handles PATCH /api/v1/library/albums/{id} (admin + CSRF).
func (h *LibraryCRUDHandlers) HandleUpdateAlbum(w http.ResponseWriter, r *http.Request) {
	if !h.ready(w, r) {
		return
	}
	albumID := strings.TrimSpace(r.PathValue("id"))
	if albumID == "" {
		WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "album id is required")
		return
	}
	patch, ok := parseLibraryPatch(w, r)
	if !ok {
		return
	}
	albumName := patch.Name
	if albumName == "" {
		albumName = patch.Album
	}
	detail, err := h.catalog.GetAlbum(r.Context(), albumID)
	if err != nil {
		h.mapErr(w, r, "get_album_for_update", err)
		return
	}
	updated := 0
	var paths []string
	for _, tr := range detail.Tracks {
		if tr.Path == "" {
			continue
		}
		newRel, uErr := h.editor.UpdateTrackFile(r.Context(), tr.Path, ports.LibraryFileUpdateRequest{
			Artist:      patch.Artist,
			AlbumArtist: patch.AlbumArtist,
			Album:       albumName,
			Genre:       patch.Genre,
			Year:        patch.Year,
			Organize:    patch.Organize,
			CoverData:   patch.CoverData,
			CoverMIME:   patch.CoverMIME,
			CoverName:   patch.CoverName,
		})
		if uErr != nil {
			h.mapErr(w, r, "update_album_track", uErr)
			return
		}
		paths = append(paths, newRel)
		updated++
		if h.music != nil {
			_ = h.music.SyncTrackSnapshot(r.Context(), tr.ID, "", patch.Artist, albumName)
		}
	}
	if len(patch.CoverData) > 0 && len(paths) > 0 {
		_ = h.editor.WriteAlbumCover(r.Context(), paths, patch.CoverData, patch.CoverMIME, patch.CoverName)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"status": "ok", "updated": updated})
}

// HandleDeleteAlbum handles DELETE /api/v1/library/albums/{id} (admin + CSRF).
// It is idempotent and always purges orphaned SQLite track/collection/resume references.
func (h *LibraryCRUDHandlers) HandleDeleteAlbum(w http.ResponseWriter, r *http.Request) {
	if !h.ready(w, r) {
		return
	}
	albumID := strings.TrimSpace(r.PathValue("id"))
	if albumID == "" {
		WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "album id is required")
		return
	}
	deleted := 0
	fileMissing := false
	detail, err := h.catalog.GetAlbum(r.Context(), albumID)
	switch {
	case errors.Is(err, ports.ErrNotFound):
		fileMissing = true
	case err != nil:
		h.mapErr(w, r, "get_album_for_delete", err)
		return
	default:
		for _, tr := range detail.Tracks {
			if tr.Path != "" {
				if dErr := h.editor.DeleteTrackFile(r.Context(), tr.Path); dErr != nil {
					if errors.Is(dErr, ports.ErrNotFound) {
						fileMissing = true
					} else {
						h.mapErr(w, r, "delete_album_track", dErr)
						return
					}
				} else {
					deleted++
				}
			}
			if h.music != nil {
				if cErr := h.music.DeleteTrackRefs(r.Context(), tr.ID); cErr != nil {
					h.mapErr(w, r, "delete_album_track_refs", cErr)
					return
				}
			}
		}
	}
	if h.music != nil {
		if cErr := h.music.DeleteCollectionRefs(r.Context(), "album", albumID); cErr != nil {
			h.mapErr(w, r, "delete_album_collection_refs", cErr)
			return
		}
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"status":       "ok",
		"deleted":      deleted,
		"cleaned_refs": h.music != nil,
		"file_missing": fileMissing,
	})
}

// HandleUpdateArtist handles PATCH /api/v1/library/artists/{id} (admin + CSRF).
func (h *LibraryCRUDHandlers) HandleUpdateArtist(w http.ResponseWriter, r *http.Request) {
	if !h.ready(w, r) {
		return
	}
	artistID := strings.TrimSpace(r.PathValue("id"))
	if artistID == "" {
		WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "artist id is required")
		return
	}
	patch, ok := parseLibraryPatch(w, r)
	if !ok {
		return
	}
	artistName := patch.Name
	if artistName == "" {
		artistName = patch.Artist
	}
	if artistName == "" && len(patch.CoverData) == 0 {
		WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "artist name or cover image is required")
		return
	}
	detail, err := h.catalog.GetArtist(r.Context(), artistID)
	if err != nil {
		h.mapErr(w, r, "get_artist_for_update", err)
		return
	}
	seenPaths := make(map[string]struct{})
	updated := 0
	for _, al := range detail.Albums {
		alDetail, aErr := h.catalog.GetAlbum(r.Context(), al.ID)
		if aErr != nil {
			continue
		}
		for _, tr := range alDetail.Tracks {
			if tr.Path == "" {
				continue
			}
			if _, dup := seenPaths[tr.Path]; dup {
				continue
			}
			seenPaths[tr.Path] = struct{}{}
			if _, uErr := h.editor.UpdateTrackFile(r.Context(), tr.Path, ports.LibraryFileUpdateRequest{
				Artist:      artistName,
				AlbumArtist: artistName,
				Organize:    patch.Organize,
				CoverData:   patch.CoverData,
				CoverMIME:   patch.CoverMIME,
				CoverName:   patch.CoverName,
			}); uErr != nil {
				h.mapErr(w, r, "update_artist_track", uErr)
				return
			}
			updated++
			if h.music != nil && artistName != "" {
				_ = h.music.SyncTrackSnapshot(r.Context(), tr.ID, "", artistName, "")
			}
		}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"status": "ok", "updated": updated})
}

// HandleDeleteArtist handles DELETE /api/v1/library/artists/{id} (admin + CSRF).
// It is idempotent and always purges orphaned SQLite track/album/artist/resume references.
func (h *LibraryCRUDHandlers) HandleDeleteArtist(w http.ResponseWriter, r *http.Request) {
	if !h.ready(w, r) {
		return
	}
	artistID := strings.TrimSpace(r.PathValue("id"))
	if artistID == "" {
		WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "artist id is required")
		return
	}
	seenPaths := make(map[string]struct{})
	deleted := 0
	fileMissing := false
	detail, err := h.catalog.GetArtist(r.Context(), artistID)
	switch {
	case errors.Is(err, ports.ErrNotFound):
		fileMissing = true
	case err != nil:
		h.mapErr(w, r, "get_artist_for_delete", err)
		return
	default:
		for _, al := range detail.Albums {
			alDetail, aErr := h.catalog.GetAlbum(r.Context(), al.ID)
			if aErr != nil {
				if errors.Is(aErr, ports.ErrNotFound) {
					fileMissing = true
				}
			} else {
				for _, tr := range alDetail.Tracks {
					if tr.Path != "" {
						if _, dup := seenPaths[tr.Path]; !dup {
							seenPaths[tr.Path] = struct{}{}
							if dErr := h.editor.DeleteTrackFile(r.Context(), tr.Path); dErr != nil {
								if errors.Is(dErr, ports.ErrNotFound) {
									fileMissing = true
								} else {
									h.mapErr(w, r, "delete_artist_track", dErr)
									return
								}
							} else {
								deleted++
							}
						}
					}
					if h.music != nil {
						if cErr := h.music.DeleteTrackRefs(r.Context(), tr.ID); cErr != nil {
							h.mapErr(w, r, "delete_artist_track_refs", cErr)
							return
						}
					}
				}
			}
			if h.music != nil {
				if cErr := h.music.DeleteCollectionRefs(r.Context(), "album", al.ID); cErr != nil {
					h.mapErr(w, r, "delete_artist_album_refs", cErr)
					return
				}
			}
		}
	}
	if h.music != nil {
		if cErr := h.music.DeleteCollectionRefs(r.Context(), "artist", artistID); cErr != nil {
			h.mapErr(w, r, "delete_artist_collection_refs", cErr)
			return
		}
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"status":       "ok",
		"deleted":      deleted,
		"cleaned_refs": h.music != nil,
		"file_missing": fileMissing,
	})
}
