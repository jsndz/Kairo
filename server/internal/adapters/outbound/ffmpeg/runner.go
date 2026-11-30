package ffmpeg

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"

	"server/internal/domain/export"
	"server/internal/ports"
)

var _ ports.MediaRenderer = (*Runner)(nil)

const (
	defaultSegmentFrames = 150 // 5 seconds on Kairo's 30 FPS clock
	defaultMaxWorkers    = 4
)

// Runner manages FFmpeg pipeline execution, parallel segment rendering, and progress monitoring.
type Runner struct {
	ffmpegPath       string
	prober           ports.MediaProber
	objectStore      ports.ObjectStore
	maxWorkers       int
	segmentFrames    int
	threadsPerWorker int
	globalSem        chan struct{}
}

// NewRunner initializes an FFmpeg media renderer with default parallel segment settings.
func NewRunner(ffmpegPath string, prober ports.MediaProber, store ports.ObjectStore) *Runner {
	workers := runtime.NumCPU()
	if workers < 1 {
		workers = 1
	}
	if workers > defaultMaxWorkers {
		workers = defaultMaxWorkers
	}
	return NewParallelRunner(ffmpegPath, prober, store, workers, defaultSegmentFrames)
}

// NewParallelRunner initializes an FFmpeg media renderer with explicit worker and segment sizing.
func NewParallelRunner(ffmpegPath string, prober ports.MediaProber, store ports.ObjectStore, maxWorkers, segmentFrames int) *Runner {
	if ffmpegPath == "" {
		ffmpegPath = "ffmpeg"
	}
	if maxWorkers <= 0 {
		maxWorkers = 1
	}
	if segmentFrames <= 0 {
		segmentFrames = defaultSegmentFrames
	}
	threadsPerWorker := runtime.NumCPU() / maxWorkers
	if threadsPerWorker < 1 {
		threadsPerWorker = 1
	}
	return &Runner{
		ffmpegPath:       ffmpegPath,
		prober:           prober,
		objectStore:      store,
		maxWorkers:       maxWorkers,
		segmentFrames:    segmentFrames,
		threadsPerWorker: threadsPerWorker,
		globalSem:        make(chan struct{}, maxWorkers),
	}
}

// Render downloads source assets to scratchDir and executes parallel segment rendering + concat/mux.
func (r *Runner) Render(ctx context.Context, manifest export.Manifest, scratchDir string, onProgress func(percent float64)) (string, error) {
	sourcePaths, sourceHasAudio, sourceHasVideo, err := r.retrieveAndProbeAssets(ctx, manifest, scratchDir)
	if err != nil {
		return "", err
	}

	outputPath := filepath.Join(scratchDir, manifest.Settings.Filename)
	cfg := PipelineConfig{
		Manifest:       manifest,
		ScratchDir:     scratchDir,
		SourcePaths:    sourcePaths,
		SourceHasAudio: sourceHasAudio,
		SourceHasVideo: sourceHasVideo,
		OutputPath:     outputPath,
		FFmpegBin:      r.ffmpegPath,
	}

	plan := BuildRenderPlan(manifest, sourceHasAudio, sourceHasVideo)
	segments := PartitionTimeline(plan.TotalFrames, r.segmentFrames)

	// Single-segment timelines don't need concat/mux overhead.
	if len(segments) <= 1 {
		args, err := BuildFFmpegArgs(cfg)
		if err != nil {
			return "", fmt.Errorf("build ffmpeg args: %w", err)
		}
		if err := r.runFFmpeg(ctx, args, plan.DurationSeconds, onProgress); err != nil {
			return "", err
		}
		if onProgress != nil {
			onProgress(100.0)
		}
		return outputPath, nil
	}

	return r.renderParallelSegments(ctx, cfg, plan, segments, scratchDir, outputPath, onProgress)
}

type renderTask struct {
	index       int
	durationSec float64
	outputPath  string
	args        []string
}

