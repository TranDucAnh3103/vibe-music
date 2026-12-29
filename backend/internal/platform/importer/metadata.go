package importer

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

const (
	errRingMaxLines = 10
	errRingMaxChars = 1024
)

var (
	yearDigitsRe     = regexp.MustCompile(`\b(19\d{2}|20\d{2}|2100)\b`)
	leadingTrackNum  = regexp.MustCompile(`^0*(\d{1,3})[\s._\-)]`)
	allowedCoverMIME = map[string]struct{}{
		"image/jpeg": {},
		"image/jpg":  {},
		"image/png":  {},
		"image/webp": {},
	}
)

type audioMeta struct {
	Title       string
	Artist      string
	AlbumArtist string
	Album       string
	Genre       string
	Year        int
	TrackNumber int
	ClearAlbum  bool
}

func (m audioMeta) hasAny() bool {
	return m.Title != "" || m.Artist != "" || m.AlbumArtist != "" ||
		m.Album != "" || m.Genre != "" || m.Year > 0 || m.TrackNumber > 0 || m.ClearAlbum
}

func (m audioMeta) hasOrgFields() bool {
	return m.Artist != "" || m.AlbumArtist != "" || m.Album != ""
}

func validateMetaFields(year, trackNumber int) error {
	if year != 0 && (year < 1900 || year > 2100) {
		return ValidationError{Message: "invalid year: must be 0 or between 1900 and 2100"}
	}
	if trackNumber < 0 || trackNumber > 999 {
		return ValidationError{Message: "invalid track_number: must be between 0 and 999"}
	}
	return nil
}

// cleanMetaText strips control characters and trims surrounding whitespace.
func cleanMetaText(s string, maxRunes int) string {
	var b strings.Builder
	for _, r := range strings.TrimSpace(s) {
		if unicode.IsControl(r) {
			if r == '\t' || r == '\n' || r == '\r' {
				b.WriteByte(' ')
			}
			continue
		}
		b.WriteRune(r)
	}
	out := strings.Join(strings.Fields(b.String()), " ")
	if maxRunes > 0 && utf8.RuneCountInString(out) > maxRunes {
		runes := []rune(out)
		out = strings.TrimSpace(string(runes[:maxRunes]))
	}
	return out
}

func cleanAudioMeta(m audioMeta) audioMeta {
	optional := func(value string, maxRunes int) string {
		value = cleanMetaText(value, maxRunes)
		switch strings.ToLower(value) {
		case "unknown", "unknow", "unknown artist", "unknown album", "unknown genre", "<unknown>":
			return ""
		}
		return value
	}
	return audioMeta{
		Title:       cleanMetaText(m.Title, 200),
		Artist:      optional(m.Artist, 160),
		AlbumArtist: optional(m.AlbumArtist, 160),
		Album:       optional(m.Album, 160),
		Genre:       optional(m.Genre, 80),
		Year:        m.Year,
		TrackNumber: m.TrackNumber,
	}
}

func mergeAudioMeta(preferred, fallback audioMeta) audioMeta {
	out := preferred
	if out.Title == "" {
		out.Title = fallback.Title
	}
	if out.Artist == "" {
		out.Artist = fallback.Artist
	}
	if out.AlbumArtist == "" {
		out.AlbumArtist = fallback.AlbumArtist
	}
	if out.Album == "" {
		out.Album = fallback.Album
	}
	if out.Genre == "" {
		out.Genre = fallback.Genre
	}
	if out.Year == 0 {
		out.Year = fallback.Year
	}
	if out.TrackNumber == 0 {
		out.TrackNumber = fallback.TrackNumber
	}
	return out
}

