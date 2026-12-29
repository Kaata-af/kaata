import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider, type Lang } from "../../lib/i18n";
import { billBookCopy, calculateBill, type Product } from "../../lib/mobile-domain";
import { addAmount, emptySale, saleTotals } from "../../lib/mobile-sale";
import { catalogCopy, stockCopy } from "../../lib/mobile-stock";
import type { InventorySeat } from "../../lib/web-inventory-access";
import type { WebLedger } from "../../lib/web-ledger";
import {
  addToSale,
  changeSaleCurrency,
  nameLine,
  prepareSale,
  saleParts,
  sellTyped,
  typeRate,
  type WebSale,
} from "./stock-sale";
import { sellTypedText, stockWebCopy } from "./stock-web-copy";
import { StockBill } from "./StockBill";
import { InventoryBookSeat } from "./use-inventory";
import type { Sale } from "./use-sale";
import { WebProAccess } from "./WebPro";

const languages: Lang[] = ["en", "fa", "ps"];
const currencies = ["AFN", "USD"];
const id = () => crypto.randomUUID();
const product = (name: string, more: Partial<Product> = {}): Product => ({
  id: id(),
  mutation_id: id(),
  revision: 1,
  kind: "product",
  name,
  currency: "AFN",
  price_minor: 65_000,
  cost_minor: 50_000,
  sku: "",
  category: "",
  unit: "bag",
  opening_milli: 3_000,
  on_hand_milli: 3_000,
  low_milli: 0,
  archived: false,
  status: "saved",
  ...more,
});
const tray = { id: id(), name: "tray", factor: 30 };
const eggs = product("Eggs", {
  unit: "carton",
  price_minor: 180_000,
  sizes: [{ id: id(), name: "piece", factor: 1 }, tray, { id: id(), name: "carton", factor: 180 }],
});
const flour = product("Flour");
const charger = product("Charger", { currency: "USD", price_minor: 1_200, unit: "piece" });
const products = [eggs, flour, charger];

function bill(...items: [Product, string?, string?][]): WebSale {
  return items.reduce<WebSale>((sale, [item, size, quantity = "1"]) => {
    const next = addToSale(sale, item, size, quantity, currencies);
    assert.ok("sale" in next);
    return next.sale;
  }, emptySale());
}
const nothing = () => undefined;
function sale(of: WebSale, more: Partial<Sale> = {}): Sale {
  const parts = saleParts(of, currencies);
  const split = !!of.splitPayment && parts.length > 1;
  return {
    sale: of,
    priced: of,
    split,
    canSplit: parts.length > 1,
    bills: (split ? parts : [of]).map((part) => ({
      bill: part,
      ...calculateBill(part),
      totalMinor: saleTotals(part).totalMinor,
    })),
    currencies,
    people: [],
    ratesOn: false,
    pending: null,
    receipt: undefined,
    replaced: false,
    saving: undefined,
    problem: undefined,
    setProblem: nothing,
    unavailable: undefined,
    last: undefined,
    changedPrices: [],
    update: nothing,
    set: nothing,
    restore: nothing,
    done: nothing,
    check: () => true,
    save: async () => undefined,
    again: async () => undefined,
    ...more,
  };
}
const ledger = { vault_id: id(), people: [], permissions: [] } as unknown as WebLedger;
const show = (
  lang: Lang,
  of: Sale,
  listed: readonly Product[] = products,
  seat: InventorySeat = "manage",
) =>
  renderToStaticMarkup(
    <I18nProvider initial={lang}>
      <WebProAccess.Provider value="active">
        <InventoryBookSeat.Provider value={seat}>
          <StockBill
            sale={of}
            ledger={ledger}
            products={listed}
            canWrite
            canAddCustomer={false}
            empty={<p>nothing yet</p>}
            onAmount={nothing}
            onEmptied={nothing}
            onRefreshLedger={async () => undefined}
          />
        </InventoryBookSeat.Provider>
      </WebProAccess.Provider>
    </I18nProvider>,
  );
