import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider, type Lang } from "../../lib/i18n";
import {
  inventoryView,
  type InventoryRecord,
  type Movement,
  type Product,
} from "../../lib/mobile-domain";
import { productRights, stockCopy } from "../../lib/mobile-stock";
import { workspaceCopy } from "./copy";
import { inventoryCopy } from "./inventory-copy";
import { posCopy } from "./inventory-pos-copy";
import { StockGoods } from "./StockGoods";
import { Stepper } from "./StockParts";
import { StockProduct } from "./StockProduct";
import { waysToSell, WideRow } from "./StockSell";
import { tallyMediaCopy } from "./tally-media-copy";
import { tallyWords } from "./tally-words";
import { goldLocks, noTradeReason } from "./use-stock";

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
// A carton of six trays, a tray of 30 eggs: 2 cartons and 3 trays are left.
const eggs = row("Eggs", {
  sku: "EGG-1",
  unit: "carton",
  price_minor: 180000,
  cost_minor: 162000,
  opening_milli: 2500,
  low_milli: 1000,
  sizes: [
    { id: id(), name: "piece", factor: 1, price_minor: 1100 },
    { id: id(), name: "tray", factor: 30 },
    { id: id(), name: "carton", factor: 180 },
  ],
});
const soap = row("Soap", { opening_milli: 1000, low_milli: 2000 });
const tea = row("Tea", { opening_milli: 0, cost_minor: 0 });
const gone = row("Old radio", { archived: true });
const all = [eggs, soap, tea, gone];

function stock(rows: readonly InventoryRecord[]) {
  return inventoryView(
    rows.map((record) => ({ ...record, status: "saved" as const })),
    [] as never,
  );
}
/** What somebody reads there, without the marks that only steer the direction. */
const read = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/[\u2066-\u2069\u200e\u200f]/g, "")
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replace(/[\s\u00a0]+/g, " ")
    .trim();
const show = (lang: Lang, page: React.ReactNode) =>
  renderToStaticMarkup(<I18nProvider initial={lang}>{page}</I18nProvider>);
const nothing = () => undefined;

function goods(lang: Lang, more: Partial<ComponentProps<typeof StockGoods>> = {}) {
  const { products, movements } = stock(all);
  return show(
    lang,
    <StockGoods
      products={products}
      movements={movements}
      pins={new Set()}
      order="nameAsc"
      photo={() => null}
      onOpen={nothing}
      onShown={nothing}
      {...more}
    />,
  );
}
function page(
  lang: Lang,
  record: Goods,
  more: Partial<ComponentProps<typeof StockProduct>> = {},
  movements: readonly Movement[] = [],
) {
  const product = stock([record]).products[0] as Product;
  return show(
    lang,
    <StockProduct
      product={product}
      photo={null}
      verbs={["sell", "buy", "correct"]}
      locked={() => false}
      manageLocked={false}
      pinned={false}
      history={movements.length || null}
      onVerb={nothing}
      onClose={nothing}
      {...more}
    />,
  );
}

test("somebody who may only look is told why, and never to buy Gold", () => {
  const free = { manageRequiresGold: true, useRequiresGold: true };
  const verbs = (create: boolean) =>
    productRights(stock([soap]).products[0] as Product, {
      locked: goldLocks(free, { create }),
      canManage: false,
      canCreate: false,
      canAccessTransactions: true,
    }).verbs;
  assert.deepEqual(verbs(true), ["sell", "buy", "correct"]);
  // Gold wouldn't give them the right to add a sale.
  assert.deepEqual(verbs(false), ["correct"]);

  const look = {
    goldLoading: false,
    goldUnknown: false,
    failed: false,
    accessDenied: false,
    canUse: false,
  };
  const open = { manage: false, trade: false };
  for (const lang of languages) {
    const words = tallyWords(lang, { incoming: "", outgoing: "" });
    const why = (inventory: Partial<typeof look>, locked = open, canTrade = false, create = true) =>
      noTradeReason(
        { inventory: { ...look, ...inventory }, sales: { create }, canTrade, locked },
        words,
      );
    const only = words.edit("whyView", { owner: words.edit("ownerWord") });
    assert.equal(why({}), only);
    assert.equal(why({ canUse: true }, open, false, false), only);
    assert.equal(why({ canUse: true }, open, true), undefined);
    assert.ok(why({}, { manage: true, trade: true })?.includes(stockCopy[lang].needsGold));
    // Nobody is told that they may only look, or need Gold, when it isn't known.
    assert.equal(why({ goldUnknown: true }), tallyMediaCopy[lang].retryPro);
    assert.equal(why({ goldLoading: true }), inventoryCopy[lang].loading);
  }
});

