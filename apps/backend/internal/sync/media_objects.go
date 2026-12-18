package sync

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"log"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/gold"
	"github.com/matee/kaata-backend/internal/mediastore"
	"github.com/matee/kaata-backend/internal/shared"
)

// SetMediaStore is called once before serving requests.
func (s *Service) SetMediaStore(store mediastore.Store) { s.media = store }

// RequireObjectMedia disables inline uploads and new inline bill copies.
// Set this at startup independently of whether credentials were provided.
// Existing PostgreSQL files can still be read, removed or linked again.
func (s *Service) RequireObjectMedia() { s.objectMediaOnly = true }

func (s *Service) mediaUploadUnavailable() bool { return s.objectMediaOnly && s.media == nil }

func (s *Service) uploadMedia(ctx context.Context, r *mediaRequest, reserved mediaTarget) (mediaTarget, error) {
	err := s.media.Put(ctx, r.object.Key, r.data, r.contentType)
	if err == nil {
		var current mediaTarget
		current, err = s.activateMedia(ctx, r, reserved)
		if err == nil {
			return current, nil
		}
	}
	// A timeout can mean that the object was written or the activation
	// committed. Release only this request's still-pending reservation.
	// Never issue a compensating object delete in the request path.
	cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	_, releaseErr := s.pool.Exec(cleanup, `DELETE FROM tally_attachments
		WHERE object_key=$1 AND pending_until IS NOT NULL`, r.object.Key)
	if releaseErr == nil && errors.Is(err, mediastore.ErrAlreadyExists) {
		// We never owned the conflicting object. Forget the reservation
		// without scheduling deletion of someone else's data.
		_, releaseErr = s.pool.Exec(cleanup, `DELETE FROM media_objects
			WHERE object_key=$1 AND activated_at IS NULL`, r.object.Key)
	}
	if releaseErr != nil {
		log.Print("could not release media reservation; pending expiry cleanup")
	}
	if errors.Is(err, errMediaConflict) || errors.Is(err, errMediaMissing) || errors.Is(err, errMediaPermission) ||
		errors.Is(err, ErrNotMember) || errors.Is(err, gold.ErrRequired) {
		return mediaTarget{}, err
	}
	return mediaTarget{}, shared.ErrMediaUnavailable
}

func (s *Service) activateMedia(ctx context.Context, r *mediaRequest, reserved mediaTarget) (mediaTarget, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return mediaTarget{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	targets, err := r.authorize(ctx, tx, true)
	if err != nil {
		return mediaTarget{}, err
	}
	current := targets[r.target]
	if current.key != reserved.key {
		return mediaTarget{}, errMediaMissing
	}
	if !current.write {
		return mediaTarget{}, errMediaPermission
	}
	if err := gold.Require(ctx, tx, r.account); err != nil {
		return mediaTarget{}, err
	}
	if r.target.scope == "product" {
		if err := r.retireProductPhoto(ctx, tx, current); err != nil {
			return mediaTarget{}, err
		}
	}
	// Reservations already count against both limits. The immutable key and
	// expiry prevent a concurrent deletion or retry from being undone here.
	tag, err := tx.Exec(ctx, `UPDATE tally_attachments SET pending_until=NULL
		WHERE object_key=$1 AND id=$2 AND uploader_id=$3 AND vault_id=$4
		AND removed_at IS NULL AND pending_until>clock_timestamp()`, r.object.Key, r.id, r.account, r.vault)
	if err != nil {
		return mediaTarget{}, err
	}
	if tag.RowsAffected() != 1 {
		return mediaTarget{}, errMediaConflict
	}
	if _, err = tx.Exec(ctx, `UPDATE media_objects SET activated_at=now() WHERE object_key=$1`, r.object.Key); err != nil {
		return mediaTarget{}, err
	}
	return current, tx.Commit(ctx)
}

// CollectRetiredMedia expires stalled uploads and removes unreferenced bytes
// after the database recovery window. A bill reference is permanent. Each
// object gets its own transaction so interrupted sweeps can be retried.
func (s *Service) CollectRetiredMedia(ctx context.Context, limit int) (int, error) {
	if s.media == nil || limit <= 0 {
		return 0, nil
	}
	if _, err := s.pool.Exec(ctx, `DELETE FROM tally_attachments WHERE id IN (
		SELECT id FROM tally_attachments WHERE pending_until<=now()
		ORDER BY pending_until LIMIT $1 FOR UPDATE SKIP LOCKED)`, limit); err != nil {
		return 0, err
	}
	// Snapshot the candidates first. A failed object stays queued, but must
	// not prevent this pass from working through the rest of the batch.
	rows, err := s.pool.Query(ctx, `SELECT o.object_key FROM media_objects o
		WHERE `+collectableMedia+` ORDER BY o.retired_at LIMIT $1`, limit)
	if err != nil {
		return 0, err
	}
	keys, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return 0, err
	}
	var count int
	var firstErr error
	for _, key := range keys {
		if ctx.Err() != nil {
			return count, ctx.Err()
		}
		err := s.collectMediaObject(ctx, key)
		if err == nil {
			count++
		} else if !errors.Is(err, pgx.ErrNoRows) && firstErr == nil {
			firstErr = err
		}
	}
	return count, firstErr
}

const collectableMedia = `o.retired_at < now()-interval '35 days'
	AND NOT EXISTS (SELECT 1 FROM tally_attachments a WHERE a.object_key=o.object_key)
	AND NOT EXISTS (SELECT 1 FROM bill_media_copies b WHERE b.object_key=o.object_key)
	AND NOT EXISTS (SELECT 1 FROM sponsor_images i WHERE i.object_key=o.object_key)
	AND NOT EXISTS (SELECT 1 FROM sponsor_video_chunks c WHERE c.object_key=o.object_key)`

func (s *Service) collectMediaObject(ctx context.Context, key string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	// Delete inside the transaction before touching the bucket. Both FKs
	// must pass and new references cannot slip in during the remote delete.
	var obj shared.MediaObject
	var abandoned bool
	err = tx.QueryRow(ctx, `DELETE FROM media_objects WHERE object_key=(
		SELECT o.object_key FROM media_objects o WHERE o.object_key=$1
		  AND `+collectableMedia+` FOR UPDATE SKIP LOCKED
	) RETURNING object_key,byte_size,sha256,activated_at IS NULL`, key).
		Scan(&obj.Key, &obj.Size, &obj.SHA256, &abandoned)
	if err != nil {
		return err
	}
	if abandoned {
		// An interrupted PUT may not have written any bytes. Verify ownership
		// before deleting an object whose upload was never acknowledged.
		data, err := s.media.Get(ctx, obj.Key, obj.Size)
		if errors.Is(err, mediastore.ErrNotFound) {
			return tx.Commit(ctx)
		}
		sum := sha256.Sum256(data)
		if err != nil || int64(len(data)) != obj.Size || !bytes.Equal(sum[:], obj.SHA256) {
			return shared.ErrMediaUnavailable
		}
	}
	if err = s.media.Delete(ctx, obj.Key); err != nil {
		return shared.ErrMediaUnavailable
	}
	return tx.Commit(ctx)
}
