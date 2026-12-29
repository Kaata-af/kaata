import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { clearWebSession, getWebSession, WebApiError } from "./web-auth";
import { mergeFeed } from "./web-feeds";
import { inventoryChange, readInventory, saveInventory } from "./web-inventory";
import { cashDayId, inventoryView } from "./mobile-domain";
import { readAdjustmentUndoState, undoInventoryAdjustment } from "./web-inventory-undo";
import { editWebBill, prepareWebBillEdit } from "./web-bill-edit";
import { billDraft } from "./web-records";
import { classifyWebCashSource, correctWebCashRecord, correctWebTransaction } from "./web-book-corrections";
import { cashChange } from "./web-cashbook";
import { readKeepSettledCustomers, setKeepSettledCustomer, subscribeKeepSettledCustomers } from "./web-keep-settled-customers";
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

test("the keep-settled choice is synchronous, scoped to the account and book, and reversible", () => {
  const { session, vaultID } = context();
  const person = crypto.randomUUID();
  const unrelatedVault = crypto.randomUUID();
  let changes = 0;
  const stop = subscribeKeepSettledCustomers(vaultID, () => changes++);
  assert.deepEqual(setKeepSettledCustomer(session, vaultID, person, true), { ok: true });
  assert.deepEqual([...readKeepSettledCustomers(vaultID)], [person]);
  assert.deepEqual([...readKeepSettledCustomers(unrelatedVault)], []);
  assert.deepEqual(setKeepSettledCustomer(session, vaultID, person, true), { ok: true });
  assert.equal(changes, 1);
  assert.deepEqual(setKeepSettledCustomer(session, vaultID, person, false), { ok: true });
  assert.deepEqual([...readKeepSettledCustomers(vaultID)], []);
  assert.deepEqual(setKeepSettledCustomer(session, vaultID, person, true), { ok: true });
  clearWebSession();
  assert.deepEqual([...readKeepSettledCustomers(vaultID)], []);
  assert.deepEqual(setKeepSettledCustomer(session, vaultID, person, false), { ok: false, reason: "changed" });
  stop();
});

test("transaction and cash corrections submit the version seen and fail closed on later versions", async () => {
  const { session, vaultID, signal } = context();
  const place = {
    session, signal, ledger: { vault_id: vaultID } as Parameters<typeof correctWebTransaction>[0]["ledger"],
  };
  const expense = { ...initial, kind: "expense" as const };
  const laterExpense = { ...expense, revision: 8, mutation_id: crypto.randomUUID() };
  const count = cashChange({ kind: "day", opening_minor: 100, counted_minor: 200 }, cashDayId("AFN", "2026-12-16"), 8);
  let attempts = 0;
  globalThis.fetch = async (url, init) => {
    attempts++;
    const path = new URL(String(url)).pathname;
    const body = JSON.parse(String(init?.body));
    if (path.endsWith("/transactions/" + expense.id)) {
      assert.equal(body.base_revision, 7);
      assert.equal(body.deleted, true);
      return Response.json({ error_code: "transaction_conflict" }, { status: 409 });
    }
    assert.equal(decodeURIComponent(path), `/v1/vaults/${vaultID}/cashbook/day/${count.id}`);
    assert.equal(body.base_revision, 8);
    assert.equal(body.opening_minor, null);
    assert.equal(body.counted_minor, null);
    return Response.json({ ...body, kind: "day", id: count.id, revision: 9 });
  };
  assert.deepEqual(await correctWebTransaction(place, expense, { ...expense, amount_minor: 40 }, laterExpense), {
    ok: false, reason: "changed",
  });
  assert.equal(attempts, 0);
  assert.deepEqual(await correctWebTransaction(place, expense, "delete"), { ok: false, reason: "changed" });
  assert.deepEqual(await correctWebCashRecord(place, count, "delete", null), { ok: false, reason: "changed" });
  const cleared = await correctWebCashRecord(place, count, "delete");
  assert.ok(cleared.ok && cleared.state === "saved");
  assert.equal(cleared.row.revision, 9);
  const source = {
    source: "private" as const, id: crypto.randomUUID(), name: "Ali", direction: "in" as const,
    currency: "AFN", amount_minor: 200, occurred_at_ms: 100, method: null, pending: 0,
  };
  const newerMark = cashChange({ ...source, kind: "private", cash: false }, source.id, 8);
  assert.deepEqual(await classifyWebCashSource(place, source, true, null, newerMark), { ok: false, reason: "changed" });
  assert.equal(attempts, 2);
});

