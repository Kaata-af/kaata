import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { cashDayId, transactionTime, type CashSource, type CostCatalog } from "./mobile-domain";
import { clearWebSession, getWebSession, WebApiError } from "./web-auth";
import {
  cashChange,
  cashKey,
  mergeCashRecords,
  readWebCashbook,
  saveWebCashbook,
  webCashbookView,
  type WebCashbook,
} from "./web-cashbook";
import type { Transaction } from "./web-transactions";

const dayOfSale = "2026-12-22";
const dayOfExchange = "2026-12-23";
const enabled = ["USD", "AFN"];
const sale: Transaction = {
  id: crypto.randomUUID(),
  mutation_id: crypto.randomUUID(),
  revision: 1,
  kind: "sale",
  amount_minor: 25_000,
  currency: "USD",
  date: dayOfSale,
  category: "",
  note: "",
  deleted: false,
  payment_method: "cash",
  bill: {
    number: "1001",
    customer: "Copper QA",
    items: [
      { name: "AFN-priced product", qty_milli: 1000, unit_minor: 20_000 },
      { name: "USD-priced product", qty_milli: 1000, unit_minor: 5_000 },
    ],
    discount_minor: 0,
    paid_minor: 20_000,
  },
};
const adjustment = {
  kind: "exchange" as const,
  date: dayOfExchange,
  from_currency: "USD",
  to_currency: "AFN",
  from_minor: 20_000,
  to_minor: 650_000,
  note: "Exchanged at the cash desk",
  voided: false,
};
const exchange = { ...cashChange(adjustment), revision: 2 };
const opening = {
  ...cashChange(
    { kind: "day", opening_minor: 0, counted_minor: null },
    cashDayId("USD", dayOfSale),
  ),
  revision: 1,
};
const receipt = {
  source: "private",
  id: crypto.randomUUID(),
  name: "Old account",
  direction: "in",
  currency: "USD",
  amount_minor: 1_000,
  occurred_at_ms: transactionTime(dayOfExchange),
  method: "bank",
  pending: 0,
} satisfies CashSource;

test("cash paid on a mixed-currency sale carries forward and the pair moves both drawers exactly", () => {
  const draft: WebCashbook = {
    after: 2,
    records: [opening, exchange],
    permissions: ["entry.create", "entry.amend", "entry.delete"],
    sources: [receipt],
    sourcesIncomplete: false,
    supportsExchanges: true,
  };
  const find = (currency: string, date: string, snapshot = draft) =>
    webCashbookView({
      currency,
      date,
      enabled,
      caps: { create: true, amend: true, delete: true },
      records: snapshot.records,
      snapshot,
      transactions: [sale],
      hawalas: [],
    });
  const original = find("USD", dayOfSale);
  assert.equal(original.day.income, 20_000n);
  assert.equal(original.day.expected, 20_000n);
  assert.equal(original.rows[0].transaction?.amount_minor, 25_000);
  assert.equal(original.rows[0].amount, 20_000n);
  // The whole sale counts as sold, and only the cash paid reaches the drawer.
  assert.equal(original.day.sales, 25_000n);
  assert.equal(original.canShowSaleCost, false);
  const source = find("USD", dayOfExchange);
  assert.equal(source.day.opening, 20_000n);
  assert.equal(source.day.income, 0n);
  assert.equal(source.day.exchangeOut, 20_000n);
  assert.equal(source.day.expected, 0n);
  const destination = find("AFN", dayOfExchange);
  assert.equal(destination.day.exchangeIn, 650_000n);
  assert.equal(destination.day.expected, 650_000n);
  assert.equal(source.rows[0].id, destination.rows[0].id);
  assert.equal(destination.rows[0].exchange?.from_minor, 20_000);
  assert.equal(destination.rows[0].exchange?.to_minor, 650_000);

  const voided = { ...exchange, revision: 3, voided: true } as typeof exchange;
  const next = { ...draft, records: [opening, voided] };
  assert.equal(find("USD", dayOfExchange, next).day.expected, 20_000n);
  assert.equal(find("AFN", dayOfExchange, next).day.expected, 0n);
  const merged = mergeCashRecords(new Map([[cashKey(voided), voided]]), [exchange]);
  assert.equal(merged.get(cashKey(voided))?.revision, 3);
});

test("gross profit uses the saved cost, estimates older sales and admits what it cannot know", () => {
  const products = [crypto.randomUUID(), crypto.randomUUID()];
  const sold = (stock: Transaction["stock"], currency = "USD"): Transaction => ({
    ...sale,
    id: crypto.randomUUID(),
    bill: undefined,
    currency,
    stock,
  });
  const line = { product_id: products[0], qty_milli: 2_000, unit_minor: 12_500 };
  const view = (rows: Transaction[], costs?: CostCatalog) =>
    webCashbookView({
      currency: "USD",
      date: dayOfSale,
      enabled,
      caps: { create: true, amend: true, delete: true },
      records: [],
      snapshot: {
        after: 0,
        records: [],
        permissions: [],
        sources: [],
        sourcesIncomplete: false,
        supportsExchanges: true,
      },
      transactions: rows,
      hawalas: [],
      costs,
    });
  const saved = sold([{ ...line, unit_cost_minor: 9_000 }]);
  const older = sold([line]);
  const catalog = new Map([[products[0], { currency: "USD", cost_minor: 10_000 }]]);
  const exact = view([saved], catalog);
  assert.equal(exact.day.soldCost, 18_000n);
  assert.equal(exact.day.estimatedCost, false);
  const mixed = view([saved, older], catalog);
  assert.equal(mixed.day.soldCost, 38_000n);
  assert.equal(mixed.day.estimatedCost, true);
  assert.equal(view([saved, older], new Map()).day.soldCost, null);
  const hidden = view([saved]);
  assert.equal(hidden.canShowSaleCost, false);
  assert.equal(hidden.day.sales, 25_000n);
});

