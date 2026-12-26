package admin

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/visit"
)

// Links the operator shares, kaata.af/go/<key> (migration 150, docs/links.md).

// Link is one saved link. Its key never changes: it is printed on paper.
type Link struct {
	ID          int64  `json:"id"`
	Key         string `json:"key"`
	Title       string `json:"title"`
	Campaign    string `json:"campaign"`
	Channel     string `json:"channel"`
	Target      string `json:"target"`
	TargetValue string `json:"target_value"`
	Note        string `json:"note"`
	CreatedAt   string `json:"created_at"`
	Archived    bool   `json:"archived"`
}

const linkColumns = `id, key, title, campaign, channel, target, target_value, note, created_at, archived_at IS NOT NULL`

func scanLink(row pgx.Row) (Link, error) {
	var l Link
	var created time.Time
	err := row.Scan(&l.ID, &l.Key, &l.Title, &l.Campaign, &l.Channel, &l.Target, &l.TargetValue, &l.Note, &created, &l.Archived)
	l.CreatedAt = created.UTC().Format(time.RFC3339)
	return l, err
}

// NewLinks is one destination, shared in one or more places. Each place gets a
// link of its own, so its clicks can be told apart.
type NewLinks struct {
	Title       string `json:"title"`
	Campaign    string `json:"campaign"`
	Target      string `json:"target"`
	TargetValue string `json:"target_value"`
	Note        string `json:"note"`
	Links       []struct {
		Key     string `json:"key"`
		Channel string `json:"channel"`
	} `json:"links"`
}

// LinkEdit is everything about a link that may change after it was shared.
type LinkEdit struct {
	Title       string `json:"title"`
	Campaign    string `json:"campaign"`
	Channel     string `json:"channel"`
	Target      string `json:"target"`
	TargetValue string `json:"target_value"`
	Note        string `json:"note"`
}

var (
	errLinkInvalid  = errors.New("invalid link")
	errLinkNotFound = errors.New("link not found")
	errLinkInUse    = errors.New("link has clicks")
	errLinkTaken    = errors.New("link name is taken")
)

const maxLinksAtOnce = 12

var linkChannels = map[string]bool{
	"facebook_ads": true, "facebook": true, "instagram": true, "tiktok": true, "youtube": true, "telegram": true,
	"whatsapp": true, "sms": true, "flyer": true, "person": true, "bill": true, "other": true,
}

// whatsAppTarget is a chat, with or without a first message.
var whatsAppTarget = regexp.MustCompile(`^https://wa\.me/[0-9]{8,15}(\?text=[^\s]*)?$`)

