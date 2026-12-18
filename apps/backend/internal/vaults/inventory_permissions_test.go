package vaults

import (
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

func TestInventoryPermissionOwnerOnly(t *testing.T) {
	f := newCreditPermissionsFixture(t)
	ctx := t.Context()
	router := chi.NewRouter()
	router.Use(auth.RequireSession(creditPermissionTestSecret))
	router.Put("/v1/vaults/{vault_id}/members/{account_id}/inventory-access", NewHandler(f.svc).SetInventoryAccess)
	put := func(caller, target, body string, want int) {
		t.Helper()
		path := "/v1/vaults/" + f.vault + "/members/" + f.members[target] + "/inventory-access"
		got := creditPermissionsRequest(t, router, "PUT", path, f.members[caller], body)
		if got.Code != want {
			t.Fatalf("%s -> %s status %d, expected %d: %s", caller, target, got.Code, want, got.Body.String())
		}
	}
	list := func(role string, want rolepolicy.InventoryAccess) VaultListing {
		t.Helper()
		books, err := f.svc.List(ctx, f.members[role])
		if err != nil || len(books) != 1 || books[0].InventoryAccess != want {
			t.Fatalf("%s access, expected %s: %+v %v", role, want, books, err)
		}
		if role != "owner" {
			for _, m := range books[0].Members {
				if m.InventoryAccess != nil {
					t.Fatal("non-owner received an inventory grant setting from the roster")
				}
			}
		}
		return books[0]
	}
	const view, use, manage = `{"inventory_access":"view"}`, `{"inventory_access":"use"}`, `{"inventory_access":"manage"}`
	for _, role := range []string{"manager", "clerk", "editor", "viewer"} {
		list(role, rolepolicy.InventoryHidden)
		put(role, "editor", manage, 403)
	}
	put("", "editor", manage, 401)
	for _, target := range []string{"owner", "revoked", "pending", "outsider"} {
		put("owner", target, manage, 404)
	}
	for _, body := range []string{`{}`, `{"inventory_access":null}`, `{"inventory_access":"legacy"}`, view + view} {
		put("owner", "editor", body, 400)
	}
	put("owner", "viewer", use, 400)
	put("owner", "clerk", manage, 400)
	put("owner", "viewer", view, 200)
	put("owner", "clerk", use, 200)
	put("owner", "editor", manage, 200)
	put("owner", "editor", manage, 200)
	list("viewer", rolepolicy.InventoryView)
	list("clerk", rolepolicy.InventoryUse)
	list("editor", rolepolicy.InventoryManage)
	found := false
	for _, m := range list("owner", rolepolicy.InventoryManage).Members {
		if m.AccountID == f.members["editor"] && m.InventoryAccess != nil && *m.InventoryAccess == rolepolicy.InventoryManage {
			found = true
		}
	}
	if !found {
		t.Fatal("owner roster missing the editor's configured inventory access")
	}
	var count int
	if err := f.pool.QueryRow(ctx, `SELECT count(*) FROM vault_audit_log
 WHERE vault_id=$1 AND kind='inventory_access_changed'`, f.vault).Scan(&count); err != nil || count != 3 {
		t.Fatalf("non-idempotent audit: %d %v", count, err)
	}
	for _, update := range []string{"role='viewer'", "role='editor'"} {
		if _, err := f.pool.Exec(ctx, "UPDATE vault_members SET "+update+" WHERE vault_id=$1 AND account_id=$2", f.vault, f.members["editor"]); err != nil {
			t.Fatal(err)
		}
		view, err := f.svc.List(ctx, f.members["editor"])
		if err != nil || len(view) != 1 || view[0].InventoryAccess != rolepolicy.InventoryView {
			t.Fatalf("a promotion resurrected inventory management: %+v %v", view, err)
		}
	}
	for _, update := range []string{"revoked_at=NOW()", "revoked_at=NULL"} {
		if _, err := f.pool.Exec(ctx, "UPDATE vault_members SET "+update+" WHERE vault_id=$1 AND account_id=$2", f.vault, f.members["editor"]); err != nil {
			t.Fatal(err)
		}
	}
	list("editor", rolepolicy.InventoryHidden)
}
