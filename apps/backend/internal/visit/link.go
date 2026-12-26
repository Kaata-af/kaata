package visit

import (
	"context"
	"errors"
	"log"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/matee/kaata-backend/internal/httpx"
)

const (
	playStoreURL = "https://play.google.com/store/apps/details?id=af.kaata.app"
	appStoreURL  = "https://apps.apple.com/us/app/kaata/id6789651127"
	// openTimeout is how long a visitor waits at most for a slow database.
	openTimeout = 3 * time.Second
	// ownDeviceCookie is set in the admin settings, on .kaata.af.
	ownDeviceCookie = "kaata_own"
)

// LinkKey is what a link's address may look like after kaata.af/go/.
var LinkKey = regexp.MustCompile(`^[a-z0-9]([a-z0-9._~-]{0,62}[a-z0-9])?$`)

// Link is what a click needs to know about a saved link.
type Link struct {
	Key         string
	Channel     string
	Target      string // download, store, page, whatsapp or url
	TargetValue string
}

// The app in people's hands understands these three words from Google Play and
// no others. Every link that is not an advertisement or a bill says "posts", so
// that Play still proves the installation came through a link.
const (
	sourceAds   = "facebook_ads"
	sourcePosts = "organic_posts"
	sourceBills = "bill_share"
)

// AppSources are the words the app may report.
func AppSources() []string { return []string{sourceAds, sourcePosts, sourceBills} }

func (l Link) appSource() string {
	switch {
	case l.Channel == sourceAds || l.Key == sourceAds:
		return sourceAds
	case l.Channel == "bill" || l.Key == sourceBills:
		return sourceBills
	}
	return sourcePosts
}

// destination is where a click goes, and which store that is if it is one.
func (s *Service) destination(l Link, os, clickID string) (string, string) {
	switch l.Target {
	case "whatsapp", "url":
		return l.TargetValue, ""
	case "store":
		switch os {
		case "android":
			return s.playLink(l), "play"
		case "ios":
			return s.appStoreLink(l), "appstore"
		}
		// A computer cannot install the app. Its page shows the code to scan.
	case "page":
		if page, err := url.Parse(l.TargetValue); err == nil && page.Host == "" && strings.HasPrefix(page.Path, "/") {
			return s.tagged(page, l, clickID), ""
		}
	}
	return s.tagged(&url.URL{Path: "/download"}, l, clickID), ""
}

// tagged is a page of the website that knows which link led to it.
func (s *Service) tagged(page *url.URL, l Link, clickID string) string {
	query := page.Query()
	query.Set("s", l.Key)
	if source := l.appSource(); source != sourcePosts && source != l.Key {
		query.Set("via", source)
	}
	if clickID != "" {
		query.Set("c", clickID)
	}
	target := s.site + page.EscapedPath() + "?" + query.Encode()
	if page.Fragment != "" {
		target += "#" + page.EscapedFragment()
	}
	return target
}

// playLink tells Google Play the link twice: in the words the app reads, and in
// the words of the Play Console's own report of where installs came from.
func (s *Service) playLink(l Link) string {
	referrer := url.Values{
		"kaata_source": {l.appSource()}, "kaata_link": {l.Key},
		"utm_source": {l.Channel}, "utm_campaign": {l.Key},
	}
	return playStoreURL + "&referrer=" + url.QueryEscape(referrer.Encode())
}

func (s *Service) appStoreLink(l Link) string {
	if s.appStoreToken == "" {
		return appStoreURL
	}
	// Apple cuts a campaign name at 40 characters.
	return appStoreURL + "?" + url.Values{"pt": {s.appStoreToken}, "ct": {truncateUTF8(l.Key, 40)}, "mt": {"8"}}.Encode()
}

