package vaults

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

func TestLimitedRoleInvitationAndDisclosure(t *testing.T) {
	f := newCreditPermissionsFixture(t)
	ctx := t.Context()
	role, err := f.svc.SaveCustomRole(ctx, f.vault, f.owner, CustomRole{
		Name: "Private cashier", BaseRole: "clerk", Permissions: []string{rolepolicy.EntryCreate, rolepolicy.PersonAdd},
		Visibility: &rolepolicy.Visibility{OwnEntriesOnly: true, HideMembers: true},
	})
	if err != nil || role.Visibility == nil || !role.Visibility.HideTotals {
		t.Fatalf("own-only includes hidden totals: %+v, %v", role, err)
	}
	legacy := role
	legacy.Visibility = nil
	if _, err = f.svc.SaveCustomRole(ctx, f.vault, f.owner, legacy); !errors.Is(err, errInvalidCustomRole) {
		t.Fatalf("legacy save removed visibility restrictions: %v", err)
	}
	in := CreateInviteInput{VaultID: f.vault, Role: "clerk", InviterAccID: f.members["manager"], CustomRoleID: role.ID}
	if _, err = f.svc.CreateInvite(ctx, in); !errors.Is(err, ErrNotOwner) {
		t.Fatalf("manager issued custom invite: %v", err)
	}
	in.InviterAccID = f.owner
	invite, err := f.svc.CreateInvite(ctx, in)
	if err != nil {
		t.Fatal(err)
	}
	wider := role
	wider.Visibility = &rolepolicy.Visibility{HideMembers: true}
	if _, err = f.svc.SaveCustomRole(ctx, f.vault, f.owner, wider); !errors.Is(err, errCustomRolePending) {
		t.Fatalf("pending invite gained access: %v", err)
	}
	if err = f.svc.DeleteCustomRole(ctx, f.vault, f.owner, role.ID); !errors.Is(err, errCustomRoleInUse) {
		t.Fatalf("pending role deletion: %v", err)
	}
	member := f.members["outsider"]
	accept := AcceptInviteInput{Token: strings.TrimPrefix(invite.InviteURL, "https://kaata.af/i/"), AccountID: member, InstallID: uuid.NewString()}
	for i := 0; i < 2; i++ {
		got, err := f.svc.AcceptInvite(ctx, accept)
		if err != nil || got.Visibility == nil || *got.Visibility != *role.Visibility {
			t.Fatalf("initial grant/retry lost access rules: %+v %v", got, err)
		}
	}
	books, err := f.svc.List(ctx, member)
	if err != nil || len(books) != 1 || !books[0].LimitedAccessActive || books[0].MembersCount != 1 || len(books[0].Members) != 1 || books[0].Members[0].AccountID != member {
		t.Fatalf("restricted roster: %+v %v", books, err)
	}
	policies, err := f.svc.ListMemberCreditPermissions(ctx, f.vault, member)
	if err != nil || len(policies) != 1 || policies[0].AccountID != member {
		t.Fatalf("credit roster: %+v %v", policies, err)
	}
	books, err = f.svc.List(ctx, f.owner)
	if err != nil || len(books) != 1 || !books[0].LimitedAccessActive || books[0].Visibility.Limited() || len(books[0].Members) <= 1 {
		t.Fatalf("owner: %+v %v", books, err)
	}
	if err = f.svc.AssignCustomRole(ctx, f.vault, f.owner, member, nil); err != nil {
		t.Fatal(err)
	}
	books, err = f.svc.List(ctx, member)
	if err != nil || len(books) != 1 || books[0].Visibility.Limited() || books[0].LimitedAccessActive || len(books[0].Members) <= 1 {
		t.Fatalf("restore preset: %+v %v", books, err)
	}
}

