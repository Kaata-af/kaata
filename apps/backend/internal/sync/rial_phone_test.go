package sync

import (
	"encoding/json"
	"github.com/go-chi/chi/v5"
	"github.com/matee/kaata-backend/internal/auth"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"testing"
)

// Capture synthetic HTTP responses for the SQLite integration test. Never
// export sessions, keys, request headers or data from outside this fixture.
func captureRialPhone(t *testing.T, f *webUsageFixture, stage string) {
	dir := os.Getenv("KAATA_RIAL_FIXTURES")
	if dir == "" {
		return
	}
	h := NewHandler(f.svc)
	m := chi.NewRouter()
	m.Use(auth.RequireSession(testJWTSecret), h.RialGate)
	m.Get("/v1/sync/pull", h.Pull)
	m.Get("/v1/sync/snapshot", h.Snapshot)
	m.Get("/v1/vaults/{vault_id}/inventory", h.Inventory)
	m.Get("/v1/vaults/{vault_id}/transactions", h.BookTransactions)
	m.Get("/v1/vaults/{vault_id}/cashbook", h.Cashbook)
	m.Get("/v1/vaults/{vault_id}/hawalas", h.Hawalas)
	v := f.vaultID
	view, err := f.svc.WebLedger(t.Context(), f.accountID, f.deviceID, v)
	if err != nil {
		t.Fatal(err)
	}
	data := map[string]any{"web": view, "account": f.accountID}
	base := "/v1/vaults/" + v + "/"
	for _, path := range []string{"/v1/sync/pull?vault_id=" + v + "&limit=1000", "/v1/sync/snapshot?vault_id=" + v, base + "inventory", base + "transactions", base + "cashbook", base + "hawalas?notes="} {
		req := httptest.NewRequest("GET", path, nil)
		req.Header.Set("Authorization", "Bearer "+f.token)
		for _, key := range []string{"Rial-Toman", "Currencies", "Entry-Currency-Edit", "Balance-Exchange", "Tab-Group", "Inventory-Units"} {
			req.Header.Set("X-Kaata-"+key, "1")
		}
		req.Header.Set("X-Kaata-Hawala", "2")
		req.Header.Set("X-Kaata-Rial-Phone", "2")
		if view.RialVersion > 0 && req.URL.Path == base+"transactions" {
			stale := httptest.NewRecorder()
			m.ServeHTTP(stale, req.Clone(req.Context()))
			if stale.Code != 409 {
				t.Fatalf("bill feed crossed versions: %d", stale.Code)
			}
		}
		req.Header.Set("X-Kaata-Book-Version", strconv.FormatInt(view.RialVersion, 10))
		if req.URL.Path == base+"hawalas" {
			req.Header.Set("X-Kaata-Hawala", "5")
		}
		rr := httptest.NewRecorder()
		m.ServeHTTP(rr, req)
		if rr.Code != 200 {
			t.Fatal(path, rr.Code, rr.Body.String())
		}
		data[req.URL.Path] = json.RawMessage(rr.Body.Bytes())
	}
	raw, err := json.Marshal(data)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(dir, stage+".json"), raw, 0600); err != nil {
		t.Fatal(err)
	}
}
