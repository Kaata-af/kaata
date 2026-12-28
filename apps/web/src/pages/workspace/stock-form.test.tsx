import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider, type Lang } from "../../lib/i18n";
import { inventoryView, catalogCosts, type InventoryRecord, type Movement, type Product } from "../../lib/mobile-domain";
import { inventoryChange } from "../../lib/web-inventory";
import { catalogCopy, stockCopy } from "../../lib/mobile-stock";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import type { WebLedger } from "../../lib/web-ledger";
import { inventoryCopy } from "./inventory-copy";
import { sameCode } from "./stock-draft";
import { PhotoNotSaved, saveFailure } from "./stock-save";
import { StockForm } from "./StockForm";
import { StockSizes } from "./StockSizes";

const languages: Lang[] = ["en", "fa", "ps"];
const id = () => crypto.randomUUID();
const product = (name: string, more: Partial<Product> = {}): Product => ({
  id: id(),
  mutation_id: id(),
  revision: 1,
  kind: "product",
  name,
  currency: "AFN",
  price_minor: 180_000,
  cost_minor: 162_000,
  sku: "101",
  category: "Food",
  unit: "carton",
  opening_milli: 2_000,
  on_hand_milli: 2_000,
  low_milli: 1_000,
  archived: false,
  status: "saved",
  ...more,
});
const plain = product("Eggs");
const piece = { id: id(), name: "piece", factor: 1, price_minor: 1_100 };
const tray = { id: id(), name: "tray", factor: 30 };
const carton = { id: id(), name: "carton", factor: 180 };
const sized = product("Eggs", { on_hand_milli: 360_000, sizes: [piece, tray, carton] });
const rows = (...all: Product[]) =>
  new Map(all.map((row) => [`product:${row.id}`, row as unknown as InventoryRecord]));
const sold = (of: Product, size: typeof tray): Movement => ({
  id: id(),
  kind: "sale",
  product_id: of.id,
  delta_milli: -30_000,
  source_milli: -1_000,
  date: "2026-12-27",
  note: "",
  size_id: size.id,
  size: size.name,
  size_factor: size.factor,
  status: "saved",
});

const ledger = (role: string, currencies = ["AFN"]) =>
  ({
    role,
    default_entry_currency: "AFN",
    enabled_currencies: currencies,
  }) as unknown as WebLedger;
const place = {
  ledger: ledger("owner"),
  session: {} as WebSession,
  online: true,
  canWrite: true,
  onSaved: () => undefined,
  onBefore: () => undefined,
  onRefresh: () => undefined,
  onClose: () => undefined,
};
const show = (lang: Lang, page: React.ReactNode) =>
  renderToStaticMarkup(<I18nProvider initial={lang}>{page}</I18nProvider>);
const form = (lang: Lang, more = {}) =>
  show(lang, <StockForm {...place} products={[plain]} {...more} />);
const sizes = (lang: Lang, of: Product, more = {}) =>
  show(lang, <StockSizes {...place} photo={null} product={of} movements={[]} {...more} />);
const read = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/[\u2066-\u2069\u200e\u200f]/g, "")
    .replaceAll("&#x27;", "'")
    .replace(/[\s\u00a0]+/g, " ")
    .trim();
const field = (html: string, name: string) =>
  /value="([^"]*)"/.exec(
    html.match(/<input[^>]*>/g)?.find((input) => input.includes(`data-field="${name}"`)) ?? "",
  )?.[1];
const saves = (html: string) => !/type="submit"[^>]* disabled/.test(html);

test("a new product asks for a name and a price, and the rest can stay empty", () => {
  for (const lang of languages) {
    const c = stockCopy[lang];
    const html = form(lang, { offerSizes: true });
    const text = read(html);
    for (const word of [c.name, c.sellingPrice, c.ifYouLike, c.stockNow, c.barcode, c.cartonPiece])
      assert.ok(text.includes(word), `${lang}: ${word}`);
    assert.equal(saves(html), false, "a product needs a name");
  }
  assert.ok(!read(form("en")).includes(stockCopy.en.sizesNext), "only where sizes can follow");
});

test("a purchase gives the product a hint, never an authored price", () => {
  const raw = { ...plain, cost_minor: 0 };
  const purchase = {
    kind: "purchase" as const, id: id(), mutation_id: id(), revision: 1, deleted: false,
    currency: "AFN", date: "2026-12-01", note: "", category: "", amount_minor: 4250,
    stock: [{ product_id: raw.id, qty_milli: 1000, unit_minor: 4250 }],
  };
  const [derived] = inventoryView([raw], [purchase]).products;
  assert.equal(derived.cost_minor, 4250);
  assert.equal(catalogCosts([raw], [purchase]).get(raw.id)?.cost_minor, 4250);
  const archived = inventoryChange({ ...derived, archived: true }, raw.id, raw.revision);
  assert.ok(archived.kind === "product" && archived.cost_minor === 0);
  assert.ok(!("derivedCost" in archived));
  const html = form("en", { product: derived });
  assert.equal(field(html, "cost"), "");
  assert.match(html.match(/<input[^>]*data-field="cost"[^>]*>/)?.[0] ?? "", /placeholder="42\.50"/);
});

