package sync

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"testing"

	"github.com/google/uuid"
)

func TestRecordAgainMovesStockAndMediaAtomically(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	in := newEntryMove(t, f)
	setGold(t, f, f.ownerAcct, true)
	dev := f.anchorDeviceID
	product, media := uuid.NewString(), uuid.NewString()
	createProduct := sampleProduct()
	if _, err := f.svc.inventory(ctx, in.VaultID, f.ownerAcct, dev, "product", product, 0, &createProduct); err != nil {
		t.Fatal(err)
	}
	remove, replacement := &in.Events[0], &in.Events[1]
	linked := inventoryInput{MutationID: uuid.NewString(), inventoryFields: inventoryFields{Date: "2026-12-16",
		inventoryTally: &inventoryTally{Direction: "out", Stock: stockLines{{ProductID: product, Quantity: 1250, UnitMinor: 310}}}}}
	if _, err := f.svc.inventory(ctx, in.VaultID, f.ownerAcct, dev, "private", *remove.TargetID, 0, &linked); err != nil {
		t.Fatal(err)
	}
	stockBase := linked.MutationID
	if _, err := f.pool.Exec(ctx, `INSERT INTO tally_attachments(id,vault_id,uploader_id,entry_id,private_event_id,content_type,byte_size,media)
	 SELECT $1,$2,$3,$4,event_id,'image/jpeg',2,$5 FROM events WHERE vault_id=$2 AND target_id=$4 AND event_type='entry_created'`,
		media, in.VaultID, f.ownerAcct, *remove.TargetID, []byte{1, 2}); err != nil {
		t.Fatal(err)
	}
	remove.HLC, replacement.HLC = replacement.HLC, remove.HLC
	replacement.RelationshipID = remove.RelationshipID
	changeTransfer(t, f, replacement, map[string]any{"relationship_id": *remove.RelationshipID})
	linked.Direction, linked.MutationID = "in", replacement.EventID
	stock, err := json.Marshal(linked)
	if err != nil {
		t.Fatal(err)
	}
	hash := sha256.Sum256(stock)
	changeTransfer(t, f, remove, map[string]any{"record_again": true, "record_again_stock_sha256": hex.EncodeToString(hash[:]), "record_again_stock_ids": []string{stockBase}})
	in.recordAgainStock = json.RawMessage(`{"wrong":true}`)
	requirePairRejected(t, f, in, "invalid_entry_move", 3)
	checkEntryMoveBalances(t, f, in, 1234, 0)
	in.recordAgainStock = stock
	result, err := f.svc.PushEvents(ctx, in)
	if err != nil || len(result.Accepted) != 2 || result.Accepted[0].EventID != replacement.EventID {
		t.Fatalf("replace before delete: %+v %v", result, err)
	}
	checkEntryMoveBalances(t, f, in, 0, -235)
	var target string
	var contents []byte
	if err := f.pool.QueryRow(ctx, `SELECT entry_id::text,media FROM tally_attachments WHERE id=$1`, media).Scan(&target, &contents); err != nil || target != *replacement.TargetID || !bytes.Equal(contents, []byte{1, 2}) {
		t.Fatalf("photo moved: %s %v %v", target, contents, err)
	}
	var originalVoided, stockKept bool
	if err := f.pool.QueryRow(ctx, `SELECT
	 EXISTS (SELECT 1 FROM inventory_records WHERE vault_id=$1 AND id=$2 AND is_current AND data->>'voided'='true'),
	 EXISTS (SELECT 1 FROM inventory_records WHERE vault_id=$1 AND id=$3 AND is_current AND data->>'direction'='in'
	   AND data->'stock'->0->>'qty_milli'='1250' AND data->'stock'->0->>'unit_minor'='310')`,
		in.VaultID, *remove.TargetID, *replacement.TargetID).Scan(&originalVoided, &stockKept); err != nil || !originalVoided || !stockKept {
		t.Fatalf("stock replaced, not doubled: %v %v %v", originalVoided, stockKept, err)
	}
	if second, err := f.svc.PushEvents(ctx, in); err != nil || len(second.Duplicates) != 2 {
		t.Fatalf("retry: %+v %v", second, err)
	}
	beforePair := result.Accepted[0].ServerSeq - 1
	for limit := 1; limit <= 3; limit++ {
		pull := PullInput{VaultID: f.vaultID, AccountID: f.ownerAcct, AfterServerSeq: beforePair - int64(limit-1), Limit: limit}
		page, err := f.svc.PullEvents(ctx, pull)
		if err != nil {
			t.Fatal(err)
		}
		if limit > 1 {
			if len(page.Events) != limit-1 || page.NextAfterServerSeq != beforePair || !page.HasMore {
				t.Fatalf("limit %d: page must end before the pair: %+v", limit, page)
			}
			pull.AfterServerSeq = page.NextAfterServerSeq
			page, err = f.svc.PullEvents(ctx, pull)
			if err != nil {
				t.Fatal(err)
			}
		}
		if page.NextAfterServerSeq != beforePair+2 {
			t.Fatalf("limit %d: pull cursor must advance past both halves: %+v", limit, page)
		}
		assertPreservedSignedEvents(t, f.vaultID, []PushEvent{*replacement, *remove}, page.Events)
	}
}

func TestRecordAgainChecksFinalBalanceAtHardLimit(t *testing.T) {
	f := newM2Fixture(t)
	in := newEntryMove(t, f)
	remove, replacement := &in.Events[0], &in.Events[1]
	remove.HLC, replacement.HLC = replacement.HLC, remove.HLC
	replacement.RelationshipID = remove.RelationshipID
	changeTransfer(t, f, remove, map[string]any{"record_again": true})
	changeTransfer(t, f, replacement, map[string]any{"relationship_id": *remove.RelationshipID,
		"type": "debt", "currency": "AFN", "amount_afn": 12.34, "receipt_method": nil})
	if _, err := f.pool.Exec(t.Context(), `UPDATE vault_members SET role='editor' WHERE vault_id=$1`, in.VaultID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO customer_credit_limits(vault_id,relationship_id,currency,max_collect_minor,mode,updated_at_ms,restrict_editors)
		VALUES ($1,$2,'AFN',1234,'clerk_block',1,true)`, in.VaultID, *remove.RelationshipID); err != nil {
		t.Fatal(err)
	}
	result, err := f.svc.PushEvents(t.Context(), in)
	if err != nil || len(result.Accepted) != 2 {
		t.Fatalf("the original 12.34 should count once: %+v %v", result, err)
	}
	checkEntryMoveBalances(t, f, in, 1234, 0)
}
