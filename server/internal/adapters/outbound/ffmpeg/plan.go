package ffmpeg

import (
	"fmt"
	"sort"

	"server/internal/domain/export"
	"server/internal/domain/timeline"
)

// PipelineConfig contains parameters for FFmpeg command generation.
type PipelineConfig struct {
	Manifest       export.Manifest
	ScratchDir     string
	SourcePaths    map[string]string // assetID -> local staged path
	SourceHasAudio map[string]bool   // assetID -> whether source contains an audio stream
	SourceHasVideo map[string]bool   // assetID -> whether source contains a video stream
	OutputPath     string
	FFmpegBin      string
	ProgressSocket string // or pipe:1
	Threads        int    // >0 caps FFmpeg encoder/filter threads per process
}

// RenderPlan holds the resolved timeline geometry, duration, and ordered video/audio clips for rendering.
type RenderPlan struct {
	TotalFrames     int
	DurationSeconds float64
	Width           int
	Height          int
	OutputFPS       int
	OrderedClips    []timeline.Clip
	VideoClips      []timeline.Clip
	AudioClips      []timeline.Clip
}

// BuildRenderPlan parses the manifest timeline and calculates output geometry, duration, and active clips.
func BuildRenderPlan(manifest export.Manifest, hasAudio, hasVideo map[string]bool) RenderPlan {
	trackOrder := make(map[string]int, len(manifest.Timeline.Tracks))
	trackMuted := make(map[string]bool, len(manifest.Timeline.Tracks))
	trackKinds := make(map[string]string, len(manifest.Timeline.Tracks))
	for i, tr := range manifest.Timeline.Tracks {
		trackOrder[tr.ID] = i
		trackMuted[tr.ID] = tr.Muted
		trackKinds[tr.ID] = tr.Kind
	}

	ordered := make([]timeline.Clip, len(manifest.Timeline.Clips))
	copy(ordered, manifest.Timeline.Clips)
	sort.Slice(ordered, func(i, j int) bool {
		return trackOrder[ordered[i].TrackID] < trackOrder[ordered[j].TrackID]
	})

	maxFrames := 1
	var videoClips, audioClips []timeline.Clip

	for _, clip := range ordered {
		end := clip.At + clip.Length
		if end > maxFrames {
			maxFrames = end
		}
		if clip.Kind == "text" || clip.Kind == "subtitle" {
			if trackKinds[clip.TrackID] == "video" || trackKinds[clip.TrackID] == "subtitle" {
				videoClips = append(videoClips, clip)
			}
			continue
		}
		a, ok := manifest.Assets[clip.MediaID]
		if !ok {
			continue
		}
		if trackKinds[clip.TrackID] == "video" && (a.Kind == "image" || (a.Kind == "video" && (hasVideo == nil || hasVideo[clip.MediaID]))) {
			videoClips = append(videoClips, clip)
		}
		hasAudioStream := true
		if hasAudio != nil {
			hasAudioStream = hasAudio[clip.MediaID]
		}
		if (a.Kind == "audio" || a.Kind == "video") && hasAudioStream && clip.Volume > 0 && !trackMuted[clip.TrackID] {
			audioClips = append(audioClips, clip)
		}
	}

	w, h := manifest.Settings.Resolution.Dimensions()
	fps := int(manifest.Settings.FrameRate)
	if fps <= 0 {
		fps = 30
	}

	return RenderPlan{
		TotalFrames:     maxFrames,
		DurationSeconds: float64(maxFrames) / 30.0,
		Width:           w,
		Height:          h,
		OutputFPS:       fps,
		OrderedClips:    ordered,
		VideoClips:      videoClips,
		AudioClips:      audioClips,
	}
}

// Segment represents a contiguous frame range on Kairo's 30 FPS timeline clock.
type Segment struct {
	Index      int
	StartFrame int
	EndFrame   int
}

// Frames returns the number of 30 FPS timeline frames in the segment.
func (s Segment) Frames() int {
	return s.EndFrame - s.StartFrame
}

// StartSeconds returns the segment start time in seconds.
func (s Segment) StartSeconds() float64 {
	return float64(s.StartFrame) / 30.0
}

// DurationSeconds returns the segment duration in seconds.
func (s Segment) DurationSeconds() float64 {
	return float64(s.Frames()) / 30.0
}

// PartitionTimeline splits [0, totalFrames) into contiguous segments of up to segmentFrames.
func PartitionTimeline(totalFrames, segmentFrames int) []Segment {
	if totalFrames <= 0 {
		totalFrames = 1
	}
	if segmentFrames <= 0 {
		segmentFrames = 150 // 5 seconds at 30 FPS
	}

	var segments []Segment
	idx := 0
	for start := 0; start < totalFrames; start += segmentFrames {
		end := start + segmentFrames
		if end > totalFrames {
			end = totalFrames
		}
		segments = append(segments, Segment{
			Index:      idx,
			StartFrame: start,
			EndFrame:   end,
		})
		idx++
	}
	return segments
}

func clipSegmentOverlap(clip timeline.Clip, seg Segment) (overlapStart, overlapEnd int, ok bool) {
	clipEnd := clip.At + clip.Length
	if clip.At >= seg.EndFrame || clipEnd <= seg.StartFrame {
		return 0, 0, false
	}
	overlapStart = clip.At
	if seg.StartFrame > overlapStart {
		overlapStart = seg.StartFrame
	}
	overlapEnd = clipEnd
	if seg.EndFrame < overlapEnd {
		overlapEnd = seg.EndFrame
	}
	return overlapStart, overlapEnd, true
}

func appendVideoEncodeFlags(args []string, cfg PipelineConfig, fps int) []string {
	if cfg.Threads > 0 {
		args = append(args, "-threads", fmt.Sprintf("%d", cfg.Threads))
	}
	args = append(args, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", fmt.Sprintf("%d", fps))
	if cfg.Manifest.Settings.Quality == export.QualityHigh {
		return append(args, "-crf", "18", "-preset", "slow")
	}
	return append(args, "-crf", "23", "-preset", "medium")
}

func appendAudioEncodeFlags(args []string, cfg PipelineConfig) []string {
	args = append(args, "-c:a", "aac")
	if cfg.Manifest.Settings.Quality == export.QualityHigh {
		return append(args, "-b:a", "256k")
	}
	return append(args, "-b:a", "192k")
}
