package vaults

import (
	"encoding/json"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
)

func TestInventorySizesVaultListing(t *testing.T) {
	f := newCreditPermissionsFixture(t)
	router := lastWebVaultRouter(f.svc)
	token, err := auth.SignSession(creditPermissionTestSecret, f.owner, uuid.NewString(), "google", "inventory-test")
	if err != nil {
		t.Fatal(err)
	}
	check := func(modern, open bool) {
		t.Helper()
		req := httptest.NewRequest("GET", "/v1/vaults", nil)
		req.Header.Set("Authorization", "Bearer "+token)
		if modern {
			req.Header.Set("X-Kaata-Inventory-Units", "1")
		}
		res := httptest.NewRecorder()
		router.ServeHTTP(res, req)
		var list struct {
			Vaults []VaultListing `json:"vaults"`
		}
		if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &list) != nil || len(list.Vaults) != 1 {
			t.Fatalf("list %d: %s", res.Code, res.Body)
		}
		v := list.Vaults[0]
		if v.CanAccessTransactions != open || (v.InventoryAccess == "hidden") == open {
			t.Fatalf("unexpected access: %s", res.Body)
		}
	}
	check(false, true)
	_, err = f.pool.Exec(t.Context(), `INSERT INTO inventory_records(vault_id,revision,base_revision,mutation_id,kind,id,recorded_at,data)
 VALUES($1,1,0,gen_random_uuid(),'product',gen_random_uuid(),NOW(),'{"archived":true,"sizes":[{"factor":1},{"factor":12}]}')`, f.vault)
	if err != nil {
		t.Fatal(err)
	}
	check(false, false)
	check(true, true)
	check(false, false)
}
