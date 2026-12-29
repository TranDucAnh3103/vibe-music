package ports

import "context"

type PlaylistShare struct {
	ID       string `json:"id"`
	Username string `json:"username"`
	CanEdit  bool   `json:"can_edit"`
}

type SharedPlaylist struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Owner      string `json:"owner"`
	CanEdit    bool   `json:"can_edit"`
	TrackCount int    `json:"track_count"`
	CoverArtID string `json:"cover_art_id,omitempty"`
}

type SharedPlaylistDetail struct {
	*PlaylistDetail
	CanEdit bool `json:"can_edit"`
}

type PlaylistShareStore interface {
	ListPlaylistShares(context.Context, string, string) ([]PlaylistShare, error)
	SharePlaylist(context.Context, string, string, string, bool) error
	UnsharePlaylist(context.Context, string, string, string) error
	ListSharedPlaylists(context.Context, string) ([]SharedPlaylist, error)
	GetSharedPlaylist(context.Context, string, string) (*SharedPlaylistDetail, error)
	ApplySharedPlaylistTrackChanges(context.Context, string, string, PlaylistTrackChanges, func(string) bool) error
}
