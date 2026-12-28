import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider, type Lang } from "../../lib/i18n";
import type { Product } from "../../lib/mobile-domain";
import { stockCopy, type TradeKind } from "../../lib/mobile-stock";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import type { WebLedger } from "../../lib/web-ledger";
import { workspaceCopy } from "./copy";
import { saveFailure } from "./stock-save";
import { stockWebCopy } from "./stock-web-copy";
import { StockCorrect, StockTrade } from "./StockMove";

const languages: Lang[] = ["en", "fa", "ps"];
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
  opening_milli: 14_000,
  on_hand_milli: 14_000,
  low_milli: 0,
  archived: false,
  status: "saved",
  ...more,
});
// 2 cartons, 1 tray and 5 pieces.
const eggs = product("Eggs", {
  unit: "carton",
  price_minor: 180_000,
  cost_minor: 162_000,
  on_hand_milli: 395_000,
  sizes: [
    { id: id(), name: "piece", factor: 1, price_minor: 1_100 },
    { id: id(), name: "tray", factor: 30 },
    { id: id(), name: "carton", factor: 180 },
  ],
});
const flour = product("Flour");
const short = product("Soap", { unit: "piece", on_hand_milli: -6_000 });
const ring = product("Ring", { unit: "piece", currency: "AUM", price_minor: 400 });

const place = {
  ledger: { default_entry_currency: "AFN", enabled_currencies: ["AFN"] } as unknown as WebLedger,
  session: {} as WebSession,
  photo: null,
  canWrite: true,
  onSaved: () => undefined,
  onBefore: () => undefined,
  onRefresh: () => undefined,
  onClose: () => undefined,
};
const show = (lang: Lang, page: React.ReactNode) =>
  renderToStaticMarkup(<I18nProvider initial={lang}>{page}</I18nProvider>);
const trade = (lang: Lang, of: Product, kind: TradeKind = "purchase", more = {}) =>
  show(lang, <StockTrade {...place} product={of} kind={kind} {...more} />);
const correct = (lang: Lang, of: Product, more = {}) =>
  show(lang, <StockCorrect {...place} product={of} {...more} />);
const read = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/[\u2066-\u2069\u200e\u200f]/g, "")
    .replaceAll("&#x27;", "'")
    .replace(/[\s\u00a0]+/g, " ")
    .trim();

test("buying starts with one of the original size and shows what will be there", () => {
  const html = trade("en", eggs);
  const text = read(html);
  assert.match(text, /^Buy Eggs 2 cartons, 1 tray, 5 pieces/);
  assert.match(html, /aria-pressed="true"[^>]*><bdi>carton/);
  assert.match(html, /value="1620"/);
  assert.match(text, /After saving carton 2 3 tray 1 1 piece 5 5 Total 1,620 AFN/);
  // Without sizes there is nothing to choose.
  const plain = trade("en", flour);
  assert.ok(!plain.includes("workspace-segments"));
  assert.match(read(plain), /After saving bag 14 15 Total 500 AFN/);
  // A product without a cost asks for it. It never takes the selling price instead.
  assert.match(read(trade("en", { ...flour, cost_minor: 0 })), /Total —/);
});

test("gold and silver are sold here, at the price of the day", () => {
  const text = read(trade("en", ring, "sale"));
  assert.match(text, /^Sell Ring/);
  assert.match(text, /After saving piece 14 13/);
  // For afghani or on account it is written somewhere else, and the page says where.
  for (const lang of languages) {
    const said = stockWebCopy[lang].metalElsewhere;
    assert.ok(read(trade(lang, ring, "sale")).includes(said), lang);
    assert.ok(!read(trade(lang, ring)).includes(said), lang);
    assert.ok(!read(trade(lang, flour, "sale")).includes(said), lang);
  }
});

test("a count starts with what Kaata has, and then there is nothing to save", () => {
  const html = correct("en", eggs);
  const text = read(html);
  for (const value of ["2", "1", "5"]) assert.ok(html.includes(`value="${value}"`), value);
  assert.ok(text.includes(stockCopy.en.sameCount));
  assert.match(html, /<button type="submit"[^>]*disabled=""/);
  assert.match(text, /carton 2 2 tray 1 1 piece 5 5 Difference —/);
});

test("stock below zero is one sentence, and counting starts at nothing", () => {
  const text = read(correct("en", short));
  assert.match(text, /After saving Below zero 6 pieces 0 pieces Difference \+ 6 pieces/);
});

test("every word is there in three languages, with English digits", () => {
  for (const lang of languages)
    for (const html of [
      trade(lang, eggs),
      trade(lang, ring, "sale"),
      correct(lang, eggs),
      correct(lang, short),
    ]) {
      // The date keeps the digits that dates have in the whole app.
      const text = read(html.replace(/<div class="date-field[\s\S]*?<\/small>/g, ""));
      const counted = text.slice(text.indexOf(stockCopy[lang].afterSaving));
      assert.doesNotMatch(counted, /[۰-۹٠-٩]/, lang);
      assert.doesNotMatch(text, /undefined|\{/, lang);
    }
});

test("somebody who may not change it any more can't save", () => {
  for (const html of [
    trade("en", eggs, "purchase", { canWrite: false }),
    correct("en", eggs, { canWrite: false }),
  ]) {
    assert.ok(read(html).includes(workspaceCopy.en.forbidden));
    assert.match(html, /<button type="submit"[^>]*disabled=""/);
  }
});

test("without an answer nobody knows whether it was saved", () => {
  assert.ok(saveFailure(new TypeError("Failed to fetch"), "en").unsure);
  assert.ok(saveFailure(new WebApiError("", 503, ""), "en").unsure);
  const refused = saveFailure(new WebApiError("", 403, "pro_required"), "en");
  assert.deepEqual(refused, { text: workspaceCopy.en.goldRequired, unsure: false });
});
