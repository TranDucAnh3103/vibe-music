package httpx

import (
	"context"
	"errors"
	"slices"
	"sync"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/ports"
)

type trackLookup interface {
	GetTrack(context.Context, string) (*ports.Track, error)
}

// Filter confirmed misses without modifying user data. An unavailable catalog
// must not empty the user's history or favorites.
func availableSnapshots[T any](ctx context.Context, lookup trackLookup, entries []T, trackID func(T) string) []T {
	if lookup == nil || len(entries) == 0 {
		return entries
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	ids := make(map[string]bool)
	for _, entry := range entries {
		ids[trackID(entry)] = false
	}
	keys := make([]string, 0, len(ids))
	for id := range ids {
		keys = append(keys, id)
	}
	jobs := make(chan string)
	var wg sync.WaitGroup
	var mu sync.Mutex
	for range min(4, len(ids)) {
		wg.Go(func() {
			for id := range jobs {
				_, err := lookup.GetTrack(ctx, id)
				if errors.Is(err, ports.ErrNotFound) {
					mu.Lock()
					ids[id] = true
					mu.Unlock()
				}
			}
		})
	}
	// Use a separate ID list so workers never write to a map while it is iterated.
	closeInput := func() {
		defer close(jobs)
		for _, id := range keys {
			select {
			case jobs <- id:
			case <-ctx.Done():
				return
			}
		}
	}
	closeInput()
	wg.Wait()
	return slices.DeleteFunc(entries, func(entry T) bool { return ids[trackID(entry)] })
}