// mkdirAllPublic ensures target (inside root) and every intermediate directory
// under root exists with mode 0o755 so Gonic (UID 1000) can traverse imports
// written by the backend (UID 65532) regardless of process umask.
func mkdirAllPublic(root, target string) error {
	if err := ensureInsideRoot(root, target); err != nil {
		return err
	}
	if err := os.MkdirAll(target, 0o755); err != nil {
		return err
	}
	absRoot, err := filepath.Abs(root)
	if err != nil {
		return err
	}
	absTarget, err := filepath.Abs(target)
	if err != nil {
		return err
	}
	// Chmod root best-effort (it may be a bind mount owned by another user in some setups),
	// and explicitly chmod every subdirectory inside root.
	_ = os.Chmod(absRoot, 0o755)
	rel, err := filepath.Rel(absRoot, absTarget)
	if err != nil {
		return err
	}
	if rel == "." || rel == "" {
		return nil
	}
	cur := absRoot
	for _, seg := range strings.Split(rel, string(filepath.Separator)) {
		if seg == "" || seg == "." {
			continue
		}
		cur = filepath.Join(cur, seg)
		if err := os.Chmod(cur, 0o755); err != nil {
			return err
		}
	}
	return nil
}

func chmodPublicFile(path string) error {
	return os.Chmod(path, 0o644)
}

// scrubControlChars replaces control chars so CLI error logs remain single-printable UTF-8.
func scrubControlChars(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		if r == '\t' {
			b.WriteByte(' ')
			continue
		}
		if unicode.IsControl(r) {
			continue
		}
		b.WriteRune(r)
	}
	return strings.TrimSpace(b.String())
}

// lineRingBuffer keeps the last N non-empty CLI lines capped at maxChars.
type lineRingBuffer struct {
	mu       sync.Mutex
	lines    []string
	maxLines int
	maxChars int
}

func newLineRingBuffer(maxLines, maxChars int) *lineRingBuffer {
	return &lineRingBuffer{maxLines: maxLines, maxChars: maxChars}
}

func (b *lineRingBuffer) Add(raw string) {
	line := scrubControlChars(raw)
	if line == "" {
		return
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	b.lines = append(b.lines, line)
	if len(b.lines) > b.maxLines {
		b.lines = b.lines[len(b.lines)-b.maxLines:]
	}
}

func (b *lineRingBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	if len(b.lines) == 0 {
		return ""
	}
	joined := strings.Join(b.lines, " | ")
	if utf8.RuneCountInString(joined) > b.maxChars {
		runes := []rune(joined)
		joined = string(runes[len(runes)-b.maxChars:])
	}
	return joined
}

func detectJSRuntime(runner CommandRunner) string {
	if _, err := runner.LookPath("node"); err == nil {
		return "node"
	}
	if _, err := runner.LookPath("deno"); err == nil {
		return "deno"
	}
	return ""
}

func ytDlpTempDir() string {
	if runtime.GOOS != "windows" {
		if fi, err := os.Stat("/tmp"); err == nil && fi.IsDir() {
			return "/tmp"
		}
	}
	return os.TempDir()
}

func isScanAuthError(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, ports.ErrForbidden) {
		return true
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "error 50") ||
		strings.Contains(msg, "not authorized") ||
		strings.Contains(msg, "unauthorized") ||
		strings.Contains(msg, "forbidden") ||
		strings.Contains(msg, "operation not permitted")
}

// validateCoverImage checks size ceiling, declared MIME type, and actual magic bytes.
func validateCoverImage(src io.Reader, declaredContentType string, maxBytes int64) (string, []byte, error) {
	if maxBytes <= 0 {
		maxBytes = ports.MaxCoverUploadBytes
	}
	data, err := io.ReadAll(io.LimitReader(src, maxBytes+1))
	if err != nil {
		return "", nil, fmt.Errorf("read cover image: %w", err)
	}
	if len(data) == 0 {
		return "", nil, ValidationError{Message: "invalid cover image: file is empty"}
	}
	if int64(len(data)) > maxBytes {
		return "", nil, ValidationError{Message: fmt.Sprintf("cover image exceeds maximum size of %d MiB", maxBytes>>20)}
	}

	declared := strings.ToLower(strings.TrimSpace(strings.Split(declaredContentType, ";")[0]))
	if declared != "" && declared != "application/octet-stream" {
		if _, ok := allowedCoverMIME[declared]; !ok {
			return "", nil, ValidationError{Message: fmt.Sprintf("unsupported cover image type %q (allowed: jpeg, png, webp)", declared)}
		}
	}

	var ext string
	switch {
	case len(data) >= 3 && data[0] == 0xFF && data[1] == 0xD8 && data[2] == 0xFF:
		ext = ".jpg"
	case len(data) >= 8 && bytes.Equal(data[:8], []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}):
		ext = ".png"
	case len(data) >= 12 && bytes.Equal(data[:4], []byte("RIFF")) && bytes.Equal(data[8:12], []byte("WEBP")):
		ext = ".webp"
	default:
		detected := strings.ToLower(http.DetectContentType(data))
		return "", nil, ValidationError{Message: fmt.Sprintf("unsupported cover image format %q (allowed: jpeg, png, webp)", detected)}
	}

	return ext, data, nil
}

