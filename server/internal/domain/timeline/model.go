package timeline

import "encoding/json"

// MaxFrames defines the maximum allowable timeline frame count (30 FPS * 60s * 60min = 1 hour).
const MaxFrames = 30 * 60 * 60

// Track represents an audio, video, or subtitle track lane on the timeline.
type Track struct {
	ID     string `json:"id"`
	Kind   string `json:"kind"` // "video", "audio", or "subtitle"
	Name   string `json:"name,omitempty"`
	Muted  bool   `json:"muted,omitempty"`
	Locked bool   `json:"locked,omitempty"`
}

// CropRect defines normalized edge crop ratios (0.0 to 0.45).
type CropRect struct {
	Top    float64 `json:"top,omitempty"`
	Right  float64 `json:"right,omitempty"`
	Bottom float64 `json:"bottom,omitempty"`
	Left   float64 `json:"left,omitempty"`
}

// ColorGrade defines per-clip color correction parameters.
type ColorGrade struct {
	Brightness float64 `json:"brightness,omitempty"` // -1.0 to 1.0
	Contrast   float64 `json:"contrast,omitempty"`   // 0.0 to 2.0 (0 = 1.0)
	Saturation float64 `json:"saturation,omitempty"` // 0.0 to 3.0 (0 = 1.0)
	Preset     string  `json:"preset,omitempty"`     // none, bw, warm, cool, vintage
}

// TextOverlay defines styling and content for virtual text/subtitle clips.
type TextOverlay struct {
	Text       string `json:"text"`
	FontFamily string `json:"fontFamily,omitempty"`
	FontSize   int    `json:"fontSize,omitempty"`
	Color      string `json:"color,omitempty"`
	BgColor    string `json:"bgColor,omitempty"`
	Align      string `json:"align,omitempty"` // left, center, right
	Bold       bool   `json:"bold,omitempty"`
}

// Keyframe defines an animated property value at a clip-local frame.
type Keyframe struct {
	Frame  int     `json:"frame"`
	Value  float64 `json:"value"`
	Easing string  `json:"easing,omitempty"` // linear, ease-in, ease-out, ease-in-out
}

// Transition defines an in/out transition effect on a clip.
type Transition struct {
	Type           string `json:"type"` // crossfade, fade-black, wipe-left, wipe-right, slide-left
	DurationFrames int    `json:"durationFrames"`
}

// Marker defines a named annotation pin on the timeline ruler.
type Marker struct {
	ID    string `json:"id"`
	Frame int    `json:"frame"`
	Label string `json:"label"`
	Color string `json:"color,omitempty"`
}

// Clip represents a media segment or virtual overlay placed on a specific track and timeline position.
type Clip struct {
	ID            string                `json:"id"`
	Kind          string                `json:"kind,omitempty"` // "", "media", "text", "subtitle"
	TrackID       string                `json:"trackId"`
	MediaID       string                `json:"mediaId"`
	At            int                   `json:"at"`               // Timeline start frame
	Offset        int                   `json:"offset"`           // Source start frame within the original asset
	Length        int                   `json:"length"`           // Duration in frames
	Volume        float64               `json:"volume"`           // Audio volume from 0.0 to 1.0
	FadeIn        int                   `json:"fadeIn,omitempty"` // Audio fade-in duration in frames
	FadeOut       int                   `json:"fadeOut,omitempty"`
	Opacity       *float64              `json:"opacity,omitempty"` // 0.0 to 1.0 (nil = 1.0)
	Scale         float64               `json:"scale,omitempty"`   // 0.1 to 4.0 (0 = 1.0)
	X             int                   `json:"x,omitempty"`       // Horizontal canvas offset in px
	Y             int                   `json:"y,omitempty"`       // Vertical canvas offset in px
	Speed         float64               `json:"speed,omitempty"`   // 0.25 to 4.0 (0 = 1.0)
	Rotation      float64               `json:"rotation,omitempty"`
	Crop          *CropRect             `json:"crop,omitempty"`
	FitMode       string                `json:"fitMode,omitempty"` // contain, cover, fill
	Color         *ColorGrade           `json:"color,omitempty"`
	Text          *TextOverlay          `json:"text,omitempty"`
	Keyframes     map[string][]Keyframe `json:"keyframes,omitempty"`
	TransitionIn  *Transition           `json:"transitionIn,omitempty"`
	TransitionOut *Transition           `json:"transitionOut,omitempty"`
}

// Timeline encapsulates the project name, canvas dimensions, tracks, clips, and markers.
type Timeline struct {
	Name    string   `json:"name"`
	Width   int      `json:"width,omitempty"`
	Height  int      `json:"height,omitempty"`
	Tracks  []Track  `json:"tracks"`
	Clips   []Clip   `json:"clips"`
	Markers []Marker `json:"markers,omitempty"`
}

// Empty returns a default project timeline with one video track and one audio track.
func Empty() Timeline {
	return Timeline{
		Name: "Untitled project",
		Tracks: []Track{
			{ID: "video-1", Kind: "video"},
			{ID: "audio-1", Kind: "audio"},
		},
		Clips: []Clip{},
	}
}

// Edit represents an incoming editing command received from the client.
type Edit struct {
	ID               string          `json:"id"`
	Type             string          `json:"type"`
	Payload          json.RawMessage `json:"payload"`
	ExpectedRevision *uint64         `json:"expectedRevision"`
}
