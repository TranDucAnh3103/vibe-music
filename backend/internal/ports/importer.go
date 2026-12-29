package ports

import (
	"context"
	"errors"
	"io"
	"time"
)

// MaxPendingImports bounds the shared queue, including jobs already running.
const MaxPendingImports = 50

// MaxCoverUploadBytes caps optional uploaded cover artwork (4 MiB).
const MaxCoverUploadBytes int64 = 4 << 20

var ErrImportQueueFull = errors.New("import queue capacity exceeded")
var ErrImportDuplicate = errors.New("this audio is already queued or in the library")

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
	AlbumArtist  string           `json:"album_artist,omitempty"`
	Album        string           `json:"album,omitempty"`
	Genre        string           `json:"genre,omitempty"`
	Year         int              `json:"year,omitempty"`
	TrackNumber  int              `json:"track_number,omitempty"`
	CoverPath    string           `json:"-"`
	HasCover     bool             `json:"has_cover"`
	TargetFolder string           `json:"target_folder,omitempty"`
	Status       ImportStatus     `json:"status"`
	Progress     int              `json:"progress"`
	OutputPath   string           `json:"output_path,omitempty"`
	ErrorMessage string           `json:"error_message,omitempty"`
	CreatedAt    time.Time        `json:"created_at"`
	UpdatedAt    time.Time        `json:"updated_at"`
}

// ImportJobMetaUpdate carries optional metadata fields to update on an import job.
type ImportJobMetaUpdate struct {
	Title        string
	Artist       string
	AlbumArtist  string
	Album        string
	Genre        string
	Year         int
	TrackNumber  int
	TargetFolder string
	CoverPath    string
	HasCover     bool
	UpdateCover  bool
}

// ImportQueueSummary summarizes job counts for a user's queue view.
type ImportQueueSummary struct {
	Total      int  `json:"total"`
	Queued     int  `json:"queued"`
	Active     int  `json:"active"`
	Completed  int  `json:"completed"`
	Failed     int  `json:"failed"`
	Paused     bool `json:"paused"`
	QueueLimit int  `json:"queue_limit"`
	QueueUsed  int  `json:"queue_used"`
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

// ImportUploadRequest carries a single streamed audio file upload and optional metadata/cover.
type ImportUploadRequest struct {
	UserID           string
	BatchID          string
	Filename         string
	RelativePath     string
	Folder           string
	ConvertMP3       bool
	Title            string
	Artist           string
	AlbumArtist      string
	Album            string
	Genre            string
	Year             int
	TrackNumber      int
	Organize         bool
	Body             io.Reader
	CoverBody        io.Reader
	CoverContentType string
	CoverFilename    string
	CoverIfMissing   bool
	CoverSize        int64
}

// ImportYouTubeRequest queues one or more YouTube video/playlist URLs.
type ImportYouTubeRequest struct {
	UserID        string
	URLs          []string
	Folder        string
	BatchID       string
	Title         string
	Artist        string
	AlbumArtist   string
	Album         string
	Genre         string
	Year          int
	TrackNumber   int
	Organize      *bool
	FetchMetadata *bool
}

// YouTubeProbeEntry describes a single video extracted from a playlist or mix URL.
type YouTubeProbeEntry struct {
	ID           string `json:"id"`
	URL          string `json:"url"`
	Title        string `json:"title"`
	Artist       string `json:"artist,omitempty"`
	DurationSec  int    `json:"duration_sec,omitempty"`
	ThumbnailURL string `json:"thumbnail_url,omitempty"`
}

// YouTubeProbeResult summarizes metadata extracted from a YouTube URL without downloading media.
type YouTubeProbeResult struct {
	Title        string              `json:"title"`
	Artist       string              `json:"artist"`
	Album        string              `json:"album"`
	AlbumArtist  string              `json:"album_artist"`
	Genre        string              `json:"genre"`
	Year         int                 `json:"year"`
	DurationSec  int                 `json:"duration_sec"`
	ThumbnailURL string              `json:"thumbnail_url"`
	IsPlaylist   bool                `json:"is_playlist"`
	IsMix        bool                `json:"is_mix"`
	EntryCount   int                 `json:"entry_count"`
	MaxApplied   int                 `json:"max_applied,omitempty"`
	Truncated    bool                `json:"truncated,omitempty"`
	Entries      []YouTubeProbeEntry `json:"entries,omitempty"`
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
	UpdateJobMetadata(ctx context.Context, id string, meta ImportJobMetaUpdate) error
	ResetStaleActiveJobs(ctx context.Context, errMsg string) error
	CancelJob(ctx context.Context, userID, id string) error
	RetryJob(ctx context.Context, userID, id string) (*ImportJob, error)
	UpdateJobUser(ctx context.Context, userID, id string, meta ImportJobMetaUpdate) (*ImportJob, error)
	DeleteJob(ctx context.Context, userID, id string) error
	DeleteCompletedJobs(ctx context.Context, userID string) (int64, error)
	RequeueJob(ctx context.Context, id string) error
	CancelJobs(ctx context.Context, userID string, ids []string, allPending bool) ([]string, error)
	DeleteJobs(ctx context.Context, userID string, ids []string, all bool) ([]string, error)
	RetryJobs(ctx context.Context, userID string, ids []string, allFailed bool) (int64, error)
	GetQueuePaused(ctx context.Context) (bool, error)
	SetQueuePaused(ctx context.Context, paused bool) error
}

// LibraryFileUpdateRequest describes edits written to an audio file's ID3 tags,
// optional embedded/folder cover art, and optional Artist/Album/ move.
type LibraryFileUpdateRequest struct {
	Title       string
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

// LibraryFileEditor safely edits or deletes shared audio files strictly inside MUSIC_ROOT_DIR.
type LibraryFileEditor interface {
	UpdateTrackFile(ctx context.Context, relPath string, req LibraryFileUpdateRequest) (newRelPath string, err error)
	DeleteTrackFile(ctx context.Context, relPath string) error
	WriteAlbumCover(ctx context.Context, relTrackPaths []string, coverData []byte, coverMIME, coverName string) error
}

// ImportService defines the HTTP-facing music import operations.
type ImportService interface {
	Capabilities() ImportCapabilities
	ListJobs(ctx context.Context, userID string, limit int) ([]ImportJob, ImportQueueSummary, error)
	ImportUpload(ctx context.Context, req ImportUploadRequest) (*ImportJob, error)
	EnqueueYouTube(ctx context.Context, req ImportYouTubeRequest) ([]ImportJob, int, error)
	ProbeYouTube(ctx context.Context, rawURL string) (*YouTubeProbeResult, error)
	CancelJob(ctx context.Context, userID, id string) error
	RetryJob(ctx context.Context, userID, id string) (*ImportJob, error)
	UpdateJob(ctx context.Context, userID, id string, meta ImportJobMetaUpdate) (*ImportJob, error)
	DeleteJob(ctx context.Context, userID, id string) error
	ClearCompleted(ctx context.Context, userID string) (int64, error)
	SetQueuePaused(ctx context.Context, paused bool) error
	CancelJobs(ctx context.Context, userID string, ids []string, allPending bool) (int64, error)
	DeleteJobs(ctx context.Context, userID string, ids []string, all bool) (int64, error)
	RetryJobs(ctx context.Context, userID string, ids []string, allFailed bool) (int64, error)
}