// writeCoverTempJPEG writes validated cover bytes to a temp file and converts PNG/WebP to JPEG via ffmpeg.
// Returns the path to the JPEG temp file and a cleanup function that removes all temp files created.
func writeCoverTempJPEG(ctx context.Context, runner CommandRunner, tmpDir, id, ext string, data []byte) (string, func(), error) {
	rawPath := filepath.Join(tmpDir, "."+id+".cover.raw"+ext)
	cleanup := func() { _ = os.Remove(rawPath) }
	if err := os.WriteFile(rawPath, data, 0o644); err != nil {
		return "", func() {}, fmt.Errorf("write temp cover: %w", err)
	}
	_ = chmodPublicFile(rawPath)

	if ext == ".jpg" {
		return rawPath, cleanup, nil
	}

	if _, err := runner.LookPath("ffmpeg"); err != nil {
		cleanup()
		return "", func() {}, UnavailableError{Message: "ffmpeg is not available to convert cover image to JPEG"}
	}
	jpgPath := filepath.Join(tmpDir, "."+id+".cover.jpg")
	cleanupAll := func() {
		_ = os.Remove(rawPath)
		_ = os.Remove(jpgPath)
	}
	if _, err := runOutputInDir(ctx, runner, tmpDir, "ffmpeg", "-y", "-i", rawPath, "-frames:v", "1", "-q:v", "2", jpgPath); err != nil {
		cleanupAll()
		return "", func() {}, fmt.Errorf("convert cover image to jpeg: %w", err)
	}
	_ = chmodPublicFile(jpgPath)
	_ = os.Remove(rawPath)
	return jpgPath, func() { _ = os.Remove(jpgPath) }, nil
}

// writeCoverFileAtomic copies srcJPEG into destDir/cover.jpg with mode 0o644.
// When overwrite is false and cover.jpg already exists, it leaves the existing file untouched.
func writeCoverFileAtomic(destDir, srcJPEG string, overwrite bool) (string, bool, error) {
	target := filepath.Join(destDir, "cover.jpg")
	if !overwrite {
		if fi, err := os.Stat(target); err == nil && fi.Size() > 0 {
			_ = chmodPublicFile(target)
			return target, false, nil
		}
	}
	data, err := os.ReadFile(srcJPEG)
	if err != nil {
		return "", false, err
	}
	if len(data) == 0 {
		return "", false, errors.New("cover image is empty")
	}
	id, err := randomHexID()
	if err != nil {
		return "", false, err
	}
	tmpPath := filepath.Join(destDir, "."+id+".cover.tmp")
	if err := os.WriteFile(tmpPath, data, 0o644); err != nil {
		return "", false, err
	}
	if err := chmodPublicFile(tmpPath); err != nil {
		_ = os.Remove(tmpPath)
		return "", false, err
	}
	if err := os.Rename(tmpPath, target); err != nil {
		_ = os.Remove(tmpPath)
		return "", false, err
	}
	if err := chmodPublicFile(target); err != nil {
		return "", false, err
	}
	return target, true, nil
}

func extractEmbeddedCover(ctx context.Context, runner CommandRunner, tmpDir, audioPath, tmpOutJPG string) bool {
	if _, err := runner.LookPath("ffmpeg"); err != nil {
		return false
	}
	if _, err := runOutputInDir(ctx, runner, tmpDir, "ffmpeg", "-y", "-i", audioPath, "-map", "0:v:disp:attached_pic", "-an", "-frames:v", "1", "-c:v", "mjpeg", "-q:v", "2", tmpOutJPG); err != nil {
		_ = os.Remove(tmpOutJPG)
		return false
	}
	fi, err := os.Stat(tmpOutJPG)
	if err != nil || fi.Size() == 0 {
		_ = os.Remove(tmpOutJPG)
		return false
	}
	_ = chmodPublicFile(tmpOutJPG)
	return true
}

