package auth

import (
	"context"
	"errors"
	"net/http"
	"regexp"
	"time"

	"github.com/matee/kaata-backend/internal/httpx"
)

// A linked installation can outlive its JWT. These are sign-in and check-in
// times, not evidence that a device is online or still holds a usable token.
type accountDevice struct {
	Platform       string `json:"platform"`
	Provider       string `json:"provider"`
	Current        bool   `json:"current"`
	LastSeenAtMS   int64  `json:"last_seen_at_ms"`
	LastSignInAtMS int64  `json:"last_sign_in_at_ms"`
	AppVersion     string `json:"app_version,omitempty"`
}

// Native check-in fields are client-supplied. Never pass arbitrary telemetry
// through as a device label or version on another installation.
var deviceVersion = regexp.MustCompile(`^[0-9]{1,6}(\.[0-9]{1,6}){1,3}$`)

func (s *Service) accountDevices(ctx context.Context, claims *SessionClaims) ([]accountDevice, error) {
	if claims == nil {
		return nil, ErrSessionRevoked
	}
	// Revalidate the requesting credential in the same snapshot as the list.
	// The middleware may have cached an earlier verdict. Require both sides of
	// the install/account binding, even on legacy multi-provider installations.
	rows, err := s.pool.Query(ctx, `
		WITH caller AS (
			SELECT a.id FROM accounts a
			JOIN installs i ON i.account_id=a.id
			JOIN auth_credentials c ON c.install_id=i.install_id AND c.account_id=a.id
			WHERE a.id=$1::uuid AND a.disabled_at IS NULL AND a.pending_delete_at IS NULL
				AND i.install_id=$2::uuid AND i.account_deleted_at IS NULL
				AND c.provider=$3 AND c.provider_sub=$4 AND c.session_epoch=$5 AND c.revoked_at IS NULL
		)
		SELECT i.install_id=$2::uuid AS is_current, COALESCE(i.platform,''), COALESCE(i.app_version,''),
			c.provider, date_trunc('milliseconds', GREATEST(i.last_seen_at, c.last_used_at)) AS last_seen,
			c.last_used_at
		FROM caller JOIN installs i ON i.account_id=caller.id
		JOIN LATERAL (
			SELECT provider, last_used_at FROM auth_credentials
			WHERE install_id=i.install_id AND account_id=caller.id AND revoked_at IS NULL
				AND (i.install_id<>$2::uuid OR provider=$3)
			ORDER BY last_used_at DESC, id DESC LIMIT 1
		) c ON TRUE
		WHERE i.account_deleted_at IS NULL
		ORDER BY is_current DESC, last_seen DESC, c.last_used_at DESC, i.install_id
	`, claims.AccountID, claims.InstallID, claims.Provider, claims.ProviderSub, claims.Epoch)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var devices []accountDevice
	for rows.Next() {
		var d accountDevice
		var seen, signedIn time.Time
		var version string
		if err := rows.Scan(&d.Current, &d.Platform, &version, &d.Provider, &seen, &signedIn); err != nil {
			return nil, err
		}
		d.LastSeenAtMS, d.LastSignInAtMS = seen.UnixMilli(), signedIn.UnixMilli()
		switch d.Platform {
		case "android", "ios":
			if deviceVersion.MatchString(version) {
				d.AppVersion = version
			}
		case "web":
		default:
			if (d.Platform == "" || d.Platform == "unknown") && version == "web" {
				d.Platform = "web"
			} else {
				d.Platform = "unknown"
			}
		}
		switch d.Provider {
		case "google", "apple", "email":
		default:
			d.Provider = "unknown"
		}
		devices = append(devices, d)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(devices) == 0 || !devices[0].Current {
		return nil, ErrSessionRevoked
	}
	return devices, nil
}

// AccountDevices handles GET /v1/account/devices.
func (h *Handler) AccountDevices(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	claims, ok := sessionClaims(w, r)
	if !ok {
		return
	}
	devices, err := h.svc.accountDevices(r.Context(), claims)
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
