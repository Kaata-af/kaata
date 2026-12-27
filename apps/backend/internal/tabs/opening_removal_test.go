package tabs

import (
	"errors"
	"testing"
)

// Preserve coverage of old histories built before standalone opening
// deletion was guarded. Today's API must refuse to create these histories.
func seedLegacyOpeningWithdrawal(t *testing.T, f *tabFixture, a Party, e Entry) VoidResponse {
	t.Helper()
	ctx := t.Context()
	tx, err := f.pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err = lockTab(ctx, tx, a.TabID); err != nil {
		t.Fatal(err)
	}
	orig, err := loadEntryForUpdate(ctx, tx, a, e.ID)
	if err != nil {
		t.Fatal(err)
	}
	out, err := withdrawPendingEntry(ctx, tx, a, orig)
	if err != nil {
		t.Fatal(err)
	}
	if err = tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestUnjoinedOpeningRemoval(t *testing.T) {
	for _, mode := range []string{"review", "notify", "notify_one_way"} {
		t.Run(mode, func(t *testing.T) {
			f := newTabFixture(t)
			ctx := t.Context()
			created, err := f.svc.Create(ctx, CreateInput{Currency: "AFN", RecordingMode: mode, Label: "A",
				AccountID: &f.acctA, VaultID: &f.vaultA,
				Opening: &OpeningInput{Direction: "a_to_b", Amount: "500", OccurredAtMS: 100}})
			if err != nil {
				t.Fatal(err)
			}
			a, err := f.svc.PartyByAccount(ctx, created.Tab.ID, f.acctA)
			if err != nil {
				t.Fatal(err)
			}
			e := created.Entries[0]
			if _, err := f.svc.Correction(ctx, a, e.ID, directFor(e, "remove")); !errors.Is(err, ErrJoinRequired) {
				t.Fatalf("direct removal: %v", err)
			}
			if _, err := f.svc.Void(ctx, a, e.ID); !errors.Is(err, ErrJoinRequired) {
				t.Fatalf("standalone void: %v", err)
			}
			current, err := f.svc.Get(ctx, a, 0)
			if err != nil || current.Tab.Rev != created.Tab.Rev || len(current.Entries) != 1 || current.Entries[0].VoidedByEntryID != nil {
				t.Fatalf("refused removal changed the invitation: %+v %v", current, err)
			}
			joined, err := f.svc.Join(ctx, f.party(t, created.InviteToken, created.Tab.ID), JoinInput{Label: "B", AccountID: &f.acctB, VaultID: &f.vaultB})
			if err != nil || len(joined.Entries) != 1 || joined.Tab.Balance["a"] != "500" {
				t.Fatalf("join lost the opening: %+v %v", joined, err)
			}
			e = joined.Entries[0]
			if _, err := f.svc.Correction(ctx, a, e.ID, directFor(e, "remove")); err != nil {
				t.Fatalf("after joining: %v", err)
			}
		})
	}
}
