import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { BalanceOverview } from "./BalanceOverview";
import { workspaceCopy } from "./copy";
import type { CurrencyTotal } from "./model";

function render(totals: CurrencyTotal[], lang: keyof typeof workspaceCopy = "en") {
  return renderToStaticMarkup(<BalanceOverview totals={totals} copy={workspaceCopy[lang]} />);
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
  assert.match(html, /balance-overview-net" data-side="collect"/);
  assert.ok(!html.includes("<details"));
  assert.equal(render([]), "");
});

test("equal amounts show zero without implying that all customers have settled", () => {
  const html = render([{ currency: "USD", collect: 2300n, pay: 2300n }]);
  assert.equal(text(html), "People owe you 23 USD You owe people 23 USD Net balance 0 USD");
  assert.match(html, /balance-overview-net" data-side="even"/);
});

test("each currency and metal gets its own net with an accessible direction", () => {
  const html = render([
    { currency: "AFN", collect: 100n, pay: 345n },
    { currency: "AUM", collect: 2000n, pay: 100n },
    { currency: "USD", collect: 0n, pay: 500n },
  ]);
  assert.match(text(html), /Net to pay 2.45 AFN Other currencies/);
  assert.match(text(html), /Au mg 20 1 Net to collect 19 USD 0 5 Net to pay 5$/);
  assert.match(html, /balance-overview-net" data-side="pay"/);
});

test("Dari and Pashto keep the amount and currency together in reading order", () => {
  const totals = [{ currency: "AFN", collect: 0n, pay: 123400n }];
  for (const lang of ["fa", "ps"] as const) {
    const html = render(totals, lang);
    assert.ok(text(html).endsWith(workspaceCopy[lang].netPay + " 1,234 AFN"));
    assert.match(html, /<bdi dir="ltr"><strong>1,234<\/strong> AFN<\/bdi>/);
  }
});
