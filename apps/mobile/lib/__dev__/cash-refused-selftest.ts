// An expense whose deletion the server does not accept: the app's own database, sync and
// Undo, and the list of the cash book over them. The day's total and the line agree at
// every step, and the reason is there.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { database, databaseErrors, lib, phone, signIn, startApp } from "./headless-phone";
import { compileUI, settleUI, uiHooks } from "./ui-fixture";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const DAY = "2026-02-10";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-cash-"));

const server = { revision: 0, refuse: null as [number, string] | null, changed: [] as unknown[] };
phone.server = (method, url, init) => {
  const id = method === "PUT" && url.match(/\/transactions\/([^/]+)$/)?.[1];
  if (id) {
    const { base_revision, ...fields } = JSON.parse(String(init.body));
    if (fields.deleted && server.refuse) {
      const [status, error_code] = server.refuse;
      return Response.json({ error: "x", error_code }, { status });
    }
    return { ...fields, id, deleted: !!fields.deleted, revision: ++server.revision };
  }
  if (url.endsWith("/transactions"))
    return {
      can_access_transactions: true,
      can_read_inventory: true,
      supports_cashbook: true,
      supports_stock_costs: false,
      has_more: false,
      permissions: ["entry.create", "entry.amend", "entry.delete"],
      transactions: server.changed.splice(0),
    };
  if (url.endsWith("/cashbook")) return { records: [], has_more: false };
  if (url.endsWith("/inventory"))
    return { records: [], has_more: false, permissions: [], transaction_stock_milli: {} };
  return undefined;
};

