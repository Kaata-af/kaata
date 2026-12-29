package sync

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"reflect"
	"slices"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/httpx"
	rt "github.com/matee/kaata-backend/internal/redenomination"
)

type rialPreview struct {
	PhonesEnabled bool              `json:"phones_enabled"`
	MinimumPhone  string            `json:"minimum_phone,omitempty"`
	Phones        []rialPhone       `json:"phones,omitempty"`
	PhonesClosed  bool              `json:"phones_closed,omitempty"`
	Change        rialChange        `json:"change"`
	Entries       int               `json:"entries"`
	Customers     int               `json:"customers"`
	Records       int               `json:"records"`
	Before        map[string]string `json:"before"`
	After         map[string]string `json:"after"`
	Blocks        []rt.Block        `json:"blocks"`
	Names         map[string]string `json:"names"`
	CanUndo       bool              `json:"can_undo"`
	Version       int64             `json:"version"`
}
type rialUnusedConfirmed struct{}

type rialBackup struct {
	Settings rialChange
	Rows     map[string]rialRow
}
type rialPlan struct {
	rialWork
	Backup     rialBackup
	Seq        int64
	Clock      HLC
	Projection *Projection
}

func rialHash(values ...any) string {
	b, _ := json.Marshal(values)
	return fmt.Sprintf("%x", sha256.Sum256(b))
}
func rialSetting(current, from string) string {
	if current == from {
		return rt.Other(current)
	}
	return current
}

var errRialConflict = errors.New("review this book again")
var errRialDenied = errors.New("Rial switch unavailable")

