package livelink

import (
	"context"
	_ "embed"
	"html/template"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/locale"
	"github.com/matee/kaata-backend/internal/metal"
	"github.com/matee/kaata-backend/internal/shared"
	ledger "github.com/matee/kaata-backend/internal/sync"
)

// The page itself: words, days and amounts for the statement in view.go. It has
// no script, and it looks like the bill because it uses the bill's stylesheet.
//
//go:embed page.html
var pageHTML string

//go:embed page.css
var pageCSS string

//go:embed closed.html
var closedHTML string

type words struct {
	Title, Preview, Always, Updated, Account string
	Owes, IsOwed, Even                       string
	Clear, ClearText, Empty, EmptyText       string
	List, ShopGave, ShopGot, Gave, Got       string
	Changed, Older, Newer, Range, Download   string
	Kinds                                    map[ledger.LiveKind]string
}

// {person} and {shop} are names, so a sentence never says "I" or "you": the
// customer, a son or a partner may be reading it. What the shop gave points up
// and is rose, what it got points down and is green, as on a bill.
var copies = map[string]words{
	"en": {
		Title: "Live account", Preview: "Open it to see the account as it is now.",
		Always: "Updates automatically.", Updated: "Last change: {day}, {time}", Account: "Account of {person}",
		Owes: "{person} owes {shop}", IsOwed: "{shop} owes {person}", Even: "Nothing left in {units}",
		Clear: "All settled", ClearText: "{person} and {shop} owe each other nothing.",
		Empty: "Nothing written yet", EmptyText: "What {shop} writes for {person} will show here.",
		List: "Tallies", ShopGave: "{shop} gave", ShopGot: "{shop} received", Gave: "Gave", Got: "Received",
		Changed: "The account changed while you were reading. You’re back at the latest tallies.",
		Older:   "Older", Newer: "Newer", Range: "{from} to {to} of {all}", Download: "Download Kaata",
		Kinds: map[ledger.LiveKind]string{ledger.LiveSale: "sale", ledger.LiveOpening: "earlier balance", ledger.LiveHawala: "hawala"},
	},
	"fa": {
		Title: "لینک حساب", Preview: "باز کنید و آخرین حساب را ببینید.",
		Always: "همیشه آخرین حساب.", Updated: "آخرین تغییر: {day}، ساعت {time}", Account: "حساب {person}",
		Owes: "{person} از {shop} قرضدار است", IsOwed: "{shop} از {person} قرضدار است", Even: "{units}: چیزی باقی نمانده",
		Clear: "حساب صاف است", ClearText: "{person} و {shop} از هم قرضدار نیستند.",
		Empty: "هنوز چیزی نوشته نشده", EmptyText: "هر چه {shop} برای {person} بنویسد، همین‌جا دیده می‌شود.",
		List: "ثبت‌ها", ShopGave: "{shop} داد", ShopGot: "{shop} گرفت", Gave: "داد", Got: "گرفت",
		Changed: "حساب در این میان تغییر کرد. این آخرین حساب است، از همین‌جا دوباره ببینید.",
		Older:   "قدیمی‌تر", Newer: "تازه‌تر", Range: "{from} تا {to} از {all}", Download: "دانلود کاتا",
		Kinds: map[ledger.LiveKind]string{ledger.LiveSale: "فروش", ledger.LiveOpening: "حساب قبلی", ledger.LiveHawala: "حواله"},
	},
	"ps": {
		Title: "د حساب لینک", Preview: "پرانیزئ او وروستی حساب وګورئ.",
		Always: "تل وروستی حساب.", Updated: "وروستی بدلون: {day}، {time} بجې", Account: "د {person} حساب",
		Owes: "{person} د {shop} پوروړی دی", IsOwed: "{shop} د {person} پوروړی دی", Even: "{units}: څه پاتې نه دي",
		Clear: "حساب تصفیه دی", ClearText: "{person} او {shop} د یو بل پوروړي نه دي.",
		Empty: "تر اوسه څه نه دي لیکل شوي", EmptyText: "هر څه چې {shop} د {person} لپاره ولیکي، همدلته ښکاري.",
		List: "ثبتونه", ShopGave: "{shop} ورکړل", ShopGot: "{shop} ترلاسه کړل", Gave: "ورکړل", Got: "ترلاسه کړل",
		Changed: "په دې منځ کې حساب بدل شو. دا وروستی حساب دی، له همدې ځایه یې بیا وګورئ.",
		Older:   "پخواني", Newer: "نوي", Range: "له {all} څخه {from} تر {to}", Download: "کاټه ښکته کړئ",
		Kinds: map[ledger.LiveKind]string{ledger.LiveSale: "پلور", ledger.LiveOpening: "پخوانی حساب", ledger.LiveHawala: "حواله"},
	},
}

