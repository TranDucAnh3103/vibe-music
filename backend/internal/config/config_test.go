package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestLoadProductionRejectsInsecureCookie(t *testing.T) {
	env := map[string]string{
		"APP_ENV":        "production",
		"COOKIE_SECURE":  "false",
		"GONIC_BASE_URL": "http://gonic:4747",
		"GONIC_USER":     "svc",
		"GONIC_PASSWORD": "super-secret-value-123",
	}
	_, err := Load(func(k string) string { return env[k] })
	if err == nil {
		t.Fatal("expected error for COOKIE_SECURE=false in production")
	}
	if !strings.Contains(err.Error(), "COOKIE_SECURE") {
		t.Fatalf("expected COOKIE_SECURE error, got: %v", err)
	}
	if strings.Contains(err.Error(), "super-secret-value-123") {
		t.Fatalf("secret leaked in error message: %v", err)
	}
}

func TestLoadSecretFromFileAndRedactedString(t *testing.T) {
	dir := t.TempDir()
	pwFile := filepath.Join(dir, "gonic_pw")
	if err := os.WriteFile(pwFile, []byte("file-secret-xyz\n"), 0o600); err != nil {
		t.Fatalf("write secret file: %v", err)
	}
	env := map[string]string{
		"APP_ENV":             "production",
		"COOKIE_SECURE":       "true",
		"GONIC_BASE_URL":      "http://gonic:4747/",
		"GONIC_USER":          "mypop-service",
		"GONIC_PASSWORD_FILE": pwFile,
		"TRUSTED_PROXIES":     "127.0.0.1/32,10.0.0.0/8",
		"ALLOWED_ORIGINS":     "https://music.example.com/",
	}
	cfg, err := Load(func(k string) string { return env[k] })
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if cfg.GonicPassword != "file-secret-xyz" {
		t.Fatalf("expected trimmed secret from file, got %q", cfg.GonicPassword)
	}
	if strings.Contains(cfg.String(), "file-secret-xyz") {
		t.Fatalf("Config.String leaked secret: %s", cfg.String())
	}
	if cfg.GonicBaseURL != "http://gonic:4747" {
		t.Fatalf("expected trailing slash trimmed, got %q", cfg.GonicBaseURL)
	}
	if len(cfg.TrustedProxies) != 2 || len(cfg.AllowedOrigins) != 1 {
		t.Fatalf("unexpected parsed proxies/origins: %+v / %+v", cfg.TrustedProxies, cfg.AllowedOrigins)
	}
}

func TestLoadRejectsInvalidCIDRAndQueryInGonicURL(t *testing.T) {
	env := map[string]string{
		"APP_ENV":         "development",
		"TRUSTED_PROXIES": "not-a-cidr",
	}
	if _, err := Load(func(k string) string { return env[k] }); err == nil {
		t.Fatal("expected CIDR parse error")
	}

	env2 := map[string]string{
		"APP_ENV":        "development",
		"GONIC_BASE_URL": "http://gonic:4747?p=leak",
	}
	if _, err := Load(func(k string) string { return env2[k] }); err == nil {
		t.Fatal("expected error for query params in GONIC_BASE_URL")
	}
}
