package sync

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/credit"
	"github.com/matee/kaata-backend/internal/gold"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

const transactionPageSize = 250

var (
	errTransactionConflict = errors.New("transaction changed, refresh before trying again")
	errTransactionDenied   = errors.New("transaction permission required")
)

type transactionFields struct {
	Kind          string `json:"kind"`
	AmountMinor   int64  `json:"amount_minor"`
	Currency      string `json:"currency"`
	Date          string `json:"date"`
	Category      string `json:"category"`
	Note          string `json:"note"`
	PaymentMethod string `json:"payment_method,omitempty"`
}

type transactionChange struct {
	MutationID string           `json:"mutation_id"`
	Deleted    bool             `json:"deleted"`
	Stock      stockLines       `json:"stock,omitempty"`
	Bill       *transactionBill `json:"bill,omitempty"`
	transactionFields
}

func (c transactionChange) equal(other transactionChange) bool {
	return c.MutationID == other.MutationID && c.Deleted == other.Deleted &&
		c.sameDetails(other)
}

func (c transactionChange) sameDetails(other transactionChange) bool {
	return c.transactionFields == other.transactionFields && slices.EqualFunc(c.Stock, other.Stock, stockLine.equal) &&
		c.Bill.equal(other.Bill)
}

type transactionInput struct {
	BaseRevision int64                  `json:"base_revision"`
	Replacement  *billReplacementSource `json:"replacement,omitempty"`
	transactionChange
}

type bookTransaction struct {
	RecordedAtUS int64                `json:"recorded_at_us,omitempty"`
	ID           string               `json:"id"`
	Revision     int64                `json:"revision"`
	ReplacesBill *billReplacementLink `json:"replaces_bill,omitempty"`
	transactionChange
}

func (v bookTransaction) withVisibleCosts(allowed bool) bookTransaction {
	if !allowed {
		v.Bill = v.Bill.withoutCosts()
	}
	if !allowed && v.Stock.hasCosts() {
		v.Stock = slices.Clone(v.Stock)
		for i := range v.Stock {
			v.Stock[i].UnitCostMinor = nil
			v.Stock[i].CostFactor = 0
		}
	}
	return v
}

type transactionPage struct {
	CanAccessTransactions bool              `json:"can_access_transactions"`
	CanReadInventory      bool              `json:"can_read_inventory"`
	SupportsCashbook      bool              `json:"supports_cashbook"`
	SupportsHawalas       bool              `json:"supports_hawalas"`
	SupportsBillLinks     bool              `json:"supports_bill_links"`
	SupportsBillDetails   bool              `json:"supports_bill_details"`
	SupportsReplacements  bool              `json:"supports_bill_replacements"`
	SupportsBillCosts     bool              `json:"supports_bill_costs"`
	SupportsBillQuotes    bool              `json:"supports_bill_quotes"`
	SupportsStockCosts    bool              `json:"supports_stock_costs"`
	Transactions          []bookTransaction `json:"transactions"`
	Permissions           []string          `json:"permissions"`
	HasMore               bool              `json:"has_more"`
}

// Inventory and money edits are complete replacements. Reject nulls, repeated
// amounts and partial edits that might silently erase fields. Fields is local
// to each caller and consumed here.
func decodeBookObject(raw []byte, fields map[string]any, optional ...string) bool {
	return decodeBookFields(raw, fields, nil, optional...)
}

func decodeBookFields(raw []byte, fields map[string]any, nullable []string, optional ...string) bool {
	d := json.NewDecoder(bytes.NewReader(raw))
	if token, err := d.Token(); !utf8.Valid(raw) || err != nil || token != json.Delim('{') {
		return false
	}
	for d.More() {
		token, err := d.Token()
		key, ok := token.(string)
		var value json.RawMessage
		if err != nil || !ok || fields[key] == nil || d.Decode(&value) != nil ||
			(string(value) == "null" && !slices.Contains(nullable, key)) || json.Unmarshal(value, fields[key]) != nil {
			return false
		}
		delete(fields, key)
	}
	for _, key := range optional {
		delete(fields, key)
	}
	token, err := d.Token()
	return err == nil && token == json.Delim('}') && len(fields) == 0 && d.Decode(new(any)) == io.EOF
}

