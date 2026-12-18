package sync

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"image"
	"image/jpeg"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
)

func attachmentJPEG(t *testing.T) []byte {
	t.Helper()
	var b bytes.Buffer
	if err := jpeg.Encode(&b, image.NewGray(image.Rect(0, 0, 2, 2)), nil); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

// Minimal recording container fixtures exercise structure, not a media player.
func attachmentMP4(handler string) []byte {
	box := func(tag string, data []byte) []byte {
		header := binary.BigEndian.AppendUint32(nil, uint32(len(data)+8))
		return bytes.Join([][]byte{header, []byte(tag), data}, nil)
	}
	desc := make([]byte, 44)
	desc[7], desc[11] = 1, 36
	copy(desc[12:], "mp4a")
	table := box("minf", box("stbl", box("stsd", desc)))
	media := box("mdia", append(box("hdlr", append(make([]byte, 8), handler...)), table...))
	return bytes.Join([][]byte{box("ftyp", []byte("M4A \x00\x00\x00\x00")), box("moov", box("trak", media)), box("moof", nil), box("mdat", []byte{1})}, nil)
}

func attachmentWebM() []byte {
	return []byte("\x1a\x45\xdf\xa3\x87\x42\x82\x84webm" +
		"\x18\x53\x80\x67\xff" + // Streaming segment.
		"\x16\x54\xae\x6b\x8d\xae\x8b\x83\x81\x02\x86\x86A_OPUS" +
		"\x1f\x43\xb6\x75\xff\xa3\x85\x81\x00\x00\x80\x01")
}

func attachmentPDF() []byte {
	var file bytes.Buffer
	file.WriteString("%PDF-1.4\n")
	var offsets []int
	for i, object := range []string{
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>",
	} {
		offsets = append(offsets, file.Len())
		fmt.Fprintf(&file, "%d 0 obj\n%s\nendobj\n", i+1, object)
	}
	offset := file.Len()
	file.WriteString("xref\n0 4\n0000000000 65535 f \n")
	for _, n := range offsets {
		fmt.Fprintf(&file, "%010d 00000 n \n", n)
	}
	fmt.Fprintf(&file, "trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n%d\n", offset)
	file.WriteString("%%EOF\n")
	return file.Bytes()
}

func TestTallyMediaTypes(t *testing.T) {
	photo, aac, opus := attachmentJPEG(t), attachmentMP4("soun"), attachmentWebM()
	pdf := attachmentPDF()
	stream := []byte("%PDF-2.0\r\n1 0 obj<</Type/XRef/Size 1/W[1 1 1]/Length 3>>\nstream\n\x00\x00\x00\nendstream\nendobj\nstartxref\r\n10\r\n%%EOF")
	for _, c := range []struct {
		header string
		data   []byte
		want   string
	}{
		{"image/jpeg", photo, "image/jpeg"},
		{"audio/mp4;codecs=mp4a.40.2", aac, "audio/mp4"},
		{"audio/webm;codecs=opus", opus, "audio/webm"},
		{"audio/mp4", attachmentMP4("vide"), ""},
		{"audio/webm", bytes.ReplaceAll(opus, []byte("A_OPUS"), []byte("V_TEST")), ""},
		{"audio/mp4", opus, ""}, {"audio/webm", aac, ""},
		{"image/jpeg", photo[:len(photo)/2], ""}, {"image/jpeg", []byte("<html>"), ""},
		{"image/png", photo, ""}, {"audio/webm", opus[:len(opus)-1], ""},
		{"audio/mp4", aac[:len(aac)-1], ""},
		{"application/pdf", pdf, "application/pdf"},
		{"application/pdf", stream, "application/pdf"},
		{"application/pdf", photo, ""},
		{"image/jpeg", pdf, ""},
		{"application/pdf", append(pdf, []byte("<html>")...), ""},
		{"application/pdf", pdf[:len(pdf)-2], ""},
		{"application/pdf", bytes.ReplaceAll(stream, []byte("10\r"), []byte("9999999999\r")), ""},
		{"application/pdf", bytes.ReplaceAll(stream, []byte("10\r"), []byte("-1\r")), ""},
		{"application/pdf", bytes.ReplaceAll(stream, []byte("/XRef"), []byte("/Test")), ""},
		{"application/pdf", []byte("%PDF-1.4\n%%EOF\n"), ""},
		{"application/pdf", bytes.ReplaceAll(pdf, []byte("trailer"), []byte("junk")), ""},
	} {
		if got := validateTallyMedia(c.header, c.data); got != c.want {
			t.Errorf("type %s got %q, want %q", c.header, got, c.want)
		}
	}
}

func attachmentHTTP(t *testing.T, f *m2Fixture) func(int, string, string, string, string, string, []byte) []byte {
	t.Helper()
	router := chi.NewRouter()
	router.Use(auth.RequireSession(testJWTSecret))
	h := NewHandler(f.svc)
	router.Post("/{vault_id}/query", h.TallyAttachments)
	router.HandleFunc("/{vault_id}/{scope}/{entry_id}/{attachment_id}", h.TallyAttachments)
	return func(want int, method, actor, vault, path, header string, body []byte) []byte {
		t.Helper()
		req := httptest.NewRequest(method, "/"+vault+"/"+path, bytes.NewReader(body))
		if actor != "" {
			token, err := auth.SignSession(testJWTSecret, actor, uuid.NewString(), "google", "test")
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Authorization", "Bearer "+token)
		}
		req.Header.Set("Content-Type", header)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != want {
			t.Fatalf("%s %s status %d, want %d: %.180s", method, path, rec.Code, want, rec.Body.String())
		}
		if want == 200 && method == "GET" && (rec.Header().Get("Content-Type") != header || rec.Header().Get("Cache-Control") != "private, no-store") {
			t.Fatalf("unsafe file headers: %v", rec.Header())
		}
		if want == 200 && method == "GET" && header == "application/pdf" &&
			(rec.Header().Get("Content-Disposition") != `attachment; filename="tally.pdf"` || rec.Header().Get("X-Content-Type-Options") != "nosniff") {
			t.Fatalf("unsafe PDF headers: %v", rec.Header())
		}
		return rec.Body.Bytes()
	}
}

func TestTallyMediaScopePermissionsAndCleanup(t *testing.T) {
	t.Run("inline", func(t *testing.T) { testTallyMediaScopePermissionsAndCleanup(t, false) })
	t.Run("objects", func(t *testing.T) { testTallyMediaScopePermissionsAndCleanup(t, true) })
}

func testTallyMediaScopePermissionsAndCleanup(t *testing.T, objects bool) {
	f := newM2Fixture(t)
	if objects {
		f.svc.SetMediaStore(newTestMediaStore())
	}
	owner, book := f.ownerAcct, f.vaultID
	clerk, peer := f.seedAccount(t, "staff@example.test"), f.seedAccount(t, "peer@example.test")
	peerBook, tab, shared := uuid.NewString(), uuid.NewString(), uuid.NewString()
	person, rel, private, own := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(t.Context(), sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO vaults(vault_id,owner_account_id,name,currency) VALUES($1,$2,'Customer','AFN')`, peerBook, peer)
	exec(`INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at) VALUES($1,$2,'owner',$2,NOW()),($3,$4,'clerk',$5,NOW())`, peerBook, peer, book, clerk, owner)
	event := func(seq int64, actor, id, kind string, fields map[string]any) {
		t.Helper()
		raw, err := json.Marshal(fields)
		if err != nil {
			t.Fatal(err)
		}
		exec(`INSERT INTO events(event_id,vault_id,hlc_physical_ms,hlc_logical,hlc_device_id,device_id,account_id,event_type,target_id,relationship_id,payload,server_seq)
    VALUES($1,$2,$3,0,$4,$4,$5,$6,$7,$8,$9::jsonb,$3)`, uuid.NewString(), book, seq, f.anchorDeviceID, actor, kind, id, rel, raw)
	}
	event(1, owner, person, EventPersonAdded, map[string]any{"user_id": person, "name": "Amir"})
	for i, v := range []struct{ author, id string }{{owner, private}, {clerk, own}} {
		event(int64(i+2), v.author, v.id, EventEntryCreated, map[string]any{"entry_id": v.id, "relationship_id": rel, "type": "debt", "occurred_at_ms": 1, "amount_afn": 10})
	}
	exec(`INSERT INTO tabs(id,currency) VALUES($1,'AFN')`, tab)
	for _, p := range []struct{ role, vault, account string }{{"a", book, owner}, {"b", peerBook, peer}} {
		exec(`INSERT INTO tab_parties(tab_id,role,token_hash,account_id,vault_id,relationship_id,joined_at,linked_at_ms,history_order)
   VALUES($1,$2,$3,$4,$5,$6,NOW(),1,nextval('tab_party_history_order_seq'))`, tab, p.role, uuid.NewString(), p.account, p.vault, uuid.NewString())
	}
	exec(`INSERT INTO tab_entries(id,tab_id,seq,rev,created_by,direction,amount_minor,occurred_at_ms,status,author_account_id,author_evidence_account_id)
  VALUES($1,$2,1,1,'a','a_to_b',100,1,'pending',$3,$3)`, shared, tab, owner)

	do := attachmentHTTP(t, f)
	queryIndex := func(actor, vault, path string) attachmentIndex {
		t.Helper()
		body, _ := json.Marshal(attachmentQuery{Private: []string{private, own}, Shared: []string{shared}})
		var entries attachmentIndex
		if err := json.Unmarshal(do(200, http.MethodPost, actor, vault, path, "application/json", body), &entries); err != nil {
			t.Fatal(err)
		}
		if entries.Attachments == nil || entries.WritablePrivateIDs == nil || entries.WritableSharedIDs == nil {
			t.Fatalf("null list: %+v", entries)
		}
		return entries
	}
	index := func(actor, vault string) attachmentIndex { return queryIndex(actor, vault, "query") }
	photo, voice := attachmentJPEG(t), attachmentMP4("soun")
	pdf := attachmentPDF()
	path := "private/" + private + "/" + uuid.NewString()
	document := "private/" + private + "/" + uuid.NewString()
	mine := "private/" + own + "/" + uuid.NewString()
	receipt := "shared/" + shared + "/" + uuid.NewString()
	sharedDoc := "shared/" + shared + "/" + uuid.NewString()
	do(401, "GET", "", book, path, "image/jpeg", nil)
	if !bytes.Contains(do(403, "PUT", owner, book, path, "image/jpeg", photo), []byte("pro_required")) {
		t.Fatal("trial allowed upload")
	}
	do(403, "PUT", owner, book, document, "application/pdf", pdf)
	exec(`INSERT INTO web_pro_subscriptions(account_id,valid_until) VALUES ($1,NOW()+INTERVAL '1 month')`, owner)
	do(403, "PUT", clerk, book, mine, "audio/mp4", voice)
	exec(`INSERT INTO kaata_store_customers(account_id,store,valid_until) VALUES ($1,'play_store',NOW()+INTERVAL '1 month')`, clerk)
	do(404, "PUT", owner, book, "private/"+uuid.NewString()+"/"+uuid.NewString(), "image/jpeg", photo)
	do(415, "PUT", owner, book, path, "audio/mp4", photo)
	do(415, "PUT", owner, book, document, "application/pdf", photo)
	do(413, "PUT", owner, book, path, "image/jpeg", make([]byte, maxTallyFile+1))
	for range 2 {
		var saved attachmentInfo
		if err := json.Unmarshal(do(200, "PUT", owner, book, path, "image/jpeg", photo), &saved); err != nil || saved.EntryID != private || saved.Kind != "image" || saved.ByteSize != len(photo) || !saved.CanDelete {
			t.Fatalf("upload/retry %+v, %v", saved, err)
		}
	}
	do(409, "PUT", owner, book, path, "audio/mp4", voice)
	do(403, "PUT", clerk, book, path, "image/jpeg", photo)
	do(200, "PUT", clerk, book, mine, "audio/mp4", voice)
	do(409, "PUT", clerk, book, "private/"+own+"/"+uuid.NewString(), "audio/webm", attachmentWebM())
	do(200, "PUT", owner, book, receipt, "image/jpeg", photo)
	for range 2 {
		var saved attachmentInfo
		if err := json.Unmarshal(do(200, "PUT", owner, book, document, "application/pdf", pdf), &saved); err != nil || saved.Kind != "pdf" || saved.ByteSize != len(pdf) || !saved.CanDelete {
			t.Fatalf("PDF upload/retry %+v, %v", saved, err)
		}
	}
	do(409, "PUT", owner, book, "private/"+private+"/"+uuid.NewString(), "application/pdf", pdf)
	do(200, "PUT", owner, book, sharedDoc, "application/pdf", pdf)
	do(403, "DELETE", peer, peerBook, sharedDoc, "", nil)
	do(404, "GET", peer, peerBook, document, "application/pdf", nil)
	if got := do(200, "GET", peer, peerBook, sharedDoc, "application/pdf", nil); !bytes.Equal(got, pdf) {
		t.Fatal("shared PDF mismatch")
	}
	got := queryIndex(peer, peerBook, "query?include_pdf=true")
	if !got.SupportsPDF || len(got.Attachments) != 2 || got.Attachments[1].Kind != "pdf" || got.Attachments[1].CanDelete {
		t.Fatalf("shared PDF listing: %+v", got)
	}
	if got := index(peer, peerBook); len(got.Attachments) != 1 || got.Attachments[0].Scope != "shared" || got.Attachments[0].CanDelete || len(got.WritableSharedIDs) != 0 {
		t.Fatalf("wrong disclosure to shared customer: %+v", got)
	}
	if got := do(200, "GET", peer, peerBook, receipt, "image/jpeg", nil); !bytes.Equal(got, photo) {
		t.Fatal("shared receipt mismatch")
	}
	do(403, "DELETE", peer, peerBook, receipt, "", nil)
	do(403, "PUT", peer, peerBook, "shared/"+shared+"/"+uuid.NewString(), "image/jpeg", photo)
	do(403, "GET", peer, book, path, "image/jpeg", nil)
	do(404, "GET", peer, peerBook, path, "image/jpeg", nil)
	if got := index(clerk, book); len(got.Attachments) != 3 || len(got.WritablePrivateIDs) != 1 || got.WritablePrivateIDs[0] != own {
		t.Fatalf("clerk: %+v", got)
	}

	role := uuid.NewString()
	exec(`INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions,own_entries_only,hide_totals) VALUES($1,$2,'Private clerk','clerk',ARRAY['entry.create'],true,true)`, role, book)
	exec(`UPDATE vault_members SET custom_role_id=$3 WHERE vault_id=$1 AND account_id=$2`, book, clerk, role)
	if got := index(clerk, book); len(got.Attachments) != 1 || got.Attachments[0].EntryID != own || !got.Attachments[0].CanDelete {
		t.Fatalf("limited clerk: %+v", got)
	}
	do(404, "GET", clerk, book, path, "image/jpeg", nil)
	do(404, "GET", clerk, book, document, "application/pdf", nil)
	do(404, "GET", clerk, book, sharedDoc, "application/pdf", nil)
	do(404, "GET", clerk, book, receipt, "image/jpeg", nil)
	exec(`UPDATE kaata_store_customers SET valid_until=NOW()-INTERVAL '1 minute' WHERE account_id=$1`, clerk)
	do(403, "PUT", clerk, book, mine, "audio/mp4", voice)
	do(200, "GET", clerk, book, mine, "audio/mp4", nil)
	for range 2 {
		do(204, "DELETE", clerk, book, mine, "", nil)
	}
	do(403, "PUT", clerk, book, mine, "audio/mp4", voice)
	do(404, "GET", owner, book, mine, "audio/mp4", nil)
	// Grants cover new uploads just like purchases. Revoking a grant stops
	// further uploads without taking away access to the clerk's own notes.
	exec(`INSERT INTO web_pro_manual_grants(id,account_id,granted_at,expires_at,reason)
		VALUES(gen_random_uuid(),$1,NOW(),NOW()+INTERVAL '1 day','Example')`, clerk)
	granted := "private/" + own + "/" + uuid.NewString()
	do(200, "PUT", clerk, book, granted, "audio/mp4", voice)
	exec(`UPDATE web_pro_manual_grants SET revoked_at=NOW(),revoke_reason='End',revoke_operation_id=gen_random_uuid() WHERE account_id=$1`, clerk)
	if !bytes.Contains(do(403, "PUT", clerk, book, "private/"+own+"/"+uuid.NewString(), "image/jpeg", photo), []byte("pro_required")) {
		t.Fatal("revoked grant allowed a new upload")
	}
	if got := index(clerk, book); len(got.Attachments) != 1 || !got.Attachments[0].CanDelete {
		t.Fatalf("revocation hid an existing attachment: %+v", got)
	}
	do(200, "GET", clerk, book, granted, "audio/mp4", nil)
	do(204, "DELETE", clerk, book, granted, "", nil)
	exec(`UPDATE vault_members SET revoked_at=NOW() WHERE vault_id=$1 AND account_id=$2`, book, clerk)
	do(403, "GET", clerk, book, mine, "audio/mp4", nil)
	for range 3 {
		do(200, "PUT", owner, book, "private/"+private+"/"+uuid.NewString(), "image/jpeg", photo)
	}
	do(409, "PUT", owner, book, "private/"+private+"/"+uuid.NewString(), "image/jpeg", photo)
	do(200, "PUT", owner, book, "private/"+private+"/"+uuid.NewString(), "audio/mp4", voice)
	do(204, "DELETE", owner, book, document, "", nil)
	do(404, "GET", owner, book, document, "application/pdf", nil)
	do(200, "PUT", owner, book, "private/"+private+"/"+uuid.NewString(), "application/pdf", pdf)

	event(4, owner, private, EventEntryDeleted, map[string]any{"entry_id": private})
	do(404, "GET", owner, book, path, "image/jpeg", nil)
	void := uuid.NewString()
	exec(`INSERT INTO tab_entries(id,tab_id,seq,rev,created_by,direction,amount_minor,occurred_at_ms,status,kind,voids_entry_id)
  VALUES($1,$2,2,2,'a','b_to_a',100,2,'accepted','void',$3)`, void, tab, shared)
	exec(`UPDATE tab_entries SET voided_by_entry_id=$2 WHERE id=$1`, shared, void)
	do(404, "GET", peer, peerBook, receipt, "image/jpeg", nil)
	var count int
	if err := f.pool.QueryRow(t.Context(), `SELECT COUNT(*) FROM tally_attachments WHERE vault_id=$1 AND (media IS NOT NULL OR object_key IS NOT NULL)`, book).Scan(&count); err != nil || count != 0 {
		t.Fatalf("deleted or voided parents retained bytes: %d %v", count, err)
	}
}

func TestBillBookAttachments(t *testing.T) {
	t.Run("inline", func(t *testing.T) { testBillBookAttachments(t, false) })
	t.Run("objects", func(t *testing.T) { testBillBookAttachments(t, true) })
}

func testBillBookAttachments(t *testing.T, objects bool) {
	f := newM2Fixture(t)
	if objects {
		f.svc.SetMediaStore(newTestMediaStore())
	}
	ctx, do := t.Context(), attachmentHTTP(t, f)
	owner, book := f.ownerAcct, f.vaultID
	clerk, viewer := f.seedAccount(t, "sales@example.test"), f.seedAccount(t, "read@example.test")
	id, otherBook, plain := uuid.NewString(), uuid.NewString(), uuid.NewString()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at)
	 VALUES($1,$2,'clerk',$4,NOW()),($1,$3,'viewer',$4,NOW())`, book, clerk, viewer, owner)
	exec(`INSERT INTO vaults(vault_id,owner_account_id,name,currency) VALUES($1,$2,'Other','AFN')`, otherBook, clerk)
	exec(`INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at) VALUES($1,$2,'owner',$2,NOW())`, otherBook, clerk)
	sale := billSale()
	sale.Bill.PaidMinor = sale.AmountMinor
	row := putBill(t, f, id, sale, nil, 200, "")
	putBill(t, f, plain, validTransaction(), nil, 200, "")
	// Both the transaction ID and the creation mutation may be reused by another book.
	if _, err := f.svc.bookTransactions(ctx, otherBook, clerk, uuid.NewString(), id, 0, &sale); err != nil {
		t.Fatal(err)
	}
	index := func(actor, vault string) attachmentIndex {
		t.Helper()
		data, _ := json.Marshal(attachmentQuery{Bills: []string{id, plain}})
		var result attachmentIndex
		raw := do(200, "POST", actor, vault, "query?include_pdf=true", "application/json", data)
		if err := json.Unmarshal(raw, &result); err != nil || result.WritableBillIDs == nil {
			t.Fatalf("invalid bill index %s: %v", raw, err)
		}
		return result
	}
	prefix := "bill/" + id + "/"
	photoID := uuid.NewString()
	path := prefix + photoID
	photo, pdf, voice := attachmentJPEG(t), attachmentPDF(), attachmentMP4("soun")
	do(401, "GET", "", book, path, "image/jpeg", nil)
	do(403, "PUT", owner, book, path, "image/jpeg", photo)
	for _, actor := range []string{owner, clerk, viewer} {
		exec(`INSERT INTO web_pro_subscriptions(account_id,valid_until) VALUES ($1,NOW()+INTERVAL '1 month')`, actor)
	}
	do(404, "PUT", owner, book, "bill/"+plain+"/"+photoID, "image/jpeg", photo)
	do(415, "PUT", owner, book, path, "application/pdf", photo)
	for range 2 {
		do(200, "PUT", owner, book, path, "image/jpeg", photo)
	}
	for range 3 {
		do(200, "PUT", owner, book, prefix+uuid.NewString(), "image/jpeg", photo)
	}
	do(409, "PUT", owner, book, prefix+uuid.NewString(), "image/jpeg", photo)
	do(200, "PUT", owner, book, prefix+uuid.NewString(), "audio/mp4", voice)
	do(409, "PUT", owner, book, prefix+uuid.NewString(), "audio/webm", attachmentWebM())
	do(200, "PUT", owner, book, prefix+uuid.NewString(), "application/pdf", pdf)
	do(409, "PUT", owner, book, prefix+uuid.NewString(), "application/pdf", pdf)
	if got := index(owner, book); len(got.Attachments) != 6 || got.Attachments[0].Scope != "bill" ||
		got.Attachments[0].EntryID != id || len(got.WritableBillIDs) != 1 || got.WritableBillIDs[0] != id {
		t.Fatalf("wrong bill index %+v", got)
	}
	if got := index(clerk, book); len(got.Attachments)+len(got.WritableBillIDs) != 0 {
		t.Fatal("no transaction grant, but saw the bill")
	}
	do(404, "GET", clerk, book, path, "image/jpeg", nil)
	do(404, "GET", clerk, otherBook, path, "image/jpeg", nil)
	do(404, "GET", owner, book, "private/"+id+"/"+photoID, "image/jpeg", nil)
	do(404, "GET", owner, book, "shared/"+id+"/"+photoID, "image/jpeg", nil)
	do(200, "PUT", clerk, otherBook, prefix+uuid.NewString(), "application/pdf", pdf)
	if got := index(clerk, otherBook); len(got.Attachments) != 1 || got.Attachments[0].Kind != "pdf" {
		t.Fatalf("bill information crossed books %+v", got)
	}
	review, _ := json.Marshal(attachmentQuery{Bills: []string{id}, BillReview: true})
	do(400, "POST", owner, book, "query", "application/json", review)

	exec(`UPDATE vault_members SET can_access_transactions=true WHERE vault_id=$1 AND role<>'owner'`, book)
	for _, actor := range []string{clerk, viewer} {
		if got := index(actor, book); len(got.Attachments) != 6 || got.Attachments[0].CanDelete || len(got.WritableBillIDs) != 0 {
			t.Fatalf("bill view granted write %+v", got)
		}
		do(200, "GET", actor, book, path, "image/jpeg", nil)
		do(403, "PUT", actor, book, prefix+uuid.NewString(), "image/jpeg", photo)
		do(403, "DELETE", actor, book, path, "", nil)
	}
	own, ownSale := uuid.NewString(), billSale()
	ownSale.Bill.PaidMinor = ownSale.AmountMinor
	if _, err := f.svc.bookTransactions(ctx, book, clerk, uuid.NewString(), own, 0, &ownSale); err != nil {
		t.Fatal(err)
	}
	ownPath := "bill/" + own + "/" + uuid.NewString()
	do(200, "PUT", clerk, book, ownPath, "image/jpeg", photo)
	do(204, "DELETE", clerk, book, ownPath, "", nil)
	role := uuid.NewString()
	exec(`INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions,own_entries_only,hide_totals)
	  VALUES($1,$2,'Limited','clerk',ARRAY['entry.create'],true,true)`, role, book)
	exec(`UPDATE vault_members SET custom_role_id=$3 WHERE vault_id=$1 AND account_id=$2`, book, clerk, role)
	do(404, "GET", clerk, book, path, "image/jpeg", nil)
	exec(`UPDATE vault_members SET can_access_transactions=false WHERE vault_id=$1 AND account_id=$2`, book, viewer)
	do(404, "GET", viewer, book, path, "image/jpeg", nil)

	sale.BaseRevision, sale.MutationID, sale.Note = row.Revision, uuid.NewString(), "Updated"
	row = putBill(t, f, id, sale, nil, 200, "")
	if !bytes.Equal(do(200, "GET", owner, book, path, "image/jpeg", nil), photo) {
		t.Fatal("bill edit lost the file")
	}
	sale.BaseRevision, sale.MutationID, sale.Deleted = row.Revision, uuid.NewString(), true
	putBill(t, f, id, sale, nil, 200, "")
	do(404, "GET", owner, book, path, "image/jpeg", nil)
	var count int
	if err := f.pool.QueryRow(ctx, `SELECT COUNT(*) FROM tally_attachments WHERE vault_id=$1 AND (media IS NOT NULL OR object_key IS NOT NULL)`, book).Scan(&count); err != nil || count != 0 {
		t.Fatalf("deleted bill retained bytes: %d %v", count, err)
	}
	if got := index(clerk, otherBook); len(got.Attachments) != 1 {
		t.Fatal("deleting a bill removed another book's file")
	}
}

