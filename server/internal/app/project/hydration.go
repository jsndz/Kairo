package project

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"os"

	"server/internal/domain/asset"
	"server/internal/domain/record"
	"server/internal/domain/timeline"
)

const snapshotInterval = 500

func (s *Service) loadLatestSnapshot() uint64 {
	if s.snapshots == nil {
		return 0
	}
	snap, err := s.snapshots.GetLatestSnapshot()
	if err != nil || snap == nil || snap.Sequence == 0 {
		return 0
	}
	var snapState struct {
		Revision uint64            `json:"revision"`
		Timeline timeline.Timeline `json:"timeline"`
	}
	if err := json.Unmarshal(snap.State, &snapState); err != nil || snapState.Revision == 0 {
		return 0
	}
	s.revision = snapState.Revision
	s.timeline = snapState.Timeline
	s.lastSnapshotRev = snapState.Revision
	return snapState.Revision
}

func (s *Service) saveSnapshot() {
	if s.snapshots == nil || s.revision <= s.lastSnapshotRev {
		return
	}
	snapPayload, err := json.Marshal(map[string]any{
		"revision": s.revision,
		"timeline": s.timeline,
	})
	if err == nil {
		_ = s.snapshots.SaveSnapshot(s.revision, snapPayload)
		s.lastSnapshotRev = s.revision
	}
}

func (s *Service) readLogRecords(sinceSeq uint64) ([]record.Record, error) {
	if sinceSeq > 0 {
		if deltaLog, ok := s.log.(record.DeltaLogReader); ok {
			return deltaLog.ReadSince(sinceSeq)
		}
		all, err := s.log.Read()
		if err != nil {
			return nil, err
		}
		var delta []record.Record
		for _, r := range all {
			if r.Sequence > sinceSeq {
				delta = append(delta, r)
			}
		}
		return delta, nil
	}
	return s.log.Read()
}

func (s *Service) loadOrCreateMetadata(hasExistingLog bool) (record.Metadata, error) {
	meta, err := s.catalog.Read()
	if err == nil {
		return meta, validateMetadata(meta)
	}

	if errors.Is(err, os.ErrNotExist) {
		if hasExistingLog {
			return record.Metadata{}, fmt.Errorf("project metadata is missing for an existing log")
		}
		newMeta := record.Metadata{
			ID:     rand.Text(),
			Assets: make(map[string]asset.Asset),
		}
		if err := s.catalog.Save(newMeta); err != nil {
			return record.Metadata{}, fmt.Errorf("initialize metadata: %w", err)
		}
		return newMeta, nil
	}

	return record.Metadata{}, fmt.Errorf("read metadata: %w", err)
}

func validateMetadata(meta record.Metadata) error {
	if meta.ID == "" || meta.Assets == nil {
		return fmt.Errorf("invalid project metadata")
	}

	for id, a := range meta.Assets {
		if id == "" || id != a.ID || a.Frames < 1 || a.ObjectKey == "" || a.Bucket == "" || a.CreatedAt.IsZero() {
			return fmt.Errorf("invalid metadata for asset %q", id)
		}
		if a.Kind != "video" && a.Kind != "audio" && a.Kind != "image" {
			return fmt.Errorf("invalid media kind for asset %q", id)
		}
		if a.Status != "pending" && a.Status != "uploading" && a.Status != "failed" && a.Status != "completed" {
			return fmt.Errorf("invalid status for asset %q", id)
		}
	}
	return nil
}

func (s *Service) replayLog(rows []record.Record) error {
	for _, row := range rows {
		if row.ProjectID != s.meta.ID || row.Sequence != s.revision+1 || row.ID == "" || row.Timestamp.IsZero() {
			return fmt.Errorf("invalid operation at sequence %d", s.revision+1)
		}
		if _, exists := s.byID[row.ID]; exists {
			return fmt.Errorf("duplicate operation ID %q at sequence %d", row.ID, row.Sequence)
		}

		next, err := s.reduce(row)
		if err != nil {
			return fmt.Errorf("replay sequence %d: %w", row.Sequence, err)
		}
		s.accept(row, next)
	}
	return nil
}
