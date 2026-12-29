package httpx

import (
	"context"
	"errors"
	"io/fs"
	"log/slog"
	"net/http"
	"strconv"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

// StorageHandlers exposes admin-only VPS storage root & quota policy endpoints.
type StorageHandlers struct {
	svc storageAdminService
	log *slog.Logger
}

type storageAdminService interface {
	ports.StorageService
	BrowseFiles(context.Context, ports.StorageBrowseQuery) (*ports.StorageBrowsePage, error)
}

// NewStorageHandlers constructs StorageHandlers backed by ports.StorageService.
func NewStorageHandlers(svc storageAdminService, log *slog.Logger) *StorageHandlers {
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
		if errors.Is(err, ports.ErrStoragePathLocked) {
			WriteError(w, r, http.StatusConflict, "STORAGE_PATH_LOCKED", err.Error())
			return
		}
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

// HandleListStorageFiles handles GET /api/v1/admin/storage/files.
func (h *StorageHandlers) HandleListStorageFiles(w http.ResponseWriter, r *http.Request) {
	if query := r.URL.Query(); query.Has("folder") {
		offset := 0
		if query.Has("offset") {
			value, err := strconv.Atoi(query.Get("offset"))
			if err != nil || value < 0 {
				WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "invalid offset")
				return
			}
			offset = value
		}
		page, err := h.svc.BrowseFiles(r.Context(), ports.StorageBrowseQuery{
			Folder: query.Get("folder"), Search: query.Get("q"), Kind: query.Get("kind"), Offset: offset,
		})
		switch {
		case errors.Is(err, ports.ErrInvalidStorageConfig):
			WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "invalid storage folder or filter")
		case errors.Is(err, fs.ErrNotExist):
			WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "storage folder no longer exists")
		case err != nil:
			if h.log != nil {
				h.log.Error("browse storage files failed", slog.String("request_id", RequestIDFromContext(r.Context())), slog.String("error", err.Error()))
			}
			WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to list storage files")
		default:
			WriteJSON(w, http.StatusOK, page)
		}
		return
	}
	list, err := h.svc.ListFiles(r.Context())
	if err != nil {
		if h.log != nil {
			h.log.Error("list storage files failed",
				slog.String("request_id", RequestIDFromContext(r.Context())),
				slog.String("error", err.Error()),
			)
		}
		WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to list storage files")
		return
	}
	WriteJSON(w, http.StatusOK, list)
}

type deleteStorageFilesRequest struct {
	Paths []string `json:"paths"`
}

// HandleDeleteStorageFiles handles POST /api/v1/admin/storage/files/delete.
func (h *StorageHandlers) HandleDeleteStorageFiles(w http.ResponseWriter, r *http.Request) {
	var req deleteStorageFilesRequest
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	res, err := h.svc.DeleteFiles(r.Context(), req.Paths)
	if err != nil {
		if errors.Is(err, ports.ErrInvalidStorageConfig) {
			WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
			return
		}
		if h.log != nil {
			h.log.Error("delete storage files failed",
				slog.String("request_id", RequestIDFromContext(r.Context())),
				slog.String("error", err.Error()),
			)
		}
		WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to delete storage files")
		return
	}
	WriteJSON(w, http.StatusOK, res)
}

type purgeStorageRequest struct {
	Confirm string `json:"confirm"`
}

// HandlePurgeStorage handles POST /api/v1/admin/storage/purge.
func (h *StorageHandlers) HandlePurgeStorage(w http.ResponseWriter, r *http.Request) {
	var req purgeStorageRequest
	if err := decodeStrictJSON(r, &req); err != nil {
		WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	if req.Confirm != "DELETE" {
		WriteError(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "confirmation text must be exactly DELETE")
		return
	}
	res, err := h.svc.PurgeMusicStorage(r.Context())
	if err != nil {
		if h.log != nil {
			h.log.Error("purge storage failed",
				slog.String("request_id", RequestIDFromContext(r.Context())),
				slog.String("error", err.Error()),
			)
		}
		WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to purge VPS storage")
		return
	}
	WriteJSON(w, http.StatusOK, res)
}
