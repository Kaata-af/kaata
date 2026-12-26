package auth

import (
	"context"
	"crypto/rand"
	"errors"
	"html/template"
	"log"
	"net/http"
	"net/url"
	"strings"
	"unicode"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/matee/kaata-backend/internal/locale"
)

// The QR link uses the same stable UUID as the native profile. Usernames can
// change hands, while the account number is intended for entry by hand.
const (
	personPagePath = "/u/"
	// App ids never change across releases (also in internal/tabs/view.go).
	playStoreURL = "https://play.google.com/store/apps/details?id=af.kaata.app"
	appStoreURL  = "https://apps.apple.com/us/app/kaata/id6789651127"
)

type personPageText struct {
	Brand, Unnamed, Lead, App, Web, NoApp string
	Gone, GoneHelp, Busy, BusyHelp, Home  string
}

var personPageCopy = map[string]personPageText{
	"en": {
		Brand: "Kaata", Unnamed: "A Kaata user",
		Lead: "Open this profile in Kaata to become friends or share an account.",
		App:  "Open in Kaata", Web: "Open in Kaata Web", NoApp: "Don’t have the app? It’s free.",
		Gone:     "This profile isn’t available",
		GoneHelp: "The link may be wrong, or this person has turned off “Let people find me”.",
		Busy:     "This page can’t be opened right now", BusyHelp: "Wait a minute, then open the link again.",
		Home: "Go to kaata.af",
	},
	"fa": {
		Brand: "کاتا", Unnamed: "کاربر کاتا",
		Lead: "این نمایه را در کاتا باز کنید تا دوست شوید یا حساب مشترک داشته باشید.",
		App:  "باز کردن در کاتا", Web: "باز کردن در کاتای وب", NoApp: "اپ را ندارید؟ رایگان است.",
		Gone:     "این نمایه در دسترس نیست",
		GoneHelp: "شاید لینک درست نباشد، یا این شخص «دیگران مرا پیدا کنند» را خاموش کرده باشد.",
		Busy:     "این صفحه فعلاً باز نمی‌شود", BusyHelp: "یک دقیقه صبر کنید و لینک را دوباره باز کنید.",
		Home: "رفتن به kaata.af",
	},
	"ps": {
		Brand: "کاټه", Unnamed: "د کاټې کاروونکی",
		Lead: "دا پېژندپاڼه په کاټه کې پرانیزئ، څو ملګري شئ یا ګډ حساب ولرئ.",
		App:  "په کاټه کې پرانیزئ", Web: "په وېب کاټه کې پرانیزئ", NoApp: "اپ نه لرئ؟ وړیا دی.",
		Gone:     "دا پېژندپاڼه په لاسرسي کې نه ده",
		GoneHelp: "ښايي لینک سم نه وي، یا دې کس «خلک مې ومومي» بند کړی وي.",
		Busy:     "دا پاڼه اوس نه پرانیستل کېږي", BusyHelp: "یوه دقیقه صبر وکړئ او لینک بیا پرانیزئ.",
		Home: "kaata.af ته لاړ شئ",
	},
}

type personPage struct {
	personPageText
	Lang, Nonce, Site, PlayURL, AppStoreURL string
	RTL                                     bool
	ShareURL                                string
	Person                                  *DiscoverablePerson
	Calendar                                *personPageCalendar
	Title, Initial                          string
	Unavailable                             bool
}

