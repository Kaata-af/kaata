package sponsors

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/shared"
)

const (
	sponsorImagePath   = "/v1/sponsor-images/"
	maxImageBytes      = 1 << 20
	maxArtworkWidth    = 2048
	maxArtworkHeight   = 1024
	legacyArtworkRatio = 6.4
)

func validImageDigest(digest string) bool {
	if len(digest) != sha256.Size*2 || digest != strings.ToLower(digest) {
		return false
	}
	_, err := hex.DecodeString(digest)
	return err == nil
}

type normalizedArtwork struct {
	data        []byte
	contentType string
	aspectRatio float64
	posterPNG   []byte
}

type sponsorArtwork struct {
	ImageURL    string  `json:"image_url"`
	PosterURL   string  `json:"poster_url,omitempty"`
	AspectRatio float64 `json:"aspect_ratio"`
}

// Stop the encoder as soon as normalized output exceeds its storage budget.
type artworkBuffer struct {
	buf   bytes.Buffer
	limit int
}

func (b *artworkBuffer) Write(p []byte) (int, error) {
	if len(p) > b.limit-b.buf.Len() {
		return 0, io.ErrShortWrite
	}
	return b.buf.Write(p)
}

var errImageSize = errors.New("PNG and JPEG files must be at most 1 MiB, GIF files at most 2 MiB")

func normalizeArtwork(raw []byte) (normalizedArtwork, error) {
	if len(raw) > maxGIFBytes {
		return normalizedArtwork{}, errImageSize
	}
	config, format, err := image.DecodeConfig(bytes.NewReader(raw))
	if err == nil && format == "gif" {
		return normalizeGIF(raw, config)
	}
	if len(raw) > maxImageBytes {
		return normalizedArtwork{}, errImageSize
	}
	if err != nil || (format != "png" && format != "jpeg") {
		return normalizedArtwork{}, errors.New("upload a valid PNG, JPEG or GIF image")
	}
	// The dimensions are checked before decoding to bound work and memory even
	// when a small compressed file claims huge dimensions.
	if config.Width <= 0 || config.Height <= 0 || config.Width > maxArtworkWidth || config.Height > maxArtworkHeight || config.Width < 2*config.Height {
		return normalizedArtwork{}, errors.New("image must be at least twice as wide as it is tall and no larger than 2048 × 1024 pixels")
	}
	art, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil || art.Bounds().Dx() != config.Width || art.Bounds().Dy() != config.Height {
		return normalizedArtwork{}, errors.New("upload a valid PNG or JPEG image")
	}
	return encodeStill(art, format)
}

func encodeStill(art image.Image, format string) (normalizedArtwork, error) {
	// Re-encode so only decoded artwork is hosted on Kaata's public API origin.
	// This strips metadata and any non-image bytes appended to the upload.
	output := artworkBuffer{limit: maxImageBytes}
	var err error
	contentType := "image/" + format
	if format == "png" {
		err = png.Encode(&output, art)
	} else {
		err = jpeg.Encode(&output, art, &jpeg.Options{Quality: 90})
	}
	if err != nil {
		return normalizedArtwork{}, errors.New("image could not be saved within 1 MiB")
	}
	return normalizedArtwork{
		data: output.buf.Bytes(), contentType: contentType, aspectRatio: float64(art.Bounds().Dx()) / float64(art.Bounds().Dy()),
	}, nil
}

func (h *Handler) UploadSponsorImage(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if h.mediaRequired && h.media == nil {
		httpx.Error(w, http.StatusServiceUnavailable, "banner storage unavailable")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxGIFBytes+(4<<10))
	reader, err := r.MultipartReader()
	if err != nil {
		httpx.Error(w, http.StatusBadRequest, "upload one image using multipart form data")
		return
	}
	part, err := reader.NextPart()
	if err != nil || part.FormName() != "image" {
		httpx.Error(w, http.StatusBadRequest, "upload one file in the image field")
		return
	}
	raw, err := io.ReadAll(io.LimitReader(part, maxGIFBytes+1))
	if len(raw) > maxGIFBytes {
		httpx.Error(w, http.StatusRequestEntityTooLarge, errImageSize.Error())
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusBadRequest, "could not read the uploaded image")
		return
	}
	if _, err := reader.NextPart(); err != io.EOF {
		httpx.Error(w, http.StatusBadRequest, "upload one file in the image field")
		return
	}
	artwork, err := normalizeArtwork(raw)
	if errors.Is(err, errImageSize) {
		httpx.Error(w, http.StatusRequestEntityTooLarge, err.Error())
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusBadRequest, err.Error())
		return
	}
	response, err := h.storeArtwork(r.Context(), artwork)
	if errors.Is(err, shared.ErrMediaUnavailable) {
		httpx.Error(w, http.StatusServiceUnavailable, "banner storage unavailable")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not save the banner image")
		return
	}
	httpx.JSON(w, http.StatusCreated, response)
}

