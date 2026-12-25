package sync

import (
	"context"
	"errors"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

const persianDigits = "۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩"

var (
	errHawalaNumberingConflict = errors.New("The hawala numbers were changed somewhere else. Reload them before saving.")
	hawalaPrefix               = regexp.MustCompile(`^(?:[\p{L}\p{N}][\p{L}\p{N}._/-]{0,11})?$`)
)

// hawalaNumberRule says how the next number of a hawala is made. Clients
// suggest a number with it, and whoever records the hawala can still type
// another one. The server itself needs only the count: with separate numbers
// for each partner account, two partners can hold the same one.
type hawalaNumberRule struct {
	Count    string `json:"count"`
	Restart  string `json:"restart"`
	Calendar string `json:"calendar"`
	Digits   int    `json:"digits"`
	Sent     string `json:"sent"`
	Received string `json:"received"`
}

type hawalaNumbering struct {
	Revision int64 `json:"revision"`
	hawalaNumberRule
}

func parseHawalaNumbering(raw []byte, n *hawalaNumbering) bool {
	return decodeBookObject(raw, map[string]any{
		"revision": &n.Revision, "count": &n.Count, "restart": &n.Restart, "calendar": &n.Calendar,
		"digits": &n.Digits, "sent": &n.Sent, "received": &n.Received,
	}) && n.Revision >= 0 && n.Revision < maxJavaScriptSafeInteger &&
		slices.Contains([]string{"direction", "book", "partner"}, n.Count) &&
		slices.Contains([]string{"never", "year", "month"}, n.Restart) && validHawalaCalendar(n.Calendar) &&
		n.Digits >= 0 && n.Digits <= 8 &&
		hawalaPrefix.MatchString(n.Sent) && hawalaPrefix.MatchString(n.Received) &&
		!strings.ContainsAny(n.Sent+n.Received, persianDigits)
}

// A kaata without a saved rule keeps counting sent and received hawalas apart.
func readHawalaNumbering(ctx context.Context, tx pgx.Tx, vault string) (hawalaNumbering, error) {
	n := hawalaNumbering{hawalaNumberRule: hawalaNumberRule{Count: "direction", Restart: "never", Calendar: "shamsi"}}
	err := tx.QueryRow(ctx, `SELECT revision,data FROM hawala_numbering WHERE vault_id=$1::uuid`, vault).
		Scan(&n.Revision, &n.hawalaNumberRule)
	if errors.Is(err, pgx.ErrNoRows) {
		return n, nil
	}
	return n, err
}

// Settings that belong to the whole kaata are for its owner and managers.
func managesVaultSettings(ctx context.Context, tx pgx.Tx, vault, account string) (bool, error) {
	var role string
	err := tx.QueryRow(ctx, `SELECT role FROM vault_members WHERE vault_id=$1::uuid AND account_id=$2::uuid
		AND accepted_at IS NOT NULL AND revoked_at IS NULL`, vault, account).Scan(&role)
	if err != nil || role != "manager" {
		return role == "owner", err
	}
	return rolepolicy.Allows(ctx, tx, vault, account, rolepolicy.VaultSettings)
}

func (h *Handler) HawalaNumbering(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentication required")
		return
	}
	if !requireHawalaJournalClient(w, r) {
		return
	}
	vault := chi.URLParam(r, "vault_id")
	var numbering hawalaNumbering
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 4<<10))
	if err != nil || !ledgerUUID(vault) || !parseHawalaNumbering(raw, &numbering) {
		httpx.ErrorCode(w, http.StatusBadRequest, "invalid_hawala_numbering", "Invalid hawala numbers.")
		return
	}
	ctx := r.Context()
	result, err := h.svc.withBookAccess(ctx, vault, claims.AccountID, claims.InstallID, true, "", func(tx pgx.Tx, _ []string) (any, bool, error) {
		allowed, err := managesVaultSettings(ctx, tx, vault, claims.AccountID)
		if err != nil {
			return nil, false, err
		}
		if !allowed {
			return nil, false, errTransactionDenied
		}
		// Everyone who has the journal open picks up the new rule.
		err = saveHawalaNumbering(ctx, tx, vault, &numbering)
		return numbering, true, err
	})
	if errors.Is(err, errHawalaNumberingConflict) {
		httpx.ErrorCode(w, http.StatusConflict, "hawala_numbering_conflict", err.Error())
		return
	}
	writeTransactionResponse(w, result, err)
}

func saveHawalaNumbering(ctx context.Context, tx pgx.Tx, vault string, n *hawalaNumbering) error {
	var row pgx.Row
	if n.Revision == 0 {
		row = tx.QueryRow(ctx, `INSERT INTO hawala_numbering(vault_id,revision,data) VALUES ($1::uuid,1,$2)
			ON CONFLICT (vault_id) DO NOTHING RETURNING revision`, vault, n.hawalaNumberRule)
	} else {
		row = tx.QueryRow(ctx, `UPDATE hawala_numbering SET revision=revision+1,data=$2
			WHERE vault_id=$1::uuid AND revision=$3 RETURNING revision`, vault, n.hawalaNumberRule, n.Revision)
	}
	err := row.Scan(&n.Revision)
	if errors.Is(err, pgx.ErrNoRows) {
		return errHawalaNumberingConflict
	}
	return err
}

// partner is the saved account at the other end. It pays out what is sent and
// sends what is paid out here.
func (h hawalaInput) partner() string {
	if h.Direction == "sent" {
		return h.Recipient.Relationship
	}
	return h.Sender.Relationship
}

// A printed number stays with its hawala, also after a correction. It can be
// used once in each direction, or once for each partner in a kaata that counts
// that way.
func hawalaNumberTaken(ctx context.Context, tx pgx.Tx, vault string, h, old *hawalaInput) (bool, error) {
	numbering, err := readHawalaNumbering(ctx, tx, vault)
	if err != nil {
		return false, err
	}
	byPartner := numbering.Count == "partner"
	// A kaata that stopped counting for each partner can hold a number twice.
	// Both hawalas can still be corrected.
	if old != nil && old.Number == h.Number && old.Direction == h.Direction && (!byPartner || old.partner() == h.partner()) {
		return false, nil
	}
	var taken bool
	err = tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM book_hawala_history
		WHERE vault_id=$1::uuid AND data->>'direction'=$2 AND data->>'number'=$3 AND id<>$4::uuid
		AND (NOT $5 OR $6=COALESCE(data->(CASE $2 WHEN 'sent' THEN 'recipient' ELSE 'sender' END)->>'relationship_id','')))`,
		vault, h.Direction, h.Number, h.ID, byPartner, h.partner()).Scan(&taken)
	return taken, err
}
