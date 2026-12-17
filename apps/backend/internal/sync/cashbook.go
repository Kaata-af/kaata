package sync

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/gold"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

var errCashbookConflict = errors.New("cash book or tally changed, refresh before trying again")

// Zero is a count. Null means the drawer has not been counted.
type cashDay struct {
	Opening *int64 `json:"opening_minor"`
	Counted *int64 `json:"counted_minor"`
}

// The financial fields identify the tally the user saw. A mark is never a
// source of money. Readers join it to a matching, still-effective entry.
type cashMark struct {
	Direction   string `json:"direction"`
	Currency    string `json:"currency"`
	AmountMinor int64  `json:"amount_minor"`
	OccurredAt  int64  `json:"occurred_at_ms"`
	Cash        bool   `json:"cash"`
}

type cashbookData struct {
	*cashDay
	*cashMark
}

type cashbookInput struct {
	BaseRevision int64  `json:"base_revision"`
	MutationID   string `json:"mutation_id"`
	cashbookData
}

type cashbookRecord struct {
	Kind       string `json:"kind"`
	ID         string `json:"id"`
	Revision   int64  `json:"revision"`
	MutationID string `json:"mutation_id"`
	cashbookData
}

type cashbookPage struct {
	CanAccessTransactions bool             `json:"can_access_transactions"`
	Records               []cashbookRecord `json:"records"`
	Permissions           []string         `json:"permissions"`
	HasMore               bool             `json:"has_more"`
	StockTallies          *[]string        `json:"stock_tallies,omitempty"`
}

var nullableCounts = []string{"opening_minor", "counted_minor"}

func (data *cashbookData) fields(kind string) map[string]any {
	switch kind {
	case "day":
		data.cashDay = new(cashDay)
		return map[string]any{"opening_minor": &data.Opening, "counted_minor": &data.Counted}
	case "private", "shared":
		data.cashMark = new(cashMark)
		return map[string]any{"direction": &data.Direction, "currency": &data.Currency,
			"amount_minor": &data.AmountMinor, "occurred_at_ms": &data.OccurredAt, "cash": &data.Cash}
	}
	return nil
}

func parseCashbook(kind, id string, raw []byte) (cashbookInput, bool) {
	var in cashbookInput
	fields := in.fields(kind)
	if fields == nil {
		return in, false
	}
	fields["base_revision"], fields["mutation_id"] = &in.BaseRevision, &in.MutationID
	if !decodeBookFields(raw, fields, nullableCounts) || !ledgerUUID(in.MutationID) ||
		in.BaseRevision < 0 || in.BaseRevision > maxJavaScriptSafeInteger {
		return in, false
	}
	if kind == "day" {
		currency, day, _ := strings.Cut(id, "-")
		date, err := time.Parse(time.DateOnly, day)
		valid := func(n *int64) bool { return n == nil || (*n >= 0 && *n <= maxInventoryPrice) }
		return in, err == nil && date.Year() >= 1900 && currencyCodePattern.MatchString(currency) &&
			!gold.Metal(currency) && valid(in.Opening) && valid(in.Counted)
	}
	return in, ledgerUUID(id) && (in.Direction == "in" || in.Direction == "out") &&
		currencyCodePattern.MatchString(in.Currency) && !gold.Metal(in.Currency) &&
		in.AmountMinor > 0 && in.AmountMinor <= maxJavaScriptSafeInteger &&
		in.OccurredAt > 0 && in.OccurredAt <= 8_640_000_000_000_000
}

func (h *Handler) Cashbook(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentication required")
		return
	}
	vault := chi.URLParam(r, "vault_id")
	if !ledgerUUID(vault) {
		httpx.Error(w, http.StatusBadRequest, "invalid book ID")
		return
	}
	kind, id := chi.URLParam(r, "kind"), chi.URLParam(r, "id")
	var after int64
	var input *cashbookInput
	switch r.Method {
	case http.MethodGet:
		if raw := r.URL.Query().Get("after"); raw != "" {
			n, err := strconv.ParseInt(raw, 10, 64)
			if err != nil || n < 0 || n > maxJavaScriptSafeInteger {
				httpx.Error(w, http.StatusBadRequest, "invalid cash book cursor")
				return
			}
			after = n
		}
	case http.MethodPut:
		raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 2048))
		in, valid := parseCashbook(kind, id, raw)
		if err != nil || !valid {
			httpx.ErrorCode(w, http.StatusBadRequest, "invalid_cashbook", "invalid cash book record")
			return
		}
		input = &in
	default:
		httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	result, err := h.svc.cashbook(r.Context(), vault, claims.AccountID, claims.InstallID, kind, id, after, input)
	writeTransactionResponse(w, result, err)
}

