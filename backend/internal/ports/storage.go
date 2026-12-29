package ports

import (
	"context"
	"errors"
	"time"
)

var (
	// ErrStorageQuotaExceeded is returned when an upload or download would exceed the configured quota.
	ErrStorageQuotaExceeded = errors.New("storage quota exceeded")
	// ErrInvalidStorageConfig is returned when admin storage settings fail validation.
	ErrInvalidStorageConfig = errors.New("invalid storage configuration")
	// ErrStoragePathLocked is returned when an admin tries to change a storage path that already holds files.
	ErrStoragePathLocked = errors.New("storage path is locked while files exist")
)

// StorageSettings holds the admin-editable shared root storage policy.
type StorageSettings struct {
	VPSRootPath    string    `json:"vps_root_path"`
	ImportSubpath  string    `json:"import_subpath"`
	QuotaBytes     int64     `json:"quota_bytes"`
	MaxUploadBytes int64     `json:"max_upload_bytes"`
	UpdatedAt      time.Time `json:"updated_at"`
}

// StorageUsage summarizes measured disk usage against the active quota.
type StorageUsage struct {
	MusicBytes          int64   `json:"music_bytes"`
	ImportsBytes        int64   `json:"imports_bytes"`
	DataBytes           int64   `json:"data_bytes"`
	BackupsBytes        int64   `json:"backups_bytes"`
	TotalUsedBytes      int64   `json:"total_used_bytes"`
	QuotaBytes          int64   `json:"quota_bytes"`
	RemainingBytes      int64   `json:"remaining_bytes"`
	UsedPercent         float64 `json:"used_percent"`
	QuotaExceeded       bool    `json:"quota_exceeded"`
	MusicFileCount      int     `json:"music_file_count"`
	ImportsFileCount    int     `json:"imports_file_count"`
	RootPathLocked      bool    `json:"root_path_locked"`
	ImportSubpathLocked bool    `json:"import_subpath_locked"`
}

// StorageFileEntry describes one regular file inside the VPS music root.
type StorageFileEntry struct {
	Path       string    `json:"path"`
	Name       string    `json:"name"`
	SizeBytes  int64     `json:"size_bytes"`
	ModifiedAt time.Time `json:"modified_at"`
	Ext        string    `json:"ext"`
	IsAudio    bool      `json:"is_audio"`
	InImports  bool      `json:"in_imports"`
}

// StorageFileList returns a bounded listing of regular files inside the VPS music root.
type StorageFileList struct {
	Files      []StorageFileEntry `json:"files"`
	TotalCount int                `json:"total_count"`
	TotalBytes int64              `json:"total_bytes"`
	Truncated  bool               `json:"truncated"`
}

// StorageBrowseQuery scopes an admin file listing to a folder or its filtered descendants.
type StorageBrowseQuery struct {
	Folder string
	Search string
	Kind   string
	Offset int
}

type StorageBrowseEntry struct {
	StorageFileEntry
	Directory bool   `json:"directory"`
	Kind      string `json:"kind"`
}

type StorageBrowsePage struct {
	Entries []StorageBrowseEntry `json:"entries"`
	Total   int                  `json:"total"`
	HasMore bool                 `json:"has_more"`
}

// StorageDeleteResult summarizes a targeted multi-file force deletion and DB orphan cleanup.
type StorageDeleteResult struct {
	DeletedFiles      int            `json:"deleted_files"`
	FreedBytes        int64          `json:"freed_bytes"`
	MissingFiles      int            `json:"missing_files"`
	CleanedTracks     int            `json:"cleaned_tracks"`
	CleanedImportJobs int64          `json:"cleaned_import_jobs"`
	DeletedPaths      []string       `json:"deleted_paths"`
	DeletedTrackIDs   []string       `json:"deleted_track_ids"`
	Errors            []string       `json:"errors"`
	Status            *StorageStatus `json:"status"`
}

// StoragePurgeResult summarizes a full force-wipe of VPS music storage and DB orphan cleanup.
type StoragePurgeResult struct {
	DeletedFiles  int            `json:"deleted_files"`
	FreedBytes    int64          `json:"freed_bytes"`
	CleanedDBRows int64          `json:"cleaned_db_rows"`
	Status        *StorageStatus `json:"status"`
}

// StoragePaths exposes both active container mount paths and derived VPS host paths.
type StoragePaths struct {
	ContainerMusicRoot  string `json:"container_music_root"`
	ContainerImportDir  string `json:"container_import_dir"`
	ContainerDataDir    string `json:"container_data_dir"`
	ContainerBackupsDir string `json:"container_backups_dir"`
	VPSMusicDir         string `json:"vps_music_dir"`
	VPSImportsDir       string `json:"vps_imports_dir"`
	VPSDataDir          string `json:"vps_data_dir"`
	VPSBackupsDir       string `json:"vps_backups_dir"`
	VPSGonicDataDir     string `json:"vps_gonic_data_dir"`
	VPSGonicCacheDir    string `json:"vps_gonic_cache_dir"`
}

// StorageStatus bundles settings, live disk usage, and derived paths for the admin console.
type StorageStatus struct {
	Settings StorageSettings `json:"settings"`
	Usage    StorageUsage    `json:"usage"`
	Paths    StoragePaths    `json:"paths"`
}

// StorageSettingsUpdate carries admin-submitted policy updates.
type StorageSettingsUpdate struct {
	VPSRootPath    string `json:"vps_root_path"`
	ImportSubpath  string `json:"import_subpath"`
	QuotaBytes     int64  `json:"quota_bytes"`
	MaxUploadBytes int64  `json:"max_upload_bytes"`
}

// StorageSettingsStore persists the singleton storage_settings row.
type StorageSettingsStore interface {
	GetStorageSettings(ctx context.Context) (*StorageSettings, error)
	UpsertStorageSettings(ctx context.Context, settings *StorageSettings) error
}

// StorageService manages shared root storage policy, live usage scanning, and quota enforcement.
type StorageService interface {
	GetStatus(ctx context.Context) (*StorageStatus, error)
	GetSettings(ctx context.Context) (StorageSettings, error)
	UpdateSettings(ctx context.Context, upd StorageSettingsUpdate) (*StorageStatus, error)
	ResolveImportDir(ctx context.Context) string
	MaxUploadBytes(ctx context.Context) int64
	CheckQuota(ctx context.Context, incomingBytes int64) error
	ListFiles(ctx context.Context) (*StorageFileList, error)
	DeleteFiles(ctx context.Context, relPaths []string) (*StorageDeleteResult, error)
	PurgeMusicStorage(ctx context.Context) (*StoragePurgeResult, error)
}