async function main() {
  const { installId } = await startApp(dir);
  await signIn(ACCOUNT, installId);
  const db = lib("db") as typeof import("../db");
  const tx = lib("db-tx") as typeof import("../db-tx");
  const store = lib("transaction-store") as typeof import("../transaction-store");
  const cash = lib("cash-book-store") as typeof import("../cash-book-store");
  const undo = lib("deletion-undo") as typeof import("../deletion-undo");
  await db.createSelfProfile("Owner", "Shop", null, "AFN", ["AFN", "USD"]);
  tx.setLocalSelfUserIdCache((await db.getLocalSelf())!.user_id);
  const vault = tx.getActiveVaultIdSync();
  const session = await (lib("auth") as typeof import("../auth")).captureCurrentSession();
  const sync = () =>
    (lib("transaction-sync") as typeof import("../transaction-sync")).syncTransactions(vault);
  const book = () => cash.readCashBook(session, vault, "AFN", DAY);

  for (const [refuse, reason, elsewhere] of [
    [[403, "insufficient_role"], "role", false],
    [[400, "invalid_request"], "refused", false],
    [[422, "period_closed"], "refused", false],
    [[409, "transaction_conflict"], "changed", true],
    [null, null, false],
  ] as const) {
    const id = await store.writeTransaction(session, vault, {
      kind: "expense",
      date: DAY,
      currency: "AFN",
      category: "Rent",
      note: "",
      amount_minor: 7000,
      payment_method: "cash",
    });
    await sync();
    const expected = (await store.readTransactions(session, vault)).rows.find((row) => row.id === id)!;
    assert.equal(expected.status, "saved");

    // The page: the hook that holds its struck lines, on what the book says.
    const hooks = uiHooks();
    const { useDeletedLines, withDeleted, lineKey } = compileUI("../use-deleted-lines", {
      react: hooks.react,
      "./deletion-undo": undo,
      "expo-router": {
        useFocusEffect: (run: () => () => void) => hooks.react.useEffect(run, [run]),
      },
    }) as typeof import("../use-deleted-lines");
    const said: string[] = [];
    let data = await book();
    const before = data.day.spent;
    let mark!: ReturnType<typeof useDeletedLines>["mark"];
    let listed: ReturnType<typeof withDeleted> = [];
    const show = async () => {
      data = await book();
      const render = () =>
        hooks.render(() => {
          const held = useDeletedLines("shop", { rows: data.rows, currency: "AFN", date: DAY }, (why) =>
            said.push(why),
          );
          mark = held.mark;
          listed = withDeleted(data.rows, held.lines, "AFN", DAY);
          return { type: "View", props: {} };
        });
      render();
      // The answer about a line comes from the database.
      for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done));
      await settleUI();
      render();
    };
    const line = () => listed.find(({ row }) => row.id === id);
    await show();
    const row = line()!.row;

    server.refuse = refuse && [...refuse];
    const begun = await undo.begin({ kind: "transaction", id, expected });
    assert.ok(begun.ok);
    mark(lineKey(row), {
      row,
      currency: "AFN",
      undo: { token: begun.token, until: begun.undoUntil },
    });
    await show();
    assert.ok(line()!.deleted, "Struck through");
    assert.equal(data.day.spent, before - 7000n, "And not in the total");

    if (elsewhere)
      server.changed = [
        {
          ...Object.fromEntries(
            Object.entries(expected).filter(([name]) => name !== "status" && name !== "server"),
          ),
          amount_minor: 9000,
          mutation_id: crypto.randomUUID(),
          revision: ++server.revision,
        },
      ];
    // The time for Undo is over, and the server answers.
    await undo.finalizeDeletionUndoForVault(vault);
    await sync();
    await show();
    server.refuse = null;
    if (!reason) {
      assert.ok(line()!.deleted, "Accepted: it stays struck through until the next visit");
      assert.equal(data.day.spent, before - 7000n);
      assert.deepEqual(said, []);
    } else {
      assert.equal(line()!.deleted, undefined, "Not deleted, so nothing looks like it");
      assert.equal(line()!.refused, reason);
      assert.deepEqual(said, [reason], "Said once");
      assert.equal(data.day.spent, elsewhere ? before + 2000n : before, "The total counts it again");
      assert.equal(line()!.row.amount, elsewhere ? 9000n : 7000n);
    }
    hooks.unmount();
  }

  // Two empty drawers can have identical figures and versions.
  const drawer = (currency: string, date: string) => cash.readCashBook(session, vault, currency, date);
  const first = "2026-02-01", second = "2026-02-03", last = "2026-02-06";
  const usd = await drawer("USD", first);
  const fallback = await drawer("EUR", first);
  assert.equal(usd.currency, "USD");
  assert.equal(fallback.currency, "AFN");
  const { sameCountBasis } = lib("cash-count") as typeof import("../cash-count");
  assert.ok(!sameCountBasis(usd.day, fallback.day));
  assert.ok(!sameCountBasis(usd.day, fallback.day, usd.currency, fallback.currency));
  for (const [from, to] of [[usd, fallback], [fallback, usd]]) {
    await assert.rejects(
      cash.changeCash(session, vault, to.currency, { day: from.day, opening: 0, counted: 50000 }),
      { code: "changed" },
    );
    const { day } = await drawer(to.currency, first);
    assert.equal(day.counted, null);
    assert.equal(day.explicitOpening, null);
  }

  // Removing the first count preserves the written opening and the later count.
  await cash.changeCash(session, vault, "USD", { day: usd.day, opening: null, counted: 50000 });
  await cash.changeCash(session, vault, "AFN", {
    day: fallback.day, opening: 100000, counted: 150000,
  });
  await cash.changeCash(session, vault, "AFN", {
    day: (await drawer("AFN", second)).day, opening: null, counted: 120000,
  });
  const drop = async (date: string) => {
    const { day } = await drawer("AFN", date);
    const edit = { day, opening: day.explicitOpening, counted: null };
    await cash.changeCash(session, vault, "AFN", edit);
    await assert.rejects(cash.changeCash(session, vault, "AFN", edit), { code: "changed" });
  };
  await drop(first);
  assert.equal((await drawer("AFN", first)).day.explicitOpening, 100000);
  assert.equal((await drawer("AFN", second)).day.opening, 100000n);
  assert.equal((await drawer("AFN", last)).day.opening, 120000n);
  await drop(second);
  assert.equal((await drawer("AFN", last)).day.opening, 100000n);
  assert.equal((await drawer("USD", last)).day.opening, 50000n);
  assert.deepEqual(databaseErrors, []);
  console.log("PASS cash refused: a deletion the server does not accept, on a real database");
}
main()
  .catch((error) => {
    console.error(error, databaseErrors);
    process.exitCode = 1;
  })
  .finally(() => {
    database?.close();
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit();
  });
