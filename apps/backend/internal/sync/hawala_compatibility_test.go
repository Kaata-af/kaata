package sync

import (
	"encoding/json"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
)

func TestHawalaUpgradeBoundary(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	phone := uuid.NewString()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("INSERT INTO installs(install_id,account_id,platform) VALUES($1,$2,'unknown')", phone, f.ownerAcct)
	exec("INSERT INTO auth_credentials(install_id,account_id,provider,provider_sub) VALUES($1,$2,'google',$3)", phone, f.ownerAcct, "test-"+phone)
	token, err := auth.SignSession(testJWTSecret, f.ownerAcct, phone, "google", "test-"+phone)
	if err != nil {
		t.Fatal(err)
	}
	h := NewHandler(f.svc)
	router := chi.NewRouter()
	router.Use(auth.RequireSession(testJWTSecret))
	router.Get("/v1/sync/pull", h.Pull)
	router.Get("/v1/sync/snapshot", h.Snapshot)
	read := func(path string, capable bool, status int) string {
		t.Helper()
		req := httptest.NewRequest("GET", "/v1/sync/"+path+"vault_id="+f.vaultID, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("X-Kaata-Currencies", "1")
		req.Header.Set("X-Kaata-Tab-Group", "1")
		if capable {
			req.Header.Set("X-Kaata-Hawala", "2")
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("%s status %d expected %d: %s", path, w.Code, status, w.Body.String())
		}
		return w.Body.String()
	}
	post := hawalaRequest(t, f, *people[0].RelationshipID, "")
	if _, err = f.svc.PushEvents(ctx, post); !errors.Is(err, errHawalaUpgrade) {
		t.Fatalf("accepted write before upgrade: %v", err)
	}
	// Ordinary data remains accessible until the first journal write.
	read("pull?", false, 200)
	read("pull?", true, 200)
	exec("UPDATE installs SET platform='android' WHERE install_id=$1", phone)
	browser := uuid.NewString()
	exec("INSERT INTO installs(install_id,account_id,platform) VALUES($1,$2,'web')", browser, f.ownerAcct)
	exec("INSERT INTO auth_credentials(install_id,account_id,provider,provider_sub) VALUES($1,$2,'google',$3)", browser, f.ownerAcct, "test-"+browser)
	saveTestHawala(t, f, post, 1)
	read("pull?", false, 426)
	read("snapshot?", false, 426)
	next := hawalaRequest(t, f, "", "")
	next.hawala.Number = "999"
	if _, err = f.svc.PushEvents(ctx, next); !errors.Is(err, errHawalaUpgrade) {
		t.Fatalf("downgrade missed: %v", err)
	}
	body := read("pull?after_server_seq=3&hawala_baselines=1&", true, 200)
	if !strings.Contains(body, post.Events[0].EventID) || strings.Contains(body, "Farid") || strings.Contains(body, "+93") {
		t.Fatalf("unsafe recovery: %s", body)
	}
	if strings.Contains(read("pull?after_server_seq=3&", true, 200), "hawala_baselines") {
		t.Fatal("recovery leaked into cached response")
	}
	read("pull?", false, 426)
	exec("UPDATE auth_credentials SET revoked_at=now() WHERE install_id=$1", phone)
	saveTestHawala(t, f, next, 2)
}

func TestHawalaConcurrentFirstPosting(t *testing.T) {
	req := httptest.NewRequest("GET", "/v1/sync/pull", nil)
	w := httptest.NewRecorder()
	events := []PulledEvent{{EventType: EventEntryCreated, Payload: json.RawMessage(`{"hawala_id":"linked"}`)}}
	if allowHawalaEvents(w, req, events) || w.Code != 426 {
		t.Fatal("legacy pull leaked posting")
	}
	snap := &SnapshotResponse{Entries: []SnapshotEntry{{HawalaID: "linked"}}}
	if allowHawalaSnapshot(httptest.NewRecorder(), req, snap) {
		t.Fatal("legacy snapshot leaked posting")
	}
	req.Header.Set("X-Kaata-Hawala", "2")
	if !allowHawalaEvents(w, req, events) || !allowHawalaSnapshot(w, req, snap) {
		t.Fatal("compatible app rejected")
	}
}