func (r *Runner) renderParallelSegments(
	ctx context.Context,
	cfg PipelineConfig,
	plan RenderPlan,
	segments []Segment,
	scratchDir string,
	outputPath string,
	onProgress func(percent float64),
) (string, error) {
	segmentsDir := filepath.Join(scratchDir, "segments")
	if err := os.MkdirAll(segmentsDir, 0700); err != nil {
		return "", fmt.Errorf("create segments dir: %w", err)
	}

	cfg.Threads = r.threadsPerWorker
	tasks := make([]renderTask, 0, len(segments)+1)
	segmentPaths := make([]string, len(segments))

	for i, seg := range segments {
		segPath := filepath.Join(segmentsDir, fmt.Sprintf("seg_%04d.mp4", seg.Index))
		segmentPaths[i] = segPath
		args, err := BuildSegmentVideoArgs(cfg, plan, seg, segPath+".tmp")
		if err != nil {
			return "", fmt.Errorf("build segment %d args: %w", seg.Index, err)
		}
		tasks = append(tasks, renderTask{
			index:       i,
			durationSec: seg.DurationSeconds(),
			outputPath:  segPath,
			args:        args,
		})
	}

	audioPath := filepath.Join(segmentsDir, "audio.mp4")
	audioArgs, err := BuildAudioArgs(cfg, plan, audioPath+".tmp")
	if err != nil {
		return "", fmt.Errorf("build audio args: %w", err)
	}
	tasks = append(tasks, renderTask{
		index:       len(segments),
		durationSec: plan.DurationSeconds,
		outputPath:  audioPath,
		args:        audioArgs,
	})

	taskProgress := make([]float64, len(tasks))
	var progressMu sync.Mutex
	reportAggregateProgress := func(taskIdx int, taskPct float64) {
		if onProgress == nil {
			return
		}
		progressMu.Lock()
		taskProgress[taskIdx] = taskPct
		var sum float64
		for _, p := range taskProgress {
			sum += p
		}
		// Parallel tasks account for 0..90%, concat/mux accounts for 90..100%.
		overall := (sum / float64(len(tasks))) * 0.90
		if overall > 90.0 {
			overall = 90.0
		}
		onProgress(overall)
		progressMu.Unlock()
	}

	taskCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	var errMu sync.Mutex
	var firstErr error
	var wg sync.WaitGroup

	for _, t := range tasks {
		t := t
		wg.Add(1)
		go func() {
			defer wg.Done()
			select {
			case r.globalSem <- struct{}{}:
				defer func() { <-r.globalSem }()
			case <-taskCtx.Done():
				return
			}

			if r.isValidReusableOutput(taskCtx, t.outputPath) {
				reportAggregateProgress(t.index, 100.0)
				return
			}

			tmpPath := t.outputPath + ".tmp"
			err := r.runFFmpeg(taskCtx, t.args, t.durationSec, func(pct float64) {
				reportAggregateProgress(t.index, pct)
			})
			if err != nil {
				_ = os.Remove(tmpPath)
				errMu.Lock()
				if firstErr == nil {
					firstErr = err
					cancel()
				}
				errMu.Unlock()
				return
			}
			if err := os.Rename(tmpPath, t.outputPath); err != nil {
				errMu.Lock()
				if firstErr == nil {
					firstErr = fmt.Errorf("finalize segment %s: %w", filepath.Base(t.outputPath), err)
					cancel()
				}
				errMu.Unlock()
				return
			}
			reportAggregateProgress(t.index, 100.0)
		}()
	}

	wg.Wait()
	if firstErr != nil {
		return "", firstErr
	}
	if ctx.Err() != nil {
		return "", ctx.Err()
	}

	concatListPath := filepath.Join(segmentsDir, "concat.txt")
	var concatBuf strings.Builder
	for _, segPath := range segmentPaths {
		// Paths in concat.txt are resolved relative to concat.txt's directory (segmentsDir).
		escaped := strings.ReplaceAll(filepath.Base(segPath), "'", "'\\''")
		concatBuf.WriteString(fmt.Sprintf("file '%s'\n", escaped))
	}
	if err := os.WriteFile(concatListPath, []byte(concatBuf.String()), 0600); err != nil {
		return "", fmt.Errorf("write concat list: %w", err)
	}

	muxArgs := BuildConcatMuxArgs(concatListPath, audioPath, outputPath)
	if err := r.runFFmpeg(ctx, muxArgs, plan.DurationSeconds, nil); err != nil {
		return "", fmt.Errorf("concat and mux segments: %w", err)
	}

	if onProgress != nil {
		progressMu.Lock()
		onProgress(100.0)
		progressMu.Unlock()
	}

	return outputPath, nil
}