func parseTransaction(raw []byte) (transactionInput, bool) {
	return parseTransactionFields(raw, nil)
}

func parseTransactionFields(raw []byte, id *string) (transactionInput, bool) {
	var in transactionInput
	var method json.RawMessage
	fields := map[string]any{
		"base_revision": &in.BaseRevision, "mutation_id": &in.MutationID,
		"kind": &in.Kind, "amount_minor": &in.AmountMinor, "currency": &in.Currency,
		"date": &in.Date, "category": &in.Category, "note": &in.Note, "deleted": &in.Deleted,
		"stock": &in.Stock, "bill": &in.Bill, "payment_method": &method,
		"replacement": &in.Replacement,
	}
	if id != nil {
		fields["id"] = id
	}
	if !decodeBookObject(raw, fields, "stock", "bill", "payment_method", "replacement") ||
		(method != nil && (json.Unmarshal(method, &in.PaymentMethod) != nil || !credit.ValidReceiptMethod(in.PaymentMethod))) ||
		(in.Bill != nil && (in.Kind != "sale" || !in.Bill.matches(in.AmountMinor))) ||
		(in.Replacement != nil && (id != nil || in.Bill == nil || in.Deleted || in.BaseRevision != 0 || in.Bill.CheckoutID != "")) {
		return in, false
	}
	if in.Bill != nil {
		for _, item := range in.Bill.Items {
			if item.PriceQuote != "" && item.PriceQuote[:3] == in.Currency {
				return in, false
			}
		}
	}
	switch in.Kind {
	case "sale", "purchase":
	case "income", "expense":
		if len(in.Stock) != 0 {
			return in, false
		}
	default:
		return in, false
	}
	date, err := time.Parse(time.DateOnly, in.Date)
	return in, err == nil && date.Year() >= 1900 &&
		ledgerUUID(in.MutationID) && in.BaseRevision >= 0 && in.BaseRevision <= maxJavaScriptSafeInteger &&
		in.AmountMinor > 0 && in.AmountMinor <= 999999999999 && currencyCodePattern.MatchString(in.Currency) &&
		utf8.RuneCountInString(in.Category) <= 60 && utf8.RuneCountInString(in.Note) <= 500 &&
		!strings.ContainsRune(in.Category, 0) && !strings.ContainsRune(in.Note, 0)
}

// BookTransactions serves monetary activity independent of customers and
// credit limits. Existing clients need no new signed event types or cursors.
func (h *Handler) BookTransactions(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentication required")
		return
	}
	vault := chi.URLParam(r, "vault_id")
	id := chi.URLParam(r, "id")
	if !ledgerUUID(vault) {
		httpx.Error(w, http.StatusBadRequest, "invalid book ID")
		return
	}
	var after int64
	var input *transactionInput
	switch r.Method {
	case http.MethodGet:
		if raw := r.URL.Query().Get("after"); raw != "" {
			n, err := strconv.ParseInt(raw, 10, 64)
			if err != nil || n < 0 || n > maxJavaScriptSafeInteger {
				httpx.Error(w, http.StatusBadRequest, "invalid transaction cursor")
				return
			}
			after = n
		}
	case http.MethodPut:
		raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 64<<10))
		in, valid := parseTransaction(raw)
		if !ledgerUUID(id) || err != nil || !valid {
			writeInvalidTransaction(w, "invalid transaction")
			return
		}
		input = &in
	default:
		httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	result, err := h.svc.bookTransactions(unitsContext(r), vault, claims.AccountID, claims.InstallID, id, after, input)
	writeTransactionResponse(w, result, err)
}

// A server from before a field refuses a sale that has it, with this same code. Without the
// word that the field is known here, an app keeps the sale and sends it again later.
func writeInvalidTransaction(w http.ResponseWriter, message string) {
	httpx.JSON(w, http.StatusBadRequest, map[string]any{"error": message, "error_code": "invalid_transaction",
		"supports_bill_costs": true, "supports_bill_quotes": true})
}

