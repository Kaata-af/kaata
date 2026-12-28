package shared

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/httpx"
)

var privateFieldCandidate = regexp.MustCompile(`(?i)"attachments"|"(?:auto_|max_)?customer_?number|\\u`)

// The public endpoint stores original bytes, including unknown and duplicate
// fields. Inspect every key, even inside an object a later duplicate hides.
func hasPrivateBillFields(raw []byte) bool {
	if !privateFieldCandidate.Match(raw) {
		return false
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	for {
		token, err := dec.Token()
		if err != nil {
			return err != io.EOF
		}
		key, ok := token.(string)
		if !ok || !bytes.HasPrefix(bytes.TrimLeft(raw[dec.InputOffset():], " \n\r\t"), []byte(":")) {
			continue
		}
		switch strings.ToLower(key) {
		case "attachments", "customer_number", "customernumber", "customer_number_events",
			"customer_number_hlc", "customer_number_event_id", "auto_customer_numbers", "max_customer_number":
			return true
		}
	}
}

type publishedFile struct {
	ID          string `json:"id"`
	Kind        string `json:"kind"`
	ContentType string `json:"content_type"`
}

type AttachmentRef struct {
	ID      string `json:"id"`
	EntryID string `json:"entry_id"`
	Scope   string `json:"scope"`
}

// AttachmentBill holds the private selection beside the public snapshot.
// Never serialize the customer ID, source UUIDs or vault details on the bill.
type AttachmentBill struct {
	CustomerID  string
	Bill        sharePayload
	Attachments []AttachmentRef
	entries     map[string]*shareEntry
}

var ErrAttachmentUnavailable = errors.New("bill attachments unavailable")

// ReadAttachmentBill binds each selected file to exactly one row before looking
// up any private data. Allow the existing 4 MiB bill plus room for references.
func ReadAttachmentBill(w http.ResponseWriter, r *http.Request) (*AttachmentBill, error) {
	var envelope struct {
		CustomerID  string          `json:"customer_id"`
		Bill        json.RawMessage `json:"bill"`
		Attachments []AttachmentRef `json:"attachments"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2*maxPayload))
	dec.DisallowUnknownFields()
	if dec.Decode(&envelope) != nil || dec.Decode(new(any)) != io.EOF || len(envelope.Bill) > maxPayload ||
		len(envelope.Attachments) == 0 || len(envelope.Attachments) > maxSharedEntries*5 {
		return nil, ErrAttachmentUnavailable
	}
	b := &AttachmentBill{CustomerID: envelope.CustomerID, Attachments: envelope.Attachments, entries: make(map[string]*shareEntry)}
	if json.Unmarshal(envelope.Bill, &b.Bill) != nil || (b.Bill.V != 2 && b.Bill.V != 3) ||
		validateSharePayload(b.Bill) != nil || hasPrivateBillFields(envelope.Bill) {
		return nil, ErrAttachmentUnavailable
	}
	scopes := make(map[string]string)
	record := func(entries []shareEntry, historyScope string) bool {
		for i := range entries {
			if entries[i].Attachments != nil {
				return false
			}
			id := entries[i].ID
			if id == "" {
				continue // Unattached v2 rows may have no ID.
			}
			if b.entries[id] != nil {
				return false
			}
			b.entries[id] = &entries[i]
			scopes[id] = historyScope
		}
		return true
	}
	for _, currency := range b.Bill.Currencies {
		if !record(currency.Entries, "") {
			return nil, ErrAttachmentUnavailable
		}
		for _, group := range currency.History {
			scope := "private"
			if group.Kind == "closed_shared" {
				scope = "shared"
			}
			if !record(group.Entries, scope) {
				return nil, ErrAttachmentUnavailable
			}
		}
	}
	seen := make(map[string]bool)
	for _, file := range b.Attachments {
		if seen[file.ID] || b.entries[file.EntryID] == nil ||
			(file.Scope != "private" && file.Scope != "shared") ||
			(scopes[file.EntryID] != "" && scopes[file.EntryID] != file.Scope) {
			return nil, ErrAttachmentUnavailable
		}
		scopes[file.EntryID] = file.Scope
		seen[file.ID] = true
	}
	return b, nil
}

// MatchesEntry protects against attaching a receipt to a different amount or
// to an obsolete version of a tally. Null and blank notes render identically.
func (b *AttachmentBill) MatchesEntry(id, currency, direction string, amount float64, date int64, note *string) bool {
	row := b.entries[id]
	value := func(s *string) string {
		if s == nil {
			return ""
		}
		return *s
	}
	return row != nil && row.Currency == currency && row.Type == direction && row.Amount == amount &&
		row.Date == date && value(row.Note) == value(note)
}

// Freeze runs in the same transaction as the sender/seat, tally and permission
// checks. It only accepts the server-resolved MIME types for authorized IDs.
// Production may reuse a historical frozen copy but never duplicate inline
// media. Previously unpublished inline files need migration before sharing.
func (b *AttachmentBill) Freeze(ctx context.Context, tx pgx.Tx, authorized map[string]string, objectsOnly bool) (string, error) {
	sources, files := make([]string, 0, len(b.Attachments)), make([]string, 0, len(b.Attachments))
	for _, ref := range b.Attachments {
		row := b.entries[ref.EntryID]
		file := publishedFile{ID: uuid.NewString(), ContentType: authorized[ref.ID]}
		switch file.ContentType {
		case "image/jpeg":
			file.Kind = "image"
		case "audio/mp4", "audio/webm":
			file.Kind = "voice"
		default:
			return "", ErrAttachmentUnavailable
		}
		row.Attachments = append(row.Attachments, file)
		sources = append(sources, ref.ID)
		files = append(files, file.ID)
	}
	// V2 IDs exist only to authorize the exact selection. V3 also needs
	// them in the snapshot as anchors for its historical settlements.
	if b.Bill.V == 2 {
		for _, row := range b.entries {
			row.ID = ""
		}
	}
	payload, err := json.Marshal(b.Bill)
	if err != nil {
		return "", err
	}
	token, err := newToken()
	if err != nil {
		return "", err
	}
	if _, err = tx.Exec(ctx, `INSERT INTO shared_ledger_snapshots (token,payload) VALUES ($1,$2::jsonb)`, token, payload); err != nil {
		return "", err
	}
	// The caller has locked the source files. Acquire copy keys in stable
	// order for simultaneous shares by the two sides of a shared tally.
	if _, err = tx.Exec(ctx, `
		INSERT INTO bill_media_copies (source_id,source_created_at,content_type,media,object_key)
		SELECT a.id,a.created_at,a.content_type,a.media,a.object_key FROM tally_attachments a
		 WHERE a.id=ANY($1::uuid[]) AND a.removed_at IS NULL AND a.pending_until IS NULL
		   AND (NOT $2::boolean OR a.object_key IS NOT NULL) AND NOT EXISTS
		   (SELECT 1 FROM bill_media_copies c WHERE c.source_id=a.id AND c.source_created_at=a.created_at)
		 ORDER BY a.id
		ON CONFLICT DO NOTHING`, sources, objectsOnly); err != nil {
		return "", err
	}
	tag, err := tx.Exec(ctx, `
		INSERT INTO shared_ledger_media (token,file_id,source_id,source_created_at)
		SELECT $1,s.file_id,a.id,a.created_at
		  FROM unnest($2::uuid[],$3::uuid[]) AS s(source_id,file_id)
		  JOIN tally_attachments a ON a.id=s.source_id
		  JOIN bill_media_copies c ON c.source_id=a.id AND c.source_created_at=a.created_at
		 WHERE a.removed_at IS NULL AND a.pending_until IS NULL`, token, sources, files)
	if err != nil {
		return "", err
	}
	if tag.RowsAffected() != int64(len(files)) {
		if objectsOnly {
			return "", ErrMediaUnavailable
		}
		return "", ErrAttachmentUnavailable
	}
	return token, nil
}

// ServeAttachment treats the pair (bill token, file ID) as the only public
// capability. There is deliberately no lookup of the live tally here.
func (s *Service) ServeAttachment(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "no-referrer")
	token, file := chi.URLParam(r, "token"), chi.URLParam(r, "id")
	id, err := uuid.Parse(file)
	if err != nil || id.String() != file || len(token) != 16 || strings.ContainsAny(token, "/\\") {
		http.NotFound(w, r)
		return
	}
	var data []byte
	var mime string
	var obj MediaObject
	err = s.pool.QueryRow(r.Context(), `
		SELECT c.content_type,c.media,COALESCE(c.object_key,''),COALESCE(o.byte_size,0),o.sha256
		FROM shared_ledger_media m
		JOIN bill_media_copies c USING (source_id,source_created_at)
		LEFT JOIN media_objects o ON o.object_key=c.object_key
		WHERE m.token=$1 AND m.file_id=$2`, token, id).Scan(&mime, &data, &obj.Key, &obj.Size, &obj.SHA256)
	if errors.Is(err, pgx.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		log.Printf("bill attachment read: %v", err)
		httpx.Error(w, 500, "bill attachment unavailable")
		return
	}
	if obj.Key != "" {
		data, err = obj.Read(r.Context(), s.media)
		if err != nil {
			httpx.Error(w, 503, "bill attachment unavailable")
			return
		}
	}
	w.Header().Set("Content-Type", mime)
	w.Header().Set("Content-Security-Policy", "default-src 'none'; img-src 'self'; media-src 'self'; sandbox")
	// ServeContent implements HEAD, Accept-Ranges and 206 for Safari seeking.
	http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(data))
}
