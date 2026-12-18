package sync

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/mediastore"
	"github.com/matee/kaata-backend/internal/shared"
)

type testMediaStore struct {
	files             map[string][]byte
	gets, puts        int
	putErr, deleteErr error
	onPut             func()
	onHead            func()
}

func newTestMediaStore() *testMediaStore {
	return &testMediaStore{files: make(map[string][]byte)}
}

func (m *testMediaStore) Put(_ context.Context, key string, data []byte, contentType string) error {
	m.puts++
	if errors.Is(m.putErr, mediastore.ErrAlreadyExists) || m.files[key] != nil {
		return mediastore.ErrAlreadyExists
	}
	m.files[key] = bytes.Clone(data)
	if m.onPut != nil {
		m.onPut()
	}
	return m.putErr // Can simulate an ambiguous failure after the write.
}

func (m *testMediaStore) Get(_ context.Context, key string, max int64) ([]byte, error) {
	m.gets++
	if m.files[key] == nil {
		return nil, mediastore.ErrNotFound
	}
	return bytes.Clone(m.files[key]), nil // Size is deliberately unchecked.
}

func (m *testMediaStore) Head(_ context.Context, key string, size int64, digest []byte) error {
	if m.onHead != nil {
		m.onHead()
	}
	sum := sha256.Sum256(m.files[key])
	if int64(len(m.files[key])) != size || !bytes.Equal(sum[:], digest) {
		return mediastore.ErrNotFound
	}
	return nil
}

func (m *testMediaStore) Delete(_ context.Context, key string) error {
	if m.deleteErr != nil {
		return m.deleteErr
	}
	delete(m.files, key)
	return nil
}

func TestRequireObjectMedia(t *testing.T) {
	f := newM2Fixture(t)
	ctx, do := t.Context(), attachmentHTTP(t, f)
	owner, book := f.ownerAcct, f.vaultID
	setGold(t, f, owner, true)
	id := uuid.NewString()
	sale := billSale()
	sale.Bill.PaidMinor = sale.AmountMinor
	putBill(t, f, id, sale, nil, 200, "")
	prefix, photo := "bill/"+id+"/", attachmentJPEG(t)
	legacy := prefix + uuid.NewString()
	do(200, "PUT", owner, book, legacy, "image/jpeg", photo)

	f.svc.RequireObjectMedia()
	key := uuid.NewString()
	path := prefix + key
	// The HTTP gate runs before reading or decoding even an oversized file.
	do(503, "PUT", owner, book, path, "image/jpeg", make([]byte, maxTallyFile+1))
	do(503, "PUT", owner, book, path, "image/jpeg", photo)
	req := mediaRequest{account: owner, device: f.anchorDeviceID, vault: book, method: "PUT", id: key,
		target: tallyRef{"bill", id}, ids: attachmentQuery{Bills: []string{id}}, contentType: "image/jpeg", data: photo}
	if _, err := f.svc.tallyMedia(ctx, &req); !errors.Is(err, shared.ErrMediaUnavailable) {
		t.Fatal("service bypassed required object store", err)
	}
	do(404, "GET", owner, book, path, "image/jpeg", nil)
	if got := do(200, "GET", owner, book, legacy, "image/jpeg", nil); !bytes.Equal(got, photo) {
		t.Fatal("cutover prevented a historical file read")
	}
	do(204, "DELETE", owner, book, legacy, "", nil)
	store := newTestMediaStore()
	store.putErr = errors.New("unavailable")
	f.svc.SetMediaStore(store)
	do(503, "PUT", owner, book, path, "image/jpeg", photo)
	do(404, "GET", owner, book, path, "image/jpeg", nil)
	store.putErr = nil
	do(200, "PUT", owner, book, path, "image/jpeg", photo)
	var inline, objects int
	if err := f.pool.QueryRow(ctx, `SELECT count(media),count(object_key) FROM tally_attachments WHERE vault_id=$1`, book).Scan(&inline, &objects); err != nil || inline != 0 || objects != 1 {
		t.Fatal("unexpected database attachment storage", inline, objects, err)
	}
	f.svc.SetMediaStore(nil)
	do(503, "GET", owner, book, path, "image/jpeg", nil)
	do(204, "DELETE", owner, book, path, "", nil)
	do(404, "GET", owner, book, path, "image/jpeg", nil)
}

