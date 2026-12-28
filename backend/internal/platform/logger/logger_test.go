package logger

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"strings"
	"testing"
)

func TestNewRedactsSensitiveKeys(t *testing.T) {
	var buf bytes.Buffer
	log := New(&buf, slog.LevelInfo)

	log.Info("request",
		slog.String("Authorization", "Bearer top-secret"),
		slog.String("Cookie", "__Host-mypop_session=abc123"),
		slog.String("password", "pw123"),
		slog.String("token", "tok999"),
		slog.String("t", "md5tok"),
		slog.String("s", "salt"),
		slog.String("p", "plain"),
		slog.String("u", "svc"),
		slog.String("request_id", "req-1"),
	)

	out := buf.String()
	for _, secret := range []string{"top-secret", "abc123", "pw123", "tok999", "md5tok", "salt", "plain", "svc"} {
		if strings.Contains(out, secret) {
			t.Fatalf("log leaked sensitive value %q: %s", secret, out)
		}
	}

	var parsed map[string]any
	if err := json.Unmarshal(buf.Bytes(), &parsed); err != nil {
		t.Fatalf("invalid json log: %v", err)
	}
	if parsed["request_id"] != "req-1" {
		t.Fatalf("expected request_id preserved, got %v", parsed["request_id"])
	}
	if parsed["Authorization"] != redactedValue {
		t.Fatalf("expected Authorization redacted, got %v", parsed["Authorization"])
	}
}
