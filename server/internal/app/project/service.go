package project

import (
	"fmt"
	"io"
	"maps"
	"sync"
	"time"

	"server/internal/domain/record"
	"server/internal/domain/timeline"
	"server/internal/ports"
)

// Service manages authoritative project state and lifecycle.
type Service struct {
	mu              sync.Mutex
	meta            record.Metadata
	catalog         ports.CatalogRepository
	log             ports.OperationLogRepository
	snapshots       ports.SnapshotRepository
	objects         ports.ObjectStore
	byID            map[string]record.Record
	authors         *authorHistory
	timeline        timeline.Timeline
	revision        uint64
	lastSnapshotRev uint64
	blocked         bool
	maxUpload       int64
}

// Open loads metadata, restores the latest snapshot, and replays delta operations.
func Open(catalog ports.CatalogRepository, log ports.OperationLogRepository, snapshots ports.SnapshotRepository, objects ports.ObjectStore, maxUpload int64) (*Service, error) {
	s := &Service{
		catalog:   catalog,
		log:       log,
		snapshots: snapshots,
		objects:   objects,
		byID:      make(map[string]record.Record),
		authors:   newAuthorHistory(),
		timeline:  timeline.Empty(),
		maxUpload: maxUpload,
	}

	snapSeq := s.loadLatestSnapshot()

	rows, err := s.readLogRecords(snapSeq)
	if err != nil {
		return nil, fmt.Errorf("read operations: %w", err)
	}

	meta, err := s.loadOrCreateMetadata(snapSeq > 0 || len(rows) > 0)
	if err != nil {
		return nil, err
	}
	s.meta = meta

	if err := s.replayLog(rows); err != nil {
		return nil, err
	}

	return s, nil
}

// Get returns current project state snapshot.
func (s *Service) Get() ports.State {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.state()
}

// ProjectID returns project ID.
func (s *Service) ProjectID() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.meta.ID
}

// Metadata returns lightweight project metadata for catalogs and dashboards.
func (s *Service) Metadata() record.ProjectMetadata {
	s.mu.Lock()
	defer s.mu.Unlock()
	st := s.state()
	name := st.Project.Name
	if name == "" {
		name = "Untitled Project"
	}
	return record.ProjectMetadata{
		ID:        st.ID,
		Name:      name,
		Revision:  st.Revision,
		Clips:     len(st.Project.Clips),
		Assets:    len(st.Project.Assets),
		CreatedAt: time.Now().UTC(),
		UpdatedAt: time.Now().UTC(),
	}
}

// GetOpsSince returns operations after sinceSeq.
func (s *Service) GetOpsSince(sinceSeq uint64) ([]record.Record, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.readLogRecords(sinceSeq)
}

// Close flushes snapshots and safely releases storage resources.
func (s *Service) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.saveSnapshot()

	if closer, ok := s.log.(io.Closer); ok {
		_ = closer.Close()
	}
	if closer, ok := s.catalog.(io.Closer); ok {
		_ = closer.Close()
	}
	return nil
}

// state serializes active state. Caller must hold s.mu.
func (s *Service) state() ports.State {
	out := ports.State{
		ID:       s.meta.ID,
		Revision: s.revision,
	}
	out.Project.Timeline = s.timeline
	out.Project.Assets = maps.Clone(s.meta.Assets)
	return out
}