type sum struct {
	Amount, Unit, Symbol string
	Metal                template.HTML
	Wide                 float64
}

// Long says that the badge has to write its sign smaller.
func (s sum) Long() bool { return len([]rune(s.Symbol)) > 2 }

type side struct {
	Way  string // owe or credit, as on the bill
	Says template.HTML
	Sums []sum
	One  bool
}

type row struct {
	Way, Arrow, Side, Kind, Amount, Unit, Day string
	Note                                      *string
}

type sheet struct {
	Words                                words
	Lang, Dir, Mark, Shop, Seal          string
	Updated, Total, Range, Newer         string
	Account, ClearTitle, ClearText, Even template.HTML
	ShopGave, ShopGot                    template.HTML
	Clear, Changed                       bool
	Sides                                []side
	Rows                                 []row
	Older                                int
}

// fill puts names into a sentence. Each keeps its own direction, so an English
// name never turns the words around it.
func fill(sentence string, values ...string) template.HTML {
	sentence = template.HTMLEscapeString(sentence)
	pairs := make([]string, 0, len(values))
	for i := 0; i+1 < len(values); i += 2 {
		pairs = append(pairs, "{"+values[i]+"}", `<bdi class="who">`+template.HTMLEscapeString(values[i+1])+`</bdi>`)
	}
	sentence = strings.NewReplacer(pairs...).Replace(sentence)
	// Pashto: a shop called "د کریم پلورنځی" brings its own "د" along, and nobody
	// says the word twice.
	return template.HTML(strings.ReplaceAll(sentence, `د <bdi class="who">د `, `<bdi class="who">د `))
}

func newSheet(p page, lang string) sheet {
	w := copies[lang]
	names := []string{"person", p.Person, "shop", p.Shop}
	digits := func(n int) string { return shared.BillAmount(strconv.Itoa(n), lang) }
	s := sheet{
		Words: w, Lang: lang, Dir: "ltr", Mark: shared.BillMark(p.Shop), Shop: p.Shop, Seal: p.Mark,
		Account: fill(w.Account, names...), ShopGave: fill(w.ShopGave, names...), ShopGot: fill(w.ShopGot, names...),
		Changed: p.Changed, Older: p.Older, Total: digits(p.total),
		Updated: strings.NewReplacer("{day}", shared.BillDay(p.UpdatedAt, lang),
			"{time}", shared.BillDigits(shared.BillTime(p.UpdatedAt).Format("15:04"), lang)).Replace(w.Updated),
	}
	if locale.RTL(lang) {
		s.Dir = "rtl"
	}
	// Everything one side owes stands together, and money of two kinds is never
	// added up. What came out even gets one quiet line.
	owe, credit := side{Way: "owe", Says: fill(w.Owes, names...)}, side{Way: "credit", Says: fill(w.IsOwed, names...)}
	var even []string
	for _, b := range p.Balances {
		amount := shared.BillAmount(b.Amount, lang)
		one := sum{Amount: amount, Unit: metal.Unit(b.Currency, lang), Symbol: shared.BillSymbol(b.Currency),
			Metal: metal.Mark(b.Currency, 32), Wide: shared.BillWide(amount)}
		switch {
		case strings.Trim(b.Amount, "-+0.") == "":
			even = append(even, one.Unit)
		case strings.HasPrefix(b.Amount, "-"):
			credit.Sums = append(credit.Sums, one)
		default:
			owe.Sums = append(owe.Sums, one)
		}
	}
	for _, one := range []side{owe, credit} {
		if len(one.Sums) > 0 {
			one.One = len(p.Balances)-len(even) == 1
			s.Sides = append(s.Sides, one)
		}
	}
	comma := ", "
	if s.Dir == "rtl" {
		comma = "، "
	}
	switch {
	case len(s.Sides) > 0 && len(even) > 0:
		s.Even = fill(w.Even, "units", strings.Join(even, comma))
	case len(s.Sides) > 0:
	case p.total == 0:
		s.Clear, s.ClearTitle, s.ClearText = true, fill(w.Empty), fill(w.EmptyText, names...)
	default:
		s.Clear, s.ClearTitle, s.ClearText = true, fill(w.Clear), fill(w.ClearText, names...)
	}
	for _, e := range p.Entries {
		r := row{Way: "gave", Arrow: "u", Side: w.Gave, Kind: w.Kinds[e.Kind], Note: e.Note, Unit: metal.Unit(e.Currency, lang),
			Amount: shared.BillAmount(e.Amount, lang), Day: shared.BillDay(e.Date, lang)}
		if e.Kind == ledger.LiveSale {
			r.Note = nil
		}
		if e.Type != "debt" {
			r.Way, r.Arrow, r.Side = "recv", "d", w.Got
		}
		s.Rows = append(s.Rows, r)
	}
	if p.total > pageSize {
		first := p.number*pageSize + 1
		s.Range = strings.NewReplacer("{from}", digits(first), "{to}", digits(first+len(p.Entries)-1), "{all}", digits(p.total)).Replace(w.Range)
	}
	switch {
	case p.number == 1:
		s.Newer = "?"
	case p.number > 1:
		s.Newer = "?page=" + strconv.Itoa(p.number-1) + "&mark=" + p.Mark
	}
	return s
}

