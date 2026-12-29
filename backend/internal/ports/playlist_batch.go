package ports

import (
	"context"
	"errors"
)

var ErrPlaylistChanged = errors.New("playlist changed")

type PlaylistTrackChanges struct {
	Version string          `json:"version"`
	Remove  []string        `json:"remove"`
	Insert  []PlaylistTrack `json:"insert"`
}

type PlaylistBatchStore interface {
	ApplyPlaylistTrackChanges(context.Context, string, string, PlaylistTrackChanges) error
}
