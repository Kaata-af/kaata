package tabs

// Push is a delivery hint, never the ledger. Mutations enqueue inside their
// transaction; the worker sends actor + tally amount, never balances, notes,
// invitation tokens or authority to accept a tally. Inbox history is independent.
import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	applocale "github.com/matee/kaata-backend/internal/locale"
	"io"
	"log"
	"net/http"
	"regexp"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/httpx"
)

type pushClient struct {
	client               *http.Client
	baseURL, accessToken string
}

var expoTokenRE = regexp.MustCompile(`^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$`)

// StartPush is configured once before serving HTTP. Disabled unless the
// deployment explicitly enables it after configuring EAS FCM/APNs keys.
func (s *Service) StartPush(ctx context.Context, enabled bool, accessToken string) {
	if !enabled {
		return
	}
	s.push = &pushClient{client: &http.Client{Timeout: 8 * time.Second}, baseURL: "https://exp.host/--/api/v2/push", accessToken: accessToken}
	go func() {
		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for {
			for n := 0; n < 100 && ctx.Err() == nil; n++ {
				more, err := s.deliverPush(ctx)
				if err != nil {
					log.Printf("tabs push: delivery attempt failed (%T)", err)
					break
				}
				accountMore, accountErr := s.deliverAccountPush(ctx)
				if accountErr != nil {
					log.Printf("account push: delivery attempt failed (%T)", accountErr)
				}
				if !more && !accountMore {
					break
				}
			}
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
		}
	}()
}

// Notifications registers/refreshes this installation for this party, or
// unregisters when token is empty (permission revoked). Party auth is required.
func (h *Handler) Notifications(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	p, ok := h.partyOr404(w, r)
	if !ok {
		return
	}
	var req struct {
		InstallID   string          `json:"install_id"`
		Token       string          `json:"token"`
		Locale      string          `json:"locale"`
		Preferences json.RawMessage `json:"preferences"`
	}
	if !decodeBody(w, r, &req) {
		return
	}
	if _, err := uuid.Parse(req.InstallID); err != nil || (req.Token != "" && !expoTokenRE.MatchString(req.Token)) {
		httpx.ErrorCode(w, 400, "invalid_body", "invalid notification registration")
		return
	}
	var preferences []byte
	if len(req.Preferences) != 0 {
		policy, err := decodeNotificationPreferences(req.Preferences)
		if err != nil {
			httpx.ErrorCode(w, 400, "invalid_body", "invalid notification preferences")
			return
		}
		preferences, err = json.Marshal(policy)
		if err != nil {
			writeServiceError(w, err)
			return
		}
	}
	req.Locale = applocale.Normalize(req.Locale)
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		writeServiceError(w, ErrAuthRequired)
		return
	}
	// A client-supplied installation id cannot subscribe or overwrite another
	// phone. Bind delivery to the installation authenticated by this session.
	req.InstallID = claims.InstallID
	if req.Token == "" {
		_, err := h.svc.pool.Exec(r.Context(), `DELETE FROM tab_push_subscriptions WHERE tab_id=$1::uuid AND role=$2 AND install_id=$3::uuid`, p.TabID, p.Role, req.InstallID)
		if err != nil {
			writeServiceError(w, err)
			return
		}
	} else {
		tx, err := h.svc.pool.Begin(r.Context())
		if err != nil {
			writeServiceError(w, err)
			return
		}
		defer tx.Rollback(r.Context())
		// An Expo token identifies one physical app installation. A reinstall
		// or account switch must not retain delivery under an older identity.
		if _, err = tx.Exec(r.Context(), "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", req.Token); err == nil {
			_, err = tx.Exec(r.Context(), "DELETE FROM tab_push_subscriptions WHERE token=$1 AND (install_id<>$2::uuid OR account_id IS DISTINCT FROM $3::uuid)", req.Token, req.InstallID, claims.AccountID)
		}
		if err != nil {
			writeServiceError(w, err)
			return
		}
		_, err = tx.Exec(r.Context(), `INSERT INTO tab_push_subscriptions
   (tab_id,role,install_id,token,locale,account_id,capability_hash,preferences)
   VALUES($1::uuid,$2,$3::uuid,$4,$5,$6::uuid,$7,$8::jsonb)
   ON CONFLICT(tab_id,role,install_id) DO UPDATE SET token=EXCLUDED.token,
    locale=EXCLUDED.locale,account_id=EXCLUDED.account_id,capability_hash=EXCLUDED.capability_hash,
    preferences=CASE WHEN tab_push_subscriptions.account_id IS DISTINCT FROM EXCLUDED.account_id
      THEN EXCLUDED.preferences ELSE COALESCE(EXCLUDED.preferences,tab_push_subscriptions.preferences) END,
    renewed_at=NOW()`,
			p.TabID, p.Role, req.InstallID, req.Token, req.Locale, claims.AccountID, nil, preferences)
		if err == nil {
			err = tx.Commit(r.Context())
		}
		if err != nil {
			writeServiceError(w, err)
			return
		}
	}
	// Persist privacy choices and revocations even while the provider is off;
	// enabling push later must not resurrect an installation's old policy.
	out := map[string]any{"enabled": h.svc.push != nil}
	// The phones from 2.3.0 to 3.3.6 want the group in every answer about an account
	// of one. Without it they took this for a failure and asked again every minute.
	var group *string
	var mode string
	if err := h.svc.pool.QueryRow(r.Context(), "SELECT group_id::text,recording_mode FROM tabs WHERE id=$1::uuid", p.TabID).Scan(&group, &mode); err == nil && group != nil {
		out["tab"] = map[string]string{"id": p.TabID, "group_id": *group, "recording_mode": mode}
	}
	httpx.JSON(w, 200, out)
}

