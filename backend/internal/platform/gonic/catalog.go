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
	maxCatalogJSONBytes      = 8 << 20 // 8 MiB safety bound for Subsonic catalog responses
	subsonicErrNotAuthorized = 50
	subsonicErrNotFound      = 70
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
		MusicFolders *struct {
			Items []struct {
				ID   flexString `json:"id"`
				Name string     `json:"name"`
			} `json:"musicFolder"`
		} `json:"musicFolders"`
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
	ID        flexString       `json:"id"`
	Name      string           `json:"name"`
	Artist    string           `json:"artist"`
	ArtistID  flexString       `json:"artistId"`
	CoverArt  flexString       `json:"coverArt"`
	Year      int              `json:"year"`
	Genre     string           `json:"genre"`
	SongCount int              `json:"songCount"`
	Duration  int              `json:"duration"`
	Song      []subsonicSong   `json:"song"`
	Artists   []subsonicArtist `json:"artists"`
}

type subsonicSong struct {
	ID          flexString       `json:"id"`
	Title       string           `json:"title"`
	Artist      string           `json:"artist"`
	ArtistID    flexString       `json:"artistId"`
	Album       string           `json:"album"`
	AlbumID     flexString       `json:"albumId"`
	CoverArt    flexString       `json:"coverArt"`
	Track       int              `json:"track"`
	DiscNumber  int              `json:"discNumber"`
	Duration    int              `json:"duration"`
	BitRate     int              `json:"bitRate"`
	ContentType string           `json:"contentType"`
	Suffix      string           `json:"suffix"`
	Year        int              `json:"year"`
	Genre       string           `json:"genre"`
	Path        string           `json:"path"`
	Artists     []subsonicArtist `json:"artists"`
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
		if env.SubsonicResponse.Error != nil && env.SubsonicResponse.Error.Code == subsonicErrNotAuthorized {
			return nil, ports.ErrForbidden
		}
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
				if optionalMetadata(a.Name) != "" && !isCompilationCredit(a.Name) {
					out = append(out, mapArtist(a))
				}
			}
		}
	}
	return c.addPerformers(ctx, out), nil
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
	if err != nil && !errors.Is(err, ports.ErrNotFound) {
		return nil, err
	}
	detail := &ports.ArtistDetail{Albums: []ports.Album{}, Tracks: []ports.Track{}}
	if env != nil && env.SubsonicResponse.Artist != nil {
		a := env.SubsonicResponse.Artist
		detail.Artist = mapArtist(*a)
		for _, al := range a.Album {
			if albumCreditedTo(al, *a) && !isStandaloneAlbum(al.Name) {
				detail.Albums = append(detail.Albums, mapAlbum(al))
			}
		}
	}
	if index := c.performerIndex(ctx); index != nil {
		if performer := index.performers[artistID]; performer != nil {
			if detail.ID == "" {
				detail.Artist = performer.artist
			}
			for _, track := range performer.tracks {
				if !c.localFileMissing(track.Path) {
					detail.Tracks = append(detail.Tracks, *track)
				}
			}
		}
	}
	if detail.ID == "" {
		return nil, ports.ErrNotFound
	}
	detail.AlbumCount = len(detail.Albums)
	detail.TrackCount = len(detail.Tracks)
	return detail, nil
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
	if query.FolderID != "" {
		q.Set("musicFolderId", query.FolderID)
	}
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
	detail, err := c.GetIndexedAlbum(ctx, albumID)
	if err != nil {
		return nil, err
	}
	tracks := detail.Tracks[:0]
	for _, track := range detail.Tracks {
		if !c.localFileMissing(track.Path) {
			tracks = append(tracks, track)
		}
	}
	if len(tracks) != len(detail.Tracks) {
		if len(tracks) == 0 {
			return nil, ports.ErrNotFound
		}
		detail.SongCount, detail.DurationSec = len(tracks), 0
		for _, track := range tracks {
			detail.DurationSec += track.DurationSec
		}
	}
	detail.Tracks = tracks
	return detail, nil
}

// GetIndexedAlbum keeps missing files in the result so storage cleanup can find their IDs.
func (c *Client) GetIndexedAlbum(ctx context.Context, albumID string) (*ports.AlbumDetail, error) {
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
	if c.localFileMissing(tr.Path) {
		return nil, ports.ErrNotFound
	}
	return &tr, nil
}

// foldVietnamese supports both precomposed and decomposed Vietnamese queries
// against the transliterated titles already indexed by Gonic.
func foldVietnamese(query string) string {
	groups := [...]string{"àáạảãâầấậẩẫăằắặẳẵ", "èéẹẻẽêềếệểễ", "ìíịỉĩ", "òóọỏõôồốộổỗơờớợởỡ", "ùúụủũưừứựửữ", "ỳýỵỷỹ", "đ"}
	return strings.Map(func(r rune) rune {
		switch r {
		case '\u0300', '\u0301', '\u0302', '\u0303', '\u0306', '\u0309', '\u031b', '\u0323':
			return -1
		}
		for index, group := range groups {
			if strings.ContainsRune(group, r) {
				return rune("aeiouyd"[index])
			}
		}
		return r
	}, strings.ToLower(query))
}

