package ports

import (
	"context"
	"io"
	"net/http"
)

// MediaCatalogPort stays minimal in BaseCore (ADR-0003 / ARCH-009).
// Full catalog methods are added alongside the Catalog phase.
type MediaCatalogPort interface {
	Ping(ctx context.Context) error
}

// StreamRequest encapsulates a validated upstream audio stream request.
// Format defaults to "raw" in BaseCore (ADR-0010 / ARCH-008) while staying
// extensible for opt-in transcoding parameters in later phases.
type StreamRequest struct {
	TrackID    string
	Method     string
	Range      string
	IfRange    string
	Format     string
	MaxBitRate int
}

// StreamResponse wraps the upstream HTTP stream response. Caller MUST close Body.
type StreamResponse struct {
	StatusCode int
	Headers    http.Header
	Body       io.ReadCloser
}

// MediaStreamPort defines the backend-controlled streaming boundary (ADR-0010).
type MediaStreamPort interface {
	OpenStream(ctx context.Context, req StreamRequest) (*StreamResponse, error)
}
