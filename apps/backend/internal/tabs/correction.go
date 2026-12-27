package tabs

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"reflect"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/httpx"
)

var (
	ErrInvalidCorrection    = errors.New("invalid correction request or unchanged replacement")
	ErrCorrectionIneligible = errors.New("this tally cannot be corrected")
	ErrCorrectionConflict   = errors.New("the proposal changed, refresh the tally")
	ErrCorrectionWrongParty = errors.New("only the requesting side may withdraw and only the other party may decide")
	ErrCorrectionStock      = errors.New("this tally has stock lines")
	ErrCorrectionCash       = errors.New("the tally is linked to a cash record or has a receipt method")
)

type Replacement struct {
	Amount       string  `json:"amount"`
	Direction    string  `json:"direction"`
	OccurredAtMS int64   `json:"occurred_at_ms"`
	Note         *string `json:"note"`
}

type EntryProposal struct {
	Kind               string       `json:"kind"`
	RequestID          string       `json:"request_id"`
	RequestedBy        string       `json:"requested_by"`
	RequesterAccountID string       `json:"requester_account_id"`
	WaitingFor         string       `json:"waiting_for"`
	Replacement        *Replacement `json:"replacement"`
}

type CorrectionInput struct {
	RemovalInput
	Replacement *Replacement `json:"replacement,omitempty"`
}

func (s *Service) Correction(ctx context.Context, p Party, entryID string, in CorrectionInput) (EntryResponse, error) {
	if (in.Action == "request" || in.Action == "replace") != (in.Replacement != nil) {
		return EntryResponse{}, ErrInvalidCorrection
	}
	if in.Replacement != nil {
		r := *in.Replacement
		if err := validDirection(r.Direction); err != nil {
			return EntryResponse{}, err
		}
		minor, err := parseAmountMinor(r.Amount)
		if err != nil {
			return EntryResponse{}, err
		}
		r.Amount = formatMinor(minor)
		if r.OccurredAtMS <= 0 || r.OccurredAtMS > 8640000000000000 {
			return EntryResponse{}, ErrInvalidOccurredAt
		}
		r.Note, err = validNote(r.Note)
		if err != nil || (r.Note != nil && strings.ContainsRune(*r.Note, 0)) {
			return EntryResponse{}, ErrInvalidNote
		}
		in.Replacement = &r
	}
	if in.Action == "replace" || in.Action == "remove" {
		return s.directChange(ctx, p, entryID, in)
	}
	out, err := s.changeProposal(ctx, p, entryID, in.RemovalInput, true, in.Replacement)
	switch err {
	case ErrInvalidRemoval:
		err = ErrInvalidCorrection
	case ErrRemovalConflict:
		err = ErrCorrectionConflict
	case ErrRemovalWrongParty:
		err = ErrCorrectionWrongParty
	case ErrRemovalIneligible:
		err = ErrCorrectionIneligible
	}
	return out, err
}

// Stock writers take SHARE on the tab and cash writers take SHARE on the
// entry. Stock and receipt method survive a review. A private cash mark
// can only block its own book at initiation. Approval retires the old ID.
func checkCorrection(ctx context.Context, tx pgx.Tx, e Entry, r *Replacement, cashVault *string) error {
	if e.ReceiptMethod != nil {
		return ErrCorrectionCash
	}
	var stock, cash bool
	err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM inventory_records
	  WHERE kind='shared' AND id=$1::uuid AND is_current AND data->>'voided'='false'
	    AND jsonb_array_length(data->'stock')>0),
	  EXISTS(SELECT 1 FROM cashbook_records WHERE kind='shared' AND id=$1::uuid::text AND vault_id=$2::uuid AND is_current AND data->>'cash'='true')`, e.ID, cashVault).
		Scan(&stock, &cash)
	if err != nil {
		return err
	}
	if stock {
		return ErrCorrectionStock
	}
	if cash {
		return ErrCorrectionCash
	}
	if r == nil || reflect.DeepEqual(*r, Replacement{e.Amount, e.Direction, e.OccurredAtMS, e.Note}) {
		return ErrInvalidCorrection
	}
	return nil
}

func (h *Handler) Correction(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	p, ok := h.partyOr404(w, r)
	if !ok {
		return
	}
	var in CorrectionInput
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	d.DisallowUnknownFields()
	if d.Decode(&in) != nil || d.Decode(new(any)) != io.EOF {
		writeServiceError(w, ErrInvalidCorrection)
		return
	}
	response, err := h.svc.Correction(r.Context(), p, chi.URLParam(r, "id"), in)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, response)
}
