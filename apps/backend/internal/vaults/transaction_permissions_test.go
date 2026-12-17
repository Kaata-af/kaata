package vaults

import (
	"errors"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/gold"
)

func TestTransactionPermissionOwnerOnly(t *testing.T) {
	f := newCreditPermissionsFixture(t)
	ctx := t.Context()
	router := chi.NewRouter()
	router.Use(auth.RequireSession(creditPermissionTestSecret))
	router.Put("/v1/vaults/{vault_id}/members/{account_id}/transaction-permission", NewHandler(f.svc).SetTransactionPermission)
	put := func(caller, target, body string, want int) {
		t.Helper()
		path := "/v1/vaults/" + f.vault + "/members/" + f.members[target] + "/transaction-permission"
		got := creditPermissionsRequest(t, router, "PUT", path, f.members[caller], body)
		if got.Code != want {
			t.Fatalf("%s -> %s status %d, expected %d: %s", caller, target, got.Code, want, got.Body.String())
		}
	}
	list := func(role string, want bool) VaultListing {
		t.Helper()
		books, err := f.svc.List(ctx, f.members[role])
		if err != nil || len(books) != 1 || books[0].CanAccessTransactions != want {
			t.Fatalf("%s access, expected %t: %+v %v", role, want, books, err)
		}
		if role != "owner" {
			for _, m := range books[0].Members {
				if m.CanAccessTransactions != nil {
					t.Fatal("non-owner received member switch settings")
				}
			}
		}
		return books[0]
	}
	checkSwitch := func(want bool) {
		t.Helper()
		for _, m := range list("owner", true).Members {
			if m.AccountID == f.members["manager"] && m.CanAccessTransactions != nil && *m.CanAccessTransactions == want {
				return
			}
		}
		t.Fatalf("owner's switch did not read %t", want)
	}
	const grant = `{"can_access_transactions":true}`
	const revoke = `{"can_access_transactions":false}`
	checkSwitch(false)
	put("", "manager", grant, 401)
	for _, body := range []string{"{}", `{"can_access_transactions":null}`, grant + grant, `{"can_access_transactions":true,"role":"owner"}`} {
		put("owner", "manager", body, 400)
	}
	for _, role := range []string{"manager", "clerk", "viewer", "editor"} {
		list(role, false)
		put(role, "manager", grant, 403)
	}
	for _, target := range []string{"owner", "revoked", "pending", "outsider"} {
		put("owner", target, grant, 404)
	}
	put("owner", "manager", grant, 200)
	put("owner", "manager", grant, 200)
	list("manager", true)
	checkSwitch(true)
	put("manager", "clerk", grant, 403)
	put("owner", "manager", revoke, 200)
	list("manager", false)
	var count int
	if err := f.pool.QueryRow(ctx, `SELECT count(*) FROM vault_audit_log WHERE vault_id=$1 AND kind='transaction_permission_changed'`, f.vault).Scan(&count); err != nil || count != 2 {
		t.Fatalf("non-idempotent audit: %d %v", count, err)
	}
	put("owner", "manager", grant, 200)
	for _, change := range []string{"revoked_at=NOW()", "revoked_at=NULL"} {
		if _, err := f.pool.Exec(ctx, `UPDATE vault_members SET `+change+` WHERE vault_id=$1 AND account_id=$2`, f.vault, f.members["manager"]); err != nil {
			t.Fatal(err)
		}
	}
	list("manager", false)
	checkSwitch(false)
}

func TestMetalBookGoldAndRegistrationRetry(t *testing.T) {
	f := newCreditPermissionsFixture(t)
	ctx := t.Context()
	in := CreateInput{VaultID: uuid.NewString(), AccountID: f.owner, Name: "Metals", Currency: "XAU"}
	if _, err := f.svc.Create(ctx, in); !errors.Is(err, gold.ErrRequired) {
		t.Fatalf("free metal registration: %v", err)
	}
	if _, err := f.svc.Update(ctx, UpdateInput{VaultID: f.vault, AccountID: f.owner, Currency: &in.Currency}); !errors.Is(err, gold.ErrRequired) {
		t.Fatalf("free metal default: %v", err)
	}
	if _, err := f.pool.Exec(ctx, `INSERT INTO web_pro_subscriptions(account_id,valid_until) VALUES ($1,NOW()+INTERVAL '1 month')`, f.owner); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.Create(ctx, in); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(ctx, `UPDATE web_pro_subscriptions SET valid_until=NOW()-INTERVAL '1 day' WHERE account_id=$1`, f.owner); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.Create(ctx, in); err != nil {
		t.Fatalf("retry after expiration: %v", err)
	}
}
