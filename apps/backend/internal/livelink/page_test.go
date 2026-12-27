package livelink

import (
	"bytes"
	"compress/gzip"
	"flag"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	ledger "github.com/matee/kaata-backend/internal/sync"
)

func show(t *testing.T, p page, lang string) string {
	t.Helper()
	var out bytes.Buffer
	if err := render(&out, p, lang); err != nil {
		t.Fatal(err)
	}
	return out.String()
}

// What a reader sees: no styles, no tags, and one space between the words.
func seen(html string) string {
	html = regexp.MustCompile(`(?s)<style>.*?</style>`).ReplaceAllString(html, "")
	html = regexp.MustCompile(`<[^>]*>`).ReplaceAllString(html, " ")
	return strings.Join(strings.Fields(html), " ")
}

func unavailablePage(t *testing.T, language string) string {
	t.Helper()
	r := httptest.NewRequest("GET", publicPath+"x", nil)
	r.Header.Set("Accept-Language", language)
	w := httptest.NewRecorder()
	closed(w, r, http.StatusNotFound, gone)
	return w.Body.String()
}

func account(balances []ledger.LiveBalance, entries ...ledger.LiveEntry) page {
	return page{LiveStatement: &ledger.LiveStatement{Shop: "Karim Store", Person: "احمد", Balances: balances, Entries: entries, UpdatedAt: kabul("2026-12-27T14:05")}, total: len(entries)}
}

func kabul(local string) int64 {
	at, err := time.Parse(time.RFC3339, local+":00+04:30")
	if err != nil {
		panic(err)
	}
	return at.UnixMilli()
}

func TestKabulDays(t *testing.T) {
	for local, want := range map[string]string{
		"2026-01-01T00:10": "1 Jan 2026", "2026-01-01T04:29": "1 Jan 2026", "2026-01-01T04:30": "1 Jan 2026",
		"2026-01-31T23:59": "31 Jan 2026", "2026-02-01T00:10": "1 Feb 2026",
	} {
		p := account(nil, ledger.LiveEntry{Date: kabul(local), Amount: "1", Currency: "AFN"})
		p.UpdatedAt = kabul(local)
		html := show(t, p, "en")
		if !strings.Contains(html, `<time class="rwhen">`+want+"</time>") || !strings.Contains(html, "Last change: "+want+", "+local[11:]) {
			t.Errorf("%s is not %s", local, want)
		}
	}
	p := account(nil, ledger.LiveEntry{Date: kabul("2026-03-21T00:10"), Amount: "1", Currency: "AFN"})
	for lang, want := range map[string]string{"fa": "۱ حمل ۱۴۰۵", "ps": "۱ وری ۱۴۰۵"} {
		if html := show(t, p, lang); !strings.Contains(html, want) {
			t.Errorf("the Kabul new year in %s: %s", lang, regexp.MustCompile(`<time.*?</time>`).FindString(html))
		}
	}
}

func TestGoldAndSilverSayTheirUnit(t *testing.T) {
	single := show(t, account([]ledger.LiveBalance{{Currency: "AUM", Amount: "3"}}), "fa")
	if !strings.Contains(single, `class="badge" data-metal`) {
		t.Error("the stamp is missing when a metal is the only balance")
	}
	html := show(t, account([]ledger.LiveBalance{{Currency: "AFN", Amount: "12.34"}, {Currency: "AUM", Amount: "-11664"}},
		ledger.LiveEntry{Currency: "XAG", Amount: "2.5"}), "en")
	text := seen(html)
	for _, want := range []string{"احمد owes Karim Store ؋ 12.34 AFN", "Karim Store owes احمد", "11,664 mg gold", "2.5 oz silver"} {
		if !strings.Contains(text, want) {
			t.Errorf("%q is missing in %s", want, text)
		}
	}
	if strings.Contains(html, "AUM") || strings.Contains(html, "XAG") || strings.Contains(html, "-11") {
		t.Error("a code or a minus nobody understands")
	}
}

