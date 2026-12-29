package sync

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

var errBillReplacementSource = errors.New("the bill being replaced has changed")

type billReplacementConflict struct{ id string }

func (e *billReplacementConflict) Error() string {
	return "this bill already has a replacement"
}

type billReplacementSourceAlive struct{ id string }

func (e *billReplacementSourceAlive) Error() string {
	return "the earlier bill still counts"
}

type billReplacementLink struct {
	ID         string `json:"id"`
	Revision   int64  `json:"revision"`
	MutationID string `json:"mutation_id"`
}

type billReplacementSource struct {
	ID         string `json:"source_id"`
	Revision   int64  `json:"source_revision"`
	MutationID string `json:"source_mutation_id"`
}

func (s *billReplacementSource) UnmarshalJSON(raw []byte) error {
	if !decodeBookObject(raw, map[string]any{
		"source_id": &s.ID, "source_revision": &s.Revision, "source_mutation_id": &s.MutationID,
	}) || !ledgerUUID(s.ID) || !ledgerUUID(s.MutationID) || s.Revision <= 0 ||
		s.Revision > maxJavaScriptSafeInteger {
		return errInvalidBill
	}
	return nil
}

// Validate under the same book lock as the ordinary or linked sale write.
// A bound replay may arrive after the source was edited or deleted.
func checkBillReplacement(ctx context.Context, tx pgx.Tx, vault, account, id string, input *transactionInput) error {
	source := input.Replacement
	if source == nil {
		return nil
	}
	if source.ID == id {
		return errInvalidBill
	}
	if err := priorBillReplacementRefusal(ctx, tx, vault, account, id, *input); err != nil {
		return err
	}
	var replacement, mutation, actor, originalMutation string
	var originalRevision int64
	err := tx.QueryRow(ctx, `SELECT replacement_id::text, replacement_mutation_id::text, account_id::text,
		source_mutation_id::text, source_revision FROM bill_replacements
		WHERE vault_id=$1 AND source_id=$2 AND NOT released`,
		vault, source.ID).Scan(&replacement, &mutation, &actor, &originalMutation, &originalRevision)
	if err == nil {
		if replacement == id && mutation == input.MutationID && actor == account &&
			originalMutation == source.MutationID && originalRevision == source.Revision {
			return nil
		}
		return &billReplacementConflict{id: replacement}
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	var used bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (
		SELECT 1 FROM bill_replacements WHERE vault_id=$1 AND replacement_id=$2
	)`, vault, id).Scan(&used); err != nil {
		return err
	}
	if used {
		return errBillReplacementSource
	}
	var old bookTransaction
	err = tx.QueryRow(ctx, `SELECT `+transactionColumns+`
		FROM book_transactions WHERE vault_id=$1 AND id=$2 AND is_current`,
		vault, source.ID).Scan(old.columns()...)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	if old.Revision != source.Revision || old.MutationID != source.MutationID || old.Deleted ||
		old.Kind != "sale" || old.Bill == nil || old.Bill.CheckoutID != "" || old.Currency != input.Currency {
		return errBillReplacementSource
	}
	var earlier string
	err = tx.QueryRow(ctx, `SELECT p.source_id::text FROM bill_replacements p
		JOIN book_transactions b ON b.vault_id=p.vault_id AND b.id=p.source_id AND b.is_current AND NOT b.deleted
		WHERE p.vault_id=$1 AND p.replacement_id=$2 AND NOT p.released`, vault, source.ID).Scan(&earlier)
	if err == nil {
		return &billReplacementSourceAlive{id: earlier}
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	if input.Stock.loseSizes(old.Stock) {
		return errInventorySizeLost
	}
	// The earlier bill is deleted next, so its costs move along as in any other edit.
	input.Stock = input.Stock.withPreviousCosts(old.Stock)
	input.Bill.keepCosts(old.Bill)
	return nil
}

// Called only for a new revision, after all linked tally checks have passed.
// The registry row, sale and optional signed tally share the caller's commit.
func writeBillReplacement(ctx context.Context, tx pgx.Tx, vault, account, id string, input transactionInput) error {
	source := input.Replacement
	if source == nil {
		return nil
	}
	result, err := tx.Exec(ctx, `INSERT INTO bill_replacements
		(vault_id, source_id, source_revision, source_mutation_id, replacement_id, replacement_mutation_id, account_id)
		VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
		vault, source.ID, source.Revision, source.MutationID, id, input.MutationID, account)
	if err != nil || result.RowsAffected() == 1 {
		return err
	}
	var replacement string
	err = tx.QueryRow(ctx, `SELECT replacement_id::text FROM bill_replacements
		WHERE vault_id=$1 AND source_id=$2 AND NOT released`, vault, source.ID).Scan(&replacement)
	if errors.Is(err, pgx.ErrNoRows) {
		return errBillReplacementSource
	}
	if err != nil {
		return err
	}
	return &billReplacementConflict{id: replacement}
}

func billReplacementErrorDetails(err error) (code, related string) {
	var competing *billReplacementConflict
	var earlier *billReplacementSourceAlive
	switch {
	case errors.As(err, &competing):
		return "bill_replacement_conflict", competing.id
	case errors.As(err, &earlier):
		return "bill_replacement_source_alive", earlier.id
	case errors.Is(err, errBillReplacementSource):
		return "bill_replacement_source_changed", ""
	}
	return "", ""
}

func rememberBillReplacementRefusal(ctx context.Context, tx pgx.Tx, vault, account, id string, in transactionInput, refusal error) (bool, error) {
	source := in.Replacement
	code, related := billReplacementErrorDetails(refusal)
	if source == nil || code == "" {
		return false, nil
	}
	_, err := tx.Exec(ctx, `INSERT INTO bill_replacement_refusals
		(vault_id,mutation_id,replacement_id,source_id,source_revision,source_mutation_id,account_id,code,related_id)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NULLIF($9,'')::uuid) ON CONFLICT DO NOTHING`,
		vault, in.MutationID, id, source.ID, source.Revision, source.MutationID, account, code, related)
	return true, err
}

func priorBillReplacementRefusal(ctx context.Context, tx pgx.Tx, vault, account, id string, in transactionInput) error {
	source := in.Replacement
	var matches bool
	var code, related string
	err := tx.QueryRow(ctx, `SELECT replacement_id=$3 AND source_id=$4 AND source_revision=$5
		AND source_mutation_id=$6 AND account_id=$7, code, COALESCE(related_id::text,'')
		FROM bill_replacement_refusals WHERE vault_id=$1 AND mutation_id=$2`,
		vault, in.MutationID, id, source.ID, source.Revision, source.MutationID, account).Scan(&matches, &code, &related)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if matches {
		switch code {
		case "bill_replacement_conflict":
			return &billReplacementConflict{id: related}
		case "bill_replacement_source_alive":
			return &billReplacementSourceAlive{id: related}
		}
	}
	return errBillReplacementSource
}