func (s *Service) prepareRial(ctx context.Context, tx pgx.Tx, vault, from string, undo bool, offset int) (*rialPlan, error) {
	var cur, def, legacy string
	// Preserve the original web-only test until the rollout is explicitly enabled.
	var used, web bool
	if err := tx.QueryRow(ctx, `SELECT currency,default_entry_currency,legacy_currency,(`+rialUsedSQL+`),
 NOT EXISTS(SELECT 1 FROM vault_members m WHERE m.vault_id=$1 AND m.revoked_at IS NULL AND m.accepted_at IS NOT NULL AND
 (NOT EXISTS(SELECT 1 FROM installs i WHERE i.account_id=m.account_id AND i.platform='web')
 OR EXISTS(SELECT 1 FROM installs i WHERE i.account_id=m.account_id AND i.platform IS DISTINCT FROM 'web')))
 AND NOT EXISTS (SELECT 1 FROM vault_devices d LEFT JOIN installs i ON i.install_id=d.device_id
 WHERE d.vault_id=$1 AND i.platform IS DISTINCT FROM 'web')
 AND NOT EXISTS(SELECT 1 FROM events e LEFT JOIN installs i ON i.install_id=e.device_id
 WHERE e.vault_id=$1 AND i.platform IS DISTINCT FROM 'web')
 FROM vaults WHERE vault_id=$1`, vault).Scan(&cur, &def, &legacy, &used, &web); err != nil {
		return nil, err
	}
	events, seq, err := loadVaultEvents(ctx, tx, vault)
	if err != nil {
		return nil, err
	}
	p := NewProjection()
	for _, e := range orderedLedger(events) {
		if err := applyOne(&p, &e); err != nil {
			return nil, fmt.Errorf("incomplete source %s: %w", e.EventID, err)
		}
	}
	if !used && legacy != "IRR" && cur != "IRR" && def != "IRR" && !p.hasRial() {
		return nil, errRialDenied
	}
	rows, err := rialRows(ctx, tx, vault)
	if err != nil {
		return nil, err
	}
	before, err := rialRows(ctx, tx, vault)
	if err != nil {
		return nil, err
	}
	var enabled []string
	if raw := p.VaultSettings["enabled_currencies"]; raw != "" {
		if err := json.Unmarshal([]byte(raw), &enabled); err != nil {
			return nil, err
		}
	} else {
		for _, e := range p.Entries {
			if !slices.Contains(enabled, e.Currency) {
				enabled = append(enabled, e.Currency)
			}
		}
		slices.Sort(enabled)
	}
	if !slices.Contains(enabled, def) {
		enabled = append(enabled, def)
	}
	settings := rialChange{Currency: cur, Default: def, Enabled: enabled}
	preview := &rialPreview{Blocks: []rt.Block{}, Names: map[string]string{}}
	w := &rialPlan{rialWork: rialWork{From: from, Rows: rows, Before: before, Changed: map[string]bool{}, Preview: preview, Offset: offset}, Seq: seq, Projection: &p, Backup: rialBackup{Settings: settings, Rows: map[string]rialRow{}}}
	preview.PhonesEnabled = s.rialPhones.enabled(vault)
	preview.MinimumPhone = minimumRialPhone
	preview.Phones, err = rialPhones(ctx, tx, vault, seq)
	if err != nil {
		return nil, err
	}
	var reviewPhones []string
	preview.PhonesClosed = (!web || len(preview.Phones) > 0) && !preview.PhonesEnabled
	if preview.PhonesClosed {
		w.block(vault, "phone")
	}
	for i := range preview.Phones {
		phone := &preview.Phones[i]
		// Undo already requires the switch to be the last financial change.
		// A current phone still exactly one event behind is in the restored unit.
		if undo && phone.Status == "sync" && phone.beforeSwitch {
			phone.Status = "before_switch"
		}
		reviewPhones = append(reviewPhones, phone.device, phone.Status)
		if phone.Status == "update" || phone.Status == "sync" {
			w.block(vault, "phone")
		}
	}
	for id, rel := range p.Relationships {
		if u := p.Users[rel.UserBID]; u != nil {
			preview.Names[id] = u.DisplayName
		}
	}
	// Pending, open and closed periods in either unit can own balances.
	// Other units matter only for affected customers in an active group.
	shared, err := tx.Query(ctx, `SELECT DISTINCT COALESCE(p.relationship_id::text,p.tab_id::text),COALESCE(p.label,'')
 FROM tab_parties p JOIN tabs t ON t.id=p.tab_id WHERE p.vault_id=$1 AND t.currency IN ('IRR','IRT') ORDER BY 1`, vault)
	if err != nil {
		return nil, err
	}
	for shared.Next() {
		var id, label string
		if err := shared.Scan(&id, &label); err != nil {
			shared.Close()
			return nil, err
		}
		if preview.Names[id] == "" {
			preview.Names[id] = label
		}
		w.block(id, "shared")
	}
	shared.Close()
	if err := shared.Err(); err != nil {
		return nil, err
	}
	if p.PeriodUnits == nil {
		p.PeriodUnits = map[string]string{}
	}
	var previous rialBackup
	if p.Rial != nil {
		preview.Version = p.Rial.Seq
		var raw []byte
		var hash string
		if err := tx.QueryRow(ctx, `SELECT before_rows,after_hash FROM rial_switches WHERE vault_id=$1 AND seq=$2`, vault, p.Rial.Seq).Scan(&raw, &hash); err != nil {
			return nil, err
		}
		preview.CanUndo = p.Rial.Change.Undo == "" && seq == p.Rial.Seq && hash == rialHash(settings, rows)
		if undo && preview.CanUndo {
			d := json.NewDecoder(bytes.NewReader(raw))
			d.UseNumber()
			if err := d.Decode(&previous); err != nil {
				return nil, err
			}
		}
	}
	if undo && !preview.CanUndo {
		return nil, errRialConflict
	}
	if undo {
		from = rt.Other(p.Rial.Change.From)
		w.From = from
	}
	if rt.Other(from) == "" {
		return nil, errRialConflict
	}
	change := rialChange{From: from, Currency: rialSetting(cur, from), Default: rialSetting(def, from)}
	for _, code := range append(slices.Clone(enabled), rt.Other(from)) {
		code = rialSetting(code, from)
		if !slices.Contains(change.Enabled, code) {
			change.Enabled = append(change.Enabled, code)
		}
	}
	if undo {
		change = previous.Settings
		change.From = from
		change.Undo = p.Rial.ID
		for i, row := range rows {
			if old, ok := previous.Rows[row.key()]; ok {
				rows[i] = old
				w.Changed[row.key()] = true
			}
		}
	} else {
		w.convertRows(&p)
	}
	if len(change.Enabled) > 64 {
		w.block(vault, "range")
	}
	change.Token = rialHash(vault, seq, settings, before, from, undo, offset, preview.PhonesEnabled, reviewPhones)
	preview.Change = change
	customers := map[string]bool{}
	for id, e := range p.Entries {
		if e.IsDeleted || e.DeletedAt != nil || e.Currency != from || undo && !p.Rial.Entries[id] {
			continue
		}
		preview.Entries++
		customers[e.RelationshipID] = true
		preview.Names[id] = preview.Names[e.RelationshipID]
	}
	preview.Customers = len(customers)
	affected := maps.Clone(customers)
	for id, person := range p.Relationships {
		if derefStr(person.DefaultEntryCurrency) == from && (!undo || p.Rial.People[id]) {
			affected[id] = true
		}
	}
	for _, ev := range events {
		if ev.EventType == EventEntrySettled && ev.RelationshipID != nil && p.PeriodUnits[ev.EventID] == from && (!undo || p.Rial.Periods[ev.EventID]) {
			affected[*ev.RelationshipID] = true
		}
	}
	for _, row := range before {
		if w.Changed[row.key()] && (row.Source == "alert" || row.Source == "limit") {
			affected[row.ID] = true
		}
	}
	groups, err := tx.Query(ctx, `SELECT a_relationship_id::text FROM tab_groups WHERE a_vault_id=$1 AND a_relationship_id IS NOT NULL AND closed_at IS NULL
	 UNION SELECT b_relationship_id::text FROM tab_groups WHERE b_vault_id=$1 AND b_relationship_id IS NOT NULL AND closed_at IS NULL ORDER BY 1`, vault)
	if err != nil {
		return nil, err
	}
	for groups.Next() {
		var id string
		if err := groups.Scan(&id); err != nil {
			groups.Close()
			return nil, err
		}
		if affected[id] {
			w.block(id, "shared")
		}
	}
	groups.Close()
	if err := groups.Err(); err != nil {
		return nil, err
	}
	preview.Records = len(w.Changed)
	if preview.Entries+preview.Records == 0 && cur != from && def != from && !undo {
		w.block(vault, "empty")
	}
	for i, row := range before {
		if w.Changed[row.key()] {
			w.Backup.Rows[rows[i].key()] = row
			name := str(row.Data["name"])
			switch row.Source {
			case "limit", "alert":
				name = preview.Names[row.ID]
			case "hawala":
				name = str(row.Data["number"])
			case "sale":
				if bill, ok := row.Data["bill"].(map[string]any); ok {
					name = preview.Names[str(bill["relationship_id"])]
				}
			}
			if name != "" {
				preview.Names[row.key()] = name
			}
		}
	}
	for _, e := range events {
		if CompareHLC(e.HLC, w.Clock) > 0 {
			w.Clock = e.HLC
		}
	}
	original := w.atoms(&p, before)
	// Independent opening/count resets cannot be merged into another
	// drawer's carry without inventing a count for the other currency.
	cashUnits := map[string]bool{}
	var reset string
	for _, a := range original {
		switch a.Side {
		case "opening", "counted":
			reset = a.ID
			cashUnits[a.Unit] = true
		case "in", "out":
			cashUnits[a.Unit] = true
		}
	}
	if !undo && reset != "" && len(cashUnits) > 1 {
		w.block(reset, "collision")
	}
	preview.Before = rt.Totals(original)
	if !undo {
		plan := rt.Convert(from, original)
		preview.Blocks = append(preview.Blocks, plan.Blocks...)
		preview.After = plan.AfterTotals
		if len(plan.Blocks) > 0 {
			return w, nil
		}
	}
	b, _ := json.Marshal(change)
	oldPeriods := maps.Clone(p.PeriodUnits)
	if err := applyRial(&p, &LedgerEvent{EventID: "preview", Payload: b, ServerSeq: seq + 1}); err != nil {
		return nil, err
	}
	// A destination settlement must not absorb a formerly open row.
	boundaries := func(units map[string]string) map[[2]string]int64 {
		result := map[[2]string]int64{}
		for _, e := range events {
			if e.EventType != EventEntrySettled || e.RelationshipID == nil {
				continue
			}
			var s struct {
				At int64 `json:"settled_at_ms"`
			}
			_ = json.Unmarshal(e.Payload, &s)
			k := [2]string{*e.RelationshipID, units[e.EventID]}
			result[k] = max(result[k], s.At)
		}
		return result
	}
	a, z := boundaries(oldPeriods), boundaries(p.PeriodUnits)
	for id, x := range p.Entries {
		if x.IsDeleted || x.DeletedAt != nil {
			continue
		}
		unit := x.Currency
		if p.Rial.Entries[id] {
			unit = from
		}
		at := x.RecordedAtMS
		if at == 0 {
			at = x.CreatedAt
		}
		if (at <= a[[2]string{x.RelationshipID, unit}]) != (at <= z[[2]string{x.RelationshipID, x.Currency}]) {
			w.block(id, "settled")
		}
	}
	preview.After = rt.Totals(w.atoms(&p, rows))
	for k, v := range preview.Before {
		if preview.After[k] != v {
			w.block(k, "proof")
		}
	}
	if !maps.Equal(preview.Before, preview.After) && len(preview.Blocks) == 0 {
		w.block(vault, "proof")
	}
	return w, nil
}

