package httpx

import (
	"context"
	"slices"
	"testing"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

type trackLookupFixture map[string]error

func (fixture trackLookupFixture) GetTrack(_ context.Context, id string) (*ports.Track, error) {
	return nil, fixture[id]
}

func TestAvailableSnapshotsKeepsUnverifiedTracks(t *testing.T) {
	rows := []string{"present", "deleted", "temporarily-unavailable", "deleted"}
	lookup := trackLookupFixture{"deleted": ports.ErrNotFound, "temporarily-unavailable": ports.ErrUnavailable}
	got := availableSnapshots(t.Context(), lookup, rows, func(id string) string { return id })
	want := []string{"present", "temporarily-unavailable"}
	if !slices.Equal(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}
