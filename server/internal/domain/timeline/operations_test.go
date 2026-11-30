package timeline_test

import (
	"encoding/json"
	"testing"

	"server/internal/domain/asset"
	"server/internal/domain/record"
	"server/internal/domain/timeline"
)

func TestAddAndDeleteTrack(t *testing.T) {
	tl := timeline.Timeline{
		Name: "Project",
		Tracks: []timeline.Track{
			{ID: "track-1", Kind: "video"},
		},
		Clips: []timeline.Clip{
			{ID: "c1", TrackID: "track-1", MediaID: "m1", At: 0, Offset: 0, Length: 50, Volume: 1.0},
		},
	}
	assets := map[string]asset.Asset{
		"m1": {ID: "m1", Kind: "video", Frames: 100},
		"m2": {ID: "m2", Kind: "audio", Frames: 100},
	}

	// 1. Add audio track
	addAudioOp := record.Record{
		ID:      "op-1",
		Type:    "add-track",
		Payload: json.RawMessage(`{"trackId":"audio-1","kind":"audio"}`),
	}
	next, err := timeline.Apply(tl, assets, addAudioOp)
	if err != nil {
		t.Fatalf("Add audio track failed: %v", err)
	}
	if len(next.Tracks) != 2 || next.Tracks[1].Kind != "audio" || next.Tracks[1].ID != "audio-1" {
		t.Fatalf("Unexpected tracks after add-track: %+v", next.Tracks)
	}

	// 2. Add clip on audio track
	addClipOp := record.Record{
		ID:   "op-2",
		Type: "add",
		Payload: json.RawMessage(`{"clip":{"id":"c2","trackId":"audio-1","mediaId":"m2","at":0,"offset":0,"length":50,"volume":0.8}}`),
	}
	next, err = timeline.Apply(next, assets, addClipOp)
	if err != nil {
		t.Fatalf("Add clip failed: %v", err)
	}
	if len(next.Clips) != 2 {
		t.Fatalf("Expected 2 clips, got %d", len(next.Clips))
	}

	// 3. Delete track-1 (cascading clip c1)
	delTrackOp := record.Record{
		ID:      "op-3",
		Type:    "delete-track",
		Payload: json.RawMessage(`{"trackId":"track-1"}`),
	}
	next, err = timeline.Apply(next, assets, delTrackOp)
	if err != nil {
		t.Fatalf("Delete track failed: %v", err)
	}
	if len(next.Tracks) != 1 || next.Tracks[0].ID != "audio-1" {
		t.Fatalf("Unexpected tracks after delete-track: %+v", next.Tracks)
	}
	if len(next.Clips) != 1 || next.Clips[0].ID != "c2" {
		t.Fatalf("Expected only c2 remaining, got %+v", next.Clips)
	}

	// 4. Attempt to delete last remaining track (should fail)
	delLastOp := record.Record{
		ID:      "op-4",
		Type:    "delete-track",
		Payload: json.RawMessage(`{"trackId":"audio-1"}`),
	}
	_, err = timeline.Apply(next, assets, delLastOp)
	if err == nil {
		t.Fatalf("Expected error deleting last track, got nil")
	}
}