test("the products page counts every filter and lists what is not removed", () => {
  const text = read(goods("en"));
  assert.match(text, /All 3 Low 1 Sold out 1/);
  for (const name of ["Eggs", "Soap", "Tea"]) assert.ok(text.includes(name), name);
  assert.ok(!text.includes("Old radio"));
  assert.match(text, new RegExp(`${stockCopy.en.removed} 1$`));
});

test("pinned products come first and the open one is marked", () => {
  const html = goods("en", { pins: new Set([tea.id]), openID: soap.id });
  assert.ok(html.indexOf(">Tea<") < html.indexOf(">Eggs<"));
  assert.equal(html.match(/aria-current="true"/g)?.length, 1);
  assert.match(html, /aria-current="true"[^>]*><bdi>Soap/);
});

test("the value line says what its sum leaves out, and leads on only where it can", () => {
  const html = goods("en");
  // 2.5 cartons of 1,620 and one soap of 30. The tea has no cost, but none is left either.
  assert.match(read(html), /4,080 AFN/);
  assert.match(html, /<p class="stock-value">/);
  assert.match(goods("en", { onValue: nothing }), /<button type="button" class="stock-value">/);
  const { products, movements } = stock([row("Lamp", { cost_minor: 0 })]);
  for (const lang of languages)
    assert.ok(read(goods(lang, { products, movements })).includes(stockCopy[lang].valueNone));
});

test("a size button says its price with the currency that it shows", () => {
  const { products } = stock([row("Charger", { currency: "USD", price_minor: 1200 })]);
  const button = (currency?: string) =>
    show(
      "en",
      <WideRow
        product={products[0] as Product}
        ways={waysToSell(products[0] as Product)}
        pinned={false}
        picture={null}
        disabled={false}
        full={false}
        shared={false}
        quantityOf={() => undefined}
        currency={currency}
        onPress={nothing}
      />,
    );
  assert.match(button("USD"), /aria-label="[^"]*Charger · piece · 12 USD"/);
  assert.match(button(), /aria-label="[^"]*Charger · piece · 12"/);
});

test("two products with one name are told apart by code and category", () => {
  const { products, movements } = stock([
    row("Tea", { sku: "T-1", category: "Green" }),
    row("Tea", { sku: "T-2" }),
    row("Tea"),
    row("Salt", { sku: "S-1", category: "Spices" }),
  ]);
  const html = goods("en", { products, movements });
  const codes = [...html.matchAll(/<small class="stock-code">(.*?)<\/small>/g)];
  assert.deepEqual(codes.map(([, code]) => read(code)).sort(), ["T-1 · Green", "T-2"]);
  assert.doesNotMatch(html, /S-1|Spices/);

  const button = (sku: string, shared: boolean) => {
    const product = products.find((item) => item.sku === sku) as Product;
    const ways = waysToSell(product);
    const parts = { product, ways, shared, pinned: false, picture: null, disabled: false };
    return show(
      "en",
      <WideRow {...parts} full={false} quantityOf={() => undefined} onPress={nothing} />,
    );
  };
  assert.match(button("T-1", true), /class="stock-code"[\s\S]*aria-label="[^"]*Tea, T-1 · /);
  assert.doesNotMatch(button("S-1", false), /S-1/);
});

