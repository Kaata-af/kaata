package sync

import (
	"bytes"
	"encoding/json"
	"errors"
	"image"
	"image/jpeg"
	"testing"

	"github.com/google/uuid"
)

func TestProductPhoto(t *testing.T) {
	t.Run("inline", func(t *testing.T) { testProductPhoto(t, false) })
	t.Run("objects", func(t *testing.T) { testProductPhoto(t, true) })
}

func testProductPhoto(t *testing.T, objects bool) {
	f := newM2Fixture(t)
	ctx, do := t.Context(), attachmentHTTP(t, f)
	owner, book, id := f.ownerAcct, f.vaultID, uuid.NewString()
	editor := f.seedAccount(t, "editor@example.test")
	viewer := f.seedAccount(t, "viewer@example.test")
	clerk := f.seedAccount(t, "clerk@example.test")
	store := newTestMediaStore()
	if objects {
		f.svc.SetMediaStore(store)
		f.svc.RequireObjectMedia()
	}
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at,inventory_access) VALUES
 ($1,$2,'editor',$5,NOW(),'manage'),($1,$3,'viewer',$5,NOW(),NULL),($1,$4,'clerk',$5,NOW(),'use')`,
		book, editor, viewer, clerk, owner)
	for _, actor := range []string{owner, editor, clerk} {
		setGold(t, f, actor, true)
	}
	product := sampleProduct()
	save := func(vault, actor string) inventoryRecord {
		t.Helper()
		result, err := f.svc.inventory(ctx, vault, actor, uuid.NewString(), "product", id, 0, &product)
		if err != nil {
			t.Fatal(err)
		}
		return result.(inventoryRecord)
	}
	photo, first, second := attachmentJPEG(t), uuid.NewString(), uuid.NewString()
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, image.NewGray(image.Rect(0, 0, 3, 3)), nil); err != nil {
		t.Fatal(err)
	}
	replacement := buf.Bytes()
	const jpg = "image/jpeg"
	prefix := "product/" + id + "/"
	path := prefix + first
	query, _ := json.Marshal(attachmentQuery{Products: []string{id, uuid.NewString()}})
	index := func(actor, vault string, data []byte) attachmentIndex {
		t.Helper()
		raw := do(200, "POST", actor, vault, "query", "application/json", data)
		var result attachmentIndex
		if err := json.Unmarshal(raw, &result); err != nil || result.WritableProductIDs == nil {
			t.Fatalf("bad product index %s: %v", raw, err)
		}
		return result
	}
	expect := func(fileID string) {
		t.Helper()
		got := index(owner, book, query)
		if len(got.Attachments) != 1 || len(got.WritableProductIDs) != 1 || got.WritableProductIDs[0] != id {
			t.Fatalf("wrong product results %+v", got)
		}
		item := got.Attachments[0]
		if item.Scope != "product" || item.EntryID != id || item.ID != fileID || !item.CanDelete ||
			item.ContentType != jpg || item.Kind != "image" {
			t.Fatalf("bad product metadata %+v", item)
		}
	}
	do(401, "PUT", "", book, path, jpg, photo)
	do(404, "PUT", owner, book, path, jpg, photo)
	saved := save(book, owner)
	badBatch, _ := json.Marshal(attachmentQuery{Products: []string{id}, BillReview: true})
	do(400, "POST", owner, book, "query", "application/json", badBatch)
	oversize := make([]string, maxAttachmentBatch+1)
	for i := range oversize {
		oversize[i] = id
	}
	badBatch, _ = json.Marshal(attachmentQuery{Products: oversize})
	do(400, "POST", owner, book, "query", "application/json", badBatch)
	do(415, "PUT", owner, book, path, "application/pdf", attachmentPDF())
	do(415, "PUT", owner, book, path, "audio/webm", attachmentWebM())
	do(415, "PUT", owner, book, path, jpg, photo[:len(photo)/2])
	do(200, "PUT", owner, book, path, jpg, photo)
	do(200, "PUT", owner, book, path, jpg, photo)
	do(409, "PUT", owner, book, path, jpg, replacement)
	expect(first)
	do(403, "GET", viewer, book, path, jpg, nil)
	do(403, "POST", viewer, book, "query", "application/json", query)
	// An explicit reader can see a saved image in the book without Gold.
	exec(`UPDATE vault_members SET inventory_access='view' WHERE vault_id=$1 AND account_id=$2`, book, viewer)
	for _, actor := range []string{viewer, clerk} {
		got := index(actor, book, query)
		if len(got.WritableProductIDs) != 0 || len(got.Attachments) != 1 || got.Attachments[0].CanDelete {
			t.Fatalf("read-only inventory seat got write access %+v", got)
		}
		if !bytes.Equal(do(200, "GET", actor, book, path, jpg, nil), photo) {
			t.Fatal("inventory photo unavailable without a transaction grant")
		}
		do(403, "PUT", actor, book, prefix+uuid.NewString(), jpg, photo)
		do(403, "DELETE", actor, book, path, "", nil)
	}
	role := uuid.NewString()
	exec(`INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions,own_entries_only,hide_totals)
 VALUES($1,$2,'Limited','clerk',ARRAY['entry.create'],true,true)`, role, book)
	exec(`UPDATE vault_members SET custom_role_id=$3 WHERE vault_id=$1 AND account_id=$2`, book, clerk, role)
	do(403, "GET", clerk, book, path, jpg, nil)
	do(403, "POST", clerk, book, "query", "application/json", query)

	// IDs for both the product and the creating mutation are book-scoped.
	other := uuid.NewString()
	exec(`INSERT INTO vaults(vault_id,owner_account_id,name,currency) VALUES($1,$2,'Other','AFN')`, other, clerk)
	exec(`INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at)
 VALUES($1,$2,'owner',$2,NOW())`, other, clerk)
	save(other, clerk)
	do(404, "GET", clerk, other, path, jpg, nil)
	if got := index(clerk, other, query); len(got.Attachments) != 0 {
		t.Fatal("photo crossed books")
	}
	do(200, "PUT", clerk, other, prefix+uuid.NewString(), jpg, photo)
	do(409, "PUT", clerk, other, path, jpg, photo)
	if got := index(clerk, other, query); len(got.Attachments) != 1 {
		t.Fatal("conflicting upload removed a photo")
	}
	for _, scope := range []string{"private", "shared", "bill"} {
		do(404, "GET", owner, book, scope+"/"+id+"/"+first, jpg, nil)
	}
	others, _ := json.Marshal(attachmentQuery{Private: []string{id}, Shared: []string{id}, Bills: []string{id}})
	if len(index(owner, book, others).Attachments) != 0 {
		t.Fatal("product leaked through another scope")
	}

	// The current revision can change independently of the photo.
	product.Name, product.BaseRevision, product.MutationID = "Rice sack", saved.Revision, uuid.NewString()
	save(book, owner)
	expect(first)
	if objects {
		store.putErr = errors.New("lost PUT response")
		do(503, "PUT", editor, book, prefix+second, jpg, replacement)
		store.putErr = nil
		expect(first)
		store.onPut = func() { setGold(t, f, editor, false) }
		do(403, "PUT", editor, book, prefix+second, jpg, replacement)
		setGold(t, f, editor, true)
		expect(first)
		store.onPut = func() {
			exec(`UPDATE vault_members SET inventory_access='view' WHERE vault_id=$1 AND account_id=$2`, book, editor)
		}
		do(403, "PUT", editor, book, prefix+second, jpg, replacement)
		exec(`UPDATE vault_members SET inventory_access='manage' WHERE vault_id=$1 AND account_id=$2`, book, editor)
		expect(first)
		store.onPut = func() {
			expect(first)
			do(404, "GET", owner, book, prefix+second, jpg, nil)
			do(503, "PUT", owner, book, prefix+uuid.NewString(), jpg, photo)
		}
	}
	do(200, "PUT", editor, book, prefix+second, jpg, replacement)
	store.onPut = nil
	expect(second)
	setGold(t, f, owner, false)
	got := index(owner, book, query)
	if len(got.Attachments) != 1 || got.Attachments[0].CanDelete || len(got.WritableProductIDs) != 0 {
		t.Fatalf("expired owner should keep read-only photo access %+v", got)
	}
	do(200, "GET", owner, book, prefix+second, jpg, nil)
	do(403, "DELETE", owner, book, prefix+second, "", nil)
	setGold(t, f, owner, true)
	do(404, "GET", owner, book, path, jpg, nil)
	do(409, "PUT", owner, book, path, jpg, photo)
	do(204, "DELETE", owner, book, path, "", nil)
	if !bytes.Equal(do(200, "GET", owner, book, prefix+second, jpg, nil), replacement) {
		t.Fatal("stale request overwrote the replacement")
	}
	for range 2 {
		do(204, "DELETE", owner, book, prefix+second, "", nil)
	}
	do(409, "PUT", editor, book, prefix+second, jpg, replacement)
	if len(index(owner, book, query).Attachments) != 0 {
		t.Fatal("removed product photo reappeared")
	}
	var live int
	if err := f.pool.QueryRow(ctx, `SELECT COUNT(*) FROM tally_attachments
 WHERE vault_id=$1 AND (media IS NOT NULL OR object_key IS NOT NULL)`, book).Scan(&live); err != nil || live != 0 {
		t.Fatal("unexpected live photo data", live, err)
	}
}
