package ports

import (
	"context"
	"time"
)

// TrackSnapshot captures display metadata stored alongside app-owned user rows
// (favorites, playlists, history) so pages render immediately without N+1 Gonic lookups.
type TrackSnapshot struct {
	TrackID     string `json:"track_id"`
	Title       string `json:"title"`
	Artist      string `json:"artist"`
	Album       string `json:"album"`
	AlbumID     string `json:"album_id,omitempty"`
	CoverArtID  string `json:"cover_art_id,omitempty"`
	DurationSec int    `json:"duration_sec"`
}

// FavoriteTrack represents a track liked by a user.
type FavoriteTrack struct {
	TrackSnapshot
	CreatedAt time.Time `json:"created_at"`
}

// Playlist represents a user-owned playlist summary.
type Playlist struct {
	Kind        string    `json:"kind"`
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Description string    `json:"description"`
	TrackCount  int       `json:"track_count"`
	CoverArtID  string    `json:"cover_art_id,omitempty"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

// PlaylistTrack represents an ordered track entry within a playlist.
type PlaylistTrack struct {
	EntryID  string `json:"entry_id"`
	Position int    `json:"position"`
	TrackSnapshot
	AddedAt time.Time `json:"added_at"`
}

// PlaylistDetail includes playlist metadata and ordered tracks.
type PlaylistDetail struct {
	Playlist
	Tracks []PlaylistTrack `json:"tracks"`
}

// HistoryEntry records a track playback event for a user.
type HistoryEntry struct {
	ID int64 `json:"id"`
	TrackSnapshot
	PlayedAt time.Time `json:"played_at"`
}

// MusicStore defines app-owned user-scoped persistence (favorites, playlists, play history).
// Every operation MUST enforce strict user_id ownership to prevent IDOR (ADR-0005).
type MusicStore interface {
	ListFavorites(ctx context.Context, userID string) ([]FavoriteTrack, error)
	AddFavorite(ctx context.Context, userID string, track TrackSnapshot) error
	RemoveFavorite(ctx context.Context, userID, trackID string) error
	ClearFavorites(ctx context.Context, userID string) error

	ListPlaylists(ctx context.Context, userID string) ([]Playlist, error)
	CreatePlaylist(ctx context.Context, userID, id, name, description string) (*Playlist, error)
	GetPlaylist(ctx context.Context, userID, playlistID string) (*PlaylistDetail, error)
	UpdatePlaylist(ctx context.Context, userID, playlistID, name, description string) (*Playlist, error)
	DeletePlaylist(ctx context.Context, userID, playlistID string) error

	AddPlaylistTrack(ctx context.Context, userID, playlistID, entryID string, track TrackSnapshot) (*PlaylistTrack, error)
	RemovePlaylistTrack(ctx context.Context, userID, playlistID, entryID string) error
	ReorderPlaylistTracks(ctx context.Context, userID, playlistID string, orderedEntryIDs []string) error

	ListHistory(ctx context.Context, userID string, limit, offset int) ([]HistoryEntry, error)
	RecordPlay(ctx context.Context, userID string, track TrackSnapshot) (*HistoryEntry, error)
	DeleteHistoryEntry(ctx context.Context, userID string, id int64) error
	ClearHistory(ctx context.Context, userID string) error

	SyncTrackSnapshot(ctx context.Context, trackID, title, artist, album string) error
	DeleteTrackRefs(ctx context.Context, trackID string) error
	DeleteCollectionRefs(ctx context.Context, kind, mediaID string) error
}
