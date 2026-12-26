import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { clearWebSession, getWebSession, WebApiError } from "./web-auth";
import { mergeFeed } from "./web-feeds";
import { inventoryChange, readInventory } from "./web-inventory";
import { inventoryView } from "./mobile-domain";
import {
  saveTallyStock,
  hasPendingWebWrite,
  retryPendingWebWrite,
  WebStockError,
} from "./web-ledger";
import {
  confirmsTransaction,
  readTransactions,
  saveTransaction,
  saveTransactionCheckout,
  transactionAccess,
  transactionChange,
  validTransactionDate,
  type Transaction,
} from "./web-transactions";

const vaultID = crypto.randomUUID();
const initial: Transaction = {
  id: crypto.randomUUID(),
  mutation_id: crypto.randomUUID(),
  revision: 7,
  kind: "sale",
  amount_minor: 29,
  currency: "AFN",
  category: "Stock",
  note: "",
  date: "2026-12-16",
  deleted: false,
};

test("limited or archived seats have no access, custom permissions only narrow a preset", () => {
  const book = {
    vault_id: vaultID,
    role: "owner" as const,
    archived_at_ms: null,
    can_access_transactions: true,
  };
  const all = ["entry.create", "entry.amend", "entry.delete"];
  const denied = { visible: false, create: false, amend: false, delete: false };
  for (const role of ["viewer", "clerk", "editor", "manager"] as const) {
    for (const grant of [false, undefined]) {
      assert.deepEqual(
        transactionAccess({ ...book, role, can_access_transactions: grant }, all),
        denied,
      );
    }
  }
  assert.equal(
    transactionAccess({ ...book, can_access_transactions: undefined }, all).visible,
    true,
  );
  assert.deepEqual(transactionAccess({ ...book, archived_at_ms: 1 }, all), denied);
  assert.deepEqual(transactionAccess({ ...book, can_access_transactions: false }, all), denied);
  for (const restriction of ["own_entries_only", "hide_totals", "hide_members"]) {
    const visibility = {
      own_entries_only: false,
      hide_totals: false,
      hide_members: false,
      [restriction]: true,
    };
    assert.deepEqual(transactionAccess({ ...book, visibility }, all), denied);
  }
  assert.deepEqual(transactionAccess({ ...book, role: "clerk" }, all), {
    ...denied,
    visible: true,
    create: true,
  });
  assert.deepEqual(transactionAccess({ ...book, role: "viewer" }, all), {
    ...denied,
    visible: true,
  });
  assert.deepEqual(transactionAccess({ ...book, role: "editor" }, ["entry.amend"]), {
    ...denied,
    visible: true,
    amend: true,
  });
});

test("date bounds and leap years are independent of the local time zone", () => {
  for (const date of ["1900-01-01", "2000-02-29", "9999-12-31"])
    assert.ok(validTransactionDate(date));
  for (const date of [
    "1899-12-31",
    "1900-02-29",
    "2026-02-29",
    "2026-11-31",
    "2026-12-32",
    "2026-2-01",
  ])
    assert.equal(validTransactionDate(date), false);
});

test("create, edit, and delete retain their original target and base revision", () => {
  const created = transactionChange(null, initial);
  assert.notEqual(created.id, initial.id);
  assert.equal(created.base_revision, 0);
  assert.equal(created.deleted, false);
  const edit = transactionChange(initial, { ...initial, amount_minor: 30 });
  assert.equal(edit.id, initial.id);
  assert.equal(edit.base_revision, 7);
  assert.equal(edit.amount_minor, 30);
  const removed = transactionChange(initial, null);
  assert.notEqual(removed.mutation_id, initial.mutation_id);
  const { revision, ...fields } = initial;
  assert.deepEqual(
    { ...removed, mutation_id: initial.mutation_id },
    { ...fields, base_revision: revision, deleted: true },
  );
});

const originalFetch = globalThis.fetch;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const storage = new Map<string, string>();
const browser = Object.assign(new EventTarget(), {
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  },
  sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
});
Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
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

const stock = [{ product_id: crypto.randomUUID(), qty_milli: 2500, unit_minor: 29 }];

