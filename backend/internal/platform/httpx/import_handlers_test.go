package httpx

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

type stubImportService struct {
	lastUpload ports.ImportUploadRequest
	lastYT     ports.ImportYouTubeRequest
	lastProbe  string
	coverBytes []byte
}

func (s *stubImportService) Capabilities() ports.ImportCapabilities {
	return ports.ImportCapabilities{ImportDirConfigured: true, MaxUploadBytes: 16 << 20}
}

func (s *stubImportService) ListJobs(context.Context, string, int) ([]ports.ImportJob, ports.ImportQueueSummary, error) {
	return nil, ports.ImportQueueSummary{}, nil
}

func (s *stubImportService) ImportUpload(_ context.Context, req ports.ImportUploadRequest) (*ports.ImportJob, error) {
	s.lastUpload = req
	if req.CoverBody != nil {
		data, _ := io.ReadAll(req.CoverBody)
		s.coverBytes = data
	}
	return &ports.ImportJob{
		ID:          "u-job",
		Title:       req.Title,
		Artist:      req.Artist,
		AlbumArtist: req.AlbumArtist,
		Album:       req.Album,
		Genre:       req.Genre,
		Year:        req.Year,
		TrackNumber: req.TrackNumber,
		HasCover:    len(s.coverBytes) > 0,
		Status:      ports.ImportStatusCompleted,
	}, nil
}

func (s *stubImportService) EnqueueYouTube(_ context.Context, req ports.ImportYouTubeRequest) ([]ports.ImportJob, int, error) {
	s.lastYT = req
	return []ports.ImportJob{{ID: "yt-1", Status: ports.ImportStatusQueued}}, 0, nil
}

func (s *stubImportService) ProbeYouTube(_ context.Context, rawURL string) (*ports.YouTubeProbeResult, error) {
	s.lastProbe = rawURL
	return &ports.YouTubeProbeResult{
		Title:        "Probe Song",
		Artist:       "Probe Artist",
		Year:         2025,
		DurationSec:  180,
		ThumbnailURL: "https://i.ytimg.com/vi/abc/hqdefault.jpg",
		EntryCount:   1,
	}, nil
}

func (s *stubImportService) CancelJob(context.Context, string, string) error { return nil }
func (s *stubImportService) RetryJob(context.Context, string, string) (*ports.ImportJob, error) {
	return nil, nil
}
func (s *stubImportService) UpdateJob(_ context.Context, _, id string, meta ports.ImportJobMetaUpdate) (*ports.ImportJob, error) {
	return &ports.ImportJob{ID: id, Title: meta.Title, Artist: meta.Artist, Album: meta.Album}, nil
}
func (s *stubImportService) DeleteJob(context.Context, string, string) error       { return nil }
func (s *stubImportService) ClearCompleted(context.Context, string) (int64, error) { return 0, nil }
func (s *stubImportService) SetQueuePaused(context.Context, bool) error            { return nil }
func (s *stubImportService) CancelJobs(context.Context, string, []string, bool) (int64, error) {
	return 2, nil
}
func (s *stubImportService) DeleteJobs(context.Context, string, []string, bool) (int64, error) {
	return 3, nil
}
func (s *stubImportService) RetryJobs(context.Context, string, []string, bool) (int64, error) {
	return 1, nil
}

func withTestPrincipal(r *http.Request) *http.Request {
	return r.WithContext(identity.WithPrincipal(r.Context(), identity.Principal{UserID: "user-1", Role: identity.RoleMember}))
}

func TestHandleUploadParsesMetadataAndCover(t *testing.T) {
	svc := &stubImportService{}
	h := NewImportHandlers(svc, 16<<20, nil)

	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	fw, _ := mw.CreateFormFile("file", "song.mp3")
	_, _ = fw.Write([]byte("MP3"))
	cf, _ := mw.CreateFormFile("cover", "cover.jpg")
	_, _ = cf.Write([]byte{0xFF, 0xD8, 0xFF, 0xE0})
	_ = mw.WriteField("title", "Song")
	_ = mw.WriteField("artist", "Artist")
	_ = mw.WriteField("album_artist", "Album Artist")
	_ = mw.WriteField("album", "Album")
	_ = mw.WriteField("genre", "Pop")
	_ = mw.WriteField("year", "2024")
	_ = mw.WriteField("track_number", "5")
	_ = mw.Close()

	req := withTestPrincipal(httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/v1/imports/upload", &body))
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()
	h.HandleUpload(rec, req)

	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d: %s", rec.Code, rec.Body.String())
	}
	if !svc.lastUpload.Organize || svc.lastUpload.Year != 2024 || svc.lastUpload.TrackNumber != 5 || len(svc.coverBytes) != 4 {
		t.Fatalf("unexpected upload parsed: %+v coverLen=%d", svc.lastUpload, len(svc.coverBytes))
	}
}

func TestHandleUploadRejectsInvalidYear(t *testing.T) {
	svc := &stubImportService{}
	h := NewImportHandlers(svc, 16<<20, nil)

	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	fw, _ := mw.CreateFormFile("file", "song.mp3")
	_, _ = fw.Write([]byte("MP3"))
	_ = mw.WriteField("year", "1800")
	_ = mw.Close()

	req := withTestPrincipal(httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/v1/imports/upload", &body))
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()
	h.HandleUpload(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid year, got %d: %s", rec.Code, rec.Body.String())
	}
}

func TestHandleYouTubeAndProbe(t *testing.T) {
	svc := &stubImportService{}
	h := NewImportHandlers(svc, 16<<20, nil)

	ytBody := `{"urls":["https://youtu.be/abc"],"title":"T","artist":"A","album_artist":"AA","album":"Al","genre":"Jazz","year":2023,"track_number":2,"organize":false,"fetch_metadata":false}`
	req := withTestPrincipal(httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/v1/imports/youtube", strings.NewReader(ytBody)))
	rec := httptest.NewRecorder()
	h.HandleEnqueueYouTube(rec, req)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("expected 202, got %d: %s", rec.Code, rec.Body.String())
	}
	if svc.lastYT.Organize == nil || *svc.lastYT.Organize || svc.lastYT.FetchMetadata == nil || *svc.lastYT.FetchMetadata || svc.lastYT.Genre != "Jazz" {
		t.Fatalf("unexpected youtube request: %+v", svc.lastYT)
	}

	probeReq := withTestPrincipal(httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/v1/imports/youtube/probe", strings.NewReader(`{"url":"https://youtu.be/abc"}`)))
	probeRec := httptest.NewRecorder()
	h.HandleProbeYouTube(probeRec, probeReq)
	if probeRec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", probeRec.Code, probeRec.Body.String())
	}
	var out ports.YouTubeProbeResult
	if err := json.Unmarshal(probeRec.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode probe response: %v", err)
	}
	if out.Title != "Probe Song" || out.DurationSec != 180 {
		t.Fatalf("unexpected probe response: %+v", out)
	}
}
