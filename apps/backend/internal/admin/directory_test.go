package admin

import (
	"testing"

	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/testutil"
)

func TestDirectoryReturnsOwnProfilesAndIdentifiableSignedOutInstalls(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	customer := seedOutreachAccount(t, pool, "Ahmad", "+93700000001")
	browserCustomer := seedOutreachAccount(t, pool, "Web customer", "")
	closing := seedOutreachAccount(t, pool, "Excluded", "")
	operator := seedOutreachAccount(t, pool, "Operator", "")
	valid, unclaimed, excluded, web, empty := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	seed := &bookWriter{t: t, pool: pool}
	seed.exec("UPDATE accounts SET pending_delete_at = NOW() WHERE id = $1", closing)
	seed.exec(`
		INSERT INTO installs (install_id, account_id, platform, self_name, self_phone, shop_name)
		VALUES ($1, $6, 'android', 'Ahmad', '+93700000001', 'Hardware'),
		       ($2, NULL, 'android', 'Karim', '+93700000002', 'Grocery'),
		       ($3, NULL, 'android', 'Test phone', NULL, NULL),
		       ($4, NULL, 'web', 'Browser', NULL, NULL),
		       ($5, NULL, 'ios', NULL, NULL, NULL)
	`, valid, unclaimed, excluded, web, empty, customer)
	seed.exec(`UPDATE installs SET has_onboarded = TRUE, check_in_count = 1,
		first_seen_at = '2026-12-20 20:00:00+00' WHERE install_id = $1`, valid)
	seed.exec(`UPDATE installs SET account_id = $1 WHERE install_id = $2`, browserCustomer, web)
	seed.exec(`INSERT INTO web_workspace_days (install_id, account_id, active_day, last_seen_at)
		VALUES ($1, $2, '2026-12-14', '2026-12-14 16:00:00+00')`, web, browserCustomer)
	seed.exec(`INSERT INTO outreach_exclusions (kind, id) VALUES ('account', $1), ('install', $2)`, closing, excluded)

	out, err := NewService(pool, []string{operator}, nil).getDirectory(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	accounts := map[string]directoryAccount{}
	for _, account := range out.Accounts {
		accounts[account.AccountID] = account
	}
	if got := accounts[customer]; len(accounts) != 3 || got.LedgerPhone != "+93700000001" ||
		got.ShopName != "Hardware" || got.AccountNumber == "" || got.BillingUnavailable || got.Excluded || got.FirstActiveOn != "2026-12-21" {
		t.Fatalf("unexpected customer or account count: %+v (%d)", got, len(accounts))
	}
	if got := accounts[closing]; !got.Excluded || !got.BillingUnavailable || got.FirstActiveOn != "" {
		t.Fatalf("expected closing test account to be marked: %+v", got)
	}
	if got := accounts[browserCustomer].FirstActiveOn; got != "2026-12-14" {
		t.Fatalf("expected the first workspace day, got %q", got)
	}
	if len(out.Anonymous) != 1 || out.Anonymous[0].InstallID != unclaimed || out.Anonymous[0].SelfPhone != "+93700000002" {
		t.Fatalf("unexpected signed-out directory: %+v", out.Anonymous)
	}
}
