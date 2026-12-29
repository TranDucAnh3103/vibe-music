package gonic

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/mypop-music/mypop-music/backend/internal/config"
	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

func TestMultiLibraryChecksAccessBeforeCatalogAndStream(t *testing.T) {
	type accessKey struct{}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"subsonic-response":{"status":"ok","song":{"id":"track","title":"Book","albumId":"chapter","coverArt":"art"}}}`))
	}))
	t.Cleanup(upstream.Close)
	settings := config.Config{GonicBaseURL: upstream.URL, GonicUser: "fixture", GonicPassword: "test"}
	multi := NewMultiLibrary(NewClient(settings), config.Config{MusicSources: []config.MusicSource{{
		ID: "private", Name: "Private", URL: upstream.URL, Username: "fixture", AllowedUsers: []string{"owner"},
	}}}, func(ctx context.Context, users []string) bool { return ctx.Value(accessKey{}) == users[0] })
	ctx := context.Background()
	if _, err := multi.GetTrack(ctx, "private~track"); !errors.Is(err, ports.ErrNotFound) {
		t.Fatalf("unauthorized track: %v", err)
	}
	if stream, err := multi.OpenStream(ctx, ports.StreamRequest{TrackID: "private~track"}); !errors.Is(err, ports.ErrNotFound) {
		if stream != nil {
			_ = stream.Body.Close()
		}
		t.Fatalf("unauthorized stream: %v", err)
	}
	track, err := multi.GetTrack(context.WithValue(ctx, accessKey{}, "owner"), "private~track")
	if err != nil || track.ID != "private~track" || track.AlbumID != "private~chapter" || track.CoverArtID != "private~art" {
		t.Fatalf("authorized track lost its source namespace: %+v %v", track, err)
	}
}
