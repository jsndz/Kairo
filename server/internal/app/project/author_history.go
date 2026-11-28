package project

import (
	"crypto/rand"
	"fmt"

	domErrors "server/internal/domain/errors"
	"server/internal/domain/record"
	"server/internal/domain/timeline"
	"server/internal/ports"
)

type authoredOp struct {
	Row     record.Record
	Inverse timeline.Edit
}

// authorHistory manages per-user undo and redo stacks of compensating operations.
type authorHistory struct {
	undo map[string][]authoredOp
	redo map[string][]authoredOp
}

func newAuthorHistory() *authorHistory {
	return &authorHistory{
		undo: make(map[string][]authoredOp),
		redo: make(map[string][]authoredOp),
	}
}

func (h *authorHistory) record(authorID string, before timeline.Timeline, row record.Record) {
	if authorID == "" {
		return
	}
	if inv, err := timeline.ComputeInverse(before, row); err == nil {
		h.undo[authorID] = append(h.undo[authorID], authoredOp{Row: row, Inverse: inv})
		h.redo[authorID] = nil
	}
}

func (h *authorHistory) canUndoRedo(authorID string) (canUndo, canRedo bool) {
	return len(h.undo[authorID]) > 0, len(h.redo[authorID]) > 0
}

func checkEditOwnership(authorID string, edit timeline.Edit, checker ports.OwnershipChecker, action string) error {
	if checker == nil || authorID == "" {
		return nil
	}
	if clipID, ok := timeline.ExtractClipID(edit); ok && !checker.IsAllowed(authorID, clipID) {
		return fmt.Errorf("%w: cannot %s, clip %s is owned by peer", domErrors.ErrConflict, action, clipID)
	}
	if rightID, ok := timeline.ExtractSplitRightID(edit); ok && rightID != "" && !checker.IsAllowed(authorID, rightID) {
		return fmt.Errorf("%w: cannot %s, clip %s is owned by peer", domErrors.ErrConflict, action, rightID)
	}
	return nil
}

// CommitAuthor validates ownership before committing the edit and records inverse history for the author.
func (s *Service) CommitAuthor(e timeline.Edit, authorID string, checker ports.OwnershipChecker) (ports.State, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if err := checkEditOwnership(authorID, e, checker, "edit"); err != nil {
		return ports.State{}, err
	}

	before := s.timeline
	revBefore := s.revision
	st, row, err := s.commitLocked(e)
	if err != nil {
		return ports.State{}, err
	}

	if authorID != "" {
		if st.Revision > revBefore {
			s.authors.record(authorID, before, row)
		}
		st.CanUndo, st.CanRedo = s.authors.canUndoRedo(authorID)
	}
	return st, nil
}

// UndoAuthor reverts the calling user's most recent operation by appending a compensating inverse edit.
func (s *Service) UndoAuthor(authorID string, checker ports.OwnershipChecker) (ports.State, timeline.Edit, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if authorID == "" {
		return ports.State{}, timeline.Edit{}, fmt.Errorf("%w: authorID is required for scoped undo", domErrors.ErrInvalid)
	}

	stack := s.authors.undo[authorID]
	if len(stack) == 0 {
		return ports.State{}, timeline.Edit{}, fmt.Errorf("%w: nothing to undo", domErrors.ErrInvalid)
	}

	entry := stack[len(stack)-1]
	if err := checkEditOwnership(authorID, entry.Inverse, checker, "undo"); err != nil {
		return ports.State{}, timeline.Edit{}, err
	}
	if err := checkEditOwnership(authorID, timeline.Edit{Type: entry.Row.Type, Payload: entry.Row.Payload}, checker, "undo"); err != nil {
		return ports.State{}, timeline.Edit{}, err
	}

	rev := s.revision
	invEdit := timeline.Edit{
		ID:               "undo-" + rand.Text(),
		Type:             entry.Inverse.Type,
		Payload:          entry.Inverse.Payload,
		ExpectedRevision: &rev,
	}

	st, _, err := s.commitLocked(invEdit)
	if err != nil {
		return ports.State{}, timeline.Edit{}, err
	}

	s.authors.undo[authorID] = stack[:len(stack)-1]
	s.authors.redo[authorID] = append(s.authors.redo[authorID], entry)
	st.CanUndo, st.CanRedo = s.authors.canUndoRedo(authorID)
	return st, invEdit, nil
}

// RedoAuthor re-applies the calling user's most recently undone operation by appending it to the log.
func (s *Service) RedoAuthor(authorID string, checker ports.OwnershipChecker) (ports.State, timeline.Edit, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if authorID == "" {
		return ports.State{}, timeline.Edit{}, fmt.Errorf("%w: authorID is required for scoped redo", domErrors.ErrInvalid)
	}

	stack := s.authors.redo[authorID]
	if len(stack) == 0 {
		return ports.State{}, timeline.Edit{}, fmt.Errorf("%w: nothing to redo", domErrors.ErrInvalid)
	}

	entry := stack[len(stack)-1]
	fwdEdit := timeline.Edit{
		Type:    entry.Row.Type,
		Payload: entry.Row.Payload,
	}
	if err := checkEditOwnership(authorID, fwdEdit, checker, "redo"); err != nil {
		return ports.State{}, timeline.Edit{}, err
	}

	rev := s.revision
	fwdEdit.ID = "redo-" + rand.Text()
	fwdEdit.ExpectedRevision = &rev

	st, _, err := s.commitLocked(fwdEdit)
	if err != nil {
		return ports.State{}, timeline.Edit{}, err
	}

	s.authors.redo[authorID] = stack[:len(stack)-1]
	s.authors.undo[authorID] = append(s.authors.undo[authorID], entry)
	st.CanUndo, st.CanRedo = s.authors.canUndoRedo(authorID)
	return st, fwdEdit, nil
}
