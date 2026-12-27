package tabs

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/httpx"
	applocale "github.com/matee/kaata-backend/internal/locale"
	"github.com/matee/kaata-backend/internal/metal"
)

// Re-evaluate access for EVERY read/mark-read. A previously subscribed device,
// forwarded link, removed member or unrelated account cannot read this inbox.
const inboxAccess = `((p.account_id=$1::uuid AND NOT EXISTS(
 SELECT 1 FROM vault_members removed WHERE removed.vault_id=p.vault_id
 AND removed.account_id=$1::uuid AND removed.revoked_at IS NOT NULL)) OR EXISTS (
 SELECT 1 FROM vault_members vm WHERE vm.vault_id=p.vault_id
 AND vm.account_id=$1::uuid AND vm.accepted_at IS NOT NULL AND vm.revoked_at IS NULL))
 AND NOT vault_limited(p.vault_id,$1::uuid)
 AND n.actor_account_id IS DISTINCT FROM $1::uuid`

type InboxItem struct {
	ID                 string `json:"id"`
	TabID              string `json:"tab_id"`
	Role               string `json:"role"`
	Rev                int64  `json:"rev"`
	Kind               string `json:"kind"`
	EntryID            string `json:"entry_id"`
	ActorAccountID     string `json:"actor_account_id,omitempty"`
	RecipientAccountID string `json:"recipient_account_id,omitempty"`
	SourceID           string `json:"source_id,omitempty"`
	VaultID            string `json:"vault_id,omitempty"`
	Body               string `json:"body"`
	CreatedAtMS        int64  `json:"created_at_ms"`
	Read               bool   `json:"read"`
}
type InboxPage struct {
	Items         []InboxItem `json:"items"`
	Unread        int         `json:"unread"`
	RequestUnread int         `json:"request_unread"`
	NextBefore    string      `json:"next_before"`
	LatestID      string      `json:"latest_id"`
}

func (h *Handler) Inbox(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		writeServiceError(w, ErrAuthRequired)
		return
	}
	before := int64(0)
	if v := r.URL.Query().Get("before"); v != "" {
		var err error
		before, err = strconv.ParseInt(v, 10, 64)
		if err != nil || before <= 0 {
			httpx.ErrorCode(w, 400, "invalid_cursor", "invalid cursor")
			return
		}
	}
	page, err := h.svc.listInbox(r.Context(), claims.AccountID, r.URL.Query().Get("locale"), before, inboxConnectionKinds(r))
	if err != nil {
		writeServiceError(w, err)
		return
	}
	httpx.JSON(w, 200, page)
}

func inboxConnectionKinds(r *http.Request) []string {
	query := r.URL.Query()
	if query.Get("include_connection_events") == "1" {
		return connectionEventKinds
	}
	if query.Get("include_connections") != "1" {
		return nil
	}
	kinds := []string{"friend_accepted"}
	if query.Get("include_vault_invite_results") == "1" {
		kinds = append(kinds, "vault_invite_rejected")
	}
	if query.Get("include_vault_invite_acceptances") == "1" {
		kinds = append(kinds, "vault_invite_accepted")
	}
	return kinds
}

