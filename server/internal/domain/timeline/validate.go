package timeline

import (
	"fmt"
	"math"
	"sort"
	"unicode/utf8"

	"server/internal/domain/asset"
)

// Validate checks all structural and semantic invariants of a timeline:
// 1. Project name length <= 80 runes.
// 2. Track IDs are unique and non-empty; track kinds are "video" or "audio".
// 3. Each clip references a valid registered asset.
// 4. Clip IDs are unique and non-empty.
// 5. Clip media kind matches the assigned track kind ("image" behaves as "video").
// 6. Clip bounds: At and Offset are >= 0, Length >= 1, stays within MaxFrames and source Frames.
// 7. Volume is between 0.0 and 1.0 (not NaN).
// 8. Clips on the same track do not overlap.
func Validate(t Timeline, assets map[string]asset.Asset) error {
	if t.Name == "" || utf8.RuneCountInString(t.Name) > 80 {
		return fmt.Errorf("enter a project name of up to 80 characters")
	}

	if (t.Width != 0 && (t.Width < 128 || t.Width > 7680)) || (t.Height != 0 && (t.Height < 128 || t.Height > 7680)) {
		return fmt.Errorf("invalid canvas dimensions")
	}

	tracks := make(map[string]string, len(t.Tracks))
	for _, tr := range t.Tracks {
		if tr.ID == "" || tracks[tr.ID] != "" || (tr.Kind != "video" && tr.Kind != "audio" && tr.Kind != "subtitle") {
			return fmt.Errorf("invalid or duplicate track")
		}
		tracks[tr.ID] = tr.Kind
	}

	ids := make(map[string]bool, len(t.Clips))
	lanes := make(map[string][]Clip, len(t.Tracks))

	for _, c := range t.Clips {
		if c.ID == "" || ids[c.ID] {
			return fmt.Errorf("invalid or duplicate clip ID")
		}
		ids[c.ID] = true

		trackType := tracks[c.TrackID]
		isVirtual := c.Kind == "text" || c.Kind == "subtitle"
		if isVirtual {
			if (c.Kind == "text" && trackType != "video") || (c.Kind == "subtitle" && trackType != "subtitle" && trackType != "video") {
				return fmt.Errorf("track does not match the overlay type")
			}
			if c.At < 0 || c.At >= MaxFrames || c.Length < 1 || c.Length > MaxFrames-c.At {
				return fmt.Errorf("edit exceeds timeline limits")
			}
		} else {
			a, ok := assets[c.MediaID]
			if !ok {
				return fmt.Errorf("asset is not registered")
			}

			kind := a.Kind
			if kind == "image" {
				kind = "video"
			}

			if trackType != kind && !(a.Kind == "video" && trackType == "audio") {
				return fmt.Errorf("track does not match the media type")
			}

			if c.At < 0 || c.At >= MaxFrames ||
				c.Offset < 0 || c.Offset >= a.Frames ||
				c.Length < 1 ||
				c.Length > MaxFrames-c.At ||
				c.Length > a.Frames-c.Offset {
				return fmt.Errorf("edit exceeds the source or timeline limits")
			}
		}

		if math.IsNaN(c.Volume) || c.Volume < 0 || c.Volume > 1 {
			return fmt.Errorf("volume must be between 0%% and 100%%")
		}
		if c.FadeIn < 0 || c.FadeOut < 0 {
			return fmt.Errorf("fade durations must be non-negative")
		}
		if c.Opacity != nil && (math.IsNaN(*c.Opacity) || *c.Opacity < 0 || *c.Opacity > 1) {
			return fmt.Errorf("opacity must be between 0 and 1")
		}
		if c.Scale != 0 && (math.IsNaN(c.Scale) || c.Scale < 0.1 || c.Scale > 4.0) {
			return fmt.Errorf("scale must be between 0.1 and 4.0")
		}
		if c.Speed != 0 && (math.IsNaN(c.Speed) || c.Speed < 0.25 || c.Speed > 4.0) {
			return fmt.Errorf("speed must be between 0.25 and 4.0")
		}
		if math.IsNaN(c.Rotation) || c.Rotation < -360 || c.Rotation > 360 {
			return fmt.Errorf("rotation must be between -360 and 360 degrees")
		}
		if c.Crop != nil {
			if c.Crop.Top < 0 || c.Crop.Right < 0 || c.Crop.Bottom < 0 || c.Crop.Left < 0 ||
				c.Crop.Left+c.Crop.Right >= 0.95 || c.Crop.Top+c.Crop.Bottom >= 0.95 {
				return fmt.Errorf("invalid crop bounds")
			}
		}

		lanes[c.TrackID] = append(lanes[c.TrackID], c)
	}

	// Verify no two clips on the same track overlap
	for _, tr := range t.Tracks {
		lane := lanes[tr.ID]
		if len(lane) <= 1 {
			continue
		}
		sort.Slice(lane, func(i, j int) bool { return lane[i].At < lane[j].At })
		for i := 1; i < len(lane); i++ {
			if lane[i].At < lane[i-1].At+lane[i-1].Length {
				return fmt.Errorf("clips on the same track cannot overlap")
			}
		}
	}

	markerIDs := make(map[string]bool, len(t.Markers))
	for _, m := range t.Markers {
		if m.ID == "" || markerIDs[m.ID] || m.Frame < 0 || m.Frame >= MaxFrames {
			return fmt.Errorf("invalid timeline marker")
		}
		markerIDs[m.ID] = true
	}

	return nil
}
