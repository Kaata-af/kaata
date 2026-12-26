package admin

import (
	"cmp"
	"context"
	"errors"
	"net/http"
	"regexp"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/matee/kaata-backend/internal/httpx"
)

// Today is the operator's own list: whom to write to and why, worked out from
// what happened. One person sells, supports and builds Kaata, so the list only
// holds what is worth a message today, and each task disappears when it is done.

// TodayTask is one reason to act. Its key names the event, so finishing it does
// not hide the same customer's next event.
type TodayTask struct {
	Key       string `json:"key"`
	Kind      string `json:"kind"`
	AccountID string `json:"account_id,omitempty"`
	// At is the moment the task is about: the last day of Gold, the start of a
	// checkout, the last time a product was used.
	At       string   `json:"at,omitempty"`
	Reason   string   `json:"reason,omitempty"`
	Products []string `json:"products,omitempty"`
	Days     int      `json:"days,omitempty"`
	Plan     string   `json:"plan,omitempty"`
	Amount   int64    `json:"amount_minor,omitempty"`
	Invoice  string   `json:"invoice,omitempty"`
	Count    int      `json:"count,omitempty"`
	Waiting  int      `json:"waiting,omitempty"`
}

type Today struct {
	GeneratedAt string                    `json:"generated_at"`
	Today       string                    `json:"today"`
	Tasks       []TodayTask               `json:"tasks"`
	People      map[string]CustomerPerson `json:"people"`
	// Later counts the tasks put off to another day, Done the ones finished today.
	Later int `json:"later"`
	Done  int `json:"done_today"`
}

// taskOrder is also the order on the page: promises first, then money, then
// people who are about to be lost, then people who could become customers.
var taskOrder = []string{
	"follow_up", "checkout", "gold_ending", "invoice", "gold_ended", "gift_ending",
	"welcome", "gold_quiet", "quiet", "lead", "proposals", "outreach",
}

const (
	goldEndingDays = 7
	goldEndedDays  = 14
	checkoutDays   = 7
	welcomeDays    = 3
	leadDays       = 8  // of the last 30, in one product
	quietDays      = 5  // ever, in one product
	maxPeopleTasks = 25 // of each kind that is only a suggestion
)

