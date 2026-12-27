package sync

import (
	"context"
	"math/big"
	"sort"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/tabstate"
)

type WebSharedTab struct {
	ID                 string  `json:"id"`
	GroupID            *string `json:"group_id"`
	Role               string  `json:"role"`
	Currency           string  `json:"currency"`
	HistoryOrder       *string `json:"history_order"`
	LinkedAtMS         *int64  `json:"linked_at_ms"`
	ClosedAtMS         *int64  `json:"closed_at_ms"`
	RecordingMode      string  `json:"recording_mode"`
	Rev                int64   `json:"rev"`
	UnjoinedInvitation bool    `json:"unjoined_invitation"`
}

type WebSharedPerson struct {
	Tabs                  []WebSharedTab             `json:"tabs"`
	Balances              []tabstate.CurrencySummary `json:"balances"`
	PendingForYou         int                        `json:"pending_for_you"`
	PrivateWritable       bool                       `json:"private_writable"`
	UnusedInvitationsOnly bool                       `json:"unused_invitations_only"`
}

// An abandoned invitation can be presented as an ordinary private customer.
// Keep the binding for future invitations, even if all it contains is an
// opening copied from the private book and the audit row withdrawing it.
func unusedInvitationsOnly(history []tabstate.SummaryPeriod) bool {
	for _, period := range history {
		if period.Role != "a" || period.ClosedAt == nil || !period.Unjoined || period.SettledThrough != nil {
			return false
		}
		for _, entry := range period.Entries {
			if entry.CreatedBy != "a" || entry.RemovalPending {
				return false
			}
			if entry.Kind != "void" && !(entry.Kind == "opening" && entry.Status == "pending" && entry.Voided) {
				return false
			}
		}
	}
	return len(history) > 0
}

