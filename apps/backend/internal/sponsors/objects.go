package sponsors

import (
	"context"
	"crypto/sha256"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/matee/kaata-backend/internal/mediastore"
	"github.com/matee/kaata-backend/internal/shared"
)

// Stage outside the publication transaction so object-store latency never
// holds a Postgres connection. Failed and superseded uploads age out through
// the normal recovery queue. Never delete directly on an ambiguous result.
func (h *Handler) stageObject(ctx context.Context, data []byte, contentType string) (string, error) {
	key := "v1/" + uuid.NewString()
	sum := sha256.Sum256(data)
	_, err := h.pool.Exec(ctx, `INSERT INTO media_objects(object_key,byte_size,sha256,retired_at)
		VALUES($1,$2,$3,now())`, key, len(data), sum[:])
	if err != nil {
		return "", err
	}
	err = h.media.Put(ctx, key, data, contentType)
	if errors.Is(err, mediastore.ErrAlreadyExists) {
		// The existing object is not ours. Forget the reservation, not its bytes.
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancel()
		if _, releaseErr := h.pool.Exec(cleanup, `DELETE FROM media_objects
			WHERE object_key=$1 AND activated_at IS NULL`, key); releaseErr != nil {
			return "", releaseErr
		}
	}
	if err != nil {
		return "", shared.ErrMediaUnavailable
	}
	return key, nil
}

// Only a transaction that inserted the digest owns its keys. An identical
// concurrent upload keeps its own staged objects in the recovery queue.
func activateObjects(ctx context.Context, tx pgx.Tx, keys []string) error {
	if len(keys) == 0 {
		return nil
	}
	tag, err := tx.Exec(ctx, `UPDATE media_objects SET activated_at=now(), retired_at=NULL
		WHERE object_key=ANY($1::text[]) AND activated_at IS NULL`, keys)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != int64(len(keys)) {
		return shared.ErrMediaUnavailable
	}
	return nil
}
