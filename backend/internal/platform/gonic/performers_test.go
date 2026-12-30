package gonic

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/mypop-music/mypop-music/backend/internal/config"
	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

func TestPerformerCatalogSeparatesCompilationsAndSingles(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/rest/getArtists":
			_, _ = io.WriteString(w, `{"subsonic-response":{"status":"ok","artists":{"index":[{"artist":[{"id":"mix","name":"Various Artists","albumCount":1}]}]}}}`)
		case "/rest/getArtist":
			_, _ = io.WriteString(w, `{"subsonic-response":{"status":"ok","artist":{"id":"a","name":"Artist A","album":[{"id":"mix-album","name":"Weekend Mix","artist":"Various Artists","artistId":"mix"}]}}}`)
		case "/rest/search3":
			q := r.URL.Query()
			if !q.Has("query") || q.Get("query") != `""` || q.Get("artistCount") != "0" || q.Get("albumCount") != "0" {
				t.Error("expected track-only empty search")
			}
			switch q.Get("songOffset") {
			case "0":
				_, _ = io.WriteString(w, `{"subsonic-response":{"status":"ok","searchResult3":{"song":[{"id":"t1","title":"Duet","artist":"Artist A & Artist B","artistId":"combined","artists":[{"id":"a","name":"Artist A"},{"id":"b","name":"Artist B"}],"album":"Weekend Mix","albumId":"mix-album"},{"id":"t2","title":"Solo A","artist":"Artist A","artistId":"a","album":"Unknown Album"},{"id":"t3","title":"Album B","artist":"Artist B","artistId":"b","album":"Weekend Mix","albumId":"mix-album"}]}}}`)
			case "3":
				_, _ = io.WriteString(w, `{"subsonic-response":{"status":"ok","searchResult3":{"song":[{"id":"t4","title":"Uncredited single"}]}}}`)
			default:
				_, _ = io.WriteString(w, `{"subsonic-response":{"status":"ok","searchResult3":{}}}`)
			}
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()
	client := NewClient(config.Config{GonicBaseURL: srv.URL})
	ctx := context.Background()
	artists, err := client.GetArtists(ctx)
	if err != nil || len(artists) != 2 || artists[0].ID != "a" || artists[1].ID != "b" || artists[0].TrackCount != 2 {
		t.Fatalf("performer index: %+v, %v", artists, err)
	}
	matches, err := client.Search(ctx, ports.SearchQuery{Text: "Artist B", Kind: "artists"})
	if err != nil || len(matches.Artists) != 1 || matches.Artists[0].ID != "b" {
		t.Fatalf("performer-only search: %+v, %v", matches, err)
	}
	artist, err := client.GetArtist(ctx, "a")
	if err != nil || len(artist.Albums) != 0 || len(artist.Tracks) != 2 ||
		artist.Tracks[0].ID != "t1" || artist.Tracks[0].Standalone || !artist.Tracks[1].Standalone {
		t.Fatalf("artist detail: %+v, %v", artist, err)
	}
	singles, more, err := client.GetSingles(ctx, 1, 0)
	if err != nil || !more || len(singles) != 1 || singles[0].ID != "t2" {
		t.Fatalf("singles first page: %+v, %v, %v", singles, more, err)
	}
	singles, more, err = client.GetSingles(ctx, 1, 1)
	if err != nil || more || len(singles) != 1 || singles[0].ID != "t4" {
		t.Fatalf("singles second page: %+v, %v, %v", singles, more, err)
	}
}
