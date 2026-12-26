package auth

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
)

type uaMark struct{ mark, name string }

// The first mark found wins, so apps and rebranded browsers come before the
// engines whose names they also carry.
var (
	systemMarks = []uaMark{
		{"iPhone", "iphone"}, {"iPod", "iphone"}, {"iPad", "ipad"}, {"Android", "android"},
		{"CrOS", "chromeos"}, {"Windows", "windows"}, {"Macintosh", "mac"}, {"Mac OS X", "mac"},
		{"Linux", "linux"}, {"X11", "linux"},
	}
	browserMarks = []uaMark{
		{"Instagram", "instagram"}, {"MessengerForiOS", "messenger"}, {"Orca-Android", "messenger"},
		{"FBAN", "facebook"}, {"FBAV", "facebook"}, {"FB_IAB", "facebook"},
		{"musical_ly", "tiktok"}, {"BytedanceWebview", "tiktok"}, {"TikTok", "tiktok"},
		{"Telegram", "telegram"},
		{"EdgiOS/", "edge"}, {"EdgA/", "edge"}, {"Edg/", "edge"}, {"Edge/", "edge"},
		{"OPR/", "opera"}, {"OPiOS/", "opera"}, {"OPT/", "opera"}, {"OPX/", "opera"}, {"Opera", "opera"},
		{"SamsungBrowser/", "samsung"}, {"MiuiBrowser/", "mi"}, {"UCBrowser/", "uc"},
		{"YaBrowser/", "yandex"}, {"Vivaldi/", "vivaldi"}, {"DuckDuckGo/", "duckduckgo"}, {"Ddg/", "duckduckgo"},
		{"FxiOS/", "firefox"}, {"Firefox/", "firefox"}, {"CriOS/", "chrome"},
		// An app that shows a page inside itself is not Chrome.
		{"; wv)", ""}, {"Chrome/", "chrome"},
	}
)

// browserLabel names the browser and the system of a web session, so that its
// owner recognises it among the signed-in devices. Only these fixed words are
// kept: a whole User-Agent says more about a device than anyone needs. Clients
// write the names in the reader's language.
func browserLabel(userAgent string) (browser, system string) {
	if len(userAgent) > 1024 {
		userAgent = userAgent[:1024]
	}
	for _, m := range systemMarks {
		if strings.Contains(userAgent, m.mark) {
			system = m.name
			break
		}
	}
	for _, m := range browserMarks {
		if strings.Contains(userAgent, m.mark) {
			return m.name, system
		}
	}
	if strings.Contains(userAgent, "Safari/") && strings.Contains(userAgent, "Version/") {
		browser = "safari"
	}
	return browser, system
}

// browserKey is what the server keeps of the random number a browser sends with
// its sign-ins. The account is part of it, so the stored value never shows that
// two accounts were used in one browser. nil when the number is not usable.
func (s *Service) browserKey(accountID, browserID string) []byte {
	if !validBrowserChallenge(browserID) {
		return nil
	}
	mac := hmac.New(sha256.New, s.derivedKey("kaata-browser-v1"))
	mac.Write([]byte(accountID))
	mac.Write([]byte{0})
	mac.Write([]byte(browserID))
	return mac.Sum(nil)
}

// nameBrowser stores both on a web install. A phone's install is never renamed
// by a request that calls itself a browser, and an older page that sends no
// number keeps the one already known.
func nameBrowser(ctx context.Context, tx pgx.Tx, installID string, key []byte, userAgent string) error {
	browser, system := browserLabel(userAgent)
	if _, err := tx.Exec(ctx, `UPDATE installs SET browser=NULLIF($2,''), system=NULLIF($3,''),
		browser_key=COALESCE($4::bytea, browser_key)
		WHERE install_id=$1::uuid AND platform='web'`, installID, browser, system, key); err != nil {
		return fmt.Errorf("name browser session: %w", err)
	}
	return nil
}

// endEarlierBrowserSessions signs the same browser out of its older sessions of
// this account. Without it every new sign-in left one more "device" behind.
func endEarlierBrowserSessions(ctx context.Context, tx pgx.Tx, accountID, installID string) ([]string, error) {
	rows, err := tx.Query(ctx, `
		DELETE FROM auth_credentials c USING installs mine, installs earlier
		WHERE mine.install_id=$2::uuid AND mine.platform='web' AND earlier.browser_key=mine.browser_key
		  AND earlier.install_id<>mine.install_id AND c.install_id=earlier.install_id AND c.account_id=$1::uuid
		RETURNING c.install_id::text`, accountID, installID)
	if err != nil {
		return nil, fmt.Errorf("end earlier browser sessions: %w", err)
	}
	ended, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, fmt.Errorf("end earlier browser sessions: %w", err)
	}
	return ended, nil
}