func TestWhoOwesWhom(t *testing.T) {
	entry := ledger.LiveEntry{Amount: "5", Currency: "AFN", Type: "debt"}
	for _, test := range []struct {
		name, lang, want, never string
		balances                []ledger.LiveBalance
		entries                 []ledger.LiveEntry
	}{
		{"owes", "fa", "احمد از Karim Store قرضدار است ۱۲٬۵۰۰ AFN", "Karim Store از احمد", []ledger.LiveBalance{{Currency: "AFN", Amount: "12500.00"}}, []ledger.LiveEntry{entry}},
		{"is owed", "fa", "Karim Store از احمد قرضدار است ۷٫۲۵ USD", "احمد از Karim", []ledger.LiveBalance{{Currency: "USD", Amount: "-7.25"}}, []ledger.LiveEntry{entry}},
		{"is owed", "ps", "Karim Store د احمد پوروړی دی ۷٫۲۵ USD", "احمد د Karim", []ledger.LiveBalance{{Currency: "USD", Amount: "-7.25"}}, []ledger.LiveEntry{entry}},
		{"settled", "fa", "حساب صاف است احمد و Karim Store از هم قرضدار نیستند.", "قرضدار است", []ledger.LiveBalance{{Currency: "AFN", Amount: "0.00"}, {Currency: "USD", Amount: "0"}}, []ledger.LiveEntry{entry}},
		{"settled", "en", "All settled احمد and Karim Store owe each other nothing.", " owes ", []ledger.LiveBalance{{Currency: "AFN", Amount: "0.00"}}, []ledger.LiveEntry{entry}},
		{"empty", "en", "Nothing written yet What Karim Store writes for احمد will show here.", "All settled", nil, nil},
		{"one even", "en", "احمد owes Karim Store 9 USD Nothing left in AFN", "0 AFN", []ledger.LiveBalance{{Currency: "AFN", Amount: "0.00"}, {Currency: "USD", Amount: "9"}}, []ledger.LiveEntry{entry}},
	} {
		text := seen(show(t, account(test.balances, test.entries...), test.lang))
		if !strings.Contains(text, test.want) || strings.Contains(text, test.never) {
			t.Errorf("%s in %s: %s", test.name, test.lang, text)
		}
	}
	own := account([]ledger.LiveBalance{{Currency: "AFN", Amount: "5"}}, entry)
	own.Shop = "د کریم پلورنځی"
	if text := seen(show(t, own, "ps")); !strings.Contains(text, "احمد د کریم پلورنځی پوروړی دی") {
		t.Error("the Pashto word stands there twice: " + text)
	}
	// Three kinds of money stay three amounts.
	html := show(t, account([]ledger.LiveBalance{{Currency: "AFN", Amount: "100"}, {Currency: "USD", Amount: "20"}, {Currency: "PKR", Amount: "3"}}, entry), "en")
	if strings.Count(html, `class="balance"`) != 3 || strings.Contains(html, "123") {
		t.Error("currencies were added up")
	}
}

func TestRowsSayWhoGave(t *testing.T) {
	note := "دو بوجی آرد"
	p := account([]ledger.LiveBalance{{Currency: "AFN", Amount: "300"}},
		ledger.LiveEntry{Type: "debt", Kind: ledger.LiveSale, Amount: "1000", Currency: "AFN", Date: kabul("2026-12-26T10:00"), Note: &note},
		ledger.LiveEntry{Type: "payment", Kind: ledger.LivePayment, Amount: "700", Currency: "AFN", Date: kabul("2026-12-25T10:00")})
	if strings.Contains(show(t, p, "fa"), note) {
		t.Error("a sale note was shown")
	}
	for lang, title := range map[string]string{"en": "Tallies", "fa": "ثبت‌ها", "ps": "ثبتونه"} {
		if !strings.Contains(seen(show(t, p, lang)), title) {
			t.Errorf("%s list must use the app's tally label %q", lang, title)
		}
	}
	p.Entries[1].Note = &note
	text := seen(show(t, p, "fa"))
	for _, want := range []string{"Karim Store داد", "Karim Store گرفت", "۱٬۰۰۰ AFN ۵ جدی ۱۴۰۵ داد · فروش", "۷۰۰ AFN ۴ جدی ۱۴۰۵ گرفت دو بوجی آرد"} {
		if !strings.Contains(text, want) {
			t.Errorf("%q is missing in %s", want, text)
		}
	}
	if html := show(t, p, "fa"); !strings.Contains(html, `<html lang="fa" dir="rtl">`) || !strings.Contains(html, `<div class="words" dir="auto">`) {
		t.Error("direction")
	}
	if html := show(t, p, "en"); !strings.Contains(html, `<html lang="en" dir="ltr">`) {
		t.Error("direction")
	}
}

func TestNamesAndNotesStayText(t *testing.T) {
	note := `<img src=x onerror=alert(1)>`
	p := account([]ledger.LiveBalance{{Currency: "AFN", Amount: "1"}}, ledger.LiveEntry{Amount: "1", Currency: "AFN", Note: &note})
	p.Shop, p.Person = `<script>shop</script>`, `{shop}"><b>`
	for _, lang := range []string{"en", "fa", "ps"} {
		html := show(t, p, lang)
		for _, bad := range []string{"<script", "<img", `"><b>`} {
			if strings.Contains(html, bad) {
				t.Errorf("%s: %s", lang, bad)
			}
		}
	}
}

