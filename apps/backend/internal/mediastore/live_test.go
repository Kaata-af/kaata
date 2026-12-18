package mediastore

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
)

// TestR2Smoke performs real writes only when explicitly enabled. Never print
// provider errors, keys, credentials or payloads, even on cleanup failures.
func TestR2Smoke(t *testing.T) {
	if os.Getenv("KAATA_R2_SMOKE") != "1" {
		t.Skip("live R2 check disabled")
	}
	store, err := FromEnvOrFile("/run/secrets/kaata-media-r2.json")
	if err != nil || store == nil {
		t.Fatal("R2 configuration unavailable")
	}
	head, ok := store.(interface {
		Head(context.Context, string, int64, []byte) error
	})
	if !ok {
		t.Fatal("R2 metadata checks unavailable")
	}
	for _, mime := range []string{
		"image/jpeg", "application/pdf", "audio/webm", "audio/mp4",
		"video/mp4", "image/png", "image/gif",
	} {
		t.Run(mime, func(t *testing.T) {
			ctx := t.Context()
			id, err := uuid.NewRandom()
			if err != nil {
				t.Fatal("could not generate an object identifier")
			}
			key := "v1/" + id.String()
			data := make([]byte, 256)
			if _, err := rand.Read(data); err != nil {
				t.Fatal("could not generate synthetic content")
			}
			digest := sha256.Sum256(data)
			size := int64(len(data))
			if err := store.Put(ctx, key, data, mime); err != nil {
				t.Fatal("conditional creation failed")
			}
			// Register cleanup only after a successful create-only PUT proves
			// ownership. A failed or ambiguous initial PUT must not trigger DELETE.
			removed := false
			t.Cleanup(func() {
				if removed {
					return
				}
				cleanup, cancel := context.WithTimeout(context.Background(), 20*time.Second)
				defer cancel()
				if err := store.Delete(cleanup, key); err != nil {
					t.Error("cleanup failed")
				}
			})

			replacement := bytes.Clone(data)
			replacement[0] ^= 1
			if err := store.Put(ctx, key, replacement, mime); !errors.Is(err, ErrAlreadyExists) {
				t.Fatal("duplicate upload did not report a conflict")
			}
			if err := head.Head(ctx, key, size, digest[:]); err != nil {
				t.Fatal("metadata verification failed")
			}
			got, err := store.Get(ctx, key, size)
			if err != nil || !bytes.Equal(got, data) || sha256.Sum256(got) != digest {
				t.Fatal("download verification failed")
			}
			if err := store.Delete(ctx, key); err != nil {
				t.Fatal("deletion failed")
			}
			removed = true
			if _, err := store.Get(ctx, key, size); !errors.Is(err, ErrNotFound) {
				t.Fatal("deleted object did not report missing")
			}
		})
	}
}