func (s *Service) GetToday(ctx context.Context) (Today, error) {
	now := s.now()
	day := now.In(kabul).Format(time.DateOnly)
	out := Today{GeneratedAt: now.UTC().Format(time.RFC3339), Today: day, Tasks: []TodayTask{}}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return out, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	hidden := map[string]bool{}
	rows, err := tx.Query(ctx, `
		SELECT key, hidden_until IS NULL OR hidden_until > $1::date, hidden_until > $1::date,
		  hidden_until IS NULL AND (updated_at AT TIME ZONE 'Asia/Kabul')::date = $1::date
		FROM operator_tasks
	`, day)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var key string
		var hide, doneToday bool
		var later *bool
		if err := rows.Scan(&key, &hide, &later, &doneToday); err != nil {
			rows.Close()
			return out, err
		}
		hidden[key] = hide
		if later != nil && *later {
			out.Later++
		}
		if doneToday {
			out.Done++
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	var followedUp int
	if err := tx.QueryRow(ctx, `SELECT COUNT(*) FROM customer_notes WHERE kind = 'done' AND (created_at AT TIME ZONE 'Asia/Kabul')::date = $1::date`, day).Scan(&followedUp); err != nil {
		return out, err
	}
	out.Done += followedUp
	add := func(task TodayTask) bool {
		if hidden[task.Key] {
			return false
		}
		out.Tasks = append(out.Tasks, task)
		return true
	}

	// Promises, money and Gold, each found by one query with the same columns.
	rows, err = tx.Query(ctx, `
		WITH `+reportExclusionCTEs+`, `+goldCTE+`, people AS (
		  SELECT id FROM accounts WHERE disabled_at IS NULL AND pending_delete_at IS NULL
		    AND id::text NOT IN (SELECT id FROM report_excluded_accounts)
		), counted AS (
		  SELECT account_id, id, recorded_at AS at, plan_id FROM web_pro_manual_payments WHERE cancelled_at IS NULL
		  UNION ALL
		  SELECT account_id, id, COALESCE(paid_at, updated_at), plan_id FROM web_pro_orders WHERE status = 'paid' AND cancelled_at IS NULL
		)
		SELECT 'follow_up' AS kind, 'follow_up:' || f.account_id || ':' || f.due_on AS key, f.account_id::text,
		  (f.due_on::timestamp AT TIME ZONE 'Asia/Kabul') AS at, f.reason, '' AS plan, 0::bigint AS amount, '' AS invoice
		FROM customer_follow_ups f JOIN people p ON p.id = f.account_id WHERE f.due_on <= $3::date
		UNION ALL
		-- Somebody opened the payment page and did not pay. Half an hour later they
		-- are not on it any more, and a week later they have forgotten it.
		SELECT 'checkout', 'checkout:' || o.id, o.account_id::text, o.created_at, '', o.plan_id, o.amount_minor, ''
		FROM web_pro_orders o JOIN people p ON p.id = o.account_id
		WHERE o.status IN ('creating', 'pending') AND o.created_at BETWEEN $2::timestamptz - make_interval(days => $4) AND $2::timestamptz - INTERVAL '30 minutes'
		  AND NOT EXISTS (SELECT 1 FROM web_pro_orders newer WHERE newer.account_id = o.account_id AND newer.created_at > o.created_at)
		  AND NOT EXISTS (SELECT 1 FROM counted c WHERE c.account_id = o.account_id AND c.at > o.created_at)
		UNION ALL
		SELECT CASE WHEN g.until <= $2 THEN 'gold_ended' WHEN g.kind = 'gift' THEN 'gift_ending' ELSE 'gold_ending' END,
		  CASE WHEN g.until <= $2 THEN 'gold_ended:' ELSE 'gold_ending:' END || g.account_id || ':' || (g.until AT TIME ZONE 'Asia/Kabul')::date,
		  g.account_id::text, g.until, g.kind, '', 0, ''
		FROM gold g JOIN people p ON p.id = g.account_id
		WHERE g.until > $2::timestamptz - make_interval(days => $5) AND g.until <= $2::timestamptz + make_interval(days => $6)
		  -- Apple and Google renew by themselves until the last day has passed.
		  AND (g.kind <> 'store' OR g.until <= $2)
		UNION ALL
		SELECT 'invoice', 'invoice:' || i.id, i.account_id::text,
		  COALESCE((i.due_on + 1)::timestamp AT TIME ZONE 'Asia/Kabul', i.issued_at), '', i.plan_id, i.amount_minor, i.number
		FROM web_pro_invoices i JOIN people p ON p.id = i.account_id
		WHERE i.paid_at IS NULL AND i.voided_at IS NULL
		  AND (i.due_on < $3::date OR (i.due_on IS NULL AND i.issued_at < $2::timestamptz - INTERVAL '3 days'))
		UNION ALL
		-- The first payment is the best day to say hello.
		SELECT 'welcome', 'welcome:' || c.account_id, c.account_id::text, c.at, '', c.plan_id, 0, ''
		FROM (SELECT DISTINCT ON (account_id) * FROM counted ORDER BY account_id, at) c JOIN people p ON p.id = c.account_id
		WHERE c.at > $2::timestamptz - make_interval(days => $7)
		  AND NOT EXISTS (SELECT 1 FROM customer_notes n WHERE n.account_id = c.account_id AND n.kind = 'whatsapp' AND n.created_at > c.at)
		ORDER BY 4 DESC, 2
	`, s.operatorAccountIDs, now, day, checkoutDays, goldEndedDays, goldEndingDays, welcomeDays)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var task TodayTask
		var at time.Time
		if err := rows.Scan(&task.Kind, &task.Key, &task.AccountID, &at, &task.Reason, &task.Plan, &task.Amount, &task.Invoice); err != nil {
			rows.Close()
			return out, err
		}
		task.At = isoTime(&at)
		add(task)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}

	usage, _, err := s.readProductUsage(ctx, tx, now, "")
	if err != nil {
		return out, err
	}
	if err := s.addPeopleTasks(ctx, tx, now, usage, add); err != nil {
		return out, err
	}

	var proposals, waiting, unanswered int
	if err := tx.QueryRow(ctx, `
		SELECT (SELECT COUNT(*) FROM sponsor_proposals WHERE status = 'new'),
		  COUNT(*) FILTER (WHERE pending_since IS NOT NULL),
		  COUNT(*) FILTER (WHERE pending_since IS NULL AND status = 'sent' AND contacted_at <= $1::timestamptz - make_interval(secs => $2))
		FROM outreach_contacts
	`, now, outreachFollowUpAfter.Seconds()).Scan(&proposals, &waiting, &unanswered); err != nil {
		return out, err
	}
	if proposals > 0 {
		add(TodayTask{Kind: "proposals", Key: "proposals", Count: proposals})
	}
	if waiting+unanswered > 0 {
		add(TodayTask{Kind: "outreach", Key: "outreach", Waiting: waiting, Count: unanswered})
	}

	slices.SortStableFunc(out.Tasks, func(a, b TodayTask) int {
		return cmp.Compare(slices.Index(taskOrder, a.Kind), slices.Index(taskOrder, b.Kind))
	})
	ids := []string{}
	for _, task := range out.Tasks {
		if task.AccountID != "" && !slices.Contains(ids, task.AccountID) {
			ids = append(ids, task.AccountID)
		}
	}
	out.People, err = s.customerPeople(ctx, tx, now, ids)
	return out, err
}