func isOrganizedAlbumFolder(folder string, meta audioMeta) bool {
	return !isSyntheticAlbumName(meta.Album) && folder != "" && folder == buildArtistAlbumFolder(meta)
}

func publishAlbumCover(importDir, albumDir, cover string, replace bool) string {
	written, created, err := writeCoverFileAtomic(albumDir, cover, replace)
	if err != nil || !created {
		return ""
	}
	relative, err := filepath.Rel(importDir, written)
	if err != nil || !filepath.IsLocal(relative) {
		return ""
	}
	return filepath.ToSlash(relative)
}

func buildFFmpegMetadataArgs(inAudio, coverJPG, outAudio string, convertToMP3 bool, meta audioMeta) []string {
	args := []string{"-y", "-i", inAudio}
	if coverJPG != "" {
		args = append(args, "-i", coverJPG)
	}
	args = append(args, "-map", "0:a:0")
	if coverJPG != "" {
		args = append(args,
			"-map", "1:0",
			"-c:v", "mjpeg",
			"-disposition:v", "attached_pic",
			"-metadata:s:v", "title=Album cover",
			"-metadata:s:v", "comment=Cover (front)",
		)
	} else if !convertToMP3 {
		// Preserve any existing embedded cover art (e.g. from yt-dlp --embed-thumbnail).
		args = append(args, "-map", "0:v?", "-c:v", "copy")
	} else {
		args = append(args, "-vn")
	}
	args = append(args, "-map_metadata", "0")
	if convertToMP3 {
		args = append(args, "-codec:a", "libmp3lame", "-qscale:a", "2", "-id3v2_version", "3")
	} else {
		args = append(args, "-c:a", "copy", "-id3v2_version", "3")
	}
	if meta.Title != "" {
		args = append(args, "-metadata", "title="+meta.Title)
	}
	if meta.Artist != "" {
		args = append(args, "-metadata", "artist="+meta.Artist)
	}
	if meta.ClearAlbum {
		args = append(args, "-metadata", "album=", "-metadata", "album_artist=")
	} else {
		if meta.AlbumArtist != "" {
			args = append(args, "-metadata", "album_artist="+meta.AlbumArtist)
		}
		if meta.Album != "" {
			args = append(args, "-metadata", "album="+meta.Album)
		}
	}
	if meta.Genre != "" {
		args = append(args, "-metadata", "genre="+meta.Genre)
	}
	if meta.Year > 0 {
		args = append(args, "-metadata", "date="+strconv.Itoa(meta.Year))
	}
	if meta.TrackNumber > 0 {
		args = append(args, "-metadata", "track="+strconv.Itoa(meta.TrackNumber))
	}
	args = append(args, outAudio)
	return args
}

func parseYear(raw string) int {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0
	}
	if len(raw) >= 4 {
		if y, err := strconv.Atoi(raw[:4]); err == nil && y >= 1900 && y <= 2100 {
			return y
		}
	}
	if m := yearDigitsRe.FindString(raw); m != "" {
		if y, err := strconv.Atoi(m); err == nil {
			return y
		}
	}
	return 0
}

func parseTrackNumber(raw string) int {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0
	}
	if idx := strings.IndexByte(raw, '/'); idx >= 0 {
		raw = raw[:idx]
	}
	n, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil || n < 0 || n > 999 {
		return 0
	}
	return n
}

type ffprobeOutput struct {
	Format struct {
		Tags map[string]string `json:"tags"`
	} `json:"format"`
}

func probeAudioTags(ctx context.Context, runner CommandRunner, audioPath string) audioMeta {
	if _, err := runner.LookPath("ffprobe"); err != nil {
		return audioMeta{}
	}
	out, err := runOutputInDir(ctx, runner, filepath.Dir(audioPath),
		"ffprobe", "-v", "quiet", "-print_format", "json", "-show_format", audioPath)
	if err != nil || len(out) == 0 {
		return audioMeta{}
	}
	var parsed ffprobeOutput
	if err := json.Unmarshal(out, &parsed); err != nil {
		return audioMeta{}
	}
	norm := make(map[string]string, len(parsed.Format.Tags))
	for k, v := range parsed.Format.Tags {
		norm[strings.ToLower(strings.TrimSpace(k))] = strings.TrimSpace(v)
	}
	year := parseYear(norm["date"])
	if year == 0 {
		year = parseYear(norm["year"])
	}
	return cleanAudioMeta(audioMeta{
		Title:       norm["title"],
		Artist:      norm["artist"],
		AlbumArtist: norm["album_artist"],
		Album:       norm["album"],
		Genre:       norm["genre"],
		Year:        year,
		TrackNumber: parseTrackNumber(norm["track"]),
	})
}

