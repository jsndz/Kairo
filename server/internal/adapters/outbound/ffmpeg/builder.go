package ffmpeg

import (
	"fmt"
	"sort"
	"strconv"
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
	inputIdxMap := make(map[int]int)
	for idx, clip := range plan.VideoClips {
		oStart, oEnd, ok := clipSegmentOverlap(clip, seg)
		if !ok {
			continue
		}
		winIdx := len(windows)
		windows = append(windows, clipWindow{clip: clip, overlapStart: oStart, overlapEnd: oEnd})
		if clip.Kind == "text" || clip.Kind == "subtitle" {
			continue
		}

		inputIdxMap[winIdx] = len(inputArgs)
		// Count actual -i inputs added so far
		inputNum := 0
		for _, prev := range inputIdxMap {
			_ = prev
			inputNum++
		}
		inputIdxMap[winIdx] = inputNum - 1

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
		_ = idx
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

			nextBgLabel := fmt.Sprintf("[bg_%d]", i)
			if i == len(windows)-1 {
				nextBgLabel = "[outv]"
			}

			if w.clip.Kind == "text" || w.clip.Kind == "subtitle" {
				applyIn := w.overlapStart == w.clip.At
				applyOut := w.overlapEnd == w.clip.At+w.clip.Length
				filterParts = append(filterParts, buildDrawTextFilter(
					currentBg, w.clip, localAtSec, localAtSec+overlapDurSec, applyIn, applyOut, plan.Width, plan.Height, nextBgLabel,
				))
				currentBg = nextBgLabel
				continue
			}

			clipOutLabel := fmt.Sprintf("[vclip_%d]", i)
			inIdx := inputIdxMap[i]
			applyIn := w.overlapStart == w.clip.At
			applyOut := w.overlapEnd == w.clip.At+w.clip.Length
			filterParts = append(filterParts, buildVideoClipFilter(
				inIdx, w.clip, true, 0, overlapDurSec, localAtSec, applyIn, applyOut, plan.Width, plan.Height, clipOutLabel,
			))
			filterParts = append(filterParts, buildOverlayFilter(currentBg, clipOutLabel, w.clip, nextBgLabel))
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
		durSec := float64(clip.Length) / 30.0
		atSec := float64(clip.At) / 30.0

		nextBgLabel := fmt.Sprintf("[bg_%d]", i)
		if i == len(plan.VideoClips)-1 {
			nextBgLabel = "[outv]"
		}

		if clip.Kind == "text" || clip.Kind == "subtitle" {
			filterParts = append(filterParts, buildDrawTextFilter(
				currentVideoBg, clip, atSec, atSec+durSec, true, true, plan.Width, plan.Height, nextBgLabel,
			))
			currentVideoBg = nextBgLabel
			continue
		}

		idx := assetIdx[clip.MediaID]
		a := assets[clip.MediaID]
		offsetSec := float64(clip.Offset) / 30.0
		clipOutLabel := fmt.Sprintf("[vclip_%d]", i)

		if a.Kind == "image" {
			filterParts = append(filterParts, buildVideoClipFilter(
				idx, clip, true, 0, durSec, atSec, true, true, plan.Width, plan.Height, clipOutLabel,
			))
		} else {
			filterParts = append(filterParts, buildVideoClipFilter(
				idx, clip, false, offsetSec, durSec, atSec, true, true, plan.Width, plan.Height, clipOutLabel,
			))
		}

		filterParts = append(filterParts, buildOverlayFilter(currentVideoBg, clipOutLabel, clip, nextBgLabel))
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
		parts = append(parts, buildAudioClipFilter(idx, clip, offsetSec, durSec, atMs, audioClipLabel))
		audioLabels = append(audioLabels, audioClipLabel)
	}

	parts = append(parts, fmt.Sprintf(
		"%samix=inputs=%d:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.98[outa]",
		strings.Join(audioLabels, ""), len(audioLabels),
	))
	return parts
}