func render(out io.Writer, p page, lang string) error {
	return livePage.Execute(out, newSheet(p, locale.Normalize(lang)))
}

// language is the one the shop's bills have for this customer. Only when nobody
// told the shop's language does the reader's browser decide.
func (h *Handler) language(ctx context.Context, nonce []byte, browser string) string {
	lang := ""
	if tx, err := h.pool.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly}); err == nil {
		defer tx.Rollback(ctx)
		var vault, user string
		if tx.QueryRow(ctx, "SELECT vault_id::text,customer_id::text FROM live_links WHERE nonce=$1", nonce).Scan(&vault, &user) == nil {
			lang, _ = ledger.LiveLanguage(ctx, tx, vault, user)
		}
	}
	if lang == "" {
		return locale.FromAcceptLanguage(browser)
	}
	return locale.Normalize(lang)
}

// The fonts of the bill, if this phone has them already or gets them at once.
// They never hold the page back, and nothing moves when they arrive too late.
func fontFaces(dir string) string {
	script := "latin"
	if dir == "rtl" {
		script = "arabic"
	}
	css := ""
	for _, weight := range []string{"500", "600"} {
		css += `@font-face{font-family:Vazirmatn;font-weight:` + weight + `;font-display:optional;src:url(/fonts/vazirmatn-` +
			script + `-` + weight + `-normal.woff2)format("woff2")}`
	}
	return css
}

const frameCSS = `body{margin:0;background:#fff}
@supports(-webkit-touch-callout:none){html{-webkit-text-size-adjust:100%}}
.wrap{max-width:520px;margin:0 auto;padding:24px 16px 40px}
@media(min-width:600px){.wrap{padding-top:56px}}
@media print{@page{margin:14mm 12mm}.wrap{max-width:none;padding:0}}
`

var classNames = regexp.MustCompile(`\.([a-z][a-z-]*)`)

