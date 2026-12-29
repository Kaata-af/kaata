package sync

import (
	"encoding/json"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRialPhoneRollout(t *testing.T) {
	a, b, other := uuid.NewString(), uuid.NewString(), uuid.NewString()
	var s Service
	for _, tc := range []struct {
		raw                  string
		first, second, third bool
	}{
		{"1", true, true, true},
		{"", false, false, false},
		{a, true, false, false},
		{a + ", " + strings.ToUpper(b) + "," + a, true, true, false},
		{a + ",bad," + b, false, false, false},
		{a + ",1", false, false, false},
		{a + ",", false, false, false},
		{a + ",," + b, false, false, false},
		{a + "," + uuid.Nil.String(), false, false, false},
		{" 1 ", false, false, false},
		{"*", false, false, false},
	} {
		s.ConfigureRialPhones(tc.raw)
		if s.rialPhones.enabled(a) != tc.first || s.rialPhones.enabled(b) != tc.second || s.rialPhones.enabled(other) != tc.third {
			t.Errorf("wrong rollout for %q", tc.raw)
		}
	}
}

func TestRialPhoneReadiness(t *testing.T) {
	f := newWebUsageFixture(t)
	ctx, v, owner, phone := t.Context(), f.vaultID, f.accountID, uuid.NewString()
	run := func(query string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	run("UPDATE vaults SET currency='IRR',default_entry_currency='IRR' WHERE vault_id=$1", v)
	seedCreditContact(t, f.m1Fixture)
	run("INSERT INTO installs(install_id,account_id,app_version,platform) VALUES($1,$2,'3.3.1','android')", phone, owner)
	check := func(status string, blocked bool) {
		t.Helper()
		result, err := f.svc.rialSwitch(ctx, v, owner, f.deviceID, "IRR", false, 270, nil)
		if err != nil {
			t.Fatal(err)
		}
		p := result.(*rialPreview)
		if p.MinimumPhone != minimumRialPhone {
			t.Fatal("wrong minimum")
		}
		if status == "" {
			if len(p.Phones) != 0 {
				t.Fatal("unexpected phone")
			}
		} else if len(p.Phones) != 1 || p.Phones[0].Status != status {
			t.Fatalf("expected %s, got %+v", status, p.Phones)
		}
		found := false
		for _, b := range p.Blocks {
			if b.Reason == "phone" {
				found = true
			}
		}
		if found != blocked {
			t.Fatal("wrong phone gate", status, found)
		}
	}
	run("INSERT INTO auth_credentials(install_id,account_id,provider,provider_sub) VALUES($1,$2,'google','fixture')", phone, owner)
	check("update", true)
	f.svc.ConfigureRialPhones("1")
	for _, v := range []string{"3.0.1", "3.1.1", "3.2.0", "3.2.1", "3.3.0", "3.3.1", "3.3.2", "", "3.3.2-beta", "03.3.2", "9999999999.0.0"} {
		run("UPDATE installs SET app_version=$2 WHERE install_id=$1", phone, v)
		check("update", true)
	}
	run("UPDATE installs SET app_version=$2 WHERE install_id=$1", phone, minimumRialPhone)
	check("sync", true)
	observe := func(seq int64, work bool) {
		if err := f.svc.observeRialPhone(ctx, v, owner, phone, seq, work); err != nil {
			t.Fatal(err)
		}
	}
	observe(0, false)
	check("sync", true)
	observe(1, true)
	check("sync", true)
	observe(1, false)
	check("ready", false)
	f.svc.ConfigureRialPhones("")
	check("ready", true)
	f.svc.ConfigureRialPhones("1")
	run("UPDATE rial_phone_sync SET seen_at=now()-interval '1 hour' WHERE device_id=$1", phone)
	check("sync", true)
	run("UPDATE rial_phone_sync SET seen_at=now()-interval '91 days' WHERE device_id=$1", phone)
	run("UPDATE installs SET last_seen_at=now()-interval '91 days' WHERE install_id=$1", phone)
	check("unused", false)
	run("INSERT INTO vault_devices(vault_id,account_id,device_id,device_pubkey,added_at_ms) VALUES($1,$2,$3,decode(repeat('00',32),'hex'),1)", v, owner, phone)
	run("UPDATE installs SET account_id=NULL, last_seen_at=now() WHERE install_id=$1", phone)
	check("sync", true)
	run("UPDATE vault_devices SET removed_at_ms=2 WHERE device_id=$1", phone)
	check("", false)
	run("DELETE FROM vault_devices WHERE device_id=$1", phone)
	run("UPDATE events SET device_id=$2,hlc_device_id=$2 WHERE vault_id=$1", v, phone)
	check("sync", true)
	if err := auth.NewService(f.pool, "", testJWTSecret).SignOut(ctx, phone, "google"); err != nil {
		t.Fatal(err)
	}
	check("signed_out", false)
	run("INSERT INTO auth_credentials(install_id,account_id,provider,provider_sub,revoked_at) VALUES($1,$2,'google','fixture',now())", phone, owner)
	check("", false)
	f.svc.ConfigureRialPhones("")
	check("", true) // Historical Android events still require the rollout flag.
	run("UPDATE vault_members SET role='manager' WHERE vault_id=$1 AND account_id=$2", v, owner)
	result, err := f.svc.rialSwitch(ctx, v, owner, f.deviceID, "IRR", false, 270, nil)
	if err != nil {
		t.Fatal(err)
	}
	if p := result.(*rialPreview); !p.PhonesClosed || len(p.Phones) != 0 {
		t.Fatal("manager should see only the closed state")
	}
}

func TestRialLimitedReadiness(t *testing.T) {
	f := newWebUsageFixture(t)
	ctx, v := t.Context(), f.vaultID
	run := func(q string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	run("UPDATE vaults SET currency='IRR',default_entry_currency='IRR' WHERE vault_id=$1", v)
	seedCreditContact(t, f.m1Fixture)
	f.svc.ConfigureRialPhones("1")
	clerk, phone, role := uuid.NewString(), uuid.NewString(), uuid.NewString()
	run("INSERT INTO accounts(id,google_sub,email,name) VALUES($1,gen_random_uuid()::text,'limited@example.com','Clerk')", clerk)
	run("INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions,own_entries_only,hide_totals) VALUES($1,$2,'Own','clerk',ARRAY['entry.create'],true,true)", role, v)
	run("INSERT INTO vault_members(vault_id,account_id,role,accepted_at,invited_at,custom_role_id) VALUES($1,$2,'clerk',NOW(),NOW(),$3)", v, clerk, role)
	run("INSERT INTO installs(install_id,account_id,app_version,platform) VALUES($1,$2,$3,'android')", phone, clerk, minimumRialPhone)
	run("INSERT INTO auth_credentials(install_id,account_id,provider,provider_sub,session_epoch) VALUES($1,$2,'google','limited',1)", phone, clerk)
	token, err := auth.SignSessionEpoch(testJWTSecret, clerk, phone, "google", "limited", 1)
	if err != nil {
		t.Fatal(err)
	}
	h := NewHandler(f.svc)
	for _, tc := range []struct{ query, status string }{{"", "sync"}, {"&rial_pending=0", "ready"}, {"&rial_pending=1", "sync"}} {
		req := httptest.NewRequest("GET", "/v1/sync/ledger?vault_id="+v+tc.query, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("X-Kaata-Rial-Phone", "2")
		req.Header.Set("X-Kaata-Rial-Toman", "1")
		req.Header.Set("X-Kaata-Currencies", "1")
		rr := httptest.NewRecorder()
		auth.RequireSession(testJWTSecret)(h.RialGate(http.HandlerFunc(h.Ledger))).ServeHTTP(rr, req)
		var response WebLedger
		if rr.Code != 200 || json.Unmarshal(rr.Body.Bytes(), &response) != nil || response.ServerSeq != 0 || response.Visibility == nil {
			t.Fatalf("invalid limited ledger %d", rr.Code)
		}
		result, err := f.svc.rialSwitch(ctx, v, f.accountID, f.deviceID, "IRR", false, 270, nil)
		if err != nil {
			t.Fatal(err)
		}
		phones := result.(*rialPreview).Phones
		if len(phones) != 1 || phones[0].Status != tc.status {
			t.Fatalf("expected %s", tc.status)
		}
	}
}
