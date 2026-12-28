package sync

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/shared"
)

func TestBillAttachments(t *testing.T) {
	t.Run("inline", func(t *testing.T) { testBillAttachments(t, nil, false) })
	t.Run("objects", func(t *testing.T) { testBillAttachments(t, newTestMediaStore(), false) })
	t.Run("legacy after cutover", func(t *testing.T) { testBillAttachments(t, nil, true) })
}

func testBillAttachments(t *testing.T, media *testMediaStore, cutover bool) {
	f := newM2Fixture(t)
	ctx := t.Context()
	book, actor := f.vaultID, f.ownerAcct
	person, rel, entry, otherEntry := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	otherPerson, otherRel := uuid.NewString(), uuid.NewString()
	closedRel, tab, sharedID := uuid.NewString(), uuid.NewString(), uuid.NewString()
	photoID, voiceID, otherID := uuid.NewString(), uuid.NewString(), uuid.NewString()
	pdfID := uuid.NewString()
	photo, voice := attachmentJPEG(t), attachmentMP4("soun")
	type object = map[string]any
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	count := func(table string, want int) {
		t.Helper()
		var n int
		if err := f.pool.QueryRow(ctx, "SELECT COUNT(*) FROM "+table).Scan(&n); err != nil || n != want {
			t.Fatalf("%s count %d, want %d: %v", table, n, want, err)
		}
	}
	event := func(seq int, kind, id, relationship string, p object) {
		t.Helper()
		exec(`INSERT INTO events(event_id,vault_id,hlc_physical_ms,hlc_logical,hlc_device_id,device_id,account_id,event_type,target_id,relationship_id,payload,server_seq)
		      VALUES($1,$2,$3,0,$4,$4,$5,$6,$7,$8,$9::jsonb,$3)`, uuid.NewString(), book, seq, f.anchorDeviceID, actor, kind, id, relationship, p)
	}
	event(1, EventPersonAdded, person, rel, object{"user_id": person, "name": "Amir", "customer_number": privateNumber})
	exec(`UPDATE events SET customer_number_verified=true WHERE vault_id=$1 AND relationship_id=$2`, book, rel)
	event(2, EventPersonAdded, person, closedRel, object{"user_id": person, "name": "Amir"})
	// Identical display names and bill amounts must not authorize another customer.
	event(3, EventPersonAdded, otherPerson, otherRel, object{"user_id": otherPerson, "name": "Amir"})
	for i, row := range []struct{ entry, rel string }{{entry, rel}, {otherEntry, otherRel}} {
		event(4+i, EventEntryCreated, row.entry, row.rel, object{"entry_id": row.entry, "relationship_id": row.rel, "type": "debt", "amount_afn": 12.34, "occurred_at_ms": 1, "note": "Receipt"})
	}
	exec(`INSERT INTO tabs(id,currency) VALUES($1,'AFN')`, tab)
	exec(`INSERT INTO tab_parties(tab_id,role,token_hash,account_id,vault_id,relationship_id,joined_at,linked_at_ms,history_order)
	      VALUES($1,'a',$2,$3,$4,$5,NOW(),1,nextval('tab_party_history_order_seq'))`, tab, uuid.NewString(), actor, book, closedRel)
	exec(`INSERT INTO tab_entries(id,tab_id,seq,rev,created_by,direction,amount_minor,occurred_at_ms,status,author_account_id,author_evidence_account_id)
	      VALUES($1,$2,1,1,'a','b_to_a',300,3,'accepted',$3,$3)`, sharedID, tab, actor)
	exec(`INSERT INTO web_pro_subscriptions(account_id,valid_until) VALUES ($1,NOW()+INTERVAL '1 month')`, actor)
	store := shared.NewService(f.pool)
	if media != nil {
		f.svc.RequireObjectMedia()
		f.svc.SetMediaStore(media)
		store.SetMediaStore(media)
	}
	bills := shared.NewHandler(store, "https://kaata.af", "", "")
	router := chi.NewRouter()
	router.Post("/v1/shared", bills.Create)
	router.Get("/v1/shared/{token}", bills.Get)
	router.Get("/v1/shared/{token}/media/{id}", store.ServeAttachment)
	router.Head("/v1/shared/{token}/media/{id}", store.ServeAttachment)
	router.Get("/v1/shared/capabilities", bills.Capabilities)
	router.Group(func(private chi.Router) {
		private.Use(auth.RequireSession(testJWTSecret))
		h := NewHandler(f.svc)
		private.Post("/v1/vaults/{vault_id}/shared", h.ShareBill(bills))
		private.Post("/v1/vaults/{vault_id}/tally-attachments/query", h.TallyAttachments)
		private.HandleFunc("/v1/vaults/{vault_id}/tally-attachments/{scope}/{entry_id}/{attachment_id}", h.TallyAttachments)
	})
	call := func(want int, method, account, path, header string, body []byte) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, path, bytes.NewReader(body))
		if account != "" {
			jwt, err := auth.SignSession(testJWTSecret, account, f.anchorDeviceID, "google", "test")
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Authorization", "Bearer "+jwt)
		}
		if method == "GET" {
			req.Header.Set("Range", header)
		} else {
			req.Header.Set("Content-Type", header)
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != want {
			t.Fatalf("%s %s status %d, want %d: %.200s", method, path, rec.Code, want, rec.Body.String())
		}
		return rec
	}
	if !strings.Contains(call(200, "GET", "", "/v1/shared/capabilities", "", nil).Body.String(), `"bill_attachments":true`) {
		t.Fatal("missing capability")
	}
	base := "/v1/vaults/" + book
	photoPath := base + "/tally-attachments/private/" + entry + "/" + photoID
	voicePath := base + "/tally-attachments/shared/" + sharedID + "/" + voiceID
	call(200, "PUT", actor, photoPath, "image/jpeg", photo)
	call(200, "PUT", actor, voicePath, "audio/mp4", voice)
	call(200, "PUT", actor, base+"/tally-attachments/private/"+entry+"/"+pdfID, "application/pdf", attachmentPDF())
	// A Bill Book sale can have the same UUID as a ledger entry. A file
	// belonging to that sale must never be included in a customer link.
	billFile := uuid.NewString()
	sale := billSale()
	sale.Bill.PaidMinor = sale.AmountMinor
	putBill(t, f, entry, sale, nil, 200, "")
	call(200, "PUT", actor, base+"/tally-attachments/bill/"+entry+"/"+billFile, "image/jpeg", photo)
	// Full-bill review has its own count and byte limits. Ordinary single
	// screen requests keep their smaller limits.
	review := func(count, size int, bill bool, want int) {
		t.Helper()
		q := attachmentQuery{BillReview: bill, Private: []string{entry}, Shared: []string{sharedID}}
		for len(q.Private)+len(q.Shared) < count {
			q.Private = append(q.Private, uuid.NewString())
		}
		data, err := json.Marshal(q)
		if err != nil {
			t.Fatal(err)
		}
		if size > len(data) {
			data = append(data, bytes.Repeat([]byte(" "), size-len(data))...)
		}
		path := base + "/tally-attachments/query"
		if bill {
			path += "?include_pdf=true" // Even opted-in clients must not publish documents.
		}
		r := call(want, "POST", actor, path, "application/json", data)
		if want == 200 && (!strings.Contains(r.Body.String(), photoID) || !strings.Contains(r.Body.String(), voiceID)) {
			t.Fatal("review lost authorized files")
		}
		if strings.Contains(r.Body.String(), pdfID) || strings.Contains(r.Body.String(), billFile) {
			t.Fatal("legacy query or bill review included a private file")
		}
	}
	review(100, 16<<10, false, 200)
	review(101, 0, false, 400)
	review(100, 16<<10+1, false, 400)
	review(1000, 64<<10, true, 200)
	review(1001, 0, true, 400)
	review(1000, 64<<10+1, true, 400)
	call(200, "PUT", actor, base+"/tally-attachments/private/"+otherEntry+"/"+otherID, "image/jpeg", photo)
	exec(`UPDATE tabs SET closed_at=NOW() WHERE id=$1`, tab)
	exec(`UPDATE web_pro_subscriptions SET valid_until=NOW()-INTERVAL '1 minute' WHERE account_id=$1`, actor)
	row := object{"id": entry, "type": "debt", "amount": 12.34, "date": 1, "currency": "AFN", "note": "Receipt"}
	prior := object{"id": sharedID, "type": "payment", "amount": 3, "date": 3, "currency": "AFN"}
	section := object{"currency": "AFN", "currency_code": "AFN", "balance": 12.34, "entries": []object{row}}
	bill := object{"v": 2, "person": "Amir", "shop": "Shop", "currencies": []object{section}, "locale": "fa"}
	image := object{"id": photoID, "entry_id": entry, "scope": "private"}
	audio := object{"id": voiceID, "entry_id": sharedID, "scope": "shared"}
	body := object{"customer_id": person, "bill": bill, "attachments": []object{image}}
	post := func(status int, account string) object {
		t.Helper()
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		rec := call(status, "POST", account, base+"/shared", "application/json", raw)
		var response object
		if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil {
			t.Fatal(err)
		}
		return response
	}
	call(400, "POST", "", "/v1/shared", "application/json", []byte(`{"person":"Amir","entries":[{"attach\u006dents":[{"id":"bad"}]}]}`))
	call(400, "POST", "", "/v1/shared", "application/json", []byte(`{"person":"Amir","entries":[{"AtTaChMeNtS":[{"data":"bad"}]}]}`))
	call(400, "POST", "", "/v1/shared", "application/json", []byte(`{"person":"Amir","entries":[],"extra":{"customer_\u006eumber":"`+privateNumber+`"},"extra":{}}`))
	bill["customer_number"] = privateNumber
	post(400, actor)
	delete(bill, "customer_number")
	call(200, "POST", "", "/v1/shared", "application/json", []byte(`{"person":"Amir","entries":[]}`))
	post(401, "")
	post(403, f.seedAccount(t, "outsider@example.test"))
	limited, role := f.seedAccount(t, "limited@example.test"), uuid.NewString()
	exec(`INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions,own_entries_only,hide_totals) VALUES($1,$2,'Private clerk','clerk',ARRAY['entry.create'],true,true)`, role, book)
	exec(`INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at,custom_role_id) VALUES($1,$2,'clerk',$3,NOW(),$4)`, book, limited, actor, role)
	post(403, limited)
	row["attachments"] = []object{{"id": photoID}}
	post(400, actor)
	delete(row, "attachments")
	body["attachments"] = []object{image, image}
	post(400, actor)
	body["attachments"] = []object{image, audio}
	post(400, actor) // not in the bill
	body["attachments"] = []object{image}
	row["amount"] = 55
	post(409, actor)
	row["amount"] = 12.34
	body["customer_id"] = otherPerson
	post(409, actor)
	body["customer_id"] = person
	image["id"] = otherID
	post(409, actor)
	image["id"] = pdfID
	post(409, actor) // Explicit references cannot publish authenticated PDFs, either.
	image["id"] = billFile
	post(409, actor)
	image["scope"] = "bill"
	post(400, actor)
	image["id"] = photoID
	image["scope"] = "shared"
	post(409, actor)
	image["scope"] = "private"
	row["note"] = "For Ahmad"
	post(409, actor)
	row["note"] = "Receipt"
	count("bill_media_copies", 0)
	count("shared_ledger_media", 0)
	count("shared_ledger_snapshots", 1) // Only the unsigned text bill.
	get := func(token string) string {
		t.Helper()
		raw := call(200, "GET", "", "/v1/shared/"+token, "", nil).Body.String()
		for _, secret := range []string{person, book, photoID, voiceID, otherID, "uploader_id", `"entry_id"`, "can_delete", "customer_number", `"` + privateNumber + `"`} {
			if strings.Contains(raw, secret) {
				t.Fatalf("private field in public snapshot: %s", secret)
			}
		}
		return raw
	}
	if media != nil {
		store.SetMediaStore(nil)
		post(503, actor)
		store.SetMediaStore(media)
		// A missing object or a permission change during the storage
		// preflight must never leave a partial, permanent bill.
		var key string
		if err := f.pool.QueryRow(ctx, "SELECT object_key FROM tally_attachments WHERE id=$1", photoID).Scan(&key); err != nil {
			t.Fatal(err)
		}
		delete(media.files, key)
		post(503, actor)
		media.files[key] = bytes.Clone(photo)
		media.onHead = func() {
			if _, err := f.pool.Exec(ctx, `UPDATE vault_members SET revoked_at=now() WHERE account_id=$1`, actor); err != nil {
				t.Error(err)
			}
		}
		post(403, actor)
		media.onHead = nil
		exec(`UPDATE vault_members SET revoked_at=NULL WHERE account_id=$1`, actor)
		count("shared_ledger_snapshots", 1)
		count("bill_media_copies", 0)
	}
	first := post(200, actor)
	token := first["token"].(string)
	if first["attachment_count"] != float64(1) || first["url"] != "https://kaata.af/v2/"+token {
		t.Fatal(first)
	}
	if strings.Contains(get(token), entry) {
		t.Fatal("v2 public bill exposed a private entry ID")
	}
	if cutover {
		// The original photo has already been frozen. Linking it again
		// requires only a reference, even while the store is unavailable.
		f.svc.RequireObjectMedia()
		post(200, actor)
		count("bill_media_copies", 1)
	}
	bill["v"] = 3
	section["history"] = []object{{"kind": "closed_shared", "entries": []object{prior}, "settlements": []object{{"date": 10, "after_entry_id": sharedID}}}}
	body["attachments"] = []object{image, audio}
	if cutover {
		// The legacy voice note has never been published. Neither a missing
		// nor a configured object store permits a fresh inline copy.
		post(503, actor)
		objects := newTestMediaStore()
		f.svc.SetMediaStore(objects)
		store.SetMediaStore(objects)
		post(503, actor)
		count("bill_media_copies", 1)
		count("shared_ledger_media", 2)
		count("shared_ledger_snapshots", 3)
		return
	}
	second := post(200, actor)
	token2 := second["token"].(string)
	if second["attachment_count"] != float64(2) || second["url"] != "https://kaata.af/v3/"+token2 {
		t.Fatal(second)
	}
	count("bill_media_copies", 2)
	count("shared_ledger_media", 3)
	type file struct {
		ID, Kind    string
		ContentType string `json:"content_type"`
	}
	type item struct{ Attachments []file }
	parse := func(token string) []file {
		t.Helper()
		var result struct {
			Currencies []struct {
				Entries []item
				History []struct{ Entries []item }
			}
		}
		if err := json.Unmarshal([]byte(get(token)), &result); err != nil {
			t.Fatal(err)
		}
		first := result.Currencies[0]
		list := first.Entries[0].Attachments
		for _, g := range first.History {
			list = append(list, g.Entries[0].Attachments...)
		}
		return list
	}
	one, two := parse(token), parse(token2)
	if len(one) != 1 || len(two) != 2 || one[0].ID == two[0].ID || two[0].Kind != "image" || two[1].Kind != "voice" || two[1].ContentType != "audio/mp4" {
		t.Fatalf("file metadata %+v %+v", one, two)
	}
	fileURL := func(token, id string) string { return "/v1/shared/" + token + "/media/" + id }
	for _, path := range []string{fileURL(token, photoID), fileURL(token, two[0].ID), fileURL(token2, one[0].ID), fileURL("not-a-real-token", two[0].ID)} {
		call(404, "GET", "", path, "", nil)
	}
	pubPhoto, pubVoice := fileURL(token2, two[0].ID), fileURL(token2, two[1].ID)
	if media != nil {
		count("bill_media_copies c JOIN tally_attachments a ON a.id=c.source_id AND a.object_key=c.object_key WHERE c.media IS NULL", 2)
		if media.gets != 0 || media.puts != 5 {
			t.Fatal("share or unauthorized reads duplicated or fetched private files")
		}
		store.SetMediaStore(nil)
		call(503, "GET", "", pubPhoto, "", nil)
		store.SetMediaStore(media)
		var key string
		if err := f.pool.QueryRow(ctx, "SELECT object_key FROM bill_media_copies WHERE source_id=$1", voiceID).Scan(&key); err != nil {
			t.Fatal(err)
		}
		media.files[key][0] ^= 1 // Corruption outside the requested range.
		call(503, "GET", "", pubVoice, "bytes=1-9", nil)
		media.files[key][0] ^= 1
	}
	got := call(200, "GET", "", pubPhoto, "", nil)
	if got.Header().Get("Content-Type") != "image/jpeg" || got.Header().Get("Cache-Control") != "private, no-store" || got.Header().Get("X-Content-Type-Options") != "nosniff" || !bytes.Equal(got.Body.Bytes(), photo) {
		t.Fatal("incorrect public photo")
	}
	rangeRead := call(206, "GET", "", pubVoice, "bytes=1-9", nil)
	if !bytes.Equal(rangeRead.Body.Bytes(), voice[1:10]) || rangeRead.Header().Get("Content-Range") != "bytes 1-9/"+strconv.Itoa(len(voice)) {
		t.Fatal("invalid audio seek")
	}
	head := call(200, "HEAD", "", pubVoice, "", nil)
	if head.Body.Len() != 0 || head.Header().Get("Content-Type") != "audio/mp4" || head.Header().Get("Content-Length") != strconv.Itoa(len(voice)) {
		t.Fatal("invalid audio metadata")
	}
	// Phones share a hawala posting with its signed note and the web app
	// with the latest wording. Both describe the same entry.
	exec(`INSERT INTO entry_notes(vault_id,entry_id,note) VALUES($1,$2,'For Ahmad')`, book, entry)
	body["attachments"] = []object{image}
	post(200, actor)
	row["note"] = "For Ahmad"
	post(200, actor)
	row["note"] = "For Karim"
	post(409, actor)
	row["note"] = "Receipt"
	body["attachments"] = []object{image, audio}
	call(204, "DELETE", actor, photoPath, "", nil)
	post(409, actor)
	body["attachments"] = []object{audio}
	event(6, EventVaultSettingSet, book, rel, object{"key": "share_bill_links", "value": "false"})
	post(403, actor)
	event(7, EventVaultSettingSet, book, rel, object{"key": "share_bill_links", "value": "true"})
	exec(`UPDATE tab_entries SET status='pending' WHERE id=$1`, sharedID)
	post(409, actor)
	exec(`UPDATE tab_entries SET status='disputed' WHERE id=$1`, sharedID)
	post(409, actor)
	exec(`UPDATE tally_attachments SET removed_at=NOW(),media=NULL WHERE id=$1`, voiceID)
	count("shared_ledger_snapshots", 5)
	count("shared_ledger_media", 5)
	if media != nil {
		exec(`DELETE FROM tally_attachments WHERE vault_id=$1`, book)
		count("media_objects WHERE retired_at IS NOT NULL", 3)
		// Even if a stale retirement flag includes a permanent reference,
		// the final check in the collector must protect both published files.
		exec(`UPDATE media_objects SET retired_at=now()-interval '36 days'`)
		if n, err := f.svc.CollectRetiredMedia(ctx, 10); err != nil || n != 3 || len(media.files) != 2 {
			t.Fatal("receipt retention after book purge", n, err, len(media.files))
		}
	}
	if !bytes.Equal(call(200, "GET", "", pubPhoto, "", nil).Body.Bytes(), photo) || !bytes.Equal(call(200, "GET", "", pubVoice, "", nil).Body.Bytes(), voice) {
		t.Fatal("a private removal edited a permanent bill")
	}
}
