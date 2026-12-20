// Source-faithful Kaata promotional compositions. All displayed data is
// fictional; no account, database, customer record or backend is accessed.
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { screenRecurring, RECURRING_CSS } = require("./store-recurring");
const book = readFileSync(
  join(__dirname, "../../apps/mobile/components/KaataBookIcon.tsx"),
  "utf8",
);
const [, viewBox, transform, bookPath] = book.match(
  /bookViewBox = "([^"]+)"[\s\S]+?transform: "([^"]+)"[\s\S]+?d: `([^`]+)`/,
);
const d = (n) => `calc(var(--k)*${n}px)`;

function createScenes({ app, ion, statusBar }) {
  const I = (name, size = 22, color = app.textEmphasis) => ion(name, size, color);
  const money = (value, currency = "AFN", tone = "") =>
    `<span class="v-money ${tone}"><b>${value}</b><small>${currency}</small></span>`;
  const wrap = (body, opts = {}, cls = "") =>
    `<div class="v23 ${cls}">${opts.bar ?? statusBar()}${body}</div>`;
  const header = (title, actions = true) =>
    `<div class="v-nav"><span>${actions ? I("ellipsis-horizontal", 23) + I("logo-whatsapp", 24) : ""}</span><strong dir="rtl">${title}</strong>${I("chevron-forward", 25)}</div>`;
  const homeNav = (search = false) =>
    `<div class="v-home-nav"><div class="v-kaata" dir="rtl">دکان من ${I("chevron-down", 16, app.textSubtle)}</div>${I("notifications-outline", 23)}<strong>${search ? I("arrow-forward-outline", 24) : "کاتا."}</strong></div>`;
  const indicator = () => '<div class="v-indicator"><i></i></div>';
  function homeBalance() {
    return `<div class="v-home-balance"><div class="v-balance-cap">${money("22,850", "AFN", "v-green")}<span class="v-chip" dir="rtl">از شما قرضدارند</span></div><div class="v-quotes"><div class="v-quote"><div>${I("arrow-down-outline", 12, app.collectStrong)}<span dir="rtl">قابل وصول (4)</span></div><b class="v-number">25,850</b></div><div class="v-quote v-pay"><div>${I("arrow-up-outline", 12, app.payStrong)}<span dir="rtl">قابل پرداخت (1)</span></div><b class="v-number">3,000</b></div></div></div>${indicator()}`;
  }
  const people = [
    ["احمد ولی", "2 ساعت پیش", "12,500", "green"],
    ["گل رحمان", "دیروز", "8,750", "green"],
    ["فاطمه نوری", "3 روز پیش", "3,200", "green"],
    ["نصیر احمدزی", "1 هفته پیش", "1,400", "green"],
    ["احمد رحیمی", "دیروز", "3,000", "red"],
  ];
  const row = ([name, when, value, tone], includeOther = true) =>
    `<div class="v-person-row"><div class="v-row-balances">${money((tone === "green" ? "+" : "−") + value, "AFN", `v-${tone}`)}${includeOther && name === "احمد ولی" ? money("+100", "USD", "v-green") : ""}</div><div dir="rtl"><strong>${name}</strong><small>${when}</small></div></div>`;
  const homeTabs = () =>
    `<div class="v-tab-dock" dir="rtl">
      <div class="v-current-tab"><svg viewBox="${viewBox}"><path transform="${transform}" d="${bookPath}"/></svg></div>
      <div>${I("wallet-outline", 26, "#000")}</div>
      <div>${I("cube-outline", 26, "#946B0C")}</div>
      <div>${I("stats-chart-outline", 26, "#000")}</div>
      <div><span class="v-profile">م</span></div>
    </div>`;
  const homeFind = () =>
    `<div class="v-home-find" dir="rtl">${I("add", 18, "#fff")} جستجو یا افزودن</div>`;
  function screenHome(opts = {}) {
    return wrap(
      `${homeNav()}<section class="v-home-top">${homeBalance()}</section><div class="v-home-list"><div class="v-list">${people.map((person) => row(person)).join("")}</div><div class="v-settled" dir="rtl">${I("checkmark-outline", 17, app.textSubtle)}<span>حساب‌های تصفیه‌شده</span><small>2</small>${I("chevron-down", 16, app.textSubtle)}</div></div>${homeFind()}${homeTabs()}`,
      opts,
      "v-home",
    );
  }
  const action = (gave = false) =>
    `<div class="v-action ${gave ? "v-gave" : "v-received"}"><span>${I(gave ? "arrow-up-outline" : "arrow-down-outline", 16, gave ? app.payStrong : app.entryActionReceivedText)}</span>${gave ? "دادم" : "گرفتم"}</div>`;
  const customerDock = () =>
    `<div class="v-customer-dock"><div class="v-actions">${action()}${action(true)}</div><div class="v-customer-search"><div class="v-search">${I("search-outline", 19, app.textSubtle)}<span dir="rtl" class="v-muted">جستجو: یادداشت یا مقدار</span></div><div class="v-filter-toggle">${I("calendar-outline", 23, app.textSubtle)}</div></div></div>`;
  const tally = (gave, value, currency, note, when) =>
    `<div class="v-tally"><span class="v-tally-icon ${gave ? "v-red-tile" : "v-green-tile"}">${I(gave ? "arrow-up-outline" : "arrow-down-outline", 19, gave ? app.payStrong : app.collectStrong)}</span><div class="v-tally-detail"><div class="v-tally-top">${money(value, currency)}<small dir="rtl">${when}</small></div>${note ? `<p dir="rtl">${note}</p>` : ""}</div></div>`;
  const tallyNote = () =>
    `<div class="v-tally-note" dir="rtl"><div><strong>${I("document-text-outline", 15, "#59472D")} یادداشت ثبت</strong><p>رسید خرید را بررسی کنید.</p><small>توسط مریم<br>امروز، 9:15</small></div><span>${I("trash-outline", 19, "#59472D")}</span></div>`;
  function screenPerson(opts = {}) {
    return wrap(
      `${header("احمد ولی")}<div class="v-customer-content"><div class="v-note"><div class="v-note-head">${I("create-outline", 18, app.textSubtle)}<span dir="rtl">${I("document-text-outline", 15, app.textSubtle)} یادداشت مشتری</span></div><p dir="rtl">پرداخت‌ها را هر شنبه بررسی کنید.</p><small dir="rtl">آخرین تغییر توسط مریم · دیروز، 5:30</small></div><div class="v-person-balance"><div class="v-person-head">${money("12,500", "AFN", "v-green")}<span class="v-chip" dir="rtl">از شما قرضدار</span></div><div class="v-flow"><div><span dir="rtl">${I("arrow-down-outline", 12, app.entryActionReceivedText)} گرفتم (1)</span><b>2,500</b></div><div><span dir="rtl">${I("arrow-up-outline", 12, app.payStrong)} دادم (2)</span><b>15,000</b></div></div></div>${indicator()}<div class="v-list v-tallies">${tallyNote()}${tally(true, "5,000", "AFN", "روغن و برنج", "2 ساعت پیش")}${tally(false, "2,500", "AFN", "", "دیروز")}${tally(true, "10,000", "AFN", "آرد", "4 روز پیش")}${tally(true, "100", "USD", "خرید جنس", "1 هفته پیش")}</div></div>${customerDock()}`,
      opts,
      "v-person",
    );
  }
  function screenSearch(opts = {}) {
    const matches = [people[0], people[4]];
    return wrap(
      `${homeNav(true)}<div class="v-search-entry"><div class="v-search" dir="rtl">${I("search-outline", 20, app.textSubtle)}<span>احمد</span>${I("close", 16, app.textSubtle)}</div><div class="v-filter-toggle">${I("options-outline", 22)}</div></div><div class="v-home-list"><div class="v-filter-summary"><small dir="rtl">2 مشتری مطابق</small></div><div class="v-list">${matches.map((person) => row(person)).join("")}</div></div>`,
      opts,
      "v-home",
    );
  }
  function calculator() {
    const key = (label, cls = "") => `<span class="v-key ${cls}">${label}</span>`;
    return `<div class="v-calculator"><div class="v-calc-tools"><span>( )</span><span>+/−</span><span>MC</span><span>MR</span>${I("time-outline", 18, app.textSubtle)}</div><div class="v-key-row">${key("AC", "v-utility")}${key("M+", "v-utility")}${key("M−", "v-utility")}${key(I("backspace-outline", 21), "v-utility")}</div><div class="v-key-row">${["%", "÷", "×", "−"].map((v) => key(v, "v-utility")).join("")}</div><div class="v-key-row">${["7", "8", "9", "+"].map((v) => key(v)).join("")}</div><div class="v-key-row">${["4", "5", "6"].map((v) => key(v)).join("")}${key("=", "v-equals")}</div><div class="v-key-bottom"><div><div class="v-key-row">${["1", "2", "3"].map((v) => key(v)).join("")}</div><div class="v-key-row">${key("0", "v-zero")}${key(".")}</div></div>${key(I("arrow-forward", 25), "v-next")}</div></div>`;
  }
  function screenEntry(opts = {}) {
    const content = `<div class="v-entry-modal"><div class="v-entry-customer" dir="rtl"><small>به</small><strong>احمد ولی</strong></div><div class="v-entry-fields"><label dir="rtl">مقدار (AFN)</label><div class="v-amount-box"><div class="v-expression">3000+2000<span class="v-caret"></span>${I("backspace-outline", 18, app.textSubtle)}</div><div class="v-result"><span>؋ ${I("chevron-down", 13, app.textSubtle)}</span><b>= 5,000</b></div></div><label dir="rtl">یادداشت</label><div class="v-note-field" dir="rtl">روغن و برنج</div><small class="v-note-hint" dir="rtl">برای ذخیرهٔ یادداشت ثبت، مبلغ را خالی بگذارید.</small><div class="v-repeat" dir="rtl">${I("repeat-outline", 19)} تکرار<i></i></div><div class="v-show-more" dir="rtl">نمایش بیشتر ${I("chevron-down", 14, app.textSubtle)}</div></div><div class="v-entry-bottom"><div class="v-save">ذخیره</div>${calculator()}</div></div>`;
    return wrap(content, opts, `v-entry ${opts.platform === "ios" ? "v-ios-modal" : ""}`);
  }
  function screenLock(opts = {}) {
    return wrap(
      `<div class="v-lock-panel"><div class="v-lock-brand">kaata.</div><div class="v-lock-card"><div class="v-lock-status"><i></i>در این تلفن قفل است</div><div class="v-lock-icon">${I("shield-checkmark-outline", 40, app.entryActionReceivedText)}</div><h2 dir="rtl">کاتا قفل است</h2><p dir="rtl">برای ادامه از اثر انگشت، شناسایی چهره یا رمز تلفن استفاده کنید.</p><div class="v-save">${I("finger-print-outline", 19, "#fff")} باز کردن قفل</div>${opts.platform === "ios" ? `<div class="v-lock-passcode">${I("key-outline", 18)} استفاده از رمز تلفن</div>` : ""}<small dir="rtl">تا قفل را باز نکنید، کاتای‌تان پنهان می‌ماند.</small></div></div>`,
      opts,
      "v-lock",
    );
  }
  function screenReminder(opts = {}) {
    const choices = (labels, chosen) =>
      labels
        .map(
          (label, i) =>
            `<span class="v-choice${i === chosen ? " v-choice-on" : ""}">${label}</span>`,
        )
        .join("");
    return wrap(
      `${header("یادآوری‌ها", false)}<div class="v-reminder-body"><p class="v-reminder-hint" dir="rtl">فقط برای شما در این تلفن است. چیزی به مشتری فرستاده نمی‌شود.</p><h3 dir="rtl">احمد ولی</h3><div class="v-choices" dir="rtl">${choices(["یک‌بار", "هر روز", "هر هفته", "ماهانه"], 2)}</div><div class="v-reminder-caption" dir="rtl">روز هفته</div><p class="v-reminder-hint" dir="rtl">هر روزی را که می‌خواهید انتخاب کنید.</p><div class="v-choices v-weekdays" dir="rtl">${choices(["شنبه", "یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه"], 0)}</div><div class="v-reminder-time"><small dir="rtl">وقت</small><strong dir="rtl"><bdi>4:00</bdi> ب.ظ</strong></div><div class="v-save">ذخیره</div><div class="v-secondary">لغو</div></div>`,
      opts,
      "v-reminder",
    );
  }
  return {
    screenHome,
    screenPerson,
    screenEntry,
    screenSearch,
    screenLock,
    screenReminder,
    screenRecurring: (opts) => screenRecurring({ wrap, header }, opts),
  };
}

const SCENE_CSS = `
.v23{position:absolute;inset:0;background:#fff;color:#171717;font-family:Vaz,sans-serif;}
.v23 .glyph{vertical-align:middle;}.v23 strong{font-weight:600;}.v23 small{font-size:${d(12)};color:#616161;line-height:1.6;}.v23 p{line-height:1.65;}.v-muted{color:#6B6B6B;}
.v-number,.v-money b{font-family:Mono,monospace;font-weight:600;direction:ltr;unicode-bidi:isolate;}.v-green{color:#0C745A;}.v-red{color:#A3203A;}.v-money{display:inline-flex;align-items:baseline;gap:${d(5)};direction:ltr;white-space:nowrap;}.v-money b{font-size:${d(15)};}.v-money small{font-size:${d(11)};font-weight:600;}
.v-nav{height:${d(56)};padding:0 ${d(16)};display:flex;align-items:center;justify-content:space-between;gap:${d(10)};direction:ltr;}.v-nav>span{display:flex;align-items:center;gap:${d(18)};width:${d(68)};}.v-nav>strong{font-size:${d(18)};text-align:center;flex:1;}.v-nav>.glyph{margin-left:${d(42)};}
.v-home-nav{height:${d(60)};padding:0 ${d(16)};display:flex;align-items:center;gap:${d(13)};direction:ltr;}.v-avatar{width:${d(34)};height:${d(34)};border-radius:50%;background:#E8EAF7;display:flex;align-items:center;justify-content:center;font-size:${d(16)};color:#39409B;}.v-kaata{margin-left:auto;display:flex;align-items:center;gap:${d(10)};border:1px solid #E2E2E2;border-radius:${d(12)};min-height:${d(40)};padding:0 ${d(12)};font-size:${d(17)};font-weight:600;}
.v-home-top{padding:${d(4)} ${d(16)} ${d(12)};border-bottom:1px solid #EFEFEF;}.v-home-balance,.v-person-balance{border:1px solid #DBE4DF;border-radius:${d(12)};overflow:hidden;background:radial-gradient(ellipse at 0 0,#D0EBDD 0,transparent 70%),radial-gradient(ellipse at 100% 100%,#F8DCE2 0,transparent 65%),#fff;}.v-balance-cap{display:flex;align-items:center;justify-content:space-between;padding:${d(8)} ${d(14)};font-size:${d(12)};color:#616161;background:#ffffff35;}.v-balance-cap b{font-weight:600;}.v-quotes{display:flex;direction:ltr;}.v-quote{flex:1;min-width:0;padding:${d(12)} ${d(14)} ${d(15)};}.v-quote>div{display:flex;align-items:center;justify-content:space-between;gap:${d(6)};font-size:${d(11)};color:#616161;}.v-quote .v-number{display:block;font-size:${d(30)};line-height:1.4;margin-top:${d(13)};}.v-pay{border-left:1px solid #E2E2E2;}.v-indicator{height:${d(2)};margin-top:${d(8)};background:#E2E2E2;border-radius:10px;}.v-indicator i{display:block;height:100%;width:50%;background:#616161;}.v-selected{background:#E8F4EF;flex:3;}.v-compact{width:${d(80)};flex:none;padding:${d(18)} ${d(6)};}.v-compact>div{flex-direction:column;justify-content:center;gap:${d(9)};}.v-compact span{text-align:center;line-height:1.5;}
.v-home-list{padding:${d(16)} ${d(16)} ${d(100)};}.v-list{border:1px solid #E2E2E2;border-radius:${d(12)};overflow:hidden;background:white;}.v-person-row{display:flex;align-items:center;justify-content:space-between;gap:${d(10)};padding:${d(14)};min-height:${d(70)};}.v-person-row+.v-person-row{border-top:1px solid #E2E2E2;}.v-person-row>div{text-align:right;}.v-row-balances{display:flex;flex-direction:column;align-items:flex-start;gap:calc(var(--k)*4px);}.v-person-row strong{display:block;font-size:${d(16)};line-height:1.65;}.v-person-row small{display:block;}.v-settled{display:flex;align-items:center;gap:${d(7)};margin-top:${d(18)};font-size:${d(12)};color:#616161;}.v-settled small{margin-right:auto;}
.v-home-dock{position:absolute;bottom:0;left:0;right:0;padding:${d(12)} ${d(16)} calc(var(--k)*(20px + var(--ib)));display:flex;align-items:center;gap:${d(10)};background:#fff;border-top:1px solid #EFEFEF;}.v-search{display:flex;align-items:center;gap:${d(10)};min-width:0;flex:1;border:1px solid #E2E2E2;border-radius:${d(12)};height:${d(48)};padding:0 ${d(12)};}.v-search>span:not(.glyph){flex:1;font-size:${d(14)};text-align:right;}.v-add{width:${d(52)};height:${d(52)};border-radius:50%;background:#000;display:flex;align-items:center;justify-content:center;}.v-filter-toggle{width:${d(46)};height:${d(48)};border:1px solid #E2E2E2;border-radius:${d(12)};display:flex;align-items:center;justify-content:center;}
.v-customer-content{padding:${d(4)} ${d(16)} ${d(160)};}.v-note{margin:${d(8)} 0 ${d(16)};padding:${d(12)};background:#F7F7F7;border:1px solid #E2E2E2;border-radius:${d(8)};}.v-note-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:${d(7)};}.v-note-head>span{font-size:${d(12)};color:#616161;}.v-note p{font-size:${d(14)};text-align:right;}.v-note>small{display:block;margin-top:${d(8)};font-size:${d(10)};text-align:right;}.v-person-head{padding:${d(15)} ${d(14)};display:flex;align-items:center;justify-content:space-between;gap:${d(8)};}.v-person-head .v-money{gap:${d(7)};}.v-person-head .v-money b{font-size:${d(34)};}.v-person-head .v-money small{font-size:${d(12)};}.v-chip{padding:${d(4)} ${d(8)};background:#E8F4EF;color:#0A5A46;border-radius:${d(8)};font-size:${d(11)};font-weight:600;white-space:nowrap;}.v-flow{display:flex;border-top:1px solid #E2E2E2;direction:ltr;}.v-flow>div{flex:1;padding:${d(10)} ${d(12)};}.v-flow>div+div{border-left:1px solid #E2E2E2;}.v-flow span{display:block;font-size:${d(12)};color:#616161;text-align:left;}.v-flow b{display:block;font:500 ${d(16)}/1.4 Mono;margin-top:${d(4)};direction:ltr;}.v-tallies{margin-top:${d(20)};}.v-tally{display:flex;align-items:flex-start;gap:${d(12)};padding:${d(13)};}.v-tally+.v-tally{border-top:1px solid #E2E2E2;}.v-tally-icon{width:${d(34)};height:${d(34)};border-radius:${d(8)};display:flex;align-items:center;justify-content:center;}.v-green-tile{background:#E8F4EF;}.v-red-tile{background:#F8EAEC;}.v-tally-detail{flex:1;min-width:0;}.v-tally-top{display:flex;align-items:center;justify-content:space-between;gap:${d(8)};}.v-tally-top>small{font-size:${d(11)};}.v-tally p{font-size:${d(13)};text-align:right;margin-top:${d(4)};}.v-customer-dock{position:absolute;left:0;right:0;bottom:0;padding:${d(12)} ${d(16)} calc(var(--k)*(20px + var(--ib)));background:#fff;border-top:1px solid #EFEFEF;}.v-actions{display:flex;gap:${d(10)};direction:ltr;}.v-action{flex:1;border-radius:${d(12)};min-height:${d(54)};display:flex;align-items:center;justify-content:center;gap:${d(8)};font-size:${d(15)};font-weight:600;box-shadow:0 ${d(3)} ${d(8)} #00000012;}.v-action>span{width:${d(26)};height:${d(26)};border-radius:50%;display:flex;align-items:center;justify-content:center;}.v-received{background:#E4EEE6;color:#3E6149;}.v-received>span{background:#CDDFD1;}.v-gave{background:#F8EAEC;color:#A3203A;}.v-gave>span{background:#F1DADE;}.v-customer-search{display:flex;gap:${d(8)};margin-top:${d(10)};}
.v-tally-note{display:flex;align-items:flex-start;justify-content:space-between;gap:${d(8)};padding:${d(12)};border:1px solid #E4D6B7;border-radius:${d(8)};background:#F5ECD7;color:#59472D;font-size:${d(14)};}
.v-tally-note p{margin-top:${d(3)};}.v-tally-note small{display:block;margin-top:${d(3)};font-size:${d(11)};color:inherit;}.v-tally-note+.v-tally{border-top:1px solid #E2E2E2;}
.v-filter-summary{display:flex;align-items:center;justify-content:space-between;gap:${d(10)};margin-bottom:${d(10)};font-size:${d(12)};}.v-filter-summary small{font-size:${d(11)};}.v-filter-chips{display:flex;gap:${d(8)};margin-bottom:${d(20)};}.v-filter-chips>span{display:flex;align-items:center;gap:${d(7)};padding:${d(6)} ${d(10)};border:1px solid #E2E2E2;border-radius:${d(30)};font-size:${d(12)};color:#616161;}
.v-entry-modal{position:absolute;inset:var(--sbar) 0 0;background:#fff;}.v-ios-modal .v-entry-modal{top:${d(68)};border-radius:${d(24)} ${d(24)} 0 0;}.v-ios-modal{background:#D0D0D0;}.v-entry-customer{padding:${d(22)} ${d(20)} ${d(12)};text-align:right;}.v-entry-customer>*{display:block;}.v-entry-customer strong{font-size:${d(20)};line-height:1.6;}.v-entry-fields{padding:0 ${d(16)};}.v-entry-fields>label{display:block;text-align:right;font-size:${d(14)};font-weight:500;margin-top:${d(12)};margin-bottom:${d(8)};}.v-entry-fields em{color:#DC2626;font-style:normal;}.v-amount-box{border:1px solid #E2E2E2;border-radius:${d(12)};padding:${d(13)};}.v-expression{font:600 ${d(25)}/1.5 Mono;direction:ltr;display:flex;align-items:center;white-space:nowrap;}.v-expression>.glyph{margin-left:auto;}.v-caret{height:${d(30)};width:${d(2)};background:#6681D2;}.v-result{border-top:1px solid #EFEFEF;margin-top:${d(10)};padding-top:${d(9)};display:flex;align-items:center;justify-content:space-between;direction:ltr;}.v-result>span{font-size:${d(13)};color:#616161;}.v-result b{font:500 ${d(17)}/1.5 Mono;}.v-note-field{padding:${d(12)};border:1px solid #E2E2E2;border-radius:${d(12)};font-size:${d(14)};text-align:right;min-height:${d(55)};}.v-show-more{display:flex;align-items:center;justify-content:center;gap:${d(6)};margin-top:${d(12)};font-size:${d(12)};color:#616161;}.v-entry-bottom{position:absolute;bottom:0;left:0;right:0;}.v-save{min-height:${d(48)};padding:${d(10)} ${d(12)};border-radius:${d(10)};background:#000;color:#fff;display:flex;align-items:center;justify-content:center;font-size:${d(15)};font-weight:600;gap:${d(8)};}.v-entry-bottom>.v-save{margin:0 ${d(16)} ${d(10)};}.v-calculator{background:#F7F7F7;border-top:1px solid #EFEFEF;padding:${d(4)} ${d(8)} calc(var(--k)*(8px + var(--ib)));direction:ltr;}.v-calculator>*{max-width:calc(var(--k)*640px);margin-left:auto;margin-right:auto;}.v-calc-tools{display:flex;align-items:center;justify-content:space-around;height:${d(34)};font:500 ${d(12)}/1.4 Mono;color:#616161;}.v-key-row{display:flex;gap:${d(5)};margin-top:${d(5)};}.v-key{flex:1;min-width:0;display:flex;align-items:center;justify-content:center;min-height:${d(40)};border-radius:${d(7)};border:1px solid #EFEFEF;background:#fff;font:500 ${d(22)}/1.4 Mono;}.v-utility{background:#EFEFEF;border-color:#EFEFEF;font-size:${d(16)};}.v-equals{background:#000;color:#fff;border-color:#000;}.v-key-bottom{display:flex;gap:${d(5)};}.v-key-bottom>div{flex:3;min-width:0;}.v-next{background:#E8F4EF;margin-top:${d(5)};flex:1;}.v-zero{flex:2;}
.v-lock-panel{position:absolute;left:50%;top:50%;transform:translate(-50%,-46%);width:calc(100% - ${d(40)});max-width:${d(420)};}.v-lock-brand{text-align:center;font-size:${d(16)};font-weight:600;margin-bottom:${d(20)};direction:ltr;}.v-lock-card{padding:${d(24)} ${d(24)} ${d(28)};text-align:center;border:1px solid #DBE4DF;border-radius:${d(16)};background:radial-gradient(ellipse at 0 0,#C9EEDB 0,transparent 55%),radial-gradient(ellipse at 100% 48%,#D7E7FF 0,transparent 60%),radial-gradient(ellipse at 100% 100%,#FFD6B8 0,transparent 45%),#F9FBFA;}.v-lock-status{display:inline-flex;align-items:center;justify-content:center;gap:${d(7)};padding:${d(5)} ${d(12)};border-radius:${d(30)};background:#E4EEE6;color:#3E6149;font-size:${d(12)};font-weight:500;}.v-lock-status i{width:${d(5)};height:${d(5)};background:#3E6149;border-radius:50%;}.v-lock-icon{margin:${d(28)} auto ${d(20)};width:${d(88)};height:${d(88)};border-radius:${d(30)};background:#FFFFFFB3;border:1px solid #fff;display:flex;align-items:center;justify-content:center;}.v-lock-card h2{font-size:${d(26)};line-height:1.6;font-weight:600;}.v-lock-card p{font-size:${d(15)};line-height:1.65;margin-top:${d(10)};color:#616161;}.v-lock-card .v-save{margin-top:${d(28)};min-height:${d(52)};box-shadow:0 ${d(10)} ${d(20)} #00000014;}.v-lock-card>small{display:block;font-size:${d(12)};line-height:1.7;margin-top:${d(20)};color:#3E6149;}.v-lock-passcode{margin-top:${d(12)};min-height:${d(44)};padding:${d(8)};border:1px solid #E2E2E2;background:#fff;border-radius:${d(10)};font-size:${d(14)};display:flex;align-items:center;justify-content:center;gap:${d(8)};}
.v-reminder-body{padding:${d(20)};max-width:${d(620)};margin:auto;}.v-reminder-hint{font-size:${d(13)};color:#616161;text-align:right;line-height:1.7;}.v-reminder-body h3{font-size:${d(20)};font-weight:600;margin-top:${d(20)};margin-bottom:${d(20)};text-align:right;}.v-choices{display:flex;flex-wrap:wrap;gap:${d(10)};}.v-choice{padding:${d(9)} ${d(11)};min-height:${d(44)};display:flex;align-items:center;justify-content:center;border:1px solid #E2E2E2;border-radius:${d(12)};font-size:${d(13)};}.v-choice-on{border-color:#000;background:#F7F7F7;}.v-reminder-caption{font-size:${d(12)};color:#616161;margin-top:${d(24)};margin-bottom:${d(5)};text-align:right;}.v-weekdays{margin-top:${d(10)};}.v-reminder-time{border-bottom:1px solid #EFEFEF;padding:${d(20)} 0;text-align:right;}.v-reminder-time>*{display:block;}.v-reminder-time strong{font-size:${d(14)};font-weight:500;margin-top:${d(5)};}.v-reminder-body>.v-save{margin-top:${d(24)};}.v-secondary{min-height:${d(44)};margin-top:${d(12)};display:flex;align-items:center;justify-content:center;border:1px solid #E2E2E2;border-radius:${d(10)};font-size:${d(15)};}
`;
const HOME_CSS = `
.v-home-nav .v-kaata{margin-left:0;font-size:${d(15)};}
.v-home-nav>strong{margin-left:auto;font-size:${d(23)};}
.v-person-row{padding:${d(12)} ${d(14)};}
.v-home-balance{border-radius:${d(16)};}
.v-balance-cap{padding:${d(12)} ${d(14)};}
.v-balance-cap .v-money b{font-size:${d(34)};}
.v-balance-cap .v-money small{font-size:${d(12)};}
.v-balance-cap .v-chip{font-size:${d(10)};}
.v-quotes{border-top:1px solid #E2E2E2;}
.v-quote>div{justify-content:flex-start;}
.v-quote .v-number{font-size:${d(16)};margin-top:${d(3)};}
.v-home-find{position:absolute;z-index:2;bottom:calc(var(--k)*(86px + var(--ib)));right:${d(16)};display:flex;align-items:center;gap:${d(7)};border-radius:${d(24)};padding:${d(11)} ${d(14)};background:#000;color:#fff;font-size:${d(14)};font-weight:600;box-shadow:0 ${d(4)} ${d(14)} #0002;}
.v-tab-dock{position:absolute;z-index:2;bottom:calc(var(--k)*(14px + var(--ib)));left:50%;transform:translateX(-50%);width:calc(100% - ${d(40)});max-width:${d(460)};height:${d(60)};display:flex;align-items:stretch;padding:${d(5)};border:1px solid #E2E2E2;border-radius:${d(30)};background:#ffffffed;box-shadow:0 ${d(3)} ${d(14)} #0000001c;}
.v-tab-dock>div{display:flex;flex:1;align-items:center;justify-content:center;border-radius:${d(25)};}
.v-tab-dock svg{width:${d(24)};height:${d(24)};}
.v-tab-dock .v-current-tab{background:#ececec;}
.v-profile{display:grid;place-items:center;background:#e2e2e2;border-radius:50%;width:${d(32)};height:${d(32)};font-size:${d(15)};font-weight:600;}
.v-entry-fields .v-note-hint{display:block;margin-top:${d(4)};font-size:${d(11)};}
.v-repeat{display:flex;align-items:center;gap:${d(8)};font-size:${d(15)};font-weight:500;margin-top:${d(12)};border-radius:${d(12)};border:1px solid #e2e2e2;padding:0 ${d(12)};min-height:${d(56)};}
.v-repeat i{width:${d(42)};height:${d(25)};border-radius:${d(16)};background:#dedee1;margin-right:auto;padding:${d(2)};direction:ltr;}
.v-repeat i::before{content:"";display:block;width:${d(21)};height:${d(21)};border-radius:50%;background:white;box-shadow:0 1px 3px #0003;}
.v-entry-modal{overflow:hidden;}
.phone .v-entry-customer{padding-top:${d(8)};padding-bottom:0;}
.phone .v-entry-fields>label{margin:${d(5)} 0;}
.phone .v-entry-fields .v-show-more,.phone .v-tally-note{display:none;}
.phone .v-entry-fields .v-note-field{min-height:${d(45)};padding:${d(9)};}
.phone .v-entry-fields .v-amount-box{padding:${d(10)};}
.phone .v-entry-fields .v-repeat{margin-top:${d(8)};}
.phone .v-tally{padding:${d(10)} ${d(13)};}
.phone .v-tallies .v-tally:nth-child(2){border-top:0;}
.phone .v-tallies .v-tally:last-child{display:none;}
.phone .v-home-find{height:${d(52)};padding:0 ${d(20)};border-radius:${d(26)};}
.ios .v-home-find{bottom:calc(var(--k)*(72px + var(--ib)));}
.ios .v-tab-dock{bottom:calc(var(--k)*var(--ib));}
.v-home-balance,.v-person-balance{background:radial-gradient(ellipse 80% 140% at 0 0,#BFE5CF,#BFE5CF59 50%,transparent),radial-gradient(ellipse 75% 140% at 100% 100%,#F8DCE2,#F8DCE259 50%,transparent),#fff;}
.v-search-entry{display:flex;align-items:center;gap:${d(9)};padding:${d(4)} ${d(16)} ${d(8)};}
`;
module.exports = { createScenes, SCENE_CSS: SCENE_CSS + HOME_CSS + RECURRING_CSS };
