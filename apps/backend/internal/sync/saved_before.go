package sync

import (
	"context"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/httpx"
)

// savedBeforeError is a conflict about a record the caller did save, but that
// somebody has changed since.
type savedBeforeError struct {
	error
	revision int64
}

func (e savedBeforeError) Unwrap() error { return e.error }

// A device without internet can repeat a save much later, because the answer to
// the first attempt was lost. If the record changed in the meantime this is a
// conflict, and the newer version stays. The device still has to learn that its
// own save arrived. Otherwise it reports the sale as not saved, and the person
// records it a second time.
func savedBefore(ctx context.Context, tx pgx.Tx, table, vault, account, id, mutation string, base int64, conflict error) error {
	if !errors.Is(conflict, errTransactionConflict) && !errors.Is(conflict, errInventoryConflict) &&
		!errors.Is(conflict, errCashbookConflict) {
		return conflict
	}
	saved := savedBeforeError{error: conflict}
	err := tx.QueryRow(ctx, `SELECT revision FROM `+table+`
		WHERE vault_id=$1::uuid AND mutation_id=$2::uuid AND id::text=$3 AND account_id=$4::uuid
		AND base_revision=$5 AND NOT is_current`, vault, mutation, id, account, base).Scan(&saved.revision)
	if err != nil {
		// Without an answer it stays an ordinary conflict.
		return conflict
	}
	return saved
}

func writeRecordConflict(w http.ResponseWriter, code, message string, err error) {
	fields := map[string]any{}
	var saved savedBeforeError
	if errors.As(err, &saved) {
		fields["saved_revision"] = saved.revision
	}
	if errors.Is(err, errInventorySizeLost) {
		fields["reason"], message = "size_conflict", errInventorySizeLost.Error()
	}
	httpx.ErrorFields(w, http.StatusConflict, code, message, fields)
}
