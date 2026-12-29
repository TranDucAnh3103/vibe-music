package gonic

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/mypop-music/mypop-music/backend/internal/config"
	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

func TestCatalogEndpointsAndErrorSanitization(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rest/getArtists":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"subsonic-response":{"status":"ok","artists":{"index":[{"artist":[{"id":"ar-1","name":"Vibe Artist","albumCount":1,"coverArt":"ar-1"}]}]}}}`))
		case "/rest/getArtist":
			if r.URL.Query().Get("id") == "missing" {
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(`{"subsonic-response":{"status":"failed","error":{"code":70,"message":"Artist not found"}}}`))
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"subsonic-response":{"status":"ok","artist":{"id":"ar-1","name":"Vibe Artist","albumCount":1,"album":[{"id":"al-1","name":"Night Drive","artist":"Vibe Artist","artistId":"ar-1","songCount":1,"duration":180}]}}}`))
		case "/rest/getAlbumList2":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"subsonic-response":{"status":"ok","albumList2":{"album":[{"id":42,"name":"Numeric ID","artist":"Artist","songCount":2,"duration":300}]}}}`))
		case "/rest/getAlbum":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"subsonic-response":{"status":"ok","album":{"id":"al-1","name":"Night Drive","artist":"Vibe Artist","songCount":1,"duration":180,"song":[{"id":"tr-1","title":"Pulse","artist":"Vibe Artist","album":"Night Drive","albumId":"al-1","duration":180,"track":1}]}}}`))
		case "/rest/getSong":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"subsonic-response":{"status":"ok","song":{"id":"tr-1","title":"Pulse","artist":"Vibe Artist","album":"Night Drive","duration":180}}}`))
		case "/rest/search3":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"subsonic-response":{"status":"ok","searchResult3":{"artist":[{"id":"ar-1","name":"Vibe Artist"}],"album":[{"id":"al-1","name":"Night Drive"}],"song":[{"id":"tr-1","title":"Pulse","duration":180}]}}}`))
		case "/rest/getCoverArt":
			if r.URL.Query().Get("id") == "jsonerr" {
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(`{"subsonic-response":{"status":"failed","error":{"code":70,"message":"not found"}}}`))
				return
			}
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write([]byte("PNGDATA"))
		case "/rest/startScan", "/rest/getScanStatus":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"subsonic-response":{"status":"ok","scanStatus":{"scanning":false,"count":12}}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	client := NewClient(config.Config{
		GonicBaseURL:  srv.URL,
		GonicUser:     "secret-user",
		GonicPassword: "secret-password",
	})
	ctx := context.Background()

	artists, err := client.GetArtists(ctx)
	if err != nil || len(artists) != 1 || artists[0].Name != "Vibe Artist" {
		t.Fatalf("GetArtists: %+v err=%v", artists, err)
	}
	if _, err := client.GetArtist(ctx, "missing"); !errors.Is(err, ports.ErrNotFound) {
		t.Fatalf("expected ErrNotFound, got %v", err)
	}
	artistDetail, err := client.GetArtist(ctx, "ar-1")
	if err != nil || len(artistDetail.Albums) != 1 {
		t.Fatalf("GetArtist: %+v err=%v", artistDetail, err)
	}
	albums, err := client.GetAlbumList(ctx, ports.AlbumListQuery{Type: "invalid-falls-back", Size: 10})
	if err != nil || len(albums) != 1 || albums[0].ID != "42" {
		t.Fatalf("GetAlbumList: %+v err=%v", albums, err)
	}
	albumDetail, err := client.GetAlbum(ctx, "al-1")
	if err != nil || len(albumDetail.Tracks) != 1 || albumDetail.Tracks[0].Title != "Pulse" {
		t.Fatalf("GetAlbum: %+v err=%v", albumDetail, err)
	}
	track, err := client.GetTrack(ctx, "tr-1")
	if err != nil || track.Title != "Pulse" {
		t.Fatalf("GetTrack: %+v err=%v", track, err)
	}
	search, err := client.Search(ctx, ports.SearchQuery{Text: "Pulse", Limit: 10})
	if err != nil || len(search.Tracks) != 1 || len(search.Albums) != 1 || len(search.Artists) != 1 {
		t.Fatalf("Search: %+v err=%v", search, err)
	}
	cover, err := client.GetCoverArt(ctx, "al-1", 300)
	if err != nil {
		t.Fatalf("GetCoverArt: %v", err)
	}
	raw, _ := io.ReadAll(cover.Body)
	_ = cover.Body.Close()
	if string(raw) != "PNGDATA" || cover.ContentType != "image/png" {
		t.Fatalf("unexpected cover art: %q ct=%s", string(raw), cover.ContentType)
	}
	if _, err := client.GetCoverArt(ctx, "jsonerr", 300); !errors.Is(err, ports.ErrNotFound) {
		t.Fatalf("expected ErrNotFound for JSON cover error, got %v", err)
	}
	scan, err := client.StartScan(ctx)
	if err != nil || scan.Count != 12 {
		t.Fatalf("StartScan: %+v err=%v", scan, err)
	}

	// Verify closed upstream error does not leak credentials.
	srv.Close()
	_, err = client.GetArtists(ctx)
	if err == nil {
		t.Fatal("expected connection error after server closed")
	}
	msg := err.Error()
	for _, secret := range []string{"secret-user", "secret-password", "u=", "t=", "s="} {
		if strings.Contains(msg, secret) {
			t.Fatalf("error leaked secret %q: %s", secret, msg)
		}
	}
}

func TestEnglishSearchAcrossGroups(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if q.Get("query") != "night drive" || q.Get("songCount") != "25" ||
			q.Get("albumCount") != "25" || q.Get("artistCount") != "25" {
			t.Error("English text and all result groups must reach Gonic")
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"subsonic-response":{"status":"ok","searchResult3":{
			"song":[{"id":"t1","title":"Night Drive"}],
			"album":[{"id":"a1","name":"Night Drive Sessions"}],
			"artist":[{"id":"ar1","name":"Night Drive Ensemble"}]}}}`))
	}))
	defer server.Close()
	client := NewClient(config.Config{GonicBaseURL: server.URL, GonicUser: "fixture", GonicPassword: "fixture"})
	result, err := client.Search(t.Context(), ports.SearchQuery{Text: "  NIGHT DRIVE  ", Limit: 24})
	if err != nil || len(result.Tracks) != 1 || len(result.Albums) != 1 || len(result.Artists) != 1 {
		t.Fatalf("English search groups: %+v, %v", result, err)
	}
}