test("restricted inventory offsets replace transaction movements and never reveal a saved note", async () => {
  const product = stock[0].product_id;
  const response = (offsets: unknown) =>
    Response.json({
      records: [],
      has_more: false,
      permissions: [],
      transaction_stock_milli: offsets,
    });
  for (const offsets of [{ [product]: -2500 }, {}]) {
    globalThis.fetch = async () => response(offsets);
    const { transactionStockMilli } = await readInventory(context(), 0);
    const view = inventoryView(
      [
        {
          kind: "product",
          id: product,
          status: "saved",
          revision: 1,
          mutation_id: crypto.randomUUID(),
          opening_milli: 10000,
          name: "Tea",
          sku: "",
          unit: "kg",
          category: "",
          currency: "AFN",
          price_minor: 29,
          cost_minor: 19,
          low_milli: 0,
          archived: false,
        },
      ],
      [{ ...initial, stock, note: "Private sale" }],
      transactionStockMilli,
    );
    assert.equal(view.products[0].on_hand_milli, 10000 + (offsets[product] ?? 0));
    assert.deepEqual(
      view.movements.map((row) => row.kind),
      ["opening"],
    );
    assert.doesNotMatch(JSON.stringify(view), /Private sale/);
  }
  globalThis.fetch = async () => response({ [product]: 0.5 });
  await assert.rejects(readInventory(context(), 0), /Invalid transaction stock/);
});

test("transaction edits distinguish an omitted response from a failed unlink", () => {
  const original = { ...initial, stock };
  const edit = transactionChange(original, { ...original, stock: [] });
  assert.deepEqual(edit.stock, []);
  const empty = { ...initial, mutation_id: edit.mutation_id, revision: initial.revision + 1 };
  assert.ok(confirmsTransaction(empty, edit));
  assert.equal(confirmsTransaction({ ...empty, stock }, edit), false);
  assert.deepEqual(transactionChange(original, null).stock, stock);
});

test("a save is confirmed when the server keeps what the edit left out", () => {
  // Made on the phone: paid in cash, with the cost of each product.
  const costed = stock.map((line) => ({ ...line, unit_cost_minor: 1 }));
  const phone: Transaction = { ...initial, payment_method: "cash", stock: costed };
  const { kind, amount_minor, currency, date, category } = phone;
  const fields = { kind, amount_minor, currency, date, category };
  const edit = transactionChange(phone, { ...fields, note: "Corrected on the web", stock });
  const answer = {
    ...phone,
    note: "Corrected on the web",
    mutation_id: edit.mutation_id,
    revision: phone.revision + 1,
  };
  assert.ok(confirmsTransaction(answer, edit));
  assert.ok(confirmsTransaction({ ...answer, stock }, edit), "costs hidden from this seat");
  assert.equal(confirmsTransaction({ ...answer, note: "" }, edit), false);
  const paid = transactionChange(phone, { ...fields, note: "", payment_method: "bank" });
  const other = { ...phone, note: "", mutation_id: paid.mutation_id, revision: phone.revision + 1 };
  assert.equal(confirmsTransaction(other, paid), false);
  assert.ok(confirmsTransaction({ ...other, payment_method: "bank" }, paid));
});

test("stock-only retry after a lost confirmation never creates a second loan", async () => {
  const { session } = context();
  const id = crypto.randomUUID();
  const change = inventoryChange(
    { kind: "shared", direction: "out", stock, date: initial.date, voided: false },
    id,
    0,
  );
  const requests: string[] = [];
  globalThis.fetch = async (input, init) => {
    assert.ok(String(input).endsWith("/inventory/shared/" + id));
    assert.equal(init?.method, "PUT");
    requests.push(String(init.body));
    if (requests.length === 1) throw new Error("response lost");
    const { base_revision, ...fields } = JSON.parse(requests[0]);
    assert.equal(base_revision, 0);
    return Response.json({ id, kind: "shared", revision: 1, ...fields });
  };
  await assert.rejects(saveTallyStock(session, vaultID, change), WebStockError);
  assert.ok(hasPendingWebWrite());
  assert.equal(await retryPendingWebWrite(), vaultID);
  assert.equal(hasPendingWebWrite(), false);
  assert.deepEqual(requests, [requests[0], requests[0]]);
});

test("inventory drains pages and rejects stale cursors", async () => {
  const privateLink = {
    kind: "private",
    id: crypto.randomUUID(),
    mutation_id: crypto.randomUUID(),
    revision: 8,
    direction: "out",
    stock,
    date: initial.date,
    voided: false,
  };
  const cursors: string[] = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input), "https://kaata.af");
    assert.equal(url.pathname, "/v1/vaults/" + vaultID + "/inventory");
    cursors.push(url.searchParams.get("after")!);
    return Response.json({
      records: [cursors.length === 1 ? privateLink : { ...privateLink, revision: 9, voided: true }],
      has_more: cursors.length === 1,
      permissions: ["entry.create"],
    });
  };
  const page = await readInventory(context(), 0);
  assert.deepEqual(cursors, ["0", "8"]);
  assert.equal(page.after, 9);
  assert.equal(page.rows.length, 2);
  await assert.rejects(readInventory(context(), 9), /cursor/);
});

test("old transaction servers cannot grant access by returning a page with no grant", async () => {
  const page = { transactions: [initial], has_more: false, permissions: [] };
  globalThis.fetch = async () => Response.json(page);
  await assert.rejects(readTransactions(context(), 0), { code: "transaction_forbidden" });
  assert.equal((await readTransactions(context(), 0, true)).rows[0].id, initial.id);
  globalThis.fetch = async () => Response.json({ ...page, can_access_transactions: false });
  await assert.rejects(readTransactions(context(), 0, true), { code: "transaction_forbidden" });
});

