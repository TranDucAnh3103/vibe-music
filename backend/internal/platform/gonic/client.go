package gonic

import (
	"context"
	"crypto/md5"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/config"
	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

const (
	subsonicAPIVersion = "1.16.1"
	subsonicClientName = "mypop-music"
)

// Client talks to an un-forked sentriz/gonic server via Subsonic v1.16.1 token+salt auth.
// Every outbound request passes through doSanitized so *url.Error NEVER leaks credentials.
type Client struct {
	baseURL    string
	musicRoot  string
	user       string
	password   string
	httpClient *http.Client
	performers performerCache
}

// NewClient constructs a hardened Gonic HTTP client.
// No global Client.Timeout is set so long-running audio streams are not killed;
// ResponseHeaderTimeout protects against hung upstream headers (ADR-0010).
func NewClient(cfg config.Config) *Client {
	transport := &http.Transport{
		Proxy:                 nil, // Never route internal Gonic traffic through ambient HTTP_PROXY
		MaxIdleConns:          32,
		MaxIdleConnsPerHost:   16,
		IdleConnTimeout:       90 * time.Second,
		ResponseHeaderTimeout: 10 * time.Second,
	}
	return &Client{
		baseURL:   strings.TrimRight(cfg.GonicBaseURL, "/"),
		musicRoot: strings.TrimSpace(cfg.MusicRootDir),
		user:      cfg.GonicUser,
		password:  cfg.GonicPassword,
		httpClient: &http.Client{
			Transport: transport,
			CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
	}
}

// Ping implements ports.MediaCatalogPort via Subsonic /rest/ping.
func (c *Client) Ping(ctx context.Context) error {
	endpoint, err := c.buildURL("/rest/ping", nil)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return sanitizeURLError(err)
	}
	resp, err := c.doSanitized(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("gonic ping returned status %d", resp.StatusCode)
	}

	var envelope struct {
		SubsonicResponse struct {
			Status string `json:"status"`
		} `json:"subsonic-response"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<16)).Decode(&envelope); err != nil {
		return fmt.Errorf("decode gonic ping response: %w", err)
	}
	if envelope.SubsonicResponse.Status != "ok" {
		return fmt.Errorf("gonic ping status %q", envelope.SubsonicResponse.Status)
	}
	return nil
}

// OpenStream implements ports.MediaStreamPort via Subsonic /rest/stream.
// Defaults Format to "raw" to prevent accidental ffmpeg transcode spikes (ADR-0010 / ARCH-008).
func (c *Client) OpenStream(ctx context.Context, req ports.StreamRequest) (*ports.StreamResponse, error) {
	if strings.TrimSpace(req.TrackID) == "" {
		return nil, errors.New("track id is required")
	}
	if c.musicRoot != "" {
		if _, err := c.GetTrack(ctx, req.TrackID); errors.Is(err, ports.ErrNotFound) {
			return nil, ports.ErrNotFound
		}
	}
	method := req.Method
	if method != http.MethodHead {
		method = http.MethodGet
	}
	format := strings.TrimSpace(req.Format)
	if format == "" {
		format = "raw"
	}

	q := url.Values{}
	q.Set("id", req.TrackID)
	q.Set("format", format)
	if req.MaxBitRate > 0 {
		q.Set("maxBitRate", strconv.Itoa(req.MaxBitRate))
	}

	endpoint, err := c.buildURL("/rest/stream", q)
	if err != nil {
		return nil, err
	}

	httpReq, err := http.NewRequestWithContext(ctx, method, endpoint, nil)
	if err != nil {
		return nil, sanitizeURLError(err)
	}
	if req.Range != "" {
		httpReq.Header.Set("Range", req.Range)
	}
	if req.IfRange != "" {
		httpReq.Header.Set("If-Range", req.IfRange)
	}

	//nolint:bodyclose // Caller takes ownership and closes StreamResponse.Body.
	resp, err := c.doSanitized(httpReq)
	if err != nil {
		return nil, err
	}
	return &ports.StreamResponse{
		StatusCode: resp.StatusCode,
		Headers:    resp.Header.Clone(),
		Body:       resp.Body,
	}, nil
}

// doSanitized executes req and strips RawQuery from any *url.Error so Subsonic
// query parameters (u, t, s, p) can never leak into error strings or logs (ARCH-005).
func (c *Client) doSanitized(req *http.Request) (*http.Response, error) {
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, sanitizeURLError(err)
	}
	return resp, nil
}

func (c *Client) buildURL(path string, extra url.Values) (string, error) {
	if c.baseURL == "" {
		return "", errors.New("gonic base URL not configured")
	}
	saltBytes := make([]byte, 8)
	if _, err := rand.Read(saltBytes); err != nil {
		return "", fmt.Errorf("generate subsonic salt: %w", err)
	}
	salt := hex.EncodeToString(saltBytes)
	tokenSum := md5.Sum([]byte(c.password + salt)) //nolint:gosec // Required by Subsonic v1.16.1 token+salt protocol.
	token := hex.EncodeToString(tokenSum[:])

	q := url.Values{}
	for k, vals := range extra {
		for _, v := range vals {
			q.Add(k, v)
		}
	}
	q.Set("u", c.user)
	q.Set("t", token)
	q.Set("s", salt)
	q.Set("v", subsonicAPIVersion)
	q.Set("c", subsonicClientName)
	q.Set("f", "json")

	return c.baseURL + path + "?" + q.Encode(), nil
}

func sanitizeURLError(err error) error {
	var urlErr *url.Error
	if errors.As(err, &urlErr) {
		var cleanURL string
		if parsed, parseErr := url.Parse(urlErr.URL); parseErr == nil {
			parsed.RawQuery = ""
			parsed.Fragment = ""
			cleanURL = parsed.String()
		} else {
			cleanURL = "[REDACTED_URL]"
		}
		return &url.Error{
			Op:  urlErr.Op,
			URL: cleanURL,
			Err: urlErr.Err,
		}
	}
	return err
}
