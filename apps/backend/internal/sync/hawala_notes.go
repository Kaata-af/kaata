package sync

import (
	"context"
	"errors"
	"io"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

const maxHawalaNote = 240

var (
	errHawalaNoteMissing  = errors.New("This hawala note is not in this kaata.")
	errHawalaNoteConflict = errors.New("This note was changed somewhere else. Reload it before saving.")
)

// HawalaNote changes the note on one account posting of a hawala. The posting
// is signed and phones lock their copy of it, so a new wording is saved beside
// the ledger. It never becomes a sync event and never touches an amount.
func (h *Handler) HawalaNote(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentication required")
		return
	}
	if !requireHawalaJournalClient(w, r) {
		return
	}
	vault, entry := chi.URLParam(r, "vault_id"), chi.URLParam(r, "entry_id")
	var note, previous string
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 8<<10))
	if err != nil || !ledgerUUID(vault) || !ledgerUUID(entry) ||
		!decodeBookObject(raw, map[string]any{"note": &note, "previous": &previous}) ||
		!hawalaText(note, maxHawalaNote, true) {
		httpx.ErrorCode(w, http.StatusBadRequest, "invalid_hawala_note", "Write a note of up to 240 characters.")
		return
	}
	ctx := r.Context()
	result, err := h.svc.withBookAccess(ctx, vault, claims.AccountID, claims.InstallID, true, rolepolicy.EntryAmend,
		func(tx pgx.Tx, _ []string) (any, bool, error) {
			changed, err := saveHawalaNote(ctx, tx, vault, entry, claims.AccountID, note, previous)
			return map[string]string{"note": note}, changed, err
		})
	switch {
	case errors.Is(err, errHawalaNoteMissing):
		httpx.ErrorCode(w, http.StatusNotFound, "hawala_note_missing", err.Error())
	case errors.Is(err, errHawalaNoteConflict):
		httpx.ErrorCode(w, http.StatusConflict, "hawala_note_conflict", err.Error())
	default:
		writeTransactionResponse(w, result, err)
	}
}

// Called under the vault write lock. Saving the same words again succeeds, so
// a reply lost on a weak connection can safely be retried.
func saveHawalaNote(ctx context.Context, tx pgx.Tx, vault, entry, account, note, previous string) (bool, error) {
	var current string
	err := tx.QueryRow(ctx, `SELECT COALESCE(n.note,e.payload->>'note','')
		FROM events e LEFT JOIN entry_notes n ON n.vault_id=e.vault_id AND n.entry_id=e.target_id
		WHERE e.vault_id=$1::uuid AND e.event_type='entry_created' AND e.redacted_at IS NULL
		AND e.payload->>'entry_id'=$2 AND e.payload ? 'hawala_id'`, vault, entry).Scan(&current)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, errHawalaNoteMissing
	}
	if err != nil || current == note {
		return false, err
	}
	if current != previous {
		return false, errHawalaNoteConflict
	}
	_, err = tx.Exec(ctx, `INSERT INTO entry_notes(vault_id,entry_id,note,account_id)
		VALUES ($1::uuid,$2::uuid,$3,$4::uuid)
		ON CONFLICT (vault_id,entry_id) DO UPDATE
		SET note=EXCLUDED.note,account_id=EXCLUDED.account_id,updated_at=now()`, vault, entry, note, account)
	return true, err
}

func editedEntryNotes(ctx context.Context, tx pgx.Tx, vault string) (map[string]string, error) {
	rows, err := tx.Query(ctx, `SELECT entry_id::text,note FROM entry_notes WHERE vault_id=$1::uuid`, vault)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	notes := map[string]string{}
	for rows.Next() {
		var id, note string
		if err := rows.Scan(&id, &note); err != nil {
			return nil, err
		}
		notes[id] = note
	}
	return notes, rows.Err()
}

// Every later wording in this kaata, for phones that keep their own copy.
type hawalaNoteList struct {
	Version string            `json:"version"`
	Notes   map[string]string `json:"notes"`
}

// Nil when the phone already has this version. The writes hold the vault lock
// and only add or replace a row, so the count and the last change name one state.
func changedHawalaNotes(ctx context.Context, tx pgx.Tx, vault, known string) (*hawalaNoteList, error) {
	var list hawalaNoteList
	err := tx.QueryRow(ctx, `SELECT count(*) || '-' || COALESCE((extract(epoch FROM max(updated_at))*1000000)::bigint,0)
		FROM entry_notes WHERE vault_id=$1::uuid`, vault).Scan(&list.Version)
	if err != nil || list.Version == known {
		return nil, err
	}
	list.Notes, err = editedEntryNotes(ctx, tx, vault)
	return &list, err
}

// Everyone who can read a posting reads its current wording, including a
// limited seat. This runs after the reader's own entries were selected.
func populateEditedNotes(ctx context.Context, tx pgx.Tx, view *WebLedger) error {
	notes, err := editedEntryNotes(ctx, tx, view.VaultID)
	if err != nil {
		return err
	}
	for _, entries := range [][]WebLedgerEntry{view.Entries, view.SharedPrivateEntries} {
		for i := range entries {
			if note, ok := notes[entries[i].ID]; ok {
				entries[i].Note = &note
			}
		}
	}
	return nil
}
