// Fictional customer plans, in due-date order. Keep the labels in sync with
// lib/recurring-copy.ts and the two sections in app/recurring.tsx.
const d = (n) => `calc(var(--k)*${n}px)`;

function plan(name, amount, frequency, date, due = false) {
  return `<article class="v-plan">
    <div class="v-plan-name">${name}</div>
    <div class="v-plan-row"><bdi dir="ltr">${amount} AFN</bdi><span>${frequency}</span></div>
    <div>${due ? "تاریخ برنامه" : "سررسید بعدی"} · ${date}</div>
    <div class="v-plan-actions">
      ${due ? '<span class="v-plan-review">بررسی</span>' : ""}
      <span>توقف</span>
    </div>
  </article>`;
}

function screenRecurring({ wrap, header }, opts = {}) {
  return wrap(
    `${header("ثبت‌های تکراری", false)}
    <section class="v-plans" dir="rtl">
      <div>برنامه‌ها و یادآورها در همین گوشی ذخیره می‌شوند. ثبت‌های سررسیدشده پس از بررسی شما در دفتر ثبت می‌شوند.</div>
      <strong>سررسیدشده برای بررسی</strong>
      ${plan("احمد ولی", "2,500", "هفته‌وار", "۱۹ دسمبر ۲۰۲۶", true)}
      ${plan("گل رحمان", "1,750", "ماهانه", "۲۰ دسمبر ۲۰۲۶", true)}
      <strong>برنامه‌ها</strong>
      ${plan("فاطمه نوری", "800", "هفته‌وار", "۲۶ دسمبر ۲۰۲۶")}
      ${plan("نصیر احمدزی", "1,400", "ماهانه", "۱ جنوری ۲۰۲۷")}
      ${plan("احمد رحیمی", "1,000", "هر ۲ هفته", "۲ جنوری ۲۰۲۷")}
    </section>`,
    opts,
    "v-recurring",
  );
}

const RECURRING_CSS = `
.v-recurring .v-nav{height:${d(60)};border-bottom:1px solid #efefef;}
.v-recurring .v-nav>strong{font-size:${d(16)};}
.v-plans{display:flex;flex-direction:column;gap:${d(12)};padding:${d(16)};text-align:right;color:#616161;font-size:${d(13)};line-height:${d(19)};}
.v-plans>strong{color:#171717;font-size:${d(16)};line-height:${d(22)};}
.v-plan{display:flex;flex-direction:column;gap:${d(4)};padding:${d(12)};border:${d(1)} solid #e2e2e2;border-radius:${d(12)};}
.v-plan-name{color:#171717;font-size:${d(15)};font-weight:500;line-height:${d(22)};}
.v-plan-row,.v-plan-actions{display:flex;flex-wrap:wrap;gap:${d(8)};align-items:baseline;}
.v-plan-row bdi{font:600 ${d(15)}/${d(20)} Mono,monospace;color:#171717;}
.v-plan-actions{padding-top:${d(8)};}
.v-plan-actions span{display:flex;align-items:center;justify-content:center;padding:0 ${d(16)};min-height:${d(44)};border-radius:${d(8)};border:${d(1)} solid #e2e2e2;color:#171717;font-weight:600;font-size:${d(15)};line-height:${d(22)};}
.v-plan-actions .v-plan-review{background:#000;border-color:#000;color:#fff;}
.ios .v-plans{line-height:${d(21)};}
.ios .v-plans>strong{line-height:${d(25)};}
.ios .v-plan-name,.ios .v-plan-actions span{line-height:${d(24)};}
.phone .v-plan:nth-of-type(n+4){display:none;}
`;

module.exports = { screenRecurring, RECURRING_CSS };