const read = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/[\u2066-\u2069\u200e\u200f]/g, "")
    .replaceAll("&#x27;", "'")
    .replace(/[\s\u00a0]+/g, " ")
    .trim();

test("the bill has its lines, its total and one button for each way of paying", () => {
  const html = show("en", sale(bill([eggs, tray.id, "2"], [flour])));
  const text = read(html);
  assert.match(text, /^Bill 2 items/);
  assert.match(text, /Eggs 600 .*tray/);
  assert.match(text, /Flour 650 .*bag/);
  assert.match(text, /Total 1,250 AFN Cash received .*On account Paid online/);
  assert.match(html, /aria-keyshortcuts="Control\+Enter"/);
});

test("the digits are English in every language, and no word is missing", () => {
  const all = { ...bill([eggs, tray.id, "9999"], [flour], [charger]), discount: "10" };
  for (const lang of languages) {
    const text = read(show(lang, sale(all)));
    assert.doesNotMatch(text, /[۰-۹٠-٩]|undefined/, lang);
    for (const word of ["cashTaken", "onAccount", "onlineTaken", "emptyBill"] as const)
      assert.ok(text.includes(stockCopy[lang][word]), `${lang} ${word}`);
    for (const said of Object.values(stockWebCopy[lang])) assert.doesNotMatch(said, /[۰-۹٠-٩]/);
  }
});

test("a line says when the shop has less, and when its product is gone", () => {
  assert.match(read(show("en", sale(bill([flour, undefined, "5"])))), /Only 3 bags left/);
  assert.doesNotMatch(read(show("en", sale(bill([flour, undefined, "3"])))), /Only/);
  const { removeLine } = stockCopy.en;
  const without = [eggs, { ...flour, archived: true }];
  assert.ok(read(show("en", sale(bill([flour])), without)).includes(removeLine));
  assert.ok(!read(show("en", sale(bill([flour])))).includes(removeLine));
});

test("a product in another currency asks for its price and offers both payments", () => {
  const mixed = bill([flour], [charger]);
  const one = read(show("en", sale(mixed)));
  assert.match(one, /Price in your list: 12 USD/);
  assert.match(one, /Total —/);
  assert.match(
    read(show("en", sale({ ...mixed, splitPayment: true }))),
    /Total 650 AFN Total 12 USD/,
  );
  // An ordinary bill has no such question.
  assert.ok(!show("en", sale(bill([flour]))).includes("pos-split"));
});

test("a rate can always be written, and is never written by Kaata when rates are off", () => {
  const mixed = bill([flour], [charger]);
  const field = (of: WebSale) => {
    const html = show("en", sale(of));
    assert.equal(html.match(/class="rate-field"/g)?.length, 1);
    assert.ok(!html.includes("rate-suggestion"));
    return /class="rate-field"[\s\S]*?<input[^>]* value="([^"]*)"/.exec(html)?.[1];
  };
  assert.equal(field(mixed), "");
  assert.equal(field(typeRate(mixed, "USD", "70")), "70");
  // Where every product is paid in its own currency, nothing has to be converted.
  const split = show("en", sale({ ...mixed, splitPayment: true }));
  assert.ok(!split.includes("rate-field"));
  assert.ok(!show("en", sale(bill([flour]))).includes("rate-field"));
});

test("an amount without a product has a place for its name, and only then for its cost", () => {
  const { sale: amount } = addAmount(emptySale(), "Amount", "AFN");
  const html = show("en", sale(amount));
  assert.match(html, /class="bill-line-name"/);
  assert.ok(html.includes(`placeholder="${stockCopy.en.lineName}"`));
  assert.doesNotMatch(html, /pos-line-cost/);
  assert.match(show("en", sale(nameLine(amount, amount.items[0].key, "Repair", "en"))), /pos-line-cost/);
});

