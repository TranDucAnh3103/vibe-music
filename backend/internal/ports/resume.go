package ports

import (
	"context"
	"errors"
	"time"
)

var ErrResumeConflict = errors.New("playback resume was updated elsewhere")

type PlaybackResume struct {
	PlaylistID string        `json:"playlist_id,omitempty"`
	Track      TrackSnapshot `json:"track"`
	Position   float64       `json:"position_sec"`
	Version    int64         `json:"version"`
	UpdatedAt  time.Time     `json:"updated_at"`
}

type ResumeStore interface {
	GetResume(context.Context, string) (*PlaybackResume, error)
	SaveResume(context.Context, string, PlaybackResume) (*PlaybackResume, error)
}

type SpokenStore interface {
	SetPlaylistKind(context.Context, string, string, string) error
	GetSpokenResume(context.Context, string, string) (*PlaybackResume, error)
}
