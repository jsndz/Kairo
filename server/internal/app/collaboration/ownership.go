package collaboration

import (
	"errors"
	"slices"
	"sync"
	"time"
)

const DefaultIdleThreshold = 60 * time.Second

// ClipOwnership stores the lock state, preservation status, activity timestamp, and epoch for a clip.
type ClipOwnership struct {
	OwnerID    string    `json:"owner"`
	Preserved  bool      `json:"preserved"`
	LastActive time.Time `json:"lastActive"`
	Epoch      uint64    `json:"epoch"`
}

// OwnershipInfo is the client-facing ownership snapshot for a clip.
type OwnershipInfo struct {
	Owner     string `json:"owner"`
	Preserved bool   `json:"preserved"`
	Idle      bool   `json:"idle"`
	Epoch     uint64 `json:"epoch"`
}

// Engine manages in-memory clip ownership locks, preservation, and user activity.
type Engine struct {
	mu            sync.RWMutex
	clipOwners    map[string]ClipOwnership // clipID -> ownership state
	userActivity  map[string]time.Time     // clientID -> last meaningful activity
	idleThreshold time.Duration
}

// New creates an ownership engine.
func New() *Engine {
	return &Engine{
		clipOwners:    make(map[string]ClipOwnership),
		userActivity:  make(map[string]time.Time),
		idleThreshold: DefaultIdleThreshold,
	}
}

// NewEngine aliases New.
func NewEngine() *Engine {
	return New()
}

// SetIdleThreshold overrides the inactivity duration before a user is considered idle.
func (e *Engine) SetIdleThreshold(d time.Duration) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if d > 0 {
		e.idleThreshold = d
	}
}

