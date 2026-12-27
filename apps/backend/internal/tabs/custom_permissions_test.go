package tabs

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

func assignTabCustomPermissions(t *testing.T, f *tabFixture, vault, account string, permissions ...string) {
	t.Helper()
	if permissions == nil {
		permissions = []string{}
	}
	id := uuid.NewString()
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO vault_custom_roles
		(id,vault_id,name,base_role,permissions) VALUES ($1::uuid,$2::uuid,$1::text,'editor',$3::text[])`,
		id, vault, permissions); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(t.Context(), `UPDATE vault_members SET custom_role_id=$3::uuid
		WHERE vault_id=$1::uuid AND account_id=$2::uuid`, vault, account, id); err != nil {
		t.Fatal(err)
	}
}

func TestSharedCustomPermissionsRecheckCurrentSeat(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	created, a, _ := evidenceParties(t, f)
	editor := seedAccount(t, f.pool, "custom-shared@example.com", "Editor")
	seedMember(t, f.pool, f.vaultB, editor, "editor")
	stale, err := f.svc.PartyByAccount(ctx, created.Tab.ID, editor)
	if err != nil {
		t.Fatal(err)
	}
	row := f.append(t, a, "a_to_b", "10", time.Now().UnixMilli()).Entry
	own := f.append(t, stale, "b_to_a", "5", time.Now().UnixMilli()).Entry
	appendInput := AppendInput{ID: uuid.NewString(), Direction: "b_to_a", Amount: "2", OccurredAtMS: time.Now().UnixMilli()}

	assignTabCustomPermissions(t, f, f.vaultB, editor)
	if _, err := f.svc.Append(ctx, stale, appendInput); !errors.Is(err, ErrRoleInsufficient) {
		t.Fatalf("append with stale preset: %v", err)
	}
	if _, err := f.svc.Accept(ctx, stale, row.ID); !errors.Is(err, ErrRoleInsufficient) {
		t.Fatalf("accept with stale preset: %v", err)
	}
	if _, err := f.svc.Void(ctx, stale, own.ID); !errors.Is(err, ErrRoleInsufficient) {
		t.Fatalf("void with stale preset: %v", err)
	}
	if _, err := f.svc.Close(ctx, stale); !errors.Is(err, ErrRoleInsufficient) {
		t.Fatalf("close with stale preset: %v", err)
	}
	response, err := f.svc.Get(ctx, stale, 0)
	if err != nil || response.Tab.Access == nil || *response.Tab.Access != (TabAccess{}) || len(response.Entries) != 2 {
		t.Fatalf("restricted editor still reads, with no writes advertised: %+v %v", response, err)
	}

	assignTabCustomPermissions(t, f, f.vaultB, editor, rolepolicy.EntryCreate)
	saved, err := f.svc.Append(ctx, stale, appendInput)
	if err != nil || saved.Tab.Access == nil || *saved.Tab.Access != (TabAccess{Append: true}) {
		t.Fatalf("append-only editor: %+v %v", saved, err)
	}
	if _, err := f.svc.Dispute(ctx, stale, row.ID, "wrong"); !errors.Is(err, ErrRoleInsufficient) {
		t.Fatalf("append permission allowed disputes: %v", err)
	}
	assignTabCustomPermissions(t, f, f.vaultB, editor, rolepolicy.EntryAmend)
	review, err := f.svc.Accept(ctx, stale, row.ID)
	if err != nil || review.Tab.Access == nil ||
		*review.Tab.Access != (TabAccess{Amend: true, Review: true, Settle: true, Manage: true}) {
		t.Fatalf("amend-only editor: %+v %v", review, err)
	}
	if _, err := f.svc.Removal(ctx, stale, row.ID, RemovalInput{
		Action: "request", RequestID: uuid.NewString(), ExpectedRev: &review.Entry.Rev,
	}); !errors.Is(err, ErrRoleInsufficient) {
		t.Fatalf("amend permission allowed removal: %v", err)
	}
	assignTabCustomPermissions(t, f, f.vaultB, editor, rolepolicy.EntryDelete)
	if _, err := f.svc.Void(ctx, stale, own.ID); err != nil {
		t.Fatalf("delete permission did not allow voiding an eligible tally: %v", err)
	}
}

func TestSharedCustomPermissionsAlsoApplyToBoundEditor(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	editor := seedAccount(t, f.pool, "custom-bound@example.com", "Editor")
	seedMember(t, f.pool, f.vaultA, editor, "editor")
	input := CreateInput{Currency: "AFN", Label: "Store", AccountID: &editor, VaultID: &f.vaultA}
	created, err := f.svc.Create(ctx, input)
	if err != nil {
		t.Fatal(err)
	}
	p, err := f.svc.PartyByAccount(ctx, created.Tab.ID, editor)
	if err != nil || p.BoundMemberRole != "editor" || p.MemberRole != "" {
		t.Fatalf("editor should be bound to the party: %+v %v", p, err)
	}
	assignTabCustomPermissions(t, f, f.vaultA, editor, rolepolicy.EntryCreate)
	if _, err := f.svc.Create(ctx, input); !errors.Is(err, ErrRoleInsufficient) {
		t.Fatalf("bound editor can't create links with only append permission: %v", err)
	}
	if _, err := f.svc.RegenerateLink(ctx, p); !errors.Is(err, ErrRoleInsufficient) {
		t.Fatalf("bound editor can't rotate links with only append permission: %v", err)
	}
	assignTabCustomPermissions(t, f, f.vaultA, editor, rolepolicy.EntryAmend)
	input.Opening = &OpeningInput{Direction: "a_to_b", Amount: "1", OccurredAtMS: time.Now().UnixMilli()}
	if _, err := f.svc.Create(ctx, input); !errors.Is(err, ErrRoleInsufficient) {
		t.Fatalf("amend permission allowed a new opening tally: %v", err)
	}
	owner, err := f.svc.PartyByAccount(ctx, created.Tab.ID, f.acctA)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.RegenerateLink(ctx, owner); err != nil {
		t.Fatalf("a custom role on the bound account shouldn't limit the owner: %v", err)
	}
}

func TestSharedCustomPermissionsDueReminder(t *testing.T) {
	f := newTabFixture(t)
	ctx := t.Context()
	a, _ := settlementParties(t, f)
	entry := f.append(t, a, "a_to_b", "10", 1).Entry
	editor := seedAccount(t, f.pool, "custom-due@example.com", "Editor")
	seedMember(t, f.pool, f.vaultA, editor, "editor")
	p, err := f.svc.PartyByAccount(ctx, a.TabID, editor)
	if err != nil {
		t.Fatal(err)
	}
	due := scheduleForTest(t, f, p, entry.ID)
	assignTabCustomPermissions(t, f, f.vaultA, editor, rolepolicy.EntryAmend)
	state, err := f.svc.dueReminder(ctx, p, nil)
	if err != nil || state.CanSet || !state.CanCancel {
		t.Fatalf("restricted editor can stop delivery only: %+v %v", state, err)
	}
	if _, err := f.svc.dueReminder(ctx, p, &dueChange{
		Set: &dueReminder{EntryID: entry.ID, DueAtMS: due + 1}, ExpectedDueAtMS: due,
	}); !errors.Is(err, ErrRoleInsufficient) {
		t.Fatalf("restricted editor could reschedule a due reminder: %v", err)
	}
	dispatchForTest(t, f, a.TabID, 0)
}
