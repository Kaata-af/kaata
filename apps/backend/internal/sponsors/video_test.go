package sponsors

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"

	"github.com/matee/kaata-backend/internal/testutil"
)

func TestSponsorVideoUploadLimit(t *testing.T) {
	req := httptest.NewRequest("POST", "/v1/admin/sponsor-videos", nil)
	req.ContentLength = maxUploadBytes + 1
	w := httptest.NewRecorder()
	NewHandler(nil).UploadSponsorVideo(w, req)
	if w.Code != 413 {
		t.Fatalf("oversized upload returned %d", w.Code)
	}
}

func TestSponsorVideoRanges(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	h := NewHandler(pool)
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
		if digest, err := h.storeSponsorVideo(t.Context(), path); err != nil || digest != hash {
			t.Fatalf("store returned %q, %v", digest, err)
		}
	}
	router := chi.NewRouter()
	router.Get(sponsorVideoPath+"{filename}", h.ServeSponsorVideo)
	router.Head(sponsorVideoPath+"{filename}", h.ServeSponsorVideo)
	request := func(method, name, span, etag string, status int) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, sponsorVideoPath+name, nil)
		req.Header.Set("Range", span)
		req.Header.Set("If-None-Match", etag)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("%s %s returned %d, want %d", method, span, w.Code, status)
		}
		return w
	}
	name := hash + ".mp4"
	head := request("HEAD", name, "", "", 200)
	if head.Body.Len() != 0 || head.Header().Get("Content-Length") != strconv.Itoa(len(data)) ||
		head.Header().Get("Content-Type") != "video/mp4" || head.Header().Get("Accept-Ranges") != "bytes" ||
		head.Header().Get("X-Content-Type-Options") != "nosniff" || !strings.Contains(head.Header().Get("Cache-Control"), "immutable") {
		t.Fatalf("unexpected headers %v", head.Header())
	}
	request("GET", name, "", head.Header().Get("ETag"), 304)
	if !bytes.Equal(request("GET", name, "", "", 200).Body.Bytes(), data) {
		t.Fatal("incorrect full clip")
	}
	span := fmt.Sprintf("bytes=%d-%d", videoChunkSize-2, videoChunkSize+2)
	cross := request("GET", name, span, "", 206)
	if cross.Header().Get("Content-Range") != fmt.Sprintf("bytes %d-%d/%d", videoChunkSize-2, videoChunkSize+2, len(data)) ||
		!bytes.Equal(cross.Body.Bytes(), data[videoChunkSize-2:videoChunkSize+3]) {
		t.Fatal("incorrect cross-chunk seek")
	}
	if !bytes.Equal(request("GET", name, "bytes=-11", "", 206).Body.Bytes(), data[len(data)-11:]) {
		t.Fatal("incorrect suffix seek")
	}
	request("GET", name, "bytes=9000000-", "", 416)
	request("GET", name, "bytes=0-99,100-199", "", 416)
	request("GET", hash, "", "", 404)
	request("GET", strings.ToUpper(hash)+".mp4", "", "", 404)
	request("HEAD", strings.Repeat("0", 64)+".mp4", "", "", 404)
}

func postVideo(t *testing.T, h *Handler, field string, data []byte, status int) string {
	t.Helper()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	part, err := form.CreateFormFile(field, "clip.mp4")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(data); err != nil {
		t.Fatal(err)
	}
	if err := form.Close(); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest("POST", "/v1/admin/sponsor-videos", &body)
	req.Header.Set("Content-Type", form.FormDataContentType())
	w := httptest.NewRecorder()
	h.UploadSponsorVideo(w, req)
	if w.Code != status {
		t.Fatalf("upload returned %d, want %d: %s", w.Code, status, w.Body)
	}
	if status != 201 {
		return ""
	}
	var result struct {
		URL string `json:"video_url"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	hash, ok := sponsorVideoDigest(result.URL)
	if !ok {
		t.Fatalf("bad public URL %q", result.URL)
	}
	return hash
}

func TestSponsorVideoUpload(t *testing.T) {
	for _, name := range []string{"ffmpeg", "ffprobe"} {
		if _, err := exec.LookPath(name); err != nil {
			t.Skipf("%s required for MP4 upload tests", name)
		}
	}
	pool := testutil.ConnectTestDB(t)
	h := NewHandler(pool)
	clip := func(codec, audio string, seconds int) []byte {
		t.Helper()
		path := filepath.Join(t.TempDir(), "original.mp4")
		args := []string{"-v", "error", "-f", "lavfi", "-i", "testsrc2=size=128x192:rate=2"}
		if audio != "" {
			args = append(args, "-f", "lavfi", "-i", "sine=frequency=440", "-c:a", audio)
		}
		args = append(args, "-c:v", codec, "-t", strconv.Itoa(seconds), "-metadata", "title=remove-this", path)
		if out, err := exec.CommandContext(t.Context(), "ffmpeg", args...).CombinedOutput(); err != nil {
			t.Fatalf("generate clip: %s, %v", out, err)
		}
		data, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	postVideo(t, h, "image", []byte("bad form"), 400)
	postVideo(t, h, "video", nil, 400)
	postVideo(t, h, "video", []byte("not a video"), 400)
	postVideo(t, h, "video", clip("mpeg4", "aac", 1), 400)
	postVideo(t, h, "video", clip("libx264", "alac", 1), 400)
	postVideo(t, h, "video", clip("libx264", "", 181), 400)
	postVideo(t, h, "video", clip("libx264", "", 180), 201)
	original := clip("libx264", "aac", 2)
	hash := postVideo(t, h, "video", original, 201)
	if postVideo(t, h, "video", original, 201) != hash {
		t.Fatal("repeated upload generated another ID")
	}
	var normalized []byte
	if err := pool.QueryRow(t.Context(), "SELECT data FROM sponsor_video_chunks WHERE digest=$1 AND chunk_no=0", hash).Scan(&normalized); err != nil {
		t.Fatal(err)
	}
	moov, mdat := bytes.Index(normalized, []byte("moov")), bytes.Index(normalized, []byte("mdat"))
	if moov < 0 || moov >= mdat || bytes.Contains(normalized, []byte("remove-this")) ||
		!bytes.Contains(normalized, []byte("mp4a")) || !bytes.Contains(normalized, []byte("avc1")) {
		t.Fatal("expected fast-start H.264 and AAC with metadata removed")
	}
}
