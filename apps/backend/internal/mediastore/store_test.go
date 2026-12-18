package mediastore

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const (
	testKey     = "v1/01234567-89ab-4cde-8fab-0123456789ab"
	testAccount = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	testKeyID   = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	testSecret  = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
)

func configure(t *testing.T) {
	t.Helper()
	t.Setenv("KAATA_MEDIA_R2_ACCOUNT_ID", testAccount)
	t.Setenv("KAATA_MEDIA_R2_BUCKET", "test-media")
	t.Setenv("KAATA_MEDIA_R2_ACCESS_KEY_ID", testKeyID)
	t.Setenv("KAATA_MEDIA_R2_SECRET_ACCESS_KEY", testSecret)
	t.Setenv("KAATA_MEDIA_R2_SECRET_ACCESS_KEY_FILE", "")
}

func TestFromEnv(t *testing.T) {
	for _, field := range []string{"ACCOUNT_ID", "BUCKET", "ACCESS_KEY_ID", "SECRET_ACCESS_KEY", "SECRET_ACCESS_KEY_FILE"} {
		t.Setenv("KAATA_MEDIA_R2_"+field, "")
	}
	t.Setenv("AWS_ACCESS_KEY_ID", testKeyID)
	t.Setenv("AWS_SECRET_ACCESS_KEY", testSecret)
	if store, err := FromEnv(); err != nil || store != nil {
		t.Fatal("ambient credentials enabled the store")
	}
	for field, invalid := range map[string][]string{
		"ACCOUNT_ID":        {"", " ", "https://other.invalid", testAccount + ".invalid", testAccount + "@other.invalid", strings.Repeat("z", 32)},
		"BUCKET":            {"", "ab", "-ab", "aa-", "a.b", "a/b", "ABC", "a?b", strings.Repeat("a", 64)},
		"ACCESS_KEY_ID":     {"", "short", testKeyID + "\r\n"},
		"SECRET_ACCESS_KEY": {"", " ", testSecret + " "},
	} {
		for _, value := range invalid {
			configure(t)
			t.Setenv("KAATA_MEDIA_R2_"+field, value)
			store, err := FromEnv()
			if err == nil || store != nil || strings.Contains(err.Error(), testKeyID) || strings.Contains(err.Error(), testSecret) {
				t.Fatalf("invalid %s was accepted or exposed secrets", field)
			}
		}
	}
}

func TestDockerSecret(t *testing.T) {
	configure(t)
	dir := t.TempDir()
	path := filepath.Join(dir, "synthetic-secret")
	const fileVar = "KAATA_MEDIA_R2_SECRET_ACCESS_KEY_FILE"
	t.Setenv(fileVar, path)
	check := func(wantOK bool) {
		t.Helper()
		store, err := FromEnv()
		if (store != nil) != wantOK || (err == nil) != wantOK {
			t.Fatalf("unexpected file configuration result, expected success=%t", wantOK)
		}
		if err != nil && (strings.Contains(err.Error(), dir) || strings.Contains(err.Error(), testSecret)) {
			t.Fatal("exposed secret or file path")
		}
	}
	write := func(value string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(value), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write(testSecret)
	check(false) // A valid file and inline key must not be used together.
	t.Setenv("KAATA_MEDIA_R2_SECRET_ACCESS_KEY", "")
	for _, suffix := range []string{"", "\n", "\r\n"} {
		write(testSecret + suffix)
		check(true)
	}
	for _, value := range []string{"", "wrong", testSecret + " ", testSecret + "\n\n", testSecret + "\n" + testSecret} {
		write(value)
		check(false)
	}
	t.Setenv(fileVar, dir)
	check(false)
	t.Setenv(fileVar, filepath.Join(dir, "missing"))
	check(false)
}

// Intercept after signing, before any DNS, socket, or credentialed request.
type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func offline(t *testing.T, fn roundTrip) *r2Store {
	t.Helper()
	configure(t)
	store, err := FromEnv()
	if err != nil {
		t.Fatal(err)
	}
	s := store.(*r2Store)
	tr := s.client.Transport.(*http.Transport)
	if tr.Proxy != nil || !tr.DisableCompression || tr.TLSClientConfig.InsecureSkipVerify ||
		s.client.Timeout <= 0 || s.client.Timeout > 30*time.Second {
		t.Fatal("unsafe transport defaults")
	}
	s.client.Transport = fn
	return s
}

func response(code int, body string) *http.Response {
	return &http.Response{StatusCode: code, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body)), ContentLength: int64(len(body))}
}