// PersonPage serves the browser fallback for /u/{accountID}. Private, disabled,
// and nonexistent profiles all get the same page.
func (h *Handler) PersonPage(w http.ResponseWriter, r *http.Request) {
	rawID := strings.TrimPrefix(r.URL.Path, personPagePath)
	id, err := uuid.Parse(rawID)
	if err != nil || !strings.EqualFold(rawID, id.String()) {
		h.writePersonPage(w, r, http.StatusNotFound, personPage{})
		return
	}
	person, err := h.svc.publicPerson(r.Context(), id.String())
	if err != nil {
		log.Printf("person page: %v", err)
		h.writePersonPage(w, r, http.StatusServiceUnavailable, personPage{})
		return
	}
	if person == nil {
		h.writePersonPage(w, r, http.StatusNotFound, personPage{})
		return
	}
	page := personPage{Person: person}
	if r.Method == http.MethodGet {
		if activity := h.svc.optionalActivityCalendar(r.Context(), person.AccountID, true); activity != nil {
			page.Calendar = makePersonPageCalendar(activity, personPageLanguage(r))
		}
	}
	h.writePersonPage(w, r, http.StatusOK, page)
}

// publicPerson is nil for an account that doesn't let people find it, as for an
// account ID that nobody has.
func (s *Service) publicPerson(ctx context.Context, accountID string) (*DiscoverablePerson, error) {
	var person DiscoverablePerson
	err := s.pool.QueryRow(ctx, `SELECT a.id::text,`+discoveryDisplayName+`,COALESCE(a.username,''),COALESCE(a.picture_url,'')
 FROM accounts a WHERE a.id=$1::uuid AND a.discovery_enabled AND a.disabled_at IS NULL AND a.pending_delete_at IS NULL`, accountID).
		Scan(&person.AccountID, &person.Name, &person.Username, &person.PictureURL)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &person, nil
}

