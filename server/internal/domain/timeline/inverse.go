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