// usedRules leaves out what this page doesn't have: a tab strip, photos, voice
// notes and the movement of the bill's script are three quarters of its styles.
func usedRules(css string, used map[string]bool) string {
	var out strings.Builder
	for {
		open := strings.IndexByte(css, '{')
		if open < 0 {
			return out.String()
		}
		end, depth := open, 0
		for ; end < len(css); end++ {
			if css[end] == '{' {
				depth++
			} else if css[end] == '}' {
				if depth--; depth == 0 {
					break
				}
			}
		}
		if end == len(css) {
			return out.String()
		}
		head, body := strings.TrimSpace(css[:open]), css[open+1:end]
		css = css[end+1:]
		if strings.HasPrefix(head, "@") {
			if head == "@media print" {
				out.WriteString(head + "{" + usedRules(body, used) + "}")
			}
			continue
		}
		var kept []string
		for _, selector := range strings.Split(head, ",") {
			missing := strings.Contains(selector, "[data-s") || strings.Contains(selector, "aria-") || strings.Contains(selector, "button")
			for _, class := range classNames.FindAllStringSubmatch(selector, -1) {
				missing = missing || !used[class[1]]
			}
			if !missing {
				kept = append(kept, strings.TrimSpace(selector))
			}
		}
		if len(kept) > 0 {
			out.WriteString(strings.Join(kept, ",") + "{" + strings.TrimSpace(body) + "}")
		}
	}
}

func pageStyles() map[string]template.CSS {
	used := map[string]bool{}
	for _, list := range regexp.MustCompile(`class="([^"]*)"`).FindAllStringSubmatch(pageHTML, -1) {
		for _, class := range strings.Fields(list[1]) {
			used[class] = true
		}
	}
	for _, class := range []string{"owe", "credit", "gave", "recv", "who"} {
		used[class] = true
	}
	own := regexp.MustCompile(`(?s)/\*.*?\*/`).ReplaceAllString(pageCSS, "")
	css := usedRules(string(shared.BillStyles()), used) + own
	// Room between the signs of a stylesheet costs a slow phone a second.
	css = regexp.MustCompile(`\s*([{};,])\s*`).ReplaceAllString(strings.Join(strings.Fields(css), " "), "$1")
	css = strings.ReplaceAll(css, ": ", ":")
	return map[string]template.CSS{
		"ltr": template.CSS(fontFaces("ltr") + frameCSS + css),
		"rtl": template.CSS(fontFaces("rtl") + frameCSS + css),
	}
}

var livePage = func() *template.Template {
	styles := pageStyles()
	return template.Must(template.New("live").Funcs(template.FuncMap{
		"styles": func(dir string) template.CSS { return styles[dir] },
	}).Parse(pageHTML))
}()

// A link that is off and a server that has no answer. Nobody knows here which
// language the reader has, and a phone's own language often isn't it, so the
// page says it in all three, and first in the one the browser asks for.
type said struct{ Lang, Dir, Title, Text string }

var gone = map[string]said{
	"fa": {"fa", "rtl", "این لینک دیگر باز نمی‌شود", "از کسی که آن را فرستاده بود، لینک نو بخواهید."},
	"ps": {"ps", "rtl", "دا لینک نور نه پرانیستل کېږي", "له هغه چا څخه نوی لینک وغواړئ چې دا یې درلېږلی و."},
	"en": {"en", "ltr", "This link doesn’t open any more", "Ask whoever sent it for a new one."},
}

// The website's proxy has the same words for when this server is away
// (live_unavailable in apps/web/Caddyfile), and a test compares them.
var busy = map[string]said{
	"fa": {"fa", "rtl", "حساب همین حالا باز نشد", "کمی بعد دوباره بازش کنید."},
	"ps": {"ps", "rtl", "حساب همدا اوس پرانیستل نه شو", "لږ وروسته یې بیا پرانیزئ."},
	"en": {"en", "ltr", "The account can’t be opened right now", "Open it again in a moment."},
}

var closedPage = template.Must(template.New("closed").Parse(closedHTML))

func closed(w http.ResponseWriter, r *http.Request, status int, words map[string]said) {
	if r.URL.Query().Get("format") == "json" {
		text := "No longer available"
		if status >= 500 {
			text = "Try again in a moment"
		}
		http.Error(w, text, status)
		return
	}
	first := locale.FromAcceptLanguage(r.Header.Get("Accept-Language"))
	says := []said{words[first]}
	for _, lang := range []string{"fa", "ps", "en"} {
		if lang != first {
			says = append(says, words[lang])
		}
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(status)
	_ = closedPage.Execute(w, map[string]any{"Lang": first, "Dir": words[first].Dir, "Says": says, "Fonts": template.CSS(fontFaces("rtl"))})
}
