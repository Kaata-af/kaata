// The list as the owner sends it: a WhatsApp message, or a page to print and sign.
import { dateInSentence, directed, ltrIsolate, nameInLine } from "./bidi";
import { getCurrencyNameForLocale, getCurrencyUnitForLocale } from "./currency-catalog";
import { debtsAfterCopy, fillDebtsAfter } from "./debts-after-copy";
import { debtGroups, debtTotals, type Debt } from "./debts-after-model";
import type { LocaleCode } from "./i18n";
import { formatMinorAmount } from "./money";

/** More than this makes a WhatsApp message that nobody reads. */
export const MESSAGE_DEBTS = 30;

export type DebtsAfterLetter = {
  locale: LocaleCode;
  to: { name: string; phone: string };
  from: string;
  /** Already written out, with 1 2 3 as everywhere. */
  date: string;
  debts: readonly Debt[];
  /** Something is missing. The list says so before its first debt, and gives no total. */
  waiting: boolean;
  words: string;
};

/** The whole name of the money. The reader may never have used Kaata, and
 * gold keeps its unit. */
export function moneyName(code: string, locale: LocaleCode): string {
  const unit = getCurrencyUnitForLocale(code, locale);
  return unit === code ? getCurrencyNameForLocale(code, locale) : unit;
}

/** A name with a line break in it would become two debts. */
const oneLine = (name: string) => name.replace(/\s*[\n\r\v\f\u0085\u2028\u2029]+\s*/g, " ");

/** Only totals that are known. A partial one would be taken for the whole. */
const knownTotals = ({ debts, waiting }: DebtsAfterLetter) => (waiting ? [] : debtTotals(debts));

export function debtsAfterMessage(letter: DebtsAfterLetter): string {
  const { locale, debts } = letter;
  const c = debtsAfterCopy[locale];
  const rtl = locale !== "en";
  const line = (text: string) => directed(text, rtl);
  const name = (text: string) => nameInLine(oneLine(text), rtl);
  // Only the number is isolated: the word behind it reads in the direction of the line,
  // so the number comes first in every language.
  const money = (minor: number, code: string) => {
    const unit = moneyName(code, locale).replace(/^\u200f/, "").replace(/ /g, "\u00a0");
    return `${ltrIsolate(formatMinorAmount(minor))}\u00a0${rtl ? unit.replace(/[A-Za-z]+/g, ltrIsolate) : unit}`;
  };
  const date = dateInSentence(letter.date, rtl);

  const parts = [line(fillDebtsAfter(c.hello, { name: name(letter.to.name) })), line(c.please)];
  if (debts.length || letter.waiting) {
    const list = [line(fillDebtsAfter(c.mine, { date }))];
    if (letter.waiting) list.push(line(c.missing));
    const shown = debts.slice(0, MESSAGE_DEBTS);
    const many = debtGroups(debts).length > 1;
    for (const group of debtGroups(shown)) {
      if (many) list.push("", line(`${name(group.vaultName)}:`));
      for (const debt of group.debts) {
        const phone = debt.phone
          ? `${rtl ? "، " : ", "}${fillDebtsAfter(c.number, { phone: ltrIsolate(debt.phone) })}`
          : "";
        list.push(line(`${name(debt.name)}${phone}: ${money(debt.minor, debt.currency)}`));
      }
    }
    if (debts.length > shown.length)
      list.push(line(fillDebtsAfter(c.rest, { n: ltrIsolate(String(debts.length - shown.length)) })));
    parts.push(list.join("\n"));
    const totals = knownTotals(letter).map(({ currency, minor }) =>
      line(fillDebtsAfter(c.total, { amount: money(minor, currency) })),
    );
    if (totals.length) parts.push(totals.join("\n"));
  } else parts.push(line(fillDebtsAfter(c.mineNone, { date })));
  if (letter.words) parts.push(letter.words);
  parts.push(line(c.notWill));
  if (letter.from) parts.push(line(name(letter.from)));
  return parts.join("\n\n");
}

/** Only the app's own address. The website's would leave the list in a browser.
 * Without a number WhatsApp asks who it is for. */
export function debtsAfterLink(phone: string, text: string): string {
  const to = phone.replace(/\D/g, "");
  return `whatsapp://send?${to ? `phone=${to}&` : ""}text=${encodeURIComponent(text)}`;
}

const esc = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

