package sync

import (
	"context"
	"encoding/json"
	"io"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

type checkoutChange struct {
	ID string `json:"id"`
	transactionInput
}

type checkoutResponse struct {
	Transactions []bookTransaction `json:"transactions"`
}

func parseBookCheckout(raw []byte, checkout string) ([]checkoutChange, bool) {
	var entries []json.RawMessage
	if !decodeBookObject(raw, map[string]any{"changes": &entries}) || len(entries) < 2 || len(entries) > maxStockLines {
		return nil, false
	}
	changes := make([]checkoutChange, len(entries))
	ids, mutations, currencies := map[string]bool{}, map[string]bool{}, map[string]bool{}
	products := make(map[string]bool)
	for i, entry := range entries {
		change := &changes[i]
		in, valid := parseTransactionFields(entry, &change.ID)
		if !valid || !ledgerUUID(change.ID) || ids[change.ID] || mutations[in.MutationID] || currencies[in.Currency] ||
			in.Kind != "sale" || in.Deleted || in.BaseRevision != 0 || in.Bill == nil ||
			in.Bill.CheckoutID != checkout || in.Bill.CheckoutSize != len(entries) || len(in.Stock) != len(in.Bill.Items) {
			return nil, false
		}
		change.transactionInput = in
		first := changes[0]
		if in.Date != first.Date || in.Bill.Number != first.Bill.Number || in.Bill.Customer != first.Bill.Customer ||
			in.Bill.CustomerID != first.Bill.CustomerID || in.Bill.RelationshipID != first.Bill.RelationshipID {
			return nil, false
		}
		for _, item := range in.Bill.Items {
			if item.ProductID == "" || products[item.ProductID+item.SizeID] {
				return nil, false
			}
			products[item.ProductID+item.SizeID] = true
		}
		ids[change.ID], mutations[in.MutationID], currencies[in.Currency] = true, true, true
	}
	return changes, len(products) <= maxStockLines
}

// BookCheckout records the components of one fully paid bill together. Each
// component keeps its own currency for the existing cash and stock reports.
func (h *Handler) BookCheckout(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentication required")
		return
	}
	vault, checkout := chi.URLParam(r, "vault_id"), chi.URLParam(r, "checkout_id")
	if !ledgerUUID(vault) || !ledgerUUID(checkout) {
		writeTransactionResponse(w, nil, errInvalidBill)
		return
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 256<<10))
	changes, valid := parseBookCheckout(raw, checkout)
	if err != nil || !valid {
		writeTransactionResponse(w, nil, errInvalidBill)
		return
	}
	result, err := h.svc.bookCheckout(unitsContext(r), vault, claims.AccountID, claims.InstallID, checkout, changes)
	writeTransactionResponse(w, result, err)
}

func (s *Service) bookCheckout(ctx context.Context, vault, account, device, checkout string, changes []checkoutChange) (any, error) {
	return s.withTransactionAccess(ctx, vault, account, device, rolepolicy.EntryCreate, func(tx pgx.Tx, _ []string) (any, bool, error) {
		canReadInventory, err := transactionInventoryRead(ctx, tx, vault, account)
		if err != nil {
			return nil, false, err
		}
		original, err := readCheckout(ctx, tx, vault, account, checkout)
		if err != nil {
			return nil, false, err
		}
		result := checkoutResponse{Transactions: make([]bookTransaction, 0, len(changes))}
		if len(original) > 0 {
			if len(original) != len(changes) {
				return nil, false, errTransactionConflict
			}
			for _, change := range changes {
				saved, exists := original[change.ID]
				if !exists || !saved.transactionChange.equal(change.transactionChange) {
					return nil, false, errTransactionConflict
				}
				result.Transactions = append(result.Transactions, saved.withVisibleCosts(canReadInventory))
			}
			return result, false, nil
		}
		for _, change := range changes {
			input := change.transactionInput
			previous, fresh, err := prepareTransaction(ctx, tx, vault, account, change.ID, &input, canReadInventory, true)
			if err != nil {
				return nil, false, err
			}
			if !fresh {
				return nil, false, errTransactionConflict
			}
			if err := checkBillChange(ctx, tx, vault, previous, input, nil, nil); err != nil {
				return nil, false, err
			}
			saved, _, err := saveTransaction(ctx, tx, vault, account, change.ID, previous, input)
			if err != nil {
				return nil, false, err
			}
			result.Transactions = append(result.Transactions, saved.withVisibleCosts(canReadInventory))
		}
		return result, true, nil
	})
}

// Read the original rows under the same book lock as creation. Later edits
// or deletions cannot turn a lost response into a second sale.
func readCheckout(ctx context.Context, tx pgx.Tx, vault, account, checkout string) (map[string]bookTransaction, error) {
	rows, err := tx.Query(ctx, `SELECT `+transactionColumns+`,COALESCE(account_id::text,'') FROM book_transactions
 WHERE vault_id=$1::uuid AND base_revision=0 AND bill ? 'checkout_id' AND bill->>'checkout_id'=$2`, vault, checkout)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	original := make(map[string]bookTransaction)
	for rows.Next() {
		var sale bookTransaction
		var actor string
		if err := rows.Scan(append(sale.columns(), &actor)...); err != nil {
			return nil, err
		}
		if actor != account {
			return nil, errTransactionConflict
		}
		original[sale.ID] = sale
	}
	return original, rows.Err()
}
