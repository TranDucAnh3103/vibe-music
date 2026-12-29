package httpx

import (
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

// DefaultMaxUploadBytes caps individual uploaded audio files (64 MiB).
const DefaultMaxUploadBytes int64 = 64 << 20

// ImportHandlers exposes music file/folder upload and YouTube-to-MP3 queue endpoints.
type ImportHandlers struct {
	svc            ports.ImportService
	maxUploadBytes int64
	log            *slog.Logger
}

// NewImportHandlers constructs ImportHandlers backed by ports.ImportService.
func NewImportHandlers(svc ports.ImportService, maxUploadBytes int64, log *slog.Logger) *ImportHandlers {
	if maxUploadBytes <= 0 {
		maxUploadBytes = DefaultMaxUploadBytes
	}
	return &ImportHandlers{
		svc:            svc,
		maxUploadBytes: maxUploadBytes,
		log:            log,
	}
}

func (h *ImportHandlers) mapErr(w http.ResponseWriter, r *http.Request, op string, err error) {
	if errors.Is(err, ports.ErrImportDuplicate) {
		WriteError(w, r, http.StatusConflict, "IMPORT_DUPLICATE", err.Error())
		return
	}
	if errors.Is(err, ports.ErrNotFound) {
		WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "import job not found")
		return
	}
	if errors.Is(err, ports.ErrImportQueueFull) {
		message := fmt.Sprintf("The batch does not fit in the %d-item import queue. Wait for jobs to finish or submit fewer files or links.", ports.MaxPendingImports)
		WriteError(w, r, http.StatusConflict, "IMPORT_QUEUE_FULL", message)
		return
	}
	if errors.Is(err, ports.ErrStorageQuotaExceeded) {
		WriteError(w, r, http.StatusInsufficientStorage, "STORAGE_QUOTA_EXCEEDED", err.Error())
		return
	}
	var msgErr interface{ Error() string }
	if err != nil {
		msg := err.Error()
		// Preserve clean validation / unavailable codes without importing concrete importer pkg.
		switch {
		case strings.Contains(msg, "not configured"), strings.Contains(msg, "not available"):
			WriteError(w, r, http.StatusServiceUnavailable, "IMPORT_UNAVAILABLE", msg)
			return
		case strings.Contains(msg, "unsupported"),
			strings.Contains(msg, "invalid"),
			strings.Contains(msg, "must "),
			strings.Contains(msg, "maximum "),
			strings.Contains(msg, "provide at least"),
			strings.Contains(msg, "no valid YouTube"),
			strings.Contains(msg, "exceeds maximum"):
			WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", msg)
			return
		}
		msgErr = err
	}
	if h.log != nil && msgErr != nil {
		h.log.Error("import operation failed",
			slog.String("op", op),
			slog.String("request_id", RequestIDFromContext(r.Context())),
			slog.String("error", msgErr.Error()),
		)
	}
	WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "import operation failed")
}

func parseOptionalInt(raw, field string) (int, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return 0, nil
	}
	n, err := strconv.Atoi(trimmed)
	if err != nil {
		return 0, fmt.Errorf("invalid %s: must be an integer", field)
	}
	return n, nil
}

func parseOptionalBoolDefault(raw string, def bool) (bool, error) {
	trimmed := strings.ToLower(strings.TrimSpace(raw))
	if trimmed == "" {
		return def, nil
	}
	switch trimmed {
	case "true", "1", "yes", "on":
		return true, nil
	case "false", "0", "no", "off":
		return false, nil
	default:
		return false, fmt.Errorf("invalid organize flag: must be true or false")
	}
}

// HandleListImports handles GET /api/v1/imports.
func (h *ImportHandlers) HandleListImports(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	jobs, summary, err := h.svc.ListJobs(r.Context(), principal.UserID, limit)
	if err != nil {
		h.mapErr(w, r, "list_imports", err)
		return
	}
	if r.URL.Query().Get("progress_only") == "1" {
		WriteJSON(w, http.StatusOK, map[string]any{"summary": summary, "jobs": jobs})
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"capabilities": h.svc.Capabilities(),
		"summary":      summary,
		"jobs":         jobs,
	})
}