func (e *LinkEdit) clean() error {
	for _, text := range []*string{&e.Title, &e.Campaign, &e.TargetValue, &e.Note} {
		if !utf8.ValidString(*text) || strings.ContainsRune(*text, 0) {
			return errLinkInvalid
		}
		*text = strings.TrimSpace(*text)
	}
	length := utf8.RuneCountInString
	if e.Title == "" || length(e.Title) > 120 || length(e.Campaign) > 80 || length(e.Note) > 500 ||
		length(e.TargetValue) > 2000 || !linkChannels[e.Channel] {
		return errLinkInvalid
	}
	switch e.Target {
	case "download", "store":
		e.TargetValue = ""
		return nil
	case "page":
		page, err := url.Parse(e.TargetValue)
		if err != nil || page.Scheme != "" || page.Host != "" || page.User != nil || strings.Contains(e.TargetValue, `\`) ||
			!strings.HasPrefix(page.Path, "/") || strings.HasPrefix(page.Path, "/go/") {
			return errLinkInvalid
		}
		return nil
	case "whatsapp":
		if !whatsAppTarget.MatchString(e.TargetValue) {
			return errLinkInvalid
		}
		return nil
	case "url":
		target, err := url.Parse(e.TargetValue)
		if err != nil || target.Scheme != "https" || !strings.Contains(target.Hostname(), ".") || target.User != nil {
			return errLinkInvalid
		}
		return nil
	}
	return errLinkInvalid
}

// CreateLinks saves the links and gives each the clicks and installations its
// name already collected as an unsaved tag.
func (s *Service) CreateLinks(ctx context.Context, in NewLinks) ([]Link, error) {
	if len(in.Links) == 0 || len(in.Links) > maxLinksAtOnce {
		return nil, errLinkInvalid
	}
	created := make([]Link, 0, len(in.Links))
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		for _, one := range in.Links {
			key := strings.ToLower(strings.TrimSpace(one.Key))
			details := LinkEdit{Title: in.Title, Campaign: in.Campaign, Channel: one.Channel,
				Target: in.Target, TargetValue: in.TargetValue, Note: in.Note}
			if err := details.clean(); err != nil || !visit.LinkKey.MatchString(key) {
				return errLinkInvalid
			}
			link, err := scanLink(tx.QueryRow(ctx, `
				INSERT INTO links (key, title, campaign, channel, target, target_value, note)
				VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING `+linkColumns,
				key, details.Title, details.Campaign, details.Channel, details.Target, details.TargetValue, details.Note))
			var conflict *pgconn.PgError
			if errors.As(err, &conflict) && conflict.Code == "23505" {
				return errLinkTaken
			}
			if err != nil {
				return err
			}
			for _, adopt := range []string{
				`UPDATE web_visits SET link_id = $1 WHERE link_id IS NULL AND lower(source) = $2`,
				`UPDATE installs SET link_id = $1, link_method = attribution_method
				   WHERE link_id IS NULL AND lower(source) = $2 AND attribution_method IN ('play_referrer', 'ip_match')`,
				`UPDATE account_sources SET link_id = $1 WHERE link_id IS NULL AND lower(source) = $2`,
			} {
				if _, err := tx.Exec(ctx, adopt, link.ID, key); err != nil {
					return err
				}
			}
			created = append(created, link)
		}
		return nil
	})
	return created, err
}

func (s *Service) UpdateLink(ctx context.Context, id int64, edit LinkEdit) (Link, error) {
	if err := edit.clean(); err != nil {
		return Link{}, err
	}
	link, err := scanLink(s.pool.QueryRow(ctx, `
		UPDATE links SET title = $2, campaign = $3, channel = $4, target = $5, target_value = $6, note = $7, updated_at = NOW()
		WHERE id = $1 RETURNING `+linkColumns,
		id, edit.Title, edit.Campaign, edit.Channel, edit.Target, edit.TargetValue, edit.Note))
	if errors.Is(err, pgx.ErrNoRows) {
		return Link{}, errLinkNotFound
	}
	return link, err
}

// ArchiveLink only takes a link out of the daily list. Its address keeps
// working, because it may be on a wall somewhere.
func (s *Service) ArchiveLink(ctx context.Context, id int64, archived bool) (Link, error) {
	link, err := scanLink(s.pool.QueryRow(ctx, `
		UPDATE links SET archived_at = CASE WHEN $2 THEN COALESCE(archived_at, NOW()) END, updated_at = NOW()
		WHERE id = $1 RETURNING `+linkColumns, id, archived))
	if errors.Is(err, pgx.ErrNoRows) {
		return Link{}, errLinkNotFound
	}
	return link, err
}

// DeleteLink removes a link made by mistake. One that somebody has opened stays.
func (s *Service) DeleteLink(ctx context.Context, id int64) error {
	var exists, deleted bool
	err := s.pool.QueryRow(ctx, `
		WITH link AS (
			SELECT id, key FROM links WHERE id = $1
		), gone AS (
			DELETE FROM links USING link
			WHERE links.id = link.id
			  AND NOT EXISTS (SELECT 1 FROM web_visits WHERE link_id = link.id AND skip IS NULL)
			  AND NOT EXISTS (SELECT 1 FROM web_visit_days WHERE source = link.key)
			  AND NOT EXISTS (SELECT 1 FROM installs WHERE link_id = link.id)
			  AND NOT EXISTS (SELECT 1 FROM account_sources WHERE link_id = link.id)
			RETURNING links.id
		)
		SELECT EXISTS (SELECT 1 FROM link), EXISTS (SELECT 1 FROM gone)
	`, id).Scan(&exists, &deleted)
	switch {
	case err != nil:
		return err
	case !exists:
		return errLinkNotFound
	case !deleted:
		return errLinkInUse
	}
	return nil
}

// ---------- handlers, mounted behind httpx.AdminKeyMiddleware ----------

func writeLinks(w http.ResponseWriter, body any, err error) {
	switch {
	case err == nil:
		httpx.JSON(w, http.StatusOK, body)
	case errors.Is(err, errLinkInvalid):
		httpx.ErrorCode(w, http.StatusBadRequest, "link_invalid", "check the link's name, title and destination")
	case errors.Is(err, errLinkNotFound):
		httpx.ErrorCode(w, http.StatusNotFound, "link_not_found", "link not found")
	case errors.Is(err, errLinkTaken):
		httpx.ErrorCode(w, http.StatusConflict, "link_taken", "a link with this name exists")
	case errors.Is(err, errLinkInUse):
		httpx.ErrorCode(w, http.StatusConflict, "link_in_use", "this link has clicks, archive it instead")
	default:
		httpx.ErrorCode(w, http.StatusInternalServerError, "link_unavailable", "links are unavailable")
	}
}

// readLinkBody reads one small JSON document. An unknown field is a mistake in
// the page, and saying so beats saving half of what was typed.
func readLinkBody(w http.ResponseWriter, r *http.Request, into any) error {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(into); err != nil {
		return errLinkInvalid
	}
	if decoder.Decode(new(any)) != io.EOF {
		return errLinkInvalid
	}
	return nil
}

func linkID(r *http.Request) (int64, error) {
	id, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	if err != nil || id <= 0 {
		return 0, errLinkNotFound
	}
	return id, nil
}

// CreateLinks — POST /v1/admin/links.
func (h *Handler) CreateLinks(w http.ResponseWriter, r *http.Request) {
	var in NewLinks
	if err := readLinkBody(w, r, &in); err != nil {
		writeLinks(w, nil, err)
		return
	}
	links, err := h.svc.CreateLinks(r.Context(), in)
	writeLinks(w, map[string][]Link{"links": links}, err)
}

// UpdateLink — PUT /v1/admin/links/{id}.
func (h *Handler) UpdateLink(w http.ResponseWriter, r *http.Request) {
	id, err := linkID(r)
	var edit LinkEdit
	if err == nil {
		err = readLinkBody(w, r, &edit)
	}
	var link Link
	if err == nil {
		link, err = h.svc.UpdateLink(r.Context(), id, edit)
	}
	writeLinks(w, link, err)
}

// ArchiveLink — POST /v1/admin/links/{id}/archive {"archived": bool}.
func (h *Handler) ArchiveLink(w http.ResponseWriter, r *http.Request) {
	id, err := linkID(r)
	var in struct {
		Archived bool `json:"archived"`
	}
	if err == nil {
		err = readLinkBody(w, r, &in)
	}
	var link Link
	if err == nil {
		link, err = h.svc.ArchiveLink(r.Context(), id, in.Archived)
	}
	writeLinks(w, link, err)
}

// DeleteLink — POST /v1/admin/links/{id}/delete.
func (h *Handler) DeleteLink(w http.ResponseWriter, r *http.Request) {
	id, err := linkID(r)
	if err == nil {
		err = h.svc.DeleteLink(r.Context(), id)
	}
	writeLinks(w, map[string]bool{"deleted": err == nil}, err)
}