// A dedicated route keeps ordinary push, peer relays and partial batches from
// creating this event. The registered browser signs the exact reviewed plan.
func (h *Handler) RialToman(w http.ResponseWriter, r *http.Request) {
	c, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.Error(w, 401, "authentication required")
		return
	}
	q := r.URL.Query()
	v := q.Get("vault_id")
	offset, err := strconv.Atoi(q.Get("offset"))
	if err != nil || offset < -840 || offset > 840 || !ledgerUUID(v) {
		httpx.Error(w, 400, "invalid book or time zone")
		return
	}
	var ev *PushEvent
	if r.Method == http.MethodPost {
		ev = &PushEvent{}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 65536)).Decode(ev) != nil {
			httpx.Error(w, 400, "invalid switch")
			return
		}
	}
	ctx := context.WithValue(r.Context(), rialUnusedConfirmed{}, q.Get("unused") == "1")
	result, err := h.svc.rialSwitch(ctx, v, c.AccountID, c.InstallID, q.Get("from"), q.Get("undo") == "1", offset, ev)
	switch {
	case errors.Is(err, errRialDenied), errors.Is(err, ErrNotMember):
		httpx.Error(w, 403, "unavailable")
	case errors.Is(err, errRialConflict):
		httpx.ErrorCode(w, 409, "review_again", "Review this book again")
	case err != nil:
		httpx.Error(w, 503, "Cannot verify this book")
	default:
		w.Header().Set("Cache-Control", "no-store")
		httpx.JSON(w, 200, result)
	}
}

