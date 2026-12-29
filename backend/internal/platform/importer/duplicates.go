package importer

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

type importIdentityStore interface {
	ListImportIdentities(context.Context) ([]ports.ImportJob, error)
	MoveArchivedImport(context.Context, string, string, string, string) error
}

func (m *Manager) importIdentities(ctx context.Context, userID string) ([]ports.ImportJob, error) {
	if store, ok := m.store.(importIdentityStore); ok {
		return store.ListImportIdentities(ctx)
	}
	if m.store == nil {
		return nil, nil
	}
	return m.store.ListJobs(ctx, userID, 200)
}

func normalizeImportText(value string) string {
	return strings.ToLower(strings.Join(strings.Fields(value), " "))
}

func importTitleAndArtist(title, artist string) string {
	title, artist = normalizeImportText(nonURLTitle(title)), normalizeImportText(artist)
	if title == "" || artist == "" || artist == "unknown artist" {
		return ""
	}
	return title + "\x00" + artist
}

func matchesImportIdentity(a, b ports.ImportJob) bool {
	if a.SourceURL != "" && b.SourceURL != "" && youtubeDedupeKey(a.SourceURL) == youtubeDedupeKey(b.SourceURL) {
		return true
	}
	key := importTitleAndArtist(a.Title, a.Artist)
	return key != "" && key == importTitleAndArtist(b.Title, b.Artist)
}

func existingMediaFile(root, relative string) bool {
	name := filepath.FromSlash(relative)
	if root == "" || relative == "" || !filepath.IsLocal(name) || name == "." {
		return false
	}
	info, err := os.Stat(filepath.Join(root, name))
	// An unreadable mount is not evidence that the existing file was removed.
	return err == nil && info.Mode().IsRegular() || err != nil && !errors.Is(err, os.ErrNotExist)
}

func (m *Manager) matchesStoredImport(importDir string, known []ports.ImportJob, candidate ports.ImportJob, includePending bool) bool {
	for _, previous := range known {
		if previous.ID == candidate.ID || !matchesImportIdentity(previous, candidate) {
			continue
		}
		switch previous.Status {
		case ports.ImportStatusCompleted:
			if existingMediaFile(importDir, previous.OutputPath) {
				return true
			}
		case ports.ImportStatusQueued, ports.ImportStatusDownloading, ports.ImportStatusConverting, ports.ImportStatusScanning:
			if includePending {
				return true
			}
		}
	}
	return false
}

func (m *Manager) checkPublishedDuplicate(ctx context.Context, importDir string, candidate ports.ImportJob) error {
	known, err := m.importIdentities(ctx, candidate.UserID)
	if err != nil {
		return err
	}
	if m.matchesStoredImport(importDir, known, candidate, false) {
		return ports.ErrImportDuplicate
	}
	key := importTitleAndArtist(candidate.Title, candidate.Artist)
	if m.catalog != nil && key != "" {
		result, err := m.catalog.Search(ctx, ports.SearchQuery{Text: candidate.Title, Kind: "tracks", Limit: 30})
		if err == nil && result != nil {
			for _, track := range result.Tracks {
				if key == importTitleAndArtist(track.Title, track.Artist) &&
					(track.Path == "" || existingMediaFile(m.effectiveMusicRoot(ctx), track.Path)) {
					return ports.ErrImportDuplicate
				}
			}
		}
	}
	return nil
}