func buildVideoClipFilter(inputIdx int, clip timeline.Clip, isImage bool, trimStartSec, trimDurSec, localAtSec float64, applyIn, applyOut bool, width, height int, outLabel string) string {
	scaleFactor := clip.Scale
	if scaleFactor <= 0 {
		scaleFactor = 1.0
	}
	targetW := max(2, int(float64(width)*scaleFactor)&^1)
	targetH := max(2, int(float64(height)*scaleFactor)&^1)

	speed := clip.Speed
	if speed <= 0 {
		speed = 1.0
	}

	var chain []string
	if isImage || trimStartSec <= 0 {
		chain = append(chain, fmt.Sprintf("[%d:v]trim=duration=%.4f", inputIdx, trimDurSec))
	} else {
		chain = append(chain, fmt.Sprintf("[%d:v]trim=start=%.4f:duration=%.4f", inputIdx, trimStartSec, trimDurSec))
	}

	chain = append(chain, fmt.Sprintf("scale=%d:%d:force_original_aspect_ratio=decrease", targetW, targetH))
	if clip.Crop != nil && (clip.Crop.Top > 0 || clip.Crop.Right > 0 || clip.Crop.Bottom > 0 || clip.Crop.Left > 0) {
		wFactor := 1.0 - clip.Crop.Left - clip.Crop.Right
		hFactor := 1.0 - clip.Crop.Top - clip.Crop.Bottom
		chain = append(chain, fmt.Sprintf("crop=iw*%.4f:ih*%.4f:iw*%.4f:ih*%.4f", wFactor, hFactor, clip.Crop.Left, clip.Crop.Top))
	}
	if clip.Color != nil {
		b := clip.Color.Brightness
		c := clip.Color.Contrast
		if c == 0 {
			c = 1.0
		}
		s := clip.Color.Saturation
		if s == 0 {
			s = 1.0
		}
		if clip.Color.Preset == "bw" {
			s = 0.0
		}
		chain = append(chain, fmt.Sprintf("eq=brightness=%.3f:contrast=%.3f:saturation=%.3f", b, c, s))
	}
	if clip.Rotation != 0 {
		rad := clip.Rotation * 3.141592653589793 / 180.0
		chain = append(chain, fmt.Sprintf("rotate=%.4f:c=none:ow=rotw(iw):oh=roth(ih)", rad))
	}
	if scaleFactor == 1.0 && clip.X == 0 && clip.Y == 0 && clip.Rotation == 0 && clip.Crop == nil && (clip.Opacity == nil || *clip.Opacity >= 1.0) {
		chain = append(chain, fmt.Sprintf("pad=%d:%d:(ow-iw)/2:(oh-ih)/2:color=#050607", width, height))
	} else if clip.Opacity != nil && *clip.Opacity < 1.0 {
		chain = append(chain, fmt.Sprintf("format=rgba,colorchannelmixer=aa=%.4f", *clip.Opacity))
	}

	if applyIn && clip.TransitionIn != nil && clip.TransitionIn.DurationFrames > 0 {
		inDur := float64(clip.TransitionIn.DurationFrames) / 30.0
		if inDur > trimDurSec {
			inDur = trimDurSec
		}
		if clip.TransitionIn.Type == "fade-black" {
			chain = append(chain, fmt.Sprintf("fade=t=in:st=0:d=%.4f", inDur))
		} else {
			chain = append(chain, fmt.Sprintf("format=rgba,fade=t=in:st=0:d=%.4f:alpha=1", inDur))
		}
	}
	if applyOut && clip.TransitionOut != nil && clip.TransitionOut.DurationFrames > 0 {
		outDur := float64(clip.TransitionOut.DurationFrames) / 30.0
		if outDur > trimDurSec {
			outDur = trimDurSec
		}
		outStart := max(0.0, trimDurSec-outDur)
		if clip.TransitionOut.Type == "fade-black" {
			chain = append(chain, fmt.Sprintf("fade=t=out:st=%.4f:d=%.4f", outStart, outDur))
		} else {
			chain = append(chain, fmt.Sprintf("format=rgba,fade=t=out:st=%.4f:d=%.4f:alpha=1", outStart, outDur))
		}
	}

	chain = append(chain, fmt.Sprintf("setpts=(PTS-STARTPTS)/%.4f+%.4f/TB", speed, localAtSec))
	return strings.Join(chain, ",") + outLabel
}

func buildOverlayFilter(bgLabel, clipLabel string, clip timeline.Clip, outLabel string) string {
	if clip.X != 0 || clip.Y != 0 || (clip.Scale != 0 && clip.Scale != 1.0) || (clip.Opacity != nil && *clip.Opacity < 1.0) {
		return fmt.Sprintf("%s%soverlay=x=(W-w)/2+%d:y=(H-h)/2+%d:eof_action=pass%s", bgLabel, clipLabel, clip.X, clip.Y, outLabel)
	}
	return fmt.Sprintf("%s%soverlay=eof_action=pass%s", bgLabel, clipLabel, outLabel)
}

func buildAudioClipFilter(inputIdx int, clip timeline.Clip, offsetSec, durSec float64, atMs int, outLabel string) string {
	chain := []string{
		fmt.Sprintf("[%d:a]atrim=start=%.4f:duration=%.4f", inputIdx, offsetSec, durSec),
		"asetpts=PTS-STARTPTS",
	}
	if clip.Speed > 0 && clip.Speed != 1.0 {
		chain = append(chain, atempoFilters(clip.Speed)...)
	}
	if clip.FadeIn > 0 {
		fadeInSec := float64(clip.FadeIn) / 30.0
		if fadeInSec > durSec {
			fadeInSec = durSec
		}
		chain = append(chain, fmt.Sprintf("afade=t=in:st=0:d=%.4f", fadeInSec))
	}
	if clip.FadeOut > 0 {
		fadeOutSec := float64(clip.FadeOut) / 30.0
		if fadeOutSec > durSec {
			fadeOutSec = durSec
		}
		fadeStart := durSec - fadeOutSec
		if fadeStart < 0 {
			fadeStart = 0
		}
		chain = append(chain, fmt.Sprintf("afade=t=out:st=%.4f:d=%.4f", fadeStart, fadeOutSec))
	}
	chain = append(chain, fmt.Sprintf("adelay=delays=%d:all=1", atMs))
	chain = append(chain, fmt.Sprintf("volume=%.4f", clip.Volume))
	return strings.Join(chain, ",") + outLabel
}

