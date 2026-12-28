package logger

import (
	"io"
	"log/slog"
	"os"
	"strings"
)

const redactedValue = "[REDACTED]"

var redactedKeys = map[string]struct{}{
	"authorization": {},
	"cookie":        {},
	"set-cookie":    {},
	"password":      {},
	"token":         {},
	"secret":        {},
	"csrf":          {},
	"x-csrf-token":  {},
	"u":             {},
	"t":             {},
	"s":             {},
	"p":             {},
}

// New returns a JSON slog.Logger writing to w (defaults to os.Stdout) that redacts
// known sensitive attribute keys case-insensitively.
func New(w io.Writer, level slog.Level) *slog.Logger {
	if w == nil {
		w = os.Stdout
	}
	opts := &slog.HandlerOptions{
		Level:       level,
		ReplaceAttr: replaceSensitiveAttr,
	}
	return slog.New(slog.NewJSONHandler(w, opts))
}

func replaceSensitiveAttr(_ []string, a slog.Attr) slog.Attr {
	key := strings.ToLower(a.Key)
	if _, sensitive := redactedKeys[key]; sensitive {
		return slog.String(a.Key, redactedValue)
	}
	return a
}
