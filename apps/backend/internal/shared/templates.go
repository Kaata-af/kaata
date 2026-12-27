package shared

import (
	_ "embed"
	"html/template"
	"math"
	"strconv"
	"strings"
)

// The bill's styles are a real stylesheet, because the website shows the same
// bill with the same file: apps/web/src/pages/CustomerView.css is a copy, and
// a test on each side fails when the two differ.
//
//go:embed bill.css
var billStylesheet string

// billCSS is what the page carries: the stylesheet without its comments and
// line breaks. html/template writes a template.CSS as it is.
var billCSS = template.CSS(compactCSS(billStylesheet))

// The motion script is shared the same way: apps/web/src/pages/bill-motion.js
// is the website's copy.
//
//go:embed bill.js
var billMotionModule string

// billMotion is that script as the page's own <script> takes it: without the
// comments, and without "export", which only a module may say.
var billMotion = template.JS(plainScript(billMotionModule))

// All currencies together: the merged list and the estimate in one currency.
// apps/web/src/pages/bill-all.js is the website's copy.
//
//go:embed bill_all.js
var billAllModule string

var billAll = template.JS(plainScript(billAllModule))

func plainScript(module string) string {
	var b strings.Builder
	for _, line := range strings.Split(module, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "//") || strings.HasPrefix(line, "/**") {
			continue
		}
		b.WriteString(strings.TrimPrefix(line, "export "))
		b.WriteByte('\n')
	}
	return b.String()
}

func compactCSS(css string) string {
	var b strings.Builder
	for {
		start := strings.Index(css, "/*")
		if start < 0 {
			break
		}
		b.WriteString(css[:start])
		end := strings.Index(css[start:], "*/")
		if end < 0 {
			css = ""
			break
		}
		css = css[start+end+2:]
	}
	b.WriteString(css)
	return strings.Join(strings.Fields(b.String()), " ")
}

// amountWide says how many digits wide a formatted amount is. bill.css picks a
// size from it, so that a long amount gets smaller and never breaks in the
// middle. A comma or a point takes half a digit, in either script.
func amountWide(amount string) float64 {
	wide := 0.0
	for _, r := range amount {
		switch r {
		case ',', '.', '٬', '٫':
			wide += 0.5
		default:
			wide++
		}
	}
	return math.Max(wide, 1)
}

// localizeNum rewrites ASCII digits + thousands commas to their Dari (fa-AF)
// equivalents — Persian digits (U+06F0..U+06F9) and the Arabic thousands
// separator (U+066C) — so a SERVER-rendered amount matches the CLIENT-side
// toLocaleString('fa-AF') output exactly. Without this the instant-painted
// balance shows "12,450" while the JS-rendered row amounts show "۱۲٬۴۵۰".
func localizeNum(s string) string {
	var b strings.Builder
	b.Grow(len(s) * 2)
	for _, r := range s {
		switch {
		case r >= '0' && r <= '9':
			b.WriteRune('۰' + (r - '0'))
		case r == ',':
			b.WriteRune('٬') // U+066C arabic thousands separator
		case r == '.':
			b.WriteRune('٫') // U+066B arabic decimal separator
		default:
			b.WriteRune(r)
		}
	}
	return b.String()
}

// absFmt formats |balance| with thousands separators and two decimal places
// for fractional amounts (whole amounts retain their original appearance),
// matching the inline and SPA bill renderers without rescaling stored amounts.
func absFmt(v float64) string {
	a := math.Abs(v)
	precision := 2
	if a == math.Trunc(a) {
		precision = 0
	}
	s := strconv.FormatFloat(a, 'f', precision, 64)
	whole, fraction, _ := strings.Cut(s, ".")
	formatted := groupThousands(whole)
	if fraction != "" {
		formatted += "." + fraction
	}
	return formatted
}

func groupThousands(s string) string {
	n := len(s)
	if n <= 3 {
		return s
	}
	out := make([]byte, 0, n+n/3)
	pre := n % 3
	if pre > 0 {
		out = append(out, s[:pre]...)
		if n > pre {
			out = append(out, ',')
		}
	}
	for i := pre; i < n; i += 3 {
		out = append(out, s[i:i+3]...)
		if i+3 < n {
			out = append(out, ',')
		}
	}
	return string(out)
}

