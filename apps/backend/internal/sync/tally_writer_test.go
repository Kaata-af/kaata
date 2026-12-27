package sync

import (
	"errors"
	"testing"

	"github.com/google/uuid"
)

func TestTallyWriterAfterPeerCorrections(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	author := f.seedAccount(t, "original-author@example.test")
	peer := f.seedAccount(t, "peer-requester@example.test")
	other, tab := uuid.NewString(), uuid.NewString()
	tx, err := f.pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := tx.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("INSERT INTO vaults(vault_id,owner_account_id,name,currency) VALUES($1,$2,'Peer','AFN')", other, peer)
	exec("INSERT INTO tabs(id,currency) VALUES($1,'AFN')", tab)
	for _, p := range []struct{ role, book, account string }{{"a", f.vaultID, f.ownerAcct}, {"b", other, peer}} {
		exec(`INSERT INTO tab_parties(tab_id,role,token_hash,account_id,vault_id,relationship_id,joined_at,linked_at_ms,history_order)
		 VALUES($1,$2,$3,$4,$5,$6,NOW(),1,nextval('tab_party_history_order_seq'))`, tab, p.role, uuid.NewString(), p.account, p.book, uuid.NewString())
	}
	// Model a chain already written by a server that put the requesting
	// side on the replacement. The original author's clerk rights survive.
	var prev *string
	for i, side := range []string{"a", "b", "b"} {
		actor := peer
		if i == 0 {
			actor = author
		}
		id := uuid.NewString()
		exec(`INSERT INTO tab_entries(id,tab_id,seq,rev,created_by,direction,amount_minor,occurred_at_ms,status,
		 author_account_id,author_evidence_account_id,replaces_entry_id)
		 VALUES($1,$2,$3,$3,$4,'a_to_b',100,1,'accepted',$5,$5,$6)`, id, tab, i+1, side, actor, prev)
		prev = &id
	}
	for _, test := range []struct {
		vault, actor, direction string
		editor, want            bool
	}{
		{f.vaultID, author, "out", false, true},
		{f.vaultID, f.ownerAcct, "out", true, true},
		{f.vaultID, f.ownerAcct, "out", false, false},
		{other, peer, "in", true, false},
	} {
		err := checkSharedStockParent(ctx, tx, test.vault, test.actor, *prev, test.direction, test.editor)
		if test.want && err != nil || !test.want && !errors.Is(err, errInventoryDenied) {
			t.Fatalf("stock %+v: %v", test, err)
		}
		req := mediaRequest{vault: test.vault, account: test.actor, ids: attachmentQuery{Shared: []string{*prev}}}
		targets := make(map[tallyRef]mediaTarget)
		if err := req.sharedTargets(ctx, tx, targets, true, test.editor, true); err != nil {
			t.Fatal(err)
		}
		if target, ok := targets[tallyRef{"shared", *prev}]; !ok || target.write != test.want {
			t.Fatalf("file %+v: %+v", test, targets)
		}
	}
}
