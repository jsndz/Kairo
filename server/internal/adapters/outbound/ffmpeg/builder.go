package ffmpeg

import (
	"fmt"
	"sort"
	"strings"

	"server/internal/domain/asset"
	"server/internal/domain/timeline"
)

// BuildFFmpegArgs generates the complete command line arguments for a single-pass render.
func BuildFFmpegArgs(cfg PipelineConfig) ([]string, error) {
	plan := BuildRenderPlan(cfg.Manifest, cfg.SourceHasAudio, cfg.SourceHasVideo)

	uniqueAssetIDs := make([]string, 0, len(cfg.SourcePaths))
	for id := range cfg.SourcePaths {
		uniqueAssetIDs = append(uniqueAssetIDs, id)
	}
	sort.Strings(uniqueAssetIDs)

	assetIndex := make(map[string]int, len(uniqueAssetIDs))
	var inputArgs []string
	for idx, id := range uniqueAssetIDs {
		assetIndex[id] = idx
		path := cfg.SourcePaths[id]
		if cfg.Manifest.Assets[id].Kind == "image" {
			inputArgs = append(inputArgs, "-loop", "1", "-framerate", "30", "-i", path)
		} else {
			inputArgs = append(inputArgs, "-i", path)
		}
	}

	filterGraph, videoOutLabel, audioOutLabel := buildFilterComplex(plan, cfg.Manifest.Assets, assetIndex)

	var args []string
	args = append(args, "-y", "-hide_banner", "-nostats", "-progress", "pipe:1")
	args = append(args, inputArgs...)
	args = append(args, "-filter_complex", filterGraph)
	args = append(args, "-map", videoOutLabel, "-map", audioOutLabel)
	args = appendVideoEncodeFlags(args, cfg, plan.OutputFPS)
	args = appendAudioEncodeFlags(args, cfg)
	args = append(args, "-f", "mp4", "-movflags", "+faststart")
	args = append(args, "-t", fmt.Sprintf("%.4f", plan.DurationSeconds))
	args = append(args, cfg.OutputPath)

	return args, nil
}

// BuildSegmentVideoArgs generates FFmpeg arguments to render a single video-only segment.
// Uses input-side fast seeking (-ss before -i) per overlapping clip to avoid decoding skipped frames.
func BuildSegmentVideoArgs(cfg PipelineConfig, plan RenderPlan, seg Segment, outputPath string) ([]string, error) {
	type clipWindow struct {
		clip         timeline.Clip
		overlapStart int
		overlapEnd   int
	}

	var windows []clipWindow
	var inputArgs []string
	for _, clip := range plan.VideoClips {
		oStart, oEnd, ok := clipSegmentOverlap(clip, seg)
		if !ok {
			continue
		}
		windows = append(windows, clipWindow{clip: clip, overlapStart: oStart, overlapEnd: oEnd})

		path := cfg.SourcePaths[clip.MediaID]
		a := cfg.Manifest.Assets[clip.MediaID]
		overlapDurSec := float64(oEnd-oStart) / 30.0

		if a.Kind == "image" {
			inputArgs = append(inputArgs, "-loop", "1", "-framerate", "30", "-i", path)
		} else {
			sourceStartSec := float64(clip.Offset+(oStart-clip.At)) / 30.0
			if sourceStartSec > 0 {
				inputArgs = append(inputArgs, "-ss", fmt.Sprintf("%.4f", sourceStartSec))
			}
			inputArgs = append(inputArgs, "-t", fmt.Sprintf("%.4f", overlapDurSec), "-i", path)
		}
	}

	segDurSec := seg.DurationSeconds()
	var filterParts []string
	if len(windows) == 0 {
		filterParts = append(filterParts, fmt.Sprintf(
			"color=c=#050607:s=%dx%d:d=%.4f:r=%d[outv]",
			plan.Width, plan.Height, segDurSec, plan.OutputFPS,
		))
	} else {
		currentBg := "[bg_base]"
		filterParts = append(filterParts, fmt.Sprintf(
			"color=c=#050607:s=%dx%d:d=%.4f:r=%d%s",
			plan.Width, plan.Height, segDurSec, plan.OutputFPS, currentBg,
		))

		for i, w := range windows {
			overlapDurSec := float64(w.overlapEnd-w.overlapStart) / 30.0
			localAtSec := float64(w.overlapStart-seg.StartFrame) / 30.0

			clipOutLabel := fmt.Sprintf("[vclip_%d]", i)
			nextBgLabel := fmt.Sprintf("[bg_%d]", i)
			if i == len(windows)-1 {
				nextBgLabel = "[outv]"
			}

			filterParts = append(filterParts, fmt.Sprintf(
				"[%d:v]trim=duration=%.4f,scale=%d:%d:force_original_aspect_ratio=decrease,pad=%d:%d:(ow-iw)/2:(oh-ih)/2:color=#050607,setpts=PTS-STARTPTS+%.4f/TB%s",
				i, overlapDurSec, plan.Width, plan.Height, plan.Width, plan.Height, localAtSec, clipOutLabel,
			))
			filterParts = append(filterParts, fmt.Sprintf(
				"%s%soverlay=eof_action=pass%s",
				currentBg, clipOutLabel, nextBgLabel,
			))
			currentBg = nextBgLabel
		}
	}

	var args []string
	args = append(args, "-y", "-hide_banner", "-nostats", "-progress", "pipe:1")
	args = append(args, inputArgs...)
	args = append(args, "-filter_complex", strings.Join(filterParts, ";\n"))
	args = append(args, "-map", "[outv]", "-an")
	args = appendVideoEncodeFlags(args, cfg, plan.OutputFPS)
	args = append(args, "-f", "mp4", "-t", fmt.Sprintf("%.4f", segDurSec), outputPath)

	return args, nil
}