func TestBillBookAttachmentsStayWithSaleWhenPaid(t *testing.T) {
	f := newM2Fixture(t)
	do := attachmentHTTP(t, f)
	setGold(t, f, f.ownerAcct, true)
	person := transferContacts(t, f, f.ownerAcct)[0]
	requireAccepted(t, f.pushAs(t, f.ownerAcct, person), 1)
	in := linkedSale(person)
	id, debt, file := uuid.NewString(), in.Bill.EntryID, uuid.NewString()
	create := billEvent(t, f, in, EventEntryCreated, debt)
	row := putBill(t, f, id, in, &create, 200, "")
	path := "bill/" + id + "/" + file
	do(200, "PUT", f.ownerAcct, f.vaultID, path, "image/jpeg", attachmentJPEG(t))
	do(404, "GET", f.ownerAcct, f.vaultID, "private/"+debt+"/"+file, "image/jpeg", nil)
	in.BaseRevision, in.MutationID = row.Revision, uuid.NewString()
	in.Bill.PaidMinor, in.Bill.EntryID = in.AmountMinor, ""
	paid := billEvent(t, f, in, EventEntryDeleted, debt)
	putBill(t, f, id, in, &paid, 200, "")
	setGold(t, f, f.ownerAcct, false)
	do(200, "GET", f.ownerAcct, f.vaultID, path, "image/jpeg", nil)
	do(204, "DELETE", f.ownerAcct, f.vaultID, path, "", nil)
}