// HandleUpload handles POST /api/v1/imports/upload (multipart/form-data).
func (h *ImportHandlers) HandleUpload(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	// Apply dynamic upload size ceiling from admin storage policy (bounded 1 MiB..256 MiB).
	maxBytes := h.maxUploadBytes
	if capBytes := h.svc.Capabilities().MaxUploadBytes; capBytes >= (1<<20) && capBytes <= (256<<20) {
		maxBytes = capBytes
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxBytes+ports.MaxCoverUploadBytes+(1<<20))
	if err := r.ParseMultipartForm(8 << 20); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_UPLOAD", "upload body is invalid or exceeds size limit")
		return
	}
	defer func() {
		if r.MultipartForm != nil {
			_ = r.MultipartForm.RemoveAll()
		}
	}()

	file, header, err := r.FormFile("file")
	if err != nil {
		WriteError(w, r, http.StatusBadRequest, "MISSING_FILE", "missing audio file field 'file'")
		return
	}
	defer func() { _ = file.Close() }()

	year, err := parseOptionalInt(r.FormValue("year"), "year")
	if err != nil {
		WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if year != 0 && (year < 1900 || year > 2100) {
		WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "invalid year: must be 0 or between 1900 and 2100")
		return
	}
	trackNumber, err := parseOptionalInt(r.FormValue("track_number"), "track_number")
	if err != nil {
		WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if trackNumber < 0 || trackNumber > 999 {
		WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "invalid track_number: must be between 0 and 999")
		return
	}
	organize, err := parseOptionalBoolDefault(r.FormValue("organize"), true)
	if err != nil {
		WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}

	req := ports.ImportUploadRequest{
		UserID:       principal.UserID,
		BatchID:      r.FormValue("batch_id"),
		Filename:     header.Filename,
		RelativePath: r.FormValue("relative_path"),
		Folder:       r.FormValue("folder"),
		ConvertMP3:   strings.EqualFold(r.FormValue("convert_mp3"), "true") || r.FormValue("convert_mp3") == "1",
		Title:        r.FormValue("title"),
		Artist:       r.FormValue("artist"),
		AlbumArtist:  r.FormValue("album_artist"),
		Album:        r.FormValue("album"),
		Genre:        r.FormValue("genre"),
		Year:         year,
		TrackNumber:  trackNumber,
		Organize:     organize,
		Body:         file,
	}

	coverFile, coverHeader, coverErr := r.FormFile("cover")
	if coverErr == nil {
		defer func() { _ = coverFile.Close() }()
		req.CoverBody = coverFile
		req.CoverFilename = coverHeader.Filename
		req.CoverIfMissing = r.FormValue("cover_if_missing") == "true"
		req.CoverContentType = coverHeader.Header.Get("Content-Type")
		req.CoverSize = coverHeader.Size
	} else if !errors.Is(coverErr, http.ErrMissingFile) {
		WriteError(w, r, http.StatusBadRequest, "INVALID_UPLOAD", "invalid cover file upload")
		return
	}

	job, err := h.svc.ImportUpload(r.Context(), req)
	if err != nil {
		h.mapErr(w, r, "upload_audio", err)
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"job": job})
}

type enqueueYouTubeBody struct {
	URLs          []string `json:"urls"`
	Folder        string   `json:"folder"`
	BatchID       string   `json:"batch_id"`
	Title         string   `json:"title"`
	Artist        string   `json:"artist"`
	AlbumArtist   string   `json:"album_artist"`
	Album         string   `json:"album"`
	Genre         string   `json:"genre"`
	Year          int      `json:"year"`
	TrackNumber   int      `json:"track_number"`
	Organize      *bool    `json:"organize"`
	FetchMetadata *bool    `json:"fetch_metadata"`
}

// HandleEnqueueYouTube handles POST /api/v1/imports/youtube.
func (h *ImportHandlers) HandleEnqueueYouTube(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	var req enqueueYouTubeBody
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	jobs, expanded, err := h.svc.EnqueueYouTube(r.Context(), ports.ImportYouTubeRequest{
		UserID:        principal.UserID,
		URLs:          req.URLs,
		Folder:        req.Folder,
		BatchID:       req.BatchID,
		Title:         req.Title,
		Artist:        req.Artist,
		AlbumArtist:   req.AlbumArtist,
		Album:         req.Album,
		Genre:         req.Genre,
		Year:          req.Year,
		TrackNumber:   req.TrackNumber,
		Organize:      req.Organize,
		FetchMetadata: req.FetchMetadata,
	})
	if err != nil {
		h.mapErr(w, r, "enqueue_youtube", err)
		return
	}
	WriteJSON(w, http.StatusAccepted, map[string]any{
		"jobs":           jobs,
		"expanded_count": expanded,
	})
}

type probeYouTubeBody struct {
	URL string `json:"url"`
}

// HandleProbeYouTube handles POST /api/v1/imports/youtube/probe.
func (h *ImportHandlers) HandleProbeYouTube(w http.ResponseWriter, r *http.Request) {
	if _, ok := identity.PrincipalFromContext(r.Context()); !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	var req probeYouTubeBody
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	result, err := h.svc.ProbeYouTube(r.Context(), req.URL)
	if err != nil {
		h.mapErr(w, r, "probe_youtube", err)
		return
	}
	WriteJSON(w, http.StatusOK, result)
}

// HandleCancelImport handles POST /api/v1/imports/{id}/cancel.
func (h *ImportHandlers) HandleCancelImport(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if err := h.svc.CancelJob(r.Context(), principal.UserID, id); err != nil {
		h.mapErr(w, r, "cancel_import", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]string{"status": "cancelled"})
}