test("drains all pages using the last server revision, ignores late data after a deletion", async () => {
  const removed = { ...initial, deleted: true, mutation_id: crypto.randomUUID(), revision: 13 };
  const after: string[] = [];
  globalThis.fetch = async (input, init) => {
    assert.ok(new Headers(init?.headers).has("Authorization"));
    const url = new URL(String(input), "https://kaata.af");
    assert.equal(url.pathname, "/v1/vaults/" + vaultID + "/transactions");
    after.push(url.searchParams.get("after")!);
    return Response.json({
      transactions: after.length === 1 ? [initial] : [removed],
      can_access_transactions: true,
      has_more: after.length === 1,
      permissions: ["entry.create"],
    });
  };
  const page = await readTransactions(context(), 0);
  assert.deepEqual(after, ["0", "7"]);
  assert.equal(page.after, 13);
  assert.deepEqual(page.permissions, ["entry.create"]);
  const merged = mergeFeed("sales", new Map(), page.rows);
  assert.equal(merged.size, 1);
  assert.deepEqual(mergeFeed("sales", merged, [initial]).get(initial.id), removed);
});

test("malformed amounts, missing rows, stalled cursors and account changes abort a refresh", async () => {
  for (const transactions of [[], [initial], [{ ...initial, revision: 9, amount_minor: 0 }]]) {
    globalThis.fetch = async () =>
      Response.json({
        transactions,
        has_more: true,
        permissions: [],
        can_access_transactions: true,
      });
    await assert.rejects(readTransactions(context(), 7));
  }
  globalThis.fetch = async () => {
    clearWebSession();
    return Response.json({ transactions: [initial], has_more: false, permissions: [] });
  };
  await assert.rejects(readTransactions(context(), 0), { name: "AbortError" });
});

test("lost confirmations retry the exact same mutation, conflicts stay explicit", async () => {
  const change = transactionChange(null, initial);
  const { id, ...body } = change;
  const bodies: string[] = [];
  globalThis.fetch = async (input, init) => {
    assert.ok(String(input).endsWith("/transactions/" + id));
    assert.equal(init?.method, "PUT");
    bodies.push(String(init.body));
    if (bodies.length === 1) throw new Error("response lost");
    const { base_revision, ...record } = body;
    assert.equal(base_revision, 0);
    return Response.json({ ...record, id, revision: 23 });
  };
  await assert.rejects(saveTransaction(context(), change));
  assert.equal((await saveTransaction(context(), change)).revision, 23);
  assert.deepEqual(bodies, [JSON.stringify(body), JSON.stringify(body)]);
  globalThis.fetch = async () =>
    Response.json({ error_code: "transaction_conflict" }, { status: 409 });
  await assert.rejects(
    saveTransaction(context(), change),
    (error) => error instanceof WebApiError && error.status === 409,
  );
});

test("checkout retries send every currency again and require a complete confirmation", async () => {
  const checkoutID = crypto.randomUUID();
  const changes = ["AFN", "USD"].map((currency) =>
    transactionChange(null, {
      ...initial,
      currency,
      payment_method: "cash",
      bill: {
        number: "12",
        checkout_id: checkoutID,
        checkout_size: 2,
        customer: "",
        items: [{ name: currency, qty_milli: 1000, unit_minor: initial.amount_minor }],
        discount_minor: 0,
        paid_minor: initial.amount_minor,
      },
    }),
  );
  const rows = changes.map(({ base_revision, ...row }, index) => ({
    ...row,
    revision: base_revision + index + 1,
  }));
  const requests: string[] = [];
  globalThis.fetch = async (input, init) => {
    assert.ok(String(input).endsWith("/transactions/checkouts/" + checkoutID));
    assert.equal(init?.method, "POST");
    requests.push(String(init?.body));
    if (requests.length === 1) throw new Error("response lost");
    if (requests.length === 2) return Response.json({ transactions: [rows[0]] });
    if (requests.length === 3) return Response.json({ transactions: [rows[0], rows[0]] });
    return Response.json({ transactions: [rows[1], rows[0]] });
  };
  await assert.rejects(saveTransactionCheckout(context(), changes));
  await assert.rejects(saveTransactionCheckout(context(), changes), /Unconfirmed checkout/);
  await assert.rejects(saveTransactionCheckout(context(), changes), /Unconfirmed checkout/);
  assert.deepEqual(
    (await saveTransactionCheckout(context(), changes)).map((row) => row.currency),
    ["AFN", "USD"],
  );
  assert.deepEqual(requests, Array(4).fill(JSON.stringify({ changes })));
});