type pushEvent struct {
	ProposedMinor     int64
	ProposedDirection string
	ReminderEnded     bool
	Kind, EntryID  string
	ActorAccountID *string
	ActorInstallID *string
	// A group mutation changes every currency leg, but represents one action.
	// Secondary legs still advance their revisions without duplicate alerts.
	Suppress bool
	// Background reminders still produce durable history when push is off.
	InboxOnly bool
}

func (p Party) actorAccount() *string {
	if p.ActorAccountID != "" {
		return &p.ActorAccountID
	}
	// Service-internal legacy callers may hold only a directly bound party.
	if p.MemberRole == "" {
		return p.AccountID
	}
	return nil
}
func (p Party) pushEvent(kind, entryID string) pushEvent {
	return pushEvent{Kind: kind, EntryID: entryID, ActorAccountID: p.actorAccount(), ActorInstallID: p.ActorInstallID}
}

func queuePush(ctx context.Context, tx pgx.Tx, tabID, actor string, rev int64, events ...pushEvent) error {
	event := pushEvent{Kind: "updated"}
	if len(events) > 0 {
		event = events[0]
	}
	if event.Suppress {
		return nil
	}

	// Also persist when no device has granted push permission. A delivery job
	// can expire or be deleted without erasing the user's notification history.
	_, err := tx.Exec(ctx, `INSERT INTO tab_notifications(tab_id,rev,recipient_role,event_kind,entry_id,actor_label,actor_account_id,actor_install_id,proposed_minor,proposed_direction,reminder_ended)
 SELECT $1::uuid,$2,CASE WHEN $3='a' THEN 'b' ELSE 'a' END,$4,NULLIF($5,'')::uuid,
 CASE WHEN $4='shared_due' THEN label ELSE COALESCE((SELECT COALESCE(display_name, name) FROM accounts WHERE id=$6::uuid),'') END,$6::uuid,$7::uuid,NULLIF($8::bigint,0),NULLIF($9::text,''),$10
 FROM tab_parties WHERE tab_id=$1::uuid AND role=$3 ON CONFLICT DO NOTHING`,
		tabID, rev, actor, event.Kind, event.EntryID, event.ActorAccountID, event.ActorInstallID, event.ProposedMinor, event.ProposedDirection, event.ReminderEnded)
	if err != nil || event.InboxOnly {
		return err
	}
	// Evaluate personal choices when the event happens as well as at delivery.
	// Unmuting before the worker runs must not replay activity that was muted.
	// Malformed preferences suppress only the alert, never the financial event.
	rows, err := tx.Query(ctx, `SELECT id::text,preferences FROM tab_push_subscriptions
 WHERE tab_id=$1::uuid AND role<>$2 AND renewed_at>NOW()-INTERVAL '30 days'
 AND account_id IS DISTINCT FROM $3::uuid AND install_id IS DISTINCT FROM $4::uuid
 AND NOT EXISTS(SELECT 1 FROM tab_parties p
   WHERE p.tab_id=tab_push_subscriptions.tab_id AND p.role=tab_push_subscriptions.role
   AND vault_limited(p.vault_id,tab_push_subscriptions.account_id))
 AND NOT EXISTS(SELECT 1 FROM tab_parties p JOIN vault_members removed ON removed.vault_id=p.vault_id
   WHERE p.tab_id=tab_push_subscriptions.tab_id AND p.role=tab_push_subscriptions.role
   AND removed.account_id=tab_push_subscriptions.account_id AND removed.revoked_at IS NOT NULL
   AND NOT EXISTS(SELECT 1 FROM vault_members active WHERE active.vault_id=removed.vault_id
     AND active.account_id=removed.account_id AND active.accepted_at IS NOT NULL AND active.revoked_at IS NULL))`,
		tabID, actor, event.ActorAccountID, event.ActorInstallID)
	if err != nil {
		return err
	}
	eligible := []string{}
	now := time.Now()
	for rows.Next() {
		var subscriptionID string
		var raw []byte
		if err := rows.Scan(&subscriptionID, &raw); err != nil {
			rows.Close()
			return err
		}
		// A legacy installation without a saved policy has no way to
		// mute this new category. It can still read the inbox notice.
		if event.Kind == "shared_due" && len(raw) == 0 {
			continue
		}
		if len(raw) > 0 {
			policy, err := decodeNotificationPreferences(raw)
			if err != nil || !policy.permits(event.Kind, now) {
				continue
			}
		}
		eligible = append(eligible, subscriptionID)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	if len(eligible) == 0 {
		return nil
	}
	_, err = tx.Exec(ctx, `INSERT INTO tab_push_outbox(subscription_id,rev,event_kind,entry_id)
  SELECT id,$2,$4,NULLIF($5,'')::uuid FROM tab_push_subscriptions WHERE tab_id=$1::uuid AND role<>$3
   AND renewed_at>NOW()-INTERVAL '30 days'
 AND account_id IS DISTINCT FROM $6::uuid AND install_id IS DISTINCT FROM $7::uuid
 AND id=ANY($8::uuid[])
 ON CONFLICT DO NOTHING`, tabID, rev, actor, event.Kind, event.EntryID, event.ActorAccountID, event.ActorInstallID, eligible)
	return err
}

type pushTicket struct {
	Status  string `json:"status"`
	ID      string `json:"id"`
	Details struct {
		Error string `json:"error"`
	} `json:"details"`
}

func pushPayload(token, body string, data map[string]any) map[string]any {
	return map[string]any{"to": token, "title": "Kaata", "body": body,
		"sound": "default", "channelId": "tab-updates", "ttl": 86400, "data": data}
}

func (p *pushClient) post(ctx context.Context, path string, body any, out any) error {
	raw, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, "POST", p.baseURL+path, bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	if p.accessToken != "" {
		req.Header.Set("Authorization", "Bearer "+p.accessToken)
	}
	res, err := p.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return fmt.Errorf("push HTTP %d", res.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(res.Body, 64<<10)).Decode(out)
}

// One leased job per transaction, so concurrent workers cannot send the
// same revision together. An ambiguous network failure can deliver twice;
// the stable tab_id/rev lets clients dedupe. Receipt success is provider
// acceptance, not a promise that a person saw the notification.
//
// `valid` is decided at lease time, not enqueue time, because the world
// moves between the two. Beyond the subscription/credential/membership
// checks, "handled means read": a notice the subscription's account already
// read in the app (a review reads it server-side) must not ring the phone
// afterwards, and an entry_created request to review a tally is moot once
// that tally is reviewed or voided. Notification-only recorded tallies need
// no review and remain eligible. Closure stops new tally requests but does
// not silence unlink notices or valid decisions on earlier pending entries.
// An invalid job is deleted.
func (s *Service) deliverPush(ctx context.Context) (bool, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx)
	var id, rev int64
	var subID, tabID, role, token, locale, kind, entryID string
	var canReview bool
	var receipt *string
	var attempts int
	var valid bool
	var preferencesJSON []byte
	var entryStatus string
	err = tx.QueryRow(ctx, `SELECT o.id,o.rev,o.subscription_id::text,s.tab_id::text,s.role,s.token,s.locale,
  o.receipt_id,o.attempts,o.event_kind,COALESCE(o.entry_id::text,''),s.preferences,
  COALESCE((SELECT e.status FROM tab_entries e WHERE e.id=o.entry_id AND e.tab_id=s.tab_id),''),
  (t.recording_mode='review' AND COALESCE((SELECT vm.role IN ('owner','manager','editor') FROM vault_members vm
    WHERE vm.vault_id=p.vault_id AND vm.account_id=s.account_id AND vm.accepted_at IS NOT NULL AND vm.revoked_at IS NULL),s.account_id=p.account_id,FALSE)),
	  s.renewed_at>NOW()-INTERVAL '30 days' AND o.created_at>NOW()-INTERVAL '24 hours'
	  AND NOT vault_limited(p.vault_id,s.account_id)
	  AND (t.closed_at IS NULL OR o.event_kind IN ('settled','unlinked','invitation_accepted','invitation_declined','entry_accepted','entry_rejected','entry_voided','entry_removal_approved','entry_removal_declined','entry_removal_withdrawn','entry_correction_approved','entry_correction_declined','entry_correction_withdrawn'))
	  AND EXISTS(SELECT 1 FROM auth_credentials ac WHERE ac.install_id=s.install_id AND ac.account_id=s.account_id AND ac.revoked_at IS NULL)
 AND NOT EXISTS(SELECT 1 FROM vault_members removed WHERE removed.vault_id=p.vault_id
   AND removed.account_id=s.account_id AND removed.revoked_at IS NOT NULL
   AND NOT EXISTS(SELECT 1 FROM vault_members active WHERE active.vault_id=removed.vault_id
     AND active.account_id=removed.account_id AND active.accepted_at IS NOT NULL AND active.revoked_at IS NULL))
 AND NOT EXISTS(SELECT 1 FROM tab_notifications n WHERE n.tab_id=s.tab_id AND n.rev=o.rev
   AND (n.actor_account_id=s.account_id OR n.actor_install_id=s.install_id))
 AND NOT EXISTS(SELECT 1 FROM tab_notifications n JOIN tab_notification_reads nr ON nr.notification_id=n.id
   WHERE n.tab_id=s.tab_id AND n.rev=o.rev AND nr.account_id=s.account_id)
 AND (o.event_kind<>'entry_created' OR EXISTS(SELECT 1 FROM tab_entries e JOIN tabs t ON t.id=e.tab_id
   WHERE e.id=o.entry_id AND e.tab_id=s.tab_id AND e.status IN ('pending','recorded') AND e.voided_by_entry_id IS NULL AND t.closed_at IS NULL))
 AND (o.event_kind<>'entry_correction_requested' OR EXISTS(SELECT 1 FROM tab_entries e
   WHERE e.id=o.entry_id AND e.tab_id=s.tab_id AND e.rev=o.rev AND e.correction_request_id IS NOT NULL))
 AND (o.event_kind<>'entry_removal_requested' OR EXISTS(SELECT 1 FROM tab_entries e
   WHERE e.id=o.entry_id AND e.tab_id=s.tab_id AND e.rev=o.rev AND (e.removal_state='pending' OR
     (e.kind='opening' AND EXISTS (SELECT 1 FROM tab_entry_removal_requests r
       WHERE r.id=e.correction_request_id AND r.replacement IS NULL AND r.state='pending')))))
	  AND COALESCE((
   (s.account_id IS NOT NULL AND (s.account_id=p.account_id OR EXISTS(
    SELECT 1 FROM vault_members vm WHERE vm.vault_id=p.vault_id AND vm.account_id=s.account_id
      AND vm.accepted_at IS NOT NULL AND vm.revoked_at IS NULL)))), FALSE)
  FROM tab_push_outbox o JOIN tab_push_subscriptions s ON s.id=o.subscription_id
  JOIN tabs t ON t.id=s.tab_id
  JOIN tab_parties p ON p.tab_id=s.tab_id AND p.role=s.role
  WHERE o.next_at<=NOW() ORDER BY o.next_at,o.id LIMIT 1 FOR UPDATE OF o,s SKIP LOCKED`).Scan(
		&id, &rev, &subID, &tabID, &role, &token, &locale, &receipt, &attempts, &kind, &entryID, &preferencesJSON, &entryStatus, &canReview, &valid)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	var preferences *NotificationPreferences
	// The subscription is leased with the job. Saving a newer preference waits
	// for an in-flight send, so it cannot acknowledge before an old policy sends.
	if len(preferencesJSON) != 0 {
		policy, policyErr := decodeNotificationPreferences(preferencesJSON)
		if policyErr != nil {
			// A malformed policy cannot cause an unexpected private preview or
			// audible alert. A future successful registration replaces it.
			valid = false
		} else {
			preferences = &policy
			valid = valid && policy.permits(kind, time.Now())
			canReview = canReview && policy.allowsReviewActions()
		}
	}
	if valid && kind == "shared_due" && receipt == nil {
		// A payment, rejection or removal may have landed while the job
		// was queued or awaiting a provider retry.
		balance, err := outstanding(ctx, tx, tabID, entryID)
		if err != nil {
			return false, err
		}
		valid = preferences != nil && balance.deliverable()
	}
	canReview = canReview && (kind != "entry_created" || entryStatus == "pending")
	if !valid {
		_, err = tx.Exec(ctx, `DELETE FROM tab_push_outbox WHERE id=$1`, id)
	} else {
		var ticket pushTicket
		var sendErr error
		if receipt == nil {
			body := pushBodyFor(kind, locale, canReview)
			var actor, direction, currency, notificationID string
			var actorID *string
			var minor int64
			var proposed noticeChange
			err = tx.QueryRow(ctx, `SELECT n.actor_label,COALESCE(e.amount_minor,0),COALESCE(e.direction,''),t.currency,n.id::text,n.actor_account_id::text,
 COALESCE(n.proposed_minor,0),COALESCE(n.proposed_direction,''),n.reminder_ended
 FROM tab_notifications n JOIN tabs t ON t.id=n.tab_id
 LEFT JOIN tab_entries e ON e.id=n.entry_id AND e.tab_id=n.tab_id
 WHERE n.tab_id=$1::uuid AND n.rev=$2`, tabID, rev).Scan(&actor, &minor, &direction, &currency, &notificationID, &actorID, &proposed.minor, &proposed.direction, &proposed.reminderEnded)
			if err != nil && !errors.Is(err, pgx.ErrNoRows) {
				return false, err
			}
			if err == nil {
				body = detailedPushBody(kind, locale, actor, minor, direction, currency, role, canReview, proposed)
			}
			if preferences != nil {
				body = notificationBodyWithPreferences(*preferences, kind, locale, actor, minor, direction, currency, role, canReview, proposed)
			}
			data := map[string]any{"tab_id": tabID, "rev": rev, "kind": kind, "role": role}
			if notificationID != "" {
				data["notification_id"] = notificationID
			}
			if actorID != nil {
				data["actor_account_id"] = *actorID
			}
			if entryID != "" {
				data["entry_id"] = entryID
			}
			payload := notificationPayloadWithPreferences(token, body, data, preferences)
			stable := "kaata-tab-" + uuid.NewSHA1(uuid.NameSpaceOID, []byte(fmt.Sprintf("%s:%s:%s:%d", subID, tabID, role, rev))).String()
			payload["collapseId"], payload["tag"] = stable, stable
			if kind == "entry_created" && canReview {
				// Do not put buttons on an entry already reviewed/voided/closed.
				var current bool
				err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM tab_entries e JOIN tabs t ON t.id=e.tab_id
				 WHERE e.id=$1::uuid AND e.tab_id=$2::uuid AND e.rev=$3 AND e.status='pending'
				 AND e.voided_by_entry_id IS NULL AND t.closed_at IS NULL)`, entryID, tabID, rev).Scan(&current)
				if err != nil {
					return false, err
				}
				if current {
					payload["categoryId"] = "tab-review-" + locale
				}
			}
			var answer struct {
				Data pushTicket `json:"data"`
			}
			sendErr = s.push.post(ctx, "/send", payload, &answer)
			ticket = answer.Data
		} else {
			var answer struct {
				Data map[string]pushTicket `json:"data"`
			}
			sendErr = s.push.post(ctx, "/getReceipts", map[string]any{"ids": []string{*receipt}}, &answer)
			ticket = answer.Data[*receipt]
		}
		switch {
		case sendErr == nil && ticket.Details.Error == "DeviceNotRegistered":
			_, err = tx.Exec(ctx, `DELETE FROM tab_push_subscriptions WHERE id=$1::uuid AND token=$2`, subID, token)
		case sendErr == nil && ticket.Status == "ok" && receipt != nil:
			_, err = tx.Exec(ctx, `DELETE FROM tab_push_outbox WHERE id=$1`, id)
		case sendErr == nil && ticket.Status == "ok" && ticket.ID != "":
			_, err = tx.Exec(ctx, `UPDATE tab_push_outbox SET receipt_id=$2,next_at=NOW()+INTERVAL '15 minutes' WHERE id=$1`, id, ticket.ID)
		case sendErr == nil && ticket.Status == "error" && attempts >= 1:
			// The provider rejected the message (negative ticket or receipt) and
			// this job has already failed once. Nothing but an unregistered
			// device (handled above) is fixed by sending again, so a second
			// negative answer drops the job instead of re-sending in a loop.
			_, err = tx.Exec(ctx, `DELETE FROM tab_push_outbox WHERE id=$1`, id)
		case sendErr == nil && receipt != nil && ticket.Status == "":
			// The receipt is not there yet (Expo can lag past the first look).
			// Not a failure: look again in a while WITHOUT counting an attempt,
			// or a slow receipt would use up the one re-send a negative answer
			// is allowed and the next negative receipt would drop the job cold.
			_, err = tx.Exec(ctx, `UPDATE tab_push_outbox SET next_at=NOW()+INTERVAL '15 minutes' WHERE id=$1`, id)
		default:
			// Never log a provider message: it can contain the device token.
			delay := time.Minute * time.Duration(1<<min(attempts, 6))
			// A negative receipt needs ONE new send; an HTTP/network failure
			// keeps its backoff. Both count as the attempt they are.
			if receipt != nil && ticket.Status == "error" {
				receipt = nil
			}
			_, err = tx.Exec(ctx, `UPDATE tab_push_outbox SET attempts=attempts+1,receipt_id=$2,next_at=NOW()+$3::interval WHERE id=$1`, id, receipt, fmt.Sprintf("%d seconds", int(delay.Seconds())))
		}
	}
	if err != nil {
		return false, err
	}
	return true, tx.Commit(ctx)
}

// Each amount is isolated individually. Keep the comparison itself in
// the reader's language and direction, including the old-first Pashto form.
func changedAmounts(locale, old, next string) string {
	switch locale {
	case "fa":
		return next + " به‌جای " + old
	case "ps":
		return "د " + old + " پر ځای " + next
	default:
		return next + " instead of " + old
	}
}

// Use the same wording for inbox and push. The caller has already
// stripped unsafe label characters and isolated names and signed amounts.
// An empty actor is a private preview. No amounts go into name-only previews.
func proposalRequestBody(kind, locale, actor, amounts string) string {
	if kind != "entry_correction_requested" && kind != "entry_removal_requested" {
		return ""
	}
	fix := kind == "entry_correction_requested"
	if amounts != "" {
		if fix {
			amounts = ": " + amounts
		} else {
			amounts = " (" + amounts + ")"
		}
	}
	switch applocale.Normalize(locale) {
	case "fa":
		if actor == "" {
			actor = "طرف مقابل"
		}
		if fix {
			return actor + " می‌خواهد این ثبت اصلاح شود" + amounts + ". اگر درخواست را نمی‌بینید، کاتا را تازه کنید."
		}
		return actor + " می‌خواهد این ثبت حذف شود" + amounts + "."
	case "ps":
		if actor == "" {
			actor = "بل لوری"
		}
		if fix {
			return actor + " غواړي دا ثبت سم شي" + amounts + ". که غوښتنه نه وینئ، کاټه تازه کړئ."
		}
		return actor + " غواړي دا ثبت ړنګ شي" + amounts + "."
	default:
		if actor == "" {
			actor = "The other party"
		}
		if fix {
			return actor + " asks to correct this tally" + amounts + ". Update Kaata if you can't see the request."
		}
		return actor + " asks to delete this tally" + amounts + "."
	}
}

func pushBody(kind, locale string) string { return pushBodyFor(kind, locale, true) }

// pushBodyFor words a notice for its reader. Only someone who may review (the
// party's own account, or an owner/manager/editor of its kaata) is asked to
// accept or reject; a clerk or viewer is told what happened (audit #7).
func pushBodyFor(kind, locale string, canReview bool) string {
	if message := proposalRequestBody(kind, locale, "", ""); message != "" {
		return message
	}
	if message := proposalMessage(kind, locale); message != "" {
		return message
	}
	if kind == "settled" || kind == "unlinked" {
		return tabLifecycleBody(kind, locale, "")
	}
	locale = applocale.Normalize(locale)
	if kind == "shared_due" {
		switch locale {
		case "fa":
			return "وقت بررسی ثبت مشترک شما رسیده است."
		case "ps":
			return "ستاسو د ګډ حساب د کتلو وخت دی."
		default:
			return "It’s time to check your shared tally."
		}
	}
	if kind == "invitation_accepted" || kind == "invitation_declined" {
		return sharedInvitationResultBody(kind, locale)
	}
	if locale == "ps" {
		if kind == "entry_created" && !canReview {
			return "ستاسو په ګډ حساب کې نوې راکړه ورکړه زیاته شوه."
		}
		switch kind {
		case "entry_created":
			return "ستاسو په ګډ حساب کې نوې راکړه ورکړه زیاته شوه. ویې منئ یا یې رد کړئ."
		case "entry_accepted":
			return "ستاسو راکړه ورکړه ومنل شوه."
		case "entry_rejected":
			return "ستاسو راکړه ورکړه رد شوه او نور په پاتې حساب کې نه شمېرل کېږي."
		case "entry_voided":
			return "ستاسو په ګډ حساب کې یوه راکړه ورکړه لغوه شوه."
		case "entry_removal_approved":
			return "یوه راکړه ورکړه د دواړو په هوکړه له ګډ حسابه لرې شوه."
		case "entry_removal_declined":
			return "د راکړې ورکړې د لرې کولو غوښتنه رد شوه."
		}
		return "ستاسو ګډ حساب تازه شوی دی."
	}
	if kind == "entry_created" && !canReview {
		if locale == "fa" {
			return "یک ثبت نو در حساب مشترک اضافه شد."
		}
		return "A new tally was added to your shared account."
	}
	if locale == "fa" {
		switch kind {
		case "entry_created":
			return "یک ثبت نو در حساب مشترک دارید. آن را قبول یا رد کنید."
		case "entry_accepted":
			return "ثبت شما قبول شد."
		case "entry_rejected":
			return "ثبت شما رد شد و دیگر در ماندهٔ حساب حساب نمی‌شود."
		case "entry_voided":
			return "یک ثبت در حساب مشترک لغو شد."
		case "entry_removal_approved":
			return "یک ثبت با توافق دو طرف از حساب مشترک حذف شد."
		case "entry_removal_declined":
			return "درخواست حذف ثبت رد شد."
		}
		return "حساب مشترک شما به‌روز شده است."
	}
	switch kind {
	case "entry_created":
		return "A new tally was added to your shared account. Accept or reject it."
	case "entry_accepted":
		return "Your tally was accepted."
	case "entry_rejected":
		return "Your tally was rejected and no longer counts toward the balance."
	case "entry_voided":
		return "A tally on your shared account was voided."
	case "entry_removal_approved":
		return "A tally was removed from your shared account by agreement."
	case "entry_removal_declined":
		return "A request to remove a shared tally was declined."
	}
	return "Your shared account has an update."
}