func writeTransactionResponse(w http.ResponseWriter, result any, err error) {
	if code, related := billReplacementErrorDetails(err); code != "" {
		body := map[string]string{"error": err.Error(), "error_code": code}
		if related != "" {
			key := "replacement_id"
			if code == "bill_replacement_source_alive" {
				key = "source_id"
			}
			body[key] = related
		}
		httpx.JSON(w, http.StatusConflict, body)
		return
	}
	switch {
	case errors.Is(err, errLegacyUnitVisibility):
		httpx.ErrorCode(w, http.StatusForbidden, "visibility_restricted", err.Error())
	case errors.Is(err, errLegacyUnitsWrite):
		writeUnitsUpgrade(w, err)
	case errors.Is(err, errBillPending):
		httpx.ErrorCode(w, http.StatusServiceUnavailable, "bill_pending", err.Error())
	case errors.Is(err, errBillCustomerMissing):
		httpx.ErrorCode(w, http.StatusNotFound, "customer_missing", err.Error())
	case errors.Is(err, errBillPrivate):
		httpx.ErrorCode(w, http.StatusUnprocessableEntity, "bill_requires_private_customer", err.Error())
	case errors.Is(err, errInvalidBill):
		writeInvalidTransaction(w, err.Error())
	case errors.Is(err, errBillRejected):
		httpx.ErrorCode(w, http.StatusUnprocessableEntity, "bill_entry_rejected", err.Error())
	case errors.Is(err, credit.ErrLimit):
		httpx.ErrorCode(w, http.StatusUnprocessableEntity, "credit_limit_exceeded", "credit limit exceeded")
	case errors.Is(err, errCashbookConflict):
		writeRecordConflict(w, "cashbook_conflict", errCashbookConflict.Error(), err)
	case errors.Is(err, errInventoryParentMissing):
		httpx.ErrorCode(w, http.StatusNotFound, "tally_missing", err.Error())
	case errors.Is(err, gold.ErrRequired):
		httpx.ErrorCode(w, http.StatusForbidden, gold.RequiredCode, err.Error())
	case errors.Is(err, errStockProductMissing):
		httpx.ErrorCode(w, http.StatusNotFound, "product_missing", err.Error())
	case errors.Is(err, errTransactionConflict), errors.Is(err, errInventoryConflict):
		writeRecordConflict(w, "transaction_conflict", errTransactionConflict.Error(), err)
	case errors.Is(err, ErrVisibilityRestricted), errors.Is(err, errReadmittedDeviceRetired), errors.Is(err, ErrVaultNotFound), errors.Is(err, ErrNotMember), errors.Is(err, ErrVaultArchived):
		writeMembershipDenied(w, err)
	case errors.Is(err, errTransactionDenied):
		httpx.ErrorCode(w, http.StatusForbidden, "transaction_forbidden", errTransactionDenied.Error())
	case errors.Is(err, errInventoryDenied):
		httpx.ErrorCode(w, http.StatusForbidden, "inventory_forbidden", errInventoryDenied.Error())
	case err != nil:
		log.Printf("book transactions: %v", err)
		httpx.Error(w, http.StatusServiceUnavailable, "transaction storage unavailable")
	default:
		httpx.JSON(w, http.StatusOK, result)
	}
}

func transactionPermission(input *transactionInput) string {
	switch {
	case input == nil:
		return ""
	case input.Deleted:
		return rolepolicy.EntryDelete
	case input.BaseRevision == 0:
		return rolepolicy.EntryCreate
	default:
		return rolepolicy.EntryAmend
	}
}

