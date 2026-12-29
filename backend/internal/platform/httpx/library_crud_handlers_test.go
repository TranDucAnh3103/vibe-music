package httpx

import (
	"bytes"
	"context"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

type stubCatalog struct {
	tracks  map[string]*ports.Track
	albums  map[string]*ports.AlbumDetail
	artists map[string]*ports.ArtistDetail
}

func (s *stubCatalog) Ping(context.Context) error { return nil }
func (s *stubCatalog) GetArtists(context.Context) ([]ports.Artist, error) {
	return nil, nil
}
func (s *stubCatalog) GetAlbumList(context.Context, ports.AlbumListQuery) ([]ports.Album, error) {
	return nil, nil
}
func (s *stubCatalog) GetAlbum(_ context.Context, id string) (*ports.AlbumDetail, error) {
	al, ok := s.albums[id]
	if !ok {
		return nil, ports.ErrNotFound
	}
	return al, nil
}
func (s *stubCatalog) GetArtist(_ context.Context, id string) (*ports.ArtistDetail, error) {
	ar, ok := s.artists[id]
	if !ok {
		return nil, ports.ErrNotFound
	}
	return ar, nil
}
func (s *stubCatalog) GetTrack(_ context.Context, id string) (*ports.Track, error) {
	tr, ok := s.tracks[id]
	if !ok {
		return nil, ports.ErrNotFound
	}
	return tr, nil
}
func (s *stubCatalog) Search(context.Context, ports.SearchQuery) (*ports.SearchResult, error) {
	return &ports.SearchResult{}, nil
}
func (s *stubCatalog) GetCoverArt(context.Context, string, int) (*ports.CoverArtResponse, error) {
	return nil, ports.ErrNotFound
}
func (s *stubCatalog) StartScan(context.Context) (*ports.ScanStatus, error) {
	return &ports.ScanStatus{}, nil
}
func (s *stubCatalog) GetScanStatus(context.Context) (*ports.ScanStatus, error) {
	return &ports.ScanStatus{}, nil
}

type stubLibraryEditor struct {
	updated     []string
	updateReqs  []ports.LibraryFileUpdateRequest
	deleted     []string
	albumCovers int
}

func (e *stubLibraryEditor) UpdateTrackFile(_ context.Context, relPath string, req ports.LibraryFileUpdateRequest) (string, error) {
	e.updated = append(e.updated, relPath)
	e.updateReqs = append(e.updateReqs, req)
	return relPath, nil
}

func (e *stubLibraryEditor) DeleteTrackFile(_ context.Context, relPath string) error {
	e.deleted = append(e.deleted, relPath)
	return nil
}

func (e *stubLibraryEditor) WriteAlbumCover(_ context.Context, _ []string, _ []byte, _, _ string) error {
	e.albumCovers++
	return nil
}

type stubMusicRefCleaner struct {
	ports.MusicStore
	synced      []string
	deletedRefs []string
	deletedCols []string
}

func (m *stubMusicRefCleaner) SyncTrackSnapshot(_ context.Context, trackID, _, _, _ string) error {
	m.synced = append(m.synced, trackID)
	return nil
}

func (m *stubMusicRefCleaner) DeleteTrackRefs(_ context.Context, trackID string) error {
	m.deletedRefs = append(m.deletedRefs, trackID)
	return nil
}

func (m *stubMusicRefCleaner) DeleteCollectionRefs(_ context.Context, kind, id string) error {
	m.deletedCols = append(m.deletedCols, kind+":"+id)
	return nil
}

func TestLibraryCRUDHandlers_TrackAndAlbumAndArtist(t *testing.T) {
	cat := &stubCatalog{
		tracks: map[string]*ports.Track{
			"tr-1": {ID: "tr-1", Title: "Old", Path: "imports/old.mp3"},
		},
		albums: map[string]*ports.AlbumDetail{
			"al-1": {
				Album: ports.Album{ID: "al-1", Name: "Album One"},
				Tracks: []ports.Track{
					{ID: "tr-1", Path: "imports/a.mp3"},
					{ID: "tr-2", Path: "imports/b.mp3"},
				},
			},
			"al-2": {
				Album: ports.Album{ID: "al-2", Name: "Album Two"},
				Tracks: []ports.Track{
					{ID: "tr-2", Path: "imports/b.mp3"}, // duplicate path shared with al-1
				},
			},
		},
		artists: map[string]*ports.ArtistDetail{
			"ar-1": {
				Artist: ports.Artist{ID: "ar-1", Name: "Artist One"},
				Albums: []ports.Album{{ID: "al-1"}, {ID: "al-2"}},
			},
		},
	}
	editor := &stubLibraryEditor{}
	music := &stubMusicRefCleaner{}
	h := NewLibraryCRUDHandlers(cat, editor, music, nil)

	// 1. Update track via JSON
	req := httptest.NewRequestWithContext(t.Context(), http.MethodPatch, "/api/v1/library/tracks/tr-1",
		strings.NewReader(`{"title":"New","artist":"Art","album":"Alb","year":2025,"organize":true}`))
	req.SetPathValue("id", "tr-1")
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.HandleUpdateTrack(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("update track status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if len(editor.updated) != 1 || editor.updateReqs[0].Title != "New" || !editor.updateReqs[0].Organize {
		t.Fatalf("unexpected editor update: %+v", editor.updateReqs)
	}
	if len(music.synced) != 1 || music.synced[0] != "tr-1" {
		t.Fatalf("expected SyncTrackSnapshot for tr-1, got %v", music.synced)
	}

	// 2. Reject invalid year
	badReq := httptest.NewRequestWithContext(t.Context(), http.MethodPatch, "/api/v1/library/tracks/tr-1",
		strings.NewReader(`{"year":1800}`))
	badReq.SetPathValue("id", "tr-1")
	badReq.Header.Set("Content-Type", "application/json")
	badRec := httptest.NewRecorder()
	h.HandleUpdateTrack(badRec, badReq)
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("invalid year status = %d, want 400", badRec.Code)
	}

	// 3. Delete track
	delReq := httptest.NewRequestWithContext(t.Context(), http.MethodDelete, "/api/v1/library/tracks/tr-1", nil)
	delReq.SetPathValue("id", "tr-1")
	delRec := httptest.NewRecorder()
	h.HandleDeleteTrack(delRec, delReq)
	if delRec.Code != http.StatusOK {
		t.Fatalf("delete track status = %d", delRec.Code)
	}
	if len(editor.deleted) != 1 || editor.deleted[0] != "imports/old.mp3" {
		t.Fatalf("unexpected deleted files: %v", editor.deleted)
	}

	// 4. Update album via multipart with cover
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	_ = mw.WriteField("name", "Renamed Album")
	_ = mw.WriteField("year", "2024")
	fw, _ := mw.CreateFormFile("cover", "cover.jpg")
	_, _ = fw.Write([]byte{0xff, 0xd8, 0xff, 0xe0})
	_ = mw.Close()

	alReq := httptest.NewRequestWithContext(t.Context(), http.MethodPatch, "/api/v1/library/albums/al-1", &buf)
	alReq.SetPathValue("id", "al-1")
	alReq.Header.Set("Content-Type", mw.FormDataContentType())
	alRec := httptest.NewRecorder()
	h.HandleUpdateAlbum(alRec, alReq)
	if alRec.Code != http.StatusOK {
		t.Fatalf("update album status = %d, body = %s", alRec.Code, alRec.Body.String())
	}
	if editor.albumCovers != 1 {
		t.Fatalf("expected album cover write once, got %d", editor.albumCovers)
	}

	// 5. Delete artist dedupes shared path imports/b.mp3
	editor.deleted = nil
	music.deletedCols = nil
	arReq := httptest.NewRequestWithContext(t.Context(), http.MethodDelete, "/api/v1/library/artists/ar-1", nil)
	arReq.SetPathValue("id", "ar-1")
	arRec := httptest.NewRecorder()
	h.HandleDeleteArtist(arRec, arReq)
	if arRec.Code != http.StatusOK {
		t.Fatalf("delete artist status = %d", arRec.Code)
	}
	var payload map[string]any
	if err := json.Unmarshal(arRec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if payload["deleted"] != float64(2) {
		t.Fatalf("expected 2 deduped deleted tracks, got %v (files=%v)", payload["deleted"], editor.deleted)
	}
	if len(music.deletedCols) != 3 {
		t.Fatalf("expected 3 collection refs removed (2 albums + 1 artist), got %v", music.deletedCols)
	}

	// 6. 503 when unconfigured
	unconf := NewLibraryCRUDHandlers(cat, nil, music, nil)
	uReq := httptest.NewRequestWithContext(t.Context(), http.MethodDelete, "/api/v1/library/tracks/tr-1", nil)
	uReq.SetPathValue("id", "tr-1")
	uRec := httptest.NewRecorder()
	unconf.HandleDeleteTrack(uRec, uReq)
	if uRec.Code != http.StatusServiceUnavailable {
		t.Fatalf("unconfigured status = %d, want 503", uRec.Code)
	}
}

func TestLibraryCRUDHandlers_IdempotentGhostDeleteCleansRefs(t *testing.T) {
	cat := &stubCatalog{
		tracks: map[string]*ports.Track{},
		albums: map[string]*ports.AlbumDetail{
			"al-empty-path": {
				Album: ports.Album{ID: "al-empty-path", Name: "Ghost Album"},
				Tracks: []ports.Track{
					{ID: "tr-no-path", Path: ""},
				},
			},
		},
		artists: map[string]*ports.ArtistDetail{},
	}
	editor := &stubLibraryEditor{}
	music := &stubMusicRefCleaner{}
	h := NewLibraryCRUDHandlers(cat, editor, music, nil)

	// Deleting missing track returns 200 and still purges SQLite refs.
	req := httptest.NewRequestWithContext(t.Context(), http.MethodDelete, "/api/v1/library/tracks/tr-ghost", nil)
	req.SetPathValue("id", "tr-ghost")
	rec := httptest.NewRecorder()
	h.HandleDeleteTrack(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("ghost track delete status = %d, want 200 (%s)", rec.Code, rec.Body.String())
	}
	if len(music.deletedRefs) != 1 || music.deletedRefs[0] != "tr-ghost" {
		t.Fatalf("expected ghost track refs cleaned, got %v", music.deletedRefs)
	}

	// Deleting album with empty track path still cleans both track and album refs.
	music.deletedRefs = nil
	music.deletedCols = nil
	alReq := httptest.NewRequestWithContext(t.Context(), http.MethodDelete, "/api/v1/library/albums/al-empty-path", nil)
	alReq.SetPathValue("id", "al-empty-path")
	alRec := httptest.NewRecorder()
	h.HandleDeleteAlbum(alRec, alReq)
	if alRec.Code != http.StatusOK {
		t.Fatalf("album empty-path delete status = %d, want 200", alRec.Code)
	}
	if len(music.deletedRefs) != 1 || music.deletedRefs[0] != "tr-no-path" {
		t.Fatalf("expected tr-no-path refs cleaned, got %v", music.deletedRefs)
	}
	if len(music.deletedCols) != 1 || music.deletedCols[0] != "album:al-empty-path" {
		t.Fatalf("expected album collection refs cleaned, got %v", music.deletedCols)
	}

	// Deleting already-missing album cleans collection refs and returns 200.
	music.deletedCols = nil
	missingAl := httptest.NewRequestWithContext(t.Context(), http.MethodDelete, "/api/v1/library/albums/al-gone", nil)
	missingAl.SetPathValue("id", "al-gone")
	missingAlRec := httptest.NewRecorder()
	h.HandleDeleteAlbum(missingAlRec, missingAl)
	if missingAlRec.Code != http.StatusOK {
		t.Fatalf("ghost album delete status = %d, want 200", missingAlRec.Code)
	}
	if len(music.deletedCols) != 1 || music.deletedCols[0] != "album:al-gone" {
		t.Fatalf("expected album:al-gone cleaned, got %v", music.deletedCols)
	}
}
