package project

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	domErrors "server/internal/domain/errors"
	"server/internal/domain/record"
	"server/internal/domain/timeline"
	"server/internal/ports"
)

// Commit appends an edit to the log and applies it to state.
func (s *Service) Commit(e timeline.Edit) (ports.State, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	st, _, err := s.commitLocked(e)
	return st, err
}

func (s *Service) commitLocked(e timeline.Edit) (ports.State, record.Record, error) {
	if s.blocked {
		return ports.State{}, record.Record{}, domErrors.ErrUnavailable
	}

	if strings.TrimSpace(e.ID) == "" || len(e.ID) > 128 || e.ExpectedRevision == nil {
		return ports.State{}, record.Record{}, fmt.Errorf("%w: operation ID and revision are required", domErrors.ErrInvalid)
	}

	canonicalPayload, err := canonicalizePayload(e.Payload)
	if err != nil {
		return ports.State{}, record.Record{}, err
	}

	if existing, exists := s.byID[e.ID]; exists {
		if existing.Type != e.Type || !bytes.Equal(existing.Payload, canonicalPayload) {
			return ports.State{}, record.Record{}, fmt.Errorf("%w: operation ID already used with different payload", domErrors.ErrConflict)
		}
		return s.state(), existing, nil
	}

	if *e.ExpectedRevision != s.revision {
		return ports.State{}, record.Record{}, fmt.Errorf("%w: project revision changed", domErrors.ErrConflict)
	}

	row := record.Record{
		ID:        e.ID,
		ProjectID: s.meta.ID,
		Sequence:  s.revision + 1,
		Timestamp: time.Now().UTC(),
		Type:      e.Type,
		Payload:   canonicalPayload,
	}

	nextTimeline, err := s.reduce(row)
	if err != nil {
		return ports.State{}, record.Record{}, fmt.Errorf("%w: %v", domErrors.ErrInvalid, err)
	}

	if err := s.log.Append(row); err != nil {
		s.blocked = true
		return ports.State{}, record.Record{}, fmt.Errorf("%w: append operation: %v", domErrors.ErrUnavailable, err)
	}

	s.accept(row, nextTimeline)

	if s.revision-s.lastSnapshotRev >= snapshotInterval {
		s.saveSnapshot()
	}

	return s.state(), row, nil
}

func (s *Service) accept(r record.Record, next timeline.Timeline) {
	s.byID[r.ID] = r
	s.revision = r.Sequence
	s.timeline = next
}

// reduce is just computing the updated timeline in memory
func (s *Service) reduce(row record.Record) (timeline.Timeline, error) {
	return timeline.Apply(s.timeline, s.meta.Assets, row)
}

func canonicalizePayload(raw json.RawMessage) ([]byte, error) {
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil || fields == nil {
		return nil, fmt.Errorf("%w: payload must be a JSON object", domErrors.ErrInvalid)
	}

	var data any
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	if err := decoder.Decode(&data); err != nil {
		return nil, domErrors.ErrInvalid
	}
	return json.Marshal(data)
}