func TestPrivateAccountInviteCannotFallBackToPreset(t *testing.T) {
	f := newGraceVaultFixture(t)
	ctx := t.Context()
	role, err := f.svc.SaveCustomRole(ctx, f.vault, f.owner, CustomRole{
		Name: "Hide balances", BaseRole: "viewer", Permissions: []string{},
		Visibility: &rolepolicy.Visibility{HideTotals: true},
	})
	if err != nil {
		t.Fatal(err)
	}
	in := CreateAccountInviteInput{VaultID: f.vault, InviterAccID: f.owner, TargetAccountID: f.joiner, Role: "viewer", CustomRoleID: role.ID}
	r, err := f.svc.CreateAccountInvite(ctx, in)
	if err != nil {
		t.Fatal(err)
	}
	retry, err := f.svc.CreateAccountInvite(ctx, in)
	if err != nil || retry.InviteID != r.InviteID {
		t.Fatalf("retry: %+v %v", retry, err)
	}
	in.CustomRoleID = ""
	if _, err = f.svc.CreateAccountInvite(ctx, in); !errors.Is(err, ErrInviteRoleConflict) {
		t.Fatalf("preset replaced pending private invitation: %v", err)
	}
	accepted, err := f.svc.AcceptInvite(ctx, AcceptInviteInput{Token: r.InviteToken, AccountID: f.joiner})
	if err != nil || accepted.Visibility == nil || *accepted.Visibility != *role.Visibility {
		t.Fatalf("account invite lost restrictions: %+v %v", accepted, err)
	}
}