func TestMediaObjectLifecycle(t *testing.T) {
	f := newM2Fixture(t)
	ctx, do := t.Context(), attachmentHTTP(t, f)
	owner, book := f.ownerAcct, f.vaultID
	setGold(t, f, owner, true)
	id := uuid.NewString()
	sale := billSale()
	sale.Bill.PaidMinor = sale.AmountMinor
	putBill(t, f, id, sale, nil, 200, "")
	prefix := "bill/" + id + "/"
	legacy := prefix + uuid.NewString()
	photo := attachmentJPEG(t)
	do(200, "PUT", owner, book, legacy, "image/jpeg", photo)
	store := newTestMediaStore()
	f.svc.SetMediaStore(store)
	do(200, "PUT", owner, book, legacy, "image/jpeg", photo)
	if !bytes.Equal(do(200, "GET", owner, book, legacy, "image/jpeg", nil), photo) || store.gets+store.puts != 0 {
		t.Fatal("old media should stay in PostgreSQL")
	}
	file, pdf := uuid.NewString(), attachmentPDF()
	path := prefix + file
	for range 2 {
		if got := do(200, "PUT", owner, book, path, "application/pdf", pdf); bytes.Contains(got, []byte("v1/")) {
			t.Fatal("private object key exposed on upload")
		}
	}
	other := bytes.Replace(pdf, []byte("100 100"), []byte("200 200"), 1)
	do(409, "PUT", owner, book, path, "application/pdf", other)
	var key string
	var hash []byte
	if err := f.pool.QueryRow(ctx, `SELECT a.object_key,o.sha256 FROM tally_attachments a
		JOIN media_objects o USING(object_key) WHERE a.id=$1 AND a.media IS NULL AND a.pending_until IS NULL
		AND o.activated_at IS NOT NULL AND o.retired_at IS NULL AND a.byte_size=o.byte_size`, file).Scan(&key, &hash); err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(pdf)
	if store.puts != 1 || !bytes.Equal(hash, sum[:]) || !strings.HasPrefix(key, "v1/") || strings.Contains(key, file) {
		t.Fatal("retry duplicated bytes or invalid metadata")
	}
	reads := store.gets
	outsider := f.seedAccount(t, "outsider@example.test")
	do(403, "GET", outsider, book, path, "application/pdf", nil)
	do(404, "GET", owner, book, "private/"+id+"/"+file, "application/pdf", nil)
	if store.gets != reads {
		t.Fatal("unauthorized object read")
	}
	if !bytes.Equal(do(200, "GET", owner, book, path, "application/pdf", nil), pdf) {
		t.Fatal("wrong stored PDF")
	}
	for _, broken := range [][]byte{nil, pdf[:len(pdf)-1], other, append(bytes.Clone(pdf), 1)} {
		store.files[key] = broken
		// A successful retry tells the client it can discard its local file.
		// The database hash alone cannot prove the bucket still has it.
		do(503, "PUT", owner, book, path, "application/pdf", pdf)
		if raw := do(503, "GET", owner, book, path, "application/pdf", nil); bytes.Contains(raw, []byte(key)) || bytes.Contains(raw, []byte("%PDF")) {
			t.Fatal("bad bytes or object key returned to client")
		}
	}
	store.files[key] = pdf
	do(200, "PUT", owner, book, path, "application/pdf", pdf)
	if store.puts != 1 {
		t.Fatal("retry rewrote an immutable object")
	}
	f.svc.SetMediaStore(nil)
	do(503, "GET", owner, book, path, "application/pdf", nil)
	do(200, "GET", owner, book, legacy, "image/jpeg", nil)
	f.svc.SetMediaStore(store)
	do(204, "DELETE", owner, book, path, "", nil)
	do(409, "PUT", owner, book, path, "application/pdf", pdf)
	do(404, "GET", owner, book, path, "application/pdf", nil)
	if n, err := f.svc.CollectRetiredMedia(ctx, 10); n != 0 || err != nil || len(store.files) != 1 {
		t.Fatal("removal did not preserve recovery window", n, err)
	}
	if _, err := f.pool.Exec(ctx, `UPDATE media_objects SET retired_at=now()-interval '36 days' WHERE retired_at IS NOT NULL`); err != nil {
		t.Fatal(err)
	}
	store.deleteErr = errors.New("offline")
	if n, err := f.svc.CollectRetiredMedia(ctx, 10); n != 0 || err == nil || len(store.files) != 1 {
		t.Fatal("failed delete must stay queued", n, err)
	}
	store.deleteErr = nil
	if n, err := f.svc.CollectRetiredMedia(ctx, 10); n != 1 || err != nil || len(store.files) != 0 {
		t.Fatal("retired object not collected", n, err)
	}
}