// viewHTML — the focused, self-contained shared-ledger page. The server paints
// the summary + per-person OG meta and generic bill artwork + a skeleton, so the
// link opens to a styled page instantly; the
// inline script then fetches the snapshot and fills in the transaction list.
//
// Its look is bill.css. The script writes rows with the class names found
// there, and apps/web/src/pages/CustomerView.tsx writes the same ones.
const viewHTML = `<!doctype html>
<html lang="{{.Language}}" dir="{{if .RTL}}rtl{{else}}ltr{{end}}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#FFFFFF">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<!-- "only light" disables Chrome's Auto Dark Theme on Android, which would
     otherwise darken this light page when the phone is in dark mode. -->
<meta name="color-scheme" content="only light">
<!-- The two files most of the first screen is written in. Asked for here, they
     arrive with the stylesheet that names them, not after it. -->
<link rel="preload" href="/fonts/vazirmatn-{{if .RTL}}arabic{{else}}latin{{end}}-600-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/vazirmatn-{{if .RTL}}arabic{{else}}latin{{end}}-500-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/fonts/ledger.css">
<title>{{.OGTitle}}</title>
<meta name="description" content="{{.OGDesc}}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Kaata">
<meta property="og:title" content="{{.OGTitle}}">
<meta property="og:description" content="{{.OGDesc}}">
<meta property="og:url" content="{{.ShareURL}}">
{{if .OGImageURL}}
<meta property="og:image" content="{{.OGImageURL}}">
{{if .OGImageSecureURL}}<meta property="og:image:secure_url" content="{{.OGImageSecureURL}}">{{end}}
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="960">
<meta property="og:image:height" content="504">
<meta property="og:image:alt" content="kaata. چند دادید؟ چند گرفتید؟ دانلود رایگان کاتا">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="{{.OGImageURL}}">
<meta name="twitter:image:alt" content="kaata. چند دادید؟ چند گرفتید؟ دانلود رایگان کاتا">
{{else}}<meta name="twitter:card" content="summary">{{end}}
<meta name="twitter:title" content="{{.OGTitle}}">
<meta name="twitter:description" content="{{.OGDesc}}">
<style>
/* The page around the bill. The bill itself is bill.css, the same file the
   website uses for its own copy of this page. */
html{-webkit-text-size-adjust:100%}
body{margin:0;background:#fff;text-rendering:optimizeLegibility}
.wrap{max-width:520px;margin:0 auto;padding:28px 20px 48px}
@media (min-width:600px){.wrap{padding-top:56px}}
@media print{
  html,body{background:#fff}
  @page{
    margin:14mm 12mm;
    @bottom-center{content:counter(page) " / " counter(pages);direction:ltr;font:9pt sans-serif;color:#616161}
  }
  .wrap{max-width:none;padding:0}
}
{{billCSS}}
</style>
{{if gt (len .Currencies) 1}}<!-- Without the script nothing can turn to another currency, so all stand open. -->
<noscript><style>.bill .currencies{display:none}.bill .statement[hidden]:not(.all){display:block;margin-top:16px}</style></noscript>{{end}}
</head>
<body>
<div class="wrap bill" id="bill" dir="{{if .RTL}}rtl{{else}}ltr{{end}}">
  <div class="billhead">
    {{with .ShopMark}}<div class="shopmark" aria-hidden="true">{{.}}</div>{{end}}
    <div class="shopid">
      {{if .Shop}}<h1 class="shophead">{{.Shop}}</h1>{{end}}
      <!-- The bill's date. LOAD-BEARING under the paper rule: a link lives for
           good, so a two-year-old bill must read as "bill dated X" and never
           as today's balance. Hidden until the script below has written it. -->
      <div class="billdate" id="billDate" hidden></div>
    </div>
  </div>
  {{if gt (len .Currencies) 1}}
  <!-- Every balance at a glance. The statement and the tallies below are those
       of the currency in view. Printing shows all of them. -->
  <div class="currencies" id="currencies" role="tablist" aria-label="{{if eq .Language "ps"}}اسعار{{else if .RTL}}واحدهای پول{{else}}Currencies{{end}}">
    {{range $at, $c := .Currencies}}
    <button type="button" class="currency {{.Direction}}" role="tab" aria-selected="{{if $at}}false{{else}}true{{end}}" aria-controls="statement{{$at}}"{{if $at}} tabindex="-1"{{end}}>
      <span class="tile" aria-hidden="true"></span>
      <span class="badge" aria-hidden="true"{{if .Metal}} data-metal{{else if .LongSymbol}} data-long{{end}}>{{or .Metal .Symbol}}</span>
      <bdi class="code">{{.Currency}}</bdi>
      <span class="left"><span class="said">{{.Verb}} </span>{{if eq .Direction "owe"}}<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V7m-6 6 6-6 6 6"/></svg>{{else if eq .Direction "credit"}}<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v12m6-6-6 6-6-6"/></svg>{{end}}<bdi>{{.AbsBalance}}</bdi></span>
    </button>
    {{end}}
    {{with .Together}}<button type="button" class="currency every" role="tab" aria-selected="false" aria-controls="statementAll" tabindex="-1">
      <span class="tile" aria-hidden="true"></span>
      <span class="badge" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12.5 9 5 9-5"/><path d="m3 17 9 5 9-5"/></svg></span>
      <span class="code">{{.Name}}</span>
      <span class="left">{{.Count}}</span>
    </button>{{end}}
  </div>
  {{end}}
  <div class="statements" id="statements">
  {{if .Currencies}}
  {{range $at, $c := .Currencies}}
  <div class="statement {{.Direction}}" id="statement{{$at}}" data-currency="{{.Currency}}"{{if gt (len $.Currencies) 1}} role="tabpanel" aria-label="{{.Currency}}"{{end}}{{if $at}} hidden{{end}}>
    <div class="hero paper" style="--wide:{{.Wide}}">
      <p class="stmt"><span class="who">{{$.Person}}</span> {{.Verb}}</p>
      <div class="balance"><bdi class="figure">{{.AbsBalance}}</bdi><span class="cur unit">{{.Currency}}</span></div>
      {{with .Totals}}{{template "bar" .}}{{end}}
    </div>
    {{with .Totals}}{{template "statementTotals" .}}{{end}}
  </div>
  {{end}}
  {{if gt (len .Currencies) 1}}
  <!-- All of them together. The script adds the choice of one currency for all. -->
  <div class="statement all" id="statementAll" role="tabpanel" aria-label="{{.Together.Name}}" hidden>
    <div class="each">
      <p class="stmt">{{.Together.Before}}<span class="who">{{.Person}}</span>{{.Together.After}}</p>
      <ul>
        {{range .Currencies}}<li style="--wide:{{.Wide}}"><div class="{{.Direction}}">
          <span class="badge" aria-hidden="true"{{if .Metal}} data-metal{{else if .LongSymbol}} data-long{{end}}>{{or .Metal .Symbol}}</span>
          <bdi class="code">{{.Currency}}</bdi> <span class="verb">{{.Verb}}</span>
          <span class="worth">{{if eq .Direction "owe"}}<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V7m-6 6 6-6 6 6"/></svg>{{else if eq .Direction "credit"}}<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v12m6-6-6 6-6-6"/></svg>{{end}}<bdi>{{.AbsBalance}}</bdi></span>
          <span class="about" hidden></span>
        </div></li>
        {{end}}
      </ul>
    </div>
    <div class="oneunit" id="oneUnit" hidden></div>
  </div>
  {{end}}
  {{else}}
  <div class="statement {{.Direction}}" data-currency="{{.Currency}}">
    <div class="hero paper" style="--wide:{{.Wide}}">
      {{if eq .Direction "settled"}}
      <div class="clearhead">
        <span class="clearic" aria-hidden="true"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>
        <div class="cleartitle">{{if eq .Language "ps"}}حساب تصفیه دی{{else if .RTL}}حساب صاف است{{else}}All settled{{end}}</div>
      </div>
      <p class="clearsub"><b>{{.Person}}</b> — {{if eq .Language "ps"}}څه پاتې نه دي.{{else if .RTL}}چیزی باقی نمانده.{{else}}nothing owed.{{end}}</p>
      {{if .Totals}}<div class="balance"><bdi class="figure">{{.AbsBalance}}</bdi><span class="cur unit">{{.Currency}}</span></div>{{end}}
      {{else}}
      <p class="stmt"><span class="who">{{.Person}}</span> {{.Verb}}</p>
      <div class="balance"><bdi class="figure">{{.AbsBalance}}</bdi><span class="cur unit">{{.Currency}}</span></div>
      {{with .Totals}}{{template "bar" .}}{{end}}
      {{end}}
    </div>
    {{with .Totals}}{{template "statementTotals" .}}{{end}}
  </div>
  {{end}}
  </div>
  <div class="listhead">
    <h2 class="listtitle"><span id="txTitle"></span>{{if gt (len .Currencies) 1}}<bdi class="listcur" id="txCurrency">{{(index .Currencies 0).Currency}}</bdi>{{end}}<span class="listcount" id="txCount"></span></h2>
    <!-- Save as PDF is the browser's own print dialog: no PDF is made on the
         server, and on Android Chrome and iOS Safari "Save as PDF" is where
         that dialog starts. -->
    <button type="button" class="dl" id="dlbtn">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
      <span id="dllabel"></span>
    </button>
  </div>
  <!-- Both sides of the list, or one. The script fills it in when a list has both. -->
  <div class="sides" id="sides" role="group" hidden></div>
  <div class="rows" id="entries">
    <div class="row"><div class="ic"></div><div class="rmid"><div class="rtop"><span class="sk" style="width:64px;height:14px"></span><span class="sk rwhen" style="width:84px;height:11px"></span></div></div></div>
    <div class="row"><div class="ic"></div><div class="rmid"><div class="rtop"><span class="sk" style="width:76px;height:14px"></span><span class="sk rwhen" style="width:78px;height:11px"></span></div></div></div>
    <div class="row"><div class="ic"></div><div class="rmid"><div class="rtop"><span class="sk" style="width:56px;height:14px"></span><span class="sk rwhen" style="width:88px;height:11px"></span></div></div></div>
  </div>
  <div class="foot">
    <!-- dir="ltr": the brand line is all-English in both locales; inside the
         RTL page the trailing "." of "kaata." would snap to the left edge. -->
    <div class="foottag" dir="ltr"><span id="foottag"></span> <b>kaata.</b></div>
    <a href="{{.Origin}}/download?s=bill_share" rel="noreferrer" referrerpolicy="no-referrer">{{if eq .Language "ps"}}کاټه ښکته کړئ{{else if .RTL}}دانلود کاتا{{else}}Download Kaata{{end}}</a>
  </div>
</div>
<script>
{{billMotion}}{{billAll}}
(function(){
  var rtl = {{.RTL}};
  var lang = {{.Language}};
  var calendar = {{.Calendar}};
  var qamariOffset = {{.QamariOffset}};
  var apiBase = {{.APIBase}};
  // iOS Safari only fires :active when an ancestor has a touch listener; this
  // empty one lets every row show its tap-darken on iOS. Harmless elsewhere.
  document.addEventListener('touchstart', function(){}, {passive:true});
  // hshow/hhide are COUNT-FREE on purpose: the settled count lives only on
  // the statement card's trust line (repeating it here read redundant).
  var L = lang === "ps" ? {"owe": "پوروړی دی", "credit": "طلبکار دی", "settled": "حساب یې تصفیه شوی", "tx": "راکړې ورکړې", "empty": "تر اوسه راکړه ورکړه نشته.", "err": "کاټه پورته نه شوه.", "retry": "بیا هڅه وکړئ", "both": "دواړه", "one": "ټول په یوه اسعار کې وګورئ", "own": "جلا جلا", "wait": "نرخونه راوړل کېږي…", "norates": "نرخونه ترلاسه نه شول.", "guess": "دا په منځني نرخ یو اټکل دی. حسابونه په خپلو پیسو پاتې کېږي.", "from": "سرچینه: {s}، {d}", "without": "نه دی حساب شوی، ځکه نرخ نه لري: {codes}", "today": "نن", "yesterday": "پرون", "sarai-shahzada": "سرای شهزاده، کابل", "world": "نړیوال نرخ", "debt": "ورکړل", "payment": "ترلاسه کړل", "tag": "Powered by", "more": "نور", "hshow": "تصفیه شوې مخینه وګورئ ({n})", "hhide": "تصفیه شوې مخینه پټه کړئ", "seton": "تصفیه شو · {d}", "bill": "د {d} نېټې بل", "dl": "د PDF په بڼه خوندي کړئ"} : rtl ? {
    owe:"قرضدار است", credit:"طلبکار است", settled:"تصفیه شده",
    tx:"معاملات", empty:"معامله‌ای نیست", err:"بارگذاری ناموفق بود", retry:"دوباره کوشش کنید",
    both:"هر دو", one:"دیدن همه به یک واحد پول", own:"جداجدا",
    wait:"نرخ‌ها گرفته می‌شود…", norates:"نرخ‌ها گرفته نشد.",
    guess:"این یک تخمین با نرخ میانگین است. حساب‌ها به واحد پول خودشان می‌مانند.",
    from:"منبع: {s}، {d}", without:"حساب نشده، چون نرخ ندارد: {codes}", today:"امروز", yesterday:"دیروز",
    "sarai-shahzada":"سرای شهزاده، کابل", world:"نرخ جهانی",
    debt:"طلب", payment:"گرفتم", tag:"Powered by", more:"بیشتر",
    hshow:"دیدن سابقهٔ تصفیه‌شده ({n})", hhide:"پنهان کردن سابقهٔ تصفیه‌شده",
    seton:"تصفیه شد · {d}", bill:"بل مورخ {d}", dl:"ذخیرهٔ PDF"
  } : {
    owe:"owes", credit:"is owed", settled:"is settled",
    tx:"Transactions", empty:"No transactions yet.", err:"Couldn't load this ledger.", retry:"Try again",
    both:"Both", one:"See it all in one currency", own:"Separate",
    wait:"Getting the rates…", norates:"The rates could not be loaded.",
    guess:"An estimate at the middle rate. The accounts keep their own currencies.",
    from:"Source: {s}, {d}", without:"Not counted, because there is no rate: {codes}", today:"today", yesterday:"yesterday",
    "sarai-shahzada":"Sarai Shahzada, Kabul", world:"World rate",
    debt:"I gave", payment:"I received", tag:"Powered by", more:"more",
    hshow:"View settled history ({n})", hhide:"Hide settled history",
    seton:"Settled · {d}", bill:"Bill dated {d}", dl:"Save as PDF"
  };
  var UP='<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="7"/><polyline points="6 13 12 7 18 13"/></svg>';
  var DOWN='<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="17"/><polyline points="18 11 12 17 6 11"/></svg>';
  var CHEVRON='<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';
  document.getElementById('txTitle').textContent = L.tx;
  document.getElementById('foottag').textContent = L.tag;
  // The button is hidden until the tallies are there, but its words are
  // written now: its place is kept, so the page doesn't move when it shows.
  document.getElementById('dllabel').textContent = L.dl;
  function esc(s){var d=document.createElement('div');d.textContent=s==null?'':String(s);return d.innerHTML;}
  // Two INDEPENDENT axes, matching the app (lib/jalali.ts) and billDate:
  //   calendar -> which months exist
  //   rtl    -> which script (Arabic-script names + Persian digits, or Latin)
  // One boolean used to drive both, so a Dari bill could not carry Gregorian
  // dates. Calendar conversion stays ICU's; only the vocabulary is ours —
  // the zodiac set (حمل … حوت), never the Iranian names ICU ships for fa.
  var AFMP=["وری", "غویی", "غبرګولی", "چنګاښ", "زمری", "وږی", "تله", "لړم", "لیندۍ", "مرغومی", "سلواغه", "کب"];
  var GMP=["جنوري", "فبروري", "مارچ", "اپرېل", "مې", "جون", "جولای", "اګست", "سپتمبر", "اکتوبر", "نومبر", "دسمبر"];
  var QMP=["محرم", "صفر", "ربیع‌الاول", "ربیع‌الثاني", "جمادی‌الاول", "جمادی‌الثاني", "رجب", "شعبان", "رمضان", "شوال", "ذوالقعده", "ذوالحجه"];
  var AFM=['حمل','ثور','جوزا','سرطان','اسد','سنبله','میزان','عقرب','قوس','جدی','دلو','حوت'];
  var AFML=['Hamal','Sawr','Jawza','Saratan','Asad','Sunbula','Mizan','Aqrab','Qaws','Jadi','Dalw','Hut'];
  var GME=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  var GMF=['جنوری','فبروری','مارچ','اپریل','می','جون','جولای','اگست','سپتمبر','اکتوبر','نومبر','دسمبر'];
  var QME=['Muharram','Safar','Rabi al-Awwal','Rabi al-Thani','Jumada al-Awwal','Jumada al-Thani','Rajab',"Sha'ban",'Ramadan','Shawwal','Dhu al-Qadah','Dhu al-Hijjah'];
  var QMF=['محرم','صفر','ربیع‌الاول','ربیع‌الثانی','جمادی‌الاول','جمادی‌الثانی','رجب','شعبان','رمضان','شوال','ذوالقعده','ذوالحجه'];
  // Friday-epoch Islamic civil, matching mobile and the server OG formatter,
  // moved by the bill's frozen Qamari adjustment (whole days, ±2).
  function qamariDate(dt){
    var civil=new Date(0);civil.setUTCFullYear(dt.getFullYear(),dt.getMonth(),dt.getDate());civil.setUTCHours(0,0,0,0);
    var days=Math.floor(civil.getTime()/86400000)+2440588-1948440+qamariOffset;
    if(!Number.isFinite(days)||days<0) throw 0;
    var y=Math.floor((30*days+10646)/10631),ys=354*(y-1)+Math.floor((3+11*y)/30);
    var m=Math.min(11,Math.ceil((days-29-ys)/29.5)),ds=ys+Math.ceil(29.5*m);
    return {y:y,m:m+1,d:days-ds+1};
  }
  function faNum(s){return String(s).replace(/\d/g,function(d){return '۰۱۲۳۴۵۶۷۸۹'[+d];});}
  function dnum(v){return rtl?faNum(v):String(v);}
  function fmtDate(ms){
    try{
      var dt=new Date(ms);
      if(!Number.isFinite(dt.getTime())) return '';
      if(calendar==='qamari'){
        try{var q=qamariDate(dt);return dnum(q.d)+' '+(lang==='ps'?QMP:rtl?QMF:QME)[q.m-1]+' '+dnum(q.y);}catch(qerr){/* Pre-epoch dates fall back to Gregorian. */}
      }
      if(calendar==='jalali'){
        // Made once: a long bill has hundreds of dates, and making it is slow.
        fmtDate.solar=fmtDate.solar||new Intl.DateTimeFormat('en-US-u-ca-persian',{year:'numeric',month:'numeric',day:'numeric'});
        var parts=fmtDate.solar.formatToParts(dt);
        var y='',m=0,d='';
        for(var i=0;i<parts.length;i++){var p=parts[i];if(p.type==='year')y=p.value;else if(p.type==='month')m=+p.value;else if(p.type==='day')d=p.value;}
        if(!y||!d||m<1||m>12) throw 0;
        return dnum(d)+' '+(lang==='ps'?AFMP:rtl?AFM:AFML)[m-1]+' '+dnum(y);
      }
      // Day-first in every combination, so all six read the same shape.
      return dnum(dt.getDate())+' '+(lang==='ps'?GMP:rtl?GMF:GME)[dt.getMonth()]+' '+dnum(dt.getFullYear());
    }catch(e){
      try{return new Date(ms).toLocaleDateString(lang==='ps'?'ps-AF':rtl?'fa-AF':undefined,{year:'numeric',month:'short',day:'numeric'});}catch(e2){return '';}
    }
  }
  // The digits are changed here, not by the browser: Chrome carries no Pashto
  // numbers and writes Latin ones, beside the Persian ones the server wrote
  // into the statement above. This is localizeNum(absFmt(n)), in one line.
  function localNum(s){return rtl?s.replace(/[0-9,.]/g,function(c){return c===','?'٬':c==='.'?'٫':'۰۱۲۳۴۵۶۷۸۹'[+c];}):s;}
  function fmtAmt(n){try{return localNum(Math.abs(n).toLocaleString('en-US',{minimumFractionDigits:Number.isInteger(n)?0:2,maximumFractionDigits:2}));}catch(e){return Math.abs(n);}}
  function moneyMinor(n){var minor=typeof n==='number'?Math.round(n*100):NaN;return Number.isSafeInteger(minor)?minor:NaN;}
  var metalUnits = {{.MetalUnits}};
  function currencyLabel(p){
    return (p && (metalUnits[p.currency_code] || p.currency_code || p.currency)) || '';
  }
  // Bill issue date at first paint (no fetch needed — server passed the ms).
  // 0 = pre-paper-rule snapshot without generated_at; leave the pill hidden.
  var genMs = {{.GeneratedAtMs}};
  var bd = document.getElementById('billDate');
  if (bd && genMs > 0) { bd.textContent = L.bill.replace('{d}', fmtDate(genMs)); bd.hidden = false; }
  var filesText = lang === 'ps'
    ? {photo:'د راکړې ورکړې انځور',voice:'غږیز پیغام',open:'انځور پرانیزئ',close:'بندول'}
    : rtl
      ? {photo:'عکس معامله',voice:'پیام صوتی',open:'باز کردن عکس',close:'بستن'}
      : {photo:'Tally photo',voice:'Voice note',open:'Open full photo',close:'Close'};
  var mediaToken = {{.Token}};
  function filesHtml(files){
    if(!Array.isArray(files) || !/^[A-Za-z0-9_-]+$/.test(mediaToken)) return '';
    var html = '', photos = 0, voices = 0;
    files.forEach(function(file){
      // The server binds each public ID to this specific bill. Never use
      // URLs, filenames, HTML or source attachment paths from a snapshot.
      if(!file || typeof file.id !== 'string' ||
         !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(file.id)) return;
      var path = '/v1/shared/' + mediaToken + '/media/' + file.id;
      var anchor = ' href="' + path + '" target="_blank" rel="noopener noreferrer"';
      if(file.kind === 'image' && file.content_type === 'image/jpeg'){
        var alt = filesText.photo + ' ' + fmtAmt(++photos);
        html += '<a class="billphoto"' + anchor + '><img loading="lazy" decoding="async" alt="'+alt+'" src="'+path+'"></a>';
      } else if(file.kind === 'voice' && (file.content_type === 'audio/mp4' || file.content_type === 'audio/webm')){
        var label = filesText.voice + ' ' + fmtAmt(++voices);
        html += '<div class="billvoice"><a' + anchor + '>' + label + '</a>'
          + '<audio controls preload="none" aria-label="' + label + '" src="' + path + '"></audio></div>';
      }
    });
    return html ? '<div class="billfiles">' + html + '</div>' : '';
  }
  function openPhoto(ev){
    var link = ev.target.closest('.billphoto');
    if(!link || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    var dialog = document.createElement('dialog');
    if(!dialog.showModal) return; // Native link still works in older browsers.
    ev.preventDefault();
    var img = document.createElement('img');
    img.alt = link.querySelector('img').alt;
    img.src = link.href;
    dialog.className = 'photo-view';
    dialog.setAttribute('aria-label',img.alt);
    var bar = document.createElement('div');
    bar.className = 'photo-toolbar';
    var full = document.createElement('a');
    full.href = link.href; full.rel = 'noopener noreferrer'; full.target = '_blank';
    full.textContent = filesText.open;
    var close = document.createElement('button');
    close.textContent = filesText.close;
    close.addEventListener('click', function(){ dialog.close(); });
    bar.appendChild(full); bar.appendChild(close);
    dialog.appendChild(bar); dialog.appendChild(img);
    dialog.addEventListener('click',function(e){ if(e.target === dialog) dialog.close(); });
    dialog.addEventListener('close',function(){ dialog.remove(); link.focus(); });
    (document.getElementById('bill') || document.body).appendChild(dialog);
    dialog.showModal();
    close.focus();
  }
  // attrs go on the outermost element, the one the list counts and animates.
  // below is one more line under the note, such as an old account's balance.
  function rowHtml(e, cur, sectioned, attrs, below, about){
    var gave = e.type !== 'payment'; // debt → "I gave" (up); payment → "I received" (down)
    var files = filesHtml(e.attachments);
    var of = ' data-of="'+(gave?'gave':'recv')+'"';
    var row = '<div class="row"'+of+(files?'':attrs||'')+'>'
      + '<div class="ic '+(gave?'gave':'recv')+'" role="img" aria-label="'+esc(gave?L.debt:L.payment)+'">'+(gave?UP:DOWN)+'</div>'
      + '<div class="rmid">'
      +   '<div class="rtop">'
      +     '<div class="ramtrow '+(gave?'gave':'recv')+'"><span class="ramt">'+fmtAmt(e.amount)+'</span><span class="rcur">'+esc(cur)+'</span></div>'
      +     '<span class="rwhen">'+esc(fmtDate(e.date))+'</span>'
      +   '</div>'
      +   (about||'')
      +   (sectioned && typeof e.description === 'string' && e.description ? '<div class="rdescription" dir="auto">'+esc(e.description)+'</div>' : '')
      +   (e.note ? '<div class="rnoterow"><div class="rnote">'+esc(e.note)+'</div></div>' : '')
      +   (below||'')
      + '</div>'
    + '</div>';
    return files ? '<div class="filed"'+of+(attrs||'')+'>' + row + files + '</div>' : row;
  }
  var historyCopy = lang === 'ps' ? {
    pre_link:'له شریک حساب مخکې',closed_shared:'پخوانی شریک حساب',balance:'د پخواني حساب بیلانس',note:'دا پخوانۍ راکړې ورکړې په اوسني بیلانس کې بیا نه جمع کېږي.'
  } : rtl ? {
    pre_link:'پیش از حساب مشترک',closed_shared:'حساب مشترک قبلی',balance:'بیلانس حساب قبلی',note:'این معاملات قدیمی دوباره به بیلانس فعلی اضافه نمی‌شوند.'
  } : {
    pre_link:'Before this shared account',closed_shared:'Earlier shared account',balance:'Historical balance',note:'These earlier records do not add to the current balance.'
  };
  // Only clipped notes get a "more" cue. The whole row toggles the note.
  // Whether a note is clipped depends on the width of the page and on the
  // font, so this runs again when either changes.
  function wireNotes(el){
    // All of them are measured before any row changes. One at a time, each cue
    // would make the browser lay out the whole list again.
    Array.prototype.map.call(el.querySelectorAll('.rnote'), function(n){
      return {note: n, wide: n.scrollWidth, room: n.clientWidth};
    }).forEach(function(one){
      var n = one.note, row = n.closest('.row'), cue = n.nextElementSibling;
      // An open note is whole, so it says nothing about its one closed line, and
      // one that isn't in view has no width at all.
      if(!one.room || row.getAttribute('aria-expanded') === 'true') return;
      var clipped = one.wide > one.room + 1;
      if(clipped && !cue){
        row.setAttribute('role','button'); row.tabIndex = 0;
        row.setAttribute('aria-expanded', 'false');
        var m = document.createElement('span');
        m.className = 'rmore'; m.textContent = L.more;
        n.insertAdjacentElement('afterend', m);
      } else if(!clipped && cue){
        row.removeAttribute('role'); row.removeAttribute('tabindex');
        row.removeAttribute('aria-expanded');
        cue.remove();
      }
    });
  }
  function toggleNote(ev){
    if(ev.type === 'keydown' && ev.key !== 'Enter' && ev.key !== ' ') return;
    var row = ev.target.closest('.row[aria-expanded]');
    if(!row) return;
    if(ev.type === 'keydown') ev.preventDefault();
    row.setAttribute('aria-expanded', row.getAttribute('aria-expanded') === 'true' ? 'false' : 'true');
  }
  var container = document.getElementById('entries');
  // The gray rows the page starts with, to show again on a second try.
  var waiting = container.innerHTML;
  var expandAll = [];
  container.addEventListener('click', openPhoto);
  container.addEventListener('play', function(ev){
    if(ev.target.tagName !== 'AUDIO') return;
    container.querySelectorAll('audio').forEach(function(other){
      if(other !== ev.target && !other.paused) other.pause();
    });
  }, true);
  container.addEventListener('click', toggleNote);
  container.addEventListener('keydown', toggleNote);
  // The font can arrive after the tallies on a slow connection, and a phone
  // gets turned. Both change which notes fit their line. A phone's address
  // bar changes only the height, all through a scroll, and that changes none.
  function rewireNotes(){ wireNotes(container); }
  var pageWidth = window.innerWidth;
  if(window.addEventListener) window.addEventListener('resize', function(){
    if(window.innerWidth === pageWidth) return;
    pageWidth = window.innerWidth;
    rewireNotes();
  });
  if(document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', rewireNotes);
  // Save as PDF.
  //
  // Settled history is a RE-RENDER, not a CSS toggle, so print CSS alone
  // cannot reveal it — a collapsed bill would print as a partial account,
  // which under the paper rule is the one thing this document must never
  // be. So force it open, re-render, and print on the next frame once the
  // browser has laid the new rows out.
  var dlButton = document.getElementById('dlbtn');
  if(dlButton){
    dlButton.addEventListener('click', function(){
      expandAll.forEach(function(expand){ expand(); });
      requestAnimationFrame(function(){ requestAnimationFrame(function(){ window.print(); }); });
    });
  }
  // The browser's own Print reaches the same paper without that button.
  if(window.addEventListener) window.addEventListener('beforeprint', function(){
    expandAll.forEach(function(expand){ expand(); });
  });
  // One currency at a time. The server draws the statements, and shows the
  // first of them. at is the one in view, parts holds what the list below has
  // of each, and counts how many tallies that is. The last tile, every, shows
  // all currencies together: a list of its own, and all earlier accounts.
  var bill = document.getElementById('bill'), strip = document.getElementById('currencies');
  var at = 0, parts = [], counts = [], every = strip ? strip.children.length - 1 : -1;
  function addPart(index, part, earlier){
    parts.push({part: part, at: index, earlier: earlier});
    container.appendChild(part);
  }
  function showParts(){
    if(strip) parts.forEach(function(one){ one.part.hidden = !(one.at === at || (one.earlier && at === every)); });
  }
  function showCount(){
    var total = (counts[at] || {})[picked()];
    document.getElementById('txCount').textContent = total ? fmtAmt(total) : '';
  }
  // Both sides of the list or one of them. The words above the list are tabs: a
  // tap shows one, and a swipe goes to the next, round from the last to the
  // first, as in the currency strip. A total is a button, and tapping it again
  // shows both. Only a list with both sides has something to leave out: mixed
  // says which do.
  var side = '', mixed = [], stop = function(){};
  var sides = document.getElementById('sides');
  sides.setAttribute('aria-label', L.tx);
  sides.innerHTML = [['gave', UP, L.debt], ['', '', L.both], ['recv', DOWN, L.payment]].map(function(one){
    return '<button type="button" class="side '+one[0]+'" data-pick="'+one[0]+'"><span class="tile" aria-hidden="true"></span>'+one[1]+esc(one[2])+'</button>';
  }).join('');
  function picked(){ return mixed[at] ? side : ''; }
  function isMixed(list){
    return list.some(function(entry){ return (entry.type === 'payment') !== (list[0].type === 'payment'); });
  }
  function countSides(lists){
    var count = {'': 0, gave: 0, recv: 0};
    lists.forEach(function(list){ list.forEach(function(entry){
      count['']++; count[entry.type === 'payment' ? 'recv' : 'gave']++;
    }); });
    return count;
  }
  function showPicked(){
    var now = picked();
    sides.hidden = !mixed[at];
    if(now) bill.setAttribute('data-side', now); else bill.removeAttribute('data-side');
    bill.querySelectorAll('[data-pick]').forEach(function(button){
      button.setAttribute('aria-pressed', button.getAttribute('data-pick') === now ? 'true' : 'false');
    });
    showCount();
  }
  function pick(next){
    stop();
    if(mixed[at] && next !== picked()) turnSide(bill, container, function(){
      side = next;
      showPicked();
      rewireNotes();
    });
  }
  bill.addEventListener('click', function(ev){
    var button = ev.target.closest('[data-pick]');
    if(!button) return;
    var next = button.getAttribute('data-pick');
    pick(button.classList.contains('only') && next === picked() ? '' : next);
  });
  swipeBill(container, function(by){
    var tabs = ['gave', '', 'recv'];
    pick(tabs[(tabs.indexOf(picked()) + by + 3) % 3]);
  }, function(){ return !!mixed[at]; });
  // All currencies together. books has what the list of each currency shows.
  // Its rows are drawn when someone first looks, because a long bill has many.
  var books = [], merged = null, mergedOpen = false, mergedRows = [];
  function drawAll(again){
    if(!books.length) return;
    if(!merged){
      merged = document.createElement('div'); merged.className = 'rows every';
      container.insertBefore(merged, container.firstChild);
      parts.push({part: merged, at: every});
    }
    var fresh = 0, chapters = 0, html = '';
    var items = mergeTallies(books, mergedOpen);
    mergedRows = items.filter(function(item){ return item.kind === 'entry'; });
    books.forEach(function(book){ chapters += book.folds ? book.chapters : 0; });
    items.forEach(function(item){
      var isNew = again && (item.kind === 'marker' || item.settled) && fresh++ < 6 ? ' data-new' : '';
      var cur = books[item.from].currency;
      html += item.kind === 'marker' ? markerHtml(item.at, isNew, cur)
        : rowHtml(item.row.entry, cur, true, isNew, '', '<div class="about" hidden></div>');
    });
    var folds = books.some(function(book){ return book.folds; });
    if(!html && !folds) html = '<div class="empty">'+esc(L.empty)+'</div>';
    if(folds) html += historyButton(mergedOpen, chapters);
    merged.innerHTML = html;
    if(again) merged.setAttribute('data-still', '');
    var lists = [mergedRows.map(function(item){ return item.row.entry; })];
    mixed[every] = isMixed(lists[0]);
    books.forEach(function(book){ book.history.forEach(function(group){ lists.push(group.entries); }); });
    counts[every] = countSides(lists);
    fillAbout();
    if(folds) wireHistory(merged, function(){ mergedOpen = !mergedOpen; drawAll(true); showPicked(); wireNotes(merged); });
  }
  // What it all comes to in one currency. Nothing is converted, and no rate is
  // asked for, before someone chooses that here. The balances and the tallies
  // keep their own amounts, and an estimate stands beside each.
  var unit = '', rates = null, asking = false, codes = [];
  var oneUnit = document.getElementById('oneUnit');
  function drawChoice(){
    codes = books.map(function(book){ return book.code; }).filter(function(code){ return code && !metalUnits[code]; });
    if(!oneUnit || codes.length < 2 || codes.length > 24) return;
    oneUnit.innerHTML = '<p class="ask">'+esc(L.one)+'</p><div class="sides units" role="group">'
      + [''].concat(codes).map(function(code){
        return '<button type="button" class="side" data-unit="'+esc(code)+'" aria-pressed="'+(code ? 'false' : 'true')+'"><span class="tile" aria-hidden="true"></span>'+esc(code || L.own)+'</button>';
      }).join('')
      + '</div><div role="status"><div class="hero paper" hidden><p class="stmt"></p><div class="balance"><span class="near">≈</span><bdi class="figure"></bdi><span class="cur unit"></span></div><p class="guess">'+esc(L.guess)+'</p></div><div class="ratenote" hidden></div></div>';
    oneUnit.firstChild.nextSibling.setAttribute('aria-label', L.one);
    oneUnit.hidden = false;
    oneUnit.addEventListener('click', function(ev){
      var button = ev.target.closest('[data-unit], .again');
      if(!button) return;
      if(button.hasAttribute('data-unit')) unit = button.getAttribute('data-unit');
      if(unit && !rates) askRates();
      turnBill(bill, drawEstimate);
    });
  }
  function askRates(){
    if(asking) return;
    asking = true;
    fetch(apiBase + '/v1/shared/rates?codes=' + codes.join(','))
      .then(function(r){ if(!r.ok) throw 0; return r.json(); })
      .then(function(answer){ rates = readRates(answer); }, function(){})
      .then(function(){
        asking = false;
        if(unit && at === every) turnBill(bill, drawEstimate); else drawEstimate();
      });
  }
  function clock(time){
    var date = new Date(time), days = daysAgo(time, Date.now());
    var hour = localNum(date.getHours()+':'+(date.getMinutes() < 10 ? '0' : '')+date.getMinutes());
    return days === 0 ? L.today+' '+hour : days === 1 ? L.yesterday+' '+hour : fmtDate(time);
  }
  function about(amount){ return '≈ '+fmtAmt(amount)+' '+unit; }
  function put(place, text){ place.textContent = text; place.hidden = !text; }
  function fillAbout(){
    var places = merged ? merged.querySelectorAll('.about') : [];
    mergedRows.forEach(function(item, index){
      var amount = unit && rates ? aboutAmount(item.row.entry.amount, books[item.from].code, unit, rates) : null;
      if(places[index]) put(places[index], amount === null ? '' : about(amount));
    });
  }
  function drawEstimate(){
    var ready = !!(unit && rates), panel = document.getElementById('statementAll');
    oneUnit.querySelectorAll('[data-unit]').forEach(function(button){
      button.setAttribute('aria-pressed', button.getAttribute('data-unit') === unit ? 'true' : 'false');
    });
    var total = ready ? aboutTotal(books, unit, rates) : null;
    var known = !!total && total.used.length > 0;
    panel.querySelectorAll('.each li > div').forEach(function(line, index){
      var part = known && books[index].balance && books[index].code !== unit ? total.parts[index] : null;
      put(line.querySelector('.about'), part === null ? '' : about(part));
      if(part === null) line.removeAttribute('data-about'); else line.setAttribute('data-about', '');
    });
    // Balances that cancel out are not a settled account.
    var side = !known ? '' : total.sum > 0 ? 'owe' : total.sum < 0 ? 'credit' : books.every(function(book){ return !book.balance; }) ? 'settled' : '';
    panel.className = 'statement all ' + side;
    var hero = oneUnit.querySelector('.hero'), note = oneUnit.querySelector('.ratenote');
    // While the rates are on their way the card already stands where the
    // estimate will, so nothing jumps when they come.
    var getting = !!unit && !ready && asking;
    hero.hidden = !known && !getting;
    if(getting){
      hero.setAttribute('data-getting', '');
      hero.querySelector('.stmt').textContent = L.wait;
      hero.querySelector('.figure').textContent = '';
      hero.querySelector('.unit').textContent = unit;
    } else hero.removeAttribute('data-getting');
    if(known){
      var sum = fmtAmt(total.sum);
      hero.style.setProperty('--wide', sum.replace(/[.,٬٫]/g, '').length + sum.replace(/[^.,٬٫]/g, '').length / 2 + 1.5);
      hero.querySelector('.stmt').innerHTML = side
        ? '<span class="who">'+esc({{.Person}})+'</span> '+esc(L[side])
        : panel.querySelector('.each .stmt').innerHTML;
      hero.querySelector('.figure').textContent = sum;
      hero.querySelector('.unit').textContent = unit;
    }
    note.hidden = !unit;
    note.innerHTML = !unit ? '' : getting ? '<span class="sk"></span>' : !ready
      ? esc(L.norates) + ' <button type="button" class="again">'+esc(L.retry)+'</button>'
      : (total.without.length ? '<p class="without">'+esc(L.without.replace('{codes}', books.filter(function(book){ return total.without.indexOf(book.code) >= 0; }).map(function(book){ return book.currency; }).join(rtl ? '، ' : ', ')))+'</p>' : '')
        + '<ul class="rates">' + bySource(total.used).map(function(group){
          return '<li>' + group.rates.map(function(rate){
            return '<bdi dir="ltr">'+esc(localNum(rate.count.toLocaleString('en-US'))+' '+rate.unit+' = '+localNum(priceText(rate.price))+' '+rate.other)+'</bdi>';
          }).join('') + (group.at ? '<span>'+esc(L.from.replace('{s}', L[group.source] || group.source).replace('{d}', clock(group.at)))+'</span>' : '')+'</li>';
        }).join('') + '</ul>';
    fillAbout();
  }
  if(strip){
    var tabs = Array.prototype.slice.call(strip.children);
    var area = document.getElementById('statements');
    var choose = function(next){
      if(next === at) return;
      turnBill(bill, function(){
        at = next;
        tabs.forEach(function(tab, index){
          tab.setAttribute('aria-selected', index === at ? 'true' : 'false');
          tab.tabIndex = index === at ? 0 : -1;
          area.children[index].hidden = index !== at;
        });
        if(at === every && !merged) drawAll();
        showParts();
        document.getElementById('txCurrency').textContent = at === every ? '' : tabs[at].querySelector('.code').textContent;
        showPicked();
        // A voice note must not go on where nobody can stop it.
        container.querySelectorAll('audio').forEach(function(audio){ audio.pause(); });
        rewireNotes();
      });
    };
    tabs.forEach(function(tab, index){ tab.addEventListener('click', function(){ choose(index); }); });
    strip.addEventListener('keydown', function(ev){
      var next = currencyKey(ev.key, at, tabs.length, rtl);
      if(next < 0) return;
      ev.preventDefault(); choose(next); tabs[next].focus();
    });
    stop = playBill(bill, function(){ choose((at + 1) % tabs.length); });
    swipeBill(area, function(by){ stop(); choose((at + by + tabs.length) % tabs.length); });
  }
  openBill(bill);
  function markerHtml(ms, attrs, cur){
    return '<div class="chline"'+(attrs||'')+'><span class="chrule"></span><span class="chtext">'
      + (cur ? '<bdi>'+esc(cur)+'</bdi> · ' : '') + esc(L.seton.replace('{d}', fmtDate(ms))) + '</span><span class="chrule"></span></div>';
  }
  function historyButton(open, chapters){
    return '<button type="button" class="histbtn" aria-expanded="'+(open?'true':'false')+'">'
      + esc(open ? L.hhide : L.hshow.replace('{n}', fmtAmt(chapters))) + CHEVRON + '</button>';
  }
  function wireHistory(list, toggle){
    var button = list.querySelector('.histbtn');
    if(button) button.addEventListener('click', function(ev){
      toggle();
      // The button was drawn again. Someone using the keyboard stays on it.
      var again = ev && ev.detail === 0 ? list.querySelector('.histbtn') : null;
      if(again && again.focus) again.focus();
    });
  }
  // A weak connection is the usual reason a bill doesn't load. The page then
  // offers another try, so nobody has to find the link in the chat again.
  function failed(){
    container.className = 'rows';
    container.innerHTML = '<div class="err">'+esc(L.err)+'<button type="button" class="retry">'+esc(L.retry)+'</button></div>';
    var again = container.querySelector('.retry');
    if(again) again.addEventListener('click', function(){ container.innerHTML = waiting; load(); });
  }
  function load(){
  fetch(apiBase + '/v1/shared/' + {{.Token}})
    .then(function(r){ if(!r.ok) throw 0; return r.json(); })
    .then(function(payload){
      var sectioned = payload && (payload.v === 2 || payload.v === 3);
      var groups = sectioned ? payload.currencies : [payload];
      if(!Array.isArray(groups) || !groups.length) throw new Error('invalid bill');
      counts = []; parts = []; books = [];
      expandAll = [];
      if(sectioned){ container.innerHTML = ''; container.className = 'groups'; }
      groups.forEach(function(p, index){
        var el = container;
        if(sectioned){
          if(groups.length > 1){
            var heading = document.createElement('div'); heading.className = 'sectionhead';
            heading.textContent = currencyLabel(p);
            heading.setAttribute('data-currency', '');
            addPart(index, heading);
          }
          el = document.createElement('div'); el.className = 'rows'; addPart(index, el);
        }
      var all = (p && p.entries) || [];
      function recordedAt(entry){
        return Number.isSafeInteger(entry.recorded_at_ms) && entry.recorded_at_ms >= 0
          && entry.recorded_at_ms <= 8640000000000000 ? entry.recorded_at_ms : entry.date;
      }
      var cur = currencyLabel(p);
      var history = payload.v === 3 ? (p.history || []) : [];
      // Settled-chapter collapse (parity with the app + SPA): entries recorded
      // at/before the boundary are ruled-off history behind one collapsed row.
      // COHERENCE RULE: collapse only while the current chapter's sum
      // exactly explains the balance — otherwise fall open, never hide
      // entries that account for the number in the header.
      var boundary = (p && p.settled_boundary_ms) || null;
      var chapters = (p && p.settled_chapters) || 0;
      var current = [], settled = [];
      for(var i=0;i<all.length;i++){
        (boundary != null && recordedAt(all[i]) <= boundary ? settled : current).push(all[i]);
      }
      // Amounts stay in major units on the wire. Sum integer hundredths so
      // 0.10 + 0.20 - 0.30 is settled, without float residuals opening history.
      var sum = 0;
      for(var j=0;j<current.length;j++){
        var minor = moneyMinor(current[j].amount);
        sum += current[j].type === 'payment' ? -minor : minor;
        if(!Number.isSafeInteger(sum)){sum=NaN;break;}
      }
      var coherent = Number.isSafeInteger(sum) && p ? sum === moneyMinor(p.balance) : false;
      if(!coherent){ current = all; settled = []; }
      // Every dated boundary (newest first) for the expanded history's
      // ruled-off lines; older payloads carry only the single latest one.
      var bounds = (p && p.settled_boundaries && p.settled_boundaries.length)
        ? p.settled_boundaries.slice() : (boundary != null ? [boundary] : []);
      bounds.sort(function(a,b){ return b-a; });
      var open = false, drawn = false;
      // quiet is for printing: nothing may still be moving when the page is taken.
      function render(quiet){
        var list = open ? all.slice().sort(function(a,b){ return recordedAt(b)-recordedAt(a); }) : current;
        counts[index] = countSides([list].concat(history.map(function(group){ return group.entries; })));
        mixed[index] = isMixed(list);
        if(index === at) showPicked();
        var html = '', fresh = 0;
        // What opening the history adds comes in, and what was there stays
        // still. Only the first few move: the rest are below the screen.
        function added(isNew){ return drawn && !quiet && isNew && fresh++ < 6 ? ' data-new' : ''; }
        // Fresh page right after settling: the statement already says
        // "all settled" — no empty-state line here, just the history toggle.
        if(!list.length){ html = settled.length ? '' : '<div class="empty">'+esc(L.empty)+'</div>'; }
        else if(open && bounds.length){
          // Interleave each ruled-off line at its chronological position
          // (adjacent markers from a concurrent double-settle collapse to one).
          var bi = 0, lastWasMarker = false;
          for(var k=0;k<list.length;k++){
            while(bi < bounds.length && bounds[bi] >= recordedAt(list[k])){
              if(!lastWasMarker){ html += markerHtml(bounds[bi], added(true)); lastWasMarker = true; }
              bi++;
            }
            html += rowHtml(list[k], cur, sectioned, added(boundary != null && recordedAt(list[k]) <= boundary));
            lastWasMarker = false;
          }
        }
        else { for(var k2=0;k2<list.length;k2++){ html += rowHtml(list[k2], cur, sectioned); } }
        if(settled.length) html += historyButton(open, chapters);
        el.innerHTML = html;
        if(drawn) el.setAttribute('data-still', '');
        drawn = true;
        wireNotes(el);
        wireHistory(el, function(){ open = !open; render(); });
      }
      render();
      function recorded(entry){ return {entry: entry, at: recordedAt(entry)}; }
      books.push({code: p.currency_code, currency: cur, balance: p.balance, current: current.map(recorded), all: all.map(recorded),
        boundary: boundary, boundaries: bounds, folds: settled.length > 0, chapters: chapters, history: history});
      // The totals count these same tallies, so each can leave only its own.
      if(isMixed(current)) ['gave', 'recv'].forEach(function(of){
        var words = document.querySelector('#statements > :nth-child('+(index + 1)+') .flowtotal.'+of+' .flowcount');
        if(words && !words.firstElementChild)
          words.innerHTML = '<button type="button" class="only" data-pick="'+of+'" aria-pressed="false">'+esc(words.textContent)+'</button>';
      });
      history.forEach(function(group){
        // An earlier account with no tally of the chosen side steps aside whole.
        var lacks = group.entries.length && !isMixed(group.entries) ? (group.entries[0].type === 'payment' ? 'gave' : 'recv') : '';
        var heading = document.createElement('div'); heading.className = 'sectionhead';
        heading.textContent = historyCopy[group.kind] + ' · ' + cur;
        addPart(index, heading, true);
        var archived = document.createElement('div'); archived.className = 'rows historical-rows';
        if(lacks){ heading.setAttribute('data-lacks', lacks); archived.setAttribute('data-lacks', lacks); }
        var markers = new Map();
        (group.settlements || []).forEach(function(marker){ markers.set(marker.after_entry_id, marker.date); });
        var historyHtml = '<div class="histnote">' + esc(historyCopy.note) + '</div>';
        if(markers.has(null)) historyHtml += markerHtml(markers.get(null));
        var running = 0;
        group.entries.forEach(function(entry){
          running += entry.type === 'payment' ? -moneyMinor(entry.amount) : moneyMinor(entry.amount);
          historyHtml += rowHtml(entry, cur, sectioned, '', '<div class="rbal">' + esc(historyCopy.balance) + ': <bdi dir="ltr">'
            + (running < 0 ? '−' : '') + fmtAmt(running / 100) + ' ' + esc(cur) + '</bdi></div>');
          if(markers.has(entry.id)) historyHtml += markerHtml(markers.get(entry.id));
        });
        archived.innerHTML = historyHtml;
        addPart(index, archived, true);
        wireNotes(archived);
      });
      expandAll.push(function(){ if(!open){ open = true; render(true); } });
      });
      if(strip){
        drawChoice();
        if(at === every) drawAll();
        showParts(); showPicked();
      }
      // Save as PDF shows only now: until the tallies are drawn the page is
      // three gray bars, and printing those would be worse than offering nothing.
      if(dlButton) dlButton.classList.add('on');
    })
    .catch(failed);
  }
  load();
})();
</script>
</body>
</html>{{define "bar"}}{{if .Moved}}<div class="bar" aria-hidden="true" style="--share:{{.Share}}">{{if gt .Share 0.0}}<i class="gave"></i>{{end}}{{if lt .Share 100.0}}<i class="recv"></i>{{end}}</div>{{end}}{{end}}{{define "statementTotals"}}
<dl class="flowtotals{{if .Stack}} stack{{end}}" style="--wide:{{.Wide}}">
  <div class="flowtotal gave paper">
    <dt class="flowlabel"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V7m-6 6 6-6 6 6"/></svg>{{.Given.Label}}</dt>
    <dd class="flowvalue"><bdi class="flowamount figure">{{.Given.Amount}}</bdi><bdi class="flowcurrency unit">{{.Currency}}</bdi></dd>
    <dd class="flowcount">{{.Given.Count}}</dd>
  </div>
  <div class="flowtotal recv paper">
    <dt class="flowlabel"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v12m6-6-6 6-6-6"/></svg>{{.Received.Label}}</dt>
    <dd class="flowvalue"><bdi class="flowamount figure">{{.Received.Amount}}</bdi><bdi class="flowcurrency unit">{{.Currency}}</bdi></dd>
    <dd class="flowcount">{{.Received.Count}}</dd>
  </div>
</dl>
{{if .Scope}}<p class="flowscope">{{.Scope}}</p>{{end}}
{{end}}`

