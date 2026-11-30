package timeline

import (
	"bytes"
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	"server/internal/domain/asset"
	"server/internal/domain/record"
)

// DecodePayload validates required fields and unmarshals payload.
func DecodePayload(raw json.RawMessage, dst any, required ...string) error {
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil || fields == nil || len(fields) < len(required) {
		return fmt.Errorf("invalid operation payload")
	}
	for _, k := range required {
		if v, ok := fields[k]; !ok || string(v) == "null" {
			return fmt.Errorf("missing payload field %s", k)
		}
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	return decoder.Decode(dst)
}

func applyRelink(t Timeline, assets map[string]asset.Asset, mediaID, replacementID string) (Timeline, error) {
	source, ok := assets[mediaID]
	target, exists := assets[replacementID]
	if !ok || !exists || source.Kind != target.Kind || target.Frames < source.Frames || mediaID == replacementID {
		return t, fmt.Errorf("choose a new source of the same type and at least the original duration")
	}

	next := t
	next.Clips = slices.Clone(t.Clips)
	for i := range next.Clips {
		if next.Clips[i].MediaID == mediaID {
			next.Clips[i].MediaID = replacementID
		}
	}
	return next, nil
}

func isTrackLocked(t Timeline, trackID string) bool {
	for _, tr := range t.Tracks {
		if tr.ID == trackID {
			return tr.Locked
		}
	}
	return false
}

func applyClipEdit(t Timeline, opType string, p opParams) (Timeline, error) {
	i := slices.IndexFunc(t.Clips, func(c Clip) bool { return c.ID == p.ClipID })
	if i < 0 {
		return t, fmt.Errorf("clip is not on the timeline")
	}
	if isTrackLocked(t, t.Clips[i].TrackID) {
		return t, fmt.Errorf("track is locked")
	}

	next := t
	next.Clips = slices.Clone(t.Clips)
	c := &next.Clips[i]

	switch opType {
	case "move":
		if isTrackLocked(t, p.TrackID) {
			return t, fmt.Errorf("target track is locked")
		}
		c.At = p.At
		c.TrackID = p.TrackID

	case "trim":
		c.At = p.At
		c.Offset = p.Offset
		c.Length = p.Length

	case "volume":
		c.Volume = p.Volume

	case "clip-style":
		c.FadeIn = p.FadeIn
		c.FadeOut = p.FadeOut
		c.Opacity = p.Opacity
		c.Scale = p.Scale
		c.X = p.X
		c.Y = p.Y
		c.Speed = p.Speed
		c.Rotation = p.Rotation
		c.Crop = p.Crop
		c.FitMode = p.FitMode
		c.Color = p.Color
		c.Text = p.Text
		c.Keyframes = p.Keyframes
		c.TransitionIn = p.TransitionIn
		c.TransitionOut = p.TransitionOut

	case "delete":
		next.Clips = slices.Delete(next.Clips, i, i+1)

	case "ripple-delete":
		deleted := *c
		next.Clips = slices.Delete(next.Clips, i, i+1)
		for idx := range next.Clips {
			if next.Clips[idx].TrackID == deleted.TrackID && next.Clips[idx].At > deleted.At {
				next.Clips[idx].At -= deleted.Length
			}
		}

	case "split":
		if p.Frame <= c.At || p.Frame >= c.At+c.Length {
			return t, fmt.Errorf("move the playhead inside the clip to split it")
		}
		left := p.Frame - c.At
		right := *c
		right.ID = p.RightID
		right.At = p.Frame
		right.Offset = c.Offset + left
		right.Length = c.Length - left

		c.Length = left
		next.Clips = slices.Insert(next.Clips, i+1, right)

	case "merge":
		j := slices.IndexFunc(next.Clips, func(cl Clip) bool { return cl.ID == p.RightID })
		if j < 0 {
			return t, fmt.Errorf("right clip is not on the timeline")
		}
		right := next.Clips[j]
		if c.TrackID != right.TrackID || c.MediaID != right.MediaID || c.At+c.Length != right.At || c.Offset+c.Length != right.Offset {
			return t, fmt.Errorf("clips cannot be merged: not contiguous from the same source")
		}
		c.Length += right.Length
		next.Clips = slices.Delete(next.Clips, j, j+1)
	}

	return next, nil
}

// opParams holds unmarshaled operation parameters.
type opParams struct {
	Name          string                `json:"name"`
	TrackIDs      []string              `json:"trackIds"`
	Width         int                   `json:"width"`
	Height        int                   `json:"height"`
	Marker        *Marker               `json:"marker"`
	MarkerID      string                `json:"markerId"`
	TrackID       string                `json:"trackId"`
	Kind          string                `json:"kind"`
	Muted         bool                  `json:"muted"`
	Locked        bool                  `json:"locked"`
	ClipID        string                `json:"clipId"`
	Clip          *Clip                 `json:"clip"`
	At            int                   `json:"at"`
	Offset        int                   `json:"offset"`
	Length        int                   `json:"length"`
	Volume        float64               `json:"volume"`
	FadeIn        int                   `json:"fadeIn"`
	FadeOut       int                   `json:"fadeOut"`
	Opacity       *float64              `json:"opacity"`
	Scale         float64               `json:"scale"`
	X             int                   `json:"x"`
	Y             int                   `json:"y"`
	Speed         float64               `json:"speed"`
	Rotation      float64               `json:"rotation"`
	Crop          *CropRect             `json:"crop"`
	FitMode       string                `json:"fitMode"`
	Color         *ColorGrade           `json:"color"`
	Text          *TextOverlay          `json:"text"`
	Keyframes     map[string][]Keyframe `json:"keyframes"`
	TransitionIn  *Transition           `json:"transitionIn"`
	TransitionOut *Transition           `json:"transitionOut"`
	Frame         int                   `json:"frame"`
	RightID       string                `json:"rightId"`
	MediaID       string                `json:"mediaId"`
	ReplacementID string                `json:"replacementId"`
}

// requiredFields maps operation types to mandatory JSON keys.
var requiredFields = map[string][]string{
	"reset":          {},
	"rename":         {"name"},
	"canvas-size":    {"width", "height"},
	"add-marker":     {"marker"},
	"delete-marker":  {"markerId"},
	"add-track":      {"trackId"},
	"delete-track":   {"trackId"},
	"track-state":    {"trackId"},
	"rename-track":   {"trackId", "name"},
	"reorder-tracks": {"trackIds"},
	"add":            {"clip"},
	"ripple-restore": {"clip"},
	"move":           {"clipId", "trackId", "at"},
	"trim":           {"clipId", "at", "offset", "length"},
	"split":          {"clipId", "frame", "rightId"},
	"merge":          {"clipId", "rightId"},
	"delete":         {"clipId"},
	"ripple-delete":  {"clipId"},
	"volume":         {"clipId", "volume"},
	"clip-style":     {"clipId"},
	"relink":         {"mediaId", "replacementId"},
}

func dispatch(t Timeline, assets map[string]asset.Asset, opType string, raw json.RawMessage, p opParams) (Timeline, error) {
	switch opType {
	case "reset":
		return Empty(), nil

	case "rename":
		next := t
		next.Name = strings.TrimSpace(p.Name)
		return next, nil

	case "canvas-size":
		next := t
		next.Width = p.Width
		next.Height = p.Height
		return next, nil

	case "add-marker":
		if p.Marker == nil || p.Marker.ID == "" {
			return t, fmt.Errorf("invalid marker")
		}
		next := t
		next.Markers = append(slices.Clone(t.Markers), *p.Marker)
		return next, nil

	case "delete-marker":
		next := t
		next.Markers = slices.DeleteFunc(slices.Clone(t.Markers), func(m Marker) bool {
			return m.ID == p.MarkerID
		})
		return next, nil

	case "add-track":
		kind := p.Kind
		if kind != "audio" && kind != "subtitle" {
			kind = "video"
		}
		tracks := slices.Clone(t.Tracks)
		newTrack := Track{ID: p.TrackID, Kind: kind}
		if kind == "video" {
			// Keep video tracks grouped above audio tracks.
			insertAt := 0
			for i, tr := range tracks {
				if tr.Kind == "video" {
					insertAt = i + 1
				}
			}
			tracks = slices.Insert(tracks, insertAt, newTrack)
		} else {
			tracks = append(tracks, newTrack)
		}
		next := t
		next.Tracks = tracks
		return next, nil

	case "delete-track":
		if len(t.Tracks) <= 1 {
			return t, fmt.Errorf("cannot delete the only remaining track")
		}
		var found bool
		for _, tr := range t.Tracks {
			if tr.ID == p.TrackID {
				found = true
				break
			}
		}
		if !found {
			return t, fmt.Errorf("track not found: %s", p.TrackID)
		}
		next := t
		next.Tracks = slices.DeleteFunc(slices.Clone(t.Tracks), func(tr Track) bool {
			return tr.ID == p.TrackID
		})
		next.Clips = slices.DeleteFunc(slices.Clone(t.Clips), func(c Clip) bool {
			return c.TrackID == p.TrackID
		})
		return next, nil

	case "track-state":
		tracks := slices.Clone(t.Tracks)
		var found bool
		for idx := range tracks {
			if tracks[idx].ID == p.TrackID {
				tracks[idx].Muted = p.Muted
				tracks[idx].Locked = p.Locked
				found = true
				break
			}
		}
		if !found {
			return t, fmt.Errorf("track not found: %s", p.TrackID)
		}
		next := t
		next.Tracks = tracks
		return next, nil

	case "rename-track":
		tracks := slices.Clone(t.Tracks)
		var found bool
		for idx := range tracks {
			if tracks[idx].ID == p.TrackID {
				tracks[idx].Name = strings.TrimSpace(p.Name)
				found = true
				break
			}
		}
		if !found {
			return t, fmt.Errorf("track not found: %s", p.TrackID)
		}
		next := t
		next.Tracks = tracks
		return next, nil

	case "reorder-tracks":
		if len(p.TrackIDs) != len(t.Tracks) {
			return t, fmt.Errorf("trackIds must include all existing tracks")
		}
		byID := make(map[string]Track, len(t.Tracks))
		for _, tr := range t.Tracks {
			byID[tr.ID] = tr
		}
		reordered := make([]Track, 0, len(t.Tracks))
		seen := make(map[string]bool, len(t.Tracks))
		for _, id := range p.TrackIDs {
			tr, ok := byID[id]
			if !ok || seen[id] {
				return t, fmt.Errorf("invalid track order")
			}
			seen[id] = true
			reordered = append(reordered, tr)
		}
		next := t
		next.Tracks = reordered
		return next, nil

	case "add":
		var wrapper map[string]json.RawMessage
		_ = json.Unmarshal(raw, &wrapper)
		if err := DecodePayload(wrapper["clip"], p.Clip, "id", "trackId", "at", "offset", "length", "volume"); err != nil {
			return t, err
		}
		if isTrackLocked(t, p.Clip.TrackID) {
			return t, fmt.Errorf("track is locked")
		}
		next := t
		next.Clips = append(slices.Clone(t.Clips), *p.Clip)
		return next, nil

	case "ripple-restore":
		var wrapper map[string]json.RawMessage
		_ = json.Unmarshal(raw, &wrapper)
		if err := DecodePayload(wrapper["clip"], p.Clip, "id", "trackId", "mediaId", "at", "offset", "length", "volume"); err != nil {
			return t, err
		}
		if isTrackLocked(t, p.Clip.TrackID) {
			return t, fmt.Errorf("track is locked")
		}
		next := t
		next.Clips = slices.Clone(t.Clips)
		for idx := range next.Clips {
			if next.Clips[idx].TrackID == p.Clip.TrackID && next.Clips[idx].At >= p.Clip.At {
				next.Clips[idx].At += p.Clip.Length
			}
		}
		next.Clips = append(next.Clips, *p.Clip)
		return next, nil

	case "relink":
		return applyRelink(t, assets, p.MediaID, p.ReplacementID)

	default:
		return applyClipEdit(t, opType, p)
	}
}

// Apply applies an operation record to the timeline.
func Apply(t Timeline, assets map[string]asset.Asset, op record.Record) (Timeline, error) {
	required, ok := requiredFields[op.Type]
	if !ok {
		return t, fmt.Errorf("unknown operation type: %s", op.Type)
	}

	var p opParams
	if err := DecodePayload(op.Payload, &p, required...); err != nil {
		return t, err
	}

	next, err := dispatch(t, assets, op.Type, op.Payload, p)
	if err != nil {
		return t, err
	}

	if err := Validate(next, assets); err != nil {
		return t, err
	}

	return next, nil
}

// ExtractClipID extracts targeted clip ID from an edit payload.
func ExtractClipID(e Edit) (string, bool) {
	switch e.Type {
	case "move", "trim", "split", "merge", "delete", "ripple-delete", "volume", "clip-style":
		var p struct {
			ClipID    string `json:"clipId"`
			ClipIDAlt string `json:"clip_id"`
		}
		if err := json.Unmarshal(e.Payload, &p); err == nil {
			if p.ClipID != "" {
				return p.ClipID, true
			}
			if p.ClipIDAlt != "" {
				return p.ClipIDAlt, true
			}
		}
	case "add":
		var p struct {
			Clip struct {
				ID string `json:"id"`
			} `json:"clip"`
		}
		if err := json.Unmarshal(e.Payload, &p); err == nil && p.Clip.ID != "" {
			return p.Clip.ID, true
		}
	}
	return "", false
}

// ExtractSplitRightID extracts the newly created right-hand clip ID from a split edit.
func ExtractSplitRightID(e Edit) (string, bool) {
	if e.Type != "split" {
		return "", false
	}
	var p struct {
		RightID string `json:"rightId"`
	}
	if err := json.Unmarshal(e.Payload, &p); err == nil && p.RightID != "" {
		return p.RightID, true
	}
	return "", false
}