func TestCustomRolesOwnerAndSeatScope(t *testing.T) {
	f := newCreditPermissionsFixture(t)
	ctx := t.Context()
	editor, manager := f.members["editor"], f.members["manager"]
	router := chi.NewRouter()
	router.Use(auth.RequireSession(creditPermissionTestSecret))
	h := NewHandler(f.svc)
	router.Get("/v1/vaults/{vault_id}/custom-roles", h.CustomRoles)
	router.Post("/v1/vaults/{vault_id}/custom-roles", h.SaveCustomRole)
	router.Put("/v1/vaults/{vault_id}/members/{account_id}/custom-role", h.AssignCustomRole)
	basePath := "/v1/vaults/" + f.vault
	path := basePath + "/custom-roles"
	definition := `{"name":"  Counter staff  ","base_role":"editor","permissions":["person.edit"]}`
	request := func(method, path, account, body string, want int) []byte {
		t.Helper()
		r := creditPermissionsRequest(t, router, method, path, account, body)
		if r.Code != want {
			t.Fatalf("%s %s as %s: %d, want %d: %s", method, path, account, r.Code, want, r.Body)
		}
		return r.Body.Bytes()
	}
	request("POST", path, manager, definition, http.StatusForbidden)
	request("POST", path, f.owner, `{"name":"Privilege escalation","base_role":"clerk","permissions":["entry.delete"]}`, http.StatusBadRequest)
	request("POST", path, f.owner, `{"name":"Incomplete","base_role":"clerk","permissions":[],"visibility":{"hide_members":true}}`, http.StatusBadRequest)
	request("POST", path, f.owner, `{"name":"Invalid preset","base_role":"editor","permissions":[],"visibility":{"hide_members":true,"own_entries_only":false,"hide_totals":false}}`, http.StatusBadRequest)
	var role CustomRole
	if err := json.Unmarshal(request("POST", path, f.owner, definition, http.StatusCreated), &role); err != nil || role.Name != "Counter staff" || role.ID == "" {
		t.Fatalf("saved role = %+v, %v", role, err)
	}
	request("POST", path, f.owner, `{"name":"COUNTER STAFF","base_role":"editor","permissions":[]}`, http.StatusConflict)
	assign := `{"role_id":"` + role.ID + `"}`
	request("PUT", basePath+"/members/"+editor+"/custom-role", manager, assign, http.StatusForbidden)
	request("PUT", basePath+"/members/"+editor+"/custom-role", f.owner, assign, http.StatusNoContent)
	if err := f.svc.AssignCustomRole(ctx, f.vault, f.owner, f.members["clerk"], &role.ID); !errors.Is(err, errCustomRoleBaseMismatch) {
		t.Fatalf("assigned role with mismatched preset: %v", err)
	}
	if err := f.svc.AssignCustomRole(ctx, f.vault, f.owner, f.members["pending"], &role.ID); !errors.Is(err, ErrTargetNotMember) {
		t.Fatalf("assigned a pending seat: %v", err)
	}
	request("GET", path, f.members["outsider"], "", http.StatusForbidden)
	var memberView CustomRoles
	if err := json.Unmarshal(request("GET", path, editor, "", http.StatusOK), &memberView); err != nil || memberView.EffectiveRole == nil ||
		memberView.EffectiveRole.ID != role.ID || len(memberView.Roles) != 0 || len(memberView.Assignments) != 0 {
		t.Fatalf("member view discloses other roles or misses effective role: %+v %v", memberView, err)
	}
	if err := f.svc.DeleteCustomRole(ctx, f.vault, f.owner, role.ID); !errors.Is(err, errCustomRoleInUse) {
		t.Fatalf("assigned template was deletable: %v", err)
	}
	if _, err := f.svc.SetMemberRole(ctx, f.vault, manager, editor, "clerk"); !errors.Is(err, ErrNotOwner) {
		t.Fatalf("manager cleared another member's assignment: %v", err)
	}
	if _, err := f.svc.RevokeMember(ctx, RevokeInput{VaultID: f.vault, CallerID: manager, TargetID: editor}); !errors.Is(err, ErrNotOwner) {
		t.Fatalf("manager removed a seat with owner-assigned restrictions: %v", err)
	}
	managerRole, err := f.svc.SaveCustomRole(ctx, f.vault, f.owner, CustomRole{
		Name: "Ledger admin", BaseRole: "manager", Permissions: []string{rolepolicy.EntryCreate},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := f.svc.AssignCustomRole(ctx, f.vault, f.owner, manager, &managerRole.ID); err != nil {
		t.Fatal(err)
	}
	name := "Blocked rename"
	if _, err := f.svc.Update(ctx, UpdateInput{AccountID: manager, VaultID: f.vault, Name: &name}); !errors.Is(err, ErrNotOwner) {
		t.Fatalf("restricted manager changed settings: %v", err)
	}
	if _, err := f.svc.SetMemberRole(ctx, f.vault, manager, f.members["viewer"], "clerk"); !errors.Is(err, ErrNotOwner) {
		t.Fatalf("restricted manager changed an unassigned member: %v", err)
	}
	otherVault := uuid.NewString()
	if _, err := f.svc.Create(ctx, CreateInput{AccountID: f.owner, VaultID: otherVault, Name: "Another shop", Currency: "AFN"}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(ctx, `INSERT INTO vault_members(vault_id,account_id,role,accepted_at) VALUES($1::uuid,$2::uuid,'editor',NOW())`, otherVault, editor); err != nil {
		t.Fatal(err)
	}
	if err := f.svc.AssignCustomRole(ctx, otherVault, f.owner, editor, &role.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("assignment crossed Kaata scope: %v", err)
	}
	for _, preset := range []string{"clerk", "editor"} {
		if _, err := f.svc.SetMemberRole(ctx, f.vault, f.owner, editor, preset); err != nil {
			t.Fatal(err)
		}
	}
	if view, err := f.svc.ListCustomRoles(ctx, f.vault, editor); err != nil || view.EffectiveRole != nil {
		t.Fatalf("old custom role survived preset changes: %+v %v", view, err)
	}
	if err := f.svc.AssignCustomRole(ctx, f.vault, f.owner, editor, &role.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.RevokeMember(ctx, RevokeInput{VaultID: f.vault, CallerID: f.owner, TargetID: editor}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(ctx, `UPDATE vault_members SET revoked_at=NULL WHERE vault_id=$1::uuid AND account_id=$2::uuid`, f.vault, editor); err != nil {
		t.Fatal(err)
	}
	if view, err := f.svc.ListCustomRoles(ctx, f.vault, editor); err != nil || view.EffectiveRole != nil {
		t.Fatalf("old custom role survived revocation and reactivation: %+v %v", view, err)
	}
	if err := f.svc.DeleteCustomRole(ctx, f.vault, f.owner, role.ID); err != nil {
		t.Fatal(err)
	}
}
