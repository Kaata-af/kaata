package sync

import (
	"context"
	"encoding/json"

	"github.com/jackc/pgx/v5"
)

// Keep the wire type independent of the private journal. In particular a
// saved contact who paid cash did not settle through their ledger account.
type WebHawalaDescription struct {
	Sender           string `json:"sender"`
	Recipient        string `json:"recipient"`
	SenderAccount    bool   `json:"sender_account"`
	RecipientAccount bool   `json:"recipient_account"`
	Destination      string `json:"destination,omitempty"`
	District         string `json:"district,omitempty"`
	// The number this posting's own reference carries, also after the
	// shopkeeper replaced the whole note.
	Number string `json:"number,omitempty"`
}

func describeWebHawala(entry *WebLedgerEntry, action string, current, previous *hawalaInput) *WebHawalaDescription {
	matches := func(h *hawalaInput) bool {
		return h != nil && h.ID == entry.HawalaID && h.Currency == entry.Currency &&
			((h.Sender.Relationship == entry.RelationshipID && h.Sender.method() == "ledger") ||
				(h.Recipient.Relationship == entry.RelationshipID && h.Recipient.method() == "ledger"))
	}
	// A move can reverse a previous account or currency and post a new one
	// in the same edit. The sign alone cannot distinguish those from a
	// reduction in the original amount.
	snapshot := current
	if action == "cancel" || (action == "edit" && !matches(current)) {
		snapshot = previous
	}
	if !matches(snapshot) || snapshot.Sender.Name == "" || snapshot.Recipient.Name == "" {
		return nil
	}
	return &WebHawalaDescription{
		Sender:           snapshot.Sender.Name,
		Recipient:        snapshot.Recipient.Name,
		SenderAccount:    snapshot.Sender.Relationship != "" && snapshot.Sender.method() == "ledger",
		RecipientAccount: snapshot.Recipient.Relationship != "" && snapshot.Recipient.method() == "ledger",
		Destination:      snapshot.Destination,
		District:         snapshot.District,
		Number:           current.Number,
	}
}

// WebLedger already checked the active account, membership, device and
// visibility in this same read snapshot. Ordinary ledger access alone never
// unlocks the journal, including for an owner viewing an archived book.
func populateWebHawalaDescriptions(ctx context.Context, tx pgx.Tx, view *WebLedger, account string, events []LedgerEvent) error {
	if view.ArchivedAtMS != nil || view.Visibility != nil || !roleSatisfies(view.Role, "viewer") {
		return nil
	}
	byEvent := make(map[string]*WebLedgerEntry)
	for _, entries := range [][]WebLedgerEntry{view.Entries, view.SharedPrivateEntries} {
		for i := range entries {
			entry := &entries[i]
			if !entry.IsDeleted && entry.HawalaID != "" {
				byEvent[entry.CurrentEventID] = entry
			}
		}
	}
	if len(byEvent) == 0 {
		return nil
	}
	if allowed, err := transactionAccess(ctx, tx, view.VaultID, account); err != nil || !allowed {
		return err
	}

	// The creation's mutation ID is the hawala ID even for backfilled
	// history (which has no event_ids). Corrections sign their own mutation
	// ID. Never identify a posting by a reused number or the latest head.
	byMutation := make(map[string][]*WebLedgerEntry)
	for _, event := range events {
		entry := byEvent[event.EventID]
		if entry == nil || event.EventType != EventEntryCreated || event.TargetID != entry.ID {
			continue
		}
		var leg struct {
			ChangeID string `json:"hawala_change_id"`
		}
		if json.Unmarshal(event.Payload, &leg) != nil {
			continue
		}
		id := leg.ChangeID
		if id == "" {
			id = entry.HawalaID
		}
		if ledgerUUID(id) {
			byMutation[id] = append(byMutation[id], entry)
		}
	}
	ids := make([]string, 0, len(byMutation))
	for id := range byMutation {
		ids = append(ids, id)
	}
	if len(ids) == 0 {
		return nil
	}
	rows, err := tx.Query(ctx, `
		SELECT h.mutation_id::text, h.action, h.data, base.data
		  FROM book_hawala_history h
		  JOIN vaults v ON v.vault_id=h.vault_id AND v.purged_at IS NULL
		  LEFT JOIN book_hawala_history base ON base.vault_id=h.vault_id
		    AND base.id=h.id AND base.revision=h.base_revision
		 WHERE h.vault_id=$1::uuid AND h.mutation_id=ANY($2::uuid[])`, view.VaultID, ids)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id, action string
		var current hawalaInput
		var previous *hawalaInput
		if err := rows.Scan(&id, &action, &current, &previous); err != nil {
			return err
		}
		for _, entry := range byMutation[id] {
			entry.HawalaDescription = describeWebHawala(entry, action, &current, previous)
		}
	}
	return rows.Err()
}