func TestOlderAndChanged(t *testing.T) {
	rows := make([]ledger.LiveEntry, pageSize)
	for i := range rows {
		rows[i] = ledger.LiveEntry{Type: "debt", Amount: "10", Currency: "AFN", Date: kabul("2026-12-26T10:00")}
	}
	p := account([]ledger.LiveBalance{{Currency: "AFN", Amount: "1200"}}, rows...)
	p.Mark, p.total, p.Older = "seal", 120, 1
	first := show(t, p, "en")
	if !strings.Contains(seen(first), "1 to 50 of 120 Older") || !strings.Contains(first, `href="?page=1&amp;mark=seal#list"`) || strings.Contains(first, `rel="prev"`) {
		t.Error("first page")
	}
	p.number, p.Older = 1, 2
	if middle := show(t, p, "en"); !strings.Contains(seen(middle), "Newer 51 to 100 of 120 Older") || !strings.Contains(middle, `href="?#list" rel="prev"`) {
		t.Error("second page")
	}
	p.number, p.Older, p.Entries = 2, 0, rows[:20]
	last := show(t, p, "fa")
	if !strings.Contains(seen(last), "تازه‌تر ۱۰۱ تا ۱۲۰ از ۱۲۰") || !strings.Contains(last, `href="?page=1&amp;mark=seal#list"`) || strings.Contains(last, `rel="next"`) {
		t.Error("last page")
	}
	if strings.Contains(first, `role="status"`) {
		t.Error("nothing had changed")
	}
	p.number, p.Changed = 0, true
	if changed := show(t, p, "fa"); !strings.Contains(changed, copies["fa"].Changed) {
		t.Error("the reader isn't told that the account changed")
	}
	p = account(nil)
	p.Changed = true
	if !strings.Contains(show(t, p, "ps"), copies["ps"].Changed) {
		t.Error("the last tally disappeared without a change notice")
	}
}

func TestPreviewSaysNothing(t *testing.T) {
	p := account([]ledger.LiveBalance{{Currency: "AFN", Amount: "98765"}}, ledger.LiveEntry{Amount: "98765", Currency: "AFN"})
	for _, lang := range []string{"en", "fa", "ps"} {
		head := strings.Split(show(t, p, lang), "</head>")[0]
		for _, bad := range []string{"98", "۹۸", "Karim", "احمد", "og:image", "2026", "۱۴۰۵"} {
			if strings.Contains(regexp.MustCompile(`(?s)<style>.*?</style>`).ReplaceAllString(head, ""), bad) {
				t.Errorf("%s preview has %q", lang, bad)
			}
		}
		if !strings.Contains(head, copies[lang].Preview) || !strings.Contains(head, "noindex") {
			t.Errorf("%s preview", lang)
		}
	}
}

func TestClosedPages(t *testing.T) {
	for _, language := range []string{"", "fa-AF,en;q=0.5", "ps", "de"} {
		page := unavailablePage(t, language)
		for _, lang := range []string{"en", "fa", "ps"} {
			if !strings.Contains(page, gone[lang].Title) || !strings.Contains(page, gone[lang].Text) {
				t.Errorf("%q lacks %s", language, lang)
			}
		}
	}
	if !strings.Contains(unavailablePage(t, "fa"), `<html lang="fa" dir="rtl">`) || !strings.Contains(unavailablePage(t, ""), "<h1>"+gone["en"].Title) {
		t.Error("the reader's own language comes first")
	}
	// The website's proxy says the same when this whole server is away.
	if proxy, err := os.ReadFile("../../../web/Caddyfile"); err == nil {
		for _, lang := range []string{"en", "fa", "ps"} {
			if !strings.Contains(string(proxy), ">"+busy[lang].Title+"<") || !strings.Contains(string(proxy), ">"+busy[lang].Text+"<") {
				t.Errorf("apps/web/Caddyfile has other words in %s", lang)
			}
		}
	}
	// A database that is away is a moment's trouble, never "no longer available".
	pool, err := pgxpool.New(t.Context(), "postgres://nobody:x@127.0.0.1:1/none?connect_timeout=1")
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	router := chi.NewRouter()
	New(pool, "", "").Public(router)
	for _, suffix := range []string{"", "?format=json"} {
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest("GET", publicPath+strings.Repeat("A", 32)+suffix, nil))
		body := w.Body.String()
		if w.Code != 503 || w.Header().Get("Retry-After") == "" || !strings.Contains(w.Header().Get("Cache-Control"), "no-store") || strings.Contains(body, gone["en"].Title) || strings.Contains(body, "No longer") {
			t.Errorf("a database that is away: %d %s", w.Code, seen(body))
		}
	}
}