func (s *Service) cashbook(ctx context.Context, vault, account, device, kind, id string, after int64, in *cashbookInput) (any, error) {
	var required string
	if in != nil {
		required = rolepolicy.EntryAmend
		if in.BaseRevision == 0 {
			required = rolepolicy.EntryCreate
		}
	}
	return s.withTransactionAccess(ctx, vault, account, device, required, func(tx pgx.Tx, permissions []string) (any, bool, error) {
		if in == nil {
			page, err := readCashbook(ctx, tx, vault, after, permissions)
			return page, false, err
		}
		return saveCashbook(ctx, tx, vault, account, kind, id, *in)
	})
}

func readCashbook(ctx context.Context, tx pgx.Tx, vault string, after int64, permissions []string) (cashbookPage, error) {
	page := cashbookPage{CanAccessTransactions: true, Records: []cashbookRecord{}, Permissions: permissions}
	rows, err := tx.Query(ctx, `SELECT kind,id,revision,mutation_id::text,data FROM cashbook_records
		WHERE vault_id=$1::uuid AND is_current AND revision>$2 ORDER BY revision LIMIT $3`,
		vault, after, transactionPageSize+1)
	if err != nil {
		return page, err
	}
	defer rows.Close()
	for rows.Next() {
		if len(page.Records) == transactionPageSize {
			page.HasMore = true
			break
		}
		var row cashbookRecord
		var raw []byte
		if err := rows.Scan(&row.Kind, &row.ID, &row.Revision, &row.MutationID, &raw); err != nil {
			return page, err
		}
		if !decodeBookFields(raw, row.fields(row.Kind), nullableCounts) {
			return page, errors.New("invalid stored cash book record")
		}
		page.Records = append(page.Records, row)
	}
	if err := rows.Err(); err != nil || page.HasMore {
		return page, err
	}
	// An inventory link can change without advancing the cash book cursor.
	// On the final page, give every authorized reader the source keys only.
	// An explicit [] clears the last link on devices without an inventory copy.
	var keys []string
	err = tx.QueryRow(ctx, `SELECT ARRAY(SELECT kind||':'||id::text FROM inventory_records
		WHERE vault_id=$1::uuid AND `+cashStockFilter+` ORDER BY kind,id)`, vault).Scan(&keys)
	page.StockTallies = &keys
	return page, err
}

// withTransactionAccess serializes writers on the same vault lock used by
// the signed ledger and inventory. Only actual changes advance the cursor.
func saveCashbook(ctx context.Context, tx pgx.Tx, vault, account, kind, id string, in cashbookInput) (cashbookRecord, bool, error) {
	saved := cashbookRecord{Kind: kind, ID: id, MutationID: in.MutationID, cashbookData: in.cashbookData}
	data, err := json.Marshal(in.cashbookData)
	if err != nil {
		return saved, false, err
	}
	var base int64
	var actor, mutation string
	var same bool
	err = tx.QueryRow(ctx, `SELECT revision,base_revision,COALESCE(account_id::text,''),mutation_id::text,data=$4::jsonb
		FROM cashbook_records WHERE vault_id=$1::uuid AND kind=$2 AND id=$3 AND is_current`,
		vault, kind, id, data).Scan(&saved.Revision, &base, &actor, &mutation, &same)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return saved, false, err
	}
	if mutation == in.MutationID {
		if base != in.BaseRevision || actor != account || !same {
			return saved, false, errCashbookConflict
		}
		return saved, false, nil
	}
	if saved.Revision != in.BaseRevision {
		return saved, false, errCashbookConflict
	}
	if in.cashMark != nil {
		if err := checkCashTally(ctx, tx, vault, kind, id, in.cashMark); err != nil {
			return saved, false, err
		}
	}
	if in.BaseRevision != 0 {
		if _, err := tx.Exec(ctx, `UPDATE cashbook_records SET is_current=false
			WHERE vault_id=$1::uuid AND revision=$2`, vault, in.BaseRevision); err != nil {
			return saved, false, err
		}
	}
	err = tx.QueryRow(ctx, `INSERT INTO cashbook_records (vault_id,revision,kind,id,base_revision,mutation_id,account_id,data)
		VALUES ($1::uuid,(SELECT COALESCE(MAX(revision),0)+1 FROM cashbook_records WHERE vault_id=$1::uuid),
			$2,$3,$4,$5::uuid,$6::uuid,$7::jsonb)
		ON CONFLICT (vault_id,mutation_id) DO NOTHING RETURNING revision`,
		vault, kind, id, in.BaseRevision, in.MutationID, account, data).Scan(&saved.Revision)
	if errors.Is(err, pgx.ErrNoRows) {
		return saved, false, errCashbookConflict
	}
	return saved, err == nil, err
}
