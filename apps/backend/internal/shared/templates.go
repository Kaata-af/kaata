package shared

import (
	"math"
	"strconv"
	"strings"
)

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
/* Product reading surfaces stay neutral; the marketing palette is separate.
   The direction palette keeps Khatabook flow (credit = money toward you, owe =
   money away), in sync with web/src/theme.ts + mobile/lib/colors.ts. */
:root{--brand:#000000;--bg:#FFFFFF;--card:#fff;--ink:#171717;--sub:#616161;--mut:#6B6B6B;--line:#E2E2E2;--hair:#F7F7F7;--owe:#A3203A;--owebg:#F8EAEC;--credit:#0C745A;--creditbg:#E8F4EF;--mono:'JetBrains Mono','Vazirmatn',ui-monospace,'Menlo',monospace;}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font-family:"Vazirmatn",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;}
a{color:inherit;text-decoration:none;}
.wrap{max-width:520px;margin:0 auto;padding:40px 22px 56px;}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:26px 24px;}
.shophead{font-size:17px;font-weight:700;letter-spacing:-.01em;color:var(--ink);text-align:center;}
/* Bill issue date — LOAD-BEARING under the paper rule: links live forever, so
   a 2-year-old bill must read as "bill dated X", never as the current balance.
   A date pill directly under the letterhead, present in BOTH the balance and
   settled layouts. Hidden (UA [hidden]) until the inline script fills it. */
.billdate{width:fit-content;margin:12px auto 0;font-size:12px;font-weight:600;color:var(--sub);background:var(--bg);border:1px solid var(--line);border-radius:999px;padding:4px 12px;}
.statement{margin-top:18px;padding-top:18px;border-top:1px solid var(--line);}
.stmt{font-size:15px;color:var(--sub);}
.stmt .who{font-weight:600;color:var(--ink);}
.balance{margin-top:8px;font-family:var(--mono);font-size:38px;font-weight:600;letter-spacing:-.02em;line-height:1.1;display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 7px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;}
.statement.owe .balance{color:var(--owe);}
.statement.credit .balance{color:var(--credit);}
.cur{font-family:"Vazirmatn",sans-serif;font-size:16px;font-weight:500;color:var(--mut);letter-spacing:0;}
.flowtotals{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:16px 0 0;}
.flowtotal{min-width:0;padding:10px;border:1px solid var(--line);border-radius:10px;}
.flowlabel{display:flex;align-items:center;gap:5px;font-size:12px;font-weight:600;color:var(--sub);}
.flowicon{width:20px;height:20px;flex:0 0 20px;display:grid;place-items:center;border-radius:6px;}
.gave .flowicon{background:var(--owebg);color:var(--owe);}
.recv .flowicon{background:var(--creditbg);color:var(--credit);}
.flowvalue{display:flex;align-items:baseline;flex-wrap:wrap;gap:0 4px;margin:6px 0 0;}
.flowamount{min-width:0;font-family:var(--mono);font-size:17px;font-weight:600;line-height:1.25;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;}
.flowcurrency,.flowcount,.flowscope{font-size:12px;color:var(--sub);}
.flowcount{margin:3px 0 0;}
.flowscope{margin:8px 0 0;}
.sectionhead{display:flex;align-items:baseline;justify-content:space-between;margin:28px 4px 12px;}
.sectiontitle{font-size:11px;color:var(--sub);text-transform:uppercase;letter-spacing:.08em;font-weight:600;}
.sectioncount{font-family:var(--mono);font-size:11px;color:var(--mut);font-weight:500;}
.rows{background:var(--card);border:1px solid var(--line);border-radius:16px;overflow:hidden;}
.row{display:flex;align-items:center;gap:12px;padding:13px 16px;border-bottom:1px solid var(--hair);transition:background .12s ease;}
.row:last-child{border-bottom:none;}
.ic{width:32px;height:32px;border-radius:8px;background:var(--hair);color:var(--sub);display:flex;align-items:center;justify-content:center;flex:0 0 auto;}
/* Tinted arrow chip carries direction (Khatabook flow): "I gave" = value out
   → owe color; "I received" = value in → credit color. Same axis as balance. */
