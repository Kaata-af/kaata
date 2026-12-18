package tabs

import (
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func scheduleForTest(t *testing.T, f *tabFixture, p Party, entryID string) int64 {
	t.Helper()
	due := time.Now().Add(time.Hour).UnixMilli()
	state, err := f.svc.dueReminder(t.Context(), p, &dueChange{Set: &dueReminder{EntryID: entryID, DueAtMS: due}})
	if err != nil || state.Reminder == nil || state.Reminder.EntryID != entryID || state.Reminder.DueAtMS != due {
		t.Fatalf("schedule = %+v, %v", state, err)
	}
	return due
}

func dispatchForTest(t *testing.T, f *tabFixture, tabID string, want int) {
	t.Helper()
	ctx := t.Context()
	if _, err := f.pool.Exec(ctx, "UPDATE tab_due_reminders SET due_at_ms=1 WHERE tab_id=$1::uuid", tabID); err != nil {
		t.Fatal(err)
	}
	if found, err := f.svc.dispatchDueReminder(ctx); err != nil || !found {
		t.Fatalf("dispatch = %v, %v", found, err)
	}
	if found, err := f.svc.dispatchDueReminder(ctx); err != nil || found {
		t.Fatalf("schedule was not consumed: %v, %v", found, err)
	}
	var count int
	if err := f.pool.QueryRow(ctx, `SELECT COUNT(*) FROM tab_notifications
		WHERE tab_id=$1::uuid AND event_kind='shared_due'`, tabID).Scan(&count); err != nil || count != want {
		t.Fatalf("got %d notices, want %d: %v", count, want, err)
	}
}

func TestSharedDueHTTPOptInAndConcurrentEdits(t *testing.T) {
	f := newHTTPFixture(t)
	a, b := settlementParties(t, f.tabFixture)
	entry := f.append(t, a, "a_to_b", "70", 1).Entry
	path := "/v1/tabs/" + a.TabID + "/due-reminder"
	owner := "Bearer " + f.jwtFor(t, f.acctA)
	customer := "Bearer " + f.jwtFor(t, f.acctB)
	if res := f.do(t, "GET", path, "", nil); res.status != http.StatusNotFound {
		t.Fatalf("anonymous read = %d", res.status)
	}
	got := f.do(t, "GET", path, owner, nil).json(t)
	if got["reminder"] != nil || got["can_set"] != true || got["suggested_entry_id"] != entry.ID ||
		got["offer_entry_id"] != entry.ID || got["offer_chapter_seq"] != float64(0) {
		t.Fatalf("first entry should be an unscheduled suggestion: %+v", got)
	}
	if got := f.do(t, "GET", path, customer, nil).json(t); got["offer_entry_id"] != nil || got["can_set"] != true {
		t.Fatalf("the recipient can schedule manually: %+v", got)
	}
	put := func(session, entryID string, due int64, expected any, want int) {
		t.Helper()
		r := f.do(t, "PUT", path, session, map[string]any{
			"entry_id": entryID, "due_at_ms": due, "expected_due_at_ms": expected,
		})
		if r.status != want {
			t.Fatalf("put = %d, want %d: %s", r.status, want, r.body)
		}
	}
	when := time.Now().Add(time.Hour).UnixMilli()
	viewer := seedAccount(t, f.pool, "due-viewer@example.com", "Viewer")
	seedMember(t, f.pool, f.vaultA, viewer, "viewer")
	put("Bearer "+f.jwtFor(t, viewer), entry.ID, when, nil, 403)
	put(owner, entry.ID, 1, nil, 400)
	put(owner, uuid.NewString(), when, nil, 409)
	put(owner, entry.ID, when, nil, 200)
	put(customer, entry.ID, when+1, nil, 409)
	put(customer, entry.ID, when+1, when, 200)
	got = f.do(t, "GET", path, owner, nil).json(t)
	if got["can_cancel"] != true || got["reminder"].(map[string]any)["due_at_ms"] != float64(when+1) {
		t.Fatalf("counterparty edit not visible: %+v", got)
	}
	cancel := func(expected int64, want int) {
		t.Helper()
		r := f.do(t, "DELETE", fmt.Sprintf("%s?expected_due_at_ms=%d", path, expected), owner, nil)
		if r.status != want {
			t.Fatalf("cancel = %d, want %d: %s", r.status, want, r.body)
		}
	}
	cancel(when, 409)
	cancel(when+1, 200)
	if rev := currentSettlementRev(t, f.tabFixture, b); rev != entry.Rev {
		t.Fatalf("scheduling touched the financial revision: %d", rev)
	}
	if found, err := f.svc.dispatchDueReminder(t.Context()); err != nil || found {
		t.Fatal(found, err)
	}
	if state, err := f.svc.dueReminder(t.Context(), b, nil); err != nil || state.Reminder != nil {
		t.Fatalf("cancellation not visible: %+v %v", state, err)
	}
}

func TestSharedDueOfferAfterReviewedClear(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	a, b := settlementParties(t, f)
	first := f.append(t, a, "a_to_b", "30", 1).Entry
	if _, err := f.svc.Accept(ctx, b, first.ID); err != nil {
		t.Fatal(err)
	}
	scheduleForTest(t, f, a, first.ID)
	dispatchForTest(t, f, a.TabID, 2)

	payment := f.append(t, b, "b_to_a", "30", 2).Entry
	if _, err := f.svc.Accept(ctx, a, payment.ID); err != nil {
		t.Fatal(err)
	}
	clear, err := f.svc.Settle(ctx, a, SettleInput{ID: uuid.NewString(), ExpectedRev: currentSettlementRev(t, f, a)})
	if err != nil {
		t.Fatal(err)
	}
	newEntry := f.append(t, b, "b_to_a", "12", 3).Entry
	later := f.append(t, a, "b_to_a", "4", 4).Entry
	state, err := f.svc.dueReminder(ctx, b, nil)
	if err != nil || !state.CanSet || state.Reminder != nil || state.OfferEntryID == nil ||
		*state.OfferEntryID != newEntry.ID || state.OfferChapterSeq != clear.Settlement.ThroughSeq ||
		state.SuggestedEntryID != later.ID {
		t.Fatalf("new chapter offer and manual target = %+v, %v", state, err)
	}
	if _, err := f.svc.dueReminder(ctx, a, &dueChange{Set: &dueReminder{
		EntryID: first.ID, DueAtMS: time.Now().Add(time.Hour).UnixMilli(),
	}}); !errors.Is(err, errDueReminderChanged) {
		t.Fatalf("old chapter schedule = %v", err)
	}

	if _, err := f.svc.Accept(ctx, a, newEntry.ID); err != nil {
		t.Fatal(err)
	}
	scheduleForTest(t, f, b, newEntry.ID)
	state, err = f.svc.dueReminder(ctx, b, nil)
	if err != nil || state.OfferEntryID != nil || state.Reminder == nil {
		t.Fatalf("active schedule should suppress the offer: %+v, %v", state, err)
	}
	dispatchForTest(t, f, b.TabID, 4)
}

func TestSharedDueReadinessTracksEachAccount(t *testing.T) {
	f := newHTTPFixture(t)
	sends, _ := preferenceProvider(t, f)
	a, _ := settlementParties(t, f.tabFixture)
	entry := f.append(t, a, "a_to_b", "12", 1).Entry
	scheduleForTest(t, f.tabFixture, a, entry.ID)
	url := "/v1/tabs/" + a.TabID + "/due-reminder"
	yours := f.jwtFor(t, f.acctA)
	others := f.jwtFor(t, f.acctB)
	enabled := legacyNotificationPreferences()
	disabled := enabled
	disabled.Reminders = false
	registerPreferences(t, f, a.TabID, yours, "ExpoPushToken[synthetic_readiness_A_123456]", enabled)
	registerPreferences(t, f, a.TabID, others, "ExpoPushToken[synthetic_readiness_B_123456]", disabled)
	assertReady := func(jwt string, you, other bool) {
		t.Helper()
		res := f.do(t, "GET", url, "Bearer "+jwt, nil)
		got := res.json(t)
		if res.status != 200 || got["your_push_ready"] != you || got["other_push_ready"] != other {
			t.Fatalf("readiness = %d %+v, want %v %v", res.status, got, you, other)
		}
	}
	assertReady(yours, true, false)
	assertReady(others, false, true)

	registerPreferences(t, f, a.TabID, others, "ExpoPushToken[synthetic_readiness_B_123456]", enabled)
	assertReady(yours, true, true)
	if _, err := f.pool.Exec(t.Context(), `UPDATE tab_push_subscriptions SET renewed_at=NOW()-INTERVAL '31 days'
		WHERE tab_id=$1::uuid AND role='a'`, a.TabID); err != nil {
		t.Fatal(err)
	}
	assertReady(others, true, false)
	if sends.Load() != 0 {
		t.Fatal("checking readiness sent a notification")
	}
}

func TestSharedDueDispatchBothOnceWithPushPreferences(t *testing.T) {
	f := newHTTPFixture(t)
	ctx := t.Context()
	a, b := settlementParties(t, f.tabFixture)
	entry := f.append(t, a, "a_to_b", "38.50", 1).Entry
	scheduleForTest(t, f.tabFixture, a, entry.ID)
	if more, err := f.svc.dispatchDueReminder(ctx); more || err != nil {
		t.Fatal("dispatched early", err)
	}
	if _, err := f.svc.Accept(ctx, b, entry.ID); err != nil {
		t.Fatal(err)
	}
	sends, payloads := preferenceProvider(t, f)
	enabled := legacyNotificationPreferences()
	enabled.Connections = false
	disabled := enabled
	disabled.Reminders = false
	registerPreferences(t, f, a.TabID, f.jwtFor(t, f.acctA), "ExpoPushToken[synthetic_due_owner_123456]", enabled)
	registerPreferences(t, f, a.TabID, f.jwtFor(t, f.acctB), "ExpoPushToken[synthetic_due_muted_123456]", disabled)
	dispatchForTest(t, f.tabFixture, a.TabID, 2)
	for _, p := range []Party{a, b} {
		page, err := f.svc.listInbox(ctx, p.ActorAccountID, "en", 0, nil)
		if err != nil || len(page.Items) == 0 {
			t.Fatal("empty inbox", err)
		}
		item := page.Items[0]
		if item.Kind != "shared_due" || item.EntryID != entry.ID || item.Role != p.Role || item.Rev <= entry.Rev || item.Read || strings.Contains(item.Body, "38.50") {
			t.Fatalf("incorrect reminder %+v", item)
		}
		state, err := f.svc.dueReminder(ctx, p, nil)
		if err != nil || state.Reminder != nil || state.CanSet {
			t.Fatal("cooldown failed", state, err)
		}
	}
	if more, err := f.svc.deliverPush(ctx); !more || err != nil || sends.Load() != 1 {
		t.Fatal("push failed", err)
	}
	payload := <-payloads
	if payload["to"] != "ExpoPushToken[synthetic_due_owner_123456]" || payload["categoryId"] != nil || strings.Contains(payload["body"].(string), "38.50") {
		t.Fatal("wrong push", payload)
	}
	if data := payload["data"].(map[string]any); data["kind"] != "shared_due" || data["entry_id"] != entry.ID || data["actor_account_id"] != nil {
		t.Fatal("wrong navigation payload", data)
	}
	if more, err := f.svc.deliverPush(ctx); more || err != nil || sends.Load() != 1 {
		t.Fatal("muted customer received push", err)
	}
}

func TestSharedDueSuppressesStaleDebt(t *testing.T) {
	for _, reason := range []string{"unreviewed", "rejected", "withdrawn", "closed", "pending repayment", "paid then borrowed again", "settled"} {
		t.Run(reason, func(t *testing.T) {
			ctx := t.Context()
			f := newTabFixture(t)
			a, b := settlementParties(t, f)
			entry := f.append(t, a, "a_to_b", "10", 1).Entry
			scheduleForTest(t, f, a, entry.ID)
			var err error
			switch reason {
			case "unreviewed":
			case "rejected":
				_, err = f.svc.Dispute(ctx, b, entry.ID, "Incorrect")
			case "withdrawn":
				_, err = f.svc.Void(ctx, a, entry.ID)
			case "closed":
				_, err = f.svc.Close(ctx, a)
			default:
				if _, err := f.svc.Accept(ctx, b, entry.ID); err != nil {
					t.Fatal(err)
				}
				payment := f.append(t, b, "b_to_a", "10", 2).Entry
				state, checkErr := f.svc.dueReminder(ctx, b, nil)
				if checkErr != nil || state.CanSet || !state.CanCancel || state.Reminder == nil {
					t.Fatal("pending repayment should pause delivery and allow cancellation", state, checkErr)
				}
				if reason != "pending repayment" {
					if _, err := f.svc.Accept(ctx, a, payment.ID); err != nil {
						t.Fatal(err)
					}
					if reason == "settled" {
						_, err = f.svc.Settle(ctx, a, SettleInput{ID: uuid.NewString(), ExpectedRev: currentSettlementRev(t, f, a)})
					}
					later := f.append(t, a, "a_to_b", "5", 3).Entry
					if _, err := f.svc.Accept(ctx, b, later.ID); err != nil {
						t.Fatal(err)
					}
					state, checkErr = f.svc.dueReminder(ctx, b, nil)
					if checkErr != nil || state.Reminder != nil || state.SuggestedEntryID != later.ID {
						t.Fatal("new debt inherited an old reminder", state, checkErr)
					}
				}
			}
			if err != nil {
				t.Fatal(err)
			}
			dispatchForTest(t, f, a.TabID, 0)
		})
	}
}

func TestSharedDueRechecksPaymentBeforeSendingToDualMember(t *testing.T) {
	ctx := t.Context()
	f := newHTTPFixture(t)
	a, b := settlementParties(t, f.tabFixture)
	entry := f.append(t, a, "a_to_b", "18", 1).Entry
	if _, err := f.svc.Accept(ctx, b, entry.ID); err != nil {
		t.Fatal(err)
	}
	scheduleForTest(t, f.tabFixture, a, entry.ID)
	sends, _ := preferenceProvider(t, f)
	seedMember(t, f.pool, f.vaultA, f.acctB, "viewer")
	session := "Bearer " + f.jwtFor(t, f.acctB)
	for _, role := range []string{"a", "b"} {
		res := f.do(t, "POST", "/v1/tabs/"+a.TabID+"/notifications", session, map[string]any{
			"install_id": uuid.NewString(), "token": "ExpoPushToken[shared_due_dual_member_123456]",
			"preferences": legacyNotificationPreferences(),
		}, role)
		if res.status != 200 {
			t.Fatal(res.status, string(res.body))
		}
	}
	dispatchForTest(t, f.tabFixture, a.TabID, 2)
	var jobs int
	if err := f.pool.QueryRow(ctx, `SELECT COUNT(*) FROM tab_push_outbox WHERE event_kind='shared_due'`).Scan(&jobs); err != nil || jobs != 1 {
		t.Fatal("expected one alert per phone", jobs, err)
	}
	f.append(t, b, "b_to_a", "18", 2)
	if more, err := f.svc.deliverPush(ctx); !more || err != nil || sends.Load() != 0 {
		t.Fatal("queued alert ignored a pending payoff", more, err)
	}
}

func TestSharedDuePrivatePreview(t *testing.T) {
	for _, locale := range []string{"en", "fa", "ps"} {
		p := legacyNotificationPreferences()
		p.Previews = "private"
		body := notificationBodyWithPreferences(p, "shared_due", locale, "Matee", 12345, "a_to_b", "USD", "a", true)
		if body == "" || strings.Contains(body, "Matee") || strings.Contains(body, "USD") ||
			body == pushBody("updated", locale) || (locale != "en" && body == pushBody("shared_due", "en")) {
			t.Fatalf("incorrect private reminder %s: %s", locale, body)
		}
	}
}

func TestSharedDueRecordedAndOneWayCancellation(t *testing.T) {
	ctx := t.Context()
	f := newTabFixture(t)
	created := createOneWay(t, f, "")
	if _, err := f.svc.Join(ctx, f.party(t, created.InviteToken, created.Tab.ID), JoinInput{Label: "B", AccountID: &f.acctB, VaultID: &f.vaultB}); err != nil {
		t.Fatal(err)
	}
	a, err := f.svc.PartyByAccount(ctx, created.Tab.ID, f.acctA)
	if err != nil {
		t.Fatal(err)
	}
	b, err := f.svc.PartyByAccount(ctx, created.Tab.ID, f.acctB)
	if err != nil {
		t.Fatal(err)
	}
	entry := f.append(t, a, "b_to_a", "30", 1).Entry
	due := scheduleForTest(t, f, a, entry.ID)
	if state, err := f.svc.dueReminder(ctx, b, nil); err != nil || state.CanSet || !state.CanCancel {
		t.Fatal(state, err)
	}
	if _, err := f.svc.dueReminder(ctx, b, &dueChange{Set: &dueReminder{EntryID: entry.ID, DueAtMS: due + 1}, ExpectedDueAtMS: due}); !errors.Is(err, ErrOneWayReadOnly) {
		t.Fatal(err)
	}
	if _, err := f.svc.dueReminder(ctx, b, &dueChange{ExpectedDueAtMS: due}); err != nil {
		t.Fatal(err)
	}
	scheduleForTest(t, f, a, entry.ID)
	f.append(t, a, "a_to_b", "2", 2)
	dispatchForTest(t, f, a.TabID, 2)
}