test("a typed item names its price and can be removed at any quantity", () => {
  const next = sellTyped(bill([flour]), "Tomato paste", "300", currencies, "en");
  assert.ok("sale" in next);
  for (const lang of languages) {
    const [product, typed] = show(lang, sale(next.sale)).match(/<li data-line.*?<\/li>/gs)!;
    assert.match(typed, /bill-line-remove/);
    assert.ok(read(typed).includes(` ${stockCopy[lang].price} `), read(typed));
    assert.doesNotMatch(product, /bill-line-remove|pos-line-word/);
  }
});

test("a typed item can have a buying price, only for people who may see costs", () => {
  const next = sellTyped(bill([flour]), "Tomato paste", "300", currencies, "en");
  assert.ok("sale" in next);
  const priced = (cost?: string): WebSale => ({
    ...next.sale,
    items: next.sale.items.map((line) =>
      line.key === next.key ? { ...line, price: "11", cost, costCurrency: "AFN" } : line,
    ),
  });
  const cost = (html: string): string[] =>
    html.match(/<label class="pos-line-cost">.*?<\/label>/gs) ?? [];
  for (const lang of languages) {
    // One field, for the typed line. The product has its own purchase cost.
    const [field, ...more] = cost(show(lang, sale(priced("10"))));
    assert.equal(more.length, 0);
    assert.match(field, /value="10"/);
    assert.doesNotMatch(field, /aria-invalid/);
    const text = read(field);
    assert.ok(text.startsWith(stockCopy[lang].purchaseCost), text);
    assert.ok(text.includes(billBookCopy[lang].costHint), text);
    assert.doesNotMatch(cost(show(lang, sale(priced())))[0], /aria-invalid/);

    const [wrong] = cost(show(lang, sale(priced("10.555"))));
    assert.match(wrong, /aria-invalid="true"/);
    assert.ok(read(wrong).includes(catalogCopy[lang].invalidPrice));
  }
  const hidden = show("en", sale(priced("10")), products, "hidden");
  assert.equal(cost(hidden).length, 0);
  assert.doesNotMatch(hidden, /Purchase cost|value="10"/);

  // In another currency the cost stays what was paid, and the rate says what it is for.
  const dollars = show("en", sale(changeSaleCurrency(priced("10"), "USD")));
  assert.match(read(cost(dollars)[0]), /AFN/);
  const only = { ...changeSaleCurrency(priced("10"), "USD") };
  only.items = only.items.filter((line) => !line.productId);
  assert.ok(read(show("en", sale(only))).includes(catalogCopy.en.rateCost));
  const converted = sale(typeRate(only, "AFN", "70"));
  assert.match(read(cost(show("en", converted))[0]), /0\.14 USD/);
  assert.doesNotMatch(read(show("en", converted, products, "hidden")), /0\.14 USD/);
});

test("the offer names exactly what was typed", () => {
  for (const lang of languages) {
    const said = sellTypedText(lang, "$& {name} پیاله");
    if (lang !== "en") {
      assert.match(sellTypedText(lang, "Tea"), /\p{Script=Arabic}/u);
      assert.match(billBookCopy[lang].costHint, /\p{Script=Arabic}/u);
    }
    assert.ok(said.replace(/[\u2066-\u2069\u200e\u200f]/g, "").includes("$& {name} پیاله"), said);
    assert.notEqual(sellTypedText(lang, "a"), sellTypedText(lang, "b"));
  }
});

test("an empty, an unconfirmed and a finished sale each have their own page", () => {
  assert.equal(read(show("en", sale(emptySale()))), "Bill nothing yet");
  const ready = prepareSale(
    bill([flour]),
    "2026-12-28",
    { how: "cash" },
    {
      products,
      currencies,
      people: [],
      lang: "en",
    },
  );
  assert.ok("changes" in ready);
  const waiting = read(show("en", sale(emptySale(), { pending: ready.changes })));
  assert.match(waiting, /650 AFN .*Check sale$/);
  assert.ok(!waiting.includes("Cash received"));
  const rows = ready.changes.map(
    (change) => ({ ...change, revision: 1, status: "saved" }) as never,
  );
  const done = read(show("en", sale(emptySale(), { receipt: rows })));
  assert.match(done, /^Sale saved .*Flour.*650 AFN.*New sale$/);
});