func (s *Service) listInbox(ctx context.Context, accountID, locale string, before int64, connectionKinds []string) (InboxPage, error) {
	page := InboxPage{Items: []InboxItem{}}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return page, err
	}
	defer tx.Rollback(ctx)
	// Keep old clients' counts and cursors scoped to rows they can display.
	err = tx.QueryRow(ctx, `SELECT tabs.unread+connections.unread,GREATEST(tabs.latest,connections.latest)::text,connections.request_unread FROM (
 SELECT COUNT(*) FILTER (WHERE nr.notification_id IS NULL AND NOT (n.event_kind='entry_created'
   AND EXISTS (SELECT 1 FROM tab_entries e WHERE e.id=n.entry_id AND e.replaced_by_entry_id IS NOT NULL))) AS unread,COALESCE(MAX(n.id),0) AS latest
 FROM tab_notifications n JOIN tab_parties p ON p.tab_id=n.tab_id AND p.role=n.recipient_role
 LEFT JOIN tab_notification_reads nr ON nr.notification_id=n.id AND nr.account_id=$1::uuid
 WHERE `+inboxAccess+`
 ) tabs CROSS JOIN (
 SELECT COUNT(*) FILTER (WHERE n.read_at IS NULL AND `+connectionNoticeCurrentSQL+`) AS unread,COALESCE(MAX(n.id),0) AS latest,
 COUNT(*) FILTER (WHERE n.read_at IS NULL AND n.event_kind IN('friend_requested','vault_invite_requested','shared_invite_requested') AND `+connectionNoticeCurrentSQL+`) AS request_unread
 FROM account_connection_notifications n WHERE n.recipient_account_id=$1::uuid AND n.event_kind=ANY($2::text[])
 AND `+connectionNoticeAccessSQL+`
 ) connections`, accountID, connectionKinds).Scan(&page.Unread, &page.LatestID, &page.RequestUnread)
	if err != nil {
		return page, err
	}
	rows, err := tx.Query(ctx, `(
 SELECT n.id,n.tab_id::text,n.recipient_role,n.rev,n.event_kind,
 COALESCE(n.entry_id::text,''),n.actor_label,n.created_at,
 nr.notification_id IS NOT NULL OR (n.event_kind='entry_created' AND e.replaced_by_entry_id IS NOT NULL),
 COALESCE(e.amount_minor,0),COALESCE(e.direction,''),t.currency,COALESCE(n.proposed_minor,0),COALESCE(n.proposed_direction,''),n.reminder_ended,
 COALESCE((SELECT vm.role IN ('owner','manager','editor') FROM vault_members vm WHERE vm.vault_id=p.vault_id
   AND vm.account_id=$1::uuid AND vm.accepted_at IS NOT NULL AND vm.revoked_at IS NULL),p.account_id=$1::uuid,FALSE)
   AND t.recording_mode='review' AND COALESCE(e.status='pending',FALSE) AND e.voided_by_entry_id IS NULL,
 ''::text,''::text,''::text,''::text,''::text,''::text
 FROM tab_notifications n JOIN tab_parties p ON p.tab_id=n.tab_id AND p.role=n.recipient_role
 JOIN tabs t ON t.id=n.tab_id LEFT JOIN tab_entries e ON e.id=n.entry_id AND e.tab_id=n.tab_id
 LEFT JOIN tab_notification_reads nr ON nr.notification_id=n.id AND nr.account_id=$1::uuid
 WHERE `+inboxAccess+` AND ($2::bigint=0 OR n.id<$2) ORDER BY n.id DESC LIMIT 51
 ) UNION ALL (
 SELECT n.id,''::text,''::text,0,n.event_kind,''::text,n.actor_label,n.created_at,(n.read_at IS NOT NULL OR NOT (`+connectionNoticeCurrentSQL+`)),
 0,''::text,''::text,0,''::text,FALSE,FALSE,n.actor_account_id::text,COALESCE(n.vault_label,''),n.recipient_account_id::text,n.source_id::text,COALESCE(n.vault_id::text,''),COALESCE(n.detail,'')
 FROM account_connection_notifications n
 WHERE n.recipient_account_id=$1::uuid AND n.event_kind=ANY($3::text[]) AND ($2::bigint=0 OR n.id<$2)
 AND `+connectionNoticeAccessSQL+`
 ORDER BY n.id DESC LIMIT 51
 ) ORDER BY id DESC LIMIT 51`, accountID, before, connectionKinds)
	if err != nil {
		return page, err
	}
	defer rows.Close()
	for rows.Next() {
		var item InboxItem
		var id int64
		var at time.Time
		var actor, direction, currency, vault, detail string
		var amount int64
		var proposed noticeChange
		var canReview bool
		if err = rows.Scan(&id, &item.TabID, &item.Role, &item.Rev, &item.Kind, &item.EntryID, &actor, &at, &item.Read, &amount, &direction, &currency, &proposed.minor, &proposed.direction, &proposed.reminderEnded, &canReview, &item.ActorAccountID, &vault, &item.RecipientAccountID, &item.SourceID, &item.VaultID, &detail); err != nil {
			return page, err
		}
		item.ID = strconv.FormatInt(id, 10)
		item.CreatedAtMS = at.UnixMilli()
		if item.SourceID != "" {
			item.Body = connectionNoticeBody(item.Kind, locale, actor, vault, detail)
		} else {
			item.Body = detailedPushBody(item.Kind, locale, actor, amount, direction, currency, item.Role, canReview, proposed)
		}
		page.Items = append(page.Items, item)
	}
	if err = rows.Err(); err != nil {
		return page, err
	}
	rows.Close()
	if len(page.Items) > 50 {
		page.Items = page.Items[:50]
		page.NextBefore = page.Items[49].ID
	}
	return page, tx.Commit(ctx)
}

