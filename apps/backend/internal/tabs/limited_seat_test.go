package tabs

import (
	"errors"
	"net/http"
	"slices"
	"testing"

	"github.com/google/uuid"
)

func TestLimitedSeatCannotRecoverFullTabsOrQueuedAlerts(t *testing.T) {
	f := newHTTPFixture(t)
	ctx := t.Context()
	a, b := settlementParties(t, f.tabFixture)
	staff := seedAccount(t, f.pool, "clerk@example.test", "Clerk")
	seedMember(t, f.pool, f.vaultA, staff, "clerk")
	session := f.jwtFor(t, staff)
	authz := "Bearer " + session
	preferences := legacyNotificationPreferences()
	token := "ExpoPushToken[limited_staff_phone]"
	sends, _ := preferenceProvider(t, f)
	registerAccountPush(t, f, session, token, preferences)
	registerPreferences(t, f, a.TabID, session, token, preferences)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	private, err := f.svc.Create(ctx, CreateInput{AccountID: &staff, Currency: "USD", Label: "Personal"})
	if err != nil {
		t.Fatal(err)
	}
	f.append(t, b, "b_to_a", "10", 100)
	exec(`INSERT INTO account_connection_notifications(event_kind,source_id,recipient_account_id,actor_account_id,actor_label,vault_id,vault_label)
 VALUES('vault_member_left',$1,$2,$3,'Private coworker',$4,'Shop')`, uuid.NewString(), staff, f.acctA, f.vaultA)
	if page, err := f.svc.listInbox(ctx, staff, "en", 0, connectionEventKinds); err != nil || len(page.Items) < 2 {
		t.Fatalf("expected initial tab and connection history: %+v, %v", page, err)
	}
	previous, err := f.svc.PartyByAccount(ctx, a.TabID, staff)
	if err != nil {
		t.Fatal(err)
	}
	role := uuid.NewString()
	exec(`INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions,own_entries_only,hide_totals,hide_members)
 VALUES($1,$2,'My entries','clerk',ARRAY['entry.create'],true,true,true)`, role, f.vaultA)
	exec(`UPDATE vault_members SET custom_role_id=$1 WHERE vault_id=$2 AND account_id=$3`, role, f.vaultA, staff)

	if _, err := f.svc.Get(ctx, previous, 0); !errors.Is(err, ErrNotFound) {
		t.Fatalf("stale party returned a full tab: %v", err)
	}
	path := "/v1/tabs/" + a.TabID
	for _, suffix := range []string{"", "/due-reminder"} {
		if res := f.do(t, http.MethodGet, path+suffix, authz, nil, "a"); res.status != http.StatusNotFound {
			t.Fatalf("restricted tab %s status = %d", suffix, res.status)
		}
	}
	mine, err := f.svc.Mine(ctx, staff)
	if err != nil || len(mine.Tabs) != 1 || mine.Tabs[0].Tab.ID != private.Tab.ID {
		t.Fatalf("private membership scope: %+v, %v", mine, err)
	}
	if ids, err := f.svc.recipients(ctx, a.TabID); err != nil || slices.Contains(ids, staff) || !slices.Contains(ids, f.acctA) {
		t.Fatalf("incorrect live recipients: %v, %v", ids, err)
	}
	if page, err := f.svc.listInbox(ctx, staff, "en", 0, connectionEventKinds); err != nil || len(page.Items) != 0 || page.Unread != 0 || page.LatestID != "0" {
		t.Fatalf("hidden inbox data: %+v, %v", page, err)
	}
	if found, err := f.svc.deliverPush(ctx); err != nil || !found {
		t.Fatal("expected queued tab job", found, err)
	}
	if found, err := f.svc.deliverAccountPush(ctx); err != nil || !found {
		t.Fatal("expected queued account job", found, err)
	}
	f.append(t, b, "b_to_a", "20", 200)
	if found, err := f.svc.deliverPush(ctx); err != nil || found || sends.Load() != 0 {
		t.Fatal("restricted device received or queued a private notice", found, sends.Load(), err)
	}
	// A party may have been directly bound before its member was demoted.
	// That legacy binding does not bypass the current seat restriction.
	exec(`UPDATE tab_parties SET account_id=$1 WHERE tab_id=$2 AND role='a'`, staff, a.TabID)
	if _, err := f.svc.PartyByAccount(ctx, a.TabID, staff); !errors.Is(err, ErrNotFound) {
		t.Fatalf("restricted directly bound member recovered tab: %v", err)
	}
	if _, err := f.svc.PartyByAccount(ctx, a.TabID, f.acctB); err != nil {
		t.Fatalf("other party lost access: %v", err)
	}
}
