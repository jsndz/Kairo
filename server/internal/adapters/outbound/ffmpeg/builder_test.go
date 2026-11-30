package ffmpeg_test

import (
	"strings"
	"testing"
	"time"

	"server/internal/adapters/outbound/ffmpeg"
	"server/internal/domain/asset"
	"server/internal/domain/export"
	"server/internal/domain/timeline"
)

func TestBuildFFmpegArgs(t *testing.T) {
	manifest := export.Manifest{
		ProjectID: "proj-1",
		Revision:  1,
		Timeline: timeline.Timeline{
			Name: "Test Project",
			Tracks: []timeline.Track{
				{ID: "video-1", Kind: "video"},
				{ID: "audio-1", Kind: "audio"},
			},
			Clips: []timeline.Clip{
				{
					ID:      "c1",
					TrackID: "video-1",
					MediaID: "a1",
					At:      0,
					Offset:  0,
					Length:  60, // 2 seconds
					Volume:  0.8,
				},
				{
					ID:      "c2",
					TrackID: "audio-1",
					MediaID: "a2",
					At:      30, // 1 second in
					Offset:  15,
					Length:  45, // 1.5 seconds
					Volume:  0.5,
				},
			},
		},
		Assets: map[string]asset.Asset{
			"a1": {ID: "a1", Source: asset.Source{Kind: "video", Frames: 300}, Status: "completed"},
			"a2": {ID: "a2", Source: asset.Source{Kind: "audio", Frames: 300}, Status: "completed"},
		},
		Settings:  export.DefaultSettings(),
		CreatedAt: time.Now(),
	}

	cfg := ffmpeg.PipelineConfig{
		Manifest: manifest,
		SourcePaths: map[string]string{
			"a1": "/tmp/test/a1.mp4",
			"a2": "/tmp/test/a2.mp3",
		},
		OutputPath: "/tmp/test/out.mp4",
	}

	args, err := ffmpeg.BuildFFmpegArgs(cfg)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	fullCmd := strings.Join(args, " ")
	if !strings.Contains(fullCmd, "-filter_complex") {
		t.Fatal("expected filter_complex in args")
	}
	if !strings.Contains(fullCmd, "overlay=eof_action=pass") {
		t.Fatal("expected overlay filter")
	}
	if !strings.Contains(fullCmd, "amix=inputs=") {
		t.Fatal("expected amix filter")
	}
	if !strings.Contains(fullCmd, "-c:v libx264") || !strings.Contains(fullCmd, "-c:a aac") {
		t.Fatal("expected h264 and aac encoders")
	}
	if !strings.Contains(fullCmd, "/tmp/test/out.mp4") {
		t.Fatal("expected output path")
	}
}

func TestBuildRenderPlan(t *testing.T) {
	manifest := export.Manifest{
		Timeline: timeline.Timeline{
			Tracks: []timeline.Track{
				{ID: "v1", Kind: "video"},
				{ID: "v2", Kind: "video"},
			},
			Clips: []timeline.Clip{
				{ID: "c1", TrackID: "v2", MediaID: "a1", At: 10, Length: 50},
				{ID: "c2", TrackID: "v1", MediaID: "a1", At: 0, Length: 30},
			},
		},
		Assets: map[string]asset.Asset{
			"a1": {ID: "a1", Source: asset.Source{Kind: "video"}},
		},
		Settings: export.DefaultSettings(),
	}

	st := ffmpeg.BuildRenderPlan(manifest, nil, nil)
	if st.TotalFrames != 60 {
		t.Fatalf("expected total frames 60, got %d", st.TotalFrames)
	}
	if st.DurationSeconds != 2.0 {
		t.Fatalf("expected duration 2.0s, got %f", st.DurationSeconds)
	}
	// Clips should be ordered by track stacking order: v1 (index 0) first, then v2 (index 1)
	if st.OrderedClips[0].TrackID != "v1" || st.OrderedClips[1].TrackID != "v2" {
		t.Fatalf("expected clips sorted by track order: %+v", st.OrderedClips)
	}
}

