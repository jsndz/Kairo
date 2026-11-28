package legacy

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sync"

	"server/internal/domain/asset"
	"server/internal/domain/record"
)

// JSONCatalog implements ports.CatalogRepository using atomic file replacement.
type JSONCatalog struct {
	Path string
	mu   sync.RWMutex
}

func (c *JSONCatalog) Read() (record.Metadata, error) {
	c.mu.RLock()
	defer c.mu.RUnlock()

	data, err := os.ReadFile(c.Path)
	if err != nil {
		if os.IsNotExist(err) {
			return record.Metadata{}, os.ErrNotExist
		}
		return record.Metadata{}, fmt.Errorf("read catalog: %w", err)
	}

	var meta record.Metadata
	if err := json.Unmarshal(data, &meta); err != nil {
		return record.Metadata{}, fmt.Errorf("unmarshal catalog: %w", err)
	}
	if meta.Assets == nil {
		meta.Assets = make(map[string]asset.Asset)
	}
	return meta, nil
}

func (c *JSONCatalog) Save(data record.Metadata) error {
	c.mu.Lock()
	defer c.mu.Unlock()

	raw, err := json.MarshalIndent(data, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal catalog: %w", err)
	}

	dir := filepath.Dir(c.Path)
	tmp, err := os.CreateTemp(dir, "metadata-*.json.tmp")
	if err != nil {
		return fmt.Errorf("create temp catalog: %w", err)
	}
	tmpName := tmp.Name()

	if _, err := tmp.Write(raw); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return fmt.Errorf("write temp catalog: %w", err)
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return fmt.Errorf("sync temp catalog: %w", err)
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return fmt.Errorf("close temp catalog: %w", err)
	}

	if err := os.Rename(tmpName, c.Path); err != nil {
		_ = os.Remove(tmpName)
		return fmt.Errorf("rename catalog: %w", err)
	}
	return nil
}

// JSONL implements ports.OperationLogRepository using append-only newline-delimited JSON.
type JSONL struct {
	Path string
	mu   sync.Mutex
}

func (j *JSONL) Read() ([]record.Record, error) {
	j.mu.Lock()
	defer j.mu.Unlock()

	f, err := os.OpenFile(j.Path, os.O_RDWR|os.O_CREATE, 0600)
	if err != nil {
		return nil, fmt.Errorf("open jsonl: %w", err)
	}
	defer f.Close()

	var records []record.Record
	scanner := bufio.NewScanner(f)
	var validOffset int64

	for scanner.Scan() {
		line := scanner.Bytes()
		if len(line) == 0 {
			continue
		}
		var r record.Record
		if err := json.Unmarshal(line, &r); err != nil {
			// Truncate to last known good byte boundary
			_ = f.Truncate(validOffset)
			break
		}
		records = append(records, r)
		validOffset += int64(len(line)) + 1
	}

	return records, nil
}

func (j *JSONL) Append(r record.Record) error {
	j.mu.Lock()
	defer j.mu.Unlock()

	data, err := json.Marshal(r)
	if err != nil {
		return fmt.Errorf("marshal record: %w", err)
	}

	f, err := os.OpenFile(j.Path, os.O_WRONLY|os.O_APPEND|os.O_CREATE, 0600)
	if err != nil {
		return fmt.Errorf("open jsonl append: %w", err)
	}
	defer f.Close()

	if _, err := f.Write(append(data, '\n')); err != nil {
		return fmt.Errorf("write record: %w", err)
	}
	return f.Sync()
}
