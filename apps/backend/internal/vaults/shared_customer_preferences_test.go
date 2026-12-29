package vaults

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/rolepolicy"
	"github.com/matee/kaata-backend/internal/tabs"
)

func TestPersonalListHTTP(t *testing.T) {
	f := newGraceVaultFixture(t)
	router := chi.NewRouter()
	router.Use(auth.RequireSession(creditPermissionTestSecret))
	h := NewHandler(f.svc)
	const path = "/v1/vaults/{vault_id}/shared-customer-list-preferences"
	router.Get(path, h.SharedCustomerPreferences)
	router.Put(path+"/{relationship_id}", h.SetSharedCustomerPreference)
	router.Delete("/v1/vaults/{vault_id}/invites/{invite_id}", h.WithdrawMemberInvitation)
	vault := "/v1/vaults/" + f.vault
	base := vault + "/shared-customer-list-preferences"
	rel, tab := uuid.NewString(), uuid.NewString()
	put := base + "/" + rel
	body := fmt.Sprintf(`{"hidden":true,"changed_at_ms":1,"mutation_id":"%s"}`, uuid.NewString())
	request := func(method, url, account, data string, status int) string {
		t.Helper()
		w := creditPermissionsRequest(t, router, method, url, account, data)
		if w.Code != status {
			t.Fatalf("%s %s status %d body %s", method, url, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	request("GET", base, "", "", 401)
	request("GET", base, f.joiner, "", 403)
	request("PUT", put, f.joiner, body, 403)
	for _, bad := range []string{"{}", strings.Replace(body, "true", "null", 1), body + "{}", strings.Replace(body, "{", `{"account_id":"`+f.owner+`",`, 1)} {
		request("PUT", put, f.editor, bad, 400)
	}
	if raw := request("GET", base, f.owner, "", 200); strings.TrimSpace(raw) != `{"preferences":[]}` {
		t.Fatalf("empty response %s", raw)
	}
	request("PUT", put, f.editor, body, 404)
	accountInviteExec(t, f, `INSERT INTO tabs(id,currency) VALUES($1,'AFN')`, tab)
	accountInviteExec(t, f, `INSERT INTO tab_parties(tab_id,role,token_hash,vault_id,relationship_id,joined_at)
	 VALUES($1,'a','first',$2,$3,NOW()),($1,'b','second',NULL,NULL,NOW())`, tab, f.vault, rel)
	// Each HTTP request has a new installation in its session.
	first := request("PUT", put, f.editor, body, 200)
	if retry := request("PUT", put, f.editor, body, 200); retry != first {
		t.Fatalf("retry %s then %s", first, retry)
	}
	var result struct {
		Preferences []SharedCustomerPreference `json:"preferences"`
	}
	if err := json.Unmarshal([]byte(request("GET", base, f.editor, "", 200)), &result); err != nil || len(result.Preferences) != 1 || !result.Preferences[0].Hidden || result.Preferences[0].RelationshipID != rel {
		t.Fatalf("second device %+v %v", result, err)
	}
	invite := accountInviteCreate(t, f, f.owner, f.joiner, "viewer")
	del := vault + "/invites/" + invite.InviteID
	request("DELETE", del, f.editor, "", 403)
	request("DELETE", del, f.owner, "", 204)
	request("DELETE", del, f.owner, "", 204)
	limited, err := f.svc.SaveCustomRole(t.Context(), f.vault, f.owner, CustomRole{
		Name: "Private", BaseRole: "viewer", Permissions: []string{},
		Visibility: &rolepolicy.Visibility{HideTotals: true},
	})
	if err != nil {
		t.Fatal(err)
	}
	grant, err := f.svc.CreateAccountInvite(t.Context(), CreateAccountInviteInput{
		VaultID: f.vault, InviterAccID: f.owner, TargetAccountID: f.joiner,
		Role: "viewer", CustomRoleID: limited.ID,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = f.svc.AcceptInvite(t.Context(), AcceptInviteInput{AccountID: f.joiner, Token: grant.InviteToken}); err != nil {
		t.Fatal(err)
	}
	request("GET", base, f.joiner, "", 403)
	request("PUT", put, f.joiner, body, 403)
}

func TestSharedCustomerPreferences(t *testing.T) {
	f := newGraceVaultFixture(t)
	ctx := t.Context()
	tab, rel := uuid.NewString(), uuid.NewString()
	accountInviteExec(t, f, `UPDATE vault_members SET role='viewer' WHERE account_id=$1`, f.editor)
	change := SharedCustomerPreference{RelationshipID: rel, Hidden: true, ChangedAtMS: time.Now().UnixMilli() - 10000, MutationID: uuid.NewString()}
	write := func(p SharedCustomerPreference) SharedCustomerPreference {
		t.Helper()
		rows, err := f.svc.sharedPreferences(ctx, f.editor, f.vault, &p)
		if err != nil || len(rows) != 1 {
			t.Fatalf("write %+v %v", rows, err)
		}
		return rows[0]
	}
	if _, err := f.svc.sharedPreferences(ctx, f.editor, f.vault, &change); !errors.Is(err, ErrNotSharedCustomer) {
		t.Fatalf("private %v", err)
	}
	accountInviteExec(t, f, `INSERT INTO tabs(id,currency) VALUES ($1,'AFN')`, tab)
	accountInviteExec(t, f, `INSERT INTO tab_parties(tab_id,role,token_hash,vault_id,relationship_id,joined_at) VALUES ($1,'a','a',$2,$3,NOW()),($1,'b','b',NULL,NULL,NOW())`, tab, f.vault, rel)
	if write(change) != change || write(change) != change {
		t.Fatal("retry")
	}
	if rows, err := f.svc.sharedPreferences(ctx, f.owner, f.vault, nil); err != nil || len(rows) != 0 {
		t.Fatalf("other member %+v %v", rows, err)
	}
	accountInviteExec(t, f, `INSERT INTO tab_entries(id,tab_id,seq,rev,created_by,direction,amount_minor,occurred_at_ms) VALUES(gen_random_uuid(),$1,1,1,'b','b_to_a',12345,1)`, tab)
	rows, err := f.svc.sharedPreferences(ctx, f.editor, f.vault, nil)
	if err != nil || len(rows) != 1 || !rows[0].Hidden || !rows[0].HasNewActivity || !rows[0].PendingForYou {
		t.Fatalf("activity %+v %v", rows, err)
	}
	show := SharedCustomerPreference{RelationshipID: rel, Hidden: false, ChangedAtMS: change.ChangedAtMS + 1, MutationID: uuid.NewString()}
	if write(show) != show || write(change) != show {
		t.Fatal("delayed retry overrode second device")
	}
	group := uuid.NewString()
	accountInviteExec(t, f, `INSERT INTO tab_groups(id,recording_mode,invite_token_hash,request_hash,a_vault_id,a_relationship_id)
	 VALUES($1,'review','group','request',$2,$3)`, group, f.vault, rel)
	accountInviteExec(t, f, `UPDATE tabs SET group_id=$2 WHERE id=$1`, tab, group)
	accountInviteExec(t, f, `UPDATE tabs SET closed_at=NOW() WHERE id=$1`, tab)
	change.ChangedAtMS += 2
	change.MutationID = uuid.NewString()
	if row := write(change); !row.Hidden || row.PendingForYou {
		t.Fatal("closed period")
	}
	if graceVaultCount(t, f, `SELECT COUNT(*) FROM tab_entries WHERE tab_id=$1 AND status='pending' AND amount_minor=12345`, tab) != 1 {
		t.Fatal("changed tally")
	}
	accountInviteExec(t, f, `UPDATE vault_members SET revoked_at=NOW() WHERE account_id=$1`, f.editor)
	for _, item := range []*SharedCustomerPreference{nil, &show} {
		if _, err = f.svc.sharedPreferences(ctx, f.editor, f.vault, item); !errors.Is(err, ErrNotMember) {
			t.Fatalf("removed %v", err)
		}
	}
	accountInviteExec(t, f, `DELETE FROM vault_members WHERE account_id=$1`, f.editor)
	accountInviteExec(t, f, `DELETE FROM accounts WHERE id=$1`, f.editor)
	if graceVaultCount(t, f, `SELECT COUNT(*) FROM shared_customer_list_preferences WHERE vault_id=$1`, f.vault) != 0 {
		t.Fatal("account cascade")
	}
	if _, err = f.svc.sharedPreferences(ctx, f.owner, f.vault, &change); err != nil {
		t.Fatal(err)
	}
	accountInviteExec(t, f, `DELETE FROM vaults WHERE vault_id=$1`, f.vault)
	if graceVaultCount(t, f, `SELECT COUNT(*) FROM shared_customer_list_preferences WHERE vault_id=$1`, f.vault) != 0 {
		t.Fatal("vault cascade")
	}
}

// Real invitations and withdrawals through the tabs service.
func TestHiddenCustomerAfterWithdrawnInvitation(t *testing.T) {
	for _, joined := range []bool{false, true} {
		// The fixture holds the database until its own test ends.
		t.Run(fmt.Sprintf("joined=%v", joined), func(t *testing.T) {
			f := newGraceVaultFixture(t)
			svc := tabs.NewService(f.pool)
			rel := uuid.NewString()
			var last *tabs.CreateResult
			invite := func() tabs.CreateResult {
				in := tabs.CreateInput{Currency: "AFN", Label: "Customer", VaultID: &f.vault, RelationshipID: &rel, AccountID: &f.owner}
				if last != nil {
					var rev int64
					if err := f.pool.QueryRow(t.Context(), `SELECT rev FROM tabs WHERE id=$1`, last.Tab.ID).Scan(&rev); err != nil {
						t.Fatal(err)
					}
					in.ExpectedPreviousTabID, in.ExpectedPreviousRev = &last.Tab.ID, &rev
				}
				made, err := svc.Create(t.Context(), in)
				if err != nil {
					t.Fatal(err)
				}
				last = &made
				return made
			}
			hidden := func() bool {
				rows, err := f.svc.sharedPreferences(t.Context(), f.owner, f.vault, nil)
				if err != nil {
					t.Fatal(err)
				}
				return len(rows) == 1 && rows[0].Hidden
			}
			first := invite()
			if joined {
				accountInviteExec(t, f, `UPDATE tab_parties SET joined_at=NOW() WHERE tab_id=$1 AND role='b'`, first.Tab.ID)
			}
			hide := SharedCustomerPreference{RelationshipID: rel, Hidden: true, ChangedAtMS: time.Now().UnixMilli(), MutationID: uuid.NewString()}
			if _, err := f.svc.sharedPreferences(t.Context(), f.owner, f.vault, &hide); err != nil || !hidden() {
				t.Fatal("not hidden", err)
			}
			party, err := svc.PartyByToken(t.Context(), first.MyToken, first.Tab.ID)
			if err != nil {
				t.Fatal(err)
			}
			if joined {
				_, err = svc.Close(t.Context(), party)
			} else {
				_, err = svc.CancelInvitation(t.Context(), party)
			}
			if err != nil {
				t.Fatal(err)
			}
			if hidden() != joined {
				t.Fatalf("joined %v: hidden %v after closing", joined, hidden())
			}
			invite()
			if hidden() != joined {
				t.Fatalf("joined %v: hidden %v after inviting again", joined, hidden())
			}
		})
	}
}
