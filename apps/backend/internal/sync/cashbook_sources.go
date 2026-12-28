package sync

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/credit"
	"github.com/matee/kaata-backend/internal/gold"
)

type cashSource struct {
	RelationshipID string  `json:"relationship_id,omitempty"`
	Source         string  `json:"source"`
	ID             string  `json:"id"`
	Name           string  `json:"name"`
	Direction      string  `json:"direction"`
	Currency       string  `json:"currency"`
	AmountMinor    int64   `json:"amount_minor"`
	OccurredAt     int64   `json:"occurred_at_ms"`
	Method         *string `json:"method"`
	Pending        int     `json:"pending"`
}

// Project the financial fields the drawer uses. Closed and settled tallies
// can still explain past money movements. Opening and reversal rows cannot.
func readCashSources(ctx context.Context, tx pgx.Tx, vault string, stockTallies []string) ([]cashSource, error) {
	p, err := LoadVaultProjection(ctx, tx, vault)
	if err != nil {
		return nil, err
	}
	var legacyCurrency string
	if err := tx.QueryRow(ctx, "SELECT legacy_currency FROM vaults WHERE vault_id=$1::uuid", vault).Scan(&legacyCurrency); err != nil {
		return nil, err
	}
	stock := make(map[string]bool, len(stockTallies))
	for _, key := range stockTallies {
		stock[key] = true
	}
	contactName := func(relationship string) (string, bool) {
		rel := p.Relationships[relationship]
		if rel == nil || rel.VaultID != vault || p.Users[rel.UserBID] == nil {
			return "", false
		}
		person := p.Users[rel.UserBID]
		// Removing a relationship keeps its past cash, including the name.
		if !visibleCustomer(person) {
			return "", true
		}
		return person.DisplayName, true
	}
	sources := []cashSource{}
	for _, entry := range p.Entries {
		currency := entry.Currency
		if currency == "" {
			currency = legacyCurrency
		}
		if entry.IsDeleted || entry.DeletedAt != nil || entry.DisputedAt != nil ||
			entry.BillBalance || entry.HawalaID != "" || entry.TransferID != "" || entry.TransferSide != "" ||
			stock["private:"+entry.ID] || gold.Metal(currency) ||
			(entry.Type != "payment" && entry.Type != "debt") {
			continue
		}
		name, found := contactName(entry.RelationshipID)
		if !found {
			continue
		}
		amount, err := credit.Minor(entry.AmountAFN.String())
		if err != nil || amount > maxJavaScriptSafeInteger {
			return nil, fmt.Errorf("cashbook tally amount is not representable: %s", entry.ID)
		}
		if amount <= 0 {
			continue
		}
		direction := "out"
		if entry.Type == "payment" {
			direction = "in"
		}
		sources = append(sources, cashSource{RelationshipID: entry.RelationshipID, Source: "private", ID: entry.ID, Name: name, Direction: direction,
			Currency: currency, AmountMinor: amount, OccurredAt: entry.CreatedAt, Method: entry.ReceiptMethod})
	}
	rows, err := tx.Query(ctx, `SELECT p.relationship_id::text,e.id::text,
		CASE WHEN (p.role='a' AND e.direction='a_to_b') OR (p.role='b' AND e.direction='b_to_a')
		THEN 'out' ELSE 'in' END,t.currency,e.amount_minor,e.occurred_at_ms,e.receipt_method,
		(e.status='pending')::int
		FROM tab_parties p JOIN tabs t ON t.id=p.tab_id JOIN tab_entries e ON e.tab_id=t.id
		WHERE p.vault_id=$1::uuid AND p.joined_at IS NOT NULL AND p.relationship_id IS NOT NULL
		AND e.kind='entry' AND e.voided_by_entry_id IS NULL AND e.removal_state IS DISTINCT FROM 'approved'
		AND e.status IN ('accepted','recorded','pending')`, vault)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		row := cashSource{Source: "shared"}
		var relationship string
		if err := rows.Scan(&relationship, &row.ID, &row.Direction, &row.Currency, &row.AmountMinor,
			&row.OccurredAt, &row.Method, &row.Pending); err != nil {
			return nil, err
		}
		name, found := contactName(relationship)
		if !found || stock["shared:"+row.ID] || gold.Metal(row.Currency) {
			continue
		}
		if row.AmountMinor > maxJavaScriptSafeInteger {
			return nil, fmt.Errorf("cashbook shared tally amount is not representable: %s", row.ID)
		}
		row.RelationshipID = relationship
		row.Name = name
		sources = append(sources, row)
	}
	return sources, rows.Err()
}