test("bill corrections preserve the number and sign only the change to its balance", async () => {
  const { session, vaultID, signal } = context();
  const bill = {
    ...initial, amount_minor: 73, date: "2026-12-16", stock,
    bill: {
      number: "24", customer: "Ali", customer_id: crypto.randomUUID(),
      relationship_id: crypto.randomUUID(), entry_id: crypto.randomUUID(),
      items: [{ ...stock[0], name: "Tea" }], discount_minor: 0, paid_minor: 0,
    },
  };
  const input = { date: "2026-12-17", items: bill.bill.items, discountMinor: 0, paidMinor: 21 };
  const amended = prepareWebBillEdit(bill, input);
  assert.ok(amended.ok);
  const { change, baseMutationId, balanceCorrection } = amended.edit;
  assert.equal(baseMutationId, bill.mutation_id);
  assert.equal(change.base_revision, bill.revision);
  assert.equal(change.bill?.number, "24");
  assert.deepEqual(change.stock, stock);
  const amendment = billDraft({ ...change, revision: change.base_revision }, 1, balanceCorrection);
  assert.deepEqual(amendment, {
    eventID: change.mutation_id, target: bill.bill.entry_id, relationship: bill.bill.relationship_id,
    type: "entry_amended", payload: {
      bill_balance: true, changes: { amount_afn: 0.52, occurred_at_ms: Date.parse("2026-12-17T12:00:00Z") },
    },
  });
  const paid = prepareWebBillEdit(bill, { ...input, paidMinor: 73 });
  assert.ok(paid.ok);
  assert.equal(paid.edit.change.bill?.entry_id, undefined);
  const deletion = billDraft(
    { ...paid.edit.change, revision: paid.edit.change.base_revision }, 1, paid.edit.balanceCorrection,
  );
  assert.equal(deletion.type, "entry_deleted");
  assert.equal(deletion.target, bill.bill.entry_id);

  const fullyPaid = { ...bill, bill: { ...bill.bill, paid_minor: 73, entry_id: undefined } };
  const newBalance = prepareWebBillEdit(fullyPaid, input);
  assert.ok(newBalance.ok);
  assert.equal(newBalance.edit.balanceCorrection?.type, "entry_created");
  assert.equal(newBalance.edit.balanceCorrection?.entryId, newBalance.edit.change.bill?.entry_id);
  const checkout = {
    ...fullyPaid, bill: { ...fullyPaid.bill, checkout_id: crypto.randomUUID(), checkout_size: 2 },
  };
  assert.deepEqual(prepareWebBillEdit(checkout, input), { ok: false, reason: "checkout_payment_locked" });

  let conflict = false;
  globalThis.fetch = async (url, request) => {
    assert.equal(new URL(String(url)).pathname, `/v1/vaults/${vaultID}/transactions/${bill.id}`);
    const { base_revision, ...values } = JSON.parse(String(request?.body));
    assert.equal(base_revision, bill.revision);
    assert.equal(values.date, "2026-12-17");
    assert.equal(values.bill.number, "24");
    assert.equal(values.payment_method, "bank");
    if (conflict) return Response.json({ error_code: "transaction_conflict" }, { status: 409 });
    return Response.json({ ...values, id: bill.id, revision: base_revision + 1 });
  };
  const place = { session, signal, ledger: { vault_id: vaultID } as Parameters<typeof editWebBill>[0]["ledger"] };
  const fullyPaidEdit = { ...input, paidMinor: 73, paymentMethod: "bank" as const };
  const saved = await editWebBill(place, fullyPaid, fullyPaidEdit);
  assert.ok(saved.ok && saved.state === "saved");
  conflict = true;
  assert.deepEqual(await editWebBill(place, fullyPaid, fullyPaidEdit), { ok: false, reason: "changed" });
});

test("stock times survive both feeds and acknowledgments without entering writes", async () => {
  const adjustment = { kind: "adjustment" as const, product_id: stock[0].product_id,
    date: initial.date, note: "count", delta_milli: 2000 };
  const id = crypto.randomUUID();
  const change = inventoryChange(adjustment, id, 0);
  const row = { ...adjustment, id, mutation_id: change.mutation_id, revision: 2, recorded_at_us: 1100 };
  globalThis.fetch = async () => Response.json(row);
  const saved = await saveInventory(context(), change);
  assert.equal(saved.recorded_at_us, 1100);
  assert.ok(!("recorded_at_us" in inventoryChange(saved, id, 2)));
  globalThis.fetch = async () => Response.json({ records: [row], has_more: false, permissions: [] });
  assert.equal((await readInventory(context(), 0)).rows[0].recorded_at_us, 1100);
  globalThis.fetch = async () => Response.json({ can_access_transactions: true, permissions: [],
    transactions: [{ ...initial, stock, recorded_at_us: 1101 }], has_more: false });
  const sale = (await readTransactions(context(), 0)).rows[0];
  assert.equal(sale.recorded_at_us, 1101);
  assert.ok(!("recorded_at_us" in transactionChange(sale, sale)));
});

