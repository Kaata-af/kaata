import assert from "node:assert/strict";
import { test } from "node:test";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider, type Lang } from "../../lib/i18n";
import type { Transaction } from "../../lib/web-transactions";
import { SaleSummary } from "./SaleSummary";

function sale(currency: string, name: string, amount: number) {
  return {
    id: currency,
    mutation_id: currency,
    kind: "sale",
    date: "2026-12-26",
    revision: 1,
    deleted: false,
    amount_minor: amount,
    currency,
    category: "",
    note: "",
    bill: {
      number: "25",
      checkout_id: "2f5453a9-95b1-49a7-bcd8-309d863688b4",
      checkout_size: 2,
      customer: "",
      items: [{ name, qty_milli: 1000, unit_minor: amount }],
      paid_minor: amount,
      discount_minor: 0,
    },
  } satisfies Transaction;
}

const afn = sale("AFN", "Rice", 200_00);
const usd = sale("USD", "Oil", 5_50);

function render(props: ComponentProps<typeof SaleSummary>, lang: Lang = "en") {
  return renderToStaticMarkup(
    <I18nProvider initial={lang}>
      <SaleSummary {...props} />
    </I18nProvider>,
  );
}

test("one bill shows its items, totals, and payments in separate currencies", () => {
  const html = render({ sale: usd, relatedSales: [usd, afn, afn] });
  assert.equal(html.match(/#25/g)?.length, 1);
  const parts = html.match(/<section[^>]*>.*?<\/section>/g) ?? [];
  assert.equal(parts.length, 2);
  assert.match(parts[0], /<h3>.*?AFN.*?<\/h3>.*?Rice.*?Total.*?200 AFN.*?Paid.*?200 AFN/);
  assert.match(parts[1], /<h3>.*?USD.*?<\/h3>.*?Oil.*?Total.*?5\.50 USD.*?Paid.*?5\.50 USD/);
  assert.doesNotMatch(html, /205\.50|unavailable/);
});

test("missing currency sections stay visible as an incomplete bill", () => {
  const legacy = sale("PKR", "Tea", 230_00);
  const html = render({
    sale: afn,
    relatedSales: [
      { ...usd, deleted: true },
      { ...legacy, bill: { ...legacy.bill, checkout_id: undefined, checkout_size: undefined } },
    ],
  });
  assert.match(html, /Rice/);
  assert.match(html, /The full bill is unavailable/);
  assert.doesNotMatch(html, /Oil|Tea|USD|PKR/);
});

test("a sync deletion of the selected part leaves only the other active currencies", () => {
  const html = render({ sale: { ...usd, deleted: true }, relatedSales: [afn] });
  assert.match(html, /Rice.*?The full bill is unavailable/);
  assert.doesNotMatch(html, /Oil|USD/);
});

test("the delete confirmation shows the selected currency and omits the other parts", () => {
  const html = render({ sale: usd, relatedSales: [afn], currencyOnly: true });
  assert.match(html, /Oil.*?5\.50 USD/);
  assert.doesNotMatch(html, /Rice|AFN|unavailable/);
});

test("if a currency's transaction date was edited, the receipt dates the separate parts", () => {
  const html = render({ sale: { ...usd, date: "2026-12-27" }, relatedSales: [afn] });
  assert.match(html, /#25.*?<time dateTime="2026-12-27"/);
  assert.match(html, /<h3>.*?AFN.*?<time dateTime="2026-12-26".*?<\/h3>/);
  assert.match(html, /<h3>.*?USD.*?<time dateTime="2026-12-27".*?<\/h3>/);
});

test("a single-currency credit bill keeps its paid amount and balance due", () => {
  const single = {
    ...afn,
    bill: { ...afn.bill, checkout_id: undefined, checkout_size: undefined, paid_minor: 125_00 },
  };
  const html = render({ sale: single, relatedSales: [usd] });
  assert.match(html, /Rice.*?Total.*?200 AFN.*?Paid.*?125 AFN.*?Amount due.*?75 AFN/);
  assert.doesNotMatch(html, /sale-summary-currency|Oil|USD|unavailable/);
});

test("receipt quotes only the saved rates once each, including in RTL", () => {
  const line = afn.bill.items[0];
  const items = ["USD:1/64.50", "USD:1/64.50", "PKR:1/0.236"].map((price_quote) =>
    ({ ...line, price_quote }));
  const sale = { ...afn, bill: { ...afn.bill, items } };
  const html = render({ sale, currencyOnly: true }, "fa");
  assert.equal(html.split('<bdi dir="ltr">1 USD = 64.50 AFN</bdi>').length, 2);
  assert.match(html, /1,000 PKR = 236\.00 AFN/);
  assert.doesNotMatch(render({ sale: afn, currencyOnly: true }), / = /);
});

test("handwritten buying price is absent from the printable web receipt", () => {
  const items = [{ ...afn.bill.items[0], unit_cost_minor: 987654321 }];
  const html = render({ sale: { ...afn, bill: { ...afn.bill, items } }, currencyOnly: true });
  assert.match(html, /Rice/);
  assert.doesNotMatch(html, /unit_cost_minor|987654321|9,?876,?543\.21/);
});
