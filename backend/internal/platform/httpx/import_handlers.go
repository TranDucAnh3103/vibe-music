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
	r.Body = http.MaxBytesReader(w, r.Body, maxBytes+(1<<20))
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

	convertMP3 := strings.EqualFold(r.FormValue("convert_mp3"), "true") || r.FormValue("convert_mp3") == "1"
	job, err := h.svc.ImportUpload(r.Context(), ports.ImportUploadRequest{
		UserID:       principal.UserID,
		BatchID:      r.FormValue("batch_id"),
		Filename:     header.Filename,
		RelativePath: r.FormValue("relative_path"),
		Folder:       r.FormValue("folder"),
		ConvertMP3:   convertMP3,
		Body:         file,
	})
	if err != nil {
		h.mapErr(w, r, "upload_audio", err)
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"job": job})
}

type enqueueYouTubeBody struct {
	URLs    []string `json:"urls"`
	Folder  string   `json:"folder"`
	BatchID string   `json:"batch_id"`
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
		UserID:  principal.UserID,
		URLs:    req.URLs,
		Folder:  req.Folder,
		BatchID: req.BatchID,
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
