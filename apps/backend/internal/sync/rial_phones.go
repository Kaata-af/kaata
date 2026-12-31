package sync

import (
	"context"
	"log"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

type rialPhone struct {
	Name         string     `json:"name"`
	Model        string     `json:"model,omitempty"`
	Version      string     `json:"version"`
	LastSync     *time.Time `json:"last_sync"`
	Status       string     `json:"status"`
	device       string
	beforeSwitch bool
}

const minimumRialPhone = "3.3.3"

var rialVersionPattern = regexp.MustCompile(`^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$`)

func supportsRialPhone(version string) bool {
	if !rialVersionPattern.MatchString(version) {
		return false
	}
	minimum := strings.Split(minimumRialPhone, ".")
	for i, part := range strings.Split(version, ".") {
		n, _ := strconv.Atoi(part)
		want, _ := strconv.Atoi(minimum[i])
		if n != want {
			return n > want
		}
	}
	return true
}

// A version alone is never enough. Only accept a recent, authenticated
// request with an empty outbox and the same durable cursor as the preview.
func (s *Service) observeRialPhone(ctx context.Context, vault, account, device string, through int64, pending bool) error {
	_, err := s.pool.Exec(ctx, `INSERT INTO rial_phone_sync AS r(vault_id,account_id,device_id,through_seq,pending)
 SELECT $1,$2,install_id,$4,$5 FROM installs WHERE install_id=$3 AND platform IN ('ios','android')
 ON CONFLICT(vault_id,account_id,device_id) DO UPDATE SET
 through_seq=excluded.through_seq,pending=excluded.pending,seen_at=now()
 WHERE r.through_seq<>excluded.through_seq OR r.pending<>excluded.pending OR r.seen_at<now()-interval '1 minute'`,
		vault, account, device, through, pending)
	return err
}

func rialPhones(ctx context.Context, tx pgx.Tx, vault string, seq int64) ([]rialPhone, error) {
	rows, err := tx.Query(ctx, `
 WITH members AS (
 SELECT m.account_id,COALESCE(a.name,'') AS name FROM vault_members m JOIN accounts a ON a.id=m.account_id
 WHERE m.vault_id=$1 AND m.accepted_at IS NOT NULL AND m.revoked_at IS NULL
 ), history AS (
 SELECT device_id, account_id, max(server_received_at) AS seen FROM events WHERE vault_id=$1 GROUP BY device_id,account_id
 ), candidates AS (
 SELECT account_id,install_id AS device_id FROM installs JOIN members USING(account_id)
 UNION SELECT account_id,device_id FROM vault_devices WHERE vault_id=$1
 UNION SELECT m.account_id,NULL::uuid FROM members m
 WHERE NOT EXISTS(SELECT 1 FROM installs i WHERE i.account_id=m.account_id)
 AND NOT EXISTS(SELECT 1 FROM vault_devices d WHERE d.vault_id=$1 AND d.account_id=m.account_id)
 AND NOT EXISTS(SELECT 1 FROM history h WHERE h.account_id=m.account_id)
 UNION SELECT COALESCE(e.account_id,d.account_id,i.account_id),e.device_id
 FROM history e LEFT JOIN installs i ON i.install_id=e.device_id
 LEFT JOIN vault_devices d ON d.vault_id=$1 AND d.device_id=e.device_id
 ), phones AS (
 SELECT c.device_id, COALESCE(m.name,'') AS name, COALESCE(i.device_model,i.platform,'') AS model, COALESCE(i.app_version,'') AS version,
 i.platform,r.seen_at,r.through_seq,r.pending,
 c.device_id IS NOT NULL AND c.account_id IS NOT NULL AND NOT EXISTS(
   SELECT 1 FROM auth_credentials live WHERE live.install_id=c.device_id AND live.account_id=c.account_id AND live.revoked_at IS NULL
 ) AS signed_out,
 GREATEST(i.last_seen_at,r.seen_at,to_timestamp(d.added_at_ms/1000.0),
 (SELECT max(seen) FROM history e WHERE e.device_id=c.device_id)) AS last_seen
 FROM candidates c LEFT JOIN members m USING(account_id)
 LEFT JOIN installs i ON i.install_id=c.device_id
 LEFT JOIN vault_devices d ON d.vault_id=$1 AND d.device_id=c.device_id
 LEFT JOIN rial_phone_sync r ON r.vault_id=$1 AND r.account_id=c.account_id AND r.device_id=c.device_id
 WHERE (m.account_id IS NOT NULL OR c.account_id IS NULL)
 AND i.platform IS DISTINCT FROM 'web' AND i.account_deleted_at IS NULL AND d.removed_at_ms IS NULL
 AND NOT EXISTS(SELECT 1 FROM auth_credentials a WHERE a.install_id=c.device_id AND a.account_id=c.account_id
 AND a.revoked_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM auth_credentials live
 WHERE live.install_id=a.install_id AND live.account_id=a.account_id AND live.revoked_at IS NULL))
 )
 SELECT COALESCE(device_id::text,''),name,model,version,seen_at,COALESCE(last_seen<now()-interval '90 days',false),
 COALESCE(through_seq=$2 AND NOT pending AND seen_at>=now()-interval '15 minutes',false),
 COALESCE(through_seq=$2-1 AND seen_at>=now()-interval '15 minutes',false),signed_out,platform IS NOT DISTINCT FROM 'ios'
 FROM phones ORDER BY device_id,name`, vault, seq)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var result []rialPhone
	for rows.Next() {
		var p rialPhone
		var dormant, ready, signedOut, iphone bool
		if err = rows.Scan(&p.device, &p.Name, &p.Model, &p.Version, &p.LastSync, &dormant, &ready, &p.beforeSwitch, &signedOut, &iphone); err != nil {
			return nil, err
		}
		if !rialVersionPattern.MatchString(p.Version) {
			p.Version = ""
		}
		switch {
		case signedOut:
			p.Status = "signed_out"
		case dormant:
			p.Status = "unused"
		case iphone:
			p.Status = "iphone"
		case !supportsRialPhone(p.Version):
			p.Status = "update"
		case !ready:
			p.Status = "sync"
		default:
			p.Status = "ready"
		}
		result = append(result, p)
	}
	return result, rows.Err()
}

// Most books never use Rial or Toman, but every phone pulls every few seconds and
// the search below reads each entry of a book. So its answer stays for a while,
// also a failed one. A request to change the book asks again.
const rialUseTTL = 10 * time.Minute

type rialUse struct {
	checkedAt time.Time
	used      bool
}

func (s *Service) usesRial(ctx context.Context, vault string) (bool, error) {
	var used bool
	err := s.pool.QueryRow(ctx, `SELECT COALESCE(currency IN ('IRR','IRT') OR legacy_currency IN ('IRR','IRT')
 OR default_entry_currency IN ('IRR','IRT') OR EXISTS(SELECT 1 FROM rial_switches WHERE vault_id=$1),false)
 FROM vaults WHERE vault_id=$1`, vault).Scan(&used)
	if err != nil || used {
		return used, err
	}
	if known, ok := s.rialUses.Get(vault); ok && time.Since(known.checkedAt) < rialUseTTL {
		return known.used, nil
	}
	err = s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM events WHERE vault_id=$1 AND (payload->>'currency' IN ('IRR','IRT') OR payload->'changes'->>'currency' IN ('IRR','IRT')))
 OR (`+rialUsedSQL+`) OR (`+strings.ReplaceAll(rialUsedSQL, "IRR", "IRT")+`)`, vault).Scan(&used)
	s.rialUses.Add(vault, rialUse{checkedAt: time.Now(), used: err == nil && used})
	return used, err
}

// A readiness observation is advisory. Even if a first insert waits for a
// vault lock, return the already-authorized page within a bounded time.
func (s *Service) noteRialPull(r *http.Request, vault, account, device string, seq int64) {
	if r.Header.Get("X-Kaata-Rial-Phone") != "2" {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), time.Second)
	defer cancel()
	used, err := s.usesRial(ctx, vault)
	if err == nil && used {
		err = s.observeRialPhone(ctx, vault, account, device, seq, r.URL.Query().Get("rial_pending") != "0")
	}
	if err != nil {
		log.Print("phone readiness unavailable")
	}
}