func (h *Handler) writePersonPage(w http.ResponseWriter, r *http.Request, status int, page personPage) {
	page.Lang = personPageLanguage(r)
	page.RTL = locale.RTL(page.Lang)
	page.personPageText = personPageCopy[page.Lang]
	page.Site, page.PlayURL, page.AppStoreURL = strings.TrimRight(h.webBaseURL, "/"), playStoreURL, appStoreURL
	page.Unavailable = status != http.StatusNotFound
	page.Title = page.Brand
	if page.Person != nil {
		name := page.Person.Name
		if name == "" && page.Person.Username != "" {
			name = "@" + page.Person.Username
			page.Person.Username = ""
		}
		if name == "" {
			name = page.Unnamed
		}
		page.Person.Name = name
		page.Person.PictureURL = sharperPicture(page.Person.PictureURL)
		page.Initial = nameInitial(name)
		page.Title = name + " · " + page.Brand
		page.ShareURL = page.Site + personPagePath + page.Person.AccountID
	}
	// Only the page's own scripts can run on the workspace origin.
	page.Nonce = rand.Text()
	header := w.Header()
	header.Set("Content-Type", "text/html; charset=utf-8")
	header.Set("Cache-Control", "no-store")
	header.Set("Referrer-Policy", "no-referrer")
	header.Set("X-Robots-Tag", "noindex, nofollow")
	header.Set("Content-Security-Policy", "default-src 'none'; img-src https:; font-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'nonce-"+page.Nonce+"'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
	w.WriteHeader(status)
	if r.Method == http.MethodHead {
		return
	}
	if err := personPageTemplate.Execute(w, page); err != nil {
		log.Printf("person page: %v", err)
	}
}

// personPageLanguage follows the website. Most phones in Afghanistan are set to
// English, also when their owner doesn't read it, so the page is in Dari unless
// the phone asks for Pashto or the visitor chose a language on the page.
func personPageLanguage(r *http.Request) string {
	asked := r.URL.Query().Get("lang")
	if _, known := personPageCopy[asked]; known {
		return asked
	}
	var others []string
	for item := range strings.SplitSeq(r.Header.Get("Accept-Language"), ",") {
		tag, _, _ := strings.Cut(strings.ToLower(strings.TrimSpace(item)), ";")
		if tag != "*" && tag != "en" && !strings.HasPrefix(tag, "en-") {
			others = append(others, item)
		}
	}
	if locale.FromAcceptLanguage(strings.Join(others, ",")) == "ps" {
		return "ps"
	}
	return "fa"
}

// nameInitial stands where a photo would be.
func nameInitial(name string) string {
	for _, r := range name {
		if unicode.IsLetter(r) || unicode.IsNumber(r) {
			return string(unicode.ToUpper(r))
		}
	}
	return ""
}

// sharperPicture asks Google for a larger copy than the one in a sign-in.
func sharperPicture(raw string) string {
	picture, err := url.Parse(raw)
	if err != nil || picture.Scheme != "https" || picture.Host == "" {
		return ""
	}
	if small, found := strings.CutSuffix(raw, "=s96-c"); found && strings.HasSuffix(picture.Host, ".googleusercontent.com") {
		return small + "=s256-c"
	}
	return raw
}

// Use the site's language preference (src/lib/i18n.tsx).
var personPageTemplate = template.Must(template.New("person").Parse(`<!doctype html>
<html lang="{{.Lang}}" dir="{{if .RTL}}rtl{{else}}ltr{{end}}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#ffffff">
<meta name="color-scheme" content="only light">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>{{.Title}}</title>
{{- with .Person}}
<meta name="description" content="{{$.Lead}}">
<meta property="og:type" content="profile">
<meta property="og:site_name" content="Kaata">
<meta property="og:title" content="{{$.Title}}">
<meta property="og:description" content="{{$.Lead}}">
<meta property="og:url" content="{{$.ShareURL}}">
<meta property="og:image" content="{{if .PictureURL}}{{.PictureURL}}{{else}}{{$.Site}}/logo.png{{end}}">
<meta name="twitter:card" content="summary">
<meta name="apple-itunes-app" content="app-id=6789651127, app-argument=kaata://people/{{.AccountID}}">
{{- end}}
<script nonce="{{.Nonce}}">
(function(){
  // The website remembers the language that a visitor chose.
  try {
    var saved = localStorage.getItem("kaata_lang");
    if (/^(en|fa|ps)$/.test(saved) && saved !== {{.Lang}} && !/[?&]lang=/.test(location.search))
      location.replace(location.pathname + "?lang=" + saved);
  } catch (e) {}
})();
</script>
<link rel="stylesheet" href="/fonts/ledger.css">
<style>
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100svh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;padding:24px;background:#fff;color:#171717;font:16px/1.7 "Vazirmatn",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
main{position:relative;isolation:isolate;width:100%;max-width:400px;padding:32px 24px 24px;overflow:hidden;text-align:center;border:1px solid #e5e5e5;border-radius:20px}
main.person::before{content:"";position:absolute;z-index:-1;inset:0 0 auto;height:190px;background:radial-gradient(circle at 1px 1px,rgb(23 117 63/.2) 1px,transparent 0) 7px 7px/14px 14px,radial-gradient(75% 170% at 100% 0,#f4e3ff,transparent),radial-gradient(95% 190% at 0 0,#c4f8d3,transparent);-webkit-mask-image:linear-gradient(#000 10%,transparent);mask-image:linear-gradient(#000 10%,transparent)}
main.with-activity{max-width:870px}
a{color:inherit;text-decoration:none}
a:focus-visible{outline:2px solid #171717;outline-offset:2px}
.brand{font-size:20px;font-weight:700;letter-spacing:-.02em}
.photo{position:relative;display:grid;place-items:center;width:88px;height:88px;margin:0 auto 14px;overflow:hidden;border-radius:50%;background:#fff;box-shadow:0 0 0 4px #fff;color:#525252;font-size:34px;font-weight:600;line-height:1}
.photo img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
h1{margin:0;font-size:22px;line-height:1.5;overflow-wrap:anywhere}
.username{margin:2px 0 0;color:#525252;font-size:15px;overflow-wrap:anywhere}
.lead{margin:12px 0 22px;color:#525252}
.button{display:block;margin-top:10px;padding:11px 16px;border:1px solid #e5e5e5;border-radius:12px;font-weight:600}
.button:hover{background:#fafafa}
.dark{background:#171717;border-color:#171717;color:#fff}
.dark:hover{background:#404040}
.computer .button.app{display:none}
.stores{margin:22px 0 0;color:#737373;font-size:14px}
.stores a{display:inline-block;padding:6px 8px;color:#171717;font-weight:500;text-decoration:underline;text-underline-offset:4px}
.android .apple,.ios .google{display:none}
nav{display:flex;gap:4px;font-size:14px}
nav a{padding:6px 10px;border-radius:8px;color:#737373}
nav a:hover{background:#f5f5f5}
nav [aria-current]{color:#171717;font-weight:600}
.activity{margin:24px 0 20px;padding:20px 0;border:solid #e5e5e5;border-width:1px 0;text-align:start}
.activity-heading{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:2px 16px;margin-bottom:14px}
.activity h2{margin:0;font-size:15px;font-weight:600;line-height:1.5}
.activity-summary{margin:0;color:#525252;font-size:13px}
.activity-grid{--gap:3px;display:grid;grid-template-columns:repeat({{with .Calendar}}{{len .Weeks}}{{end}},minmax(0,1fr));gap:12px var(--gap);direction:ltr}
.activity-week{display:grid;grid-template-rows:18px;gap:var(--gap)}
.activity-week small{width:0;color:#737373;font-size:11px;line-height:1.3;white-space:nowrap}
.activity-cell,.activity-key i{display:block;width:100%;aspect-ratio:1;border-radius:27%}
button.activity-cell{appearance:none;padding:0;border:0;cursor:pointer}
.activity-cell:focus-visible,.activity-cell[aria-pressed="true"]{outline:1.5px solid #171717;outline-offset:0}
.activity [data-level="0"]{background:#edeff0}
.activity [data-level="1"]{background:#a6e9b8}
.activity [data-level="2"]{background:#62d086}
.activity [data-level="3"]{background:#2fae5e}
.activity [data-level="4"]{background:#17753f}
.activity-footer{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px 14px;margin-top:14px}
.activity-date{margin:0;color:#525252;font-size:12px;font-weight:500;overflow-wrap:anywhere}
.activity-key{display:flex;align-items:center;gap:3px;margin-inline-start:auto;color:#737373;font-size:11px}
.activity-key i{width:11px}
.activity-key span{margin-inline:4px}
@media(max-width:640px){.activity-grid{--gap:2px;grid-template-columns:repeat(27,minmax(0,1fr))}}
@media(max-width:420px){body{padding:14px}main.with-activity{padding:26px 16px 18px}}
</style>
</head>
<body>
<a class="brand" href="{{.Site}}/" dir="ltr">kaata.</a>
<main{{if .Person}} class="person{{if .Calendar}} with-activity{{end}}"{{end}}>
{{- with .Person}}
<div class="photo" aria-hidden="true">{{$.Initial}}{{if .PictureURL}}<img src="{{.PictureURL}}" alt="" referrerpolicy="no-referrer">{{end}}</div>
<h1><bdi>{{.Name}}</bdi></h1>
{{- if .Username}}
<p class="username"><bdi dir="ltr">@{{.Username}}</bdi></p>
{{- end}}
<p class="lead">{{$.Lead}}</p>
{{- with $.Calendar}}
<section class="activity" aria-labelledby="activity-title">
<div class="activity-heading">
  <h2 id="activity-title">{{.Title}}</h2>
  <p class="activity-summary">{{.Summary}}</p>
</div>
<div class="activity-grid" id="activity-grid" dir="ltr" role="group" aria-labelledby="activity-title">
  {{- range .Weeks}}
  <div class="activity-week">
    <small aria-hidden="true">{{.Month}}</small>
    {{- range .Cells}}
      {{- if .Date}}
      <button class="activity-cell" type="button" dir="auto" data-level="{{.Level}}" title="{{.Label}}" aria-label="{{.Label}}" aria-pressed="{{.Last}}" tabindex="{{if .Last}}0{{else}}-1{{end}}"></button>
      {{- else}}<span class="activity-cell"></span>{{end}}
    {{- end}}
  </div>
  {{- end}}
</div>
<div class="activity-footer">
  <p id="activity-date" class="activity-date" role="status" dir="auto">{{.LastLabel}}</p>
  <div class="activity-key"><span>{{.Less}}</span>{{range $level, $label := .Levels}}<i data-level="{{$level}}" aria-hidden="true"></i>{{end}}<span>{{.More}}</span></div>
</div>
</section>
{{- end}}
<a class="button dark app" id="app" href="kaata://people/{{.AccountID}}">{{$.App}}</a>
<a class="button web" href="{{$.Site}}/app/people/{{.AccountID}}">{{$.Web}}</a>
<p class="stores">{{$.NoApp}}<br>
<a class="google" href="{{$.PlayURL}}" rel="noreferrer">Google Play</a>
<a class="apple" href="{{$.AppStoreURL}}" rel="noreferrer">App Store</a></p>
{{- else}}
<h1>{{if .Unavailable}}{{.Busy}}{{else}}{{.Gone}}{{end}}</h1>
<p class="lead">{{if .Unavailable}}{{.BusyHelp}}{{else}}{{.GoneHelp}}{{end}}</p>
<a class="button dark" href="{{.Site}}/">{{.Home}}</a>
{{- end}}
</main>
<nav>
<a href="?lang=en" lang="en" dir="ltr"{{if eq .Lang "en"}} aria-current="true"{{end}}>English</a>
<a href="?lang=fa" lang="fa" dir="rtl"{{if eq .Lang "fa"}} aria-current="true"{{end}}>دری</a>
<a href="?lang=ps" lang="ps" dir="rtl"{{if eq .Lang "ps"}} aria-current="true"{{end}}>پښتو</a>
</nav>
<script nonce="{{.Nonce}}">
(function(){
  var agent = navigator.userAgent, page = document.documentElement, app = document.getElementById("app");
  var android = /Android/i.test(agent);
  var ios = /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1);
  page.className = android ? "android" : ios ? "ios" : "computer";
  var calendar = document.getElementById("activity-grid");
  if (calendar) {
    var days = Array.from(calendar.querySelectorAll("button.activity-cell"));
    var selected = days[days.length - 1], detail = document.getElementById("activity-date");
    var offsets = {ArrowLeft:-7, ArrowRight:7, ArrowUp:-1, ArrowDown:1};
    var choose = function (cell) {
      if (days.indexOf(cell) < 0 || cell === selected) return;
      selected.setAttribute("aria-pressed", "false");
      selected.tabIndex = -1;
      selected = cell;
      cell.setAttribute("aria-pressed", "true");
      cell.tabIndex = 0;
      detail.textContent = cell.getAttribute("aria-label");
    };
    calendar.addEventListener("focusin", function (event) { choose(event.target); });
    calendar.addEventListener("click", function (event) { choose(event.target); });
    calendar.addEventListener("keydown", function (event) {
      var index = days.indexOf(event.target), shift = offsets[event.key];
      if (index < 0 || (shift === undefined && event.key !== "Home" && event.key !== "End")) return;
      event.preventDefault();
      var next = event.key === "Home" ? 0 : event.key === "End" ? days.length-1 : index + shift;
      if (next >= 0 && next < days.length) days[next].focus();
    });
  }
{{- with .Person}}
  // Without the app, Android stays on this person's web profile.
  if (android) app.href = "intent://people/" + {{.AccountID}} + "#Intent;scheme=kaata;package=af.kaata.app;S.browser_fallback_url=" + encodeURIComponent(location.href) + ";end";
  var photo = document.querySelector(".photo img");
  if (photo) {
    var drop = function(){ photo.remove(); };
    if (photo.complete && !photo.naturalWidth) drop(); else photo.addEventListener("error", drop);
  }
{{- end}}
  document.querySelectorAll("nav a").forEach(function(link){
    link.addEventListener("click", function(){
      try { localStorage.setItem("kaata_lang", link.lang); } catch (e) {}
    });
  });
})();
</script>
</body></html>`))
