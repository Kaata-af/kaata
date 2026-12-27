import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../../lib/i18n";
import { BalanceOverview } from "./BalanceOverview";
import { workspaceCopy } from "./copy";
import type { CurrencyTotal } from "./model";
import { squares } from "./PaperWave";

function render(totals: CurrencyTotal[], lang: keyof typeof workspaceCopy = "en") {
  return renderToStaticMarkup(
    <I18nProvider>
      <BalanceOverview totals={totals} copy={workspaceCopy[lang]} />
    </I18nProvider>,
  );
}

function text(html: string) {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

test("the net keeps both outstanding totals and uses exact minor units", () => {
  const html = render([
    { currency: "AFN", collect: 9_007_199_254_740_993n, pay: 9_007_199_254_740_992n },
  ]);
  assert.equal(
    text(html),
    "People owe you 90,071,992,547,409.93 AFN You owe people 90,071,992,547,409.92 AFN Net to collect 0.01 AFN",
  );
  assert.match(html, /balance-overview-net money-paper" data-side="collect"/);
  assert.ok(!html.includes("currency-"), "one currency needs no strip and no sheet");
  assert.equal(render([]), "");
});

test("equal amounts show zero without implying that all customers have settled", () => {
  const html = render([{ currency: "USD", collect: 2300n, pay: 2300n }]);
  assert.equal(text(html), "People owe you 23 USD You owe people 23 USD Net balance 0 USD");
  assert.match(html, /balance-overview-net money-paper" data-side="even"/);
});

test("every currency and metal is in the strip and the sheet with its own net", () => {
  const html = render([
    { currency: "AFN", collect: 100n, pay: 345n },
    { currency: "AUM", collect: 2000n, pay: 100n },
    { currency: "USD", collect: 0n, pay: 500n },
  ]);
  const strip = text(html.slice(0, html.indexOf('role="tabpanel"')));
  assert.match(strip, /AFN Net to pay −2.45 .*mg gold Net to collect \+19 .*USD Net to pay −5/);
  assert.equal(html.match(/role="tab"/g)?.length, 3);
  // Gold has its stamp, in the strip and in the sheet, and never as text.
  assert.equal(html.match(/data-metal="gold"/g)?.length, 2);
  assert.match(html, /role="tab"[^>]*aria-selected="true"[^>]*title="Afghan Afghani"/);
  const sheet = html.slice(html.indexOf('class="currency-sheet"'));
  assert.match(sheet, /^class="currency-sheet"[^>]*data-open="false" inert=""/);
  assert.match(
    text(sheet),
    /mg gold Gold in milligrams People owe you 20 You owe people 1 Net to collect 19 .*USD US Dollar People owe you 0 You owe people 5 Net to pay 5/,
  );
});

test("Dari and Pashto keep the amount and currency together in reading order", () => {
  const totals = [{ currency: "AFN", collect: 0n, pay: 123400n }];
  for (const lang of ["fa", "ps"] as const) {
    const html = render(totals, lang);
    assert.ok(text(html).endsWith(workspaceCopy[lang].netPay + " 1,234 AFN"));
    assert.match(html, /<div class="balance-overview-value" dir="ltr"><strong /);
  }
});

test("a card sizes its amount by the digits, and long ones change the sheet for phones", () => {
  const sizes = (html: string) => [...html.matchAll(/--wide:([\d.]+)/g)].map(([, wide]) => +wide);
  const usd = { currency: "USD", collect: 5_00n, pay: 0n };
  const short = render([{ currency: "IRR", collect: 125_000_000_00n, pay: 1_234_00n }, usd]);
  assert.deepEqual(sizes(short), [10, 4.5, 10], "a comma or point takes half a digit");
  assert.doesNotMatch(short, /data-long/);
  const long = render([{ currency: "IRR", collect: 1_213_407_092_00n, pay: 0n }, usd]);
  assert.deepEqual(sizes(long), [11.5, 1, 11.5]);
  assert.match(long, /class="currency-sheet-card" data-long="true"/);
});

test("the same squares of the graph paper light up for a currency every time", () => {
  assert.deepEqual(squares("USD", 30, 7), squares("USD", 30, 7));
  assert.notDeepEqual(squares("USD", 30, 7), squares("AFN", 30, 7));
  const lit = squares("USD", 30, 7).flatMap(({ rest }, index) => (rest ? [index % 30] : []));
  assert.ok(lit.length > 0 && lit.every((column) => column > 30 / 2), "clear of the words");
});