test("stock undo confirms an opposite adjustment and reuses its identity after a lost reply", async () => {
  const { session, vaultID } = context();
  const original = {
    kind: "adjustment" as const, id: crypto.randomUUID(), revision: 7,
    mutation_id: crypto.randomUUID(), product_id: stock[0].product_id,
    delta_milli: 2400, note: "count", date: "2026-12-16",
  };
  const reversalId = crypto.randomUUID();
  const mutations: string[] = [];
  const rows: Array<typeof original & { undoes_adjustment_id: string }> = [];
  let cause = "lost";
  globalThis.fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (init?.method !== "PUT") {
      assert.equal(path, `/v1/vaults/${vaultID}/inventory`);
      return Response.json({
        records: [original, ...rows], has_more: false,
        permissions: ["inventory.read", "inventory.manage"], supports_adjustment_undo: true,
      });
    }
    assert.equal(path, `/v1/vaults/${vaultID}/inventory/adjustment/${original.id}/undo`);
    const { expected_revision, mutation_id } = JSON.parse(String(init.body));
    assert.equal(expected_revision, 7);
    mutations.push(mutation_id);
    if (cause === "lost") throw new Error("lost reply");
    if (cause === "already")
      return Response.json({ error_code: "adjustment_already_undone", reversal_id: reversalId }, { status: 409 });
    const reversal = {
      ...original, id: reversalId, revision: 8, mutation_id, delta_milli: -original.delta_milli,
      undoes_adjustment_id: original.id,
    };
    rows.push(reversal);
    return Response.json(reversal);
  };
  assert.deepEqual(await readAdjustmentUndoState(session, vaultID, original.id), {
    state: "available", revision: 7,
  });
  assert.deepEqual(await undoInventoryAdjustment(session, vaultID, original.id, 6), { ok: false, reason: "changed" });
  assert.deepEqual(await undoInventoryAdjustment(session, vaultID, original.id, 7), { ok: false, reason: "pending" });
  assert.deepEqual(await readAdjustmentUndoState(session, vaultID, original.id), { state: "pending", revision: 7 });
  cause = "";
  assert.deepEqual(await undoInventoryAdjustment(session, vaultID, original.id, 7), { ok: true, reversalId });
  assert.deepEqual(mutations, [mutations[0], mutations[0]]);
  assert.deepEqual(await readAdjustmentUndoState(session, vaultID, reversalId), {
    state: "is_undo", originalId: original.id,
  });
  assert.deepEqual(await undoInventoryAdjustment(session, vaultID, original.id, 7), {
    ok: false, reason: "already_undone", reversalId,
  });
  cause = "already";
  assert.deepEqual(await undoInventoryAdjustment(session, vaultID, original.id, 7, {
    snapshot: { rows: [original], permissions: ["inventory.manage"], supportsAdjustmentUndo: true },
  }), { ok: false, reason: "already_undone", reversalId });
  assert.deepEqual(await readAdjustmentUndoState(session, vaultID, original.id, {
    snapshot: { rows: [original], permissions: ["inventory.read"], supportsAdjustmentUndo: false },
  }), { state: "unavailable", reason: "not_available_yet" });
  assert.deepEqual(await readAdjustmentUndoState(session, vaultID, initial.id, {
    snapshot: {
      rows: [original], transactionIds: new Set([initial.id]),
      permissions: ["inventory.manage"], supportsAdjustmentUndo: true,
    },
  }), { state: "unavailable", reason: "not_adjustment" });
});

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
  // The copy of an older page has no exchange rate, and the server puts it back.
  const [line] = stock;
  const items = [{ name: "Tea", ...line, price_quote: "USD:1/64" }];
  const saved: Transaction = {
    ...initial, stock: [line], bill: { customer: "", items, discount_minor: 44, paid_minor: 29 },
  };
  const plain = { ...saved, bill: { ...saved.bill!, items: [{ name: "Tea", ...line }] } };
  const removal = transactionChange(plain, null);
  const removed = { ...saved, ...removal, bill: saved.bill, revision: saved.revision + 1 };
  assert.ok(confirmsTransaction(removed, removal));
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
  let versionChecked = false;
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith("/v1/sync/ledger?vault_id=" + vaultID)) {
      assert.equal(requests.length, 1);
      versionChecked = true;
      return Response.json({ vault_id: vaultID, role: "owner", people: [], entries: [], rial_version: 0 });
    }
    if (String(input).endsWith(`/v1/vaults/${vaultID}/shared-customer-list-preferences`))
      return Response.json({ preferences: [] });
    assert.ok(String(input).endsWith("/inventory/shared/" + id));
    assert.equal(init?.method, "PUT");
    assert.equal(versionChecked, requests.length === 1);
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