const singlesFolderName = "Singles"

// createStageDir creates an isolated temporary directory strictly outside MUSIC_ROOT_DIR
// so Gonic's file watcher never indexes partial downloads or temporary .mp3 files.
func createStageDir(id string) (string, func(), error) {
	base := ytDlpTempDir()
	stageDir := filepath.Join(base, "mypop-stage-"+id)
	if err := os.MkdirAll(stageDir, 0o700); err != nil {
		return "", func() {}, err
	}
	return stageDir, func() { _ = os.RemoveAll(stageDir) }, nil
}

// moveFileAtomicSafe moves src into dst without ever leaving a partial audio-extension
// file inside the Gonic-watched library folder. Cross-device moves copy via a hidden
// non-audio `.mypop-tmp` file and atomically rename to dst.
func moveFileAtomicSafe(src, dst string) error {
	dstDir := filepath.Dir(dst)
	if err := os.Rename(src, dst); err == nil {
		return chmodPublicFile(dst)
	}
	id, err := randomHexID()
	if err != nil {
		return err
	}
	partPath := filepath.Join(dstDir, "."+id+".mypop-tmp")
	defer func() { _ = os.Remove(partPath) }()

	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer func() { _ = in.Close() }()

	out, err := os.OpenFile(partPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		return err
	}
	if err := out.Sync(); err != nil {
		_ = out.Close()
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	if err := chmodPublicFile(partPath); err != nil {
		return err
	}
	if err := os.Rename(partPath, dst); err != nil {
		return err
	}
	_ = os.Remove(src)
	return chmodPublicFile(dst)
}

func isSyntheticAlbumName(name string) bool {
	low := strings.ToLower(strings.TrimSpace(name))
	return low == "" || low == "unknown album" || low == "singles"
}

func buildArtistAlbumFolder(meta audioMeta) string {
	artist := meta.AlbumArtist
	if artist == "" {
		artist = meta.Artist
	}
	if artist == "" {
		return singlesFolderName
	}
	album := meta.Album
	if album == "" {
		return singlesFolderName
	}
	return buildSafeRelativeFolder(artist+"/"+album, "")
}

func relativePathDir(relativePath string) string {
	if strings.TrimSpace(relativePath) == "" {
		return ""
	}
	dir := filepath.ToSlash(filepath.Dir(strings.ReplaceAll(relativePath, "\\", "/")))
	if dir == "." || dir == "/" {
		return ""
	}
	return buildSafeRelativeFolder("", relativePath)
}

func resolveUploadFolder(req ports.ImportUploadRequest, userMeta, effectiveMeta audioMeta) string {
	if strings.TrimSpace(req.Folder) != "" {
		return buildSafeRelativeFolder(req.Folder, req.RelativePath)
	}
	relDir := relativePathDir(req.RelativePath)
	if !req.Organize {
		return relDir
	}
	// Preserve folder-drop directory structure when user did not override artist/album metadata.
	if relDir != "" && !userMeta.hasOrgFields() {
		return relDir
	}
	return buildArtistAlbumFolder(effectiveMeta)
}

func formatTrackStem(stem string, trackNumber int) string {
	if trackNumber <= 0 {
		return stem
	}
	if m := leadingTrackNum.FindStringSubmatch(stem); len(m) == 2 {
		if existing, err := strconv.Atoi(m[1]); err == nil && existing == trackNumber {
			return stem
		}
	}
	return sanitizeSegment(fmt.Sprintf("%02d %s", trackNumber, stem))
}

func validateThumbnailURL(raw string) string {
	cleaned := strings.TrimSpace(raw)
	if cleaned == "" {
		return ""
	}
	u, err := url.Parse(cleaned)
	if err != nil {
		return ""
	}
	if (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return ""
	}
	if u.User != nil {
		u.User = nil
	}
	return u.String()
}

func extractYouTubeVideoID(rawURL string) string {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return ""
	}
	host := strings.ToLower(u.Hostname())
	if host == "youtu.be" {
		id := strings.Trim(u.Path, "/")
		if idx := strings.IndexByte(id, '/'); idx >= 0 {
			id = id[:idx]
		}
		return strings.TrimSpace(id)
	}
	if v := strings.TrimSpace(u.Query().Get("v")); v != "" {
		return v
	}
	for _, prefix := range []string{"/shorts/", "/live/", "/embed/"} {
		if strings.HasPrefix(u.Path, prefix) {
			id := strings.TrimPrefix(u.Path, prefix)
			if idx := strings.IndexByte(id, '/'); idx >= 0 {
				id = id[:idx]
			}
			return strings.TrimSpace(id)
		}
	}
	return ""
}