func TestVietnameseSearchPages(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if r.URL.Path != "/rest/search3" || q.Get("query") != "duong ve sai gon" ||
			q.Get("songOffset") != "24" || q.Get("songCount") != "2" ||
			q.Get("artistCount") != "0" || q.Get("albumCount") != "0" {
			t.Error("unexpected upstream search parameters")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"subsonic-response":{"status":"ok","searchResult3":{"song":[{"id":"25","title":"Đường về Sài Gòn"},{"id":"26","title":"Đường Về Sài Gòn (live)"}]}}}`))
	}))
	defer server.Close()
	client := NewClient(config.Config{GonicBaseURL: server.URL, GonicUser: "fixture", GonicPassword: "fixture"})
	for _, query := range []string{"ĐƯỜNG VỀ SÀI GÒN", "Duong ve Sai Gon", "Đu\u031bo\u031b\u0300ng ve\u0302\u0300 Sa\u0300i Go\u0300n"} {
		matches, err := client.Search(t.Context(), ports.SearchQuery{Text: query, Kind: "tracks", Limit: 1, Offset: 24})
		if err != nil || len(matches.Tracks) != 1 || matches.Tracks[0].Title != "Đường về Sài Gòn" || !matches.HasMore["tracks"] {
			t.Fatalf("Search(%q) = %+v, %v", query, matches, err)
		}
	}
}