func (h *Handler) storeArtwork(ctx context.Context, art normalizedArtwork) (sponsorArtwork, error) {
	if h.mediaRequired && h.media == nil {
		return sponsorArtwork{}, shared.ErrMediaUnavailable
	}
	type imageRow struct {
		digest, mime, key string
		inline            []byte
		poster            *string
	}
	var rows []imageRow
	prepare := func(data []byte, mime string, poster *string) (string, error) {
		sum := sha256.Sum256(data)
		row := imageRow{digest: hex.EncodeToString(sum[:]), mime: mime, poster: poster}
		if h.media == nil {
			row.inline = data
		} else {
			var exists bool
			if err := h.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM sponsor_images WHERE digest=$1)`, row.digest).Scan(&exists); err != nil || exists {
				return row.digest, err
			}
			key, err := h.stageObject(ctx, data, mime)
			if err != nil {
				return "", err
			}
			row.key = key
		}
		rows = append(rows, row)
		return row.digest, nil
	}
	result := sponsorArtwork{AspectRatio: art.aspectRatio}
	var poster *string
	if art.posterPNG != nil {
		id, err := prepare(art.posterPNG, "image/png", nil)
		if err != nil {
			return result, err
		}
		poster = &id
		result.PosterURL = sponsorImagePath + id
	}
	id, err := prepare(art.data, art.contentType, poster)
	if err != nil {
		return result, err
	}
	result.ImageURL = sponsorImagePath + id
	if len(rows) == 0 {
		return result, nil
	}
	return result, pgx.BeginFunc(ctx, h.pool, func(tx pgx.Tx) error {
		var keys []string
		for _, row := range rows {
			tag, err := tx.Exec(ctx, `INSERT INTO sponsor_images
				(digest,content_type,artwork,aspect_ratio,poster_digest,object_key)
				VALUES ($1,$2,$3,$4,$5,NULLIF($6,'')) ON CONFLICT (digest) DO NOTHING`,
				row.digest, row.mime, row.inline, art.aspectRatio, row.poster, row.key)
			if err != nil {
				return err
			}
			if row.key != "" && tag.RowsAffected() == 1 {
				keys = append(keys, row.key)
			}
		}
		return activateObjects(ctx, tx, keys)
	})
}

func (h *Handler) ServeSponsorImage(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "digest")
	if !validImageDigest(id) {
		http.NotFound(w, r)
		return
	}
	var artwork []byte
	var contentType string
	var obj shared.MediaObject
	err := h.pool.QueryRow(r.Context(), `SELECT i.artwork,i.content_type,COALESCE(i.object_key,''),COALESCE(o.byte_size,0),o.sha256
		FROM sponsor_images i LEFT JOIN media_objects o ON o.object_key=i.object_key
		WHERE i.digest=$1`, id).Scan(&artwork, &contentType, &obj.Key, &obj.Size, &obj.SHA256)
	if errors.Is(err, pgx.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load the banner image")
		return
	}
	if obj.Key != "" {
		if hex.EncodeToString(obj.SHA256) != id || obj.Size > maxGIFBytes || (contentType != "image/gif" && obj.Size > maxImageBytes) {
			httpx.Error(w, http.StatusServiceUnavailable, "banner storage unavailable")
			return
		}
		artwork, err = obj.Read(r.Context(), h.media)
		if err != nil {
			httpx.Error(w, http.StatusServiceUnavailable, "banner storage unavailable")
			return
		}
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	w.Header().Set("ETag", `"`+id+`"`)
	http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(artwork))
}