// BuildAudioArgs generates FFmpeg arguments to mix and encode the full-timeline audio track once.
func BuildAudioArgs(cfg PipelineConfig, plan RenderPlan, outputPath string) ([]string, error) {
	usedAssetIDs := make(map[string]struct{})
	for _, clip := range plan.AudioClips {
		usedAssetIDs[clip.MediaID] = struct{}{}
	}

	uniqueAssetIDs := make([]string, 0, len(usedAssetIDs))
	for id := range usedAssetIDs {
		uniqueAssetIDs = append(uniqueAssetIDs, id)
	}
	sort.Strings(uniqueAssetIDs)

	assetIndex := make(map[string]int, len(uniqueAssetIDs))
	var inputArgs []string
	for idx, id := range uniqueAssetIDs {
		assetIndex[id] = idx
		inputArgs = append(inputArgs, "-i", cfg.SourcePaths[id])
	}

	filterParts := buildAudioFilterParts(plan, assetIndex)

	var args []string
	args = append(args, "-y", "-hide_banner", "-nostats", "-progress", "pipe:1")
	args = append(args, inputArgs...)
	args = append(args, "-filter_complex", strings.Join(filterParts, ";\n"))
	args = append(args, "-map", "[outa]", "-vn")
	if cfg.Threads > 0 {
		args = append(args, "-threads", fmt.Sprintf("%d", cfg.Threads))
	}
	args = appendAudioEncodeFlags(args, cfg)
	args = append(args, "-f", "mp4", "-t", fmt.Sprintf("%.4f", plan.DurationSeconds), outputPath)

	return args, nil
}

// BuildConcatMuxArgs generates FFmpeg arguments to concatenate video segments and mux the audio track.
func BuildConcatMuxArgs(concatListPath, audioPath, outputPath string) []string {
	return []string{
		"-y", "-hide_banner", "-nostats",
		"-f", "concat", "-safe", "0", "-i", concatListPath,
		"-i", audioPath,
		"-c:v", "copy", "-c:a", "copy",
		"-map", "0:v:0", "-map", "1:a:0",
		"-f", "mp4", "-movflags", "+faststart",
		outputPath,
	}
}