// ReadInbox marks notices read for the calling ACCOUNT. Exactly one selector
// is accepted (400 invalid_body otherwise):
//
//	{id}                   one notice by inbox id
//	{through}              every notice with id <= through (mark all)
//	{tab_id, entry_id}     every notice of that tab about that tally, any kind
//	{tab_id, rev}          the notice at (tab_id, rev)
//	{tab_id, through_rev}  every notice of that tab with rev <= through_rev
//
// The tab selectors exist because "handled means read": a phone that opened
// the tally from an OS notification, reviewed it, or showed the contact's
// screen knows the tab and a rev or entry, not the inbox id. Every form is
// filtered by inboxAccess, so an outsider marks nothing on anyone's rows, and
// reads are per row: a notice created after the mark is a new unread row.
// `marked` is the number of rows newly marked (0 when they were already read).
func (h *Handler) ReadInbox(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		writeServiceError(w, ErrAuthRequired)
		return
	}
	var req struct {
		ID         string      `json:"id"`
		Through    string      `json:"through"`
		TabID      string      `json:"tab_id"`
		EntryID    string      `json:"entry_id"`
		Rev        json.Number `json:"rev"`
		ThroughRev json.Number `json:"through_rev"`
	}
	if !decodeBody(w, r, &req) {
		return
	}
	where, args, ok := inboxReadSelector(req.ID, req.Through, req.TabID, req.EntryID, string(req.Rev), string(req.ThroughRev))
	if !ok {
		httpx.ErrorCode(w, 400, "invalid_body", "provide exactly one of: id, through, tab_id+entry_id, tab_id+rev, tab_id+through_rev")
		return
	}
	markTabs := `INSERT INTO tab_notification_reads(notification_id,account_id)
 SELECT n.id,$1::uuid FROM tab_notifications n
 JOIN tab_parties p ON p.tab_id=n.tab_id AND p.role=n.recipient_role
 WHERE ` + inboxAccess + ` AND ` + where + `
 ON CONFLICT DO NOTHING`
	params := append([]any{claims.AccountID}, args...)
	if kinds := inboxConnectionKinds(r); req.TabID == "" && len(kinds) > 0 {
		var marked int64
		err := h.svc.pool.QueryRow(r.Context(), `WITH tabs AS (`+markTabs+` RETURNING 1), connections AS (
 UPDATE account_connection_notifications n SET read_at=NOW()
 WHERE n.recipient_account_id=$1::uuid AND n.read_at IS NULL AND n.event_kind=ANY($3::text[])
 AND `+connectionNoticeAccessSQL+` AND `+where+` RETURNING 1
 ) SELECT (SELECT COUNT(*) FROM tabs)+(SELECT COUNT(*) FROM connections)`, append(params, kinds)...).Scan(&marked)
		if err != nil {
			writeServiceError(w, err)
			return
		}
		httpx.JSON(w, 200, map[string]any{"ok": true, "marked": marked})
		return
	}
	tag, err := h.svc.pool.Exec(r.Context(), markTabs, params...)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	httpx.JSON(w, 200, map[string]any{"ok": true, "marked": tag.RowsAffected()})
}