// UpdateActivity records meaningful editor interaction for clientID.
func (e *Engine) UpdateActivity(clientID string) {
	if clientID == "" {
		return
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	e.userActivity[clientID] = time.Now()
}

// IsIdle reports whether clientID has been inactive for at least idleThreshold.
func (e *Engine) IsIdle(clientID string, now time.Time) bool {
	if clientID == "" {
		return false
	}
	e.mu.RLock()
	defer e.mu.RUnlock()
	last, ok := e.userActivity[clientID]
	if !ok {
		return false
	}
	return now.Sub(last) >= e.idleThreshold
}

// Claim grants unassigned or self-owned clips; rejects peer-owned clips.
func (e *Engine) Claim(clientID string, clipIDs []string) (granted []string, rejected []string) {
	e.mu.Lock()
	defer e.mu.Unlock()

	granted = make([]string, 0, len(clipIDs))
	rejected = make([]string, 0)

	if clientID == "" {
		return granted, append(rejected, clipIDs...)
	}

	now := time.Now()
	e.userActivity[clientID] = now

	seen := make(map[string]bool, len(clipIDs))
	for _, clipID := range clipIDs {
		if clipID == "" || seen[clipID] {
			continue
		}
		seen[clipID] = true

		own, exists := e.clipOwners[clipID]
		if !exists {
			e.clipOwners[clipID] = ClipOwnership{
				OwnerID:    clientID,
				LastActive: now,
				Epoch:      1,
			}
			granted = append(granted, clipID)
		} else if own.OwnerID == clientID {
			own.LastActive = now
			e.clipOwners[clipID] = own
			granted = append(granted, clipID)
		} else {
			rejected = append(rejected, clipID)
		}
	}

	return granted, rejected
}

// ClaimAtomic grants all requested clips only if none are owned by a peer.
func (e *Engine) ClaimAtomic(clientID string, clipIDs []string) (granted []string, rejected []string) {
	e.mu.Lock()
	defer e.mu.Unlock()

	if clientID == "" {
		return nil, append([]string(nil), clipIDs...)
	}

	seen := make(map[string]bool, len(clipIDs))
	unique := make([]string, 0, len(clipIDs))
	for _, clipID := range clipIDs {
		if clipID == "" || seen[clipID] {
			continue
		}
		seen[clipID] = true
		unique = append(unique, clipID)

		if own, exists := e.clipOwners[clipID]; exists && own.OwnerID != clientID {
			rejected = append(rejected, clipID)
		}
	}

	if len(rejected) > 0 {
		return nil, rejected
	}

	now := time.Now()
	e.userActivity[clientID] = now
	granted = make([]string, 0, len(unique))
	for _, clipID := range unique {
		own, exists := e.clipOwners[clipID]
		if !exists {
			e.clipOwners[clipID] = ClipOwnership{
				OwnerID:    clientID,
				LastActive: now,
				Epoch:      1,
			}
		} else {
			own.LastActive = now
			e.clipOwners[clipID] = own
		}
		granted = append(granted, clipID)
	}
	return granted, nil
}

// SetPreserved toggles explicit preservation on a clip owned by clientID.
func (e *Engine) SetPreserved(clipID, clientID string, preserve bool) (ClipOwnership, error) {
	if clipID == "" || clientID == "" {
		return ClipOwnership{}, errors.New("clipID and clientID are required")
	}

	e.mu.Lock()
	defer e.mu.Unlock()

	own, exists := e.clipOwners[clipID]
	if !exists {
		if !preserve {
			return ClipOwnership{}, errors.New("clip is unassigned")
		}
		now := time.Now()
		e.userActivity[clientID] = now
		own = ClipOwnership{
			OwnerID:    clientID,
			Preserved:  true,
			LastActive: now,
			Epoch:      1,
		}
		e.clipOwners[clipID] = own
		return own, nil
	}

	if own.OwnerID != clientID {
		return ClipOwnership{}, errors.New("only the current owner can change preservation")
	}

	now := time.Now()
	e.userActivity[clientID] = now
	own.Preserved = preserve
	own.LastActive = now
	e.clipOwners[clipID] = own
	return own, nil
}

// InheritOnSplit atomically assigns a newly spawned clip from a split to the author.
func (e *Engine) InheritOnSplit(ownerID, origClipID, newClipID string) error {
	if ownerID == "" || origClipID == "" || newClipID == "" {
		return errors.New("ownerID, origClipID, and newClipID are required")
	}

	e.mu.Lock()
	defer e.mu.Unlock()

	orig, exists := e.clipOwners[origClipID]
	if exists && orig.OwnerID != ownerID {
		return errors.New("cannot inherit: original clip is owned by peer")
	}

	now := time.Now()
	e.userActivity[ownerID] = now
	if !exists {
		e.clipOwners[origClipID] = ClipOwnership{
			OwnerID:    ownerID,
			LastActive: now,
			Epoch:      1,
		}
	}
	e.clipOwners[newClipID] = ClipOwnership{
		OwnerID:    ownerID,
		Preserved:  orig.Preserved,
		LastActive: now,
		Epoch:      1,
	}
	return nil
}

// Release unlocks clips owned by clientID.
func (e *Engine) Release(clientID string, clipIDs []string) (released []string) {
	e.mu.Lock()
	defer e.mu.Unlock()

	released = make([]string, 0, len(clipIDs))
	if clientID == "" {
		return released
	}

	for _, clipID := range clipIDs {
		if own, exists := e.clipOwners[clipID]; exists && own.OwnerID == clientID {
			delete(e.clipOwners, clipID)
			released = append(released, clipID)
		}
	}
	return released
}

// ReleaseClient clears all locks held by clientID.
func (e *Engine) ReleaseClient(clientID string) (released []string) {
	e.mu.Lock()
	defer e.mu.Unlock()

	released = make([]string, 0)
	if clientID == "" {
		return released
	}

	for clipID, own := range e.clipOwners {
		if own.OwnerID == clientID {
			delete(e.clipOwners, clipID)
			released = append(released, clipID)
		}
	}
	delete(e.userActivity, clientID)
	slices.Sort(released)
	return released
}

// Transfer reassigns clipID to toClient, incrementing epoch and clearing preservation.
func (e *Engine) Transfer(clipID, toClient string) error {
	if clipID == "" || toClient == "" {
		return errors.New("clipID and toClient are required")
	}

	e.mu.Lock()
	defer e.mu.Unlock()

	now := time.Now()
	e.userActivity[toClient] = now
	prev := e.clipOwners[clipID]
	e.clipOwners[clipID] = ClipOwnership{
		OwnerID:    toClient,
		Preserved:  false,
		LastActive: now,
		Epoch:      prev.Epoch + 1,
	}
	return nil
}

// IsAllowed checks if clientID has write access to clipID.
func (e *Engine) IsAllowed(clientID, clipID string) bool {
	e.mu.RLock()
	defer e.mu.RUnlock()

	own, exists := e.clipOwners[clipID]
	if !exists || own.OwnerID == clientID {
		return true
	}
	return false
}

// GetOwner returns current owner of clipID.
func (e *Engine) GetOwner(clipID string) (clientID string, ok bool) {
	e.mu.RLock()
	defer e.mu.RUnlock()

	own, exists := e.clipOwners[clipID]
	return own.OwnerID, exists
}

// GetOwnership returns full ownership metadata for clipID.
func (e *Engine) GetOwnership(clipID string) (ClipOwnership, bool) {
	e.mu.RLock()
	defer e.mu.RUnlock()

	own, exists := e.clipOwners[clipID]
	return own, exists
}

// AllOwners returns an immutable snapshot of all claimed clips (clipID -> clientID).
func (e *Engine) AllOwners() map[string]string {
	e.mu.RLock()
	defer e.mu.RUnlock()

	snapshot := make(map[string]string, len(e.clipOwners))
	for k, v := range e.clipOwners {
		snapshot[k] = v.OwnerID
	}
	return snapshot
}

// AllOwnershipStates returns an immutable snapshot of detailed ownership states including idle & preserved flags.
func (e *Engine) AllOwnershipStates() map[string]OwnershipInfo {
	e.mu.RLock()
	defer e.mu.RUnlock()

	now := time.Now()
	snapshot := make(map[string]OwnershipInfo, len(e.clipOwners))
	for clipID, own := range e.clipOwners {
		idle := false
		if last, ok := e.userActivity[own.OwnerID]; ok {
			idle = now.Sub(last) >= e.idleThreshold
		}
		snapshot[clipID] = OwnershipInfo{
			Owner:     own.OwnerID,
			Preserved: own.Preserved,
			Idle:      idle && !own.Preserved,
			Epoch:     own.Epoch,
		}
	}
	return snapshot
}
