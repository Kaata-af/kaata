package sponsors

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"github.com/matee/kaata-backend/internal/httpx"
)

const (
	sponsorVideoPath = "/v1/sponsor-videos/"
	maxVideoBytes    = 80 << 20
	maxUploadBytes   = maxVideoBytes + (4 << 10) // multipart envelope
	videoChunkSize   = 512 << 10
)

func sponsorVideoDigest(path string) (string, bool) {
	name, prefix := strings.CutPrefix(path, sponsorVideoPath)
	digest, suffix := strings.CutSuffix(name, ".mp4")
	return digest, prefix && suffix && validImageDigest(digest)
}

// Bound concurrent scratch files and media processes, even across admins.
var videoUploads = make(chan struct{}, 2)

func (h *Handler) UploadSponsorVideo(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.ContentLength > maxUploadBytes {
		httpx.Error(w, http.StatusRequestEntityTooLarge, "choose a video up to 80 MB")
		return
	}
	select {
	case videoUploads <- struct{}{}:
		defer func() { <-videoUploads }()
	default:
		httpx.Error(w, http.StatusTooManyRequests, "other videos are uploading, try again shortly")
		return
	}

	// Override the short API deadlines only for this authenticated upload.
	controller := http.NewResponseController(w)
	_ = controller.SetReadDeadline(time.Now().Add(10 * time.Minute))
	_ = controller.SetWriteDeadline(time.Now().Add(12 * time.Minute))
	r.Body = http.MaxBytesReader(w, r.Body, maxUploadBytes)
	reader, err := r.MultipartReader()
	if err != nil {
		httpx.Error(w, http.StatusBadRequest, "upload one MP4 file")
		return
	}
	part, err := reader.NextPart()
	if err != nil || part.FormName() != "video" {
		httpx.Error(w, http.StatusBadRequest, "upload one file in the video field")
		return
	}

	dir, err := os.MkdirTemp("", "sponsor-video-*")
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not prepare the video")
		return
	}
	defer os.RemoveAll(dir)
	input, output := filepath.Join(dir, "upload.mp4"), filepath.Join(dir, "clip.mp4")
	file, err := os.Create(input)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not prepare the video")
		return
	}
	n, copyErr := io.Copy(file, io.LimitReader(part, maxVideoBytes+1))
	closeErr := file.Close()
	if n > maxVideoBytes {
		httpx.Error(w, http.StatusRequestEntityTooLarge, "choose a video up to 80 MB")
		return
	}
	if _, err := reader.NextPart(); copyErr != nil || closeErr != nil || n == 0 || err != io.EOF {
		httpx.Error(w, http.StatusBadRequest, "upload one complete MP4 file")
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	if err := prepareSponsorVideo(ctx, input, output); err != nil {
		if errors.Is(err, errVideoUnavailable) {
			httpx.Error(w, http.StatusServiceUnavailable, err.Error())
		} else {
			httpx.Error(w, http.StatusBadRequest, err.Error())
		}
		return
	}
	digest, err := h.storeSponsorVideo(ctx, output)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not save the video")
		return
	}
	httpx.JSON(w, http.StatusCreated, map[string]string{"video_url": sponsorVideoPath + digest + ".mp4"})
}

func (h *Handler) storeSponsorVideo(ctx context.Context, path string) (string, error) {
	file, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer file.Close()
	hash := sha256.New()
	size, err := io.Copy(hash, file)
	if err != nil {
		return "", err
	}
	digest := hex.EncodeToString(hash.Sum(nil))
	err = pgx.BeginFunc(ctx, h.pool, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `INSERT INTO sponsor_videos (digest, byte_length)
			VALUES ($1,$2) ON CONFLICT (digest) DO NOTHING`, digest, size)
		if err != nil || tag.RowsAffected() == 0 {
			return err // Re-uploading the same clip reuses its existing rows.
		}
		chunk := make([]byte, videoChunkSize)
		for offset := int64(0); offset < size; offset += videoChunkSize {
			data := chunk[:min(videoChunkSize, size-offset)]
			if _, err := file.ReadAt(data, offset); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `INSERT INTO sponsor_video_chunks (digest, chunk_no, data)
				VALUES ($1,$2,$3)`, digest, offset/videoChunkSize, data); err != nil {
				return err
			}
		}
		return nil
	})
	return digest, err
}

func (h *Handler) ServeSponsorVideo(w http.ResponseWriter, r *http.Request) {
	name := chi.URLParam(r, "filename")
	digest, ok := sponsorVideoDigest(sponsorVideoPath + name)
	if !ok {
		http.NotFound(w, r)
		return
	}
	// Players use single byte ranges. Do not fan out arbitrarily many seeks
	// to Postgres for a single multipart request.
	if strings.Contains(r.Header.Get("Range"), ",") {
		http.Error(w, "use a single range", http.StatusRequestedRangeNotSatisfiable)
		return
	}
	var size int64
	err := h.pool.QueryRow(r.Context(), "SELECT byte_length FROM sponsor_videos WHERE digest=$1", digest).Scan(&size)
	if errors.Is(err, pgx.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load the video")
		return
	}

	_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(10 * time.Minute))
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	w.Header().Set("Content-Type", "video/mp4")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("ETag", `"`+digest+`"`)
	reader := &videoReader{h: h, ctx: r.Context(), digest: digest, chunkNo: -1}
	http.ServeContent(w, r, name, time.Time{}, io.NewSectionReader(reader, 0, size))
}

// Only fetch chunks intersecting the requested range. A slow client holds
// one chunk of data, never a database connection for the entire playback.
type videoReader struct {
	h       *Handler
	ctx     context.Context
	digest  string
	chunkNo int64
	chunk   []byte
}

func (v *videoReader) ReadAt(p []byte, offset int64) (int, error) {
	n := 0
	for len(p) > 0 {
		chunkNo, start := offset/videoChunkSize, offset%videoChunkSize
		if chunkNo != v.chunkNo {
			err := v.h.pool.QueryRow(v.ctx, `SELECT data FROM sponsor_video_chunks
				WHERE digest=$1 AND chunk_no=$2`, v.digest, chunkNo).Scan(&v.chunk)
			if err != nil {
				return n, err
			}
			v.chunkNo = chunkNo
		}
		if start >= int64(len(v.chunk)) {
			return n, io.ErrUnexpectedEOF
		}
		read := copy(p, v.chunk[start:])
		n += read
		offset += int64(read)
		p = p[read:]
	}
	return n, nil
}