func youtubeDedupeKey(rawURL string) string {
	if isPlaylistCandidate(rawURL) {
		return "pl:" + strings.TrimSpace(rawURL)
	}
	if id := extractYouTubeVideoID(rawURL); id != "" {
		return "yt:" + id
	}
	return "url:" + strings.TrimSpace(rawURL)
}

func dedupeYouTubeURLs(urls []string) []string {
	seen := make(map[string]struct{}, len(urls))
	out := make([]string, 0, len(urls))
	for _, raw := range urls {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}
		key := youtubeDedupeKey(trimmed)
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, trimmed)
	}
	return out
}

func canonicalizePlaylistEntryURL(id, rawURL string) string {
	entryURL := strings.TrimSpace(rawURL)
	trimmedID := strings.TrimSpace(id)
	if entryURL == "" && trimmedID != "" {
		return "https://www.youtube.com/watch?v=" + trimmedID
	}
	if entryURL != "" && !strings.HasPrefix(entryURL, "http") {
		return "https://www.youtube.com/watch?v=" + entryURL
	}
	if vid := extractYouTubeVideoID(entryURL); vid != "" {
		return "https://www.youtube.com/watch?v=" + vid
	}
	return entryURL
}

func commonChannel(entries []struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	URL      string `json:"url"`
	Uploader string `json:"uploader"`
	Channel  string `json:"channel"`
}) string {
	var first string
	distinct := make(map[string]struct{})
	for _, e := range entries {
		u := cleanMetaText(firstNonEmpty(e.Channel, e.Uploader), 160)
		if u == "" {
			continue
		}
		if first == "" {
			first = u
		}
		distinct[strings.ToLower(u)] = struct{}{}
	}
	if len(distinct) == 1 {
		return first
	}
	return ""
}

// resolvePlaylistAlbumMeta returns a single consistent (Album, AlbumArtist) pair
// so Gonic groups every track in a playlist or chunked batch into ONE album
// without ever forcing a single Artist across multi-author tracks.
func resolvePlaylistAlbumMeta(playlistTitle, playlistOwner, safeFolder string, userMeta audioMeta) (string, string) {
	album := firstNonEmpty(
		cleanMetaText(userMeta.Album, 160),
		cleanMetaText(playlistTitle, 160),
		cleanMetaText(safeFolder, 160),
		"YouTube Playlist",
	)
	albumArtist := firstNonEmpty(
		cleanMetaText(userMeta.AlbumArtist, 160),
		cleanMetaText(playlistOwner, 160),
		"Various Artists",
	)
	return album, albumArtist
}

type ytInfoJSON struct {
	Title       string   `json:"title"`
	Track       string   `json:"track"`
	Artist      string   `json:"artist"`
	Creator     string   `json:"creator"`
	Uploader    string   `json:"uploader"`
	Channel     string   `json:"channel"`
	Genre       string   `json:"genre"`
	Genres      []string `json:"genres"`
	ReleaseYear int      `json:"release_year"`
	ReleaseDate string   `json:"release_date"`
	UploadDate  string   `json:"upload_date"`
}

