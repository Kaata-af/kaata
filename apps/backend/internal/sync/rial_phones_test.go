package sync

import (
	"github.com/google/uuid"
	"testing"
)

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
	check("update", true)
	f.svc.EnableRialPhones(true)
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
	f.svc.EnableRialPhones(false)
	check("ready", true)
	f.svc.EnableRialPhones(true)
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
	run("INSERT INTO auth_credentials(install_id,account_id,provider,provider_sub,revoked_at) VALUES($1,$2,'google','fixture',now())", phone, owner)
	check("", false)
	f.svc.EnableRialPhones(false)
	check("", true) // Historical Android events still require the rollout flag.
}
