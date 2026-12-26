package admin

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/httpx"
)

// CustomerPerson is who somebody is and where the operator stands with them. It
// is what a follow-up needs without opening another page.
type CustomerPerson struct {
	Name      string `json:"name"`
	Shop      string `json:"shop"`
	Phone     string `json:"phone"`
	Email     string `json:"email"`
	Number    string `json:"account_number"`
	Locale    string `json:"locale"`
	CreatedAt string `json:"created_at"`
	LastSeen  string `json:"last_seen"`
	// GoldUntil is set for everyone who has or had Gold. GoldKind says what the
	// latest day comes from: paid, store (Apple or Google) or gift.
	GoldUntil string `json:"gold_until"`
	GoldKind  string `json:"gold_kind"`
	// Outreach and the customer pages must know about each other, so nobody gets
	// the same message twice.
	MessagedAt     string `json:"messaged_at"`
	FollowUpOn     string `json:"follow_up_on"`
	FollowUpReason string `json:"follow_up_reason"`
	LastNote       string `json:"last_note"`
}

func isoTime(at *time.Time) string {
	if at == nil {
		return ""
	}
	return at.UTC().Format(time.RFC3339)
}

// goldCTE is the latest day of Gold each account ever had. $1 is not used here.
const goldCTE = `
	gold AS (
	  SELECT DISTINCT ON (account_id) account_id, until, kind FROM (
	    SELECT account_id, valid_until AS until, 'paid' AS kind, 1 AS rank FROM web_pro_subscriptions WHERE valid_until IS NOT NULL
	    UNION ALL
	    SELECT account_id, valid_until, 'store', 2 FROM kaata_store_customers WHERE valid_until IS NOT NULL
	    UNION ALL
	    SELECT account_id, expires_at, 'gift', 3 FROM web_pro_manual_grants WHERE revoked_at IS NULL
	  ) g ORDER BY account_id, until DESC, rank
	)`

// customerPeople describes the listed accounts. Names, shops and phones come
// from the same evidence as the People page.
func (s *Service) customerPeople(ctx context.Context, tx pgx.Tx, now time.Time, ids []string) (map[string]CustomerPerson, error) {
	people := make(map[string]CustomerPerson, len(ids))
	if len(ids) == 0 {
		return people, nil
	}
	rows, err := tx.Query(ctx, `
		WITH ids AS (SELECT unnest($1::uuid[]) AS id), `+goldCTE+`
		SELECT a.id::text, COALESCE(NULLIF(a.display_name, ''), a.name, ''), COALESCE(a.email, ''), a.account_number::text,
		  COALESCE(NULLIF(seen.locale, ''), a.locale, ''), a.created_at, GREATEST(seen.at, web.at), gold.until, COALESCE(gold.kind, ''),
		  chat.at, to_char(f.due_on, 'YYYY-MM-DD'), COALESCE(f.reason, ''), COALESCE(note.body, ''), COALESCE(seen.shop, '')
		FROM ids JOIN accounts a USING (id)
		LEFT JOIN LATERAL (
		  SELECT MAX(last_seen_at) AS at,
		    (array_agg(COALESCE(NULLIF(app_locale, ''), device_locale) ORDER BY last_seen_at DESC) FILTER (WHERE COALESCE(NULLIF(app_locale, ''), device_locale, '') <> ''))[1] AS locale,
		    (array_agg(shop_name ORDER BY last_seen_at DESC) FILTER (WHERE shop_name <> ''))[1] AS shop
		  FROM installs WHERE account_id = a.id
		) seen ON TRUE
		LEFT JOIN LATERAL (SELECT MAX(last_seen_at) AS at FROM web_workspace_days WHERE account_id = a.id AND last_seen_at <= $2) web ON TRUE
		LEFT JOIN gold ON gold.account_id = a.id
		LEFT JOIN customer_follow_ups f ON f.account_id = a.id
		LEFT JOIN LATERAL (SELECT MAX(created_at) AS at FROM customer_notes WHERE account_id = a.id AND kind = 'whatsapp') chat ON TRUE
		LEFT JOIN LATERAL (SELECT body FROM customer_notes WHERE account_id = a.id AND kind = 'note' ORDER BY id DESC LIMIT 1) note ON TRUE
	`, ids, now)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id string
		var p CustomerPerson
		var created time.Time
		var seen, gold, messaged *time.Time
		var due *string
		if err := rows.Scan(&id, &p.Name, &p.Email, &p.Number, &p.Locale, &created, &seen, &gold, &p.GoldKind,
			&messaged, &due, &p.FollowUpReason, &p.LastNote, &p.Shop); err != nil {
			rows.Close()
			return nil, err
		}
		p.CreatedAt, p.LastSeen, p.GoldUntil, p.MessagedAt = isoTime(&created), isoTime(seen), isoTime(gold), isoTime(messaged)
		if due != nil {
			p.FollowUpOn = *due
		}
		people[id] = p
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	profiles, err := auth.ReadOwnWebProfiles(ctx, tx, ids)
	if err != nil {
		return nil, err
	}
	for id, profile := range profiles {
		p, ok := people[id]
		if !ok {
			continue
		}
		if profile.Name != "" {
			p.Name = profile.Name
		}
		if p.Shop == "" {
			p.Shop = profile.ShopName
		}
		p.Phone = profile.Phone
		people[id] = p
	}
	return people, nil
}

