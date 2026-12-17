package tabs

import (
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/gold"
)

func TestGoldRequiredToWriteSharedMetals(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	in := CreateInput{Currency: "AGM", Label: "Silver", AccountID: &f.acctA}
	if _, err := f.svc.Create(ctx, in); !errors.Is(err, gold.ErrRequired) {
		t.Fatalf("free metal tab: %v", err)
	}
	group := groupInput(t, f, "review")
	group.Currencies = append(group.Currencies, GroupCurrencyInput{Currency: "XAU"})
	if _, err := f.svc.CreateGroup(ctx, group); !errors.Is(err, gold.ErrRequired) {
		t.Fatalf("free metal group: %v", err)
	}
	if _, err := f.pool.Exec(ctx, `INSERT INTO web_pro_subscriptions(account_id,valid_until) VALUES ($1,NOW()+INTERVAL '1 month')`, f.acctA); err != nil {
		t.Fatal(err)
	}
	made, err := f.svc.CreateGroup(ctx, group)
	if err != nil {
		t.Fatal(err)
	}
	join := joinGroupInput(f, group)
	join.Currencies = append(join.Currencies, GroupCurrencyInput{Currency: "XAU"})
	if _, err := f.svc.JoinGroup(ctx, made.Group.ID, join); err != nil {
		t.Fatalf("free peer could not accept: %v", err)
	}
	if _, err := f.svc.EnsureGroupCurrency(ctx, made.Group.ID, f.acctB, "b", GroupCurrencyInput{Currency: "AUM"}); !errors.Is(err, gold.ErrRequired) {
		t.Fatalf("free peer added a metal currency: %v", err)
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
	if _, err := f.pool.Exec(ctx, `UPDATE web_pro_subscriptions SET valid_until=NOW()-INTERVAL '1 day' WHERE account_id=$1`, f.acctA); err != nil {
		t.Fatal(err)
	}
	if retry, err := f.svc.Append(ctx, pa, row); err != nil || retry.Created {
		t.Fatalf("lost response retry: %+v %v", retry, err)
	}
	row.ID = uuid.NewString()
	if _, err := f.svc.Append(ctx, pa, row); !errors.Is(err, gold.ErrRequired) {
		t.Fatalf("expired metal append: %v", err)
	}
}