test("cash includes classified customer repayments and excludes unknown, bank, and pending movements", () => {
  const marked = { ...receipt, id: crypto.randomUUID(), method: null } satisfies CashSource;
  const known = { ...receipt, id: crypto.randomUUID(), method: "cash" } satisfies CashSource;
  const unknown = { ...marked, id: crypto.randomUUID() };
  const unconfirmed = {
    ...known,
    source: "shared",
    id: crypto.randomUUID(),
    pending: 1,
  } satisfies CashSource;
  const mark = cashChange(
    {
      kind: "private",
      direction: "in",
      currency: "USD",
      amount_minor: marked.amount_minor,
      occurred_at_ms: marked.occurred_at_ms,
      cash: true,
    },
    marked.id,
  );
  const snapshot: WebCashbook = {
    after: 2,
    records: [{ ...mark, revision: 2 }],
    permissions: ["entry.amend"],
    sources: [receipt, marked, known, unknown, unconfirmed],
    sourcesIncomplete: false,
    supportsExchanges: true,
  };
  const result = webCashbookView({
    currency: "USD",
    date: dayOfExchange,
    enabled,
    caps: { create: false, amend: true, delete: false },
    records: snapshot.records,
    snapshot,
    transactions: [],
    hawalas: [],
  });
  assert.equal(result.day.received, 2_000n);
  assert.equal(result.day.expected, 2_000n);
  assert.equal(result.day.unclassified, 1);
  assert.equal(result.missing, true);
  assert.equal(result.rows.length, 3);
});

const originalFetch = globalThis.fetch;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const storage = new Map<string, string>();
const vaultID = crypto.randomUUID();
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: Object.assign(new EventTarget(), {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  }),
});

beforeEach(() => {
  clearWebSession();
  storage.clear();
  const claims = {
    account_id: crypto.randomUUID(),
    install_id: crypto.randomUUID(),
    exp: Math.floor(Date.now() / 1000) + 3600,
  };
  storage.set(
    "kaata_web_session_v2",
    JSON.stringify({
      ...claims,
      default_vault_id: vaultID,
      user: { has_password: false },
      session_jwt:
        "header." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".signature",
    }),
  );
});

after(() => {
  globalThis.fetch = originalFetch;
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else Reflect.deleteProperty(globalThis, "window");
});

function context() {
  return { session: getWebSession()!, vaultID, signal: new AbortController().signal };
}

test("request all Cashbook pages with sources and reject missing or unauthorized data", async () => {
  const responses = [
    {
      records: [opening],
      has_more: true,
      permissions: ["entry.create"],
      can_access_transactions: true,
    },
    {
      records: [exchange],
      has_more: false,
      permissions: ["entry.amend"],
      can_access_transactions: true,
      supports_exchanges: true,
      stock_tallies: ["private:" + receipt.id],
      sources: [receipt],
    },
  ];
  const cursors: string[] = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/v1/vaults/" + vaultID + "/cashbook");
    assert.equal(url.searchParams.get("exchanges"), "1");
    assert.equal(url.searchParams.get("include_sources"), "1");
    cursors.push(url.searchParams.get("after")!);
    return Response.json(responses[cursors.length - 1]);
  };
  const result = await readWebCashbook(context(), 0);
  assert.deepEqual(cursors, ["0", "1"]);
  assert.deepEqual(result.records, [opening, exchange]);
  assert.deepEqual(result.permissions, ["entry.amend"]);
  assert.deepEqual(result.sources, []);
  globalThis.fetch = async () =>
    Response.json({ ...responses[1], records: [], sources: undefined });
  await assert.rejects(readWebCashbook(context(), 2), { code: "cashbook_sources_required" });
  globalThis.fetch = async () => Response.json({ ...responses[1], can_access_transactions: false });
  await assert.rejects(readWebCashbook(context(), 2), { code: "transaction_forbidden" });
});

test("exchange retry uses the same mutation and only accepts an exact paired confirmation", async () => {
  const request = cashChange(adjustment);
  const bodies: string[] = [];
  globalThis.fetch = async (input, init) => {
    assert.match(String(input), new RegExp("/cashbook/exchange/" + request.id + "\\?exchanges=1$"));
    assert.equal(init?.method, "PUT");
    bodies.push(String(init.body));
    if (bodies.length === 1) throw new Error("response dropped");
    const confirmed = { ...request, revision: 1 };
    return Response.json(bodies.length === 2 ? { ...confirmed, to_minor: 1 } : confirmed);
  };
  await assert.rejects(saveWebCashbook(context(), request), WebApiError);
  await assert.rejects(saveWebCashbook(context(), request), { code: "invalid_response" });
  assert.deepEqual(await saveWebCashbook(context(), request), { ...request, revision: 1 });
  assert.equal(new Set(bodies).size, 1);
  assert.equal(JSON.parse(bodies[0]).from_minor, 20_000);
  assert.equal(JSON.parse(bodies[0]).to_minor, 650_000);
});
