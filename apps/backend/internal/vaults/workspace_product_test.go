package vaults

import (
	"encoding/json"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

func TestWorkspaceProductVaultListing(t *testing.T) {
	f := newCreditPermissionsFixture(t)
	ctx := t.Context()
	router := lastWebVaultRouter(f.svc)
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	install := func(account, platform string) string {
		t.Helper()
		id := uuid.NewString()
		exec(`INSERT INTO installs(install_id,account_id,platform) VALUES($1,$2,$3)`, id, account, platform)
		return id
	}
	check := func(account, installID, want string) {
		t.Helper()
		token, err := auth.SignSession(creditPermissionTestSecret, account, installID, "google", "workspace-test")
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest("GET", "/v1/vaults", nil)
		req.Header.Set("Authorization", "Bearer "+token)
		res := httptest.NewRecorder()
		router.ServeHTTP(res, req)
		var list struct {
			Vaults []struct {
				Product *string `json:"workspace_product"`
			} `json:"vaults"`
		}
		if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &list) != nil || len(list.Vaults) != 1 {
			t.Fatalf("list status %d: %s", res.Code, res.Body.String())
		}
		got := list.Vaults[0].Product
		if (want == "" && got != nil) || (want != "" && (got == nil || *got != want)) {
			t.Fatalf("want workspace_product %q: %s", want, res.Body.String())
		}
	}
	ownerWeb := install(f.owner, "web")
	viewer := f.members["viewer"]
	viewerWeb := install(viewer, "web")
	check(f.owner, ownerWeb, "personal")
	check(f.owner, install(f.owner, "android"), "")
	check(f.owner, viewerWeb, "")

	hawala := uuid.NewString()
	exec(`INSERT INTO book_hawalas(vault_id,revision,id,recorded_at,data)
	 VALUES($1,1,$2::uuid,'2026-12-23',jsonb_build_object('id',$2::uuid::text,'direction','sent','number','1'))`, f.vault, hawala)
	check(f.owner, ownerWeb, "hawala")
	check(viewer, viewerWeb, "personal")
	exec(`UPDATE vault_members SET can_access_transactions=true WHERE vault_id=$1 AND account_id=$2`, f.vault, viewer)
	check(viewer, viewerWeb, "hawala")

	product := uuid.NewString()
	exec(`INSERT INTO inventory_records(vault_id,revision,base_revision,mutation_id,kind,id,recorded_at,data)
	 VALUES($1,1,0,gen_random_uuid(),'product',$2,'2026-12-24','{}')`, f.vault, product)
	check(f.owner, ownerWeb, "inventory")
	check(viewer, viewerWeb, "hawala")
	exec(`UPDATE vault_members SET inventory_access=NULL WHERE vault_id=$1 AND account_id=$2`, f.vault, viewer)
	check(viewer, viewerWeb, "hawala")
	exec(`INSERT INTO kaata_store_customers(account_id,store,valid_until) VALUES($1,'play_store',NOW()+interval '1 day')`, viewer)
	check(viewer, viewerWeb, "inventory")
	exec(`DELETE FROM kaata_store_customers WHERE account_id=$1`, viewer)
	exec(`UPDATE vault_members SET inventory_access='view' WHERE vault_id=$1 AND account_id=$2`, f.vault, viewer)
	check(viewer, viewerWeb, "inventory")

	exec(`UPDATE book_hawalas SET recorded_at='2026-12-25' WHERE vault_id=$1 AND id=$2`, f.vault, hawala)
	check(f.owner, ownerWeb, "hawala")
	exec(`INSERT INTO book_transactions(vault_id,revision,id,base_revision,mutation_id,recorded_at,kind,amount_minor,currency,occurred_on,category,note,deleted)
	 VALUES($1,1,gen_random_uuid(),0,gen_random_uuid(),'2026-12-26','sale',100,'AFN','2026-12-26','','',false)`, f.vault)
	check(f.owner, ownerWeb, "hawala")
	exec(`UPDATE book_transactions SET stock=jsonb_build_array(jsonb_build_object('product_id',$2::text)) WHERE vault_id=$1`, f.vault, product)
	check(f.owner, ownerWeb, "inventory")
	exec(`UPDATE book_transactions SET stock='[]' WHERE vault_id=$1`, f.vault)
	exec(`UPDATE book_hawalas SET cancelled=true WHERE vault_id=$1 AND id=$2`, f.vault, hawala)
	check(f.owner, ownerWeb, "inventory")
	exec(`UPDATE inventory_records SET data='{"archived":true}' WHERE vault_id=$1 AND id=$2`, f.vault, product)
	check(f.owner, ownerWeb, "personal")
	exec(`UPDATE inventory_records SET data='{"archived":false}' WHERE vault_id=$1 AND id=$2`, f.vault, product)

	role, err := f.svc.SaveCustomRole(ctx, f.vault, f.owner, CustomRole{
		Name: "Restricted reader", BaseRole: "viewer", Permissions: []string{},
		Visibility: &rolepolicy.Visibility{HideTotals: true},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := f.svc.AssignCustomRole(ctx, f.vault, f.owner, viewer, &role.ID); err != nil {
		t.Fatal(err)
	}
	check(viewer, viewerWeb, "")
	check(f.owner, ownerWeb, "inventory")
	exec(`UPDATE vaults SET archived_at=NOW() WHERE vault_id=$1`, f.vault)
	check(f.owner, ownerWeb, "")
}
