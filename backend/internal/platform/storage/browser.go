package storage

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path"
	"strings"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

const storageBrowsePageSize = 100

func fileKind(ext string) string {
	if _, audio := audioFileExts[ext]; audio {
		return "audio"
	}
	switch ext {
	case ".jpg", ".jpeg", ".jfif", ".png", ".webp", ".avif", ".gif", ".bmp", ".svg", ".ico", ".heic", ".tif", ".tiff":
		return "image"
	default:
		return "other"
	}
}

// BrowseFiles lists one real directory or searches within that directory's descendants.
// The root-scoped filesystem confines every read to the music mount.
func (m *Manager) BrowseFiles(ctx context.Context, query ports.StorageBrowseQuery) (*ports.StorageBrowsePage, error) {
	folder := query.Folder
	if folder == "" {
		folder = "."
	}
	if !fs.ValidPath(folder) || strings.Contains(folder, "\\") || len(folder) > 4096 ||
		len(query.Search) > 512 || query.Offset < 0 {
		return nil, ports.ErrInvalidStorageConfig
	}
	switch query.Kind {
	case "", "audio", "mp3", "image", "other":
	default:
		return nil, ports.ErrInvalidStorageConfig
	}
	settings, err := m.GetSettings(ctx)
	if err != nil {
		return nil, err
	}
	out := &ports.StorageBrowsePage{Entries: make([]ports.StorageBrowseEntry, 0, storageBrowsePageSize)}
	root, err := os.OpenRoot(m.effectiveMusicRoot())
	if err != nil {
		if folder == "." && errors.Is(err, fs.ErrNotExist) {
			return out, nil
		}
		return nil, err
	}
	defer func() { _ = root.Close() }()
	if folder != "." {
		current := "."
		for part := range strings.SplitSeq(folder, "/") {
			current = path.Join(current, part)
			info, statErr := root.Lstat(current)
			if statErr != nil {
				return nil, statErr
			}
			if !info.IsDir() || info.Mode()&fs.ModeSymlink != 0 {
				return nil, fs.ErrNotExist
			}
		}
	}

	search := strings.ToLower(strings.TrimSpace(query.Search))
	importFolder := strings.Trim(path.Clean(strings.ReplaceAll(settings.ImportSubpath, "\\", "/")), "/")
	addEntry := func(relative string, entry fs.DirEntry, directory bool) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		if !directory && !entry.Type().IsRegular() {
			return nil
		}
		ext := strings.ToLower(path.Ext(entry.Name()))
		kind := fileKind(ext)
		if directory {
			ext, kind = "", "folder"
		}
		if search != "" && !strings.Contains(strings.ToLower(relative), search) {
			return nil
		}
		if query.Kind != "" && query.Kind != kind && !(query.Kind == "mp3" && ext == ".mp3") {
			return nil
		}
		if out.Total < query.Offset || len(out.Entries) >= storageBrowsePageSize {
			out.Total++
			return nil
		}
		info, err := entry.Info()
		if errors.Is(err, fs.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		out.Total++
		out.Entries = append(out.Entries, ports.StorageBrowseEntry{
			Directory: directory,
			Kind:      kind,
			StorageFileEntry: ports.StorageFileEntry{
				Path: relative, Name: info.Name(), ModifiedAt: info.ModTime().UTC(),
				SizeBytes: info.Size(), Ext: ext, IsAudio: kind == "audio",
				InImports: relative == importFolder || strings.HasPrefix(relative, importFolder+"/"),
			},
		})
		return nil
	}

	if search != "" || query.Kind != "" {
		err = fs.WalkDir(root.FS(), folder, func(relative string, entry fs.DirEntry, walkErr error) error {
			if errors.Is(walkErr, fs.ErrNotExist) && relative != folder {
				return nil
			}
			if walkErr != nil {
				return walkErr
			}
			if err := ctx.Err(); err != nil {
				return err
			}
			if entry.IsDir() {
				return nil
			}
			return addEntry(relative, entry, false)
		})
	} else {
		var entries []fs.DirEntry
		entries, err = fs.ReadDir(root.FS(), folder)
		if err == nil {
			for _, directory := range []bool{true, false} {
				for _, entry := range entries {
					if entry.IsDir() == directory {
						if entryErr := addEntry(path.Join(folder, entry.Name()), entry, directory); entryErr != nil {
							return nil, entryErr
						}
					}
				}
			}
		}
	}
	out.HasMore = out.Total-query.Offset > len(out.Entries)
	return out, err
}