// HandleRetryImport handles POST /api/v1/imports/{id}/retry.
func (h *ImportHandlers) HandleRetryImport(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	job, err := h.svc.RetryJob(r.Context(), principal.UserID, id)
	if err != nil {
		h.mapErr(w, r, "retry_import", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"job": job})
}

type updateImportBody struct {
	Title        string `json:"title"`
	Artist       string `json:"artist"`
	AlbumArtist  string `json:"album_artist"`
	Album        string `json:"album"`
	Genre        string `json:"genre"`
	Year         int    `json:"year"`
	TrackNumber  int    `json:"track_number"`
	TargetFolder string `json:"target_folder"`
}

// HandleUpdateImport handles PATCH /api/v1/imports/{id}.
func (h *ImportHandlers) HandleUpdateImport(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "import job id is required")
		return
	}
	var req updateImportBody
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	job, err := h.svc.UpdateJob(r.Context(), principal.UserID, id, ports.ImportJobMetaUpdate{
		Title:        req.Title,
		Artist:       req.Artist,
		AlbumArtist:  req.AlbumArtist,
		Album:        req.Album,
		Genre:        req.Genre,
		Year:         req.Year,
		TrackNumber:  req.TrackNumber,
		TargetFolder: req.TargetFolder,
	})
	if err != nil {
		h.mapErr(w, r, "update_import", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"job": job})
}

// HandleDeleteImport handles DELETE /api/v1/imports/{id}.
func (h *ImportHandlers) HandleDeleteImport(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		WriteError(w, r, http.StatusBadRequest, "INVALID_ID", "import job id is required")
		return
	}
	if err := h.svc.DeleteJob(r.Context(), principal.UserID, id); err != nil {
		h.mapErr(w, r, "delete_import", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// HandleClearCompleted handles DELETE /api/v1/imports/completed.
func (h *ImportHandlers) HandleClearCompleted(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	removed, err := h.svc.ClearCompleted(r.Context(), principal.UserID)
	if err != nil {
		h.mapErr(w, r, "clear_completed_imports", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"removed": removed})
}

type setQueuePausedBody struct {
	Paused bool `json:"paused"`
}

// HandleSetQueuePaused handles POST /api/v1/imports/queue/pause.
func (h *ImportHandlers) HandleSetQueuePaused(w http.ResponseWriter, r *http.Request) {
	if _, ok := identity.PrincipalFromContext(r.Context()); !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	var req setQueuePausedBody
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	if err := h.svc.SetQueuePaused(r.Context(), req.Paused); err != nil {
		h.mapErr(w, r, "set_queue_paused", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]bool{"paused": req.Paused})
}

type bulkCancelBody struct {
	IDs        []string `json:"ids"`
	AllPending bool     `json:"all_pending"`
}

// HandleBulkCancel handles POST /api/v1/imports/bulk/cancel.
func (h *ImportHandlers) HandleBulkCancel(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	var req bulkCancelBody
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	if !req.AllPending && len(req.IDs) == 0 {
		WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "provide at least one job id or set all_pending")
		return
	}
	if len(req.IDs) > 200 {
		WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "maximum 200 job ids per request")
		return
	}
	cancelled, err := h.svc.CancelJobs(r.Context(), principal.UserID, req.IDs, req.AllPending)
	if err != nil {
		h.mapErr(w, r, "bulk_cancel_imports", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]int64{"cancelled": cancelled})
}

type bulkDeleteBody struct {
	IDs []string `json:"ids"`
	All bool     `json:"all"`
}

// HandleBulkDelete handles POST /api/v1/imports/bulk/delete.
func (h *ImportHandlers) HandleBulkDelete(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	var req bulkDeleteBody
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	if !req.All && len(req.IDs) == 0 {
		WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "provide at least one job id or set all")
		return
	}
	if len(req.IDs) > 200 {
		WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "maximum 200 job ids per request")
		return
	}
	removed, err := h.svc.DeleteJobs(r.Context(), principal.UserID, req.IDs, req.All)
	if err != nil {
		h.mapErr(w, r, "bulk_delete_imports", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]int64{"removed": removed})
}

type bulkRetryBody struct {
	IDs       []string `json:"ids"`
	AllFailed bool     `json:"all_failed"`
}

// HandleBulkRetry handles POST /api/v1/imports/bulk/retry.
func (h *ImportHandlers) HandleBulkRetry(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	var req bulkRetryBody
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	if !req.AllFailed && len(req.IDs) == 0 {
		WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "provide at least one job id or set all_failed")
		return
	}
	if len(req.IDs) > 200 {
		WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "maximum 200 job ids per request")
		return
	}
	retried, err := h.svc.RetryJobs(r.Context(), principal.UserID, req.IDs, req.AllFailed)
	if err != nil {
		h.mapErr(w, r, "bulk_retry_imports", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]int64{"retried": retried})
}