// readMessagedPhones is every number a chat was opened with from a customer page
// and when. It looks at each number the account has, because the shop may have
// written another one on another phone.
func readMessagedPhones(ctx context.Context, tx pgx.Tx) (map[string]time.Time, error) {
	rows, err := tx.Query(ctx, `
		SELECT n.account_id::text, n.at, array_remove(array_agg(DISTINCT p.phone), NULL) FROM (
		  SELECT account_id, MAX(created_at) AS at FROM customer_notes WHERE kind = 'whatsapp' GROUP BY 1
		) n LEFT JOIN LATERAL (
		  SELECT phone_e164 AS phone FROM accounts WHERE id = n.account_id
		  UNION ALL
		  SELECT self_phone FROM installs WHERE account_id = n.account_id
		) p ON TRUE GROUP BY 1, 2
	`)
	if err != nil {
		return nil, err
	}
	at := map[string]time.Time{}
	out := map[string]time.Time{}
	ids := []string{}
	add := func(id, phone string) {
		if key, ok := normalizeOutreachPhone(phone); ok && at[id].After(out[key]) {
			out[key] = at[id]
		}
	}
	for rows.Next() {
		var id string
		var when time.Time
		var phones []string
		if err := rows.Scan(&id, &when, &phones); err != nil {
			rows.Close()
			return nil, err
		}
		at[id] = when
		ids = append(ids, id)
		for _, phone := range phones {
			add(id, phone)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	profiles, err := auth.ReadOwnWebProfiles(ctx, tx, ids)
	for id, profile := range profiles {
		add(id, profile.Phone)
	}
	return out, err
}

type CustomerNote struct {
	ID        int64  `json:"id"`
	Kind      string `json:"kind"`
	Body      string `json:"body"`
	CreatedAt string `json:"created_at"`
}

type CustomerSource struct {
	Key     string `json:"key"`
	Title   string `json:"title"`
	Channel string `json:"channel"`
	// Method is how it is known: play_referrer (Google Play said so), browser (the
	// account was opened in that browser) or ip_match (the same network, a guess).
	Method string `json:"method"`
	At     string `json:"at"`
}

type CustomerDevice struct {
	InstallID  string `json:"install_id"`
	Platform   string `json:"platform"`
	AppVersion string `json:"app_version"`
	// Name is the phone's model, or the browser and its system: what to ask
	// about when something does not work.
	Name      string `json:"name"`
	Locale    string `json:"locale"`
	FirstSeen string `json:"first_seen"`
	LastSeen  string `json:"last_seen"`
	Openings  int    `json:"openings"`
}

// Customer is what the customer page adds to the People list and the billing
// status, which it reads from their own endpoints.
type Customer struct {
	AccountID string            `json:"account_id"`
	Person    CustomerPerson    `json:"person"`
	Notes     []CustomerNote    `json:"notes"`
	Source    *CustomerSource   `json:"source"`
	Usage     []ProductUsageRow `json:"usage"`
	Devices   []CustomerDevice  `json:"devices"`
	// ActiveDays are the days in Kabul with an opening of the app or the website,
	// newest first, for twelve weeks.
	ActiveDays []string `json:"active_days"`
	// Outreach is empty when the number was never part of it.
	OutreachStatus string `json:"outreach_status"`
	OutreachAt     string `json:"outreach_at"`
	Today          string `json:"today"`
}

var (
	errCustomer        = errors.New("invalid request")
	errCustomerMissing = errors.New("this customer no longer exists")
)

func (s *Service) GetCustomer(ctx context.Context, id string) (Customer, error) {
	now := s.now()
	out := Customer{AccountID: id, Notes: []CustomerNote{}, Today: now.In(kabul).Format(time.DateOnly)}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return out, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	people, err := s.customerPeople(ctx, tx, now, []string{id})
	if err != nil {
		return out, err
	}
	person, ok := people[id]
	if !ok {
		return out, errCustomerMissing
	}
	out.Person = person
	if out.Notes, err = readCustomerNotes(ctx, tx, id); err != nil {
		return out, err
	}
	if out.Usage, _, err = s.readProductUsage(ctx, tx, now, id); err != nil {
		return out, err
	}

	// The browser's own answer is worth more than a guess from the network, and
	// Google Play's more than either.
	var source CustomerSource
	var at time.Time
	err = tx.QueryRow(ctx, `
		SELECT source, COALESCE(l.title, ''), COALESCE(l.channel, ''), method, at FROM (
		  SELECT source, link_id, 'browser' AS method, created_at AS at, 2 AS rank FROM account_sources WHERE account_id = $1::uuid
		  UNION ALL
		  SELECT source, link_id, COALESCE(link_method, attribution_method, 'ip_match'), first_seen_at,
		    CASE WHEN COALESCE(link_method, attribution_method) = 'play_referrer' THEN 1 ELSE 3 END
		  FROM installs WHERE account_id = $1::uuid AND source IS NOT NULL AND source <> ''
		) s LEFT JOIN links l ON l.id = s.link_id OR (s.link_id IS NULL AND l.key = lower(s.source))
		ORDER BY rank, at LIMIT 1
	`, id).Scan(&source.Key, &source.Title, &source.Channel, &source.Method, &at)
	if err == nil {
		source.At = isoTime(&at)
		out.Source = &source
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return out, err
	}

	rows, err := tx.Query(ctx, `
		WITH `+installReportingCTEs+`
		SELECT install_id::text, reported_platform, COALESCE(app_version, ''),
		  COALESCE(NULLIF(device_model, ''), concat_ws(', ', NULLIF(browser, ''), NULLIF(system, ''))),
		  COALESCE(NULLIF(app_locale, ''), device_locale, ''), first_seen_at, last_seen_at, COALESCE(check_in_count, 0)
		FROM report_classified_installs WHERE account_id = $1::uuid ORDER BY last_seen_at DESC LIMIT 50
	`, id)
	if err != nil {
		return out, err
	}
	if out.Devices, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (CustomerDevice, error) {
		var d CustomerDevice
		var first, last time.Time
		err := row.Scan(&d.InstallID, &d.Platform, &d.AppVersion, &d.Name, &d.Locale, &first, &last, &d.Openings)
		d.FirstSeen, d.LastSeen = isoTime(&first), isoTime(&last)
		return d, err
	}); err != nil {
		return out, err
	}
	rows, err = tx.Query(ctx, `
		SELECT to_char(day, 'YYYY-MM-DD') FROM (
		  SELECT a.active_date AS day FROM admin_active_days a JOIN installs i USING (install_id) WHERE i.account_id = $1::uuid
		  UNION
		  SELECT active_day FROM web_workspace_days WHERE account_id = $1::uuid
		) d WHERE day > $2::date - 84 AND day <= $2::date ORDER BY day DESC
	`, id, out.Today)
	if err != nil {
		return out, err
	}
	if out.ActiveDays, err = pgx.CollectRows(rows, pgx.RowTo[string]); err != nil {
		return out, err
	}
	if key, ok := normalizeOutreachPhone(person.Phone); ok {
		var contacted *time.Time
		err := tx.QueryRow(ctx, `SELECT status, contacted_at FROM outreach_contacts WHERE phone_e164 = $1`, key).Scan(&out.OutreachStatus, &contacted)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return out, err
		}
		out.OutreachAt = isoTime(contacted)
	}
	return out, nil
}