// addPeopleTasks finds the customers who went quiet and the free ones who use a
// product so much that Gold is worth offering.
func (s *Service) addPeopleTasks(ctx context.Context, tx pgx.Tx, now time.Time, usage []ProductUsageRow, add func(TodayTask) bool) error {
	type customer struct {
		active, quiet []string
		days, days30  int
		last          string
	}
	byID := map[string]*customer{}
	order := []string{}
	for _, row := range usage {
		c := byID[row.AccountID]
		if c == nil {
			c = &customer{last: row.LastAt}
			byID[row.AccountID] = c
			order = append(order, row.AccountID)
		}
		if row.Stage == "quiet" && row.Days >= quietDays {
			c.quiet = append(c.quiet, row.Product)
		}
		if row.Stage == "active" || row.Stage == "new" {
			c.active = append(c.active, row.Product)
			c.days30 = max(c.days30, row.Days30)
		}
		c.days = max(c.days, row.Days)
	}
	rows, err := tx.Query(ctx, `
		WITH `+reportExclusionCTEs+`, `+goldCTE+`, seen AS (
		  SELECT account_id, MAX(at) AS at FROM (
		    SELECT account_id, last_seen_at AS at FROM installs WHERE account_id IS NOT NULL
		    UNION ALL
		    SELECT account_id, last_seen_at FROM web_workspace_days
		  ) s GROUP BY 1
		)
		SELECT g.account_id::text, COALESCE(seen.at, g.until)
		FROM gold g JOIN accounts a ON a.id = g.account_id LEFT JOIN seen ON seen.account_id = g.account_id
		WHERE g.until > $2::timestamptz AND a.disabled_at IS NULL AND a.pending_delete_at IS NULL
		  AND a.id::text NOT IN (SELECT id FROM report_excluded_accounts)
	`, s.operatorAccountIDs, now)
	if err != nil {
		return err
	}
	gold := map[string]time.Time{}
	goldOrder := []string{}
	for rows.Next() {
		var id string
		var seen time.Time
		if err := rows.Scan(&id, &seen); err != nil {
			rows.Close()
			return err
		}
		gold[id] = seen
		goldOrder = append(goldOrder, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	// Someone who pays and stays away does not renew. The longest away come last:
	// they are the hardest to win back.
	slices.SortFunc(goldOrder, func(a, b string) int { return gold[b].Compare(gold[a]) })
	left := maxPeopleTasks
	for _, id := range goldOrder {
		if seen := gold[id]; left > 0 && now.Sub(seen) > 7*24*time.Hour && seen.Before(now) {
			if add(TodayTask{Kind: "gold_quiet", Key: "gold_quiet:" + id + ":" + seen.In(kabul).Format(time.DateOnly), AccountID: id, At: isoTime(&seen)}) {
				left--
			}
		}
	}
	quiet, leads := maxPeopleTasks, maxPeopleTasks
	for _, id := range order {
		c := byID[id]
		seen, hasGold := gold[id]
		away := hasGold && now.Sub(seen) > 7*24*time.Hour
		if len(c.quiet) > 0 && len(c.active) == 0 && !away && quiet > 0 {
			at, _ := time.Parse(time.RFC3339, c.last)
			if add(TodayTask{Kind: "quiet", Key: "quiet:" + id + ":" + at.In(kabul).Format(time.DateOnly), AccountID: id, At: c.last, Products: c.quiet, Days: c.days}) {
				quiet--
			}
		}
		if !hasGold && c.days30 >= leadDays && leads > 0 {
			if add(TodayTask{Kind: "lead", Key: "lead:" + id + ":" + now.In(kabul).Format("2006-01"), AccountID: id, At: c.last, Products: c.active, Days: c.days30}) {
				leads--
			}
		}
	}
	return nil
}

var taskKey = regexp.MustCompile(`^[a-z_]+(:[A-Za-z0-9-]+){0,2}$`)

// ChangeTask finishes a task, puts it off, or brings it back. A follow-up is the
// operator's own date, so finishing one clears it and leaves a line in the notes.
func (s *Service) ChangeTask(ctx context.Context, key, account, action string, days int) error {
	if len(key) > 200 || !taskKey.MatchString(key) || (action == "later" && (days < 1 || days > 90)) {
		return errCustomer
	}
	var accountID *string
	if account != "" {
		if _, err := uuid.Parse(account); err != nil {
			return errCustomer
		}
		accountID = &account
	}
	now := s.now()
	today := now.In(kabul)
	until := today.AddDate(0, 0, days).Format(time.DateOnly)
	if followUp := accountID != nil && len(key) > 10 && key[:10] == "follow_up:"; followUp {
		var err error
		switch action {
		case "done":
			_, err = s.pool.Exec(ctx, `
				WITH finished AS (DELETE FROM customer_follow_ups WHERE account_id = $1::uuid RETURNING reason)
				INSERT INTO customer_notes (account_id, kind, body, created_at)
				SELECT $1::uuid, 'done', COALESCE(NULLIF(reason, ''), 'Follow-up'), $2 FROM finished
			`, account, now)
		case "later":
			_, err = s.pool.Exec(ctx, `UPDATE customer_follow_ups SET due_on = $2::date, updated_at = $3 WHERE account_id = $1::uuid`, account, until, now)
		default:
			err = errCustomer
		}
		return err
	}
	switch action {
	case "done", "later":
		var hiddenUntil *string
		if action == "later" {
			hiddenUntil = &until
		}
		_, err := s.pool.Exec(ctx, `
			INSERT INTO operator_tasks (key, account_id, hidden_until, updated_at) VALUES ($1, $2::uuid, $3::date, $4)
			ON CONFLICT (key) DO UPDATE SET hidden_until = EXCLUDED.hidden_until, updated_at = EXCLUDED.updated_at
		`, key, accountID, hiddenUntil, now)
		return missingAccount(err)
	case "back":
		_, err := s.pool.Exec(ctx, `DELETE FROM operator_tasks WHERE key = $1`, key)
		return err
	}
	return errCustomer
}

// Today — GET /v1/admin/today.
func (h *Handler) Today(w http.ResponseWriter, r *http.Request) {
	today, err := h.svc.GetToday(r.Context())
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "today query failed")
		return
	}
	httpx.JSON(w, http.StatusOK, today)
}

// Task — POST /v1/admin/customers/task {key, account_id, action, days}.
func (h *Handler) Task(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Key       string `json:"key"`
		AccountID string `json:"account_id"`
		Action    string `json:"action"`
		Days      int    `json:"days"`
	}
	err := readCustomerBody(w, r, &body)
	if err == nil {
		err = h.svc.ChangeTask(r.Context(), body.Key, body.AccountID, body.Action, body.Days)
	}
	if err != nil && !errors.Is(err, errCustomer) && !errors.Is(err, errCustomerMissing) {
		httpx.Error(w, http.StatusInternalServerError, "task change failed")
		return
	}
	writeCustomer(w, customerOK{true}, err)
}
