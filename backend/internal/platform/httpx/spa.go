package httpx

import (
	"errors"
	"io/fs"
	"net/http"
	"os"
	"path"
	"strings"
)

var spaReservedPrefixes = []string{
	"/api/",
	"/healthz",
	"/readyz",
	"/metrics",
}

// SPAHandler serves a built Vite SPA from staticDir using os.DirFS (G-005).
// Guardrails (ADR-0002 / ADR-0006):
//   - Never falls back /api/*, /healthz, /readyz, /metrics, or missing files with extensions.
//   - index.html, sw.js, manifest.webmanifest => Cache-Control: no-cache.
//   - /assets/* (hashed static files)         => Cache-Control: public, max-age=31536000, immutable.
func SPAHandler(staticDir string) http.Handler {
	dirFS := os.DirFS(staticDir)
	fileServer := http.FileServer(http.FS(dirFS))

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "route not found")
			return
		}

		cleanPath := path.Clean("/" + r.URL.Path)
		for _, prefix := range spaReservedPrefixes {
			if cleanPath == strings.TrimSuffix(prefix, "/") || strings.HasPrefix(cleanPath, prefix) {
				WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "route not found")
				return
			}
		}

		rel := strings.TrimPrefix(cleanPath, "/")
		if rel == "" {
			rel = "index.html"
		}

		info, err := fs.Stat(dirFS, rel)
		if err == nil && !info.IsDir() {
			setStaticCacheHeader(w, cleanPath)
			fileServer.ServeHTTP(w, r)
			return
		}
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to read static asset")
			return
		}

		// Missing file with an explicit extension (e.g. /assets/missing.js) MUST return 404.
		if path.Ext(cleanPath) != "" {
			WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "asset not found")
			return
		}

		// Extensionless app route falls back to index.html.
		setStaticCacheHeader(w, "/index.html")
		r2 := r.Clone(r.Context())
		r2.URL.Path = "/"
		fileServer.ServeHTTP(w, r2)
	})
}

func setStaticCacheHeader(w http.ResponseWriter, cleanPath string) {
	if cleanPath == "/manifest.webmanifest" {
		// Distroless / minimal OS images lack a .webmanifest MIME entry.
		w.Header().Set("Content-Type", "application/manifest+json; charset=utf-8")
	}
	switch {
	case cleanPath == "/" || cleanPath == "/index.html" || cleanPath == "/sw.js" || cleanPath == "/manifest.webmanifest":
		w.Header().Set("Cache-Control", "no-cache")
	case strings.HasPrefix(cleanPath, "/assets/"):
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	default:
		w.Header().Set("Cache-Control", "public, max-age=3600")
	}
}