// Go — GET /go/{key}, the short address of a link. The click is written down
// here, before any page has to load. Nothing that fails may stop the visitor.
func (h *Handler) Go(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Robots-Tag", "noindex")
	key := strings.ToLower(strings.Trim(strings.TrimPrefix(r.URL.Path, "/go/"), "/ "))
	if !LinkKey.MatchString(key) {
		// A chat can swallow the full stop after a link into its address.
		key = strings.TrimRight(key, ".,;:!?)~_-")
	}
	if !LinkKey.MatchString(key) {
		http.Redirect(w, r, h.svc.site+"/", http.StatusFound)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), openTimeout)
	defer cancel()
	link := Link{Key: key}
	err := h.svc.pool.QueryRow(ctx, `SELECT channel, target, target_value FROM links WHERE key = $1`, key).
		Scan(&link.Channel, &link.Target, &link.TargetValue)
	known := err == nil
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		log.Printf("link %s: %v", key, err)
	}

	agent := ParseAgent(r.UserAgent())
	robot := agent.Bot || onlyPreview(r)
	clickID := ""
	// A link nobody saved still opens the download page. That page reports the
	// tag, and the admin offers to save it.
	if known && !robot && r.Method == http.MethodGet {
		clickID = uuid.NewString()
	}
	target, store := h.svc.destination(link, agent.OS, clickID)
	if known && r.Method == http.MethodGet {
		ip, country := visitor(r)
		_, ownErr := r.Cookie(ownDeviceCookie)
		if err := h.svc.Record(ctx, RecordParams{
			Kind: "click", Source: key, Path: "/go/" + key,
			Referrer: refererOrigin(r.Referer()),
			IP:       ip, Country: country,
			UserAgent:      truncateUTF8(r.UserAgent(), 500),
			AcceptLanguage: truncateUTF8(r.Header.Get("Accept-Language"), 200),
			Detail:         store, ClickID: clickID,
			Own: ownErr == nil, Robot: robot, Scanned: r.URL.Query().Has("q"),
		}); err != nil {
			log.Printf("link %s: click not recorded: %v", key, err)
		}
	}
	http.Redirect(w, r, target, http.StatusFound)
}

// onlyPreview is a browser or a chat that loads the address before anyone has
// tapped it.
func onlyPreview(r *http.Request) bool {
	for _, name := range []string{"Sec-Purpose", "Purpose", "X-Purpose", "X-Moz"} {
		if value := strings.ToLower(r.Header.Get(name)); strings.Contains(value, "prefetch") || strings.Contains(value, "preview") {
			return true
		}
	}
	return false
}

// visitor is the address and country of the person. kaata.af/go/ passes through
// the website's server, which writes them into these two headers (Caddyfile).
// Anybody could write them too, so they only describe a click. No decision
// about an account or its access may rest on them.
func visitor(r *http.Request) (string, string) {
	if ip := net.ParseIP(strings.TrimSpace(r.Header.Get("X-Kaata-Visitor-IP"))); ip != nil {
		return ip.String(), countryCode(r.Header.Get("X-Kaata-Visitor-Country"))
	}
	return httpx.ClientIP(r), countryCode(r.Header.Get("CF-IPCountry"))
}

// countryCode drops Cloudflare's XX for unknown and T1 for Tor.
func countryCode(value string) string {
	code := strings.ToUpper(strings.TrimSpace(value))
	if len(code) != 2 || code == "XX" || code[0] < 'A' || code[0] > 'Z' || code[1] < 'A' || code[1] > 'Z' {
		return ""
	}
	return code
}

// refererOrigin keeps the site a visitor came from, never the page.
func refererOrigin(value string) string {
	from, err := url.Parse(value)
	if err != nil || from.Host == "" || (from.Scheme != "http" && from.Scheme != "https" && from.Scheme != "android-app") {
		return ""
	}
	return truncateUTF8(from.Scheme+"://"+from.Host, 200)
}

// truncateUTF8 caps s at max bytes, backing up to a rune boundary so the
// result stays valid UTF-8 — Postgres rejects invalid byte sequences, which
// would abort the insert.
func truncateUTF8(s string, max int) string {
	if len(s) <= max {
		return s
	}
	for max > 0 && !utf8.RuneStart(s[max]) {
		max--
	}
	return s[:max]
}