// The bill's stylesheet belongs to the bill. If a rule this page counts on gets
// another name there, this says so before a customer sees a bare page.
func TestStylesAreThereAndSmall(t *testing.T) {
	rows := make([]ledger.LiveEntry, pageSize)
	note := "بابت دو بوجی آرد و یک بوجی برنج"
	for i := range rows {
		rows[i] = ledger.LiveEntry{Type: []string{"debt", "payment"}[i%2], Kind: ledger.LiveSale, Amount: strconv.Itoa(1000 + 37*i), Currency: "AFN", Date: kabul("2026-12-26T10:00"), Note: &note}
	}
	p := account([]ledger.LiveBalance{{Currency: "AFN", Amount: "1200"}, {Currency: "AUM", Amount: "-1"}}, rows...)
	p.total, p.Older, p.Mark = 120, 1, "seal"
	html := show(t, p, "fa")
	css := regexp.MustCompile(`(?s)<style>(.*?)</style>`).FindStringSubmatch(html)[1]
	for _, class := range []string{"wrap", "bill", "billhead", "shopmark", "shophead", "billdate", "statement", "settled", "hero", "clearhead", "cleartitle",
		"clearsub", "balance", "figure", "cur", "badge", "listhead", "listtitle", "listcount", "rows", "row", "ic", "rmid", "rtop", "ramtrow", "ramt", "rcur", "rwhen", "foot", "foottag"} {
		if !regexp.MustCompile(`\.` + class + `[^a-z-]`).MatchString(css) {
			t.Errorf("no style for .%s", class)
		}
	}
	for _, bad := range []string{"<script", "http://", "https://", "ZgotmplZ"} {
		if strings.Contains(html, bad) {
			t.Errorf("the page has %s", bad)
		}
	}
	var packed bytes.Buffer
	zip := gzip.NewWriter(&packed)
	_, _ = zip.Write([]byte(html))
	_ = zip.Close()
	t.Logf("%d bytes, %d packed", len(html), packed.Len())
	if len(html) > 48<<10 || packed.Len() > 7<<10 {
		t.Errorf("too heavy for a slow phone: %d bytes, %d packed", len(html), packed.Len())
	}
}

