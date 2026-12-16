// In-memory SQLite + simulated two-phone responses. No Expo app or live account.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { compileUI } from "./ui-fixture";
import { Mutex } from "../util/mutex";
import * as model from "../transaction-model";
import { transactionCopy } from "../transaction-copy";
import {
  formatTransactionAmount,
  transactionDay,
  transactionSearch,
  transactionTime,
  transactionTotals,
} from "../transaction-view";

const sale: model.TransactionInput = {
  kind: "sale",
  amount_minor: 29,
  currency: "AFN",
  category: "Food",
  date: "2024-02-29",
  note: "Bread",
};
const example: model.BookTransaction = {
  ...sale,
  deleted: false,
  id: randomUUID(),
  revision: 1,
  mutation_id: randomUUID(),
  status: "saved",
};

async function main() {
  const mixed: model.BookTransaction[] = [
    example,
    { ...example, kind: "income", amount_minor: 51 },
    { ...example, kind: "purchase", amount_minor: 9 },
    { ...example, kind: "expense", amount_minor: 12 },
    { ...example, currency: "IRT" },
    { ...example, deleted: true },
  ];
  assert.deepEqual(transactionTotals(mixed, "AFN"), {
    income: BigInt(80),
    expenses: BigInt(21),
    net: BigInt(59),
  });
  assert.equal(formatTransactionAmount(-345020), "−3,450.20");
  assert.equal(formatTransactionAmount(BigInt("9007199254740993")), "90,071,992,547,409.93");
  assert.equal(transactionDay(transactionTime(sale.date)), sale.date);
  assert.deepEqual(transactionSearch([example], "food ۰٫۲۹", transactionCopy.en), [example]);
  for (const invalid of [
    { amount_minor: -1 },
    { amount_minor: 0 },
    { amount_minor: 1.5 },
    { amount_minor: 1000000000000 },
    { date: "2026-02-29" },
    { date: "1899-01-01" },
    { note: "\0" },
    { category: "a".repeat(61) },
    { currency: "usd" },
    { kind: "debt" },
  ])
    assert.throws(() => model.transactionInput({ ...sale, ...invalid } as model.TransactionInput));
  const sql = new DatabaseSync(":memory:");
  const schema = readFileSync(require.resolve("../db"), "utf8").match(
    /CREATE TABLE IF NOT EXISTS book_transactions [^`]+/,
  )?.[0];
  assert.ok(schema);
  sql.exec(schema);
  sql.exec("CREATE TABLE app_meta(key TEXT PRIMARY KEY,value TEXT)");
  const db = {
    runAsync: async (query: string, ...args: SQLInputValue[]) => sql.prepare(query).run(...args),
    getFirstAsync: async (query: string, ...args: SQLInputValue[]) =>
      sql.prepare(query).get(...args),
    getAllAsync: async (query: string, ...args: SQLInputValue[]) => sql.prepare(query).all(...args),
    withTransactionAsync: async (fn: () => Promise<void>) => {
      sql.exec("BEGIN");
      try {
        await fn();
        sql.exec("COMMIT");
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    },
  };
  const vault = randomUUID();
  const session = { accountId: randomUUID(), jwt: "token", bindingVersion: 1 };
  let active: string = vault,
    limited = false,
    role: string | null = "owner";
  const guard = async (s: typeof session, run: () => Promise<unknown>) => {
    assert.equal(s, session);
    return run();
  };
  const common = {
    "./auth": {
      captureCurrentSession: async () => session,
      applyForCurrentSession: guard,
      applyForUnchangedLocalSession: guard,
    },
    "./db-tx": {
      getDb: async () => db,
      getActiveVaultIdSyncMaybe: () => active,
      isLimitedVault: () => limited,
      getAppMetaInTx: async (_: unknown, key: string) =>
        sql.prepare("SELECT value FROM app_meta WHERE key=?").get(key)?.value ?? null,
      setAppMetaInTx: async (_: unknown, key: string, value: string) =>
        sql.prepare("INSERT OR REPLACE INTO app_meta VALUES(?,?)").run(key, value),
    },
    "./transaction-model": model,
  };
  const store = compileUI("../transaction-store", {
    ...common,
    "expo-crypto": { randomUUID },
    "./projection": { applyEventMutex: new Mutex() },
    "./limited-access": { restrictedVisibility: () => false },
    "./tally-note-policy": { readCurrentTallyNoteRole: async () => role },
    "./vault-custom-role-policy": {
      readCachedCustomRole: async () => null,
      customRoleAllowsAction: () => true,
    },
    "./vault-roles": require("../vault-roles"),
  });
  const write = (
    edit: model.TransactionInput | "delete" | "discard",
    original?: model.BookTransaction,
  ) => store.writeTransaction(session, vault, edit, original);
  const rows = async (): Promise<model.BookTransaction[]> =>
    (await store.readTransactions(session, vault)).rows;
  let remote: model.TransactionRecord | undefined;
  let puts = 0;
  const sync = compileUI(
    "../transaction-sync",
    {
      ...common,
      "./api": { getBackendUrl: async () => "https://fixture.invalid" },
      "./transaction-store": store,
    },
    {
      fetch: async (url: string, init: RequestInit) => {
        const endpoint = "https://fixture.invalid/v1/vaults/" + vault + "/transactions";
        assert.ok(url.startsWith(endpoint));
        if (init.method === "GET") {
          const after = Number(new URL(url).searchParams.get("after"));
          return Response.json({
            transactions: remote && remote.revision > after ? [remote] : [],
            has_more: false,
            permissions: ["entry.create", "entry.amend", "entry.delete"],
          });
        }
        const { base_revision, ...fields } = JSON.parse(String(init.body));
        assert.equal(base_revision, remote?.revision ?? 0);
        assert.equal(init.method, "PUT");
        if (fields.deleted)
          assert.deepEqual(model.transactionInput(fields), model.transactionInput(remote!));
        remote = model.transactionRecord({
          ...fields,
          id: url.split("/").pop(),
          revision: base_revision + 1,
        });
        if (++puts === 1) throw new Error("lost reply");
        return Response.json(remote);
      },
    },
  );
  try {
    await write(sale);
    const [first] = await rows();
    assert.equal(first.status, "pending");
    assert.equal(
      sql.prepare("SELECT value FROM app_meta WHERE key='book_transactions_changes'").get()?.value,
      "1",
      "a sale alone counts as new data for a portable cloud backup",
    );
    await write("delete", first);
    assert.equal((await rows()).length, 0);
    await write(sale);
    await assert.rejects(sync.syncTransactions(vault), /lost reply/);
    await write({ ...sale, amount_minor: 60 }, (await rows())[0]);
    await sync.syncTransactions(vault);
    const [saved] = await rows();
    assert.equal(puts, 2, "only create and its following edit are sent");
    assert.equal(saved.status, "saved");
    assert.equal(saved.amount_minor, 60);
    assert.equal(
      await store.transactionCursor(session, vault),
      1,
      "PUT never skips unread changes",
    );
    await write({ ...sale, amount_minor: 75 }, saved);
    remote = { ...remote!, revision: 3, amount_minor: 71, mutation_id: randomUUID() };
    await sync.syncTransactions(vault);
    const [conflict] = await rows();
    assert.equal(conflict.status, "conflict");
    assert.equal(conflict.amount_minor, 75);
    assert.equal(conflict.server?.amount_minor, 71);
    await assert.rejects(write(sale, saved));
    await write("discard", conflict);
    assert.equal((await rows())[0].amount_minor, 71);
    await write(sale, (await rows())[0]);
    await write("delete", (await rows())[0]);
    await sync.syncTransactions(vault);
    assert.equal((await rows()).length, 0);
    assert.equal(puts, 3);
    role = "viewer";
    await assert.rejects(write(sale));
    role = "clerk";
    await write(sale);
    await assert.rejects(write("delete", (await rows())[0]));
    limited = true;
    await assert.rejects(rows());
    await assert.rejects(write(sale));
    limited = false;
    role = null;
    await assert.rejects(rows());
    role = "owner";
    active = randomUUID();
    await assert.rejects(rows());
    await assert.rejects(write(sale));
  } finally {
    sql.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
