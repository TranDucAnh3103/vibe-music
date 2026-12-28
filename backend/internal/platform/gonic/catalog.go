package gonic

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

const (
	maxCatalogJSONBytes = 8 << 20 // 8 MiB safety bound for Subsonic catalog responses
	subsonicErrNotFound = 70
)

var allowedAlbumListTypes = map[string]struct{}{
	"newest":               {},
	"recent":               {},
	"alphabeticalByName":   {},
	"alphabeticalByArtist": {},
	"frequent":             {},
	"random":               {},
}

// flexString unmarshals either JSON string or numeric Subsonic IDs safely.
type flexString string

func (f *flexString) UnmarshalJSON(data []byte) error {
	raw := strings.TrimSpace(string(data))
	if raw == "" || raw == "null" {
		*f = ""
		return nil
	}
	if strings.HasPrefix(raw, `"`) {
		var s string
		if err := json.Unmarshal(data, &s); err != nil {
			return err
		}
		*f = flexString(s)
		return nil
	}
	var num json.Number
	if err := json.Unmarshal(data, &num); err == nil {
		*f = flexString(num.String())
		return nil
	}
	return fmt.Errorf("expected string or number, got %s", raw)
}

type subsonicEnvelope struct {
	SubsonicResponse struct {
		Status string `json:"status"`
		Error  *struct {
			Code    int    `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
		Artists      *subsonicArtists `json:"artists"`
		Artist       *subsonicArtist  `json:"artist"`
		AlbumList2   *subsonicAlbums  `json:"albumList2"`
		Album        *subsonicAlbum   `json:"album"`
		Song         *subsonicSong    `json:"song"`
		SearchResult *subsonicSearch  `json:"searchResult3"`
		ScanStatus   *subsonicScan    `json:"scanStatus"`
	} `json:"subsonic-response"`
}

type subsonicArtists struct {
	Index []struct {
		Artist []subsonicArtist `json:"artist"`
	} `json:"index"`
}

type subsonicArtist struct {
	ID         flexString      `json:"id"`
	Name       string          `json:"name"`
	AlbumCount int             `json:"albumCount"`
	CoverArt   flexString      `json:"coverArt"`
	Album      []subsonicAlbum `json:"album"`
}

type subsonicAlbums struct {
	Album []subsonicAlbum `json:"album"`
}

type subsonicAlbum struct {
	ID        flexString     `json:"id"`
	Name      string         `json:"name"`
	Artist    string         `json:"artist"`
	ArtistID  flexString     `json:"artistId"`
	CoverArt  flexString     `json:"coverArt"`
	Year      int            `json:"year"`
	Genre     string         `json:"genre"`
	SongCount int            `json:"songCount"`
	Duration  int            `json:"duration"`
	Song      []subsonicSong `json:"song"`
}

type subsonicSong struct {
	ID          flexString `json:"id"`
	Title       string     `json:"title"`
	Artist      string     `json:"artist"`
	ArtistID    flexString `json:"artistId"`
	Album       string     `json:"album"`
	AlbumID     flexString `json:"albumId"`
	CoverArt    flexString `json:"coverArt"`
	Track       int        `json:"track"`
	DiscNumber  int        `json:"discNumber"`
	Duration    int        `json:"duration"`
	BitRate     int        `json:"bitRate"`
	ContentType string     `json:"contentType"`
	Suffix      string     `json:"suffix"`
	Year        int        `json:"year"`
	Genre       string     `json:"genre"`
}

type subsonicSearch struct {
	Artist []subsonicArtist `json:"artist"`
	Album  []subsonicAlbum  `json:"album"`
	Song   []subsonicSong   `json:"song"`
}

type subsonicScan struct {
	Scanning bool `json:"scanning"`
	Count    int  `json:"count"`
}

func (c *Client) doSubsonicJSON(ctx context.Context, path string, extra url.Values) (*subsonicEnvelope, error) {
	endpoint, err := c.buildURL(path, extra)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, sanitizeURLError(err)
	}
	resp, err := c.doSanitized(req)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode == http.StatusNotFound {
		return nil, ports.ErrNotFound
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("gonic %s returned status %d", path, resp.StatusCode)
	}

	var env subsonicEnvelope
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxCatalogJSONBytes)).Decode(&env); err != nil {
		return nil, fmt.Errorf("decode gonic %s response: %w", path, err)
	}
	if env.SubsonicResponse.Status != "ok" {
		if env.SubsonicResponse.Error != nil && env.SubsonicResponse.Error.Code == subsonicErrNotFound {
			return nil, ports.ErrNotFound
		}
		if env.SubsonicResponse.Error != nil {
			return nil, fmt.Errorf("gonic %s error %d: %s", path, env.SubsonicResponse.Error.Code, env.SubsonicResponse.Error.Message)
		}
		return nil, fmt.Errorf("gonic %s status %q", path, env.SubsonicResponse.Status)
	}
	return &env, nil
}

// GetArtists implements ports.MediaCatalogPort via /rest/getArtists.
func (c *Client) GetArtists(ctx context.Context) ([]ports.Artist, error) {
	env, err := c.doSubsonicJSON(ctx, "/rest/getArtists", nil)
	if err != nil {
		return nil, err
	}
	out := make([]ports.Artist, 0)
	if env.SubsonicResponse.Artists != nil {
		for _, idx := range env.SubsonicResponse.Artists.Index {
			for _, a := range idx.Artist {
				out = append(out, mapArtist(a))
			}
		}
	}
	return out, nil
}

// GetArtist implements ports.MediaCatalogPort via /rest/getArtist.
func (c *Client) GetArtist(ctx context.Context, artistID string) (*ports.ArtistDetail, error) {
	artistID = strings.TrimSpace(artistID)
	if artistID == "" {
		return nil, ports.ErrNotFound
	}
	q := url.Values{}
	q.Set("id", artistID)
	env, err := c.doSubsonicJSON(ctx, "/rest/getArtist", q)
	if err != nil {
		return nil, err
	}
	if env.SubsonicResponse.Artist == nil {
		return nil, ports.ErrNotFound
	}
	a := env.SubsonicResponse.Artist
	albums := make([]ports.Album, 0, len(a.Album))
	for _, al := range a.Album {
		albums = append(albums, mapAlbum(al))
	}
	return &ports.ArtistDetail{
		Artist: mapArtist(*a),
		Albums: albums,
	}, nil
}

// GetAlbumList implements ports.MediaCatalogPort via /rest/getAlbumList2.
func (c *Client) GetAlbumList(ctx context.Context, query ports.AlbumListQuery) ([]ports.Album, error) {
	listType := strings.TrimSpace(query.Type)
	if _, ok := allowedAlbumListTypes[listType]; !ok {
		listType = "newest"
	}
	size := query.Size
	if size < 1 {
		size = 24
	} else if size > 100 {
		size = 100
	}
	offset := query.Offset
	if offset < 0 {
		offset = 0
	}

	q := url.Values{}
	q.Set("type", listType)
	q.Set("size", strconv.Itoa(size))
	q.Set("offset", strconv.Itoa(offset))
	env, err := c.doSubsonicJSON(ctx, "/rest/getAlbumList2", q)
	if err != nil {
		return nil, err
	}
	out := make([]ports.Album, 0)
	if env.SubsonicResponse.AlbumList2 != nil {
		for _, al := range env.SubsonicResponse.AlbumList2.Album {
			out = append(out, mapAlbum(al))
		}
	}
	return out, nil
}

// GetAlbum implements ports.MediaCatalogPort via /rest/getAlbum.
func (c *Client) GetAlbum(ctx context.Context, albumID string) (*ports.AlbumDetail, error) {
	albumID = strings.TrimSpace(albumID)
	if albumID == "" {
		return nil, ports.ErrNotFound
	}
	q := url.Values{}
	q.Set("id", albumID)
	env, err := c.doSubsonicJSON(ctx, "/rest/getAlbum", q)
	if err != nil {
		return nil, err
	}
	if env.SubsonicResponse.Album == nil {
		return nil, ports.ErrNotFound
	}
	al := env.SubsonicResponse.Album
	tracks := make([]ports.Track, 0, len(al.Song))
	for _, s := range al.Song {
		tracks = append(tracks, mapTrack(s))
	}
	return &ports.AlbumDetail{
		Album:  mapAlbum(*al),
		Tracks: tracks,
	}, nil
}

// GetTrack implements ports.MediaCatalogPort via /rest/getSong.
func (c *Client) GetTrack(ctx context.Context, trackID string) (*ports.Track, error) {
	trackID = strings.TrimSpace(trackID)
	if trackID == "" {
		return nil, ports.ErrNotFound
	}
	q := url.Values{}
	q.Set("id", trackID)
	env, err := c.doSubsonicJSON(ctx, "/rest/getSong", q)
	if err != nil {
		return nil, err
	}
	if env.SubsonicResponse.Song == nil {
		return nil, ports.ErrNotFound
	}
	tr := mapTrack(*env.SubsonicResponse.Song)
	return &tr, nil
}

// Search implements ports.MediaCatalogPort via /rest/search3.
func (c *Client) Search(ctx context.Context, query string, limit int) (*ports.SearchResult, error) {
	query = strings.TrimSpace(query)
	if query == "" {
		return &ports.SearchResult{
			Artists: []ports.Artist{},
			Albums:  []ports.Album{},
			Tracks:  []ports.Track{},
		}, nil
	}
	if limit < 1 {
		limit = 20
	} else if limit > 50 {
		limit = 50
	}

	q := url.Values{}
	q.Set("query", query)
	q.Set("artistCount", strconv.Itoa(limit))
	q.Set("albumCount", strconv.Itoa(limit))
	q.Set("songCount", strconv.Itoa(limit))
	env, err := c.doSubsonicJSON(ctx, "/rest/search3", q)
	if err != nil {
		return nil, err
	}

	res := &ports.SearchResult{
		Artists: []ports.Artist{},
		Albums:  []ports.Album{},
		Tracks:  []ports.Track{},
	}
	if env.SubsonicResponse.SearchResult != nil {
		sr := env.SubsonicResponse.SearchResult
		for _, a := range sr.Artist {
			res.Artists = append(res.Artists, mapArtist(a))
		}
		for _, al := range sr.Album {
			res.Albums = append(res.Albums, mapAlbum(al))
		}
		for _, s := range sr.Song {
			res.Tracks = append(res.Tracks, mapTrack(s))
		}
	}
	return res, nil
}

// GetCoverArt implements ports.MediaCatalogPort via /rest/getCoverArt.
// Validates that upstream returns an image/* content type and maps Subsonic JSON errors cleanly.
func (c *Client) GetCoverArt(ctx context.Context, coverArtID string, size int) (*ports.CoverArtResponse, error) {
	coverArtID = strings.TrimSpace(coverArtID)
	if coverArtID == "" {
		return nil, ports.ErrNotFound
	}
	if size < 64 {
		size = 300
	} else if size > 1024 {
		size = 1024
	}

	q := url.Values{}
	q.Set("id", coverArtID)
	q.Set("size", strconv.Itoa(size))
	endpoint, err := c.buildURL("/rest/getCoverArt", q)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, sanitizeURLError(err)
	}
	resp, err := c.doSanitized(req)
	if err != nil {
		return nil, err
	}

	if resp.StatusCode == http.StatusNotFound {
		_ = resp.Body.Close()
		return nil, ports.ErrNotFound
	}
	if resp.StatusCode != http.StatusOK {
		_ = resp.Body.Close()
		return nil, fmt.Errorf("gonic getCoverArt returned status %d", resp.StatusCode)
	}

	ct := strings.ToLower(strings.TrimSpace(resp.Header.Get("Content-Type")))
	if strings.Contains(ct, "application/json") || strings.Contains(ct, "text/xml") {
		_ = resp.Body.Close()
		return nil, ports.ErrNotFound
	}
	if !strings.HasPrefix(ct, "image/") {
		_ = resp.Body.Close()
		return nil, errors.New("gonic getCoverArt returned non-image content type")
	}

	return &ports.CoverArtResponse{
		ContentType: resp.Header.Get("Content-Type"),
		Body:        resp.Body,
	}, nil
}

// StartScan implements ports.MediaCatalogPort via /rest/startScan.
func (c *Client) StartScan(ctx context.Context) (*ports.ScanStatus, error) {
	env, err := c.doSubsonicJSON(ctx, "/rest/startScan", nil)
	if err != nil {
		return nil, err
	}
	if env.SubsonicResponse.ScanStatus == nil {
		return &ports.ScanStatus{Scanning: true}, nil
	}
	return &ports.ScanStatus{
		Scanning: env.SubsonicResponse.ScanStatus.Scanning,
		Count:    env.SubsonicResponse.ScanStatus.Count,
	}, nil
}

// GetScanStatus implements ports.MediaCatalogPort via /rest/getScanStatus.
func (c *Client) GetScanStatus(ctx context.Context) (*ports.ScanStatus, error) {
	env, err := c.doSubsonicJSON(ctx, "/rest/getScanStatus", nil)
	if err != nil {
		return nil, err
	}
	if env.SubsonicResponse.ScanStatus == nil {
		return &ports.ScanStatus{}, nil
	}
	return &ports.ScanStatus{
		Scanning: env.SubsonicResponse.ScanStatus.Scanning,
		Count:    env.SubsonicResponse.ScanStatus.Count,
	}, nil
}

func mapArtist(a subsonicArtist) ports.Artist {
	return ports.Artist{
		ID:         string(a.ID),
		Name:       a.Name,
		AlbumCount: a.AlbumCount,
		CoverArtID: string(a.CoverArt),
	}
}

func mapAlbum(al subsonicAlbum) ports.Album {
	return ports.Album{
		ID:          string(al.ID),
		Name:        al.Name,
		Artist:      al.Artist,
		ArtistID:    string(al.ArtistID),
		CoverArtID:  string(al.CoverArt),
		Year:        al.Year,
		Genre:       al.Genre,
		SongCount:   al.SongCount,
		DurationSec: al.Duration,
	}
}

func mapTrack(s subsonicSong) ports.Track {
	return ports.Track{
		ID:          string(s.ID),
		Title:       s.Title,
		Artist:      s.Artist,
		ArtistID:    string(s.ArtistID),
		Album:       s.Album,
		AlbumID:     string(s.AlbumID),
		CoverArtID:  string(s.CoverArt),
		TrackNumber: s.Track,
		DiscNumber:  s.DiscNumber,
		DurationSec: s.Duration,
		BitRate:     s.BitRate,
		ContentType: s.ContentType,
		Suffix:      s.Suffix,
		Year:        s.Year,
		Genre:       s.Genre,
	}
}
