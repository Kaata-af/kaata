import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import * as notSentSql from "../tabs/not-sent-sql";
import { compileUI } from "./ui-fixture";
import type * as NotSent from "../tabs/not-sent";
import * as direction from "../tabs/direction";
import * as wire from "../tabs/wire";
import * as receipt from "../receipt-method";
import * as events from "../tabs/events";
import * as roles from "../vault-roles";
import { Mutex } from "../util/mutex";
import { migrateSharedTabBindings } from "../shared-tab-bindings-migration";
import type { SQLiteTx } from "../db-tx";

async function main() {
  const sql = new DatabaseSync(":memory:");
  const db = {
    async execAsync(query: string) {
      sql.exec(query);
    },
    async getAllAsync(query: string, ...args: SQLInputValue[]) {
      return sql.prepare(query).all(...args);
    },
    async getFirstAsync(query: string, ...args: SQLInputValue[]) {
      return sql.prepare(query).get(...args) ?? null;
    },
  } as unknown as SQLiteTx;
  const source = readFileSync(new URL("../db.ts", import.meta.url), "utf8");
  try {
    for (const migration of ["028", "029"]) {
      const ddl = source.match(
        new RegExp(
          "async function runMigration" +
            migration +
            "[\\s\\S]+?db\\.execAsync\\(`([\\s\\S]+?)`\\)",
        ),
      )?.[1];
      assert.ok(ddl);
      sql.exec(ddl);
    }
    sql.exec(`CREATE TABLE tab_settlements(tab_id TEXT REFERENCES tab_links(tab_id));
              CREATE TABLE relationships(id TEXT, vault_id TEXT, archived_at INTEGER);
              INSERT INTO relationships VALUES ('person', 'vault', NULL), ('other', 'vault', NULL);
              INSERT INTO tab_links(tab_id,vault_id,relationship_id,role,currency,linked_at,closed_at)
                VALUES ('afn','vault','person','b','AFN',0,NULL),
                       ('usd','vault','person','a','USD',0,20),
                       ('other','vault','other','b','AFN',0,NULL),
                       ('elsewhere','elsewhere','person','a','AFN',0,20);`);
    await migrateSharedTabBindings(db);
    const payload = JSON.stringify({
      _local: { account_id: "account" },
      direction: "a_to_b",
      amount: "12.34",
      note: "Paid by transfer",
      receipt_method: "bank",
      occurred_at_ms: 1000,
    });
    for (const [id, tab, vault, op, serialized, reason] of [
      ["one", "afn", "vault", "append", payload, "role_insufficient"],
      ["two", "usd", "vault", "append", payload, "credit_limit_exceeded"],
      ["pending", "afn", "vault", "append", payload, "role_insufficient"],
      ["sent", "afn", "vault", "append", payload, "role_insufficient"],
      ["accept", "afn", "vault", "accept", payload, "review_final"],
      ["other", "other", "vault", "append", payload, "role_insufficient"],
      ["elsewhere", "elsewhere", "elsewhere", "append", payload, "role_insufficient"],
      ["other-account", "afn", "vault", "append", '{"account_id":"other"}', "forbidden"],
      ["nested", "afn", "vault", "append", payload.replace('"account"', '"other"'), "forbidden"],
    ]) {
      sql
        .prepare(
          `INSERT INTO tab_failed_ops(id,tab_id,vault_id,op,payload,created_at,reason)
                   VALUES (?,?,?,?,?,2000,?)`,
        )
        .run(id, tab, vault, op, serialized, reason);
    }
    sql
      .prepare(
        `INSERT INTO tab_outbox (id,tab_id,vault_id,op,payload,created_at)
                 VALUES ('pending','afn','vault','append',?,2000)`,
      )
      .run(payload);
    sql.exec(`INSERT INTO tab_entries(id,tab_id,seq,rev,created_by,direction,amount_minor,kind,
                occurred_at,created_at,status)
              VALUES ('sent','afn',1,1,'b','a_to_b',1234,'entry',1000,2000,'accepted')`);
    let role: roles.VaultRole = "owner";
    let vault = "vault";
    const session = { jwt: "fixture", accountId: "account" };
    class SessionChangedError extends Error {}
    const api: typeof NotSent = compileUI("../tabs/not-sent", {
      "../auth": {
        captureCurrentSession: async () => session,
        applyForCurrentSession: async (_: unknown, work: () => Promise<unknown>) => work(),
        SessionChangedError,
      },
      "../db-tx": {
        getActiveVaultIdSyncMaybe: () => vault,
        getDb: async () => db,
        isLimitedVault: () => false,
      },
      "../limited-access": { restrictedVisibility: () => false },
      "../projection": { applyEventMutex: new Mutex() },
      "../tally-note-policy": { readCurrentTallyNoteRole: async () => role },
      "../vault-custom-role-policy": {
        readCachedCustomRole: async () => null,
        customRoleAllowsAction: () => true,
      },
      "../receipt-method": receipt,
      "../vault-roles": roles,
      "./direction": direction,
      "./events": events,
      "./not-sent-sql": notSentSql,
      "./wire": wire,
    });
    const customer = { vaultId: "vault", relationshipId: "person" };
    const list = await api.listNotSentTallies(customer);
    assert.ok(list.ok);
    assert.deepEqual(list.value, [
      {
        id: "one",
        tabId: "afn",
        amountMinor: 1234,
        direction: "payment",
        occurredAtMs: 1000,
        note: "Paid by transfer",
        currency: "AFN",
        method: "bank",
        refusalCode: "role_insufficient",
      },
      {
        id: "two",
        tabId: "usd",
        amountMinor: 1234,
        direction: "debt",
        occurredAtMs: 1000,
        note: "Paid by transfer",
        currency: "USD",
        method: "bank",
        refusalCode: "credit_limit_exceeded",
      },
    ]);
    assert.deepEqual(await api.listNotSentTallies(customer, { currency: "USD" }), {
      ok: true,
      value: [list.value[1]],
    });
    assert.deepEqual(await api.dismissNotSentTallies(customer, "nested"), { ok: false, reason: "missing" });
    assert.deepEqual(await api.dismissNotSentTallies(customer, "pending"), {
      ok: false,
      reason: "pending",
    });
    assert.deepEqual(await api.dismissNotSentTallies(customer, "sent"), {
      ok: false,
      reason: "already_sent",
    });
    role = "clerk";
    assert.deepEqual(await api.dismissNotSentTallies(customer, "one"), {
      ok: false,
      reason: "forbidden",
    });
    role = "owner";
    vault = "elsewhere";
    assert.deepEqual(await api.dismissNotSentTallies(customer), { ok: false, reason: "changed" });
    vault = "vault";
    assert.deepEqual(await api.dismissNotSentTallies(customer, "one"), {
      ok: true,
      value: ["one"],
    });
    assert.deepEqual(await api.dismissNotSentTallies(customer), { ok: true, value: ["two"] });
    assert.deepEqual(await api.dismissNotSentTallies(customer), { ok: true, value: [] });
    assert.deepEqual(await api.listNotSentTallies(customer), { ok: true, value: [] });
    assert.deepEqual(
      sql
        .prepare(
          "SELECT id FROM tab_failed_ops WHERE json_extract(payload,'$._kaata_dismissed')=1 ORDER BY id",
        )
        .all()
        .map((row) => row.id),
      ["one", "two"],
    );
    assert.equal(sql.prepare("SELECT count(*) AS count FROM tab_failed_ops").get()?.count, 9);
    assert.equal(sql.prepare("SELECT count(*) AS count FROM tab_outbox").get()?.count, 1);
    assert.equal(sql.prepare("SELECT count(*) AS count FROM tab_entries").get()?.count, 1);
    console.log("PASS refused append prefill, terminal dismissal and scoped receipt preservation");
  } finally {
    sql.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