func buildFilterComplex(plan RenderPlan, assets map[string]asset.Asset, assetIdx map[string]int) (string, string, string) {
	var filterParts []string

	currentVideoBg := "[bg_base]"
	filterParts = append(filterParts, fmt.Sprintf(
		"color=c=#050607:s=%dx%d:d=%.4f:r=%d%s",
		plan.Width, plan.Height, plan.DurationSeconds, plan.OutputFPS, currentVideoBg,
	))

	for i, clip := range plan.VideoClips {
		idx := assetIdx[clip.MediaID]
		a := assets[clip.MediaID]

		offsetSec := float64(clip.Offset) / 30.0
		durSec := float64(clip.Length) / 30.0
		atSec := float64(clip.At) / 30.0

		clipOutLabel := fmt.Sprintf("[vclip_%d]", i)
		nextBgLabel := fmt.Sprintf("[bg_%d]", i)
		if i == len(plan.VideoClips)-1 {
			nextBgLabel = "[outv]"
		}

		if a.Kind == "image" {
			filterParts = append(filterParts, fmt.Sprintf(
				"[%d:v]trim=duration=%.4f,scale=%d:%d:force_original_aspect_ratio=decrease,pad=%d:%d:(ow-iw)/2:(oh-ih)/2:color=#050607,setpts=PTS-STARTPTS+%.4f/TB%s",
				idx, durSec, plan.Width, plan.Height, plan.Width, plan.Height, atSec, clipOutLabel,
			))
		} else {
			filterParts = append(filterParts, fmt.Sprintf(
				"[%d:v]trim=start=%.4f:duration=%.4f,scale=%d:%d:force_original_aspect_ratio=decrease,pad=%d:%d:(ow-iw)/2:(oh-ih)/2:color=#050607,setpts=PTS-STARTPTS+%.4f/TB%s",
				idx, offsetSec, durSec, plan.Width, plan.Height, plan.Width, plan.Height, atSec, clipOutLabel,
			))
		}

		filterParts = append(filterParts, fmt.Sprintf(
			"%s%soverlay=eof_action=pass%s",
			currentVideoBg, clipOutLabel, nextBgLabel,
		))
		currentVideoBg = nextBgLabel
	}

	videoOut := currentVideoBg
	if len(plan.VideoClips) == 0 {
		videoOut = "[outv]"
		filterParts[0] = fmt.Sprintf(
			"color=c=#050607:s=%dx%d:d=%.4f:r=%d[outv]",
			plan.Width, plan.Height, plan.DurationSeconds, plan.OutputFPS,
		)
	}

	filterParts = append(filterParts, buildAudioFilterParts(plan, assetIdx)...)
	return strings.Join(filterParts, ";\n"), videoOut, "[outa]"
}

func buildAudioFilterParts(plan RenderPlan, assetIdx map[string]int) []string {
	if len(plan.AudioClips) == 0 {
		return []string{fmt.Sprintf("aevalsrc=0:d=%.4f:s=48000:c=stereo[outa]", plan.DurationSeconds)}
	}

	silenceLabel := "[base_silence]"
	parts := []string{fmt.Sprintf("aevalsrc=0:d=%.4f:s=48000:c=stereo%s", plan.DurationSeconds, silenceLabel)}
	audioLabels := []string{silenceLabel}

	for i, clip := range plan.AudioClips {
		idx := assetIdx[clip.MediaID]
		offsetSec := float64(clip.Offset) / 30.0
		durSec := float64(clip.Length) / 30.0
		atMs := int(float64(clip.At) / 30.0 * 1000.0)

		audioClipLabel := fmt.Sprintf("[aclip_%d]", i)
		parts = append(parts, fmt.Sprintf(
			"[%d:a]atrim=start=%.4f:duration=%.4f,asetpts=PTS-STARTPTS,adelay=delays=%d:all=1,volume=%.4f%s",
			idx, offsetSec, durSec, atMs, clip.Volume, audioClipLabel,
		))
		audioLabels = append(audioLabels, audioClipLabel)
	}

	parts = append(parts, fmt.Sprintf(
		"%samix=inputs=%d:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.98[outa]",
		strings.Join(audioLabels, ""), len(audioLabels),
	))
	return parts
}
