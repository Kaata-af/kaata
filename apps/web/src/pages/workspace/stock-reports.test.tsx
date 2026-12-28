import assert from "node:assert/strict";
import { test } from "node:test";
import { isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { ToastProvider } from "../../components/Toast";
import { I18nProvider, type Lang } from "../../lib/i18n";
import { inventoryView, type InventoryRecord } from "../../lib/mobile-domain";
import { inventoryReportCopy, stockCopy } from "../../lib/mobile-stock";
import type { WebLedger } from "../../lib/web-ledger";
import type { Transaction } from "../../lib/web-transactions";
import { stockWebCopy } from "./stock-web-copy";
import { MissingCost, StockReports, Value } from "./StockReports";

const languages: Lang[] = ["en", "fa", "ps"];
const id = () => crypto.randomUUID();
type Goods = InventoryRecord & { kind: "product" };
const row = (name: string, more: Partial<Goods> = {}): Goods => ({
  kind: "product",
  id: id(),
  revision: 1,
  mutation_id: id(),
  name,
  sku: "",
  category: "",
  unit: "piece",
  currency: "AFN",
  price_minor: 5000,
  cost_minor: 3000,
  opening_milli: 10000,
  low_milli: 0,
  archived: false,
  ...more,
});
const piece = id();
// 2 cartons and 3 pieces, at 720 a carton of 24.
const juice = row("Juice", {
  sku: "J-1",
  unit: "carton",
  price_minor: 90000,
  cost_minor: 72000,
  opening_milli: 2125,
  sizes: [
    { id: piece, name: "piece", factor: 1, price_minor: 4000 },
    { id: id(), name: "carton", factor: 24 },
  ],
});
const rice = row("Rice", { cost_minor: 200000 });
const phone = row("Phone", { currency: "USD", cost_minor: 9900000, opening_milli: 1000 });
const tea = row("Tea", { cost_minor: 0 });
const soap = row("Soap", { opening_milli: 0 });
const gone = row("Old radio", { archived: true, cost_minor: 70000000 });
const less: InventoryRecord = {
  kind: "adjustment",
  id: id(),
  revision: 1,
  mutation_id: id(),
  product_id: soap.id,
  delta_milli: -6000,
  note: "Sold",
  date: "2026-12-20",
};
const purchase = {
  id: id(),
  revision: 1,
  mutation_id: id(),
  kind: "purchase",
  currency: "AFN",
  amount_minor: 6000,
  date: "2026-12-24",
  category: "",
  note: "",
  payment_method: "cash",
  deleted: false,
  stock: [
    {
      product_id: juice.id,
      qty_milli: 2000,
      unit_minor: 3000,
      size_id: piece,
      size: "piece",
      size_factor: 1,
    },
  ],
} as unknown as Transaction;
const { products, movements } = inventoryView(
  [juice, tea, phone, rice, soap, gone, less].map((record) => ({
    ...record,
    status: "saved" as const,
  })),
  [{ ...purchase, status: "saved" }] as never,
);
const ledger = { name: "Sample Shop", default_entry_currency: "AFN" } as WebLedger;

/** What somebody reads there, without the marks that only steer the direction. */
const read = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/[\u2066-\u2069\u200e\u200f]/g, "")
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replace(/[\s\u00a0]+/g, " ")
    .trim();
function page(lang: Lang, more: Partial<ComponentProps<typeof StockReports>> = {}) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <I18nProvider initial={lang}>
        <ToastProvider>
          <StockReports
            kind="value"
            kinds={["value", "prices", "in", "out"]}
            onKind={() => undefined}
            {...{ ledger, products, movements }}
            photo={() => null}
            onShown={() => undefined}
            onClose={() => undefined}
            {...more}
          />
        </ToastProvider>
      </I18nProvider>
    </MemoryRouter>,
  );
}
const write = { onCost: async () => undefined, onCorrect: () => undefined };

test("the value page says what the stock cost, and what is missing from that", () => {
  for (const lang of languages) {
    const c = stockCopy[lang];
    const html = page(lang, write);
    const text = read(html);
    // 2 cartons and 5 pieces for 1,590 and the rice for 20,000. The dollars stand alone.
    assert.ok(text.includes(`${c.stockCost} 21,590 AFN 99,000 USD`), text);
    assert.ok(text.includes(`${c.noCostTitle} 1 ${stockWebCopy[lang].costHere} Tea`), text);
    assert.ok(text.includes(`${c.belowZero} 1 ${stockWebCopy[lang].countHere} Soap`), text);
    assert.ok(!text.includes("Old radio"));
    // English digits only, in every language. Dates are not on this page.
    assert.doesNotMatch(text, /[۰-۹٠-٩]/);
    assert.equal(html.match(/<input(?=[^>]*inputMode="decimal")/gi)?.length, 1);
  }
});

test("what holds the most money stands first, each currency for itself", () => {
  const table = page("en").match(/<tbody>.*<\/tfoot>/s)![0];
  const text = read(table);
  assert.match(text, /^Rice .*20,000 AFN Juice .*1,590 AFN Phone .*99,000 USD Total/);
  assert.ok(text.endsWith("Total 21,590 AFN Total 99,000 USD"), text);
  assert.ok(text.includes("2 cartons, 5 pieces 720 per carton"), text);
  // Without a second currency its name isn't repeated in every row.
  const one = read(page("en", { products: products.filter(({ currency }) => currency === "AFN") }));
  assert.ok(one.includes("20,000 Juice"), one);
});