// readYtInfoJSON reads yt-dlp's companion .info.json written inside stageDir
// (strictly outside /music) and prefers the exact YouTube channel/uploader name
// for Artist so playlist tracks never inherit a synced album artist.
func readYtInfoJSON(stageDir, stagedFile string) audioMeta {
	if stageDir == "" {
		return audioMeta{}
	}
	var candidates []string
	if stagedFile != "" {
		stem := strings.TrimSuffix(stagedFile, filepath.Ext(stagedFile))
		candidates = append(candidates, stem+".info.json")
	}
	var raw []byte
	for _, path := range candidates {
		if data, err := os.ReadFile(path); err == nil && len(data) > 0 {
			raw = data
			break
		}
	}
	if len(raw) == 0 {
		if entries, err := os.ReadDir(stageDir); err == nil {
			for _, ent := range entries {
				if !ent.IsDir() && strings.HasSuffix(strings.ToLower(ent.Name()), ".info.json") {
					if data, rErr := os.ReadFile(filepath.Join(stageDir, ent.Name())); rErr == nil && len(data) > 0 {
						raw = data
						break
					}
				}
			}
		}
	}
	if len(raw) == 0 {
		return audioMeta{}
	}
	var info ytInfoJSON
	if err := json.Unmarshal(raw, &info); err != nil {
		return audioMeta{}
	}
	genre := cleanMetaText(info.Genre, 80)
	if genre == "" && len(info.Genres) > 0 {
		genre = cleanMetaText(info.Genres[0], 80)
	}
	year := 0
	if info.ReleaseYear >= 1900 && info.ReleaseYear <= 2100 {
		year = info.ReleaseYear
	} else {
		year = parseYear(firstNonEmpty(info.ReleaseDate, info.UploadDate))
	}
	return cleanAudioMeta(audioMeta{
		Title:  firstNonEmpty(info.Track, info.Title),
		Artist: firstNonEmpty(info.Channel, info.Uploader, info.Artist, info.Creator),
		Genre:  genre,
		Year:   year,
	})
}

type ytProbeJSON struct {
	Type          string   `json:"_type"`
	Title         string   `json:"title"`
	Track         string   `json:"track"`
	Artist        string   `json:"artist"`
	Creator       string   `json:"creator"`
	Uploader      string   `json:"uploader"`
	Channel       string   `json:"channel"`
	Album         string   `json:"album"`
	AlbumArtist   string   `json:"album_artist"`
	Genre         string   `json:"genre"`
	Genres        []string `json:"genres"`
	ReleaseYear   int      `json:"release_year"`
	ReleaseDate   string   `json:"release_date"`
	UploadDate    string   `json:"upload_date"`
	Duration      float64  `json:"duration"`
	Thumbnail     string   `json:"thumbnail"`
	PlaylistCount int      `json:"playlist_count"`
	Entries       []struct {
		ID        string  `json:"id"`
		URL       string  `json:"url"`
		Title     string  `json:"title"`
		Uploader  string  `json:"uploader"`
		Channel   string  `json:"channel"`
		Duration  float64 `json:"duration"`
		Thumbnail string  `json:"thumbnail"`
	} `json:"entries"`
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if s := strings.TrimSpace(v); s != "" {
			return s
		}
	}
	return ""
}