// The shop's word on the language counts, not the phone's: a phone in Kabul
// often speaks English while its owner doesn't.
func checkLanguage(t *testing.T, db *pgxpool.Pool, h *Handler, book, user, owner, live string) {
	t.Helper()
	ctx := t.Context()
	nonce := parseToken(strings.TrimPrefix(live, publicPath))
	tx, err := db.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	is := func(want string) {
		t.Helper()
		if got, err := ledger.LiveLanguage(ctx, tx, book, user); err != nil || got != want {
			t.Fatalf("language %q, want %q: %v", got, want, err)
		}
	}
	set := func(sql string, args ...any) {
		t.Helper()
		if _, err := tx.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	setting := func(at int, key, value string) {
		t.Helper()
		set(`INSERT INTO events(event_id,vault_id,hlc_physical_ms,hlc_logical,hlc_device_id,device_id,account_id,target_id,event_type,payload,server_seq)
 VALUES(gen_random_uuid(),$1,$2::bigint,0,$3,$3,$4,$1,'vault_setting_set',jsonb_build_object('key',$5::text,'value',$6::text),$2::bigint)`, book, 900000+at, user, owner, key, value)
	}
	is("")
	if h.language(ctx, nonce, "ps-AF,en;q=0.4") != "ps" || h.language(ctx, nonce, "") != "en" {
		t.Fatal("nobody told the shop's language, so the browser decides")
	}
	set(`INSERT INTO installs(install_id,account_id,app_locale,last_seen_at) VALUES(gen_random_uuid(),$1,'fa',now())`, owner)
	is("fa")
	setting(1, "bill_language", "ps")
	is("ps")
	setting(2, "bill_language:"+user, "en")
	is("en")
	setting(3, "bill_language:"+user, "default")
	is("ps")
	setting(4, "bill_language", "ask")
	is("fa")
}

var pageOut = flag.String("page-out", "", "directory to write sample pages into, to look at them")

// The page as it is sent, for a look in a browser:
//
//	go test ./internal/livelink -run TestWritePages -page-out <dir>
func TestWritePages(t *testing.T) {
	if *pageOut == "" {
		t.Skip("only with -page-out")
	}
	fonts, _ := filepath.Abs("../../../web/public/fonts")
	write := func(name, html string) {
		html = strings.ReplaceAll(html, "url(/fonts/", "url(file:///"+filepath.ToSlash(fonts)+"/")
		// A picture is taken at once; the page itself doesn't wait for the font.
		html = strings.ReplaceAll(html, "font-display:optional", "font-display:block")
		if err := os.WriteFile(filepath.Join(*pageOut, name+".html"), []byte(html), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	words := map[string][]string{"en": {"Karim Store", "Ahmad", "two bags of flour", "cash"},
		"fa": {"فروشگاه کریم", "احمد", "دو بوجی آرد", "نقد"}, "ps": {"د کریم پلورنځی", "احمد", "دوه بوجۍ اوړه", "نغدې"}}
	for lang, say := range words {
		sample := func(balances []ledger.LiveBalance, entries ...ledger.LiveEntry) page {
			p := account(balances, entries...)
			p.Shop, p.Person = say[0], say[1]
			return p
		}
		row := func(way string, kind ledger.LiveKind, amount, unit, day, note string) ledger.LiveEntry {
			e := ledger.LiveEntry{Type: way, Kind: kind, Amount: amount, Currency: unit, Date: kabul(day + "T10:00")}
			if note != "" {
				e.Note = &note
			}
			return e
		}
		afn := []ledger.LiveEntry{row("debt", ledger.LiveSale, "3200", "AFN", "2026-12-27", ""), row("payment", ledger.LivePayment, "5000", "AFN", "2026-12-21", ""),
			row("debt", ledger.LiveDebt, "8400", "AFN", "2026-12-09", ""), row("debt", ledger.LiveOpening, "5850", "AFN", "2026-11-30", "")}
		write(lang+"-owes", show(t, sample([]ledger.LiveBalance{{Currency: "AFN", Amount: "12450"}}, afn...), lang))
		write(lang+"-credit", show(t, sample([]ledger.LiveBalance{{Currency: "AFN", Amount: "-1800"}}, row("payment", ledger.LivePayment, "5000", "AFN", "2026-12-21", ""), afn[0]), lang))
		write(lang+"-settled", show(t, sample([]ledger.LiveBalance{{Currency: "AFN", Amount: "0.00"}}, row("payment", ledger.LivePayment, "3200", "AFN", "2026-12-27", ""), row("debt", ledger.LiveSale, "3200", "AFN", "2026-12-20", "")), lang))
		write(lang+"-empty", show(t, sample(nil), lang))
		many := sample([]ledger.LiveBalance{{Currency: "AFN", Amount: "12450"}, {Currency: "USD", Amount: "320.50"}, {Currency: "PKR", Amount: "0"}, {Currency: "AUM", Amount: "-11664"}, {Currency: "XAG", Amount: "-2.5"}},
			row("debt", ledger.LiveDebt, "3200", "AFN", "2026-12-27", say[2]), row("payment", ledger.LivePayment, "11664", "AUM", "2026-12-24", ""),
			row("debt", ledger.LiveHawala, "320.50", "USD", "2026-12-21", ""), row("payment", ledger.LivePayment, "5000", "AFN", "2026-12-20", say[3]))
		write(lang+"-many", show(t, many, lang))
		long := sample([]ledger.LiveBalance{{Currency: "IRR", Amount: "1234567890123.45"}, {Currency: "AFN", Amount: "-98765432.10"}}, row("debt", ledger.LiveDebt, "1234567890123.45", "IRR", "2026-12-27", strings.Repeat(say[2]+" ", 12)))
		long.Shop, long.Person = strings.Repeat(say[0]+" ", 4), strings.Repeat(say[1]+" ", 6)
		write(lang+"-long", show(t, long, lang))
		var fifty []ledger.LiveEntry
		for i := 0; i < pageSize; i++ {
			fifty = append(fifty, row([]string{"debt", "debt", "payment"}[i%3], ledger.LiveDebt, strconv.Itoa(350+137*i), "AFN", "2026-12-0"+strconv.Itoa(9-i/6), ""))
		}
		paged := sample([]ledger.LiveBalance{{Currency: "AFN", Amount: "12450"}}, fifty...)
		paged.total, paged.number, paged.Older, paged.Mark = 137, 1, 2, "seal"
		write(lang+"-older", show(t, paged, lang))
		paged.number, paged.Older, paged.Changed = 0, 1, true
		write(lang+"-changed", show(t, paged, lang))
		write(lang+"-gone", unavailablePage(t, lang))
		w := httptest.NewRecorder()
		r := httptest.NewRequest("GET", "/", nil)
		r.Header.Set("Accept-Language", lang)
		closed(w, r, 503, busy)
		write(lang+"-busy", w.Body.String())
	}
}