// Read the same participation and entry evidence for a whole web ledger or
// for a single settlement under the vault's write lock.
func webSharedPeriods(ctx context.Context, tx pgx.Tx, vaultID string, relationshipID *string) (map[string][]tabstate.SummaryPeriod, map[string][]WebSharedTab, error) {
	rows, err := tx.Query(ctx, `SELECT p.relationship_id::text,t.id::text,t.group_id::text,p.role,t.currency,
		p.history_order,p.history_order::text,p.linked_at_ms,t.closed_at,t.recording_mode,t.rev,
		`+tabstate.UnjoinedInvitationSQL+`,
		(SELECT MAX(s.through_seq) FROM tab_settlements s WHERE s.tab_id=t.id)
		FROM tab_parties p JOIN tabs t ON t.id=p.tab_id
		WHERE p.vault_id=$1::uuid AND p.relationship_id IS NOT NULL AND ($2::uuid IS NULL OR p.relationship_id=$2::uuid)
		ORDER BY p.relationship_id,t.currency,p.history_order NULLS FIRST,t.id`, vaultID, relationshipID)
	if err != nil {
		return nil, nil, err
	}
	periods := map[string][]tabstate.SummaryPeriod{}
	bindings := map[string][]WebSharedTab{}
	tabRelationship := map[string]string{}
	tabIndex := map[string]int{}
	for rows.Next() {
		var relationship string
		var binding WebSharedTab
		var period tabstate.SummaryPeriod
		var closed *time.Time
		if err := rows.Scan(&relationship, &binding.ID, &binding.GroupID, &binding.Role, &binding.Currency, &period.Order,
			&binding.HistoryOrder, &binding.LinkedAtMS, &closed, &binding.RecordingMode, &binding.Rev, &binding.UnjoinedInvitation, &period.SettledThrough); err != nil {
			rows.Close()
			return nil, nil, err
		}
		if closed != nil {
			at := closed.UnixMilli()
			binding.ClosedAtMS = &at
		}
		period.ID, period.Role, period.Currency = binding.ID, binding.Role, binding.Currency
		period.LinkedAt, period.ClosedAt, period.Unjoined = binding.LinkedAtMS, binding.ClosedAtMS, binding.UnjoinedInvitation
		tabIndex[binding.ID] = len(periods[relationship])
		tabRelationship[binding.ID] = relationship
		periods[relationship] = append(periods[relationship], period)
		bindings[relationship] = append(bindings[relationship], binding)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	if len(periods) == 0 {
		return periods, bindings, nil
	}
	rows, err = tx.Query(ctx, `SELECT e.tab_id::text,e.amount_minor::text,e.direction,e.kind,e.status,e.created_by,e.seq,e.occurred_at_ms,
		e.voided_by_entry_id IS NOT NULL,(e.removal_state IS NOT DISTINCT FROM 'pending' OR e.correction_request_id IS NOT NULL)
		FROM tab_entries e WHERE EXISTS (SELECT 1 FROM tab_parties p
			WHERE p.tab_id=e.tab_id AND p.vault_id=$1::uuid AND p.relationship_id IS NOT NULL
			AND ($2::uuid IS NULL OR p.relationship_id=$2::uuid) AND (p.role='a' OR e.invitation_private IS NOT TRUE))
		ORDER BY e.tab_id,e.seq`, vaultID, relationshipID)
	if err != nil {
		return nil, nil, err
	}
	for rows.Next() {
		var id, minor, direction string
		var entry tabstate.SummaryEntry
		if err := rows.Scan(&id, &minor, &direction, &entry.Kind, &entry.Status, &entry.CreatedBy, &entry.Seq, &entry.OccurredAt,
			&entry.Voided, &entry.RemovalPending); err != nil {
			rows.Close()
			return nil, nil, err
		}
		relationship, found := tabRelationship[id]
		if !found {
			rows.Close()
			return nil, nil, tabstate.ErrHistoryUnavailable
		}
		index := tabIndex[id]
		period := &periods[relationship][index]
		entry.Minor = new(big.Int)
		if _, ok := entry.Minor.SetString(minor, 10); !ok {
			rows.Close()
			return nil, nil, errLedgerAmountUnsupported
		}
		if (period.Role == "a" && direction == "b_to_a") || (period.Role == "b" && direction == "a_to_b") {
			entry.Minor.Neg(entry.Minor)
		}
		period.Entries = append(period.Entries, entry)
	}
	rows.Close()
	return periods, bindings, rows.Err()
}

func populateWebSharedLedger(ctx context.Context, tx pgx.Tx, view *WebLedger, projection *Projection) error {
	periods, bindings, err := webSharedPeriods(ctx, tx, view.VaultID, nil)
	if err != nil || len(periods) == 0 {
		return err
	}
	private, err := webPrivateRows(view.SharedPrivateEntries, projection)
	if err != nil {
		return err
	}
	return applyWebSummaries(view, projection, periods, bindings, private)
}

func webPrivateRows(entries []WebLedgerEntry, projection *Projection) (map[string][]tabstate.SummaryPrivate, error) {
	private := map[string][]tabstate.SummaryPrivate{}
	for _, entry := range entries {
		if entry.IsDeleted {
			continue
		}
		minor, ok := new(big.Rat).SetString(entry.AmountAFN)
		if !ok {
			return nil, errLedgerAmountUnsupported
		}
		minor.Mul(minor, big.NewRat(100, 1))
		value := new(big.Int).Set(minor.Num())
		if entry.Type == "payment" {
			value.Neg(value)
		}
		source := projection.Entries[entry.ID]
		settled := entry.SettledAt != nil || (source != nil && source.IsSettled)
		private[entry.RelationshipID] = append(private[entry.RelationshipID], tabstate.SummaryPrivate{
			Currency: entry.Currency, Minor: value, RecordedAt: entry.RecordedAtMS,
			OccurredAt: entry.CreatedAt, Settled: settled, Disputed: entry.DisputedAt != nil,
		})
	}
	return private, nil
}

func applyWebSummaries(view *WebLedger, projection *Projection, periods map[string][]tabstate.SummaryPeriod, bindings map[string][]WebSharedTab, private map[string][]tabstate.SummaryPrivate) error {
	unused := map[string]*WebLedgerPerson{}
	for i := range view.People {
		person := &view.People[i]
		history, linked := periods[person.RelationshipID]
		if !linked {
			continue
		}
		summary, err := tabstate.Summarize(history, private[person.RelationshipID])
		if err != nil {
			view.CreditBalancesComplete = false
			continue
		} // Keep the explicit incomplete/shared placeholder.
		person.Shared = &WebSharedPerson{Tabs: bindings[person.RelationshipID], Balances: summary.Balances, PendingForYou: summary.PendingForYou}
		person.Shared.UnusedInvitationsOnly = unusedInvitationsOnly(history)
		if person.Shared.UnusedInvitationsOnly {
			unused[person.RelationshipID] = person
		}
		person.Shared.PrivateWritable = view.ArchivedAtMS == nil && person.ArchivedAt == nil && roleRank[view.Role] >= 2
		for _, binding := range person.Shared.Tabs {
			if binding.ClosedAtMS == nil {
				person.Shared.PrivateWritable = false
			}
		}
		for _, period := range history {
			if period.Unjoined {
				for _, entry := range period.Entries {
					if entry.Kind == "opening" && entry.Status == "pending" && !entry.Voided {
						person.Shared.PrivateWritable = false
					}
				}
			}
		}
		if person.Shared.PrivateWritable && roleRank[view.Role] >= 3 {
			for i := range view.SharedPrivateEntries {
				entry := &view.SharedPrivateEntries[i]
				if entry.RelationshipID != person.RelationshipID || entry.BillBalance || entry.HawalaID != "" || entry.TransferID != "" || entry.IsDeleted || entry.SettledAt != nil || entry.DisputedAt != nil {
					continue
				}
				if source := projection.Entries[entry.ID]; source != nil && source.IsSettled {
					continue
				}
				if boundary, ok := person.SettledThrough[entry.Currency]; ok && boundary >= entry.RecordedAtMS {
					continue
				}
				var latest *tabstate.SummaryPeriod
				for i := range history {
					period := &history[i]
					if period.Currency == entry.Currency && !period.Unjoined && (latest == nil || (period.Order != nil && (latest.Order == nil || *period.Order > *latest.Order))) {
						latest = period
					}
				}
				if latest == nil || (latest.LinkedAt != nil && entry.RecordedAtMS > *latest.LinkedAt) {
					entry.ReadOnly = false
				}
			}
		}
		person.LastEntryAt = summary.LastEntryAt
		person.IsSettled = &summary.IsSettled
		if person.ArchivedAt == nil {
			view.IncompletePeople--
		}
	}
	sort.Slice(view.SharedPrivateEntries, func(i, j int) bool {
		if view.SharedPrivateEntries[i].CreatedAt != view.SharedPrivateEntries[j].CreatedAt {
			return view.SharedPrivateEntries[i].CreatedAt > view.SharedPrivateEntries[j].CreatedAt
		}
		return view.SharedPrivateEntries[i].ID < view.SharedPrivateEntries[j].ID
	})
	// A cancelled invitation's currencies and copied opening timestamps do
	// not open a new private chapter or change the customer's activity date.
	return setWebPersonActivity(unused, view.SharedPrivateEntries)
}
