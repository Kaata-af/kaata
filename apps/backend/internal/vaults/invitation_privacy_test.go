package vaults

import (
	"testing"

	"github.com/matee/kaata-backend/internal/rolepolicy"
)

func TestPendingCustomRoleNameIsOwnerOnly(t *testing.T) {
	f := newGraceVaultFixture(t)
	ctx := t.Context()
	accountInviteExec(t, f, "UPDATE vault_members SET role='manager' WHERE account_id=$1", f.editor)
	role, err := f.svc.SaveCustomRole(ctx, f.vault, f.owner, CustomRole{
		Name: "Confidential role", BaseRole: "viewer", Permissions: []string{},
		Visibility: &rolepolicy.Visibility{HideTotals: true},
	})
	if err != nil {
		t.Fatal(err)
	}
	grant, err := f.svc.CreateAccountInvite(ctx, CreateAccountInviteInput{
		VaultID: f.vault, InviterAccID: f.owner, TargetAccountID: f.joiner,
		Role: "viewer", CustomRoleID: role.ID,
	})
	if err != nil {
		t.Fatal(err)
	}
	for account, want := range map[string]string{f.editor: "", f.owner: role.Name} {
		books, err := f.svc.List(ctx, account)
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, book := range books {
			if book.SentInvitations == nil {
				continue
			}
			for _, item := range *book.SentInvitations {
				if item.InviteID == grant.InviteID {
					found = true
					if item.CustomRoleName != want || item.CanWithdraw != (account == f.owner) {
						t.Fatalf("role %q, withdraw %v for owner=%v", item.CustomRoleName, item.CanWithdraw, account == f.owner)
					}
				}
			}
		}
		if !found {
			t.Fatal("missing invitation")
		}
	}
}
