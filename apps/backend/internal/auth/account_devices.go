package auth

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/httpx"
)

// accountDevice is one place the account is signed in. The times are sign-ins
// and check-ins, not proof that someone is using the device right now.
type accountDevice struct {
	// ID is what a client sends back to sign this row out. It names one session,
	// says nothing about the install and is useless after the next sign-in. The
	// current session has none: it ends with the ordinary sign-out.
	ID             string `json:"id,omitempty"`
	Platform       string `json:"platform"`
	Provider       string `json:"provider"`
	Current        bool   `json:"current"`
	LastSeenAtMS   int64  `json:"last_seen_at_ms"`
	LastSignInAtMS int64  `json:"last_sign_in_at_ms"`
	AppVersion     string `json:"app_version,omitempty"`
	// Browser and System are fixed words (browser_label.go), for a web session.
	Browser string `json:"browser,omitempty"`
	System  string `json:"system,omitempty"`
	Model   string `json:"model,omitempty"`
	// Sessions is how many sign-ins this row stands for, when more than one: a
	// phone that was reinstalled, or old browser sessions nobody can tell apart.
	Sessions int `json:"sessions,omitempty"`
}

// deviceSession is one live credential, with what decides its row.
type deviceSession struct {
	installID string
	handle    string
	row       string
	device    accountDevice
}

// Native check-in fields are client-supplied. Never pass arbitrary telemetry
// through as a device label or version on another installation.
var deviceVersion = regexp.MustCompile(`^[0-9]{1,6}(\.[0-9]{1,6}){1,3}$`)

// A web session that has not said which browser it is within an hour is from
// before browsers did. Those share one row. A nameless session that is being
// used keeps a row of its own, so that it stands out.
const namelessBrowserAge = time.Hour

// deviceSessions reads the account's live sessions, this one first and then the
// last used. It rechecks the exact credential of the caller in the same
// snapshot: the middleware may answer from a minute-old cache. A session whose
// token has run out is not signed in anywhere, so it is left out.
func (s *Service) deviceSessions(ctx context.Context, q interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}, claims *SessionClaims) ([]deviceSession, error) {
	if claims == nil {
		return nil, ErrSessionRevoked
	}
	rows, err := q.Query(ctx, `
		WITH caller AS (
			SELECT a.id FROM accounts a
			JOIN installs i ON i.account_id=a.id
			JOIN auth_credentials c ON c.install_id=i.install_id AND c.account_id=a.id
			WHERE a.id=$1::uuid AND a.disabled_at IS NULL AND a.pending_delete_at IS NULL
				AND i.install_id=$2::uuid AND i.account_deleted_at IS NULL
				AND c.provider=$3 AND c.provider_sub=$4 AND c.session_epoch=$5 AND c.revoked_at IS NULL
		)
		SELECT i.install_id::text, i.install_id=$2::uuid AS is_current, COALESCE(i.platform,''), COALESCE(i.app_version,''),
			COALESCE(i.browser,''), COALESCE(i.system,''), COALESCE(i.device_model,''), i.browser_key,
			COALESCE(i.device_id_kind || ':' || i.device_id_hash,''),
			c.provider, c.session_epoch, date_trunc('milliseconds', GREATEST(i.last_seen_at, c.last_used_at)) AS last_seen,
			c.last_used_at
		FROM caller JOIN installs i ON i.account_id=caller.id
		JOIN LATERAL (
			SELECT provider, session_epoch, last_used_at, expires_at FROM auth_credentials
			WHERE install_id=i.install_id AND account_id=caller.id AND revoked_at IS NULL
				AND (i.install_id<>$2::uuid OR provider=$3)
			ORDER BY last_used_at DESC, id DESC LIMIT 1
		) c ON TRUE
		WHERE i.account_deleted_at IS NULL AND (c.expires_at > NOW() OR i.install_id=$2::uuid)
		ORDER BY is_current DESC, last_seen DESC, c.last_used_at DESC, i.install_id
	`, claims.AccountID, claims.InstallID, claims.Provider, claims.ProviderSub, claims.Epoch)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var sessions []deviceSession
	for rows.Next() {
		var (
			one            deviceSession
			version, phone string
			key            []byte
			epoch          int64
			seen, signedIn time.Time
		)
		d := &one.device
		if err := rows.Scan(&one.installID, &d.Current, &d.Platform, &version, &d.Browser, &d.System, &d.Model, &key,
			&phone, &d.Provider, &epoch, &seen, &signedIn); err != nil {
			return nil, err
		}
		d.LastSeenAtMS, d.LastSignInAtMS = seen.UnixMilli(), signedIn.UnixMilli()
		one.handle = s.sessionHandle(claims.AccountID, one.installID, epoch)
		one.row = "install:" + one.installID
		if (d.Platform == "" || d.Platform == "unknown") && version == "web" {
			d.Platform = "web"
		}
		switch d.Platform {
		case "android", "ios":
			if deviceVersion.MatchString(version) {
				d.AppVersion = version
			}
			d.Browser, d.System = "", ""
			// The same phone after a reinstall is still one phone.
			if phone != "" {
				one.row = phone
			}
		case "web":
			d.Model = ""
			switch {
			case key != nil:
				one.row = "browser:" + hex.EncodeToString(key)
			case d.Browser == "" && d.System == "" && !d.Current && time.Since(seen) > namelessBrowserAge:
				one.row = "browsers"
			}
		default:
			d.Platform, d.Browser, d.System, d.Model = "unknown", "", "", ""
		}
		switch d.Provider {
		case "google", "apple", "email":
		default:
			d.Provider = "unknown"
		}
		sessions = append(sessions, one)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(sessions) == 0 || !sessions[0].device.Current {
		return nil, ErrSessionRevoked
	}
	return sessions, nil
}

// sessionHandle names one session towards clients. The epoch makes it end with
// the session: an old page can never sign out a later sign-in.
func (s *Service) sessionHandle(accountID, installID string, epoch int64) string {
	mac := hmac.New(sha256.New, s.derivedKey("kaata-session-handle-v1"))
	mac.Write([]byte(accountID + "\x00" + installID + "\x00" + strconv.FormatInt(epoch, 10)))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil)[:16])
}

