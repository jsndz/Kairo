package project_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"sync"
	"testing"
	"time"

	"server/internal/app/project"
	"server/internal/domain/asset"
	domErrors "server/internal/domain/errors"
	"server/internal/domain/record"
	"server/internal/domain/timeline"
)

type memoryCatalog struct {
	mu   sync.Mutex
	data record.Metadata
}

func (m *memoryCatalog) Read() (record.Metadata, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.data, nil
}

func (m *memoryCatalog) Save(data record.Metadata) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.data = data
	return nil
}

type memoryLog struct {
	mu     sync.Mutex
	rows   []record.Record
	failOn bool
}

func (m *memoryLog) Read() ([]record.Record, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	cp := make([]record.Record, len(m.rows))
	copy(cp, m.rows)
	return cp, nil
}

func (m *memoryLog) Append(r record.Record) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.failOn {
		return domErrors.ErrUnavailable
	}
	m.rows = append(m.rows, r)
	return nil
}

type mockObjects struct {
	data   map[string]asset.ObjectInfo
	copies int
}

func (o *mockObjects) Bucket() string { return "test" }
func (o *mockObjects) UploadPolicy(_ context.Context, key string, _ asset.Source) (asset.Upload, error) {
	return asset.Upload{URL: "https://minio.invalid", Fields: map[string]string{"key": key}}, nil
}
func (o *mockObjects) Stat(_ context.Context, key string) (asset.ObjectInfo, error) {
	if v, ok := o.data[key]; ok {
		return v, nil
	}
	return asset.ObjectInfo{}, domErrors.ErrNotFound
}
func (o *mockObjects) Promote(_ context.Context, stage, key, etag string) error {
	if o.data[stage].ETag != etag {
		return domErrors.ErrConflict
	}
	o.data[key] = o.data[stage]
	o.copies++
	return nil
}
func (o *mockObjects) ReadURL(context.Context, string) (string, error) {
	return "https://minio.invalid/file", nil
}
func (o *mockObjects) Download(context.Context, string, string) error { return nil }
func (o *mockObjects) Upload(context.Context, string, string, string) error { return nil }

func setup(t *testing.T) (*project.Service, *memoryCatalog, *memoryLog, *mockObjects) {
	t.Helper()
	c := &memoryCatalog{data: record.Metadata{ID: "test-proj", Assets: make(map[string]asset.Asset)}}
	l := &memoryLog{}
	o := &mockObjects{data: make(map[string]asset.ObjectInfo)}
	s, err := project.Open(c, l, nil, o, 1024)
	if err != nil {
		t.Fatal(err)
	}
	return s, c, l, o
}

func sampleSource() asset.Source {
	return asset.Source{
		Name:     "cut.mp4",
		Kind:     "video",
		MIME:     "video/mp4",
		Bytes:    100,
		Frames:   300,
		Duration: 10,
		Width:    1280,
		Height:   720,
	}
}

func makeEdit(id, kind, data string, rev uint64) timeline.Edit {
	return timeline.Edit{ID: id, Type: kind, Payload: json.RawMessage(data), ExpectedRevision: &rev}
}

func TestRegisterUploadRetryAndImmutableCompletion(t *testing.T) {
	ctx := context.Background()
	s, c, _, o := setup(t)
	bad := sampleSource()
	bad.Bytes = 1025
	if _, err := s.Register(bad); !errors.Is(err, domErrors.ErrInvalid) {
		t.Fatalf("invalid size: %v", err)
	}
	a, err := s.Register(sampleSource())
	if err != nil || a.Status != "pending" {
		t.Fatalf("register: %+v %v", a, err)
	}
	if got, _ := c.Read(); got.Assets[a.ID] != a {
		t.Fatal("register was not persisted")
	}
	a, first, err := s.Begin(ctx, a.ID)
	if err != nil || a.Status != "uploading" || first.Fields["key"] == a.ObjectKey {
		t.Fatalf("begin: %+v %+v %v", a, first, err)
	}
	if a, err = s.Fail(a.ID, a.Attempt); err != nil || a.Status != "failed" {
		t.Fatalf("fail: %+v %v", a, err)
	}
	a, second, err := s.Begin(ctx, a.ID)
	if err != nil || a.Attempt == first.Fields["key"] || second.Fields["key"] == first.Fields["key"] {
		t.Fatalf("retry: %+v %+v", first, second)
	}
	key := second.Fields["key"]
	o.data[key] = asset.ObjectInfo{Size: a.Bytes, MIME: a.MIME, ETag: "accepted"}
	if a, err = s.Complete(ctx, a.ID, a.Attempt); err != nil || a.Status != "completed" {
		t.Fatalf("complete: %+v %v", a, err)
	}
	if o.copies != 1 || o.data[a.ObjectKey].ETag != "accepted" {
		t.Fatalf("copied wrong object: %+v", o.data)
	}
	if a, err = s.Complete(ctx, a.ID, a.Attempt); err != nil || a.Status != "completed" {
		t.Fatal("complete not idempotent")
	}
	o.data[key] = asset.ObjectInfo{Size: a.Bytes, MIME: a.MIME, ETag: "overwritten staging"}
	if _, err = s.Complete(ctx, a.ID, a.Attempt); err != nil {
		t.Fatal(err)
	}
	if o.copies != 1 || o.data[a.ObjectKey].ETag != "accepted" {
		t.Fatal("completion rewrote the original")
	}
}

