package sync

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/mesh"
	"github.com/matee/kaata-backend/internal/vaults"
)

func TestCustomerNumbersAfterRepeatedSignOut(t *testing.T) {
	f := newM2Fixture(t)
	for i := 0; i < 11; i++ {
		add := f.numberedCustomer(t, "25")
		add.ActorAccountID = nil
		f.signEvent(t, &add, f.anchorPriv)
		bind := f.membershipEvent("account_bound", f.anchorDeviceID, f.ownerAcct, f.ownerAcct, map[string]any{
			"account_id": f.ownerAcct, "retroactive_through_event_id": add.EventID,
		})
		f.signEvent(t, &bind, f.anchorPriv)
		requireAccepted(t, f.pushAs(t, f.ownerAcct, bind), 1)
		requireAccepted(t, f.pushAs(t, f.ownerAcct, add), 1)
	}
	view, err := f.svc.WebLedger(t.Context(), f.ownerAcct, f.anchorDeviceID, f.vaultID)
	if err != nil || len(view.People) != 11 || view.MaxCustomerNumber != 25 {
		t.Fatal(err, view)
	}
}

// KAATA_PHONE_TEST=1 go test ./internal/sync -run TestCustomerNumbersPhone
// Requires the mobile workspace dependencies. Only the login and transport are
// simulated. Node creates signed outbox batches and consumes the Go snapshot.
func TestCustomerNumbersPhone(t *testing.T) {
	if os.Getenv("KAATA_PHONE_TEST") != "1" {
		t.Skip("set KAATA_PHONE_TEST=1 with mobile dependencies installed")
	}
	t.Run("same phone", func(t *testing.T) { testCustomerNumbersPhone(t, false) })
	t.Run("move before first sign in", func(t *testing.T) { testCustomerNumbersPhone(t, true) })
}

func testCustomerNumbersPhone(t *testing.T, move bool) {
	f := newM2Fixture(t)
	root := t.TempDir()
	ctx := t.Context()
	phone := func(step string) {
		t.Helper()
		cmd := exec.CommandContext(ctx, "node", "./node_modules/tsx/dist/cli.mjs", "lib/__dev__/customer-number-server.ts", root, f.ownerAcct, step)
		cmd.Dir = filepath.Join("..", "..", "..", "mobile")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("%s: %v %s", step, err, output)
		}
	}
	read := func(file string) []byte {
		b, err := os.ReadFile(filepath.Join(root, file))
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	post := func(handler http.HandlerFunc, installation string, body []byte) []byte {
		t.Helper()
		token, err := auth.SignSession(testJWTSecret, f.ownerAcct, installation, "google", "phone")
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodPost, "/", bytes.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("X-Kaata-Currencies", "1")
		req.Header.Set("X-Kaata-Entry-Currency-Edit", "1")
		rec := httptest.NewRecorder()
		auth.RequireSession(testJWTSecret)(handler).ServeHTTP(rec, req)
		if rec.Code/100 != 2 {
			t.Fatalf("%d: %s", rec.Code, rec.Body)
		}
		return rec.Body.Bytes()
	}
	if move {
		phone("seed")
		phone("move")
	}
	phone("owner")
	phone("stage")
	phone("restored")
	var book, original string
	keys := mesh.NewHandler(mesh.NewService(f.pool, f.serverPriv, "", ""))
	for i, name := range []string{"guest", "return", "backup", "new key"} {
		var batch pushRequest
		if err := json.Unmarshal(read(name+".json"), &batch); err != nil {
			t.Fatal(err)
		}
		if i == 0 || i == 2 {
			if _, err := f.pool.Exec(ctx, `INSERT INTO installs(install_id,account_id) VALUES ($1,$2)`, batch.DeviceID, f.ownerAcct); err != nil {
				t.Fatal(err)
			}
			key := read(batch.DeviceID + ".key")
			post(keys.RegisterKey, batch.DeviceID, []byte(`{"ed25519_pubkey":`+string(key)+`}`))
		}
		if i == 0 {
			book, original = batch.VaultID, batch.DeviceID
			post(vaults.NewHandler(vaults.NewService(f.pool)).Create, original, read("vault.json"))
		}
		if batch.VaultID != book || (i >= 2) == (batch.DeviceID == original) {
			t.Fatal("wrong book or transport device", name)
		}
		writes := 0
		for _, e := range batch.Events {
			if e.EventType != EventPersonAdded && !bytes.Contains(e.Payload, []byte("customer_number")) {
				continue
			}
			if i == 0 && (e.HLC.DeviceID != original) != move {
				t.Fatal("wrong original signer")
			}
			if i == 0 && e.ActorAccountID != nil {
				t.Fatal("guest event already attributed")
			}
			if i == 2 && e.HLC.DeviceID != original {
				t.Fatal("restored event was re-signed")
			}
			writes++
		}
		if writes != 6 {
			t.Fatalf("%s: %d number events", name, writes)
		}
		for pass := 0; pass < 4; pass++ {
			data, err := json.Marshal(batch)
			if err != nil {
				t.Fatal(err)
			}
			var result PushResponse
			if err := json.Unmarshal(post(NewHandler(f.svc).Push, batch.DeviceID, data), &result); err != nil {
				t.Fatal(err)
			}
			if len(result.Rejected) == 0 {
				break
			}
			if pass == 3 {
				t.Fatalf("%s: %v", name, result.Rejected)
			}
		}
		var n int
		if err := f.pool.QueryRow(ctx, `SELECT count(*) FROM events WHERE vault_id=$1 AND customer_number_verified IS TRUE`, book).Scan(&n); err != nil || n != 6*(i+1) {
			t.Fatalf("%s: %d verified: %v", name, n, err)
		}
		v, err := f.svc.WebLedger(ctx, f.ownerAcct, batch.DeviceID, book)
		if err != nil || len(v.People) != 3*(i+1) || !v.AutoCustomerNumbers || v.MaxCustomerNumber != 42 {
			t.Fatalf("%s: %v %+v", name, err, v)
		}
		for _, p := range v.People {
			want := ""
			if strings.HasSuffix(p.Name, " add") {
				want = "25"
			} else if strings.HasSuffix(p.Name, " edit") {
				want = "42"
			}
			if p.CustomerNumber != want || p.CustomerNumberHLC == nil || p.CustomerNumberEventID == "" {
				t.Fatal(p)
			}
		}
		t.Log(name, "verified", n)
	}
	if err := generateSnapshotForVault(ctx, f.pool, snapshotCandidate{vaultID: book}); err != nil {
		t.Fatal(err)
	}
	snap, err := f.svc.LatestSnapshot(ctx, book)
	if err != nil || len(snap.CustomerNumberEvents) != 24 {
		t.Fatal("snapshot history", err)
	}
	data, err := json.Marshal(snap)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "snapshot.json"), data, 0600); err != nil {
		t.Fatal(err)
	}
	phone("reader")
}
