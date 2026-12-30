package gonic

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/mypop-music/mypop-music/backend/internal/config"
	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

func TestDeletedLocalTrackIsUnavailableBeforeScan(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "fixture.mp3")
	if err := os.WriteFile(path, []byte("test fixture"), 0o600); err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/rest/getSong":
			_, _ = w.Write([]byte(`{"subsonic-response":{"status":"ok","song":{"id":"track","path":"fixture.mp3"}}}`))
		case "/rest/getAlbum":
			_, _ = w.Write([]byte(`{"subsonic-response":{"status":"ok","album":{"id":"album","songCount":1,"song":[{"id":"track","path":"fixture.mp3"}]}}}`))
		default:
			t.Errorf("unexpected upstream request: %s", r.URL.Path)
			w.WriteHeader(http.StatusBadRequest)
		}
	}))
	defer server.Close()

	settings := config.Config{GonicBaseURL: server.URL, MusicRootDir: root}
	client := NewClient(settings)
	if _, err := client.GetTrack(t.Context(), "track"); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if _, err := client.GetTrack(t.Context(), "track"); !errors.Is(err, ports.ErrNotFound) {
		t.Fatalf("deleted track: %v", err)
	}
	if _, err := client.GetAlbum(t.Context(), "album"); !errors.Is(err, ports.ErrNotFound) {
		t.Fatalf("album with no remaining files: %v", err)
	}
	if _, err := client.OpenStream(t.Context(), ports.StreamRequest{TrackID: "track"}); !errors.Is(err, ports.ErrNotFound) {
		t.Fatalf("deleted track stream: %v", err)
	}

	settings.MusicRootDir = filepath.Join(root, "unavailable")
	if _, err := NewClient(settings).GetTrack(t.Context(), "track"); err != nil {
		t.Fatalf("unavailable music mount is not evidence of a deletion: %v", err)
	}
}
