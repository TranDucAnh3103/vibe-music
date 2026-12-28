package httpx

import (
	"errors"
	"log/slog"
	"net/http"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

// StorageHandlers exposes admin-only VPS storage root & quota policy endpoints.
type StorageHandlers struct {
	svc ports.StorageService
	log *slog.Logger
}

// NewStorageHandlers constructs StorageHandlers backed by ports.StorageService.
func NewStorageHandlers(svc ports.StorageService, log *slog.Logger) *StorageHandlers {
	return &StorageHandlers{svc: svc, log: log}
}

// HandleGetStorage handles GET /api/v1/admin/storage.
func (h *StorageHandlers) HandleGetStorage(w http.ResponseWriter, r *http.Request) {
	status, err := h.svc.GetStatus(r.Context())
	if err != nil {
		if h.log != nil {
			h.log.Error("get storage status failed",
				slog.String("request_id", RequestIDFromContext(r.Context())),
				slog.String("error", err.Error()),
			)
		}
		WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to inspect storage status")
		return
	}
	WriteJSON(w, http.StatusOK, status)
}

type updateStorageRequest struct {
	VPSRootPath    string `json:"vps_root_path"`
	ImportSubpath  string `json:"import_subpath"`
	QuotaBytes     int64  `json:"quota_bytes"`
	MaxUploadBytes int64  `json:"max_upload_bytes"`
}

// HandleUpdateStorage handles PUT /api/v1/admin/storage.
func (h *StorageHandlers) HandleUpdateStorage(w http.ResponseWriter, r *http.Request) {
	var req updateStorageRequest
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	status, err := h.svc.UpdateSettings(r.Context(), ports.StorageSettingsUpdate{
		VPSRootPath:    req.VPSRootPath,
		ImportSubpath:  req.ImportSubpath,
		QuotaBytes:     req.QuotaBytes,
		MaxUploadBytes: req.MaxUploadBytes,
	})
	if err != nil {
		if errors.Is(err, ports.ErrInvalidStorageConfig) {
			WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
			return
		}
		if h.log != nil {
			h.log.Error("update storage settings failed",
				slog.String("request_id", RequestIDFromContext(r.Context())),
				slog.String("error", err.Error()),
			)
		}
		WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to update storage settings")
		return
	}
	WriteJSON(w, http.StatusOK, status)
}
