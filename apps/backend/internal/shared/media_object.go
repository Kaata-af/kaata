package shared

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"sync"
	"time"

	"github.com/matee/kaata-backend/internal/mediastore"
)

// MediaObject is internal storage metadata. Only opaque bill file IDs and
// authorized tally attachment IDs are ever returned to clients.
type MediaObject struct {
	Key    string
	Size   int64
	SHA256 []byte
}

var ErrMediaUnavailable = errors.New("attachment storage unavailable")

func (o MediaObject) valid() bool {
	return o.Key != "" && o.Size > 0 && o.Size <= 4<<20 && len(o.SHA256) == sha256.Size
}

// Read verifies the complete object before serving any bytes, even a range.
// Do not propagate provider errors, signed URLs or private keys to the API.
func (o MediaObject) Read(ctx context.Context, store mediastore.Store) ([]byte, error) {
	if store == nil || !o.valid() {
		return nil, ErrMediaUnavailable
	}
	data, err := store.Get(ctx, o.Key, o.Size)
	if err != nil || int64(len(data)) != o.Size {
		return nil, ErrMediaUnavailable
	}
	sum := sha256.Sum256(data)
	if !bytes.Equal(sum[:], o.SHA256) {
		return nil, ErrMediaUnavailable
	}
	return data, nil
}

// check uses signed metadata when available. Publishing a large bill does
// not need to pull every receipt back over the network.
func (o MediaObject) check(ctx context.Context, store mediastore.Store) error {
	if store == nil || !o.valid() {
		return ErrMediaUnavailable
	}
	if h, ok := store.(interface {
		Head(context.Context, string, int64, []byte) error
	}); ok {
		if h.Head(ctx, o.Key, o.Size, o.SHA256) != nil {
			return ErrMediaUnavailable
		}
		return nil
	}
	_, err := o.Read(ctx, store)
	return err
}

// CheckBillMedia checks the store that will actually serve these public
// files, bounded by a single deadline and at most four concurrent requests.
func (h *Handler) CheckBillMedia(ctx context.Context, objects []MediaObject) error {
	service, ok := h.svc.(*Service)
	if !ok || service.media == nil {
		return ErrMediaUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	var wg sync.WaitGroup
	workers := min(len(objects), 4)
	for i := range workers {
		wg.Go(func() {
			for j := i; j < len(objects) && ctx.Err() == nil; j += workers {
				if objects[j].check(ctx, service.media) != nil {
					cancel()
					return
				}
			}
		})
	}
	wg.Wait()
	if ctx.Err() != nil {
		return ErrMediaUnavailable
	}
	return nil
}
