package vaults

import (
	"slices"
	"testing"

	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/db"
)

// A kaata that is deleted for good takes everything recorded in it along. A new
// table with a vault_id fails here until it is purged or named as kept.
func TestPurgeCoversEveryKaataTable(t *testing.T) {
	f := newArchiveRecoveryFixture(t)
	purgedElsewhere := []string{
		"events", "vault_snapshots", // Deleted and counted on their own.
		"book_hawala_history", // Goes with book_hawalas.
	}
	kept := []string{
		// The tombstone, who had access when, and the audit log.
		"vaults", "vault_members", "vault_devices", "vault_custom_roles",
		"vault_member_credit_permissions", "vault_ownership_invites", "vault_audit_log",
		// The other side of a shared account and the reader of a notice keep theirs.
		"tab_parties", "account_connection_notifications",
	}
	rows, err := f.pool.Query(t.Context(), `SELECT table_name FROM information_schema.tables
	 JOIN information_schema.columns USING (table_schema, table_name)
	 WHERE table_schema=current_schema() AND table_type='BASE TABLE' AND column_name='vault_id'`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var tables []string
	for rows.Next() {
		var table string
		if err := rows.Scan(&table); err != nil {
			t.Fatal(err)
		}
		tables = append(tables, table)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	expected := slices.Concat(purgedTables, purgedElsewhere, kept)
	for _, table := range tables {
		if !slices.Contains(expected, table) {
			t.Errorf("%s keeps its rows when a kaata is deleted for good; add it to purgedTables, or to kept with the reason", table)
		}
	}
	for _, table := range expected {
		if !slices.Contains(tables, table) {
			t.Errorf("%s has no vault_id any more", table)
		}
	}
}

func TestPurgeLeavesNoRecordsBehind(t *testing.T) {
	f := newArchiveRecoveryFixture(t)
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(t.Context(), query, args...); err != nil {
			t.Fatal(err)
		}
	}
	rows := func(table string) (count int) {
		t.Helper()
		if err := f.pool.QueryRow(t.Context(), `SELECT count(*) FROM `+table+` WHERE vault_id=$1`, f.vault).Scan(&count); err != nil {
			t.Fatal(err)
		}
		return count
	}
	install, tab := uuid.NewString(), uuid.NewString()
	exec(`INSERT INTO installs(install_id) VALUES($1)`, install)
	exec(`INSERT INTO tabs(id,currency) VALUES($1,'AFN')`, tab)
	seed := func() {
		t.Helper()
		exec(`INSERT INTO cashbook_records(vault_id,revision,kind,id,base_revision,mutation_id,account_id,data)
		 VALUES($1,1,'day','AFN-2026-12-25',0,gen_random_uuid(),$2,'{"opening_minor":250000}')`, f.vault, f.account)
		exec(`INSERT INTO customer_credit_limits(vault_id,relationship_id,max_collect_minor,mode,updated_at_ms,currency)
		 VALUES($1,gen_random_uuid(),500000,'warn',1,'AFN')`, f.vault)
		exec(`INSERT INTO customer_credit_limit_notifications(vault_id,relationship_id,enabled,updated_at_ms)
		 VALUES($1,gen_random_uuid(),true,1)`, f.vault)
		exec(`INSERT INTO customer_credit_limit_notification_revisions(vault_id,updated_at_ms) VALUES($1,1)`, f.vault)
		exec(`INSERT INTO customer_credit_alerts(vault_id,relationship_id,groups,updated_at_ms)
		 VALUES($1,gen_random_uuid(),'[]',1)`, f.vault)
		exec(`INSERT INTO customer_credit_alert_revisions(vault_id,updated_at_ms) VALUES($1,1)`, f.vault)
		exec(`INSERT INTO customer_credit_event_refusals(vault_id,event_id) VALUES($1,gen_random_uuid())`, f.vault)
		exec(`INSERT INTO customer_credit_tab_refusals(tab_id,entry_id,vault_id) VALUES($1,gen_random_uuid(),$2)`, tab, f.vault)
		exec(`INSERT INTO credit_push_subscriptions(vault_id,install_id,account_id,vault_member_id,session_epoch,token,preferences)
		 SELECT vault_id,$2,account_id,id,0,'token','{}' FROM vault_members WHERE vault_id=$1`, f.vault, install)
		exec(`INSERT INTO abandoned_shared_invites(account_id,vault_id,relationship_id,request_id)
		 VALUES($1,$2,gen_random_uuid(),gen_random_uuid())`, f.account, f.vault)
	}
	// These tables postdate migration 142. Only the live purge can encounter them.
	exec(`INSERT INTO rial_switches(vault_id,seq,request_id,signature,period_units,before_rows,after_hash)
	 VALUES($1,1,gen_random_uuid(),'signature','{}','{"amount_minor":12345}','hash')`, f.vault)
	exec(`INSERT INTO rial_phone_sync(vault_id,account_id,device_id,through_seq,pending)
	 VALUES($1,$2,$3,1,false)`, f.vault, f.account, install)
	seedReleaseVaultRecords(t, f, f.vault, f.account)
	seed()
	for _, table := range purgedTables {
		// Private entry media, the only kind this fixture could hold, already
		// goes with its event.
		if table != "tally_attachments" && rows(table) == 0 {
			t.Fatalf("the fixture has no row in %s", table)
		}
	}
	if result, err := purgeOneVault(t.Context(), f.pool, f.vault); err != nil || result.skipped {
		t.Fatalf("purge: %+v %v", result, err)
	}
	for _, table := range slices.Concat(purgedTables, []string{"events", "vault_snapshots", "book_hawala_history"}) {
		if left := rows(table); left != 0 {
			t.Errorf("%s kept %d rows", table, left)
		}
	}

	// Older purges left these rows behind. The migration clears them, and only
	// for kaatas that are gone for good.
	seed()
	open := uuid.NewString()
	if _, err := NewService(f.pool).Create(t.Context(), CreateInput{AccountID: f.account, VaultID: open, Name: "Open", Currency: "AFN"}); err != nil {
		t.Fatal(err)
	}
	exec(`INSERT INTO cashbook_records(vault_id,revision,kind,id,base_revision,mutation_id,data)
	 VALUES($1,1,'day','AFN-2026-12-25',0,gen_random_uuid(),'{}')`, open)
	exec(`DELETE FROM schema_migrations WHERE name='142_purge_leftovers.sql'`)
	if err := db.Migrate(t.Context(), f.pool); err != nil {
		t.Fatal(err)
	}
	for _, table := range purgedTables {
		if left := rows(table); left != 0 {
			t.Errorf("the migration left %d rows in %s", left, table)
		}
	}
	var untouched int
	if err := f.pool.QueryRow(t.Context(), `SELECT count(*) FROM cashbook_records WHERE vault_id=$1`, open).Scan(&untouched); err != nil || untouched != 1 {
		t.Fatalf("the migration touched an open kaata: rows=%d err=%v", untouched, err)
	}
}

func seedReleaseVaultRecords(t *testing.T, f *archiveRecoveryFixture, vault, account string) {
	t.Helper()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(t.Context(), query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`WITH link AS (
	 INSERT INTO live_links(vault_id,kind,subject_id,customer_id,nonce,generation)
	 VALUES($1,'customer',gen_random_uuid(),gen_random_uuid(),gen_random_bytes(24),1)
	 RETURNING vault_id,kind,subject_id,generation)
	 INSERT INTO live_link_requests(vault_id,kind,subject_id,generation,request_id,action)
	 SELECT vault_id,kind,subject_id,generation,gen_random_uuid(),'create' FROM link`, vault)
	exec(`INSERT INTO shared_customer_list_preferences(account_id,vault_id,relationship_id,hidden,changed_at_ms,mutation_id)
	 VALUES($1,$2,gen_random_uuid(),TRUE,1,gen_random_uuid())`, account, vault)
	exec(`INSERT INTO inventory_adjustment_undos(vault_id,original_id,reversal_id)
	 VALUES($1,gen_random_uuid(),gen_random_uuid())`, vault)
	exec(`INSERT INTO bill_replacements(vault_id,source_id,source_revision,source_mutation_id,
	 replacement_id,replacement_mutation_id,account_id)
	 VALUES($1,gen_random_uuid(),1,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),$2)`, vault, account)
	exec(`INSERT INTO bill_replacement_refusals(vault_id,mutation_id,replacement_id,source_id,source_revision,
	 source_mutation_id,account_id,code,related_id)
	 VALUES($1,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),1,gen_random_uuid(),$2,'bill_replacement_conflict',gen_random_uuid())`, vault, account)
}

func TestReleaseRecordsFollowVaultAndSharedTallyLifecycles(t *testing.T) {
	f := newArchiveRecoveryFixture(t)
	ctx := t.Context()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	count := func(want int, query string, args ...any) {
		t.Helper()
		var got int
		if err := f.pool.QueryRow(ctx, query, args...).Scan(&got); err != nil || got != want {
			t.Errorf("%s: count=%d, want %d, err=%v", query, got, want, err)
		}
	}
	peer, owned, surviving := uuid.NewString(), uuid.NewString(), uuid.NewString()
	exec(`INSERT INTO accounts(id,email,email_normalized,name)
	 VALUES($1,'release-peer@example.test','release-peer@example.test','Other shop')`, peer)
	for vault, owner := range map[string]string{owned: f.account, surviving: peer} {
		if _, err := NewService(f.pool).Create(ctx, CreateInput{AccountID: owner, VaultID: vault, Name: "Shop", Currency: "AFN"}); err != nil {
			t.Fatal(err)
		}
		seedReleaseVaultRecords(t, f, vault, owner)
	}
	exec(`INSERT INTO shared_customer_list_preferences(account_id,vault_id,relationship_id,hidden,changed_at_ms,mutation_id)
	 VALUES($1,$2,gen_random_uuid(),TRUE,1,gen_random_uuid())`, f.account, surviving)

	tab, entry := uuid.NewString(), uuid.NewString()
	exec(`INSERT INTO tabs(id,currency,rev) VALUES($1,'AFN',1)`, tab)
	exec(`INSERT INTO tab_parties(tab_id,role,token_hash,account_id,vault_id,relationship_id,joined_at)
	 VALUES($1,'a','release-a',$2,$3,gen_random_uuid(),now()),($1,'b','release-b',$4,$5,gen_random_uuid(),now())`,
		tab, f.account, f.vault, peer, surviving)
	exec(`INSERT INTO tab_entries(id,tab_id,seq,rev,created_by,direction,amount_minor,occurred_at_ms)
	 VALUES($1,$2,1,1,'a','a_to_b',500,1)`, entry, tab)
	exec(`INSERT INTO tab_entry_proposal_ends(id,tab_id,entry_id,requested_by,requester_account_id,
	 requester_member_role,expected_rev,requested_at_ms,state,withdrawn_by_account_id)
	 VALUES(gen_random_uuid(),$1,$2,'a',$3,'owner',1,1,'withdrawn',$3)`, tab, entry, f.account)
	exec(`INSERT INTO tab_direct_changes(id,tab_id,entry_id,actor_account_id,actor_party,expected_rev)
	 VALUES(gen_random_uuid(),$1,$2,$3,'a',1)`, tab, entry, f.account)
	sharedReceipts := []string{"tab_entry_proposal_ends", "tab_direct_changes"}
	if result, err := purgeOneVault(ctx, f.pool, f.vault); err != nil || result.skipped {
		t.Fatalf("purge: %+v %v", result, err)
	}
	for _, table := range sharedReceipts {
		count(1, `SELECT count(*) FROM `+table+` WHERE tab_id=$1`, tab)
	}

	vaultRecords := []string{"live_links", "live_link_requests", "shared_customer_list_preferences",
		"inventory_adjustment_undos", "bill_replacements", "bill_replacement_refusals"}
	for _, table := range vaultRecords {
		count(1, `SELECT count(*) FROM `+table+` WHERE vault_id=$1`, owned)
	}
	if err := f.auth.DeleteAccount(ctx, f.account); err != nil {
		t.Fatal(err)
	}
	for _, table := range vaultRecords {
		count(0, `SELECT count(*) FROM `+table+` WHERE vault_id=$1`, owned)
		count(1, `SELECT count(*) FROM `+table+` WHERE vault_id=$1`, surviving)
	}
	count(0, `SELECT count(*) FROM shared_customer_list_preferences WHERE account_id=$1`, f.account)
	count(1, `SELECT count(*) FROM tab_entries WHERE id=$1 AND amount_minor=500`, entry)
	for _, table := range sharedReceipts {
		count(1, `SELECT count(*) FROM `+table+` WHERE tab_id=$1`, tab)
	}
	// These receipts follow the shared tally itself when that parent is deleted.
	exec(`DELETE FROM tabs WHERE id=$1`, tab)
	for _, table := range sharedReceipts {
		count(0, `SELECT count(*) FROM `+table+` WHERE tab_id=$1`, tab)
	}
}
