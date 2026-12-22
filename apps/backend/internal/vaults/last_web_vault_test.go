package vaults

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
)

func lastWebVaultRouter(svc *Service) http.Handler {
	r := chi.NewRouter()
	r.Use(auth.RequireSession(creditPermissionTestSecret))
	h := NewHandler(svc)
	r.Get("/v1/vaults", h.List)
	r.Put("/v1/vaults/last-web", h.SetLastWebVault)
	return r
}

func TestLastWebVaultValidation(t *testing.T) {
	r := lastWebVaultRouter(NewService(nil))
	const path = "/v1/vaults/last-web"
	account := uuid.NewString()
	start := `{"vault_id":"` + uuid.NewString() + `"`
	if got := creditPermissionsRequest(t, r, "PUT", path, "", start+"}"); got.Code != 401 {
		t.Fatalf("anonymous status %d", got.Code)
	}
	for _, body := range []string{
		"", `{}`, `{"vault_id":"bad"}`, `{"vault_id":null}`, start + `,"account_id":"` + account + `"}`,
		start + `,"if_unset":null}`, start + `,"if_unset":"true"}`, start + `} {}`, start + strings.Repeat(" ", 1024) + "}",
	} {
		if got := creditPermissionsRequest(t, r, "PUT", path, account, body); got.Code != 400 {
			t.Fatalf("invalid body %q returned %d", body, got.Code)
		}
	}
}

func TestLastWebVaultMembershipAndMigration(t *testing.T) {
	f := newCreditPermissionsFixture(t)
	ctx := t.Context()
	r := lastWebVaultRouter(f.svc)
	viewer, shared, personal := f.members["viewer"], f.vault, uuid.NewString()
	if _, err := f.svc.Create(ctx, CreateInput{AccountID: viewer, VaultID: personal, Name: "Personal", Currency: "AFN"}); err != nil {
		t.Fatal(err)
	}

	// Each request signs a new install ID, just like a fresh browser login.
	list := func(account, want string) {
		t.Helper()
		got := creditPermissionsRequest(t, r, "GET", "/v1/vaults", account, "")
		var body struct {
			Last   json.RawMessage `json:"last_web_vault_id"`
			Vaults []VaultListing  `json:"vaults"`
		}
		if got.Code != 200 || json.Unmarshal(got.Body.Bytes(), &body) != nil || body.Vaults == nil {
			t.Fatalf("list %d %s", got.Code, got.Body.String())
		}
		if want == "" {
			if string(body.Last) != "null" {
				t.Fatalf("expected explicit null, got %s", body.Last)
			}
			return
		}
		if string(body.Last) != `"`+want+`"` {
			t.Fatalf("last web vault %s, want %s", body.Last, want)
		}
		for _, v := range body.Vaults {
			if v.VaultID == want {
				return
			}
		}
		t.Fatal("preference was not in the authorized list")
	}
	put := func(account, vault, flag, want string) {
		t.Helper()
		body := `{"vault_id":"` + vault + `"` + flag + `}`
		got := creditPermissionsRequest(t, r, "PUT", "/v1/vaults/last-web", account, body)
		if want == "" {
			if got.Code != 403 || !strings.Contains(got.Body.String(), "not_member") {
				t.Fatalf("forbidden write %d %s", got.Code, got.Body.String())
			}
			return
		}
		var result struct {
			ID string `json:"last_web_vault_id"`
		}
		if got.Code != 200 || json.Unmarshal(got.Body.Bytes(), &result) != nil || result.ID != want {
			t.Fatalf("write %s returned %d %s, want %s", body, got.Code, got.Body.String(), want)
		}
	}
	const seed = `,"if_unset":true`
	list(viewer, "")
	put(viewer, shared, seed, shared)
	list(viewer, shared)
	list(f.owner, "")
	put(f.owner, shared, "", shared)
	put(viewer, personal, seed, shared)
	put(viewer, personal, `,"if_unset":false`, personal)
	put(viewer, shared, seed, personal)
	list(viewer, personal)
	list(f.owner, shared)
	for _, role := range []string{"outsider", "pending", "revoked"} {
		put(f.members[role], shared, "", "")
		list(f.members[role], "")
	}
	put(f.owner, personal, seed, "")
	put(viewer, uuid.NewString(), "", "")
	list(viewer, personal)

	// Archived books remain on the user's list and can be reopened read-only.
	if _, err := f.pool.Exec(ctx, `UPDATE vaults SET archived_at=NOW() WHERE vault_id=$1`, shared); err != nil {
		t.Fatal(err)
	}
	put(viewer, shared, "", shared)
	list(viewer, shared)
	if _, err := f.pool.Exec(ctx, `UPDATE vault_members SET revoked_at=NOW() WHERE account_id=$1 AND vault_id=$2`, viewer, shared); err != nil {
		t.Fatal(err)
	}
	list(viewer, "")
	put(viewer, shared, "", "")
	put(viewer, personal, seed, personal)
	list(viewer, personal)
	list(f.owner, shared)
}

func TestLastWebVaultConcurrentSeeds(t *testing.T) {
	f := newCreditPermissionsFixture(t)
	ctx := t.Context()
	other := uuid.NewString()
	if _, err := f.svc.Create(ctx, CreateInput{AccountID: f.owner, VaultID: other, Name: "Other", Currency: "AFN"}); err != nil {
		t.Fatal(err)
	}
	type choice struct {
		id  string
		err error
	}
	for _, explicit := range []bool{false, true} {
		if _, err := f.pool.Exec(ctx, `DELETE FROM account_web_vaults WHERE account_id=$1`, f.owner); err != nil {
			t.Fatal(err)
		}
		start := make(chan struct{})
		results := make(chan choice, 2)
		save := func(vault string, seed bool) {
			<-start
			id, err := f.svc.setLastWebVault(ctx, f.owner, vault, seed)
			results <- choice{id, err}
		}
		go save(f.vault, true)
		go save(other, !explicit)
		close(start)
		a, b := <-results, <-results
		if a.err != nil || b.err != nil || (!explicit && a.id != b.id) {
			t.Fatalf("inconsistent concurrent choices %+v, %+v", a, b)
		}
		winner := a.id
		if explicit {
			winner = other
		}
		if id, err := f.svc.setLastWebVault(ctx, f.owner, f.vault, true); err != nil || id != winner {
			t.Fatalf("final choice %s, want %s, err %v", id, winner, err)
		}
	}
}
