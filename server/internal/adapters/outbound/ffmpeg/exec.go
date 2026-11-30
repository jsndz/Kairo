package ffmpeg

import (
	"bufio"
	"context"
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
)

func (r *Runner) isValidReusableOutput(ctx context.Context, path string) bool {
	info, err := os.Stat(path)
	if err != nil || info.Size() == 0 {
		return false
	}
	if r.prober == nil {
		return false
	}
	res, err := r.prober.Probe(ctx, path)
	return err == nil && len(res.Streams) > 0 && res.DurationSeconds > 0
}

func (r *Runner) runFFmpeg(ctx context.Context, args []string, durationSec float64, onProgress func(percent float64)) error {
	cmd := exec.CommandContext(ctx, r.ffmpegPath, args...)

	stdoutPipe, err := cmd.StdoutPipe()
	if err != nil {
		return fmt.Errorf("stdout pipe: %w", err)
	}
	stderrPipe, err := cmd.StderrPipe()
	if err != nil {
		return fmt.Errorf("stderr pipe: %w", err)
	}

	if err := cmd.Start(); err != nil {
		return fmt.Errorf("start ffmpeg: %w", err)
	}

	totalDurationUs := int64(durationSec * 1_000_000)
	if totalDurationUs <= 0 {
		totalDurationUs = 1
	}

	var pipeWg sync.WaitGroup
	pipeWg.Add(2)

	go func() {
		defer pipeWg.Done()
		scanner := bufio.NewScanner(stdoutPipe)
		for scanner.Scan() {
			line := scanner.Text()
			if strings.HasPrefix(line, "out_time_us=") {
				valStr := strings.TrimPrefix(line, "out_time_us=")
				if us, err := strconv.ParseInt(valStr, 10, 64); err == nil && totalDurationUs > 0 {
					p := float64(us) / float64(totalDurationUs) * 100.0
					if p > 100.0 {
						p = 100.0
					}
					if p < 0.0 {
						p = 0.0
					}
					if onProgress != nil {
						onProgress(p)
					}
				}
			}
		}
	}()

	var stderrBuf strings.Builder
	go func() {
		defer pipeWg.Done()
		errScanner := bufio.NewScanner(stderrPipe)
		for errScanner.Scan() {
			stderrBuf.WriteString(errScanner.Text() + "\n")
		}
	}()

	pipeWg.Wait()
	if err := cmd.Wait(); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return fmt.Errorf("ffmpeg execution failed: %w (details: %s)", err, stderrBuf.String())
	}
	return nil
}