func (s *Service) bookTransactions(ctx context.Context, vault, account, device, id string, after int64, input *transactionInput) (any, error) {
	type recordedRefusal struct{ err error }
	result, err := s.withTransactionAccess(ctx, vault, account, device, transactionPermission(input), func(tx pgx.Tx, permissions []string) (any, bool, error) {
		canReadInventory, err := transactionInventoryRead(ctx, tx, vault, account)
		if err != nil {
			return nil, false, err
		}
		if input == nil {
			page, err := readTransactions(ctx, tx, vault, after, permissions, canReadInventory)
			return page, false, err
		}
		change := *input
		previous, changed, err := prepareTransaction(ctx, tx, vault, account, id, &change, canReadInventory, false)
		if recorded, saveErr := rememberBillReplacementRefusal(ctx, tx, vault, account, id, change, err); recorded {
			return recordedRefusal{err}, false, saveErr
		}
		if err != nil || !changed {
			return previous.withVisibleCosts(canReadInventory), false, err
		}
		if err := checkBillChange(ctx, tx, vault, previous, change, nil, nil); err != nil {
			return nil, false, err
		}
		saved, changed, err := saveTransaction(ctx, tx, vault, account, id, previous, change)
		if recorded, saveErr := rememberBillReplacementRefusal(ctx, tx, vault, account, id, change, err); recorded {
			return recordedRefusal{err}, false, saveErr
		}
		return saved.withVisibleCosts(canReadInventory), changed, err
	})
	if refused, ok := result.(recordedRefusal); ok {
		return nil, refused.err
	}
	return result, err
}

func transactionInventoryRead(ctx context.Context, tx pgx.Tx, vault, account string) (bool, error) {
	// A transaction_forbidden response makes 3.2.0 refuse unsent hawalas.
	// The book visibility path keeps pending work and persists across restarts.
	if err := checkLegacyUnits(ctx, tx, vault, errLegacyUnitVisibility); err != nil {
		return false, err
	}
	access, err := inventoryPermissions(ctx, tx, vault, account, false, false)
	if err != nil || access.grant != rolepolicy.InventoryLegacy {
		return access.read, err
	}
	if err := gold.Require(ctx, tx, account); err != nil {
		if errors.Is(err, gold.ErrRequired) {
			return false, nil
		}
		return false, err
	}
	return access.read, nil
}

type transactionWork func(pgx.Tx, []string) (any, bool, error)

func (s *Service) withTransactionAccess(ctx context.Context, vault, account, device, required string,
	work transactionWork) (any, error) {
	return s.withBookAccess(ctx, vault, account, device, required != "", required, work)
}

// Lock grants for any write. Saving a reader's own receipt settings does
// not require permission to change other people's ledger entries.
func (s *Service) withBookAccess(ctx context.Context, vault, account, device string, write bool,
	required string, work transactionWork) (any, error) {
	opts := pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}
	if write {
		opts = pgx.TxOptions{IsoLevel: pgx.ReadCommitted}
	}
	tx, err := s.pool.BeginTx(ctx, opts)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	permissions, err := bookPermissions(ctx, tx, vault, account, device, write)
	if err != nil {
		return nil, err
	}
	if allowed, err := transactionAccess(ctx, tx, vault, account); err != nil {
		return nil, err
	} else if !allowed {
		return nil, errTransactionDenied
	}
	if required != "" && !slices.Contains(permissions, required) {
		return nil, errTransactionDenied
	}
	result, changed, err := work(tx, permissions)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	if changed {
		s.NotifyLive(vault)
	}
	return result, nil
}

