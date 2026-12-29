package importer

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

type artworkCatalog struct{ ports.MediaCatalogPort }

func (artworkCatalog) GetTrack(_ context.Context, id string) (*ports.Track, error) {
	return &ports.Track{ID: id, Path: id + ".mp3"}, nil
}

func TestEmbeddedCoverIgnoresSiblingAndFolderArtwork(t *testing.T) {
	root := t.TempDir()
	for _, name := range []string{"has-cover.mp3", "no-cover.mp3", "cover.jpg"} {
		if err := os.WriteFile(filepath.Join(root, name), []byte("fixture"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	jpeg := []byte{0xff, 0xd8, 0xff, 0xdb, 0x00, 0x01}
	runner := &fakeRunner{outputFn: func(name string, args []string) ([]byte, error) {
		if name != "ffmpeg" || !slices.Contains(args, "0:v:disp:attached_pic") {
			t.Fatalf("only attached pictures may be used: %s %v", name, args)
		}
		if slices.Contains(args, filepath.Join(root, "has-cover.mp3")) {
			return jpeg, nil
		}
		return nil, errors.New("file has no attached picture")
	}}
	load := embeddedCoverLoader(artworkCatalog{}, root, runner)
	ctx := context.Background()
	for range 2 {
		cover, err := load(ctx, "has-cover", 128)
		if err != nil {
			t.Fatal(err)
		}
		got, err := io.ReadAll(cover.Body)
		_ = cover.Body.Close()
		if err != nil || !slices.Equal(got, jpeg) {
			t.Fatalf("cover = %v, %v", got, err)
		}
		if _, err := load(ctx, "no-cover", 128); !errors.Is(err, ports.ErrNotFound) {
			t.Fatalf("no cover = %v", err)
		}
	}
	if len(runner.outputCalls) != 2 {
		t.Fatalf("each file should be checked once: %d calls", len(runner.outputCalls))
	}
}
