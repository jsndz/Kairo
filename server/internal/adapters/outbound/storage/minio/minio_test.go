package minio

import (
	"context"
	"net/url"
	"testing"

	"server/internal/domain/asset"
)

func TestNewSplitTLS(t *testing.T) {
	store, err := New("minio:9000", "kairoeditor.work.gd", "access", "secret", "kairo-media", false, true)
	if err != nil {
		t.Fatalf("New() error = %v", err)
	}

	if got := store.internal.EndpointURL().Scheme; got != "http" {
		t.Fatalf("internal scheme = %q, want http", got)
	}
	if got := store.public.EndpointURL().Scheme; got != "https" {
		t.Fatalf("public scheme = %q, want https", got)
	}

	upload, err := store.UploadPolicy(context.Background(), "projects/p1/clip.mp4", asset.Source{
		Bytes: 1024,
		MIME:  "video/mp4",
	})
	if err != nil {
		t.Fatalf("UploadPolicy() error = %v", err)
	}
	parsed, err := url.Parse(upload.URL)
	if err != nil {
		t.Fatalf("url.Parse() error = %v", err)
	}
	if parsed.Scheme != "https" || parsed.Host != "kairoeditor.work.gd" {
		t.Fatalf("upload URL = %q, want https://kairoeditor.work.gd/...", upload.URL)
	}
}