func TestRippleDeleteTrackStateAndClipStyle(t *testing.T) {
	tl := timeline.Timeline{
		Name: "Project",
		Tracks: []timeline.Track{
			{ID: "v1", Kind: "video"},
		},
		Clips: []timeline.Clip{
			{ID: "c1", TrackID: "v1", MediaID: "m1", At: 0, Offset: 0, Length: 30, Volume: 1.0},
			{ID: "c2", TrackID: "v1", MediaID: "m1", At: 40, Offset: 0, Length: 20, Volume: 1.0},
		},
	}
	assets := map[string]asset.Asset{
		"m1": {ID: "m1", Kind: "video", Frames: 100},
	}

	// 1. Ripple delete c1 -> c2 shifts left by 30 (from 40 to 10)
	rippleOp := record.Record{
		ID:      "op-r1",
		Type:    "ripple-delete",
		Payload: json.RawMessage(`{"clipId":"c1"}`),
	}
	afterRipple, err := timeline.Apply(tl, assets, rippleOp)
	if err != nil {
		t.Fatalf("ripple-delete failed: %v", err)
	}
	if len(afterRipple.Clips) != 1 || afterRipple.Clips[0].ID != "c2" || afterRipple.Clips[0].At != 10 {
		t.Fatalf("expected c2 at frame 10 after ripple-delete, got %+v", afterRipple.Clips)
	}

	// 2. Inverse of ripple-delete restores c1 and shifts c2 back to 40
	invEdit, err := timeline.ComputeInverse(tl, rippleOp)
	if err != nil {
		t.Fatalf("ComputeInverse(ripple-delete) failed: %v", err)
	}
	restored, err := timeline.Apply(afterRipple, assets, record.Record{ID: "op-r2", Type: invEdit.Type, Payload: invEdit.Payload})
	if err != nil {
		t.Fatalf("apply inverse ripple-restore failed: %v", err)
	}
	if len(restored.Clips) != 2 {
		t.Fatalf("expected 2 clips after ripple-restore, got %d", len(restored.Clips))
	}

	// 3. Clip style (fades, transform, speed)
	styleOp := record.Record{
		ID:      "op-s1",
		Type:    "clip-style",
		Payload: json.RawMessage(`{"clipId":"c1","fadeIn":10,"fadeOut":15,"opacity":0.5,"scale":0.75,"x":40,"y":-20,"speed":1.5}`),
	}
	styled, err := timeline.Apply(tl, assets, styleOp)
	if err != nil {
		t.Fatalf("clip-style failed: %v", err)
	}
	if styled.Clips[0].FadeIn != 10 || styled.Clips[0].Speed != 1.5 || *styled.Clips[0].Opacity != 0.5 {
		t.Fatalf("unexpected clip style: %+v", styled.Clips[0])
	}

	// 4. Lock track -> subsequent clip edits rejected
	lockOp := record.Record{
		ID:      "op-l1",
		Type:    "track-state",
		Payload: json.RawMessage(`{"trackId":"v1","muted":true,"locked":true}`),
	}
	locked, err := timeline.Apply(styled, assets, lockOp)
	if err != nil {
		t.Fatalf("track-state failed: %v", err)
	}
	if !locked.Tracks[0].Muted || !locked.Tracks[0].Locked {
		t.Fatalf("expected track muted and locked: %+v", locked.Tracks[0])
	}
	if _, err := timeline.Apply(locked, assets, record.Record{
		ID:      "op-m1",
		Type:    "move",
		Payload: json.RawMessage(`{"clipId":"c1","trackId":"v1","at":5}`),
	}); err == nil {
		t.Fatal("expected move on locked track to fail")
	}

	// 5. Rename & reorder tracks
	tl2 := timeline.Timeline{
		Name: "Project",
		Tracks: []timeline.Track{
			{ID: "v1", Kind: "video"},
			{ID: "a1", Kind: "audio"},
		},
	}
	renamed, err := timeline.Apply(tl2, assets, record.Record{
		ID:      "op-rt1",
		Type:    "rename-track",
		Payload: json.RawMessage(`{"trackId":"v1","name":"Main Cam"}`),
	})
	if err != nil || renamed.Tracks[0].Name != "Main Cam" {
		t.Fatalf("rename-track failed: %v %+v", err, renamed.Tracks)
	}
	reordered, err := timeline.Apply(renamed, assets, record.Record{
		ID:      "op-ro1",
		Type:    "reorder-tracks",
		Payload: json.RawMessage(`{"trackIds":["a1","v1"]}`),
	})
	if err != nil || reordered.Tracks[0].ID != "a1" {
		t.Fatalf("reorder-tracks failed: %v %+v", err, reordered.Tracks)
	}
}
