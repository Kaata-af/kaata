import assert from "node:assert/strict";
import { test } from "node:test";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ToastProvider } from "../../components/Toast";
import { I18nProvider, type Lang } from "../../lib/i18n";
import { inventoryView, type InventoryRecord, type Product } from "../../lib/mobile-domain";
import { prepareTrade, stockCopy } from "../../lib/mobile-stock";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import { inventoryChange } from "../../lib/web-inventory";
import type { WebLedger } from "../../lib/web-ledger";
import { fakeBrowser } from "../../lib/web-outbox.fixture";
import { transactionChange, type Transaction } from "../../lib/web-transactions";
import { workspaceCopy } from "./copy";
import { PhotoNotSaved, saveFailure } from "./stock-save";
import {
  arrivedStock,
  arrivedTrade,
  productForPhoto,
  readSending,
  sendOnce,
  stockSendingKey,
  type StockChange,
} from "./stock-sending";
import { StockUnsure } from "./StockUnsure";
import { transactionsCopy } from "./transactions-copy";
import { unsentCopy } from "./unsent-copy";

const languages: Lang[] = ["en", "fa", "ps"];
const id = () => crypto.randomUUID();
const flour: InventoryRecord & { kind: "product" } = {
  kind: "product",
  id: id(),
  revision: 1,
  mutation_id: id(),
  name: "Flour",
  sku: "",
  category: "",
  unit: "bag",
  currency: "AFN",
  price_minor: 65_000,
  cost_minor: 50_000,
  opening_milli: 14_000,
  low_milli: 0,
  archived: false,
};
const stockOf = (rows: readonly InventoryRecord[]) =>
  inventoryView(
    rows.map((record) => ({ ...record, status: "saved" as const })),
    [] as never,
  );
const { input } = prepareTrade(stockOf([flour]).products[0] as Product, "purchase", {
  quantity: "3",
  price: "500",
  date: "2026-12-28",
  note: "",
});
const purchase = transactionChange(null, input!);
const broken = inventoryChange(
  {
    kind: "adjustment",
    product_id: flour.id,
    delta_milli: -2_000,
    note: "Broken",
    date: "2026-12-28",
  },
  id(),
  0,
);
const bought: Transaction = { ...purchase, revision: 9 };
const key = "sending";

function tab() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => void values.set(name, value),
    removeItem: (name: string) => void values.delete(name),
  };
}
const refusal = (status: number, code: string, details?: Record<string, unknown>) =>
  new WebApiError("", status, code, undefined, undefined, details);
const send = (
  storage: ReturnType<typeof tab>,
  again: boolean,
  answer: () => Promise<Transaction>,
  gone = () => false,
  change: StockChange = purchase,
) => sendOnce(storage, key, { change, base: "seen" }, again, answer, "en", gone);
const fail = (cause: unknown) => () => Promise.reject(cause);

test("a change is kept before it is sent, and forgotten once its fate is known", async () => {
  const storage = tab();
  const saved = await send(storage, false, async () => {
    assert.deepEqual(readSending(storage, key), { change: purchase, base: "seen" });
    return bought;
  });
  assert.deepEqual(saved, { is: "saved", saved: bought });
  assert.equal(storage.values.size, 0);

  // Refused at the first try: nothing of it is there, so it can be changed and saved again.
  const refused = await send(storage, false, fail(refusal(409, "transaction_conflict")));
  assert.equal(refused?.is, "refused");
  assert.equal(storage.values.size, 0);
});

test("without an answer it stays, also when the page is gone before one comes", async () => {
  const storage = tab();
  const lost = await send(storage, false, fail(new TypeError("Failed to fetch")));
  assert.equal(lost?.is, "unsure");
  assert.deepEqual(readSending(storage, key)?.change, purchase);

  for (const answer of [async () => bought, fail(new DOMException("", "AbortError"))]) {
    assert.equal(await send(storage, true, answer, () => true), undefined);
    assert.deepEqual(readSending(storage, key)?.change, purchase);
  }
  // A page that is opened again finds it among the saved ones.
  assert.equal(arrivedTrade(purchase, new Map([[bought.id, bought]])), bought);
  assert.equal(arrivedTrade(purchase, new Map()), undefined);
});

test("a second try that finds it changed since says that it arrived", async () => {
  const storage = tab();
  const conflict = refusal(409, "transaction_conflict", { saved_revision: 12 });
  assert.deepEqual(await send(storage, true, fail(conflict)), { is: "before" });
  assert.equal(storage.values.size, 0);
  // The same is said when a refresh brings the changed one first.
  const changed = { ...bought, revision: 12, mutation_id: id() };
  assert.equal(arrivedTrade(purchase, new Map([[changed.id, changed]])), changed);
  // Another version of a product that was only changed proves nothing.
  const edit = inventoryChange({ ...flour, name: "Fine flour" }, flour.id, 1);
  const other = { ...flour, revision: 5, mutation_id: id() };
  assert.equal(arrivedStock(edit, new Map([[`product:${flour.id}`, other]])), undefined);
});