func TestBuildFFmpegArgs_VideoWithoutAudio(t *testing.T) {
	manifest := export.Manifest{
		Timeline: timeline.Timeline{
			Tracks: []timeline.Track{{ID: "v1", Kind: "video"}},
			Clips: []timeline.Clip{
				{ID: "c1", TrackID: "v1", MediaID: "v_silent", At: 0, Length: 60, Volume: 1.0},
			},
		},
		Assets: map[string]asset.Asset{
			"v_silent": {ID: "v_silent", Source: asset.Source{Kind: "video"}},
		},
		Settings: export.DefaultSettings(),
	}

	cfg := ffmpeg.PipelineConfig{
		Manifest: manifest,
		SourcePaths: map[string]string{
			"v_silent": "/tmp/silent.webm",
		},
		SourceHasAudio: map[string]bool{
			"v_silent": false, // No audio stream!
		},
		OutputPath: "/tmp/out.mp4",
	}

	args, err := ffmpeg.BuildFFmpegArgs(cfg)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	fullCmd := strings.Join(args, " ")
	// Must NOT contain [0:a] filter!
	if strings.Contains(fullCmd, "[0:a]") {
		t.Fatalf("expected no [0:a] filter for video without audio stream, got: %s", fullCmd)
	}
	// Must still generate pure silence track for output audio
	if !strings.Contains(fullCmd, "aevalsrc=0") {
		t.Fatalf("expected aevalsrc silence generator, got: %s", fullCmd)
	}
}

func TestPartitionTimeline(t *testing.T) {
	segs := ffmpeg.PartitionTimeline(350, 150)
	if len(segs) != 3 {
		t.Fatalf("expected 3 segments, got %d", len(segs))
	}
	if segs[0].StartFrame != 0 || segs[0].EndFrame != 150 {
		t.Fatalf("unexpected seg 0: %+v", segs[0])
	}
	if segs[1].StartFrame != 150 || segs[1].EndFrame != 300 {
		t.Fatalf("unexpected seg 1: %+v", segs[1])
	}
	if segs[2].StartFrame != 300 || segs[2].EndFrame != 350 {
		t.Fatalf("unexpected seg 2: %+v", segs[2])
	}
}

func TestBuildSegmentVideoArgs_PartialOverlapAndGap(t *testing.T) {
	manifest := export.Manifest{
		Timeline: timeline.Timeline{
			Tracks: []timeline.Track{{ID: "v1", Kind: "video"}},
			Clips: []timeline.Clip{
				// Clip starts at frame 15, offset 10, length 60 (frames 15..75)
				{ID: "c1", TrackID: "v1", MediaID: "a1", At: 15, Offset: 10, Length: 60},
			},
		},
		Assets: map[string]asset.Asset{
			"a1": {ID: "a1", Source: asset.Source{Kind: "video"}},
		},
		Settings: export.DefaultSettings(),
	}

	cfg := ffmpeg.PipelineConfig{
		Manifest:       manifest,
		SourcePaths:    map[string]string{"a1": "/tmp/a1.mp4"},
		SourceHasVideo: map[string]bool{"a1": true},
		Threads:        2,
	}
	st1 := ffmpeg.BuildRenderPlan(manifest, nil, cfg.SourceHasVideo)

	// Segment 1: frames 30..60 (fully inside c1, so sourceStart = (10 + (30-15))/30 = 25/30 = 0.8333s)
	args, err := ffmpeg.BuildSegmentVideoArgs(cfg, st1, ffmpeg.Segment{Index: 1, StartFrame: 30, EndFrame: 60}, "/tmp/seg_0001.mp4")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	cmd := strings.Join(args, " ")
	if !strings.Contains(cmd, "-ss 0.8333 -t 1.0000 -i /tmp/a1.mp4") {
		t.Fatalf("expected input-side fast seek -ss/-t before -i in segment 1, got: %s", cmd)
	}
	if !strings.Contains(cmd, "-threads 2") {
		t.Fatalf("expected -threads 2 cap, got: %s", cmd)
	}
	if !strings.Contains(cmd, "-an") {
		t.Fatalf("expected video-only -an flag, got: %s", cmd)
	}

	// Segment 3: frames 90..120 (pure gap, no overlapping clips)
	gapArgs, err := ffmpeg.BuildSegmentVideoArgs(cfg, st1, ffmpeg.Segment{Index: 3, StartFrame: 90, EndFrame: 120}, "/tmp/seg_0003.mp4")
	if err != nil {
		t.Fatalf("unexpected error for gap segment: %v", err)
	}
	gapCmd := strings.Join(gapArgs, " ")
	if strings.Contains(gapCmd, "-i /tmp/a1.mp4") {
		t.Fatalf("gap segment should not open unused video asset, got: %s", gapCmd)
	}
	if !strings.Contains(gapCmd, "color=c=#050607") {
		t.Fatalf("gap segment should render solid canvas, got: %s", gapCmd)
	}
}