// The page for a link that opens nothing. Its language is the visitor's
// (viewData.Lang, from Accept-Language): an unknown link has no bill to say
// which language the shop writes in. The words are the ones the website shows
// for the same case (apps/web/src/pages/CustomerView.tsx LABELS). It never says
// "expired": bills never expire (paper rule), so a dead link is a wrong or
// mistyped one. The font and the button are the bill's own.
const notFoundHTML = `<!doctype html>
<html lang="{{.Language}}" dir="{{if .RTL}}rtl{{else}}ltr{{end}}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="only light">
<link rel="stylesheet" href="/fonts/ledger.css">
<title>Kaata</title>
<style>
html{-webkit-text-size-adjust:100%}
body{box-sizing:border-box;display:flex;min-height:100vh;min-height:100dvh;margin:0;padding:24px;align-items:center;justify-content:center;background:#fff;color:#171717;font-family:"Vazirmatn","Inter",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:14px;line-height:1.5;text-align:center;-webkit-font-smoothing:antialiased}
.mark{font-size:18px;font-weight:600}
p{max-width:320px;margin:8px auto 20px;color:#666}
a{display:inline-block;padding:8px 14px;border-radius:8px;background:#171717;color:#fff;font-size:13px;font-weight:500;line-height:20px;text-decoration:none;-webkit-tap-highlight-color:transparent}
a:active{background:#404040}
a:focus-visible{outline:2px solid #171717;outline-offset:2px}
</style>
</head><body><div>
<!-- dir="ltr": inside a Dari page the point of "kaata." would jump to the left. -->
<div class="mark" dir="ltr">kaata.</div>
<p>{{if eq .Language "ps"}}دا شریکه کاټه نشته.{{else if .RTL}}این کاتای مشترک وجود ندارد.{{else}}This shared ledger doesn’t exist.{{end}}</p>
<a href="{{.Origin}}">{{if eq .Language "ps"}}kaata.af ته لاړ شئ{{else if .RTL}}رفتن به kaata.af{{else}}Go to kaata.af{{end}}</a>
</div></body></html>`
