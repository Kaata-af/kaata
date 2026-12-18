package sponsors

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/matee/kaata-backend/internal/mediastore"
	"github.com/matee/kaata-backend/internal/testutil"
)

type testObjectStore struct {
	mu      sync.Mutex
	data    map[string][]byte
	gets    []string
	putErr  error
	corrupt bool
}

func (s *testObjectStore) Put(_ context.Context, key string, data []byte, mime string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	id, err := uuid.Parse(strings.TrimPrefix(key, "v1/"))
	if err != nil || id.Version() != 4 || key != "v1/"+id.String() {
		return errors.New("invalid sponsor object key")
	}
	if mime != "image/png" && mime != "image/gif" && mime != "video/mp4" {
		return errors.New("invalid sponsor object MIME")
	}
	if s.putErr != nil {
		return s.putErr
	}
	if s.data == nil {
		s.data = make(map[string][]byte)
	}
	if _, ok := s.data[key]; ok {
		return mediastore.ErrAlreadyExists
	}
	s.data[key] = bytes.Clone(data)
	return nil
}

func (s *testObjectStore) Get(_ context.Context, key string, maxBytes int64) ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.gets = append(s.gets, key)
	b := bytes.Clone(s.data[key])
	if len(b) == 0 || int64(len(b)) != maxBytes {
		return nil, mediastore.ErrNotFound
	}
	if s.corrupt {
		b[0] ^= 1
	}
	return b, nil
}

func (*testObjectStore) Delete(context.Context, string) error {
	panic("request path must not delete committed objects")
}

func TestSponsorsRequireStorage(t *testing.T) {
	h := NewHandler(nil)
	h.SetMediaStore(nil, true)
	for _, upload := range []http.HandlerFunc{h.UploadSponsorImage, h.UploadSponsorVideo} {
		w := httptest.NewRecorder()
		upload(w, httptest.NewRequest(http.MethodPost, "/", nil))
		if w.Code != 503 {
			t.Fatalf("missing storage accepted upload, status %d", w.Code)
		}
	}
}

func TestSponsorObjectImages(t *testing.T) {
	ctx := t.Context()
	pool := testutil.ConnectTestDB(t)
	h := NewHandler(pool)
	art, err := normalizeArtwork(motionFixture(t, 640, 100, 3))
	if err != nil {
		t.Fatal(err)
	}
	// Seed a legacy inline image before switching to mandatory object storage.
	legacy, err := normalizeArtwork(motionFixture(t, 480, 100, 1))
	if err != nil {
		t.Fatal(err)
	}
	old, err := h.storeArtwork(ctx, legacy)
	if err != nil {
		t.Fatal(err)
	}
	s := &testObjectStore{}
	h.SetMediaStore(s, true)
	result, err := h.storeArtwork(ctx, art)
	if err != nil {
		t.Fatal(err)
	}
	if repeat, err := h.storeArtwork(ctx, art); err != nil || repeat != result || len(s.data) != 2 {
		t.Fatalf("duplicate artwork stored: %v", err)
	}
	var active int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM sponsor_images i JOIN media_objects o USING(object_key)
		WHERE i.artwork IS NULL AND o.activated_at IS NOT NULL AND o.retired_at IS NULL
		  AND digest=encode(o.sha256,'hex')`).Scan(&active); err != nil || active != 2 {
		t.Fatalf("expected two active object-backed images, got %d, %v", active, err)
	}
	router := chi.NewRouter()
	router.Get(sponsorImagePath+"{digest}", h.ServeSponsorImage)
	serve := func(url string, status int, want []byte) {
		t.Helper()
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, url, nil))
		if w.Code != status || (want != nil && !bytes.Equal(w.Body.Bytes(), want)) {
			t.Fatalf("unexpected artwork response: %d", w.Code)
		}
	}
	serve(old.ImageURL, 200, legacy.data)
	serve(result.ImageURL, 200, art.data)
	serve(result.PosterURL, 200, art.posterPNG)
	s.corrupt = true
	serve(result.ImageURL, 503, nil)
	h.SetMediaStore(nil, true)
	serve(result.PosterURL, 503, nil)
	serve(old.ImageURL, 200, legacy.data)
}

func TestSponsorObjectVideo(t *testing.T) {
	ctx := t.Context()
	pool := testutil.ConnectTestDB(t)
	h := NewHandler(pool)
	s := &testObjectStore{}
	h.SetMediaStore(s, true)
	data := make([]byte, videoChunkSize*2+17)
	for i := range data {
		data[i] = byte(i % 251)
	}
	path := filepath.Join(t.TempDir(), "clip.mp4")
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	hash := fmt.Sprintf("%x", sha256.Sum256(data))
	for range 2 {
		if digest, err := h.storeSponsorVideo(ctx, path); err != nil || digest != hash {
			t.Fatalf("unexpected video digest: %v", err)
		}
	}
	var active int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM sponsor_video_chunks c JOIN media_objects o USING(object_key)
		WHERE c.data IS NULL AND o.activated_at IS NOT NULL AND o.retired_at IS NULL`).Scan(&active); err != nil || active != 3 || len(s.data) != 3 {
		t.Fatalf("expected three active chunk objects, got %d, %v", active, err)
	}
	router := chi.NewRouter()
	router.Get(sponsorVideoPath+"{filename}", h.ServeSponsorVideo)
	router.Head(sponsorVideoPath+"{filename}", h.ServeSponsorVideo)
	serve := func(method, span string, status, expectedGets int, want []byte) {
		t.Helper()
		s.gets = nil
		r := httptest.NewRequest(method, sponsorVideoPath+hash+".mp4", nil)
		r.Header.Set("Range", span)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		if w.Code != status || len(s.gets) != expectedGets || (want != nil && !bytes.Equal(w.Body.Bytes(), want)) {
			t.Fatalf("video %q status %d, %d objects fetched, %d bytes", span, w.Code, len(s.gets), w.Body.Len())
		}
	}
	serve("HEAD", "", 200, 0, []byte{})
	serve("GET", "", 200, 3, data)
	serve("GET", "bytes=-11", 206, 1, data[len(data)-11:])
	serve("GET", fmt.Sprintf("bytes=%d-%d", videoChunkSize-2, videoChunkSize+2), 206, 2, data[videoChunkSize-2:videoChunkSize+3])
	s.corrupt = true
	serve("GET", "bytes=-11", 503, 1, nil)
	if _, err := pool.Exec(ctx, `DELETE FROM sponsor_videos WHERE digest=$1`, hash); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM media_objects WHERE retired_at IS NULL`).Scan(&active); err != nil || active != 0 {
		t.Fatalf("unreferenced chunks not retired: %d, %v", active, err)
	}
}

func TestSponsorUploadFailureDoesNotPublish(t *testing.T) {
	ctx := t.Context()
	pool := testutil.ConnectTestDB(t)
	h := NewHandler(pool)
	s := &testObjectStore{putErr: mediastore.ErrAlreadyExists}
	h.SetMediaStore(s, true)
	art, err := normalizeArtwork(motionFixture(t, 640, 100, 3))
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []int{0, 1} {
		if _, err := h.storeArtwork(ctx, art); err == nil {
			t.Fatal("provider failure acknowledged")
		}
		var published, queued int
		if err := pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM sponsor_images),
			(SELECT count(*) FROM media_objects WHERE retired_at IS NOT NULL)`).Scan(&published, &queued); err != nil || published != 0 || queued != want {
			t.Fatalf("published=%d, queued=%d, err=%v", published, queued, err)
		}
		s.putErr = context.DeadlineExceeded
	}
}