func readCustomerNotes(ctx context.Context, tx pgx.Tx, id string) ([]CustomerNote, error) {
	rows, err := tx.Query(ctx, `SELECT id, kind, body, created_at FROM customer_notes WHERE account_id = $1::uuid ORDER BY id DESC LIMIT 200`, id)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (CustomerNote, error) {
		var note CustomerNote
		var at time.Time
		err := row.Scan(&note.ID, &note.Kind, &note.Body, &at)
		note.CreatedAt = isoTime(&at)
		return note, err
	})
}

// missingAccount turns a refused reference to an account into a clear answer.
func missingAccount(err error) error {
	var refused *pgconn.PgError
	if errors.As(err, &refused) && refused.Code == "23503" {
		return errCustomerMissing
	}
	return err
}

func (s *Service) AddCustomerNote(ctx context.Context, id, kind, body string) (CustomerNote, error) {
	note := CustomerNote{Kind: kind, Body: strings.TrimSpace(outreachText(body, 2000))}
	if note.Body == "" || (kind != "note" && kind != "whatsapp") {
		return note, errCustomer
	}
	var at time.Time
	err := s.pool.QueryRow(ctx, `INSERT INTO customer_notes (account_id, kind, body, created_at) VALUES ($1::uuid, $2, $3, $4) RETURNING id, created_at`,
		id, kind, note.Body, s.now()).Scan(&note.ID, &at)
	note.CreatedAt = isoTime(&at)
	return note, missingAccount(err)
}