test("the export stands beside the filter and has what the filter shows", () => {
  for (const lang of languages) {
    const html = goods(lang);
    const button = /<button[^>]*stock-export[^>]*>/.exec(html)?.[0] ?? "";
    assert.ok(button.includes(`title="${workspaceCopy[lang].export}"`), lang);
    assert.doesNotMatch(button, /disabled/);
  }
  const { movements } = stock(all);
  assert.match(goods("en", { products: [], movements }), /<button[^>]*stock-export[^>]*disabled/);
});

test("the quantity field knows how long its number is", () => {
  const field = (value: string) =>
    show("en", <Stepper value={value} label="Flour" onStep={nothing} onType={nothing} />);
  assert.match(field("12.125"), /<input[^>]*style="--digits:6"/);
  assert.match(field("2"), /<input[^>]*style="--digits:1"/);
});

test("Kaata Gold and customers have one spelling", () => {
  assert.doesNotMatch(JSON.stringify([inventoryCopy.fa, posCopy.fa]), /گلد/);
  assert.doesNotMatch(JSON.stringify(posCopy.ps), /پېرېدونک/);
});

test("what came in and went out can be opened after the last product was removed", () => {
  const { products, movements } = stock([gone]);
  const more = { products, onValue: nothing };
  assert.match(goods("en", { ...more, movements }), /<button type="button" class="stock-value">/);
  assert.doesNotMatch(goods("en", { ...more, movements: [] }), /class="stock-value"/);
});

test("a product shows each size with its own price and cost", () => {
  const text = read(page("en", eggs));
  assert.match(text, /2 cartons 3 trays 450 pieces altogether/);
  assert.match(text, /carton = 6 trays 1,800 AFN 1,620 AFN/);
  // A tray has no price of its own: it takes its share of the carton.
  assert.match(text, /tray = 30 pieces 300 AFN 270 AFN/);
  assert.match(text, /piece 11 AFN 9 AFN/);
});

test("a product without sizes has one price, and sizes are offered only where they can be set", () => {
  assert.match(read(page("en", soap)), /piece 50 AFN 30 AFN/);
  assert.ok(!read(page("en", soap)).includes(stockCopy.en.addUnits));
  assert.ok(read(page("en", soap, { onSizes: nothing })).includes(stockCopy.en.addUnits));
});

test("no English and Persian digits side by side", () => {
  for (const lang of languages) {
    assert.doesNotMatch(read(goods(lang)), /[۰-۹٠-٩]/, lang);
    for (const record of all) assert.doesNotMatch(read(page(lang, record)), /[۰-۹٠-٩]/, lang);
  }
});

test("without Gold the buttons stay and say so, and nobody sees what isn't theirs", () => {
  const locked = page("en", soap, { locked: () => true });
  assert.equal(locked.split(stockCopy.en.needsGold).length - 1, 3);
  const viewer = page("en", soap, { verbs: [] });
  assert.ok(!viewer.includes("stock-verbs"));
  assert.ok(!read(viewer).includes("Edit"));
  assert.ok(read(page("en", soap, { onEdit: nothing })).includes("Edit"));
});

test("the styles hold in the order of the live website", () => {
  const css = (name: string) => readFileSync(new URL(`./${name}.css`, import.meta.url), "utf8");
  // workspace.css comes last there. With the same weight its width would win.
  const general = css("workspace").match(
    /\n\.workspace-dialog\[data-editor="entry"\] \{\s+--dialog-width/,
  );
  assert.ok(general);
  assert.match(
    css("StockMove"),
    /\n\.workspace-dialog\.stock-move\.stock-move \{\s+--dialog-width/,
  );
  assert.match(
    css("StockForm"),
    /\n\.workspace-dialog\.stock-form\.stock-form \{\s+--dialog-width/,
  );
  // A row's own button covers the row. The sizes in an open row lie above it.
  assert.match(css("ListToolbar"), /\.workspace-row-open::after \{[^}]*position: absolute;/);
  assert.match(css("StockSell"), /\.stock-unfold \{\s+position: relative;/);
});