// inboxReadSelector validates one read body and returns its predicate over
// `n` with $2… placeholders ($1 is the account). ok is false for zero or
// several selectors, a tab_id/entry_id that is not a uuid, or an id, cursor
// or revision that is not a positive integer. rev/through_rev arrive as
// json.Number text, so a JSON number and a numeric string both work — the
// id/through forms are strings on the wire and a client may mirror that.
func inboxReadSelector(id, through, tabID, entryID, rev, throughRev string) (string, []any, bool) {
	positive := func(v string) (int64, bool) {
		n, err := strconv.ParseInt(v, 10, 64)
		return n, err == nil && n > 0
	}
	forms := 0
	for _, present := range []bool{id != "", through != "", entryID != "", rev != "", throughRev != ""} {
		if present {
			forms++
		}
	}
	if forms != 1 {
		return "", nil, false
	}
	if tabID == "" {
		switch {
		case id != "":
			n, ok := positive(id)
			return "n.id=$2", []any{n}, ok
		case through != "":
			n, ok := positive(through)
			return "n.id<=$2", []any{n}, ok
		}
		return "", nil, false
	}
	if _, err := uuid.Parse(tabID); err != nil {
		return "", nil, false
	}
	switch {
	case entryID != "":
		if _, err := uuid.Parse(entryID); err != nil {
			return "", nil, false
		}
		return "n.tab_id=$2::uuid AND n.entry_id=$3::uuid", []any{tabID, entryID}, true
	case rev != "":
		n, ok := positive(rev)
		return "n.tab_id=$2::uuid AND n.rev=$3", []any{tabID, n}, ok
	case throughRev != "":
		n, ok := positive(throughRev)
		return "n.tab_id=$2::uuid AND n.rev<=$3", []any{tabID, n}, ok
	}
	return "", nil, false
}

func notificationLabel(label string) string {
	// Bound payload size; remove direction overrides/newlines from user input.
	label = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) {
			return -1
		}
		return r
	}, label)
	runes := []rune(strings.TrimSpace(label))
	if len(runes) > 60 {
		runes = append(runes[:60], '…')
	}
	return string(runes)
}

func friendAcceptedBody(locale, actor string) string {
	actor = notificationLabel(actor)
	if actor != "" {
		actor = "\u2068" + actor + "\u2069"
	}
	switch applocale.Normalize(locale) {
	case "fa":
		if actor == "" {
			return "درخواست دوستی شما پذیرفته شد."
		}
		return actor + " درخواست دوستی شما را پذیرفت."
	case "ps":
		if actor == "" {
			return "ستاسو د ملګرتیا غوښتنه ومنل شوه."
		}
		return actor + " ستاسو د ملګرتیا غوښتنه ومنله."
	default:
		if actor == "" {
			return "Your friend request was accepted."
		}
		return actor + " accepted your friend request."
	}
}

func vaultInviteRejectedBody(locale, actor, vault string) string {
	actor, vault = notificationLabel(actor), notificationLabel(vault)
	if actor != "" {
		actor = "\u2068" + actor + "\u2069"
	}
	if vault == "" {
		vault = "Kaata"
	}
	vault = "\u2068" + vault + "\u2069"
	switch applocale.Normalize(locale) {
	case "fa":
		if actor == "" {
			return "دعوت شما برای پیوستن به " + vault + " رد شد."
		}
		return actor + " دعوت شما برای پیوستن به " + vault + " را رد کرد."
	case "ps":
		if actor == "" {
			return vault + " ته ستاسو بلنه رد شوه."
		}
		return actor + " " + vault + " ته ستاسو بلنه رد کړه."
	default:
		if actor == "" {
			return "Your invitation to " + vault + " was declined."
		}
		return actor + " declined your invitation to " + vault + "."
	}
}