test("a refused second try only starts a new one when the first never arrived", async () => {
  for (const cause of [
    refusal(409, "inventory_conflict", { not_saved: true }),
    refusal(409, "sku_in_use"),
    refusal(404, "product_missing"),
    refusal(403, "pro_required"),
  ]) {
    const storage = tab();
    assert.equal((await send(storage, true, fail(cause)))?.is, "refused", cause.code);
    assert.equal(storage.values.size, 0);
  }
  for (const cause of [
    refusal(409, "inventory_conflict"),
    refusal(401, "session_expired"),
    refusal(403, "inventory_forbidden"),
    refusal(422, "unknown"),
    refusal(503, ""),
  ]) {
    const storage = tab();
    assert.equal((await send(storage, true, fail(cause)))?.is, "unsure", cause.code);
    assert.deepEqual(readSending(storage, key)?.change, purchase);
    for (const lang of languages) assert.ok(saveFailure(cause, lang, true).text);
  }
});

test("nothing is sent that this browser can't keep", async () => {
  const storage = tab();
  storage.setItem = () => {
    throw new DOMException("", "QuotaExceededError");
  };
  const result = await send(storage, false, () => assert.fail("it was sent"));
  assert.deepEqual(result, { is: "refused", text: unsentCopy.en.storage });
});

test("a product without its photo is there, so only the photo is left", async () => {
  const storage = tab();
  const cause = new PhotoNotSaved(refusal(503, ""));
  const change = inventoryChange(flour, id(), 0);
  const result = await send(storage, false, fail(cause), undefined, change);
  assert.equal(result?.is, "unsure");
  assert.equal(storage.values.size, 0);
});

test("a photo that was refused while its product waited goes to the product that is there", () => {
  const waiting = { ...flour, revision: 0 };
  // Not there yet, so the photo still has to wait.
  assert.equal(productForPhoto(waiting, waiting)?.revision, 0);
  assert.equal(productForPhoto(waiting, undefined)?.revision, 0);
  const there = productForPhoto(waiting, { ...flour, revision: 7, mutation_id: id() });
  assert.equal(there?.revision, 7);
  assert.equal(there?.mutation_id, flour.mutation_id);
  assert.equal(productForPhoto(undefined, flour), undefined);
});

test("only what can be sent again is read", () => {
  const storage = tab();
  for (const wrong of ["{", "null", "[]", "{}", JSON.stringify({ change: { kind: "sale" } })]) {
    storage.setItem(key, wrong);
    assert.equal(readSending(storage, key), undefined, wrong);
  }
  storage.setItem(key, JSON.stringify({ change: broken }));
  assert.deepEqual(readSending(storage, key)?.change, broken);
});

test("a page that comes back asks about the change before any other form", () => {
  const browser = fakeBrowser();
  browser.install();
  try {
    const session = { account_id: id() } as WebSession;
    const ledger = { vault_id: id() } as WebLedger;
    const place = stockSendingKey(session.account_id, ledger.vault_id);
    const show = (lang: Lang, more = {}, open = true) => {
      const inventory = {
        session,
        view: stockOf([flour]),
        records: new Map([[`product:${flour.id}`, flour]]),
        transactions: new Map(),
        ...more,
      } as unknown as ComponentProps<typeof StockUnsure>["inventory"];
      return renderToStaticMarkup(
        <I18nProvider initial={lang}>
          <ToastProvider>
            <StockUnsure
              {...{ ledger, inventory, open }}
              photo={() => null}
              onClose={() => undefined}
            >
              <p>The next form</p>
            </StockUnsure>
          </ToastProvider>
        </I18nProvider>,
      )
        .replace(/<[^>]+>/g, " ")
        .replace(/[\u2066-\u2069\u200e\u200f]/g, "")
        .replace(/[\s\u00a0]+/g, " ");
    };
    assert.match(show("en"), /The next form/);

    window.sessionStorage.setItem(place, JSON.stringify({ change: purchase }));
    for (const open of [true, false]) {
      const text = show("en", {}, open);
      assert.match(text, /Buy .*Flour 3 bags · 1,500 AFN/);
      assert.ok(text.includes(transactionsCopy.en.uncertain));
      assert.ok(text.includes(workspaceCopy.en.retry));
      assert.doesNotMatch(text, /The next form/);
    }
    // A refresh brought it, so nobody is asked.
    const transactions = new Map([[bought.id, bought]]);
    assert.doesNotMatch(show("en", { transactions }), /Flour|The next form/);
    assert.doesNotMatch(show("en", { view: null }), /Flour|The next form/);

    window.sessionStorage.setItem(place, JSON.stringify({ change: broken }));
    assert.match(show("en"), /Flour − 2 bags · Broken/);
    for (const lang of languages) {
      const text = show(lang);
      assert.ok(text.includes(stockCopy[lang].correct), lang);
      assert.doesNotMatch(text, /undefined|[۰-۹]/);
    }
  } finally {
    browser.restore();
  }
});