// deviceRows folds sessions into the rows people see. The first session of a
// row, the current or last used one, describes it.
func deviceRows(sessions []deviceSession) []accountDevice {
	var out []accountDevice
	at := map[string]int{}
	for _, one := range sessions {
		if i, ok := at[one.row]; ok {
			out[i].Sessions = max(out[i].Sessions, 1) + 1
			continue
		}
		at[one.row] = len(out)
		d := one.device
		if !d.Current {
			d.ID = one.handle
		}
		out = append(out, d)
	}
	return out
}

func (s *Service) accountDevices(ctx context.Context, claims *SessionClaims) ([]accountDevice, error) {
	sessions, err := s.deviceSessions(ctx, s.pool, claims)
	if err != nil {
		return nil, err
	}
	return deviceRows(sessions), nil
}

var errCurrentSession = errors.New("the current session ends with the ordinary sign-out")

// endDeviceSessions signs out one row of the list, or with others every session
// of the account except the caller's, listed or not. It returns the installs it
// signed out and the list as it is then. A row that has already gone changes
// nothing: what was asked for is true.
func (s *Service) endDeviceSessions(ctx context.Context, claims *SessionClaims, id string, others bool) ([]string, []accountDevice, error) {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return nil, nil, fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	// The account first, like every sign-in and deletion.
	if err := lockActiveAccountMutation(ctx, tx, claims.AccountID); err != nil {
		return nil, nil, err
	}
	sessions, err := s.deviceSessions(ctx, tx, claims)
	if err != nil {
		return nil, nil, err
	}
	installs := []string{}
	if !others {
		row := ""
		for _, one := range sessions {
			if hmac.Equal([]byte(one.handle), []byte(id)) {
				row = one.row
			}
		}
		for _, one := range sessions {
			if row == "" || one.row != row {
				continue
			}
			if one.device.Current {
				return nil, nil, errCurrentSession
			}
			installs = append(installs, one.installID)
		}
	}
	rows, err := tx.Query(ctx, `DELETE FROM auth_credentials
		WHERE account_id=$1::uuid AND install_id<>$2::uuid AND ($3 OR install_id=ANY($4::uuid[]))
		RETURNING install_id::text`, claims.AccountID, claims.InstallID, others, installs)
	if err != nil {
		return nil, nil, fmt.Errorf("sign out devices: %w", err)
	}
	ended, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, nil, fmt.Errorf("sign out devices: %w", err)
	}
	left := slices.DeleteFunc(sessions, func(one deviceSession) bool { return slices.Contains(ended, one.installID) })
	if err := tx.Commit(ctx); err != nil {
		return nil, nil, fmt.Errorf("commit device sign-out: %w", err)
	}
	return ended, deviceRows(left), nil
}

// AccountDevices handles GET /v1/account/devices.
func (h *Handler) AccountDevices(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	claims, ok := sessionClaims(w, r)
	if !ok {
		return
	}
	devices, err := h.svc.accountDevices(r.Context(), claims)
	writeDevices(w, devices, err)
}

// SignOutDevices handles POST /v1/account/devices/sign-out: {"id":"…"} ends one
// row of the list and {"others":true} every other session of the account. It
// answers with the list that is left.
func (h *Handler) SignOutDevices(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	claims, ok := sessionClaims(w, r)
	if !ok {
		return
	}
	var req struct {
		ID     string `json:"id"`
		Others bool   `json:"others"`
	}
	if !decodeBody(w, r, &req) {
		return
	}
	if (req.ID == "") == !req.Others || len(req.ID) > 64 {
		httpx.ErrorCode(w, http.StatusBadRequest, "invalid_request", "name one device or all others")
		return
	}
	ended, devices, err := h.svc.endDeviceSessions(r.Context(), claims, req.ID, req.Others)
	if errors.Is(err, errCurrentSession) {
		httpx.ErrorCode(w, http.StatusConflict, "current_session", "sign out on this device instead")
		return
	}
	if len(ended) > 0 {
		h.sessionsEnded(claims.AccountID, func(id string) bool { return slices.Contains(ended, id) })
	}
	writeDevices(w, devices, err)
}

func writeDevices(w http.ResponseWriter, devices []accountDevice, err error) {
	if errors.Is(err, ErrSessionRevoked) {
		httpx.Error(w, http.StatusUnauthorized, "session has ended; sign in again")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "devices unavailable")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string][]accountDevice{"devices": devices})
}
