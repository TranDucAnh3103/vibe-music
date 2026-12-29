package httpx

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
)

func TestRemoteHandoffIsScopedAndConsumedOnce(t *testing.T) {
	handler := &RemotePlayback{}
	owner := identity.Principal{UserID: "listener", SessionID: "receiver"}
	sender := identity.Principal{UserID: owner.UserID, SessionID: "sender"}
	outsider := identity.Principal{UserID: "other", SessionID: "other-session"}
	request := func(method string, principal identity.Principal, body string, status int) remoteAction {
		t.Helper()
		r := httptest.NewRequestWithContext(context.Background(), method, "/api/v1/remote/device", strings.NewReader(body))
		r.SetPathValue("device", "713e9107-d973-4691-ad4b-e9eed08860de")
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r.WithContext(identity.WithPrincipal(r.Context(), principal)))
		if w.Code != status {
			t.Fatalf("%s: got %d, want %d (%s)", method, w.Code, status, w.Body.String())
		}
		var reply remoteAction
		if method == http.MethodPut && status == http.StatusOK {
			if err := json.Unmarshal(w.Body.Bytes(), &reply); err != nil {
				t.Fatal(err)
			}
		}
		return reply
	}
	const heartbeat = `{"name":"Second device","playing":false}`
	const handoff = `{"command":"handoff","track_id":"album-track","position_sec":42.5}`
	request(http.MethodPut, owner, heartbeat, http.StatusOK)
	request(http.MethodPost, outsider, handoff, http.StatusNotFound)
	request(http.MethodPost, sender, `{"command":"handoff","track_id":"album-track","position_sec":-1}`, http.StatusBadRequest)
	request(http.MethodPost, sender, handoff, http.StatusOK)
	request(http.MethodPut, sender, heartbeat, http.StatusConflict)
	want := remoteAction{Command: "handoff", TrackID: "album-track", PositionSec: 42.5}
	if got := request(http.MethodPut, owner, heartbeat, http.StatusOK); got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	if got := request(http.MethodPut, owner, heartbeat, http.StatusOK); got.Command != "" {
		t.Fatalf("command replayed: %+v", got)
	}
}
