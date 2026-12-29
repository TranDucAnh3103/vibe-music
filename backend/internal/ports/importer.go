package ports

import (
	"context"
	"errors"
	"io"
	"time"
)

// MaxPendingImports bounds the shared queue, including jobs already running.
const MaxPendingImports = 50

var ErrImportQueueFull = errors.New("import queue capacity exceeded")

// ImportSourceType identifies how a track entered the import pipeline.
type ImportSourceType string

const (
	ImportSourceUpload  ImportSourceType = "upload"
	ImportSourceYouTube ImportSourceType = "youtube"
)

// ImportStatus represents the lifecycle state of an import job.
type ImportStatus string

const (
	ImportStatusQueued      ImportStatus = "queued"
	ImportStatusDownloading ImportStatus = "downloading"
	ImportStatusConverting  ImportStatus = "converting"
	ImportStatusScanning    ImportStatus = "scanning"
	ImportStatusCompleted   ImportStatus = "completed"
	ImportStatusFailed      ImportStatus = "failed"
	ImportStatusCancelled   ImportStatus = "cancelled"
)

// ImportJob tracks a single uploaded file or YouTube-to-MP3 queue entry.
type ImportJob struct {
	ID           string           `json:"id"`
	UserID       string           `json:"user_id"`
	BatchID      string           `json:"batch_id,omitempty"`
	SourceType   ImportSourceType `json:"source_type"`
	SourceURL    string           `json:"source_url,omitempty"`
	Title        string           `json:"title"`
	Artist       string           `json:"artist,omitempty"`
	Album        string           `json:"album,omitempty"`
	TargetFolder string           `json:"target_folder,omitempty"`
	Status       ImportStatus     `json:"status"`
	Progress     int              `json:"progress"`
	OutputPath   string           `json:"output_path,omitempty"`
	ErrorMessage string           `json:"error_message,omitempty"`
	CreatedAt    time.Time        `json:"created_at"`
	UpdatedAt    time.Time        `json:"updated_at"`
}

// ImportQueueSummary summarizes job counts for a user's queue view.
type ImportQueueSummary struct {
	Total      int `json:"total"`
	Queued     int `json:"queued"`
	Active     int `json:"active"`
	Completed  int `json:"completed"`
	Failed     int `json:"failed"`
	QueueLimit int `json:"queue_limit"`
	QueueUsed  int `json:"queue_used"`
}

// ImportCapabilities reports server-side media import tooling readiness and shared storage quota.
type ImportCapabilities struct {
	ImportDirConfigured   bool   `json:"import_dir_configured"`
	YtDlpAvailable        bool   `json:"yt_dlp_available"`
	FFmpegAvailable       bool   `json:"ffmpeg_available"`
	MaxUploadBytes        int64  `json:"max_upload_bytes"`
	StorageUsedBytes      int64  `json:"storage_used_bytes,omitempty"`
	StorageQuotaBytes     int64  `json:"storage_quota_bytes,omitempty"`
	StorageRemainingBytes int64  `json:"storage_remaining_bytes,omitempty"`
	ImportSubpath         string `json:"import_subpath,omitempty"`
	VPSRootPath           string `json:"vps_root_path,omitempty"`
}

// ImportUploadRequest carries a single streamed audio file upload.
type ImportUploadRequest struct {
	UserID       string
	BatchID      string
	Filename     string
	RelativePath string
	Folder       string
	ConvertMP3   bool
	Body         io.Reader
}

// ImportYouTubeRequest queues one or more YouTube video/playlist URLs.
type ImportYouTubeRequest struct {
	UserID  string
	URLs    []string
	Folder  string
	BatchID string
}

// ImportStore persists import jobs with strict user_id ownership on user-facing methods.
type ImportStore interface {
	CreateJob(ctx context.Context, job *ImportJob) error
	CreateJobs(ctx context.Context, jobs []*ImportJob) error
	CountPendingJobs(ctx context.Context) (int, error)
	GetJob(ctx context.Context, userID, id string) (*ImportJob, error)
	ListJobs(ctx context.Context, userID string, limit int) ([]ImportJob, error)
	NextQueuedJob(ctx context.Context) (*ImportJob, error)
	UpdateJobProgress(ctx context.Context, id string, status ImportStatus, progress int, outputPath, errMsg string) error
	UpdateJobMeta(ctx context.Context, id, title, artist, album string) error
	ResetStaleActiveJobs(ctx context.Context, errMsg string) error
	CancelJob(ctx context.Context, userID, id string) error
	RetryJob(ctx context.Context, userID, id string) (*ImportJob, error)
	DeleteCompletedJobs(ctx context.Context, userID string) (int64, error)
}

// ImportService defines the HTTP-facing music import operations.
type ImportService interface {
	Capabilities() ImportCapabilities
	ListJobs(ctx context.Context, userID string, limit int) ([]ImportJob, ImportQueueSummary, error)
	ImportUpload(ctx context.Context, req ImportUploadRequest) (*ImportJob, error)
	EnqueueYouTube(ctx context.Context, req ImportYouTubeRequest) ([]ImportJob, int, error)
	CancelJob(ctx context.Context, userID, id string) error
	RetryJob(ctx context.Context, userID, id string) (*ImportJob, error)
	ClearCompleted(ctx context.Context, userID string) (int64, error)
}