func TestSignedPrivateObjectLifecycle(t *testing.T) {
	const content = "synthetic"
	sum := sha256.Sum256([]byte(content))
	digest := hex.EncodeToString(sum[:])
	var methods []string
	s := offline(t, func(r *http.Request) (*http.Response, error) {
		methods = append(methods, r.Method)
		if r.URL.String() != "https://"+testAccount+".r2.cloudflarestorage.com/test-media/"+testKey {
			t.Fatal("unexpected endpoint or query string")
		}
		auth := r.Header.Get("Authorization")
		if !strings.HasPrefix(auth, "AWS4-HMAC-SHA256 Credential="+testKeyID+"/") ||
			!strings.Contains(auth, "/auto/s3/aws4_request") || !strings.Contains(auth, "Signature=") ||
			r.Header.Get("X-Amz-Date") == "" || r.Header.Get("X-Amz-Acl") != "" {
			t.Fatal("request must be signed for R2 without ACLs")
		}
		body, err := io.ReadAll(r.Body)
		if err != nil {
			t.Fatal(err)
		}
		hash := sha256.Sum256(body)
		if r.Header.Get("X-Amz-Content-Sha256") != hex.EncodeToString(hash[:]) {
			t.Fatal("incorrect body hash")
		}
		switch r.Method {
		case http.MethodPut:
			if string(body) != content || r.ContentLength != int64(len(content)) ||
				r.Header.Get("If-None-Match") != "*" || !strings.Contains(auth, "if-none-match") ||
				r.Header.Get("Content-Type") != "image/jpeg" || r.Header.Get("Cache-Control") != "private, no-store" ||
				r.Header.Get(digestHeader) != digest || !strings.Contains(auth, "x-amz-meta-sha256") {
				t.Fatal("missing signed create-only condition or metadata")
			}
			return response(200, ""), nil
		case http.MethodHead:
			resp := response(200, "")
			resp.ContentLength = int64(len(content))
			resp.Header.Set(digestHeader, digest)
			return resp, nil
		case http.MethodGet:
			return response(200, content), nil
		case http.MethodDelete:
			return response(204, ""), nil
		default:
			t.Fatal("unsupported operation")
			return nil, nil
		}
	})
	if err := s.Put(t.Context(), testKey, []byte(content), "image/jpeg"); err != nil {
		t.Fatal(err)
	}
	if err := s.Head(t.Context(), testKey, int64(len(content)), sum[:]); err != nil {
		t.Fatal(err)
	}
	data, err := s.Get(t.Context(), testKey, int64(len(content)))
	if err != nil || string(data) != content {
		t.Fatalf("round trip failed: %v", err)
	}
	if err := s.Delete(t.Context(), testKey); err != nil {
		t.Fatal(err)
	}
	if strings.Join(methods, " ") != "PUT HEAD GET DELETE" {
		t.Fatal("unexpected request count or order")
	}
}

func TestRejectsInvalidInputLocally(t *testing.T) {
	s := offline(t, func(*http.Request) (*http.Response, error) {
		t.Fatal("invalid input reached transport")
		return nil, nil
	})
	ctx := t.Context()
	for _, key := range []string{"", "../objects", "/bucket", "v1/1234", testKey + "/..", testKey + "?acl", "v1/%2E%2E"} {
		if s.Delete(ctx, key) == nil {
			t.Fatal("unsafe key")
		}
	}
	if s.Put(ctx, testKey, nil, "image/jpeg") == nil ||
		s.Put(ctx, testKey, make([]byte, maxObjectBytes+1), "audio/mp4") == nil ||
		s.Put(ctx, testKey, []byte("x"), "text/html") == nil ||
		s.Put(ctx, testKey, []byte("x"), "image/jpeg\r\nX-Test: foo") == nil ||
		s.Head(ctx, testKey, 1, nil) == nil {
		t.Fatal("invalid upload or metadata")
	}
	for _, n := range []int64{0, -1, maxObjectBytes + 1, math.MaxInt64} {
		if _, err := s.Get(ctx, testKey, n); err == nil {
			t.Fatal("invalid read bound")
		}
	}
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	if err := s.Delete(canceled, testKey); !errors.Is(err, context.Canceled) {
		t.Fatal("lost cancellation")
	}
}

func TestNoOverwriteOrCredentialDisclosure(t *testing.T) {
	for _, status := range []int{307, 409, 412, 403, 500, 0} {
		calls := 0
		s := offline(t, func(*http.Request) (*http.Response, error) {
			calls++
			if status == 0 {
				return nil, errors.New(testSecret + testKeyID + testKey)
			}
			resp := response(status, testSecret+testKeyID+testKey)
			resp.Header.Set("Location", "https://example.invalid/")
			return resp, nil
		})
		err := s.Put(t.Context(), testKey, []byte("x"), "audio/webm")
		if calls != 1 || err == nil || errors.Is(err, ErrAlreadyExists) != (status == 409 || status == 412) {
			t.Fatalf("unexpected redirect, retry, or result for HTTP %d", status)
		}
		for _, sensitive := range []string{testSecret, testKeyID, testKey} {
			if strings.Contains(fmt.Sprintf("%#v %v", s, err), sensitive) {
				t.Fatal("sensitive data in error or formatted store")
			}
		}
	}
}

func TestReadFailuresNeverReturnPartialBytes(t *testing.T) {
	var resp *http.Response
	s := offline(t, func(*http.Request) (*http.Response, error) { return resp, nil })
	for _, c := range []struct {
		code int
		body string
		size int64
	}{{404, "error", 5}, {200, "abcd", -1}, {200, "ab", 3}, {200, "", 0}, {200, "abc", 7}, {206, "abc", 3}} {
		resp = response(c.code, c.body)
		resp.ContentLength = c.size
		if data, err := s.Get(t.Context(), testKey, 3); err == nil || data != nil || errors.Is(err, ErrNotFound) != (c.code == 404) {
			t.Fatalf("accepted missing, oversized or incomplete object for HTTP %d", c.code)
		}
	}
	resp = response(404, "")
	if err := s.Delete(t.Context(), testKey); err == nil {
		t.Fatal("unexpected missing bucket treated as successful deletion")
	}
	sum := sha256.Sum256([]byte("abc"))
	for _, header := range []string{"", strings.Repeat("0", 64), hex.EncodeToString(sum[:])} {
		resp = response(200, "")
		resp.ContentLength = 3
		resp.Header.Set(digestHeader, header)
		if header == hex.EncodeToString(sum[:]) {
			resp.ContentLength++
		}
		if err := s.Head(t.Context(), testKey, 3, sum[:]); err == nil {
			t.Fatal("accepted missing or mismatched object metadata")
		}
	}
}