func atempoFilters(speed float64) []string {
	var filters []string
	for speed > 2.0 {
		filters = append(filters, "atempo=2.0")
		speed /= 2.0
	}
	for speed < 0.5 {
		filters = append(filters, "atempo=0.5")
		speed /= 0.5
	}
	filters = append(filters, fmt.Sprintf("atempo=%.4f", speed))
	return filters
}

func ffmpegColor(c string) string {
	trimmed := strings.TrimSpace(c)
	lower := strings.ToLower(trimmed)
	if strings.HasPrefix(lower, "rgba(") && strings.HasSuffix(lower, ")") {
		parts := strings.Split(trimmed[5:len(trimmed)-1], ",")
		if len(parts) == 4 {
			r, e1 := strconv.Atoi(strings.TrimSpace(parts[0]))
			g, e2 := strconv.Atoi(strings.TrimSpace(parts[1]))
			b, e3 := strconv.Atoi(strings.TrimSpace(parts[2]))
			a, e4 := strconv.ParseFloat(strings.TrimSpace(parts[3]), 64)
			if e1 == nil && e2 == nil && e3 == nil && e4 == nil {
				return fmt.Sprintf("#%02x%02x%02x@%.2f", r, g, b, a)
			}
		}
	}
	if strings.HasPrefix(lower, "rgb(") && strings.HasSuffix(lower, ")") {
		parts := strings.Split(trimmed[4:len(trimmed)-1], ",")
		if len(parts) == 3 {
			r, e1 := strconv.Atoi(strings.TrimSpace(parts[0]))
			g, e2 := strconv.Atoi(strings.TrimSpace(parts[1]))
			b, e3 := strconv.Atoi(strings.TrimSpace(parts[2]))
			if e1 == nil && e2 == nil && e3 == nil {
				return fmt.Sprintf("#%02x%02x%02x", r, g, b)
			}
		}
	}
	return trimmed
}

func buildDrawTextFilter(bgLabel string, clip timeline.Clip, startSec, endSec float64, applyIn, applyOut bool, width, height int, outLabel string) string {
	text := ""
	fontSize := 42
	color := "white"
	bgBox := ""
	if clip.Kind == "subtitle" {
		bgBox = ":box=1:boxcolor=black@0.68:boxborderw=10"
	}
	if clip.Text != nil {
		text = clip.Text.Text
		if clip.Text.FontSize > 0 {
			fontSize = clip.Text.FontSize
		}
		if clip.Text.Color != "" {
			color = ffmpegColor(clip.Text.Color)
		}
		if clip.Text.BgColor != "" {
			bgBox = fmt.Sprintf(":box=1:boxcolor=%s:boxborderw=10", ffmpegColor(clip.Text.BgColor))
		}
	}
	escaped := strings.NewReplacer("\\", "\\\\", ":", "\\:", "'", "\\'").Replace(text)
	yExpr := fmt.Sprintf("(h-text_h)/2+%d", clip.Y)
	if clip.Kind == "subtitle" {
		yExpr = fmt.Sprintf("h-text_h-%d", max(36, height/12))
	}
	xExpr := fmt.Sprintf("(w-text_w)/2+%d", clip.X)

	alphaExpr := ""
	inDur := 0.0
	outDur := 0.0
	if applyIn && clip.TransitionIn != nil && clip.TransitionIn.DurationFrames > 0 {
		inDur = float64(clip.TransitionIn.DurationFrames) / 30.0
	}
	if applyOut && clip.TransitionOut != nil && clip.TransitionOut.DurationFrames > 0 {
		outDur = float64(clip.TransitionOut.DurationFrames) / 30.0
	}
	if inDur > 0 && outDur > 0 {
		alphaExpr = fmt.Sprintf(":alpha='max(0,min(1,if(lt(t,%.4f),(t-%.4f)/%.4f,if(gt(t,%.4f),(%.4f-t)/%.4f,1))))'", startSec+inDur, startSec, inDur, endSec-outDur, endSec, outDur)
	} else if inDur > 0 {
		alphaExpr = fmt.Sprintf(":alpha='max(0,min(1,if(lt(t,%.4f),(t-%.4f)/%.4f,1)))'", startSec+inDur, startSec, inDur)
	} else if outDur > 0 {
		alphaExpr = fmt.Sprintf(":alpha='max(0,min(1,if(gt(t,%.4f),(%.4f-t)/%.4f,1)))'", endSec-outDur, endSec, outDur)
	}

	_ = width
	return fmt.Sprintf(
		"%sdrawtext=text='%s':fontsize=%d:fontcolor=%s:x=%s:y=%s%s:shadowcolor=black@0.65:shadowx=0:shadowy=2%s:enable='between(t,%.4f,%.4f)'%s",
		bgLabel, escaped, fontSize, color, xExpr, yExpr, bgBox, alphaExpr, startSec, endSec, outLabel,
	)
}