/** Black on white for any printer. Rows are never cut in two by a new page. */
export function debtsAfterHtml(
  letter: DebtsAfterLetter,
  since: ReadonlyMap<Debt, string>,
  { fontCss, margin }: { fontCss: string; margin: string },
): string {
  const { locale, debts } = letter;
  const c = debtsAfterCopy[locale];
  const rtl = locale !== "en";
  const own = (text: string) => `<bdi>${esc(oneLine(text))}</bdi>`;
  const ltr = (text: string) => `<bdi dir="ltr" class="keep">${esc(text)}</bdi>`;
  const money = (minor: number, code: string) =>
    `${ltr(formatMinorAmount(minor))} <span class="unit">${esc(moneyName(code, locale))}</span>`;
  const fact = (label: string, value: string) =>
    `<div class="fact"><span>${esc(label)}</span><strong>${value}</strong></div>`;
  const groups = debtGroups(debts);
  const table = (rows: readonly Debt[]) => `<table>
<thead><tr><th>${esc(c.name)}</th><th>${esc(c.amount)}</th><th>${esc(c.since)}</th></tr></thead>
<tbody>${rows
    .map(
      (debt) => `<tr><td><strong>${own(debt.name)}</strong>${
        debt.phone ? `<div class="phone">${ltr(debt.phone)}</div>` : ""
      }</td><td><strong>${money(debt.minor, debt.currency)}</strong></td><td>${own(
        since.get(debt) ?? "",
      )}</td></tr>`,
    )
    .join("")}</tbody></table>`;

  return `<!DOCTYPE html>
<html dir="${rtl ? "rtl" : "ltr"}" lang="${locale}"><head><meta charset="utf-8">
<title>${esc(c.title)}</title><style>
${fontCss}
@page{size:A4;margin:${margin}}
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:'Vazirmatn','Segoe UI',-apple-system,sans-serif;color:#000;background:#fff;font-size:15px;line-height:1.6;overflow-wrap:anywhere}
h1{font-size:25px;line-height:1.4}
h2{font-size:18px;margin:24px 0 8px;break-after:avoid}
h3{font-size:15px;margin:16px 0 4px;break-after:avoid}
.please{font-size:18px;margin-top:12px}
.facts{margin-top:18px;border-top:1px solid #000;border-bottom:1px solid #000;padding:10px 0}
.fact{display:flex;gap:12px;padding:3px 0}
.fact span{flex:0 0 90px}
table{width:100%;border-collapse:collapse}
thead{display:table-header-group}
tr{break-inside:avoid}
th{text-align:start;font-size:13px;border-bottom:1px solid #000;padding:6px 0}
td{border-bottom:1px solid #999;padding:8px 0;vertical-align:top}
th+th,td+td{padding-inline-start:14px}
th:nth-child(2),td:nth-child(2){width:36%}
th:nth-child(3),td:nth-child(3){width:24%}
.phone{font-size:13px}
.keep{white-space:nowrap}
.totals{margin-top:12px;font-size:18px;break-inside:avoid}
.missing{margin-bottom:8px;break-after:avoid}
.words{white-space:pre-wrap}
.sign{margin-top:44px;break-inside:avoid}
.sign div{width:60%;border-bottom:1px solid #000;height:44px}
.last{margin-top:26px;font-size:13px}
</style></head><body>
<h1>${esc(c.title)}</h1>
<p class="please">${esc(c.please)}</p>
<div class="facts">
${letter.from ? fact(c.from, own(letter.from)) : ""}
${fact(c.to, own(letter.to.name) + (letter.to.phone ? ` ${ltr(letter.to.phone)}` : ""))}
${fact(c.date, own(letter.date))}
</div>
<h2>${esc(c.debts)}</h2>
${letter.waiting ? `<p class="missing">${esc(c.missing)}</p>` : ""}
${
  debts.length
    ? groups
        .map(
          (group) =>
            (groups.length > 1 ? `<h3>${own(group.vaultName)}</h3>` : "") + table(group.debts),
        )
        .join("") +
      `<div class="totals">${knownTotals(letter)
        .map(({ currency, minor }) => `<div>${esc(c.totals)}: <strong>${money(minor, currency)}</strong></div>`)
        .join("")}</div>`
    : letter.waiting
      ? ""
      : `<p>${esc(c.mineNone).replace("{date}", own(letter.date))}</p>`
}
${letter.words ? `<h2>${esc(c.myWords)}</h2><p class="words" dir="auto">${esc(letter.words)}</p>` : ""}
<div class="sign">${esc(c.signature)}<div></div></div>
<p class="last">${esc(c.notWill)}</p>
</body></html>`;
}