func (s *Service) rialSwitch(ctx context.Context, v, account, device, from string, undo bool, offset int, ev *PushEvent) (any, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	role, vis, err := activeBookSeat(ctx, tx, v, account, device, true)
	if err != nil {
		return nil, err
	}
	if vis.Limited() || ev != nil && role != "owner" {
		return nil, errRialDenied
	}
	var owner string
	if err := tx.QueryRow(ctx, "SELECT owner_account_id::text FROM vaults WHERE vault_id=$1 FOR UPDATE", v).Scan(&owner); err != nil {
		return nil, err
	}
	if ev != nil {
		if account != owner || ev.EventType != rialEvent || ev.SchemaVersion != 1 || ev.HLC.DeviceID != device || derefStr(ev.ActorAccountID) != account || !ledgerUUID(ev.EventID) || derefStr(ev.TargetID) != v || ev.RelationshipID != nil || ev.AuthorSeq != nil {
			return nil, errRialDenied
		}
		var key []byte
		err = tx.QueryRow(ctx, `SELECT d.device_pubkey FROM vault_devices d JOIN installs i ON i.install_id=d.device_id AND i.account_id=d.account_id WHERE d.vault_id=$1 AND d.account_id=$2 AND d.device_id=$3 AND d.removed_at_ms IS NULL AND i.platform='web' AND i.account_deleted_at IS NULL`, v, account, device).Scan(&key)
		sig, _ := base64.StdEncoding.DecodeString(derefStr(ev.EventSigB64))
		msg, e := canonicalSignableEvent(v, ev)
		if err != nil || len(key) != ed25519.PublicKeySize || base64.StdEncoding.EncodeToString(key) != derefStr(ev.SignerDevicePubkeyB64) || e != nil || !ed25519.Verify(key, msg, sig) {
			return nil, errRialDenied
		}
		var prior string
		var seq int64
		err = tx.QueryRow(ctx, "SELECT signature,seq FROM rial_switches WHERE vault_id=$1 AND request_id=$2", v, ev.EventID).Scan(&prior, &seq)
		if err == nil {
			if prior != *ev.EventSigB64 {
				return nil, errRialConflict
			}
			return map[string]int64{"version": seq}, nil
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
	}
	plan, err := s.prepareRial(ctx, tx, v, from, undo, offset)
	if err != nil {
		return nil, err
	}
	if ev == nil {
		// A member can preview totals already visible on their ledger. Never
		// disclose transaction, inventory, policy or cash data to a restricted seat.
		if role != "owner" {
			for _, totals := range []map[string]string{plan.Preview.Before, plan.Preview.After} {
				maps.DeleteFunc(totals, func(key, _ string) bool { return key != "collect" && key != "pay" })
			}
			// A full-ledger member already sees the shared customer names.
			// Keep those blockers even when other stores are private.
			names := map[string]string{}
			blocks := []rt.Block{{ID: v, Reason: "owner"}}
			for _, b := range plan.Preview.Blocks {
				switch b.Reason {
				case "shared":
					names[b.ID] = plan.Preview.Names[b.ID]
				case "phone":
				default:
					continue
				}
				blocks = append(blocks, b)
			}
			// Only the owner signs the reviewed plan. It is a hash over every record, so private
			// amounts such as a buying price could be guessed from it.
			plan.Preview.Change.Token = ""
			plan.Preview.Phones = nil
			plan.Preview.Names = names
			plan.Preview.Records = 0
			plan.Preview.Blocks = blocks
		}
		return plan.Preview, nil
	}
	for _, phone := range plan.Preview.Phones {
		if (phone.Status == "unused" || phone.Status == "signed_out") && ctx.Value(rialUnusedConfirmed{}) != true {
			return nil, errRialConflict
		}
	}
	var signed rialChange
	if json.Unmarshal(ev.Payload, &signed) != nil || !reflect.DeepEqual(signed, plan.Preview.Change) || len(plan.Preview.Blocks) > 0 || CompareHLC(HLC{PMS: ev.HLC.PhysicalMS, L: ev.HLC.Logical, DID: device}, plan.Clock) <= 0 || ev.HLC.PhysicalMS > time.Now().Add(5*time.Minute).UnixMilli() {
		return nil, errRialConflict
	}
	seq := plan.Seq + 1
	_, err = tx.Exec(ctx, `INSERT INTO events(event_id,vault_id,server_seq,event_type,schema_version,hlc_physical_ms,hlc_logical,hlc_device_id,device_id,account_id,target_id,event_sig_b64,signer_device_pubkey,payload,server_received_at)
 VALUES($1,$2,$3,$4,1,$5,$6,$7,$7,$8,$2,$9,$10,$11,NOW())`, ev.EventID, v, seq, rialEvent, ev.HLC.PhysicalMS, ev.HLC.Logical, device, account, *ev.EventSigB64, *ev.SignerDevicePubkeyB64, ev.Payload)
	if err != nil {
		return nil, err
	}
	if err = plan.save(ctx, tx, v); err != nil {
		return nil, err
	}
	if err = s.scanCreditAlertVaultTx(ctx, tx, v, "*"); err != nil {
		return nil, err
	}
	updated, err := rialRows(ctx, tx, v)
	if err != nil {
		return nil, err
	}
	if !maps.Equal(rt.Totals(plan.atoms(plan.Projection, updated)), plan.Preview.Before) || len(plan.Preview.Blocks) != 0 {
		return nil, errRialConflict
	}
	hash := rialHash(rialChange{Currency: signed.Currency, Default: signed.Default, Enabled: signed.Enabled}, updated)
	_, err = tx.Exec(ctx, `INSERT INTO rial_switches(vault_id,seq,request_id,signature,before_rows,after_hash,period_units) VALUES($1,$2,$3,$4,$5,$6,$7)`, v, seq, ev.EventID, *ev.EventSigB64, plan.Backup, hash, plan.Projection.PeriodUnits)
	if err != nil {
		return nil, err
	}
	payload, high, err := buildSnapshotInTx(ctx, tx, v, 0, false)
	if err != nil {
		return nil, err
	}
	if high != seq {
		return nil, errRialConflict
	}
	_, err = tx.Exec(ctx, `INSERT INTO vault_snapshots(vault_id,up_to_server_seq,schema_version,snapshot,byte_size,created_at) VALUES($1,$2,$3,$4,$5,NOW())`, v, seq, SnapshotSchemaVersion, payload, len(payload))
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	s.invalidatePullCacheForVault(v)
	s.NotifyLive(v)
	return map[string]int64{"version": seq}, nil
}
