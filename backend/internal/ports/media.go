package ports

import (
	"context"
	"errors"
	"io"
	"net/http"
)

// Sentinel errors shared across catalog adapters and HTTP handlers.
var (
	ErrNotFound    = errors.New("resource not found")
	ErrForbidden   = errors.New("operation not permitted")
	ErrUnavailable = errors.New("media backend unavailable")
)

// Artist represents a normalized music artist summary.
type Artist struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	AlbumCount int    `json:"album_count"`
	CoverArtID string `json:"cover_art_id,omitempty"`
	TrackCount int    `json:"track_count,omitempty"`
}

// ArtistDetail includes an artist's discography.
type ArtistDetail struct {
	Artist
	Albums []Album `json:"albums"`
	Tracks []Track `json:"tracks"`
}

// Album represents a normalized music album summary.
type Album struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Artist      string `json:"artist"`
	ArtistID    string `json:"artist_id,omitempty"`
	CoverArtID  string `json:"cover_art_id,omitempty"`
	Year        int    `json:"year,omitempty"`
	Genre       string `json:"genre,omitempty"`
	SongCount   int    `json:"song_count"`
	DurationSec int    `json:"duration_sec"`
}

// AlbumDetail includes an album's ordered track listing.
type AlbumDetail struct {
	Album
	Tracks []Track `json:"tracks"`
}

type ArtistCredit struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// Track represents a normalized playable audio track.
type Track struct {
	ID          string         `json:"id"`
	Title       string         `json:"title"`
	Artist      string         `json:"artist"`
	ArtistID    string         `json:"artist_id,omitempty"`
	Artists     []ArtistCredit `json:"artists,omitempty"`
	Album       string         `json:"album"`
	AlbumID     string         `json:"album_id,omitempty"`
	Standalone  bool           `json:"standalone,omitempty"`
	CoverArtID  string         `json:"cover_art_id,omitempty"`
	TrackNumber int            `json:"track_number,omitempty"`
	DiscNumber  int            `json:"disc_number,omitempty"`
	DurationSec int            `json:"duration_sec"`
	BitRate     int            `json:"bit_rate,omitempty"`
	ContentType string         `json:"content_type,omitempty"`
	Suffix      string         `json:"suffix,omitempty"`
	Year        int            `json:"year,omitempty"`
	Genre       string         `json:"genre,omitempty"`
	// Path is the server-side relative path inside MUSIC_ROOT_DIR returned by Gonic.
	// Never exposed in HTTP JSON responses.
	Path string `json:"-"`
}

// AlbumListQuery configures paginated album browsing.
type AlbumListQuery struct {
	FolderID string
	Type     string // newest, recent, alphabeticalByName, alphabeticalByArtist, frequent, random
	Size     int
	Offset   int
}

// SearchQuery selects a page in one group, or previews all groups.
type SearchQuery struct {
	Text   string
	Kind   string
	Limit  int
	Offset int
}

// SearchResult groups search matches across artists, albums, and tracks.
type SearchResult struct {
	Artists []Artist        `json:"artists"`
	Albums  []Album         `json:"albums"`
	Tracks  []Track         `json:"tracks"`
	HasMore map[string]bool `json:"has_more"`
}

// ScanStatus reports Gonic library scan progress.
type ScanStatus struct {
	Scanning bool `json:"scanning"`
	Count    int  `json:"count"`
}

// EmbeddedCoverPrefix identifies an audio file's attached picture.
const EmbeddedCoverPrefix = "embedded:"

// CoverArtResponse wraps a cover art image stream. The caller closes Body.
type CoverArtResponse struct {
	ContentType string
	Body        io.ReadCloser
}

// MediaCatalogPort defines the server-side catalog & library scan facade over Gonic.
type MediaCatalogPort interface {
	Ping(ctx context.Context) error
	GetArtists(ctx context.Context) ([]Artist, error)
	GetArtist(ctx context.Context, artistID string) (*ArtistDetail, error)
	GetAlbumList(ctx context.Context, query AlbumListQuery) ([]Album, error)
	GetAlbum(ctx context.Context, albumID string) (*AlbumDetail, error)
	GetTrack(ctx context.Context, trackID string) (*Track, error)
	Search(ctx context.Context, query SearchQuery) (*SearchResult, error)
	GetCoverArt(ctx context.Context, coverArtID string, size int) (*CoverArtResponse, error)
	StartScan(ctx context.Context) (*ScanStatus, error)
	GetScanStatus(ctx context.Context) (*ScanStatus, error)
}

// StreamRequest encapsulates a validated upstream audio stream request.
// Format defaults to "raw" in BaseCore (ADR-0010 / ARCH-008) while staying
// extensible for opt-in transcoding parameters in later phases.
type StreamRequest struct {
	TrackID    string
	Method     string
	Range      string
	IfRange    string
	Format     string
	MaxBitRate int
}

// StreamResponse wraps the upstream HTTP stream response. Caller MUST close Body.
type StreamResponse struct {
	StatusCode int
	Headers    http.Header
	Body       io.ReadCloser
}

// MediaStreamPort defines the backend-controlled streaming boundary (ADR-0010).
type MediaStreamPort interface {
	OpenStream(ctx context.Context, req StreamRequest) (*StreamResponse, error)
}

type MusicFolder struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type MusicFolderCatalog interface {
	GetMusicFolders(context.Context) ([]MusicFolder, error)
}