func (s *Service) DeleteCustomerNote(ctx context.Context, id string, note int64) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM customer_notes WHERE id = $2 AND account_id = $1::uuid AND kind = 'note'`, id, note)
	if err == nil && tag.RowsAffected() == 0 {
		return errCustomerMissing
	}
	return err
}

// SetFollowUp replaces the customer's follow-up. An empty day removes it.
func (s *Service) SetFollowUp(ctx context.Context, id, dueOn, reason string) error {
	if dueOn == "" {
		_, err := s.pool.Exec(ctx, `DELETE FROM customer_follow_ups WHERE account_id = $1::uuid`, id)
		return err
	}
	day, err := time.Parse(time.DateOnly, dueOn)
	today, _ := time.Parse(time.DateOnly, s.now().In(kabul).Format(time.DateOnly))
	if err != nil || day.Before(today) || day.After(today.AddDate(2, 0, 0)) {
		return errCustomer
	}
	_, err = s.pool.Exec(ctx, `
		INSERT INTO customer_follow_ups (account_id, due_on, reason, updated_at) VALUES ($1::uuid, $2::date, $3, $4)
		ON CONFLICT (account_id) DO UPDATE SET due_on = EXCLUDED.due_on, reason = EXCLUDED.reason, updated_at = EXCLUDED.updated_at
	`, id, dueOn, strings.TrimSpace(outreachText(reason, 200)), s.now())
	return missingAccount(err)
}

// CustomerMessages are the operator's own wordings for a chat, by
// message.<reason>.<language>. The Outreach setting endpoint saves them.
type CustomerMessages struct {
	Messages map[string]string `json:"messages"`
	Lang     string            `json:"lang"` // the language to start with; "" follows the customer's app
}

func (s *Service) GetCustomerMessages(ctx context.Context) (CustomerMessages, error) {
	out := CustomerMessages{Messages: map[string]string{}}
	rows, err := s.pool.Query(ctx, `SELECT key, value FROM outreach_settings WHERE starts_with(key, 'message.') OR key = 'pref.customer_lang'`)
	if err != nil {
		return out, err
	}
	var key, value string
	_, err = pgx.ForEachRow(rows, []any{&key, &value}, func() error {
		if key == "pref.customer_lang" {
			out.Lang = value
		} else {
			out.Messages[key] = value
		}
		return nil
	})
	return out, err
}

// ---------- HTTP ----------

// CustomerMessages — GET /v1/admin/customers/messages.
func (h *Handler) CustomerMessages(w http.ResponseWriter, r *http.Request) {
	messages, err := h.svc.GetCustomerMessages(r.Context())
	writeCustomer(w, messages, err)
}

func customerID(r *http.Request) (string, error) {
	id, err := uuid.Parse(chi.URLParam(r, "account_id"))
	if err != nil || id == uuid.Nil {
		return "", errCustomer
	}
	return id.String(), nil
}

func readCustomerBody(w http.ResponseWriter, r *http.Request, into any) error {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 12<<10))
	decoder.DisallowUnknownFields()
	if decoder.Decode(into) != nil || decoder.Decode(new(any)) != io.EOF {
		return errCustomer
	}
	return nil
}

func writeCustomer(w http.ResponseWriter, value any, err error) {
	w.Header().Set("Cache-Control", "no-store")
	switch {
	case err == nil:
		httpx.JSON(w, http.StatusOK, value)
	case errors.Is(err, errCustomer):
		httpx.Error(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, errCustomerMissing):
		httpx.Error(w, http.StatusNotFound, err.Error())
	default:
		httpx.Error(w, http.StatusInternalServerError, "customer query failed")
	}
}

type customerOK struct {
	OK bool `json:"ok"`
}

// Customer — GET /v1/admin/customers/{account_id}.
func (h *Handler) Customer(w http.ResponseWriter, r *http.Request) {
	id, err := customerID(r)
	var customer Customer
	if err == nil {
		customer, err = h.svc.GetCustomer(r.Context(), id)
	}
	writeCustomer(w, customer, err)
}

// CustomerNote — POST /v1/admin/customers/{account_id}/notes {kind, body}.
func (h *Handler) CustomerNote(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Kind string `json:"kind"`
		Body string `json:"body"`
	}
	id, err := customerID(r)
	if err == nil {
		err = readCustomerBody(w, r, &body)
	}
	var note CustomerNote
	if err == nil {
		note, err = h.svc.AddCustomerNote(r.Context(), id, body.Kind, body.Body)
	}
	writeCustomer(w, note, err)
}

// DeleteCustomerNote — DELETE /v1/admin/customers/{account_id}/notes/{note_id}.
func (h *Handler) DeleteCustomerNote(w http.ResponseWriter, r *http.Request) {
	id, err := customerID(r)
	note, noteErr := strconv.ParseInt(chi.URLParam(r, "note_id"), 10, 64)
	if err == nil && noteErr != nil {
		err = errCustomer
	}
	if err == nil {
		err = h.svc.DeleteCustomerNote(r.Context(), id, note)
	}
	writeCustomer(w, customerOK{true}, err)
}

// CustomerFollowUp — PUT /v1/admin/customers/{account_id}/follow-up {due_on, reason}.
func (h *Handler) CustomerFollowUp(w http.ResponseWriter, r *http.Request) {
	var body struct {
		DueOn  string `json:"due_on"`
		Reason string `json:"reason"`
	}
	id, err := customerID(r)
	if err == nil {
		err = readCustomerBody(w, r, &body)
	}
	if err == nil {
		err = h.svc.SetFollowUp(r.Context(), id, strings.TrimSpace(body.DueOn), body.Reason)
	}
	writeCustomer(w, customerOK{true}, err)
}
