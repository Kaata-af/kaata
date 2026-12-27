package vaults

import (
	"errors"
	"testing"

	"github.com/matee/kaata-backend/internal/rolepolicy"
)

func TestWithdrawMemberInvitation(t *testing.T) {
	f := newGraceVaultFixture(t)
	ctx := t.Context()
	accountInviteExec(t, f, `UPDATE accounts SET picture_url='https://example.test/p' WHERE id IN ($1,$2)`, f.joiner, f.owner)
	stale := accountInviteCreate(t, f, f.owner, f.joiner, "clerk")
	r := accountInviteCreate(t, f, f.owner, f.joiner, "viewer")
	if err := f.svc.WithdrawMemberInvitation(ctx, f.vault, f.owner, stale.InviteID); !errors.Is(err, ErrInvitationEnded) {
		t.Fatalf("stale %v", err)
	}
	books, err := f.svc.List(ctx, f.editor)
	if err != nil || books[0].SentInvitations != nil {
		t.Fatalf("editor %+v %v", books, err)
	}
	if err := f.svc.WithdrawMemberInvitation(ctx, f.vault, f.editor, r.InviteID); !errors.Is(err, ErrNotOwner) {
		t.Fatalf("editor %v", err)
	}
	accountInviteExec(t, f, `UPDATE vault_members SET role='manager' WHERE account_id=$1`, f.editor)
	books, err = f.svc.List(ctx, f.editor)
	if err != nil || books[0].SentInvitations == nil || len(*books[0].SentInvitations) != 2 {
		t.Fatalf("manager listing %+v %v", books, err)
	}
	sent := *books[0].SentInvitations
	if sent[0].InviteID != r.InviteID || sent[0].Name == "" || sent[0].PictureURL == "" || sent[0].AccountID != f.joiner || !sent[0].CanWithdraw || sent[1].Kind != "link" || sent[1].AccountID != "" || books[0].Members[0].PictureURL == "" {
		t.Fatalf("listing %+v", sent)
	}
	for _, item := range sent {
		for i := 0; i < 2; i++ {
			if err = f.svc.WithdrawMemberInvitation(ctx, f.vault, f.editor, item.InviteID); err != nil {
				t.Fatal(err)
			}
		}
	}
	for _, token := range []string{r.InviteToken, f.token} {
		if _, err = f.svc.AcceptInvite(ctx, AcceptInviteInput{Token: token, AccountID: f.joiner}); !errors.Is(err, ErrInvitationEnded) {
			t.Fatalf("accept %v", err)
		}
	}
	if graceVaultCount(t, f, `SELECT COUNT(*) FROM account_connection_notifications WHERE source_id=$1 AND event_kind='vault_invite_cancelled'`, r.InviteID) != 1 ||
		graceVaultCount(t, f, `SELECT COUNT(*) FROM account_connection_notifications WHERE source_id=$1 AND event_kind='vault_invite_requested' AND read_at IS NULL`, r.InviteID) != 0 {
		t.Fatal("stale notification")
	}
	books, err = f.svc.List(ctx, f.owner)
	if err != nil || books[0].SentInvitations == nil || len(*books[0].SentInvitations) != 0 {
		t.Fatalf("empty list %+v %v", books, err)
	}
	role, err := f.svc.SaveCustomRole(ctx, f.vault, f.owner, CustomRole{Name: "Limited", BaseRole: "viewer", Permissions: []string{}, Visibility: &rolepolicy.Visibility{HideTotals: true}})
	if err != nil {
		t.Fatal(err)
	}
	grant, err := f.svc.CreateAccountInvite(ctx, CreateAccountInviteInput{VaultID: f.vault, InviterAccID: f.owner, TargetAccountID: f.joiner, Role: "viewer", CustomRoleID: role.ID})
	if err != nil {
		t.Fatal(err)
	}
	if err = f.svc.WithdrawMemberInvitation(ctx, f.vault, f.editor, grant.InviteID); !errors.Is(err, ErrNotOwner) {
		t.Fatalf("custom grant %v", err)
	}
	if _, err = f.svc.AcceptInvite(ctx, AcceptInviteInput{Token: grant.InviteToken, AccountID: f.joiner}); err != nil {
		t.Fatal(err)
	}
	if err = f.svc.WithdrawMemberInvitation(ctx, f.vault, f.owner, grant.InviteID); !errors.Is(err, ErrInvitationAccepted) {
		t.Fatalf("accepted %v", err)
	}
	books, err = f.svc.List(ctx, f.owner)
	if err != nil || books[0].Members[2].CustomRoleName != "Limited" {
		t.Fatalf("custom name %+v %v", books, err)
	}
}

func TestWithdrawAcceptRace(t *testing.T) {
	f := newGraceVaultFixture(t)
	ctx := t.Context()
	for i := 0; i < 8; i++ {
		person := accountInviteSeed(t, f)
		r := accountInviteCreate(t, f, f.owner, person, "viewer")
		done := make(chan error, 1)
		go func() {
			_, err := f.svc.AcceptInvite(ctx, AcceptInviteInput{AccountID: person, Token: r.InviteToken})
			done <- err
		}()
		withdrawn := f.svc.WithdrawMemberInvitation(ctx, f.vault, f.owner, r.InviteID)
		accepted := <-done
		if !(withdrawn == nil && errors.Is(accepted, ErrInvitationEnded) || accepted == nil && errors.Is(withdrawn, ErrInvitationAccepted)) {
			t.Fatalf("accept %v withdraw %v", accepted, withdrawn)
		}
		if graceVaultCount(t, f, `SELECT COUNT(*) FROM vault_members WHERE invite_request_id=$1 AND
 ((accepted_at IS NULL AND account_id IS NULL AND revoked_reason='invite_withdrawn') OR (accepted_at IS NOT NULL AND account_id=invite_account_id AND revoked_at IS NULL))`, r.InviteID) != 1 {
			t.Fatal("inconsistent invitation")
		}
	}
}

func TestWithdrawReadmissionConsent(t *testing.T) {
	f, install, _ := readmissionFixture(t)
	ctx := t.Context()
	r := readmissionCreate(t, f)
	accountInviteExec(t, f, `UPDATE vault_members SET role='manager' WHERE account_id=$1`, f.editor)
	if err := f.svc.WithdrawMemberInvitation(ctx, f.vault, f.editor, r.InviteID); !errors.Is(err, ErrNotOwner) {
		t.Fatalf("manager took back an owner-only return: %v", err)
	}
	if _, err := f.svc.AcceptInvite(ctx, AcceptInviteInput{Token: r.InviteToken, AccountID: f.joiner, InstallID: install, MemberReadmission: true}); err != nil {
		t.Fatal(err)
	}
	if err := f.svc.WithdrawMemberInvitation(ctx, f.vault, f.owner, r.InviteID); !errors.Is(err, ErrInvitationAccepted) {
		t.Fatalf("consent lost: %v", err)
	}
	ready, err := f.svc.ListMemberReadmissions(ctx, f.vault, f.owner)
	if err != nil || len(ready) != 1 {
		t.Fatalf("returning %+v %v", ready, err)
	}
}
