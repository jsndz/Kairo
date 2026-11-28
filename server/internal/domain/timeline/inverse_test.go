package timeline_test

import (
	"encoding/json"
	"reflect"
	"testing"

	"server/internal/domain/asset"
	"server/internal/domain/record"
	"server/internal/domain/timeline"
)

func testAssets() map[string]asset.Asset {
	return map[string]asset.Asset{
		"asset-1": {
			Source: asset.Source{
				Name:   "video.mp4",
				Kind:   "video",
				Frames: 300,
			},
			ID:     "asset-1",
			Status: "completed",
		},
	}
}

func TestComputeInverse_RoundTrip(t *testing.T) {
	assets := testAssets()
	base := timeline.Timeline{
		Name: "Project",
		Tracks: []timeline.Track{
			{ID: "v1", Kind: "video"},
			{ID: "v2", Kind: "video"},
		},
		Clips: []timeline.Clip{
			{ID: "c1", TrackID: "v1", MediaID: "asset-1", At: 0, Offset: 0, Length: 100, Volume: 1.0},
		},
	}

	cases := []struct {
		name string
		row  record.Record
	}{
		{
			name: "move",
			row: record.Record{
				Type:    "move",
				Payload: json.RawMessage(`{"clipId":"c1","trackId":"v2","at":50}`),
			},
		},
		{
			name: "trim",
			row: record.Record{
				Type:    "trim",
				Payload: json.RawMessage(`{"clipId":"c1","at":10,"offset":10,"length":60}`),
			},
		},
		{
			name: "volume",
			row: record.Record{
				Type:    "volume",
				Payload: json.RawMessage(`{"clipId":"c1","volume":0.35}`),
			},
		},
		{
			name: "split_and_merge",
			row: record.Record{
				Type:    "split",
				Payload: json.RawMessage(`{"clipId":"c1","frame":40,"rightId":"c2"}`),
			},
		},
		{
			name: "delete_and_add",
			row: record.Record{
				Type:    "delete",
				Payload: json.RawMessage(`{"clipId":"c1"}`),
			},
		},
		{
			name: "add_and_delete",
			row: record.Record{
				Type:    "add",
				Payload: json.RawMessage(`{"clip":{"id":"c3","trackId":"v2","mediaId":"asset-1","at":20,"offset":0,"length":50,"volume":1}}`),
			},
		},
		{
			name: "rename",
			row: record.Record{
				Type:    "rename",
				Payload: json.RawMessage(`{"name":"New Name"}`),
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			after, err := timeline.Apply(base, assets, tc.row)
			if err != nil {
				t.Fatalf("Apply failed: %v", err)
			}

			inv, err := timeline.ComputeInverse(base, tc.row)
			if err != nil {
				t.Fatalf("ComputeInverse failed: %v", err)
			}

			reverted, err := timeline.Apply(after, assets, record.Record{
				Type:    inv.Type,
				Payload: inv.Payload,
			})
			if err != nil {
				t.Fatalf("Apply inverse (%s) failed: %v", inv.Type, err)
			}

			if !reflect.DeepEqual(base, reverted) {
				t.Fatalf("round-trip mismatch:\nwant: %+v\ngot:  %+v", base, reverted)
			}
		})
	}
}