func vaultInviteAcceptedBody(locale, actor, vault string) string {
	actor, vault = notificationLabel(actor), notificationLabel(vault)
	if actor != "" {
		actor = "\u2068" + actor + "\u2069"
	}
	if vault == "" {
		vault = "Kaata"
	}
	vault = "\u2068" + vault + "\u2069"
	switch applocale.Normalize(locale) {
	case "fa":
		if actor == "" {
			return "دعوت شما برای پیوستن به " + vault + " پذیرفته شد."
		}
		return actor + " دعوت شما برای پیوستن به " + vault + " را پذیرفت."
	case "ps":
		if actor == "" {
			return vault + " ته ستاسو بلنه ومنل شوه."
		}
		return actor + " " + vault + " ته ستاسو بلنه ومنله."
	default:
		if actor == "" {
			return "Your invitation to " + vault + " was accepted."
		}
		return actor + " accepted your invitation to " + vault + "."
	}
}

func detailedPushBody(kind, locale, actor string, minor int64, direction, currency, recipient string, canReview bool, change ...noticeChange) string {
	if kind == "shared_due" {
		// The original tally amount may differ from the remaining balance.
		// Identify the other party without claiming that amount is owed.
		body := pushBodyFor(kind, locale, false)
		if label := notificationLabel(actor); label != "" {
			return "\u2068" + label + "\u2069: " + body
		}
		return body
	}
	if kind == "settled" || kind == "unlinked" {
		return tabLifecycleBody(kind, locale, actor)
	}
	locale = applocale.Normalize(locale)
	actor = notificationLabel(actor)
	if actor == "" {
		if locale == "ps" {
			actor = "بل لوری"
		} else if locale == "fa" {
			actor = "طرف مقابل"
		} else {
			actor = "The other party"
		}
	}
	actor = "\u2068" + actor + "\u2069"
	if minor <= 0 {
		if request := proposalRequestBody(kind, locale, actor, ""); request != "" {
			return request
		}
		return actor + ": " + pushBodyFor(kind, locale, canReview)
	}
	currency = metal.Unit(currency, locale)
	amount := signedNoticeAmount(minor, direction, currency, recipient)
	if kind == "entry_correction_requested" || kind == "entry_removal_requested" {
		if kind == "entry_correction_requested" && len(change) > 0 && change[0].minor > 0 {
			amount = changedAmounts(locale, amount, signedNoticeAmount(change[0].minor, change[0].direction, currency, recipient))
		}
		return proposalRequestBody(kind, locale, actor, amount)
	}
	message := proposalMessage(kind, locale)
	direct := kind == "entry_created" && len(change) > 0 && change[0].minor > 0
	if direct {
		switch locale {
		case "fa":
			message = "ثبت را تغییر داد."
			if canReview {
				message += " قبول یا رد کنید."
			}
		case "ps":
			message = "راکړه ورکړه بدله کړه."
			if canReview {
				message += " ویې منئ یا یې رد کړئ."
			}
		default:
			message = "Changed a tally."
			if canReview {
				message += " Accept or reject it."
			}
		}
	}
	if message != "" {
		if len(change) > 0 && change[0].reminderEnded {
			switch locale {
			case "fa":
				message += " یادآوری پرداخت لغو شد."
			case "ps":
				message += " د تادیې یادونه لغوه شوه."
			default:
				message += " The payment reminder was cancelled."
			}
		}
		if len(change) > 0 && change[0].minor > 0 {
			other := signedNoticeAmount(change[0].minor, change[0].direction, currency, recipient)
			if direct {
				amount, other = other, amount
			}
			amount = changedAmounts(locale, amount, other)
		}
		return actor + ": " + message + " (" + amount + ")"
	}
	if locale == "ps" {
		switch kind {
		case "entry_created":
			if !canReview {
				return fmt.Sprintf("%s یوه راکړه ورکړه (%s) زیاته کړه.", actor, amount)
			}
			return fmt.Sprintf("%s یوه راکړه ورکړه (%s) زیاته کړه. ویې منئ یا یې رد کړئ.", actor, amount)
		case "entry_accepted":
			return fmt.Sprintf("ستاسو راکړه ورکړه (%s) د %s له خوا ومنل شوه.", amount, actor)
		case "entry_rejected":
			return fmt.Sprintf("ستاسو راکړه ورکړه (%s) د %s له خوا رد شوه. په پاتې حساب کې نه شمېرل کېږي.", amount, actor)
		case "entry_voided":
			return fmt.Sprintf("%s یوه راکړه ورکړه (%s) لغوه کړه.", actor, amount)
		case "entry_removal_approved":
			return fmt.Sprintf("%s د راکړې ورکړې (%s) لرې کول تایید کړل.", actor, amount)
		case "entry_removal_declined":
			return fmt.Sprintf("%s د راکړې ورکړې (%s) د لرې کولو غوښتنه رد کړه.", actor, amount)
		}
	}
	if locale == "fa" {
		switch kind {
		case "entry_created":
			if !canReview {
				return fmt.Sprintf("%s یک ثبت %s افزود.", actor, amount)
			}
			return fmt.Sprintf("%s یک ثبت %s افزود. قبول یا رد کنید.", actor, amount)
		case "entry_accepted":
			return fmt.Sprintf("ثبت %s شما توسط %s قبول شد.", amount, actor)
		case "entry_rejected":
			return fmt.Sprintf("ثبت %s شما توسط %s رد شد؛ در مانده حساب نمی‌شود.", amount, actor)
		case "entry_voided":
			return fmt.Sprintf("ثبت %s توسط %s لغو شد.", amount, actor)
		case "entry_removal_approved":
			return fmt.Sprintf("%s حذف ثبت %s را تأیید کرد.", actor, amount)
		case "entry_removal_declined":
			return fmt.Sprintf("%s درخواست حذف ثبت %s را رد کرد.", actor, amount)
		}
	}
	switch kind {
	case "entry_created":
		if !canReview {
			return fmt.Sprintf("%s added a tally (%s).", actor, amount)
		}
		return fmt.Sprintf("%s added a tally (%s). Accept or reject it.", actor, amount)
	case "entry_accepted":
		return fmt.Sprintf("Your tally (%s) was accepted by %s.", amount, actor)
	case "entry_rejected":
		return fmt.Sprintf("Your tally (%s) was rejected by %s. Excluded from the balance.", amount, actor)
	case "entry_voided":
		return fmt.Sprintf("%s voided a tally (%s).", actor, amount)
	case "entry_removal_approved":
		return fmt.Sprintf("%s approved removing a tally (%s).", actor, amount)
	case "entry_removal_declined":
		return fmt.Sprintf("%s declined to remove a tally (%s).", actor, amount)
	}
	return actor + ": " + pushBodyFor(kind, locale, canReview)
}

