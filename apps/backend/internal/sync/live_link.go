package sync

import (
	"context"
	"errors"
	"math/big"
	"regexp"
	"sort"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/tabstate"
)

var ErrLiveCustomerMissing = errors.New("not_synced")

// LiveCustomer checks the same seat as bill publication. A suspended link
// may still be inspected (without its address) and revoked.
func LiveCustomer(ctx context.Context, tx pgx.Tx, vault, rel, account, device, action string) (string, error) {
	read := action == ""
	_, vis, err := bookSeat(ctx, tx, vault, account, device, !read, read || action == "off")
	if err != nil {
		return "", err
	}
	if vis.Limited() {
		return "", ErrVisibilityRestricted
	}
	var archived bool
	err = tx.QueryRow(ctx, `SELECT v.archived_at IS NOT NULL FROM vaults v JOIN accounts a ON a.id=v.owner_account_id
	 WHERE v.vault_id=$1 AND v.pending_delete_at IS NULL AND a.disabled_at IS NULL AND a.pending_delete_at IS NULL`, vault).Scan(&archived)
	if err != nil || archived || action == "off" {
		return "", err
	}

	// Only these events determine publication. Preserve the projection's
	// HLC ordering (server_seq breaks ties) without replaying any entries.
	rows, err := tx.Query(ctx, `SELECT event_type,COALESCE(local_target_id,target_id::text,''),relationship_id::text,
	 hlc_physical_ms,hlc_logical,hlc_device_id::text,payload FROM events
	 WHERE vault_id=$1 AND redacted_at IS NULL AND
	 ((relationship_id=$2 AND event_type IN ('person_added','person_archived','person_unarchived'))
	   OR event_type='vault_setting_set') ORDER BY server_seq`, vault, rel)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	var events []LedgerEvent
	for rows.Next() {
		e := LedgerEvent{VaultID: vault}
		if err := rows.Scan(&e.EventType, &e.TargetID, &e.RelationshipID, &e.HLC.PMS, &e.HLC.L, &e.HLC.DID, &e.Payload); err != nil {
			return "", err
		}
		events = append(events, e)
	}
	if err := rows.Err(); err != nil {
		return "", err
	}
	p, err := ApplyEvents(events)
	if err != nil {
		return "", err
	}
	if p.VaultSettings["share_bill_links"] == "false" {
		if read {
			return "", nil
		}
		return "", ErrVisibilityRestricted
	}
	r := p.Relationships[rel]
	if r == nil {
		return "", ErrLiveCustomerMissing
	}
	if r.ArchivedAt != nil || !visibleCustomer(p.Users[r.UserBID]) || !ledgerUUID(r.UserBID) {
		if read {
			return "", nil
		}
		return "", pgx.ErrNoRows
	}
	return r.UserBID, nil
}

// These are the only fields that may cross the public boundary. In
// particular, never marshal a WebLedger, tab party or transaction here.
type LiveStatement struct {
	Shop      string        `json:"shop"`
	Person    string        `json:"person"`
	UpdatedAt int64         `json:"updated_at_ms"`
	Balances  []LiveBalance `json:"balances"`
	Entries   []LiveEntry   `json:"entries"`
}
type LiveBalance struct {
	Currency string `json:"currency"`
	Amount   string `json:"amount"`
}
type LiveKind string

const (
	LiveDebt    LiveKind = "debt"
	LivePayment LiveKind = "payment"
	LiveSale    LiveKind = "sale"
	LiveOpening LiveKind = "opening"
	LiveHawala  LiveKind = "hawala"
)

type LiveEntry struct {
	Kind     LiveKind `json:"kind"`
	Date     int64    `json:"date"`
	Currency string   `json:"currency"`
	Type     string   `json:"type"`
	Amount   string   `json:"amount"`
	Note     *string  `json:"note,omitempty"`
}