func TestMediaObjectUploadRaces(t *testing.T) {
	f := newM2Fixture(t)
	ctx, do := t.Context(), attachmentHTTP(t, f)
	owner, book := f.ownerAcct, f.vaultID
	setGold(t, f, owner, true)
	id := uuid.NewString()
	sale := billSale()
	sale.Bill.PaidMinor = sale.AmountMinor
	putBill(t, f, id, sale, nil, 200, "")
	prefix, voice := "bill/"+id+"/", attachmentWebM()
	path := prefix + uuid.NewString()
	store := newTestMediaStore()
	f.svc.SetMediaStore(store)
	upload := func(status int, path string) {
		t.Helper()
		do(status, "PUT", owner, book, path, "audio/webm", voice)
	}
	store.onPut = func() {
		// The client can delete a known UUID even during an upload. A
		// reservation must not show up in the index, but uses the voice slot.
		do(404, "GET", owner, book, path, "audio/webm", nil)
		index := do(200, "POST", owner, book, "query", "application/json", []byte(`{"bill_ids":["`+id+`"]}`))
		if bytes.Contains(index, []byte("audio/webm")) {
			t.Fatal("pending upload visible")
		}
		upload(503, path)
		upload(409, prefix+uuid.NewString())
		do(204, "DELETE", owner, book, path, "", nil)
	}
	upload(409, path)
	store.onPut = nil
	upload(409, path)
	do(404, "GET", owner, book, path, "audio/webm", nil)

	path = prefix + uuid.NewString()
	store.onPut = func() { setGold(t, f, owner, false) }
	upload(403, path)
	do(404, "GET", owner, book, path, "audio/webm", nil)
	setGold(t, f, owner, true)
	store.onPut = func() {
		if _, err := f.pool.Exec(ctx, `UPDATE tally_attachments SET pending_until=now()-interval '1 minute' WHERE pending_until IS NOT NULL`); err != nil {
			t.Fatal(err)
		}
		if n, err := f.svc.CollectRetiredMedia(ctx, 10); err != nil || n != 0 {
			t.Fatal("stalled reservation cleanup", n, err)
		}
	}
	upload(409, path)
	store.onPut = nil
	store.putErr = mediastore.ErrAlreadyExists
	upload(503, path)
	store.putErr = errors.New("lost response")
	upload(503, path)
	do(404, "GET", owner, book, path, "audio/webm", nil)
	store.putErr = nil
	upload(200, path)
	if _, err := f.pool.Exec(ctx, `UPDATE media_objects SET retired_at=retired_at-interval '36 days' WHERE retired_at IS NOT NULL`); err != nil {
		t.Fatal(err)
	}
	var uncertain string
	if err := f.pool.QueryRow(ctx, `SELECT object_key FROM media_objects WHERE activated_at IS NULL
		AND retired_at IS NOT NULL ORDER BY retired_at LIMIT 1`).Scan(&uncertain); err != nil {
		t.Fatal(err)
	}
	store.files[uncertain][0] ^= 1
	if n, err := f.svc.CollectRetiredMedia(ctx, 10); n != 3 || err == nil || len(store.files) != 2 {
		t.Fatal("an unverified object must be preserved without blocking the batch", n, err, len(store.files))
	}
	store.files[uncertain][0] ^= 1
	if n, err := f.svc.CollectRetiredMedia(ctx, 10); n != 1 || err != nil || len(store.files) != 1 {
		t.Fatal("unexpected abandoned objects, collision or live object collected", n, err, len(store.files))
	}
	if !bytes.Equal(do(200, "GET", owner, book, path, "audio/webm", nil), voice) {
		t.Fatal("retry lost original voice note")
	}
}