type noticeChange struct {
	reminderEnded bool
	minor     int64
	direction string
}

func signedNoticeAmount(minor int64, direction, currency, recipient string) string {
	sign := "−"
	if (direction == "a_to_b" && recipient == "a") || (direction == "b_to_a" && recipient == "b") {
		sign = "+"
	}
	return "\u2066" + sign + formatMinor(minor) + " " + currency + "\u2069"
}

// Both old and new inboxes render the server's text. Never attach a legacy
// accept/reject action to a proposal about an already accepted tally.
func proposalMessage(kind, locale string) string {
	var en, fa, ps string
	switch kind {
	case "entry_correction_approved":
		en, fa, ps = "Correction approved.", "اصلاح ثبت تأیید شد.", "سمون ومنل شو."
	case "entry_correction_declined":
		en, fa, ps = "Correction declined.", "درخواست اصلاح رد شد.", "د سمون غوښتنه رد شوه."
	case "entry_correction_withdrawn":
		en, fa, ps = "Correction request withdrawn.", "درخواست اصلاح پس گرفته شد.", "د سمون غوښتنه بېرته واخیستل شوه."
	case "entry_removal_withdrawn":
		en, fa, ps = "Removal request withdrawn.", "درخواست حذف پس گرفته شد.", "د لرې کولو غوښتنه بېرته واخیستل شوه."
	default:
		return ""
	}
	switch applocale.Normalize(locale) {
	case "fa":
		return fa
	case "ps":
		return ps
	default:
		return en
	}
}