.ic.gave{background:var(--owebg);color:var(--owe);}
.ic.recv{background:var(--creditbg);color:var(--credit);}
.rmid{min-width:0;flex:1;}
.rtop{display:flex;align-items:baseline;justify-content:space-between;gap:10px;}
.ramtrow{display:flex;align-items:baseline;gap:4px;}
.ramt{font-family:var(--mono);font-size:15px;font-weight:700;color:var(--ink);}
.rcur{font-size:11px;font-weight:500;color:var(--mut);}
.rmeta{display:flex;align-items:baseline;white-space:nowrap;flex:0 0 auto;}
.rwhen{font-size:12px;color:var(--mut);}
.rdescription{margin-top:5px;font-size:13px;line-height:1.55;overflow-wrap:anywhere;}
.rnoterow{display:flex;align-items:baseline;gap:6px;min-width:0;margin-top:5px;}
.rnote{flex:1;min-width:0;font-size:13px;line-height:18px;color:var(--sub);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.rmore{flex:0 0 auto;font-size:12px;font-weight:600;color:var(--ink);cursor:pointer;}
.row[aria-expanded=true] .rnote{white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:break-word;}
.row[aria-expanded=true] .rmore{display:none;}
/* Media is outside the expandable note button so a tap on playback or a
   photo never toggles the note. Photos load only when near the viewport. */
.filed{break-inside:avoid;border-bottom:1px solid var(--hair);}
.filed:last-child,.filed .row{border-bottom:none;}
.billfiles{padding:0 16px 14px;display:flex;gap:8px;flex-wrap:wrap;}
.billphoto{display:block;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:var(--hair);cursor:zoom-in;}
.billphoto img{display:block;width:84px;height:84px;object-fit:cover;font-size:12px;}
.billvoice{width:100%;min-width:0;display:grid;gap:6px;}
.billvoice a{width:fit-content;color:var(--sub);text-decoration:underline;font-size:13px;}
.billvoice audio{display:block;max-width:100%;width:100%;height:44px;}
.photo-view{position:fixed;max-width:96vw;max-height:96vh;border:0;padding:0;background:transparent;color:#fff;}
.photo-view::backdrop{background:rgba(0,0,0,.94);}
.photo-view img{display:block;max-width:96vw;max-height:78vh;object-fit:contain;border-radius:8px;margin:auto;}
.photo-toolbar{display:flex;align-items:center;gap:24px;justify-content:space-between;padding:4px 0;}
.photo-toolbar a,.photo-toolbar button{color:inherit;background:transparent;border:0;font:inherit;min-height:44px;display:flex;align-items:center;padding:0 10px;cursor:pointer;}
.photo-toolbar a{text-decoration:underline;}
/* Every row darkens on press (parity with the app's rows), whether or not it
   expands; hover + pointer only on a clipped row that can open. The --hair icon
   chip stays visible on the lighter active tint. */
.row:active{background:var(--line);}
.row[role=button]{cursor:pointer;}
.row[role=button]:hover{background:var(--bg);}
/* press must win over hover on interactive rows: equal specificity to :hover,
   placed after it (matches web, where Tailwind emits active after hover). */
.row[role=button]:active{background:var(--line);}
.empty,.err{color:var(--mut);font-size:14px;padding:28px 4px;text-align:center;}
.foot{margin-top:26px;text-align:center;}
.foottag{font-size:12px;color:var(--mut);}
.foottag b,.foot a{color:var(--brand);font-weight:700;}
.foot a{display:inline-block;margin-top:4px;font-size:12px;text-decoration:underline;text-underline-offset:2px;}
.sk{background:var(--hair);border-radius:5px;animation:pulse 1.5s ease-in-out infinite;}
.clearwrap{display:flex;flex-direction:column;align-items:center;text-align:center;padding-top:4px;}
.clearwrap .balance{justify-content:center;color:var(--credit);}
.clearic{width:48px;height:48px;border-radius:50%;background:var(--creditbg);color:var(--credit);display:flex;align-items:center;justify-content:center;}
.cleartitle{margin-top:12px;font-size:19px;font-weight:700;letter-spacing:-.01em;color:var(--ink);}
.clearsub{margin-top:4px;font-size:13px;color:var(--sub);}
.clearsub b{color:var(--ink);font-weight:600;}
.histbtn{display:none;width:100%;border:0;border-top:1px solid var(--hair);background:#fff;padding:13px 16px;text-align:center;font-size:12px;font-weight:500;color:var(--sub);font-family:inherit;cursor:pointer}
.histbtn:active{background:#E2E2E2}
.chline{display:flex;align-items:center;gap:10px;padding:11px 16px;background:var(--bg);border-bottom:1px solid var(--hair);}
.chrule{flex:1;height:1px;background:var(--mut);opacity:.4;}
.chtext{font-size:11px;font-weight:500;color:var(--sub);}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:.45}}
/* Save-as-PDF. Hidden until the rows have actually loaded — offering it over a
   skeleton would print three grey bars. The browser's own print dialog is the
   download: no server-side PDF engine, and on both Android Chrome and iOS
   Safari "Save as PDF" is the default destination. */
.dl{display:none;width:100%;margin-top:14px;border:1px solid var(--line);background:var(--card);border-radius:12px;padding:13px 16px;font-family:inherit;font-size:13px;font-weight:600;color:var(--sub);cursor:pointer;align-items:center;justify-content:center;gap:8px;}
.dl.on{display:flex;}
.dl:active{background:var(--hair);}
@media print{
  /* WITHOUT this the tinted arrow chips and the balance colour print as grey:
     browsers drop backgrounds and force black text unless told otherwise. */
  html,body{-webkit-print-color-adjust:exact;print-color-adjust:exact;background:#fff;}
  @page{
    margin:14mm 12mm;
    @bottom-center{content:counter(page) " / " counter(pages);direction:ltr;font:9pt sans-serif;color:#616161;}
  }
  .wrap{max-width:none;padding:0;}
  .card,.rows{border-radius:0;}
  .card,.rows,.billdate,.flowtotal{border:0.75pt solid #595959;}
  .statement{border-top:0.75pt solid #595959;}
  .row:not(:last-child),.chline{border-bottom:0.75pt solid #808080;}
  .chrule{border-top:0.75pt solid #595959;opacity:1;}
  /* Controls are not part of the document. */
  .dl,.histbtn,.rmore{display:none !important;}
  .photo-view,.billvoice audio{display:none !important;}
  .filed .row{border-bottom:none;}
  /* Notes are clipped to one line on screen and the "more" cue is gone above,
     so a printed note must wrap or the reader loses what the entry was FOR. */
  .rnoterow{display:block;}
  .rnote{white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:break-word;}
  /* A row split across a page break is unreadable; a bill that starts on the
     previous page's last line is worse. */
  .row,.chline{break-inside:avoid;page-break-inside:avoid;}
  .card{break-inside:avoid;page-break-inside:avoid;}
  .foot{margin-top:18px;}
}
</style>
</head>
<body>
<div class="wrap">
  <div class="card">
    {{if .Shop}}<div class="shophead">{{.Shop}}</div>{{end}}
    <div class="billdate" id="billDate" hidden></div>
    {{if .Currencies}}
    {{range .Currencies}}
    <div class="statement {{.Direction}}">
      <div class="stmt"><span class="who">{{$.Person}}</span> {{.Verb}}</div>
      <div class="balance">{{.AbsBalance}}<span class="cur">{{.Currency}}</span></div>
      {{with .Totals}}{{template "statementTotals" .}}{{end}}
    </div>
    {{end}}
    {{else}}
    <div class="statement {{.Direction}}">
      {{if eq .Direction "settled"}}
      <div class="clearwrap">
        <div class="clearic"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></div>
        <div class="cleartitle">{{if eq .Language "ps"}}حساب تصفیه دی{{else if .RTL}}حساب صاف است{{else}}All settled{{end}}</div>
        {{if .Totals}}<div class="balance">{{.AbsBalance}}<span class="cur">{{.Currency}}</span></div>{{end}}
        <div class="clearsub"><b>{{.Person}}</b> — {{if eq .Language "ps"}}څه پاتې نه دي.{{else if .RTL}}چیزی باقی نمانده.{{else}}nothing owed.{{end}}</div>
      </div>
      {{else}}
      <div class="stmt"><span class="who">{{.Person}}</span> <span id="stmtVerb"></span></div>
      <div class="balance">{{.AbsBalance}}<span class="cur">{{.Currency}}</span></div>
      {{end}}
      {{with .Totals}}{{template "statementTotals" .}}{{end}}
    </div>
    {{end}}
  </div>
  <div class="sectionhead">
    <span class="sectiontitle" id="txTitle"></span>
    <span class="sectioncount" id="txCount"></span>
  </div>
  <div class="rows" id="entries">
    <div class="row"><div class="ic"></div><div class="rmid"><div class="rtop"><div class="sk" style="width:60px;height:14px"></div><div class="sk" style="width:128px;height:11px"></div></div></div></div>
    <div class="row"><div class="ic"></div><div class="rmid"><div class="rtop"><div class="sk" style="width:68px;height:14px"></div><div class="sk" style="width:120px;height:11px"></div></div></div></div>
    <div class="row"><div class="ic"></div><div class="rmid"><div class="rtop"><div class="sk" style="width:54px;height:14px"></div><div class="sk" style="width:132px;height:11px"></div></div></div></div>
  </div>
  <button type="button" class="dl" id="dlbtn">
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
    <span id="dllabel"></span>
  </button>
  <div class="foot">
    <!-- dir="ltr": the brand line is all-English in both locales; inside the
         RTL page the trailing "." of "kaata." would snap to the left edge. -->
    <div class="foottag" dir="ltr"><span id="foottag"></span> <b>kaata.</b></div>
    <a href="{{.Origin}}/download?s=bill_share" rel="noreferrer" referrerpolicy="no-referrer">{{if eq .Language "ps"}}کاټه ښکته کړئ{{else if .RTL}}دانلود کاتا{{else}}Download Kaata{{end}}</a>
  </div>
</div>
<script>
(function(){
  var dir = {{.Direction}};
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
  var L = lang === "ps" ? {"owe": "پوروړی دی", "credit": "طلبکار دی", "settled": "حساب یې تصفیه شوی", "tx": "راکړې ورکړې", "empty": "تر اوسه راکړه ورکړه نشته.", "err": "کاټه پورته نه شوه.", "debt": "ورکړل", "payment": "ترلاسه کړل", "tag": "Powered by", "more": "نور", "hshow": "تصفیه شوې مخینه وګورئ ({n})", "hhide": "تصفیه شوې مخینه پټه کړئ", "seton": "تصفیه شو · {d}", "bill": "د {d} نېټې بل", "dl": "د PDF په بڼه خوندي کړئ"} : rtl ? {
    owe:"قرضدار است", credit:"طلبکار است", settled:"تصفیه شده",
    tx:"معاملات", empty:"معامله‌ای نیست", err:"بارگذاری ناموفق بود",
    debt:"دادم", payment:"گرفتم", tag:"Powered by", more:"بیشتر",
    hshow:"دیدن سابقهٔ تصفیه‌شده ({n})", hhide:"پنهان کردن سابقهٔ تصفیه‌شده",
    seton:"تصفیه شد · {d}", bill:"بل مورخ {d}", dl:"ذخیرهٔ PDF"
  } : {
    owe:"owes", credit:"is owed", settled:"is settled",
    tx:"Transactions", empty:"No transactions yet.", err:"Couldn't load this ledger.",
    debt:"I gave", payment:"I received", tag:"Powered by", more:"more",
    hshow:"View settled history ({n})", hhide:"Hide settled history",
    seton:"Settled · {d}", bill:"Bill dated {d}", dl:"Save as PDF"
  };
  var UP='<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="7"/><polyline points="6 13 12 7 18 13"/></svg>';
  var DOWN='<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="17"/><polyline points="18 11 12 17 6 11"/></svg>';
  // Absent in the settled layout (the success card replaces the verb line).
  var sv = document.getElementById('stmtVerb');
  if (sv) sv.textContent = L[dir] || L.settled;
  document.getElementById('txTitle').textContent = L.tx;
  document.getElementById('foottag').textContent = L.tag;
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
        var parts=new Intl.DateTimeFormat('en-US-u-ca-persian',{year:'numeric',month:'numeric',day:'numeric'}).formatToParts(dt);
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
  function fmtAmt(n){try{return Math.abs(n).toLocaleString(lang==='ps'?'ps-AF-u-nu-arabext':rtl?'fa-AF':'en-US',{minimumFractionDigits:Number.isInteger(n)?0:2,maximumFractionDigits:2});}catch(e){return Math.abs(n);}}
  function moneyMinor(n){var minor=typeof n==='number'?Math.round(n*100):NaN;return Number.isSafeInteger(minor)?minor:NaN;}
  function currencyLabel(p){
    if (p && p.currency_code === 'AUM') return 'Au mg';
    if (p && p.currency_code === 'AGM') return 'Ag mg';
    return (p && (p.currency_code || p.currency)) || '';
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
    document.body.appendChild(dialog);
    dialog.showModal();
    close.focus();
  }
  function rowHtml(e, cur, sectioned){
    var gave = e.type !== 'payment'; // debt → "I gave" (up); payment → "I received" (down)
    var row = '<div class="row">'
      + '<div class="ic '+(gave?'gave':'recv')+'" role="img" aria-label="'+esc(gave?L.debt:L.payment)+'">'+(gave?UP:DOWN)+'</div>'
      + '<div class="rmid">'
      +   '<div class="rtop">'
      +     '<div class="ramtrow"><span class="ramt">'+fmtAmt(e.amount)+'</span><span class="rcur">'+esc(cur)+'</span></div>'
      +     '<div class="rmeta"><span class="rwhen">'+esc(fmtDate(e.date))+'</span></div>'
      +   '</div>'
      +   (sectioned && typeof e.description === 'string' && e.description ? '<div class="rdescription" dir="auto">'+esc(e.description)+'</div>' : '')
      +   (e.note ? '<div class="rnoterow"><div class="rnote">'+esc(e.note)+'</div></div>' : '')
      + '</div>'
    + '</div>';
    var files = filesHtml(e.attachments);
    return files ? '<div class="filed">' + row + files + '</div>' : row;
  }
  var historyCopy = lang === 'ps' ? {
    pre_link:'له شریک حساب مخکې',closed_shared:'پخوانی شریک حساب',balance:'د پخواني حساب بیلانس',note:'دا پخوانۍ راکړې ورکړې په اوسني بیلانس کې بیا نه جمع کېږي.'
  } : rtl ? {
    pre_link:'پیش از حساب مشترک',closed_shared:'حساب مشترک قبلی',balance:'بیلانس حساب قبلی',note:'این معاملات قدیمی دوباره به بیلانس فعلی اضافه نمی‌شوند.'
  } : {
    pre_link:'Before this shared account',closed_shared:'Earlier shared account',balance:'Historical balance',note:'These earlier records do not add to the current balance.'
  };
  // Only clipped notes get a "more" cue. The whole row toggles the note.
  function wireNotes(el){
    el.querySelectorAll('.rnote').forEach(function(n){
      if(n.scrollWidth > n.clientWidth + 1 && !n.nextElementSibling){
        var row = n.closest('.row');
        row.setAttribute('role','button'); row.tabIndex = 0;
        row.setAttribute('aria-expanded', 'false');
        var m = document.createElement('span');
        m.className = 'rmore'; m.textContent = L.more;
        n.insertAdjacentElement('afterend', m);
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
  fetch(apiBase + '/v1/shared/' + {{.Token}})
    .then(function(r){ if(!r.ok) throw 0; return r.json(); })
    .then(function(payload){
      var container = document.getElementById('entries');
      container.addEventListener('click', openPhoto);
      container.addEventListener('play', function(ev){
        if(ev.target.tagName !== 'AUDIO') return;
        container.querySelectorAll('audio').forEach(function(other){
          if(other !== ev.target && !other.paused) other.pause();
        });
      }, true);
      container.addEventListener('click', toggleNote);
      container.addEventListener('keydown', toggleNote);
      var sectioned = payload && (payload.v === 2 || payload.v === 3);
      var groups = sectioned ? payload.currencies : [payload];
      if(!Array.isArray(groups) || !groups.length) throw new Error('invalid bill');
      var expandAll = [], counts = [];
      if(sectioned){ container.innerHTML = ''; container.className = ''; }
      groups.forEach(function(p, index){
        var el = container;
        if(sectioned){
          if(groups.length > 1){
            var heading = document.createElement('div'); heading.className = 'sectionhead';
            heading.textContent = currencyLabel(p);
            container.appendChild(heading);
          }
          el = document.createElement('div'); el.className = 'rows'; container.appendChild(el);
        }
      var all = (p && p.entries) || [];
      function recordedAt(entry){
        return Number.isSafeInteger(entry.recorded_at_ms) && entry.recorded_at_ms >= 0
          && entry.recorded_at_ms <= 8640000000000000 ? entry.recorded_at_ms : entry.date;
      }
      var cur = currencyLabel(p);
      var history = payload.v === 3 ? (p.history || []) : [];
      var historyCount = history.reduce(function(total, group){ return total + group.entries.length; }, 0);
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
      function markerHtml(ms){
        return '<div class="chline"><span class="chrule"></span><span class="chtext">'
          + esc(L.seton.replace('{d}', fmtDate(ms))) + '</span><span class="chrule"></span></div>';
      }
      var open = false;
      function render(){
        var list = open ? all.slice().sort(function(a,b){ return recordedAt(b)-recordedAt(a); }) : current;
        counts[index] = list.length + historyCount;
        var totalCount = counts.reduce(function(sum, count){ return sum + count; }, 0);
        document.getElementById('txCount').textContent = totalCount ? fmtAmt(totalCount) : '';
        var html = '';
        // Fresh page right after settling: the statement card already says
        // "all settled" — no empty-state line here, just the history toggle.
        if(!list.length){ html = chapters > 0 ? '' : '<div class="empty">'+L.empty+'</div>'; }
        else if(open && bounds.length){
          // Interleave each ruled-off line at its chronological position
          // (adjacent markers from a concurrent double-settle collapse to one).
          var bi = 0, lastWasMarker = false;
          for(var k=0;k<list.length;k++){
            while(bi < bounds.length && bounds[bi] >= recordedAt(list[k])){
              if(!lastWasMarker){ html += markerHtml(bounds[bi]); lastWasMarker = true; }
              bi++;
            }
            html += rowHtml(list[k], cur, sectioned);
            lastWasMarker = false;
          }
        }
        else { for(var k2=0;k2<list.length;k2++){ html += rowHtml(list[k2], cur, sectioned); } }
        if(settled.length){
          html += '<button type="button" class="histbtn" style="display:block'
            + (list.length ? '' : ';border-top:0') + '">'
            + esc(open ? L.hhide : L.hshow.replace('{n}', fmtAmt(chapters))) + '</button>';
        }
        el.innerHTML = html;
        wireNotes(el);
        var hb = el.querySelector('.histbtn');
        if(hb){ hb.addEventListener('click', function(){ open = !open; render(); }); }
      }
      render();
      history.forEach(function(group){
        var heading = document.createElement('div'); heading.className = 'sectionhead';
        heading.textContent = historyCopy[group.kind] + ' · ' + cur;
        container.appendChild(heading);
        var archived = document.createElement('div'); archived.className = 'rows historical-rows';
        var markers = new Map();
        (group.settlements || []).forEach(function(marker){ markers.set(marker.after_entry_id, marker.date); });
        var historyHtml = '<div class="empty">' + esc(historyCopy.note) + '</div>';
        if(markers.has(null)) historyHtml += markerHtml(markers.get(null));
        var running = 0;
        group.entries.forEach(function(entry){
          running += entry.type === 'payment' ? -moneyMinor(entry.amount) : moneyMinor(entry.amount);
          historyHtml += rowHtml(entry, cur, sectioned);
          historyHtml += '<div class="rmeta" style="padding:0 16px 10px">' + esc(historyCopy.balance) + ': <bdi dir="ltr">'
            + (running < 0 ? '−' : '') + fmtAmt(running / 100) + ' ' + esc(cur) + '</bdi></div>';
          if(markers.has(entry.id)) historyHtml += markerHtml(markers.get(entry.id));
        });
        archived.innerHTML = historyHtml;
        container.appendChild(archived);
        wireNotes(archived);
      });
      expandAll.push(function(){ if(!open){ open = true; render(); } });
      });
      // Save as PDF. Revealed only now, because until render() has run the
      // page is three skeleton bars and printing them would be worse than
      // offering nothing.
      //
      // Settled history is a RE-RENDER, not a CSS toggle, so print CSS alone
      // cannot reveal it — a collapsed bill would print as a partial account,
      // which under the paper rule is the one thing this document must never
      // be. So force it open, re-render, and print on the next frame once the
      // browser has laid the new rows out.
      var db = document.getElementById('dlbtn');
      if(db){
        document.getElementById('dllabel').textContent = L.dl;
        db.classList.add('on');
        db.addEventListener('click', function(){
          expandAll.forEach(function(expand){ expand(); });
          requestAnimationFrame(function(){ requestAnimationFrame(function(){ window.print(); }); });
        });
      }
    })
    .catch(function(){ document.getElementById('entries').innerHTML = '<div class="err">'+L.err+'</div>'; });
})();
</script>
</body>
</html>{{define "statementTotals"}}
<dl class="flowtotals">
  <div class="flowtotal gave">
    <dt class="flowlabel"><span class="flowicon" aria-hidden="true"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V7m-6 6 6-6 6 6"/></svg></span>{{.Given.Label}}</dt>
    <dd class="flowvalue"><bdi class="flowamount">{{.Given.Amount}}</bdi><bdi class="flowcurrency">{{.Currency}}</bdi></dd>
    <dd class="flowcount">{{.Given.Count}}</dd>
  </div>
  <div class="flowtotal recv">
    <dt class="flowlabel"><span class="flowicon" aria-hidden="true"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v12m6-6-6 6-6-6"/></svg></span>{{.Received.Label}}</dt>
    <dd class="flowvalue"><bdi class="flowamount">{{.Received.Amount}}</bdi><bdi class="flowcurrency">{{.Currency}}</bdi></dd>
    <dd class="flowcount">{{.Received.Count}}</dd>
  </div>
</dl>
{{if .Scope}}<p class="flowscope">{{.Scope}}</p>{{end}}
{{end}}`

// Localized by the viewer's Accept-Language (viewData.Lang) — an unknown link
// has no snapshot locale to follow. The fa strings mirror the web client's
// error state (apps/web/src/pages/CustomerView.tsx LABELS.fa). No "expired"
// wording — bills never expire (paper rule); a dead link is just wrong/mistyped.
const notFoundHTML = `<!doctype html>
<html lang="{{.Language}}" dir="{{if .RTL}}rtl{{else}}ltr{{end}}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="only light">
<title>Kaata</title>
<style>body{margin:0;background:#FFFFFF;color:#171717;font-family:"Inter",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center;padding:24px;-webkit-font-smoothing:antialiased;}a{color:#616161;font-weight:600;text-decoration:none;}</style>
</head><body><div><div style="font-size:16px;font-weight:700;letter-spacing:-.01em">kaata.</div>
<p style="color:#616161;max-width:320px;line-height:1.55">{{if eq .Language "ps"}}دا شریکه کاټه نشته.{{else if .RTL}}این کاتای مشترک وجود ندارد.{{else}}This shared ledger doesn’t exist.{{end}}</p>
<p><a href="{{.Origin}}">{{if eq .Language "ps"}}kaata.af ته لاړ شئ{{else if .RTL}}رفتن به kaata.af{{else}}Go to kaata.af{{end}}</a></p></div></body></html>`