func TestReplayPreservesPendingReferencesAndHistory(t *testing.T) {
	s, c, l, o := setup(t)
	a, err := s.Register(sampleSource())
	if err != nil {
		t.Fatal(err)
	}
	add := fmt.Sprintf(`{"clip":{"id":"a","trackId":"video-1","mediaId":%q,"at":0,"offset":0,"length":60,"volume":1}}`, a.ID)
	first := makeEdit("add", "add", add, 0)
	for _, op := range []timeline.Edit{first, makeEdit("split", "split", `{"clipId":"a","frame":30,"rightId":"b"}`, 1), makeEdit("undo", "undo", `{}`, 2)} {
		if _, err = s.Commit(op); err != nil {
			t.Fatal(err)
		}
	}
	original := s.Get()
	reopened, err := project.Open(c, l, nil, o, 1024)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(original, reopened.Get()) || reopened.Get().Project.Assets[a.ID].Status != "pending" {
		t.Fatal("replay changed state")
	}
	if _, err = reopened.Commit(first); err != nil || reopened.Get().Revision != 3 {
		t.Fatal("replay lost idempotency")
	}
	if _, err = reopened.Commit(makeEdit("stale", "reset", `{}`, 1)); !errors.Is(err, domErrors.ErrConflict) {
		t.Fatal("accepted stale revision")
	}
}

func TestLogWriteFailureBlocksFurtherEdits(t *testing.T) {
	s, _, l, _ := setup(t)
	l.mu.Lock()
	l.failOn = true
	l.mu.Unlock()

	if _, err := s.Commit(makeEdit("fail", "reset", `{}`, 0)); !errors.Is(err, domErrors.ErrUnavailable) {
		t.Fatalf("expected unavailable: %v", err)
	}
	if _, err := s.Commit(makeEdit("retry", "reset", `{}`, 0)); !errors.Is(err, domErrors.ErrUnavailable) {
		t.Fatalf("expected blocked service: %v", err)
	}
}

func TestRecoveryRejectsNonContiguousSequence(t *testing.T) {
	s, c, l, o := setup(t)
	if _, err := s.Commit(makeEdit("first", "rename", `{"name":"First"}`, 0)); err != nil {
		t.Fatal(err)
	}
	_ = l.Append(record.Record{
		ID:        "gap",
		ProjectID: s.Get().ID,
		Sequence:  3, // sequence 2 missing
		Timestamp: time.Now().UTC(),
		Type:      "reset",
		Payload:   []byte(`{}`),
	})
	if _, err := project.Open(c, l, nil, o, 1024); err == nil {
		t.Fatal("allowed sequence gap")
	}
}

func TestConcurrentCommitRace(t *testing.T) {
	s, _, _, _ := setup(t)
	var wg sync.WaitGroup
	successes := 0
	var mu sync.Mutex
	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			op := makeEdit(fmt.Sprintf("op-%d", idx), "rename", fmt.Sprintf(`{"name":"Name %d"}`, idx), 0)
			if _, err := s.Commit(op); err == nil {
				mu.Lock()
				successes++
				mu.Unlock()
			}
		}(i)
	}
	wg.Wait()
	if successes != 1 {
		t.Fatalf("expected exactly 1 successful commit at revision 0, got %d", successes)
	}
}

type mockOwnershipChecker struct {
	allowed map[string]string // clipID -> allowed clientID
}

func (m *mockOwnershipChecker) IsAllowed(clientID, clipID string) bool {
	owner, ok := m.allowed[clipID]
	if !ok {
		return true // unassigned
	}
	return owner == clientID
}

func TestCommitAuthor_OwnershipEnforcement(t *testing.T) {
	s, _, _, _ := setup(t)

	checker := &mockOwnershipChecker{
		allowed: map[string]string{
			"clip-a": "alice",
			"clip-b": "bob",
		},
	}

	// 1. Author alice tries to edit bob clip -> rejected with ErrConflict
	editBobClip := makeEdit("edit-1", "move", `{"clipId":"clip-b","trackId":"video-1","at":10}`, 0)
	_, err := s.CommitAuthor(editBobClip, "alice", checker)
	if !errors.Is(err, domErrors.ErrConflict) {
		t.Fatalf("expected ErrConflict for editing peer clip, got %v", err)
	}

	// 2. Global/structural edit (rename) by alice -> allowed regardless of clip ownership
	renameEdit := makeEdit("edit-2", "rename", `{"name":"Project Alpha"}`, 0)
	st, err := s.CommitAuthor(renameEdit, "alice", checker)
	if err != nil {
		t.Fatalf("expected rename to succeed, got %v", err)
	}
	if st.Revision != 1 {
		t.Fatalf("expected revision 1 after rename, got %d", st.Revision)
	}
}

func TestAddAudioTrackAndDeleteVideoTrack(t *testing.T) {
	s, _, _, _ := setup(t)

	// 1. Add audio track
	addAudio := makeEdit("edit-add-audio", "add-track", `{"trackId":"audio-2","kind":"audio"}`, 0)
	st, err := s.Commit(addAudio)
	if err != nil {
		t.Fatalf("Failed to add audio track: %v", err)
	}
	if len(st.Project.Tracks) != 3 {
		t.Fatalf("Expected 3 tracks after add-audio, got %d: %+v", len(st.Project.Tracks), st.Project.Tracks)
	}

	// 2. Delete video track
	delVideo := makeEdit("edit-del-video", "delete-track", `{"trackId":"video-1"}`, 1)
	st, err = s.Commit(delVideo)
	if err != nil {
		t.Fatalf("Failed to delete video track: %v", err)
	}
	if len(st.Project.Tracks) != 2 {
		t.Fatalf("Expected 2 tracks after delete-video, got %d: %+v", len(st.Project.Tracks), st.Project.Tracks)
	}
}