// This is an extra grant on top of the active, unrestricted book seat.
// Both reads use a single snapshot. Writers hold the same lock as grants.
func transactionAccess(ctx context.Context, tx pgx.Tx, vault, account string) (bool, error) {
	var allowed bool
	err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM vault_members
	 WHERE vault_id=$1::uuid AND account_id=$2::uuid AND accepted_at IS NOT NULL
	 AND revoked_at IS NULL AND (role='owner' OR can_access_transactions))`, vault, account).Scan(&allowed)
	return allowed, err
}

func bookPermissions(ctx context.Context, tx pgx.Tx, vault, account, device string, write bool) ([]string, error) {
	role, vis, err := activeBookSeat(ctx, tx, vault, account, device, write)
	// A phone can open a brand-new book before registration finishes. As in
	// regular pull, distinguish that transient case from lost membership.
	if errors.Is(err, ErrNotMember) {
		var archived bool
		lookup := tx.QueryRow(ctx, `SELECT v.archived_at IS NOT NULL AND EXISTS
		 (SELECT 1 FROM vault_members m WHERE m.vault_id=v.vault_id AND m.account_id=$2::uuid
		  AND m.accepted_at IS NOT NULL AND m.revoked_at IS NULL)
		 FROM vaults v WHERE v.vault_id=$1::uuid`, vault, account).Scan(&archived)
		if errors.Is(lookup, pgx.ErrNoRows) {
			return nil, ErrVaultNotFound
		}
		if lookup != nil {
			return nil, lookup
		}
		if archived {
			return nil, ErrVaultArchived
		}
	}
	if err != nil {
		return nil, err
	}
	if vis.Limited() || !roleSatisfies(role, "viewer") {
		return nil, ErrVisibilityRestricted
	}
	// Derive web controls and authoritative write checks from the same
	// preset and custom role rules. Never rely on a client-supplied role.
	permissions := []string{}
	for _, event := range []string{EventEntryCreated, EventEntryAmended, EventEntryDeleted} {
		if !CheckEventPermissionByRole(role, event) {
			continue
		}
		permission := customRolePermission(event)
		allowed, err := rolepolicy.Allows(ctx, tx, vault, account, permission)
		if err != nil {
			return nil, err
		}
		if allowed {
			permissions = append(permissions, permission)
		}
	}
	return permissions, nil
}

const transactionColumns = `id::text, revision, mutation_id::text, kind, amount_minor, currency,
 to_char(occurred_on, 'YYYY-MM-DD'), category, note, deleted, stock, COALESCE(payment_method,''), bill,
 CASE WHEN bill IS NOT NULL THEN (
   SELECT jsonb_build_object('id', r.source_id, 'revision', r.source_revision, 'mutation_id', r.source_mutation_id)
   FROM bill_replacements r WHERE r.vault_id=book_transactions.vault_id AND r.replacement_id=book_transactions.id
 ) END, (extract(epoch FROM recorded_at)*1000000)::bigint`

func (v *bookTransaction) columns() []any {
	return []any{&v.ID, &v.Revision, &v.MutationID, &v.Kind, &v.AmountMinor, &v.Currency,
		&v.Date, &v.Category, &v.Note, &v.Deleted, &v.Stock, &v.PaymentMethod, &v.Bill, &v.ReplacesBill, &v.RecordedAtUS}
}

func readTransactions(ctx context.Context, tx pgx.Tx, vault string, after int64, permissions []string, canReadInventory bool) (transactionPage, error) {
	page := transactionPage{CanAccessTransactions: true, CanReadInventory: canReadInventory,
		SupportsCashbook: true, SupportsHawalas: true, SupportsBillLinks: true, SupportsBillDetails: true, SupportsReplacements: true,
		SupportsBillCosts: true, SupportsBillQuotes: true, SupportsStockCosts: true, Transactions: []bookTransaction{}, Permissions: permissions}
	rows, err := tx.Query(ctx, `SELECT `+transactionColumns+` FROM book_transactions
 WHERE vault_id=$1::uuid AND is_current AND revision>$2 ORDER BY revision LIMIT $3`,
		vault, after, transactionPageSize+1)
	if err != nil {
		return page, err
	}
	defer rows.Close()
	for rows.Next() {
		if len(page.Transactions) == transactionPageSize {
			page.HasMore = true
			break
		}
		var v bookTransaction
		if err := rows.Scan(v.columns()...); err != nil {
			return page, err
		}
		page.Transactions = append(page.Transactions, v.withVisibleCosts(canReadInventory))
	}
	return page, rows.Err()
}

// activeBookSeat holds the book's transaction-scoped advisory lock through
// commit. With READ COMMITTED, each writer sees the previous commit before
// choosing the next revision. A sequence alone could commit out of order
// and leave a phone permanently past an unseen sale.
func prepareTransaction(ctx context.Context, tx pgx.Tx, vault, account, id string, input *transactionInput, canReadInventory, creatingCheckout bool) (_ bookTransaction, _ bool, failure error) {
	defer func() {
		failure = savedBefore(ctx, tx, "book_transactions", vault, account, id, input.MutationID, input.BaseRevision, failure)
	}()
	if !canReadInventory && (input.Stock.hasCosts() || input.Bill.hasCosts()) {
		return bookTransaction{}, false, errInventoryDenied
	}
	if err := checkBillReplacement(ctx, tx, vault, account, id, input); err != nil {
		return bookTransaction{}, false, err
	}
	var current bookTransaction
	var base int64
	var actor string
	err := tx.QueryRow(ctx, `SELECT `+transactionColumns+`,base_revision,COALESCE(account_id::text,'')
 FROM book_transactions WHERE vault_id=$1::uuid AND id=$2::uuid AND is_current`, vault, id).
		Scan(append(current.columns(), &base, &actor)...)
	// Before the checks below, which would refuse some of these without a reason.
	if err == nil && !current.Deleted && current.MutationID != input.MutationID &&
		current.Revision == input.BaseRevision && input.Stock.loseSizes(current.Stock) {
		return bookTransaction{}, false, errInventorySizeLost
	}
	// An old client cannot distinguish removing a product from leaving it
	// unchanged. Omission preserves lines, [] explicitly removes them. Never
	// let a legacy edit silently reverse the movement or relabel its prices.
	if err == nil && input.Stock == nil && len(current.Stock) > 0 {
		if current.Kind != input.Kind || current.Currency != input.Currency {
			return bookTransaction{}, false, errTransactionConflict
		}
		input.Stock = current.Stock
	}
	if err == nil {
		if input.Kind == current.Kind && input.Currency == current.Currency {
			input.Stock = input.Stock.withPreviousCosts(current.Stock)
			input.Bill.keepCosts(current.Bill)
		}
		if input.PaymentMethod == "" {
			input.PaymentMethod = current.PaymentMethod
		}
		// An older client deleting a sale echoes the lines without their quotes.
		// Restore only that metadata before the exact deletion check. Edits
		// replace the receipt, including any quotes the editor dropped.
		if input.Deleted && current.Bill != nil && input.Bill != nil && len(input.Bill.Items) == len(current.Bill.Items) {
			for i := range input.Bill.Items {
				if input.Bill.Items[i].PriceQuote == "" {
					input.Bill.Items[i].PriceQuote = current.Bill.Items[i].PriceQuote
				}
			}
		}
		if current.Bill != nil && input.Bill == nil {
			if current.Kind != input.Kind || current.Currency != input.Currency ||
				current.AmountMinor != input.AmountMinor || !slices.EqualFunc(current.Stock, input.Stock, stockLine.equal) {
				return bookTransaction{}, false, errTransactionConflict
			}
			input.Bill = current.Bill
		}
	}
	if err == nil && current.Bill != nil && current.Bill.CheckoutID != "" {
		// A client released before split checkout may leave out the checkout fields.
		bill := *input.Bill
		if input.Currency != current.Currency || bill.PaidMinor != input.AmountMinor || bill.EntryID != "" ||
			(bill.CheckoutID != "" && (bill.CheckoutID != current.Bill.CheckoutID || bill.CheckoutSize != current.Bill.CheckoutSize)) ||
			(bill.Number != "" && bill.Number != current.Bill.Number) {
			return bookTransaction{}, false, errTransactionConflict
		}
		bill.CheckoutID, bill.CheckoutSize, bill.Number = current.Bill.CheckoutID, current.Bill.CheckoutSize, current.Bill.Number
		input.Bill = &bill
	} else if input.Bill != nil && input.Bill.CheckoutID != "" && !creatingCheckout {
		return bookTransaction{}, false, errInvalidBill
	}
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		if input.BaseRevision != 0 || input.Deleted {
			return bookTransaction{}, false, errTransactionConflict
		}
	case err != nil:
		return bookTransaction{}, false, err
	case current.MutationID == input.MutationID:
		if actor != account || base != input.BaseRevision || !current.transactionChange.equal(input.transactionChange) {
			return bookTransaction{}, false, errTransactionConflict
		}
		return current, false, nil
	case current.Deleted || current.Revision != input.BaseRevision:
		return bookTransaction{}, false, errTransactionConflict
	case input.Deleted && !current.sameDetails(input.transactionChange):
		// Deletion alone never grants the ability to alter the amount.
		return bookTransaction{}, false, errTransactionConflict
	}
	// A stock movement can change even if the same lines are sent back,
	// for example by switching a purchase to a sale or voiding the sale.
	changesStock := !slices.EqualFunc(input.Stock, current.Stock, stockLine.equal) || (len(current.Stock) > 0 &&
		(input.Deleted || input.Kind != current.Kind || input.Currency != current.Currency))
	if changesStock {
		// The surrounding transaction or bill admission already checks the
		// caller's specific create/amend/delete authority for the parent.
		access, err := inventoryPermissions(ctx, tx, vault, account, true, true)
		if err != nil {
			return bookTransaction{}, false, err
		}
		if !access.use {
			return bookTransaction{}, false, errInventoryDenied
		}
		if err := gold.Require(ctx, tx, account); err != nil {
			return bookTransaction{}, false, err
		}
	}
	return current, true, nil
}

func saveTransaction(ctx context.Context, tx pgx.Tx, vault, account, id string, current bookTransaction, input transactionInput) (bookTransaction, bool, error) {
	if err := writeBillReplacement(ctx, tx, vault, account, id, input); err != nil {
		return bookTransaction{}, false, err
	}
	if current.Revision != 0 {
		if _, err := tx.Exec(ctx, `UPDATE book_transactions SET is_current=false
 WHERE vault_id=$1::uuid AND revision=$2`, vault, current.Revision); err != nil {
			return bookTransaction{}, false, err
		}
	}
	if !input.Deleted {
		retained := current.Stock
		if current.Kind != input.Kind {
			retained = nil
		}
		// prepareTransaction looked for this mutation before it let the save come here.
		if err := checkStockProducts(ctx, tx, vault, input.Stock, retained); err != nil {
			return bookTransaction{}, false, notSaved(err)
		}
	}
	if input.Stock == nil {
		input.Stock = stockLines{}
	}
	saved := bookTransaction{ID: id, ReplacesBill: current.ReplacesBill, transactionChange: input.transactionChange}
	if source := input.Replacement; source != nil {
		saved.ReplacesBill = &billReplacementLink{ID: source.ID, Revision: source.Revision, MutationID: source.MutationID}
	}
	err := tx.QueryRow(ctx, `INSERT INTO book_transactions (
 vault_id,revision,id,base_revision,mutation_id,account_id,kind,amount_minor,currency,occurred_on,category,note,deleted,stock,payment_method,bill)
 VALUES ($1::uuid,(SELECT COALESCE(MAX(revision),0)+1 FROM book_transactions WHERE vault_id=$1::uuid),
 $2::uuid,$3,$4::uuid,$5::uuid,$6,$7,$8,$9::text::date,$10,$11,$12,$13::jsonb,NULLIF($14,''),$15::jsonb)
 ON CONFLICT (vault_id,mutation_id) DO NOTHING RETURNING revision,(extract(epoch FROM recorded_at)*1000000)::bigint`, vault, id, input.BaseRevision,
		input.MutationID, account, input.Kind, input.AmountMinor, input.Currency, input.Date,
		input.Category, input.Note, input.Deleted, input.Stock, input.PaymentMethod, input.Bill).Scan(&saved.Revision, &saved.RecordedAtUS)
	if errors.Is(err, pgx.ErrNoRows) {
		return bookTransaction{}, false, errTransactionConflict
	}
	return saved, err == nil, err
}
