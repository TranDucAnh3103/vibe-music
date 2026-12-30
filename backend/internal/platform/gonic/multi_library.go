package gonic

import (
	"context"
	"slices"
	"strings"

	"github.com/mypop-music/mypop-music/backend/internal/config"
	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

const libraryPrefix = "library-"
const librarySeparator = "~"

type librarySource struct {
	settings config.MusicSource
	client   *Client
}

type MultiLibrary struct {
	*Client
	extra   map[string]librarySource
	order   []string
	allowed func(context.Context, []string) bool
}

func NewMultiLibrary(base *Client, cfg config.Config, allowed func(context.Context, []string) bool) *MultiLibrary {
	libraries := &MultiLibrary{Client: base, extra: make(map[string]librarySource), allowed: allowed}
	for _, settings := range cfg.MusicSources {
		libraries.order = append(libraries.order, settings.ID)
		libraries.extra[settings.ID] = librarySource{settings: settings, client: NewClient(settings.ClientConfig(cfg))}
	}
	return libraries
}

func (m *MultiLibrary) choose(ctx context.Context, identifier string) (*Client, string, string, error) {
	library, raw, ok := strings.Cut(identifier, librarySeparator)
	if !ok {
		return m.Client, "", identifier, nil
	}
	source, found := m.extra[library]
	if !found || !m.allowed(ctx, source.settings.AllowedUsers) || raw == "" || strings.Contains(raw, librarySeparator) {
		return nil, "", "", ports.ErrNotFound
	}
	return source.client, library + librarySeparator, raw, nil
}

func namespaced(prefix, id string) string {
	if id == "" {
		return ""
	}
	return prefix + id
}

func prefixAlbum(album *ports.Album, prefix string) {
	album.ID = namespaced(prefix, album.ID)
	album.ArtistID = namespaced(prefix, album.ArtistID)
	album.CoverArtID = namespaced(prefix, album.CoverArtID)
}

func prefixTrack(track *ports.Track, prefix string) {
	track.ID = namespaced(prefix, track.ID)
	track.AlbumID = namespaced(prefix, track.AlbumID)
	track.ArtistID = namespaced(prefix, track.ArtistID)
	if prefix != "" {
		track.Artists = slices.Clone(track.Artists)
		for i := range track.Artists {
			track.Artists[i].ID = namespaced(prefix, track.Artists[i].ID)
		}
	}
	if prefix != "" && strings.HasPrefix(track.CoverArtID, ports.EmbeddedCoverPrefix) {
		// The remote source does not share the local filesystem.
		track.CoverArtID = ""
	} else {
		track.CoverArtID = namespaced(prefix, track.CoverArtID)
	}
}

func (m *MultiLibrary) GetMusicFolders(ctx context.Context) ([]ports.MusicFolder, error) {
	folders, err := m.Client.GetMusicFolders(ctx)
	if err != nil {
		return nil, err
	}
	for _, id := range m.order {
		source := m.extra[id]
		if m.allowed(ctx, source.settings.AllowedUsers) {
			folders = append(folders, ports.MusicFolder{ID: libraryPrefix + id, Name: source.settings.Name})
		}
	}
	return folders, nil
}

func (m *MultiLibrary) GetAlbumList(ctx context.Context, query ports.AlbumListQuery) ([]ports.Album, error) {
	id, selected := strings.CutPrefix(query.FolderID, libraryPrefix)
	if !selected {
		return m.Client.GetAlbumList(ctx, query)
	}
	client, prefix, _, err := m.choose(ctx, id+librarySeparator+"_")
	if err != nil {
		return nil, err
	}
	query.FolderID = ""
	albums, err := client.GetAlbumList(ctx, query)
	for i := range albums {
		prefixAlbum(&albums[i], prefix)
	}
	return albums, err
}

func (m *MultiLibrary) GetAlbum(ctx context.Context, id string) (*ports.AlbumDetail, error) {
	client, prefix, raw, err := m.choose(ctx, id)
	if err != nil {
		return nil, err
	}
	album, err := client.GetAlbum(ctx, raw)
	if err != nil {
		return nil, err
	}
	prefixAlbum(&album.Album, prefix)
	for i := range album.Tracks {
		prefixTrack(&album.Tracks[i], prefix)
	}
	return album, nil
}

func (m *MultiLibrary) GetArtist(ctx context.Context, id string) (*ports.ArtistDetail, error) {
	client, prefix, raw, err := m.choose(ctx, id)
	if err != nil {
		return nil, err
	}
	artist, err := client.GetArtist(ctx, raw)
	if err != nil {
		return nil, err
	}
	artist.ID = namespaced(prefix, artist.ID)
	artist.CoverArtID = namespaced(prefix, artist.CoverArtID)
	for i := range artist.Albums {
		prefixAlbum(&artist.Albums[i], prefix)
	}
	for i := range artist.Tracks {
		prefixTrack(&artist.Tracks[i], prefix)
	}
	return artist, nil
}

func (m *MultiLibrary) GetTrack(ctx context.Context, id string) (*ports.Track, error) {
	client, prefix, raw, err := m.choose(ctx, id)
	if err != nil {
		return nil, err
	}
	track, err := client.GetTrack(ctx, raw)
	if err != nil {
		return nil, err
	}
	prefixTrack(track, prefix)
	return track, nil
}

func (m *MultiLibrary) GetCoverArt(ctx context.Context, id string, size int) (*ports.CoverArtResponse, error) {
	client, _, raw, err := m.choose(ctx, id)
	if err != nil {
		return nil, err
	}
	return client.GetCoverArt(ctx, raw, size)
}

func (m *MultiLibrary) OpenStream(ctx context.Context, req ports.StreamRequest) (*ports.StreamResponse, error) {
	client, _, raw, err := m.choose(ctx, req.TrackID)
	if err != nil {
		return nil, err
	}
	req.TrackID = raw
	return client.OpenStream(ctx, req)
}

func (m *MultiLibrary) CanRead(ctx context.Context, id string) bool {
	_, _, _, err := m.choose(ctx, id)
	return err == nil
}
