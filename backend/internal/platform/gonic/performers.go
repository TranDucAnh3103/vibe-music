package gonic

import (
	"context"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

type performerEntry struct {
	artist ports.Artist
	tracks []*ports.Track
}

type libraryCredits struct {
	performers map[string]*performerEntry
	singles    []ports.Track
}

type performerCache struct {
	mu         sync.Mutex
	entries    *libraryCredits
	expires    time.Time
	refreshing chan struct{}
}

func isCompilationCredit(name string) bool {
	return strings.EqualFold(strings.TrimSpace(name), "Various Artists")
}

func isStandaloneAlbum(name string) bool {
	return optionalMetadata(name) == "" || strings.EqualFold(strings.TrimSpace(name), "Singles")
}

func albumCreditedTo(album subsonicAlbum, artist subsonicArtist) bool {
	for _, credit := range album.Artists {
		if credit.ID != "" && credit.ID == artist.ID {
			return true
		}
	}
	if album.ArtistID != "" {
		return album.ArtistID == artist.ID
	}
	return strings.EqualFold(strings.TrimSpace(album.Artist), strings.TrimSpace(artist.Name))
}

func (c *Client) addPerformers(ctx context.Context, artists []ports.Artist) []ports.Artist {
	snapshot := c.performerIndex(ctx)
	if snapshot == nil {
		return artists
	}
	index := snapshot.performers
	seen := make(map[string]bool, len(artists))
	for i := range artists {
		seen[artists[i].ID] = true
		if performer := index[artists[i].ID]; performer != nil {
			artists[i].TrackCount = len(performer.tracks)
		}
	}
	for id, performer := range index {
		if !seen[id] {
			artist := performer.artist
			artist.TrackCount = len(performer.tracks)
			artists = append(artists, artist)
		}
	}
	slices.SortFunc(artists, func(a, b ports.Artist) int {
		if order := strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name)); order != 0 {
			return order
		}
		return strings.Compare(a.ID, b.ID)
	})
	return artists
}

// OpenSubsonic's empty search enumerates tracks without requesting every album
// separately. Each source owns one short-lived snapshot shared by its requests.
func (c *Client) performerIndex(ctx context.Context) *libraryCredits {
	cache := &c.performers
	cache.mu.Lock()
	if time.Now().Before(cache.expires) {
		entries := cache.entries
		cache.mu.Unlock()
		return entries
	}
	if refresh := cache.refreshing; refresh != nil {
		cache.mu.Unlock()
		select {
		case <-refresh:
			cache.mu.Lock()
			defer cache.mu.Unlock()
			return cache.entries
		case <-ctx.Done():
			return nil
		}
	}
	cache.refreshing = make(chan struct{})
	cache.mu.Unlock()

	scanCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	entries, complete := c.loadPerformers(scanCtx)
	cache.mu.Lock()
	defer cache.mu.Unlock()
	if complete {
		cache.entries = entries
		cache.expires = time.Now().Add(time.Minute)
	} else if ctx.Err() == nil {
		cache.expires = time.Now().Add(10 * time.Second)
	}
	close(cache.refreshing)
	cache.refreshing = nil
	return cache.entries
}

func (c *Client) loadPerformers(ctx context.Context) (*libraryCredits, bool) {
	const pageSize = 200
	const maxSongs = 100_000
	result := &libraryCredits{performers: make(map[string]*performerEntry)}
	seen := make(map[flexString]bool)
	for offset := 0; offset < maxSongs; {
		env, err := c.doSubsonicJSON(ctx, "/rest/search3", url.Values{
			"query": {`""`}, "artistCount": {"0"}, "albumCount": {"0"},
			"songCount": {strconv.Itoa(pageSize)}, "songOffset": {strconv.Itoa(offset)},
		})
		if err != nil || env.SubsonicResponse.SearchResult == nil {
			return nil, false
		}
		songs := env.SubsonicResponse.SearchResult.Song
		if len(songs) == 0 {
			return result, true
		}
		previousSize := len(seen)
		for _, song := range songs {
			if seen[song.ID] {
				continue
			}
			seen[song.ID] = true
			track := mapTrack(song)
			if track.Standalone {
				result.singles = append(result.singles, track)
			}
			addTrackCredits(result.performers, track)
		}
		if len(seen) == previousSize {
			return nil, false
		}
		offset += len(songs)
	}
	return nil, false
}

func addTrackCredits(performers map[string]*performerEntry, track ports.Track) {
	for _, credit := range track.Artists {
		entry := performers[credit.ID]
		if entry == nil {
			entry = &performerEntry{artist: ports.Artist{ID: credit.ID, Name: credit.Name}}
			performers[credit.ID] = entry
		}
		entry.tracks = append(entry.tracks, &track)
	}
}

func trackCredits(song subsonicSong) []ports.ArtistCredit {
	credits := song.Artists
	if len(credits) == 0 {
		credits = []subsonicArtist{{ID: song.ArtistID, Name: song.Artist}}
	}
	var result []ports.ArtistCredit
	for _, credit := range credits {
		if credit.ID == "" || optionalMetadata(credit.Name) == "" || isCompilationCredit(credit.Name) {
			continue
		}
		id := string(credit.ID)
		if !slices.ContainsFunc(result, func(artist ports.ArtistCredit) bool { return artist.ID == id }) {
			result = append(result, ports.ArtistCredit{ID: id, Name: credit.Name})
		}
	}
	return result
}

func (c *Client) GetSingles(ctx context.Context, limit, offset int) ([]ports.Track, bool, error) {
	index := c.performerIndex(ctx)
	if index == nil {
		return nil, false, ports.ErrUnavailable
	}
	limit = min(100, max(1, limit))
	offset = max(0, offset)
	tracks := make([]ports.Track, 0, limit)
	for _, track := range index.singles {
		if c.localFileMissing(track.Path) {
			continue
		}
		if offset > 0 {
			offset--
			continue
		}
		if len(tracks) == limit {
			return tracks, true, nil
		}
		tracks = append(tracks, track)
	}
	return tracks, false, nil
}

func matchesArtistName(name string, words []string) bool {
	name = foldVietnamese(name)
	for _, word := range words {
		_, after, found := strings.Cut(name, word)
		if !found {
			return false
		}
		name = after
	}
	return true
}