// Search implements ports.MediaCatalogPort via /rest/search3.
func (c *Client) Search(ctx context.Context, query ports.SearchQuery) (*ports.SearchResult, error) {
	res := &ports.SearchResult{
		Artists: []ports.Artist{}, Albums: []ports.Album{}, Tracks: []ports.Track{}, HasMore: map[string]bool{},
	}
	text := strings.TrimSpace(foldVietnamese(query.Text))
	if text == "" {
		return res, nil
	}
	limit := query.Limit
	if limit < 1 {
		limit = 20
	}
	limit = min(50, limit)
	if query.Kind == "artists" {
		artists, err := c.GetArtists(ctx)
		if err != nil {
			return nil, err
		}
		words := strings.Fields(text)
		offset := max(0, query.Offset)
		for _, artist := range artists {
			if !matchesArtistName(artist.Name, words) {
				continue
			}
			if offset > 0 {
				offset--
				continue
			}
			if len(res.Artists) == limit {
				res.HasMore["artists"] = true
				break
			}
			res.Artists = append(res.Artists, artist)
		}
		return res, nil
	}
	q := url.Values{"query": {text}}
	for _, group := range [][2]string{{"artists", "artist"}, {"albums", "album"}, {"tracks", "song"}} {
		count := 0
		if query.Kind == "" || query.Kind == group[0] {
			count = limit + 1
			q.Set(group[1]+"Offset", strconv.Itoa(max(0, query.Offset)))
		}
		q.Set(group[1]+"Count", strconv.Itoa(count))
	}
	env, err := c.doSubsonicJSON(ctx, "/rest/search3", q)
	if err != nil {
		return nil, err
	}
	if sr := env.SubsonicResponse.SearchResult; sr != nil {
		if query.Kind == "" || query.Kind == "artists" {
			res.HasMore["artists"] = len(sr.Artist) > limit
			for _, a := range sr.Artist[:min(len(sr.Artist), limit)] {
				if optionalMetadata(a.Name) != "" && !isCompilationCredit(a.Name) {
					res.Artists = append(res.Artists, mapArtist(a))
				}
			}
		}
		if query.Kind == "" || query.Kind == "albums" {
			res.HasMore["albums"] = len(sr.Album) > limit
			for _, album := range sr.Album[:min(len(sr.Album), limit)] {
				res.Albums = append(res.Albums, mapAlbum(album))
			}
		}
		if query.Kind == "" || query.Kind == "tracks" {
			res.HasMore["tracks"] = len(sr.Song) > limit
			for _, track := range sr.Song[:min(len(sr.Song), limit)] {
				res.Tracks = append(res.Tracks, mapTrack(track))
			}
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

func optionalMetadata(value string) string {
	value = strings.TrimSpace(value)
	switch strings.ToLower(value) {
	case "unknown", "unknow", "unknown artist", "unknown album", "unknown genre", "<unknown>":
		return ""
	}
	return value
}

func mapAlbum(al subsonicAlbum) ports.Album {
	artist := optionalMetadata(al.Artist)
	artistID := string(al.ArtistID)
	if artist == "" {
		artistID = ""
	}
	cover := string(al.CoverArt)
	if optionalMetadata(al.Name) == "" || strings.EqualFold(strings.TrimSpace(al.Name), "singles") {
		cover = ""
	}
	return ports.Album{
		ID:          string(al.ID),
		Name:        al.Name,
		Artist:      artist,
		ArtistID:    artistID,
		CoverArtID:  cover,
		Year:        al.Year,
		Genre:       optionalMetadata(al.Genre),
		SongCount:   al.SongCount,
		DurationSec: al.Duration,
	}
}

func mapTrack(s subsonicSong) ports.Track {
	artist := optionalMetadata(s.Artist)
	artistID := string(s.ArtistID)
	if artist == "" {
		artistID = ""
	}
	cover := ""
	if s.Path != "" && s.ID != "" {
		cover = ports.EmbeddedCoverPrefix + string(s.ID)
	} else if s.CoverArt != s.AlbumID {
		// Some connected catalogs supply a distinct cover without exposing a file path.
		cover = string(s.CoverArt)
	}
	return ports.Track{
		ID:          string(s.ID),
		Title:       s.Title,
		Artist:      artist,
		ArtistID:    artistID,
		Artists:     trackCredits(s),
		Album:       optionalMetadata(s.Album),
		AlbumID:     string(s.AlbumID),
		Standalone:  isStandaloneAlbum(s.Album),
		CoverArtID:  cover,
		TrackNumber: s.Track,
		DiscNumber:  s.DiscNumber,
		DurationSec: s.Duration,
		BitRate:     s.BitRate,
		ContentType: s.ContentType,
		Suffix:      s.Suffix,
		Year:        s.Year,
		Genre:       optionalMetadata(s.Genre),
		Path:        s.Path,
	}
}

func (c *Client) GetMusicFolders(ctx context.Context) ([]ports.MusicFolder, error) {
	env, err := c.doSubsonicJSON(ctx, "/rest/getMusicFolders", url.Values{})
	if err != nil {
		return nil, err
	}
	folders := make([]ports.MusicFolder, 0)
	if data := env.SubsonicResponse.MusicFolders; data != nil {
		for _, folder := range data.Items {
			folders = append(folders, ports.MusicFolder{ID: string(folder.ID), Name: folder.Name})
		}
	}
	return folders, nil
}
