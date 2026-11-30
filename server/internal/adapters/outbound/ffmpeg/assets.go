package ffmpeg

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sync"

	"server/internal/domain/export"
)

func (r *Runner) retrieveAndProbeAssets(
	ctx context.Context,
	manifest export.Manifest,
	scratchDir string,
) (map[string]string, map[string]bool, map[string]bool, error) {
	sourcesDir := filepath.Join(scratchDir, "sources")
	if err := os.MkdirAll(sourcesDir, 0700); err != nil {
		return nil, nil, nil, fmt.Errorf("create sources dir: %w", err)
	}

	sourcePaths := make(map[string]string, len(manifest.Assets))
	sourceHasAudio := make(map[string]bool, len(manifest.Assets))
	sourceHasVideo := make(map[string]bool, len(manifest.Assets))

	var mu sync.Mutex
	var firstErr error
	var wg sync.WaitGroup
	sem := make(chan struct{}, r.maxWorkers)

	dlCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	for id, a := range manifest.Assets {
		id, a := id, a
		wg.Add(1)
		go func() {
			defer wg.Done()
			select {
			// book a slot by adding to semaphore
			case sem <- struct{}{}:
				// release the slot
				defer func() { <-sem }()
			case <-dlCtx.Done():
				return
			}

			ext := filepath.Ext(a.Name)
			if ext == "" {
				ext = ".media"
			}
			localPath := filepath.Join(sourcesDir, id+ext)
			if _, err := os.Stat(localPath); os.IsNotExist(err) {
				if err := r.objectStore.Download(dlCtx, a.ObjectKey, localPath); err != nil {
					mu.Lock()
					if firstErr == nil {
						firstErr = fmt.Errorf("retrieve asset %s: %w", id, err)
						cancel()
					}
					mu.Unlock()
					return
				}
			}

			hasAudio := a.Kind == "audio" || a.Kind == "video"
			hasVideo := a.Kind == "video" || a.Kind == "image"
			if r.prober != nil {
				if probeRes, err := r.prober.Probe(dlCtx, localPath); err == nil {
					hasAudio = false
					hasVideo = false
					for _, stream := range probeRes.Streams {
						if stream.CodecType == "audio" {
							hasAudio = true
						}
						if stream.CodecType == "video" {
							hasVideo = true
						}
					}
				}
			}

			mu.Lock()
			sourcePaths[id] = localPath
			sourceHasAudio[id] = hasAudio
			sourceHasVideo[id] = hasVideo
			mu.Unlock()
		}()
	}

	wg.Wait()
	if firstErr != nil {
		return nil, nil, nil, firstErr
	}
	return sourcePaths, sourceHasAudio, sourceHasVideo, nil
}
