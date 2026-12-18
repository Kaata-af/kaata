// Package mediastore stores private attachment bytes. Callers own authorization,
// immutable key allocation, content validation and the durable metadata.
package mediastore

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"regexp"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/aws/signer/v4"
)

type Store interface {
	Put(ctx context.Context, key string, data []byte, contentType string) error
	Get(ctx context.Context, key string, maxBytes int64) ([]byte, error)
	Delete(ctx context.Context, key string) error
}

const maxObjectBytes = 4 << 20
const digestHeader = "X-Amz-Meta-Sha256"

var (
	// ErrAlreadyExists means the caller must not take ownership or clean up this key.
	ErrAlreadyExists = errors.New("media object key already in use")
	ErrNotFound      = errors.New("media object not found")
	errConfig        = errors.New("incomplete or invalid KAATA_MEDIA_R2 configuration")
	errInvalid       = errors.New("invalid media object request")
	errUnavailable   = errors.New("media object store unavailable")

	idPattern     = regexp.MustCompile(`^[a-fA-F0-9]{32}$`)
	secretPattern = regexp.MustCompile(`^[a-fA-F0-9]{64}$`)
	bucketPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$`)
	keyPattern    = regexp.MustCompile(`^v1/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$`)
)

type r2Store struct {
	baseURL string
	client  *http.Client
	sign    func(*http.Request, string) error
}

// FromEnv selects private R2 storage only when all four static credentials and
// identifiers are configured. It does no network I/O or ambient AWS discovery.
func FromEnv() (Store, error) {
	account := os.Getenv("KAATA_MEDIA_R2_ACCOUNT_ID")
	bucket := os.Getenv("KAATA_MEDIA_R2_BUCKET")
	keyID := os.Getenv("KAATA_MEDIA_R2_ACCESS_KEY_ID")
	secret := os.Getenv("KAATA_MEDIA_R2_SECRET_ACCESS_KEY")
	file := os.Getenv("KAATA_MEDIA_R2_SECRET_ACCESS_KEY_FILE")
	if account == "" && bucket == "" && keyID == "" && secret == "" && file == "" {
		return nil, nil
	}
	if secret != "" && file != "" {
		return nil, errConfig
	}
	if file != "" {
		secret = readSecret(file)
	}
	return newR2(account, bucket, keyID, secret)
}

func newR2(account, bucket, keyID, secret string) (Store, error) {
	if !idPattern.MatchString(account) || !bucketPattern.MatchString(bucket) ||
		!idPattern.MatchString(keyID) || !secretPattern.MatchString(secret) {
		return nil, errConfig
	}

	// The endpoint is never taken from a URL, client input, proxy or redirect.
	// The signing closure also keeps key material out of formatted store values.
	creds := aws.Credentials{AccessKeyID: keyID, SecretAccessKey: secret}
	signer := v4.NewSigner(func(o *v4.SignerOptions) { o.DisableURIPathEscaping = true })
	return &r2Store{
		baseURL: "https://" + strings.ToLower(account) + ".r2.cloudflarestorage.com/" + bucket + "/",
		client: &http.Client{
			Timeout:       20 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
			Transport: &http.Transport{
				DialContext:            (&net.Dialer{Timeout: 5 * time.Second}).DialContext,
				TLSClientConfig:        &tls.Config{MinVersion: tls.VersionTLS12},
				TLSHandshakeTimeout:    5 * time.Second,
				ResponseHeaderTimeout:  12 * time.Second,
				MaxResponseHeaderBytes: 64 << 10,
				IdleConnTimeout:        time.Minute,
				MaxConnsPerHost:        8,
				MaxIdleConnsPerHost:    8,
				DisableCompression:     true,
			},
		},
		sign: func(req *http.Request, hash string) error {
			return signer.SignHTTP(req.Context(), creds, req, hash, "s3", "auto", time.Now())
		},
	}, nil
}

// Docker secrets commonly end in a single LF or CRLF. Reject other whitespace,
// multiple lines and non-regular files without logging the path or contents.
func readSecret(path string) string {
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 66 {
		return ""
	}
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, 67))
	if err != nil {
		return ""
	}
	return strings.TrimSuffix(strings.TrimSuffix(string(b), "\r\n"), "\n")
}

func (s *r2Store) Put(ctx context.Context, key string, data []byte, contentType string) error {
	if len(data) == 0 || len(data) > maxObjectBytes {
		return errInvalid
	}
	switch contentType {
	case "image/jpeg", "image/png", "image/gif", "audio/mp4", "audio/webm", "application/pdf", "video/mp4":
	default:
		return errInvalid
	}
	resp, err := s.request(ctx, http.MethodPut, key, data, contentType)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusOK:
		return nil
	case http.StatusConflict, http.StatusPreconditionFailed:
		return ErrAlreadyExists
	default:
		return statusError(http.MethodPut, resp.StatusCode)
	}
}

func (s *r2Store) Get(ctx context.Context, key string, maxBytes int64) ([]byte, error) {
	if maxBytes < 1 || maxBytes > maxObjectBytes {
		return nil, errInvalid
	}
	resp, err := s.request(ctx, http.MethodGet, key, nil, "")
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return nil, ErrNotFound
	}
	if resp.StatusCode != http.StatusOK {
		return nil, statusError(http.MethodGet, resp.StatusCode)
	}
	if resp.ContentLength > maxBytes || resp.Header.Get("Content-Range") != "" || resp.Header.Get("Content-Encoding") != "" {
		return nil, errUnavailable
	}
	// A missing or incorrect Content-Length must not bypass the caller's limit.
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
	if err != nil {
		return nil, transportError(err)
	}
	n := int64(len(data))
	if n == 0 || n > maxBytes || (resp.ContentLength >= 0 && n != resp.ContentLength) {
		return nil, errUnavailable
	}
	return data, nil
}

// Head checks object availability and its upload metadata without reading
// bytes. The caller must still verify the actual bytes against its digest on Get.
func (s *r2Store) Head(ctx context.Context, key string, size int64, digest []byte) error {
	if size < 1 || size > maxObjectBytes || len(digest) != sha256.Size {
		return errInvalid
	}
	resp, err := s.request(ctx, http.MethodHead, key, nil, "")
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return ErrNotFound
	}
	if resp.StatusCode != http.StatusOK {
		return statusError(http.MethodHead, resp.StatusCode)
	}
	if resp.ContentLength != size || resp.Header.Get(digestHeader) != hex.EncodeToString(digest) {
		return errUnavailable
	}
	return nil
}

func (s *r2Store) Delete(ctx context.Context, key string) error {
	resp, err := s.request(ctx, http.MethodDelete, key, nil, "")
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	// R2 returns success even if the object was already removed. Do not
	// silently acknowledge a missing bucket or an invalid endpoint.
	if resp.StatusCode != http.StatusNoContent && resp.StatusCode != http.StatusOK {
		return statusError(http.MethodDelete, resp.StatusCode)
	}
	return nil
}

func (s *r2Store) request(ctx context.Context, method, key string, data []byte, contentType string) (*http.Response, error) {
	if !keyPattern.MatchString(key) {
		return nil, errInvalid
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, method, s.baseURL+key, bytes.NewReader(data))
	if err != nil {
		return nil, errInvalid
	}
	sum := sha256.Sum256(data)
	hash := hex.EncodeToString(sum[:])
	if method == http.MethodPut {
		// R2 tests this precondition atomically at commit, unlike HEAD then PUT.
		req.Header.Set("If-None-Match", "*")
		req.Header.Set("Content-Type", contentType)
		req.Header.Set("Cache-Control", "private, no-store")
		req.Header.Set(digestHeader, hash)
	}
	req.Header.Set("X-Amz-Content-Sha256", hash)
	if err := s.sign(req, hash); err != nil {
		return nil, transportError(err)
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, transportError(err)
	}
	return resp, nil
}

// Do not propagate provider XML, URLs, headers or raw signing/network errors.
func statusError(method string, code int) error {
	return fmt.Errorf("media object store %s returned HTTP %d", method, code)
}

func transportError(err error) error {
	switch {
	case errors.Is(err, context.Canceled):
		return context.Canceled
	case errors.Is(err, context.DeadlineExceeded):
		return context.DeadlineExceeded
	default:
		return errUnavailable
	}
}