// ReadLiveStatement is called only after capability verification in this
// snapshot. Bind both relationship and user so a reassignment fails closed.
func ReadLiveStatement(ctx context.Context, tx pgx.Tx, vault, rel, user string, showNotes bool) (*LiveStatement, error) {
	events, _, err := loadVaultEvents(ctx, tx, vault)
	if err != nil {
		return nil, err
	}
	p, err := ApplyEvents(events)
	if err != nil {
		return nil, err
	}
	r := p.Relationships[rel]
	if r == nil || r.UserBID != user || r.ArchivedAt != nil || !visibleCustomer(p.Users[user]) || p.VaultSettings["share_bill_links"] == "false" {
		return nil, pgx.ErrNoRows
	}
	view := WebLedger{VaultID: vault}
	if err := tx.QueryRow(ctx, `SELECT name,legacy_currency,default_entry_currency FROM vaults WHERE vault_id=$1`, vault).Scan(&view.Name, &view.LegacyCurrency, &view.DefaultEntryCurrency); err != nil {
		return nil, err
	}
	// Do not construct other customers' display rows, private descriptions or
	// tab histories. This uses the website's amendment, date and chapter fold.
	p.Relationships = map[string]*RelationshipProjection{rel: r}
	if err := populateWebLedger(&view, &p, events, nil); err != nil {
		return nil, err
	}
	statement := &LiveStatement{Shop: liveText(view.Name), Person: liveText(p.Users[user].DisplayName), Entries: []LiveEntry{}}
	var updated time.Time
	err = tx.QueryRow(ctx, `SELECT greatest(
 (SELECT max(server_received_at) FROM events WHERE vault_id=$1 AND redacted_at IS NULL AND (relationship_id=$2 OR target_id=$3)),
 (SELECT max(greatest(t.created_at,t.closed_at,p.joined_at,e.created_at,to_timestamp(e.status_at_ms/1000.0))) FROM tab_parties p JOIN tabs t ON t.id=p.tab_id LEFT JOIN tab_entries e ON e.tab_id=t.id WHERE p.vault_id=$1 AND p.relationship_id=$2)
 )`, vault, rel, user).Scan(&updated)
	if err != nil {
		return nil, err
	}
	statement.UpdatedAt = updated.UnixMilli()
	rows := view.Entries[:0]
	for _, e := range view.Entries {
		if e.RelationshipID == rel && !e.IsDeleted && e.DisputedAt == nil {
			rows = append(rows, e)
		}
	}
	var references map[string]string
	if showNotes {
		for _, e := range rows {
			if e.HawalaID != "" {
				references, err = liveReferences(ctx, tx, vault, rel)
				if err != nil {
					return nil, err
				}
				break
			}
		}
	}
	private, err := webPrivateRows(rows, &p)
	if err != nil {
		return nil, err
	}
	periods, _, err := webSharedPeriods(ctx, tx, vault, &rel)
	if err != nil {
		return nil, err
	}
	type sharedKey struct {
		tab string
		seq int64
	}
	included := map[sharedKey]bool{}
	summary, err := tabstate.SummarizeRows(periods[rel], private[rel], func(i int) {
		e := rows[i]
		row := LiveEntry{Date: e.CreatedAt, Currency: e.Currency, Amount: e.AmountAFN, Type: e.Type, Kind: LiveKind(e.Type)}
		switch {
		case e.HawalaID != "":
			row.Kind = LiveHawala
			if ref, ok := references[e.CurrentEventID]; ok {
				row.Note = &ref
			}
		case e.BillBalance:
			row.Kind = LiveSale
		case showNotes:
			row.Note = e.Note
		}
		statement.Entries = append(statement.Entries, row)
	}, func(tab string, seq int64) { included[sharedKey{tab, seq}] = true })
	if err != nil {
		return nil, err
	}
	for _, b := range summary.Balances {
		statement.Balances = append(statement.Balances, LiveBalance{b.Currency, b.Recorded})
	}
	if len(statement.Balances) == 0 {
		code := view.DefaultEntryCurrency
		if r.DefaultEntryCurrency != nil {
			code = *r.DefaultEntryCurrency
		}
		statement.Balances = []LiveBalance{{code, "0.00"}}
	}
	if len(included) > 0 {
		shared, err := tx.Query(ctx, `SELECT t.id::text,e.seq,e.occurred_at_ms,t.currency,e.amount_minor,
    CASE WHEN left(e.direction,1)=p.role THEN 'debt' ELSE 'payment' END,e.kind,CASE WHEN $3 THEN e.note END
    FROM tab_parties p JOIN tabs t ON t.id=p.tab_id JOIN tab_entries e ON e.tab_id=t.id
    WHERE p.vault_id=$1 AND p.relationship_id=$2 ORDER BY t.id,e.seq DESC`, vault, rel, showNotes)
		if err != nil {
			return nil, err
		}
		defer shared.Close()
		for shared.Next() {
			var key sharedKey
			var e LiveEntry
			var minor int64
			if err := shared.Scan(&key.tab, &key.seq, &e.Date, &e.Currency, &minor, &e.Type, &e.Kind, &e.Note); err != nil {
				return nil, err
			}
			if included[key] {
				if e.Kind != LiveOpening {
					e.Kind = LiveKind(e.Type)
				}
				e.Amount = tabstate.Major(big.NewInt(minor))
				statement.Entries = append(statement.Entries, e)
				delete(included, key)
			}
		}
		if err := shared.Err(); err != nil {
			return nil, err
		}
		if len(included) > 0 {
			return nil, tabstate.ErrHistoryUnavailable
		}
	}
	for i := range statement.Entries {
		row := &statement.Entries[i]
		if row.Note != nil {
			note := liveText(*row.Note)
			row.Note = &note
		}
	}
	sort.SliceStable(statement.Entries, func(i, j int) bool { return statement.Entries[i].Date > statement.Entries[j].Date })
	return statement, nil
}

// Customer-visible text can itself contain pasted numbers or identifiers.
var liveSensitive = regexp.MustCompile(`(?i)[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|\+?\p{Nd}(?:[\p{Zs}\p{Cf}().-]*\p{Nd}){8,}`)

func liveText(s string) string { return liveSensitive.ReplaceAllString(s, "…") }

// Resolve each posting's original journal mutation, including a correction
// or a cancellation. Never interpret the signed or edited note as a number.
func liveReferences(ctx context.Context, tx pgx.Tx, vault, rel string) (map[string]string, error) {
	rows, err := tx.Query(ctx, `SELECT e.event_id::text,h.data->>'number'
	FROM events e JOIN book_hawala_history h ON h.vault_id=e.vault_id
	 AND h.id::text=e.payload->>'hawala_id'
	 AND h.mutation_id::text=COALESCE(NULLIF(e.payload->>'hawala_change_id',''),e.payload->>'hawala_id')
	WHERE e.vault_id=$1 AND e.relationship_id=$2 AND e.redacted_at IS NULL
	 AND e.event_type='entry_created' AND e.payload ? 'hawala_id'`, vault, rel)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	refs := make(map[string]string)
	for rows.Next() {
		var id, number string
		if err := rows.Scan(&id, &number); err != nil {
			return nil, err
		}
		if billNumberPattern.MatchString(number) {
			refs[id] = number
		}
	}
	return refs, rows.Err()
}