func TestBuildAudioAndConcatMuxArgs(t *testing.T) {
	manifest := export.Manifest{
		Timeline: timeline.Timeline{
			Tracks: []timeline.Track{{ID: "a1", Kind: "audio"}},
			Clips:  []timeline.Clip{{ID: "c1", TrackID: "a1", MediaID: "m1", At: 0, Length: 60, Volume: 0.7}},
		},
		Assets:   map[string]asset.Asset{"m1": {ID: "m1", Source: asset.Source{Kind: "audio"}}},
		Settings: export.DefaultSettings(),
	}
	cfg := ffmpeg.PipelineConfig{
		Manifest:       manifest,
		SourcePaths:    map[string]string{"m1": "/tmp/m1.mp3"},
		SourceHasAudio: map[string]bool{"m1": true},
	}
	st1 := ffmpeg.BuildRenderPlan(manifest, cfg.SourceHasAudio, nil)

	audioArgs, err := ffmpeg.BuildAudioArgs(cfg, st1, "/tmp/audio.mp4")
	if err != nil {
		t.Fatalf("BuildAudioArgs failed: %v", err)
	}
	audioCmd := strings.Join(audioArgs, " ")
	if !strings.Contains(audioCmd, "-vn") || !strings.Contains(audioCmd, "-c:a aac") {
		t.Fatalf("expected audio-only aac args, got: %s", audioCmd)
	}
	if strings.Contains(audioCmd, "normalize=0,volume=") {
		t.Fatalf("amix with normalize=0 must not amplify by input count (causes clipping), got: %s", audioCmd)
	}

	muxArgs := ffmpeg.BuildConcatMuxArgs("/tmp/concat.txt", "/tmp/audio.mp4", "/tmp/final.mp4")
	muxCmd := strings.Join(muxArgs, " ")
	if !strings.Contains(muxCmd, "-f concat") || !strings.Contains(muxCmd, "-c:v copy -c:a copy") || !strings.Contains(muxCmd, "+faststart") {
		t.Fatalf("expected concat+copy+faststart mux args, got: %s", muxCmd)
	}
}

func TestBuildAudioAndVideoEffects_MutedTrackFadeTransformSpeed(t *testing.T) {
	opacity := 0.6
	manifest := export.Manifest{
		Timeline: timeline.Timeline{
			Tracks: []timeline.Track{
				{ID: "v1", Kind: "video"},
				{ID: "a1", Kind: "audio", Muted: true},
				{ID: "a2", Kind: "audio", Muted: false},
			},
			Clips: []timeline.Clip{
				{ID: "cv", TrackID: "v1", MediaID: "mv", At: 0, Length: 60, Volume: 0.0, Opacity: &opacity, Scale: 0.5, X: 20, Y: -10, Speed: 1.5},
				{ID: "ca_muted", TrackID: "a1", MediaID: "ma", At: 0, Length: 60, Volume: 1.0},
				{ID: "ca_live", TrackID: "a2", MediaID: "ma", At: 0, Length: 60, Volume: 0.8, FadeIn: 15, FadeOut: 15, Speed: 1.5},
			},
		},
		Assets: map[string]asset.Asset{
			"mv": {ID: "mv", Source: asset.Source{Kind: "video"}},
			"ma": {ID: "ma", Source: asset.Source{Kind: "audio"}},
		},
		Settings: export.DefaultSettings(),
	}
	cfg := ffmpeg.PipelineConfig{
		Manifest:       manifest,
		SourcePaths:    map[string]string{"mv": "/tmp/mv.mp4", "ma": "/tmp/ma.mp3"},
		SourceHasAudio: map[string]bool{"mv": false, "ma": true},
		SourceHasVideo: map[string]bool{"mv": true, "ma": false},
		OutputPath:     "/tmp/out.mp4",
	}

	plan := ffmpeg.BuildRenderPlan(manifest, cfg.SourceHasAudio, cfg.SourceHasVideo)
	if len(plan.AudioClips) != 1 || plan.AudioClips[0].ID != "ca_live" {
		t.Fatalf("expected muted track clip excluded from audio clips, got %+v", plan.AudioClips)
	}

	args, err := ffmpeg.BuildFFmpegArgs(cfg)
	if err != nil {
		t.Fatalf("BuildFFmpegArgs failed: %v", err)
	}
	cmd := strings.Join(args, " ")
	for _, want := range []string{"colorchannelmixer=aa=0.6000", "overlay=x=(W-w)/2+20:y=(H-h)/2+-10", "afade=t=in:st=0:d=0.5000", "afade=t=out:", "atempo=1.5000"} {
		if !strings.Contains(cmd, want) {
			t.Fatalf("expected %q in ffmpeg cmd, got: %s", want, cmd)
		}
	}
}
