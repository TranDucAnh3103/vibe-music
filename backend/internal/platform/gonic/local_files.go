package gonic

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

// Only the main catalog shares the backend's music mount. Inaccessible
// storage or invalid upstream paths are not evidence that a file was deleted.
func (c *Client) localFileMissing(path string) bool {
	if c.musicRoot == "" {
		return false
	}
	relative := filepath.FromSlash(strings.ReplaceAll(path, "\\", "/"))
	if !filepath.IsLocal(relative) || relative == "." {
		return false
	}
	root, err := os.OpenRoot(c.musicRoot)
	if err != nil {
		return false
	}
	defer func() { _ = root.Close() }()
	_, err = root.Stat(relative)
	return errors.Is(err, fs.ErrNotExist)
}
