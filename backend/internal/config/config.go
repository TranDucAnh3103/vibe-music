package config

import (
	"errors"
	"fmt"
	"net/netip"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

// Config holds validated runtime settings for the MyPop-music server.
type Config struct {
	MusicSources         []MusicSource
	OxmailAddress        string
	OxmailUsername       string
	OxmailPassword       string
	OxmailFrom           string
	EmailCodeKey         string
	AppEnv               string
	HTTPAddr             string
	ShutdownTimeout      time.Duration
	StaticDir            string
	SQLitePath           string
	SQLiteMaxReadConns   int
	GonicBaseURL         string
	GonicUser            string
	GonicPassword        string
	TrustedProxies       []netip.Prefix
	AllowedOrigins       []string
	CookieSecure         bool
	SessionIdleTTL       time.Duration
	SessionAbsoluteTTL   time.Duration
	StreamMaxGlobal      int
	StreamMaxPerUser     int
	VPSStorageRoot       string
	MusicRootDir         string
	MusicImportDir       string
	BackupsDir           string
	StorageQuotaBytes    int64
	ImportMaxUploadBytes int64
}

// String redacts secret fields so Config can never leak credentials into logs.
func (c Config) String() string {
	return fmt.Sprintf("Config{AppEnv:%q HTTPAddr:%q SQLitePath:%q GonicBaseURL:%q GonicUser:%q GonicPassword:[REDACTED] CookieSecure:%t}",
		c.AppEnv, c.HTTPAddr, c.SQLitePath, c.GonicBaseURL, c.GonicUser, c.CookieSecure)
}

// Load reads configuration from environment variables (supporting *_FILE for secrets)
// and validates all security and operational invariants.
func Load(getenv func(string) string) (Config, error) {
	if getenv == nil {
		getenv = os.Getenv
	}

	cfg := Config{
		AppEnv:               defaultString(getenv("APP_ENV"), "development"),
		HTTPAddr:             defaultString(getenv("HTTP_ADDR"), ":8080"),
		StaticDir:            strings.TrimSpace(getenv("STATIC_DIR")),
		SQLitePath:           defaultString(getenv("SQLITE_PATH"), "./data/app.db"),
		SQLiteMaxReadConns:   4,
		GonicBaseURL:         strings.TrimRight(strings.TrimSpace(getenv("GONIC_BASE_URL")), "/"),
		GonicUser:            strings.TrimSpace(getenv("GONIC_USER")),
		CookieSecure:         true,
		SessionIdleTTL:       7 * 24 * time.Hour,
		SessionAbsoluteTTL:   30 * 24 * time.Hour,
		StreamMaxGlobal:      16,
		StreamMaxPerUser:     4,
		ShutdownTimeout:      10 * time.Second,
		VPSStorageRoot:       defaultString(getenv("VPS_STORAGE_ROOT"), "/srv/vibe-music"),
		MusicRootDir:         strings.TrimSpace(getenv("MUSIC_ROOT_DIR")),
		MusicImportDir:       strings.TrimSpace(getenv("MUSIC_IMPORT_DIR")),
		BackupsDir:           strings.TrimSpace(getenv("BACKUPS_DIR")),
		StorageQuotaBytes:    10 << 30, // 10 GiB default shared storage quota
		ImportMaxUploadBytes: 64 << 20,
	}

	var err error
	if v := strings.TrimSpace(getenv("SHUTDOWN_TIMEOUT")); v != "" {
		cfg.ShutdownTimeout, err = time.ParseDuration(v)
		if err != nil {
			return Config{}, fmt.Errorf("invalid SHUTDOWN_TIMEOUT: %w", err)
		}
	}
	if v := strings.TrimSpace(getenv("SQLITE_MAX_READ_CONNS")); v != "" {
		cfg.SQLiteMaxReadConns, err = strconv.Atoi(v)
		if err != nil {
			return Config{}, fmt.Errorf("invalid SQLITE_MAX_READ_CONNS: %w", err)
		}
	}
	if v := strings.TrimSpace(getenv("COOKIE_SECURE")); v != "" {
		cfg.CookieSecure, err = strconv.ParseBool(v)
		if err != nil {
			return Config{}, fmt.Errorf("invalid COOKIE_SECURE: %w", err)
		}
	}
	if v := strings.TrimSpace(getenv("SESSION_IDLE_TTL")); v != "" {
		cfg.SessionIdleTTL, err = time.ParseDuration(v)
		if err != nil {
			return Config{}, fmt.Errorf("invalid SESSION_IDLE_TTL: %w", err)
		}
	}
	if v := strings.TrimSpace(getenv("SESSION_ABSOLUTE_TTL")); v != "" {
		cfg.SessionAbsoluteTTL, err = time.ParseDuration(v)
		if err != nil {
			return Config{}, fmt.Errorf("invalid SESSION_ABSOLUTE_TTL: %w", err)
		}
	}
	if v := strings.TrimSpace(getenv("STREAM_MAX_GLOBAL")); v != "" {
		cfg.StreamMaxGlobal, err = strconv.Atoi(v)
		if err != nil {
			return Config{}, fmt.Errorf("invalid STREAM_MAX_GLOBAL: %w", err)
		}
	}
	if v := strings.TrimSpace(getenv("STREAM_MAX_PER_USER")); v != "" {
		cfg.StreamMaxPerUser, err = strconv.Atoi(v)
		if err != nil {
			return Config{}, fmt.Errorf("invalid STREAM_MAX_PER_USER: %w", err)
		}
	}
	if v := strings.TrimSpace(getenv("STORAGE_QUOTA_BYTES")); v != "" {
		cfg.StorageQuotaBytes, err = strconv.ParseInt(v, 10, 64)
		if err != nil {
			return Config{}, fmt.Errorf("invalid STORAGE_QUOTA_BYTES: %w", err)
		}
	}
	if v := strings.TrimSpace(getenv("IMPORT_MAX_UPLOAD_BYTES")); v != "" {
		cfg.ImportMaxUploadBytes, err = strconv.ParseInt(v, 10, 64)
		if err != nil {
			return Config{}, fmt.Errorf("invalid IMPORT_MAX_UPLOAD_BYTES: %w", err)
		}
	}

	pw, err := loadSecret(getenv, "GONIC_PASSWORD", "GONIC_PASSWORD_FILE")
	if err != nil {
		return Config{}, err
	}
	cfg.MusicSources, err = loadMusicSources(strings.TrimSpace(getenv("GONIC_LIBRARIES_FILE")))
	if err != nil {
		return Config{}, err
	}
	cfg.GonicPassword = pw
	cfg.OxmailAddress = strings.TrimSpace(getenv("OXMAIL_SMTP_ADDRESS"))
	cfg.OxmailUsername = strings.TrimSpace(getenv("OXMAIL_SMTP_USERNAME"))
	cfg.OxmailFrom = strings.TrimSpace(getenv("OXMAIL_SMTP_FROM"))
	cfg.OxmailPassword, err = loadSecret(getenv, "OXMAIL_SMTP_PASSWORD", "OXMAIL_SMTP_PASSWORD_FILE")
	if err != nil {
		return Config{}, err
	}
	cfg.EmailCodeKey, err = loadSecret(getenv, "EMAIL_CODE_KEY", "EMAIL_CODE_KEY_FILE")
	if err != nil {
		return Config{}, err
	}

	if raw := strings.TrimSpace(getenv("TRUSTED_PROXIES")); raw != "" {
		for _, part := range strings.Split(raw, ",") {
			part = strings.TrimSpace(part)
			if part == "" {
				continue
			}
			pfx, parseErr := netip.ParsePrefix(part)
			if parseErr != nil {
				return Config{}, fmt.Errorf("invalid TRUSTED_PROXIES CIDR %q: %w", part, parseErr)
			}
			cfg.TrustedProxies = append(cfg.TrustedProxies, pfx)
		}
	}

	if raw := strings.TrimSpace(getenv("ALLOWED_ORIGINS")); raw != "" {
		for _, part := range strings.Split(raw, ",") {
			part = strings.TrimRight(strings.TrimSpace(part), "/")
			if part == "" {
				continue
			}
			cfg.AllowedOrigins = append(cfg.AllowedOrigins, part)
		}
	}

	if err := cfg.Validate(); err != nil {
		return Config{}, err
	}
	return cfg, nil
}

// Validate enforces fail-fast invariants without ever echoing secret values.
func (c Config) Validate() error {
	var errs []error

	switch c.AppEnv {
	case "development", "test", "production":
	default:
		errs = append(errs, fmt.Errorf("APP_ENV must be development, test, or production (got %q)", c.AppEnv))
	}

	if strings.TrimSpace(c.HTTPAddr) == "" {
		errs = append(errs, errors.New("HTTP_ADDR must not be empty"))
	}
	if c.ShutdownTimeout <= 0 {
		errs = append(errs, errors.New("SHUTDOWN_TIMEOUT must be > 0"))
	}
	if strings.TrimSpace(c.SQLitePath) == "" {
		errs = append(errs, errors.New("SQLITE_PATH must not be empty"))
	}
	if c.SQLiteMaxReadConns < 1 || c.SQLiteMaxReadConns > 32 {
		errs = append(errs, errors.New("SQLITE_MAX_READ_CONNS must be between 1 and 32"))
	}
	if c.AppEnv == "production" && !c.CookieSecure {
		errs = append(errs, errors.New("COOKIE_SECURE must be true when APP_ENV=production"))
	}
	if c.SessionIdleTTL <= 0 || c.SessionAbsoluteTTL <= 0 {
		errs = append(errs, errors.New("session TTLs must be > 0"))
	}
	if c.SessionIdleTTL > c.SessionAbsoluteTTL {
		errs = append(errs, errors.New("SESSION_IDLE_TTL must not exceed SESSION_ABSOLUTE_TTL"))
	}
	if c.StreamMaxGlobal < 1 || c.StreamMaxPerUser < 1 {
		errs = append(errs, errors.New("STREAM_MAX_GLOBAL and STREAM_MAX_PER_USER must be >= 1"))
	}
	if c.StreamMaxPerUser > c.StreamMaxGlobal {
		errs = append(errs, errors.New("STREAM_MAX_PER_USER must not exceed STREAM_MAX_GLOBAL"))
	}
	if c.StorageQuotaBytes < (1<<30) || c.StorageQuotaBytes > (10<<40) {
		errs = append(errs, errors.New("STORAGE_QUOTA_BYTES must be between 1 GiB and 10 TiB"))
	}
	if root := strings.TrimSpace(c.VPSStorageRoot); root != "" {
		if !strings.HasPrefix(root, "/") || strings.Contains(root, "..") || strings.ContainsAny(root, "\r\n\t") {
			errs = append(errs, errors.New("VPS_STORAGE_ROOT must be an absolute Unix path without '..'"))
		}
	}
	if c.ImportMaxUploadBytes > 0 && (c.ImportMaxUploadBytes < (1<<20) || c.ImportMaxUploadBytes > (256<<20)) {
		errs = append(errs, errors.New("IMPORT_MAX_UPLOAD_BYTES must be between 1 MiB and 256 MiB"))
	}

	if c.GonicBaseURL != "" {
		u, err := url.Parse(c.GonicBaseURL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			errs = append(errs, errors.New("GONIC_BASE_URL must be a valid http or https URL"))
		}
		if u != nil && u.RawQuery != "" {
			errs = append(errs, errors.New("GONIC_BASE_URL must not contain query parameters"))
		}
	}

	if c.AppEnv == "production" {
		if c.GonicBaseURL == "" {
			errs = append(errs, errors.New("GONIC_BASE_URL is required when APP_ENV=production"))
		}
		if c.GonicUser == "" || c.GonicPassword == "" {
			errs = append(errs, errors.New("GONIC_USER and GONIC_PASSWORD(_FILE) are required when APP_ENV=production"))
		}
	}

	for _, orig := range c.AllowedOrigins {
		u, err := url.Parse(orig)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			errs = append(errs, fmt.Errorf("invalid ALLOWED_ORIGINS entry %q", orig))
		}
	}

	return errors.Join(errs...)
}

// GonicEnabled reports whether Gonic integration is configured.
func (c Config) GonicEnabled() bool {
	return c.GonicBaseURL != "" && c.GonicUser != "" && c.GonicPassword != ""
}

func loadSecret(getenv func(string) string, valKey, fileKey string) (string, error) {
	if filePath := strings.TrimSpace(getenv(fileKey)); filePath != "" {
		data, err := os.ReadFile(filePath)
		if err != nil {
			return "", fmt.Errorf("failed to read %s: %w", fileKey, err)
		}
		return strings.TrimSpace(string(data)), nil
	}
	return getenv(valKey), nil
}

func defaultString(val, fallback string) string {
	val = strings.TrimSpace(val)
	if val == "" {
		return fallback
	}
	return val
}
