package main

import (
	"encoding/json"
	"net/http"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin"
)

// Mattermost already stores, per channel member, when they last viewed the channel
// (ChannelMember.LastViewedAt), but the REST API hides that value for other users.
// This plugin hands it out for direct and group messages only, and only to members
// of that chat (GET /status), and pushes it live: the web app of the person who just
// viewed a chat calls /viewed and the stored value goes to everyone in it. Views from
// the mobile app (no plugins there) are picked up by the senders' periodic refresh.
type Plugin struct {
	plugin.MattermostPlugin
}

const eventViewed = "viewed" // reaches clients as custom_com.pharamila.readreceipts_viewed

func (p *Plugin) ServeHTTP(_ *plugin.Context, w http.ResponseWriter, r *http.Request) {
	userID := r.Header.Get("Mattermost-User-Id")
	if userID == "" {
		http.Error(w, "not logged in", http.StatusUnauthorized)
		return
	}
	switch r.URL.Path {
	case "/status":
		p.handleStatus(w, r, userID)
	case "/viewed":
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		p.handleViewed(w, r, userID)
	default:
		http.NotFound(w, r)
	}
}

// chatFor returns the channel if it is a direct or group message the user belongs to.
func (p *Plugin) chatFor(w http.ResponseWriter, channelID, userID string) *model.Channel {
	if !model.IsValidId(channelID) {
		http.Error(w, "bad request", http.StatusBadRequest)
		return nil
	}
	ch, appErr := p.API.GetChannel(channelID)
	if appErr != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return nil
	}
	if ch.Type != model.ChannelTypeDirect && ch.Type != model.ChannelTypeGroup {
		http.Error(w, "only direct and group messages", http.StatusBadRequest)
		return nil
	}
	if _, appErr := p.API.GetChannelMember(channelID, userID); appErr != nil {
		http.Error(w, "forbidden", http.StatusForbidden)
		return nil
	}
	return ch
}

func (p *Plugin) handleStatus(w http.ResponseWriter, r *http.Request, userID string) {
	channelID := r.URL.Query().Get("channel_id")
	if p.chatFor(w, channelID, userID) == nil {
		return
	}
	members, appErr := p.API.GetChannelMembers(channelID, 0, 200)
	if appErr != nil {
		http.Error(w, "failed", http.StatusInternalServerError)
		return
	}
	out := make(map[string]int64, len(members))
	for _, m := range members {
		out[m.UserId] = m.LastViewedAt
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(out)
}

func (p *Plugin) handleViewed(w http.ResponseWriter, r *http.Request, userID string) {
	var req struct {
		ChannelID string `json:"channel_id"`
		Since     int64  `json:"since"` // the viewer's local value; only used to wait for the DB to catch up
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	if p.chatFor(w, req.ChannelID, userID) == nil {
		return
	}

	// The value broadcast is always the one stored by Mattermost, never the client's.
	// The web app may call us a moment before its own "view channel" request has been
	// saved, so re-read briefly until the stored value has caught up.
	var lastViewed int64
	for i := 0; i < 6; i++ {
		member, appErr := p.API.GetChannelMember(req.ChannelID, userID)
		if appErr != nil {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		lastViewed = member.LastViewedAt
		if req.Since == 0 || lastViewed >= req.Since-2000 {
			break
		}
		time.Sleep(250 * time.Millisecond)
	}

	p.API.PublishWebSocketEvent(eventViewed, map[string]any{
		"channel_id":     req.ChannelID,
		"user_id":        userID,
		"last_viewed_at": lastViewed,
	}, &model.WebsocketBroadcast{ChannelId: req.ChannelID})

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]int64{"last_viewed_at": lastViewed})
}

func main() {
	plugin.ClientMain(&Plugin{})
}