test("what was looked for in vain is already written", () => {
  const named = form("en", { seed: { name: "Green pepper" } });
  assert.equal(field(named, "name"), "Green pepper");
  assert.equal(saves(named), true, "a name is enough");
  const code = form("en", { seed: { sku: "8691234567890" } });
  assert.equal(field(code, "sku"), "8691234567890");
  assert.equal(field(code, "name"), "");
});

test("a code that another product has is said before saving", () => {
  const html = form("en", { seed: { name: "Tea", sku: "101" } });
  assert.match(read(html), /already in use/);
  assert.equal(saves(html), false);
});

test("a code is the same one in Persian digits, also while it is typed", () => {
  const used = { ...plain, sku: "5449000000996" };
  const seed = { name: "Cola", sku: "۵۴۴۹۰۰۰۰۰۰۹۹۶" };
  assert.ok(read(form("en", { products: [used], seed })).includes(catalogCopy.en.duplicate));
  assert.ok(sameCode("۰۳۶۰۰۰۲۹۱۴۵۲", "036000291452"));
  assert.ok(!sameCode("5449000000996", "5449000000997"));
});

test("a chosen word is marked without help from newer browsers", () => {
  const html = form("en");
  const [chosen] = html.match(/<label[^>]*data-on="true"[^>]*><input[^>]*>/g) ?? [];
  assert.match(chosen ?? "", /checked=""/);
  assert.equal(html.match(/data-on="true"/g)?.length, 1);
  const css = readFileSync(new URL("./StockMove.css", import.meta.url), "utf8");
  assert.match(css, /\.workspace-chip\[data-on\] \{/);
});

test("the unit and the first count of a saved product stay as they were", () => {
  const html = form("en", { product: plain });
  const text = read(html);
  assert.equal(field(html, "price"), "1800");
  assert.equal(field(html, "cost"), "1620");
  assert.equal(field(html, "low"), "1");
  assert.ok(text.includes("Selling price · per carton"));
  assert.equal(field(html, "opening"), undefined);
  assert.ok(!text.includes(stockCopy.en.otherUnit));
  assert.equal(saves(html), false, "nothing was changed yet");
});

test("a photo that was not saved is sent again, unless somebody else changed it", () => {
  const lost = saveFailure(new PhotoNotSaved(new TypeError("Failed to fetch")), "en");
  assert.deepEqual(lost, { text: inventoryCopy.en.photoPartial, unsure: true });
  const other = new WebApiError("no", 409, "product_photo_changed");
  assert.deepEqual(saveFailure(new PhotoNotSaved(other), "en"), {
    text: inventoryCopy.en.photoChanged,
    unsure: false,
  });
});

test("the sizes open with the question that is left, in every language", () => {
  assert.match(read(sizes("en", plain)), /How many pieces are in 1 carton\?/);
  for (const lang of languages) {
    const html = sizes(lang, plain);
    assert.match(html, /data-count/);
    assert.equal(saves(html), false);
    assert.doesNotMatch(read(html), /[۰-۹٠-٩]/, "all counts have English digits");
  }
});

test("a size that was sold keeps its number, and the smallest can't go", () => {
  const html = sizes("en", sized, { movements: [sold(sized, tray)] });
  const text = read(html);
  assert.match(text, /1 carton = 6 trays = 180 pieces/);
  assert.match(text, /Your stock: 2 cartons/);
  assert.ok(text.includes(stockCopy.en.counted));
  assert.doesNotMatch(html, /data-count/, "no number can be typed");
  assert.match(html, /aria-label="Remove [^"]*tray/);
  assert.doesNotMatch(html, /aria-label="Remove [^"]*(piece|carton)/);
});

test("without the Daybook the stock itself says that a size was counted in", () => {
  const { opening_milli: _, ...rest } = sized;
  const html = sizes("en", { ...rest, opening_milli: 0, on_hand_milli: 361_000 });
  assert.match(read(html), /Your stock: 2 cartons, 1 piece/);
  assert.doesNotMatch(html, /data-count/, "no number can be typed");
  assert.doesNotMatch(html, /aria-label="Remove [^"]*piece/);
  // More was sold than there was. That is no stock of one carton and one piece.
  const short = sizes("en", { ...rest, opening_milli: 0, on_hand_milli: -181_000 });
  assert.match(read(short), /Your stock: Below zero 1 carton, 1 piece/);
});

test("only the owner gives a kaata its first size", () => {
  const staff = { ledger: ledger("manager"), members: [{ role: "owner", name: "Karim" }] };
  const asked = read(sizes("en", plain, { ...staff, records: rows(plain) }));
  assert.ok(asked.includes(stockCopy.en.askOwnerTitle));
  assert.match(asked, /Ask Karim to set up/);
  const later = sizes("en", plain, { ...staff, records: rows(plain, sized) });
  assert.match(later, /data-count/, "after that everybody who manages goods can");
});

test("a change in a size that is gone is named instead of a save that fails", () => {
  const adjustment = {
    kind: "adjustment",
    id: id(),
    mutation_id: id(),
    revision: 1,
    product_id: plain.id,
    delta_milli: 1_000,
    date: "2026-12-27",
    note: "",
    size_id: id(),
    size: "tray",
    size_factor: 30,
  } as unknown as InventoryRecord;
  const html = sizes("en", plain, { records: new Map([["adjustment:x", adjustment]]) });
  assert.match(read(html), /was written in a size that is gone/);
  assert.equal(saves(html), false);
});