func parseProbeJSON(raw []byte, isPlaylistHint bool) (*ports.YouTubeProbeResult, error) {
	var parsed ytProbeJSON
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, fmt.Errorf("parse yt-dlp metadata: %w", err)
	}
	isPlaylist := parsed.Type == "playlist" || len(parsed.Entries) > 0 || (isPlaylistHint && parsed.PlaylistCount > 0)

	var (
		entries       []ports.YouTubeProbeEntry
		seenEntryKeys map[string]struct{}
		uploaders     = make(map[string]struct{})
		firstOwner    string
	)
	if isPlaylist && len(parsed.Entries) > 0 {
		seenEntryKeys = make(map[string]struct{}, len(parsed.Entries))
		entries = make([]ports.YouTubeProbeEntry, 0, len(parsed.Entries))
		for _, ent := range parsed.Entries {
			entryURL := canonicalizePlaylistEntryURL(ent.ID, ent.URL)
			if _, vErr := ValidateYouTubeURL(entryURL); vErr != nil {
				continue
			}
			key := youtubeDedupeKey(entryURL)
			if _, dup := seenEntryKeys[key]; dup {
				continue
			}
			seenEntryKeys[key] = struct{}{}

			owner := cleanMetaText(firstNonEmpty(ent.Channel, ent.Uploader), 160)
			if owner != "" {
				if firstOwner == "" {
					firstOwner = owner
				}
				uploaders[strings.ToLower(owner)] = struct{}{}
			}
			entDur := int(ent.Duration + 0.5)
			if entDur < 0 {
				entDur = 0
			}
			entTitle := cleanMetaText(ent.Title, 200)
			if entTitle == "" {
				entTitle = entryURL
			}
			entID := strings.TrimSpace(ent.ID)
			if entID == "" {
				entID = extractYouTubeVideoID(entryURL)
			}
			entries = append(entries, ports.YouTubeProbeEntry{
				ID:           entID,
				URL:          entryURL,
				Title:        entTitle,
				Artist:       owner,
				DurationSec:  entDur,
				ThumbnailURL: validateThumbnailURL(ent.Thumbnail),
			})
		}
	}

	entryCount := len(entries)
	if entryCount == 0 && len(parsed.Entries) > 0 {
		entryCount = len(parsed.Entries)
	}
	if entryCount == 0 && parsed.PlaylistCount > 0 {
		entryCount = parsed.PlaylistCount
	}
	if !isPlaylist {
		entryCount = 1
	}

	title := cleanMetaText(firstNonEmpty(parsed.Track, parsed.Title), 200)
	artist := cleanMetaText(firstNonEmpty(parsed.Channel, parsed.Uploader, parsed.Artist, parsed.Creator), 160)
	album := cleanMetaText(parsed.Album, 160)
	albumArtist := cleanMetaText(parsed.AlbumArtist, 160)
	if isPlaylist {
		singleOwner := ""
		if len(uploaders) == 1 {
			singleOwner = firstOwner
		}
		// Never leak a playlist owner or first uploader as a synced per-track artist.
		artist = singleOwner
		album, albumArtist = resolvePlaylistAlbumMeta(firstNonEmpty(album, title), firstNonEmpty(albumArtist, singleOwner), "", audioMeta{})
	} else if albumArtist == "" {
		albumArtist = artist
	}
	genre := cleanMetaText(parsed.Genre, 80)
	if genre == "" && len(parsed.Genres) > 0 {
		genre = cleanMetaText(parsed.Genres[0], 80)
	}
	year := 0
	if parsed.ReleaseYear >= 1900 && parsed.ReleaseYear <= 2100 {
		year = parsed.ReleaseYear
	} else {
		year = parseYear(firstNonEmpty(parsed.ReleaseDate, parsed.UploadDate))
	}

	durationSec := int(parsed.Duration + 0.5)
	if durationSec < 0 {
		durationSec = 0
	}
	thumb := validateThumbnailURL(parsed.Thumbnail)
	if thumb == "" && len(entries) > 0 {
		thumb = entries[0].ThumbnailURL
	}

	return &ports.YouTubeProbeResult{
		Title:        title,
		Artist:       artist,
		Album:        album,
		AlbumArtist:  albumArtist,
		Genre:        genre,
		Year:         year,
		DurationSec:  durationSec,
		ThumbnailURL: thumb,
		IsPlaylist:   isPlaylist,
		EntryCount:   entryCount,
		Entries:      entries,
	}, nil
}

// dirCommandRunner is an optional extension implemented by execCommandRunner
// so subprocesses never inherit a read-only working directory like /app.
type dirCommandRunner interface {
	OutputInDir(ctx context.Context, dir, name string, args ...string) ([]byte, error)
	StreamInDir(ctx context.Context, dir, name string, args []string, onLine func(string)) error
}

func runOutputInDir(ctx context.Context, runner CommandRunner, dir, name string, args ...string) ([]byte, error) {
	if dr, ok := runner.(dirCommandRunner); ok {
		return dr.OutputInDir(ctx, dir, name, args...)
	}
	return runner.Output(ctx, name, args...)
}

func runStreamInDir(ctx context.Context, runner CommandRunner, dir, name string, args []string, onLine func(string)) error {
	if dr, ok := runner.(dirCommandRunner); ok {
		return dr.StreamInDir(ctx, dir, name, args, onLine)
	}
	return runner.Stream(ctx, name, args, onLine)
}
