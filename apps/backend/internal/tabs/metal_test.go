package tabs

import (
	"testing"

	"github.com/google/uuid"
)

func TestSharedMetalsAreFree(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	in := CreateInput{Currency: "AGM", Label: "Silver", AccountID: &f.acctA}
	group := groupInput(t, f, "review")
	group.Currencies = append(group.Currencies, GroupCurrencyInput{Currency: "XAU"})
	made, err := f.svc.CreateGroup(ctx, group)
	if err != nil {
		t.Fatal(err)
	}
	join := joinGroupInput(f, group)
	join.Currencies = append(join.Currencies, GroupCurrencyInput{Currency: "XAU"})
	if _, err := f.svc.JoinGroup(ctx, made.Group.ID, join); err != nil {
		t.Fatalf("peer could not accept: %v", err)
	}
	if _, err := f.svc.EnsureGroupCurrency(ctx, made.Group.ID, f.acctB, "b", GroupCurrencyInput{Currency: "AUM"}); err != nil {
		t.Fatalf("peer could not add a metal currency: %v", err)
	}
	tab, err := f.svc.Create(ctx, in)
	if err != nil {
		t.Fatal(err)
	}
	pa, err := f.svc.PartyByAccount(ctx, tab.Tab.ID, f.acctA)
	if err != nil {
		t.Fatal(err)
	}
	row := AppendInput{ID: uuid.NewString(), Amount: "15", Direction: "a_to_b", OccurredAtMS: 1000}
	if _, err := f.svc.Append(ctx, pa, row); err != nil {
		t.Fatal(err)
	}
	if retry, err := f.svc.Append(ctx, pa, row); err != nil || retry.Created {
		t.Fatalf("lost response retry: %+v %v", retry, err)
	}
}
