package timeline

import (
	"encoding/json"
	"fmt"
	"slices"

	"server/internal/domain/record"
)

// ComputeInverse derives the compensating operation that reverses row given the timeline state before row was applied.
func ComputeInverse(before Timeline, row record.Record) (Edit, error) {
	switch row.Type {
	case "move":
		var p struct {
			ClipID string `json:"clipId"`
		}
		if err := json.Unmarshal(row.Payload, &p); err != nil || p.ClipID == "" {
			return Edit{}, fmt.Errorf("invalid move payload for inverse")
		}
		c, ok := findClip(before, p.ClipID)
		if !ok {
			return Edit{}, fmt.Errorf("clip %s not found in prior timeline state", p.ClipID)
		}
		payload, _ := json.Marshal(map[string]any{
			"clipId":  c.ID,
			"trackId": c.TrackID,
			"at":      c.At,
		})
		return Edit{Type: "move", Payload: payload}, nil

	case "trim":
		var p struct {
			ClipID string `json:"clipId"`
		}
		if err := json.Unmarshal(row.Payload, &p); err != nil || p.ClipID == "" {
			return Edit{}, fmt.Errorf("invalid trim payload for inverse")
		}
		c, ok := findClip(before, p.ClipID)
		if !ok {
			return Edit{}, fmt.Errorf("clip %s not found in prior timeline state", p.ClipID)
		}
		payload, _ := json.Marshal(map[string]any{
			"clipId": c.ID,
			"at":     c.At,
			"offset": c.Offset,
			"length": c.Length,
		})
		return Edit{Type: "trim", Payload: payload}, nil

	case "volume":
		var p struct {
			ClipID string `json:"clipId"`
		}
		if err := json.Unmarshal(row.Payload, &p); err != nil || p.ClipID == "" {
			return Edit{}, fmt.Errorf("invalid volume payload for inverse")
		}
		c, ok := findClip(before, p.ClipID)
		if !ok {
			return Edit{}, fmt.Errorf("clip %s not found in prior timeline state", p.ClipID)
		}
		payload, _ := json.Marshal(map[string]any{
			"clipId": c.ID,
			"volume": c.Volume,
		})
		return Edit{Type: "volume", Payload: payload}, nil

	case "add":
		var p struct {
			Clip Clip `json:"clip"`
		}
		if err := json.Unmarshal(row.Payload, &p); err != nil || p.Clip.ID == "" {
			return Edit{}, fmt.Errorf("invalid add payload for inverse")
		}
		payload, _ := json.Marshal(map[string]any{
			"clipId": p.Clip.ID,
		})
		return Edit{Type: "delete", Payload: payload}, nil

	case "delete":
		var p struct {
			ClipID string `json:"clipId"`
		}
		if err := json.Unmarshal(row.Payload, &p); err != nil || p.ClipID == "" {
			return Edit{}, fmt.Errorf("invalid delete payload for inverse")
		}
		c, ok := findClip(before, p.ClipID)
		if !ok {
			return Edit{}, fmt.Errorf("clip %s not found in prior timeline state", p.ClipID)
		}
		payload, _ := json.Marshal(map[string]any{
			"clip": c,
		})
		return Edit{Type: "add", Payload: payload}, nil

	case "ripple-delete":
		var p struct {
			ClipID string `json:"clipId"`
		}
		if err := json.Unmarshal(row.Payload, &p); err != nil || p.ClipID == "" {
			return Edit{}, fmt.Errorf("invalid ripple-delete payload for inverse")
		}
		c, ok := findClip(before, p.ClipID)
		if !ok {
			return Edit{}, fmt.Errorf("clip %s not found in prior timeline state", p.ClipID)
		}
		payload, _ := json.Marshal(map[string]any{
			"clip": c,
		})
		return Edit{Type: "ripple-restore", Payload: payload}, nil

	case "ripple-restore":
		var p struct {
			Clip Clip `json:"clip"`
		}
		if err := json.Unmarshal(row.Payload, &p); err != nil || p.Clip.ID == "" {
			return Edit{}, fmt.Errorf("invalid ripple-restore payload for inverse")
		}
		payload, _ := json.Marshal(map[string]any{
			"clipId": p.Clip.ID,
		})
		return Edit{Type: "ripple-delete", Payload: payload}, nil

	case "clip-style":
		var p struct {
			ClipID string `json:"clipId"`
		}
		if err := json.Unmarshal(row.Payload, &p); err != nil || p.ClipID == "" {
			return Edit{}, fmt.Errorf("invalid clip-style payload for inverse")
		}
		c, ok := findClip(before, p.ClipID)
		if !ok {
			return Edit{}, fmt.Errorf("clip %s not found in prior timeline state", p.ClipID)
		}
		payload, _ := json.Marshal(map[string]any{
			"clipId":        c.ID,
			"fadeIn":        c.FadeIn,
			"fadeOut":       c.FadeOut,
			"opacity":       c.Opacity,
			"scale":         c.Scale,
			"x":             c.X,
			"y":             c.Y,
			"speed":         c.Speed,
			"rotation":      c.Rotation,
			"crop":          c.Crop,
			"fitMode":       c.FitMode,
			"color":         c.Color,
			"text":          c.Text,
			"keyframes":     c.Keyframes,
			"transitionIn":  c.TransitionIn,
			"transitionOut": c.TransitionOut,
		})
		return Edit{Type: "clip-style", Payload: payload}, nil

	case "track-state":
		var p struct {
			TrackID string `json:"trackId"`
		}
		if err := json.Unmarshal(row.Payload, &p); err != nil || p.TrackID == "" {
			return Edit{}, fmt.Errorf("invalid track-state payload for inverse")
		}
		idx := slices.IndexFunc(before.Tracks, func(tr Track) bool { return tr.ID == p.TrackID })
		if idx < 0 {
			return Edit{}, fmt.Errorf("track %s not found in prior timeline state", p.TrackID)
		}
		tr := before.Tracks[idx]
		payload, _ := json.Marshal(map[string]any{
			"trackId": tr.ID,
			"muted":   tr.Muted,
			"locked":  tr.Locked,
		})
		return Edit{Type: "track-state", Payload: payload}, nil

	case "rename-track":
		var p struct {
			TrackID string `json:"trackId"`
		}
		if err := json.Unmarshal(row.Payload, &p); err != nil || p.TrackID == "" {
			return Edit{}, fmt.Errorf("invalid rename-track payload for inverse")
		}
		idx := slices.IndexFunc(before.Tracks, func(tr Track) bool { return tr.ID == p.TrackID })
		if idx < 0 {
			return Edit{}, fmt.Errorf("track %s not found in prior timeline state", p.TrackID)
		}
		payload, _ := json.Marshal(map[string]any{
			"trackId": p.TrackID,
			"name":    before.Tracks[idx].Name,
		})
		return Edit{Type: "rename-track", Payload: payload}, nil

	case "reorder-tracks":
		ids := make([]string, len(before.Tracks))
		for i, tr := range before.Tracks {
			ids[i] = tr.ID
		}
		payload, _ := json.Marshal(map[string]any{
			"trackIds": ids,
		})
		return Edit{Type: "reorder-tracks", Payload: payload}, nil

	case "split":
		var p struct {
			ClipID  string `json:"clipId"`
			RightID string `json:"rightId"`
		}
		if err := json.Unmarshal(row.Payload, &p); err != nil || p.ClipID == "" || p.RightID == "" {
			return Edit{}, fmt.Errorf("invalid split payload for inverse")
		}
		payload, _ := json.Marshal(map[string]any{
			"clipId":  p.ClipID,
			"rightId": p.RightID,
		})
		return Edit{Type: "merge", Payload: payload}, nil

	case "merge":
		var p struct {
			ClipID  string `json:"clipId"`
			RightID string `json:"rightId"`
		}
		if err := json.Unmarshal(row.Payload, &p); err != nil || p.ClipID == "" || p.RightID == "" {
			return Edit{}, fmt.Errorf("invalid merge payload for inverse")
		}
		left, ok := findClip(before, p.ClipID)
		if !ok {
			return Edit{}, fmt.Errorf("left clip %s not found in prior timeline state", p.ClipID)
		}
		payload, _ := json.Marshal(map[string]any{
			"clipId":  p.ClipID,
			"frame":   left.At + left.Length,
			"rightId": p.RightID,
		})
		return Edit{Type: "split", Payload: payload}, nil

	case "rename":
		payload, _ := json.Marshal(map[string]any{
			"name": before.Name,
		})
		return Edit{Type: "rename", Payload: payload}, nil

	case "canvas-size":
		payload, _ := json.Marshal(map[string]any{
			"width":  before.Width,
			"height": before.Height,
		})
		return Edit{Type: "canvas-size", Payload: payload}, nil

	case "add-marker":
		var p struct {
			Marker Marker `json:"marker"`
		}
		if err := json.Unmarshal(row.Payload, &p); err != nil || p.Marker.ID == "" {
			return Edit{}, fmt.Errorf("invalid add-marker payload for inverse")
		}
		payload, _ := json.Marshal(map[string]any{
			"markerId": p.Marker.ID,
		})
		return Edit{Type: "delete-marker", Payload: payload}, nil

	case "delete-marker":
		var p struct {
			MarkerID string `json:"markerId"`
		}
		if err := json.Unmarshal(row.Payload, &p); err != nil || p.MarkerID == "" {
			return Edit{}, fmt.Errorf("invalid delete-marker payload for inverse")
		}
		idx := slices.IndexFunc(before.Markers, func(m Marker) bool { return m.ID == p.MarkerID })
		if idx < 0 {
			return Edit{}, fmt.Errorf("marker %s not found in prior timeline state", p.MarkerID)
		}
		payload, _ := json.Marshal(map[string]any{
			"marker": before.Markers[idx],
		})
		return Edit{Type: "add-marker", Payload: payload}, nil

	default:
		return Edit{}, fmt.Errorf("operation type %q cannot be inverted", row.Type)
	}
}

func findClip(t Timeline, clipID string) (Clip, bool) {
	idx := slices.IndexFunc(t.Clips, func(c Clip) bool { return c.ID == clipID })
	if idx < 0 {
		return Clip{}, false
	}
	return t.Clips[idx], true
}