test("two products with the same name are told apart by their codes", () => {
  const twins = ["T-1", "T-2"].map((sku) => row("Tea", { sku, cost_minor: 0 }));
  const { products } = inventoryView(
    twins.map((record) => ({ ...record, status: "saved" as const })),
    [] as never,
  );
  const html = page("en", { products, ...write });
  assert.match(read(html), /Tea T-1 10 pieces .*Tea T-2 10 pieces/);
  for (const { sku } of twins) assert.ok(html.includes(`aria-label="Purchase cost · Tea, ${sku}"`));
});

test("a cost that was typed before the product changed is asked for again", () => {
  const [before] = products.filter(({ name }) => name === "Tea");
  const changed = { ...before, currency: "USD", mutation_id: id() };
  /** Types 30, and presses Save once `later` stands there. */
  function save(later: typeof before) {
    const sent: [string, number][] = [];
    let page: ReactNode;
    let step = 0;
    const find = (
      node: ReactNode,
      type: string,
    ): ReactElement<Record<string, never>> | undefined => {
      if (Array.isArray(node)) return node.map((child) => find(child, type)).find(Boolean);
      if (!isValidElement<{ children?: ReactNode }>(node)) return;
      return node.type === type ? (node as never) : find(node.props.children, type);
    };
    const call = (type: string, name: string, event: object) =>
      (find(page, type)!.props[name] as (event: object) => void)(event);
    function Probe() {
      page = MissingCost({
        product: step ? later : before,
        onSave: async (of, minor) => void sent.push([of.currency, minor]),
      });
      step += 1;
      if (step === 1) call("input", "onChange", { currentTarget: { value: "30" } });
      if (step === 2) call("form", "onSubmit", { preventDefault: () => undefined });
      return page;
    }
    const html = renderToStaticMarkup(
      <I18nProvider initial="en">
        <ToastProvider>
          <Probe />
        </ToastProvider>
      </I18nProvider>,
    );
    return { sent, html };
  }
  assert.deepEqual(save(before).sent, [[before.currency, 3_000]]);
  const { sent, html } = save(changed);
  assert.deepEqual(sent, []);
  assert.match(read(html), /changed since you opened it/);
  assert.match(html, /<input[^>]* value=""/);
});

test("the sum above follows the search like the table below it", () => {
  const props = { ledger, products, photo: () => null, onShown: () => undefined };
  const text = read(
    renderToStaticMarkup(
      <I18nProvider initial="en">
        <Value {...props} query="Rice" />
      </I18nProvider>,
    ),
  );
  assert.ok(
    text.startsWith(`${stockCopy.en.stockCost} 20,000 AFN ${stockCopy.en.inTotal} 1`),
    text,
  );
});

test("who may not change products only reads what is missing", () => {
  const html = page("en");
  const text = read(html);
  assert.doesNotMatch(html, /inputMode="decimal"/i);
  assert.ok(!text.includes("Correct stock"));
  assert.equal(text.split(stockCopy.en.noCostOnly).length, 3);
  assert.ok(!text.includes("Kaata Gold"));
  assert.ok(read(page("en", { needsGold: true })).includes("Kaata Gold"));
});

test("without any purchase cost it says what to do instead of a sum", () => {
  const text = read(
    page("en", { products: products.filter(({ name }) => name === "Tea"), ...write }),
  );
  assert.ok(text.includes(stockCopy.en.valueNone), text);
  assert.ok(!text.includes(stockCopy.en.inTotal));
});

test("the price list for customers never shows what something cost", () => {
  for (const lang of languages) {
    const html = page(lang, { kind: "prices" });
    const text = read(html);
    assert.ok(text.includes("Juice J-1 piece 40 AFN Juice J-1 carton 900 AFN"), text);
    assert.doesNotMatch(text, /720|2,000|99,000|Old radio/);
    // The file with the costs belongs to the value page.
    assert.ok(!text.includes("CSV"));
    assert.ok(read(page(lang)).includes("CSV"));
  }
});

test("stock in and stock out show every change with the price that was written then", () => {
  const came = read(page("en", { kind: "in" }));
  assert.ok(came.includes("Juice / J-1 24 Dec 2026 Purchase 2 pieces 30 AFN 60 AFN"), came);
  assert.ok(came.includes("Total 60 AFN"), came);
  const went = read(page("en", { kind: "out" }));
  assert.ok(went.includes("Soap 20 Dec 2026 Stock correction 6 pieces — —"), went);
  assert.ok(went.includes(inventoryReportCopy.en.unpriced));
  const none = read(page("en", { kind: "in", movements: [] }));
  assert.ok(none.includes(inventoryReportCopy.en.noMovement));
  assert.match(page("en", { kind: "in", movements: [] }), /disabled=""[^>]*>.{0,900}?Print/s);
});

test("a long list starts with fifty, and the total still counts them all", () => {
  const many = Array.from({ length: 70 }, (_, n) => ({
    ...products.find(({ name }) => name === "Rice")!,
    id: id(),
    name: `Rice ${n + 1}`,
  }));
  const text = read(page("en", { products: many }));
  assert.ok(text.includes("Showing 50 of 70"), text);
  assert.ok(text.includes("Total 1,400,000 AFN"), text);
});
