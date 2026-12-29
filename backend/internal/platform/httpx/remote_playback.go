package httpx

import (
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
)

type remoteDevice struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Track   string `json:"track"`
	Playing bool   `json:"playing"`
	session string
	user    string
	seen    time.Time
	pending remoteAction
}

type remoteAction struct {
	Command     string  `json:"command"`
	TrackID     string  `json:"track_id,omitempty"`
	PositionSec float64 `json:"position_sec"`
}

type RemotePlayback struct {
	mu      sync.Mutex
	devices map[string]remoteDevice
}

func (h *RemotePlayback) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	principal, ok := identity.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	id := r.PathValue("device")
	var req struct {
		Name    string `json:"name"`
		Track   string `json:"track"`
		Playing bool   `json:"playing"`
		remoteAction
	}
	if r.Method == http.MethodPost || r.Method == http.MethodPut {
		if err := decodeStrictJSON(r, &req); err != nil || len(req.Name) > 80 || len(req.Track) > 512 || len(id) != 36 {
			WriteError(w, r, http.StatusBadRequest, "INVALID_REMOTE", "invalid remote playback request")
			return
		}
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	now := time.Now()
	if h.devices == nil {
		h.devices = make(map[string]remoteDevice)
	}
	for key, device := range h.devices {
		if now.Sub(device.seen) > 25*time.Second {
			delete(h.devices, key)
		}
	}
	key := principal.UserID + ":" + id
	device, found := h.devices[key]
	switch r.Method {
	case http.MethodGet:
		devices := make([]remoteDevice, 0)
		for _, item := range h.devices {
			if item.user == principal.UserID {
				devices = append(devices, item)
			}
		}
		WriteJSON(w, http.StatusOK, map[string]any{"devices": devices})
	case http.MethodPut:
		if req.Name == "" || (found && device.session != principal.SessionID) || (!found && len(h.devices) >= 256) {
			WriteError(w, r, http.StatusConflict, "REMOTE_UNAVAILABLE", "device is unavailable")
			return
		}
		pending := device.pending
		h.devices[key] = remoteDevice{
			ID: id, Name: strings.TrimSpace(req.Name), Track: req.Track, Playing: req.Playing,
			session: principal.SessionID, user: principal.UserID, seen: now,
		}
		WriteJSON(w, http.StatusOK, pending)
	case http.MethodPost:
		if !found {
			WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "device is unavailable")
			return
		}
		switch req.Command {
		case "play", "pause", "previous", "next":
			device.pending = remoteAction{Command: req.Command}
		case "handoff":
			if req.TrackID == "" || req.TrackID != strings.TrimSpace(req.TrackID) ||
				len(req.TrackID) > 512 || req.PositionSec < 0 {
				WriteError(w, r, http.StatusBadRequest, "INVALID_REMOTE", "invalid track or playback position")
				return
			}
			device.pending = req.remoteAction
		default:
			WriteError(w, r, http.StatusBadRequest, "INVALID_REMOTE", "unknown playback action")
			return
		}
		h.devices[key] = device
		WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	case http.MethodDelete:
		if found && device.session == principal.SessionID {
			delete(h.devices, key)
		}
		WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	}
}
