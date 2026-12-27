import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { compileUI, deferred } from "./ui-fixture";
import * as schedule from "../recurring-schedule";
import type * as RecurringStore from "../recurring-store";
import { Mutex } from "../util/mutex";

async function main() {
  const sql = new DatabaseSync(":memory:");
  sql.exec("CREATE TABLE app_meta(key TEXT PRIMARY KEY,value TEXT)");
  const db = {
    async getAllAsync(query: string, ...args: SQLInputValue[]) {
      return sql.prepare(query).all(...args);
    },
    async withTransactionAsync(work: () => Promise<void>) {
      sql.exec("BEGIN");
      try {
        await work();
        sql.exec("COMMIT");
      } catch (err) {
        sql.exec("ROLLBACK");
        throw err;
      }
    },
  };
  const vaultId = randomUUID();
  let device = randomUUID();
  const originalDevice = device;
  const session = { accountId: randomUUID(), bindingVersion: 1, jwt: "test" };
  let fail = false;
  let wait: Promise<void> | undefined;
  let announced: (() => void) | undefined;
  const writes: string[] = [];
  const posted = new Set<string>();
  class SessionChangedError extends Error {}
  class TransactionAccessError extends Error {}
  const store: typeof RecurringStore = compileUI("../recurring-store", {
    "expo-crypto": {
      randomUUID,
      CryptoDigestAlgorithm: { SHA256: "sha256" },
      digestStringAsync: async (algo: string, value: string) =>
        createHash(algo).update(value).digest("hex"),
    },
    "./auth": {
      SessionChangedError,
      captureCurrentSession: async () => session,
      applyForUnchangedLocalSession: async (_: unknown, work: () => Promise<unknown>) => work(),
    },
    "./customer-reminders": { reminderOwnerScope: () => `account:${session.accountId}` },
    "./currency": { getEnabledCurrencies: async () => ["AFN"] },
    "./currency-scope": { requireCurrencyCode: (value: string) => value },
    "./db-tx": {
      getActiveVaultIdSyncMaybe: () => vaultId,
      getDb: async () => db,
      isLimitedVault: () => false,
      getAppMetaInTx: async (_: unknown, key: string) =>
        sql.prepare("SELECT value FROM app_meta WHERE key=?").get(key)?.value ?? null,
      setAppMetaInTx: async (_: unknown, key: string, value: string) =>
        sql.prepare("INSERT OR REPLACE INTO app_meta VALUES(?,?)").run(key, value),
    },
    "./limited-access": {},
    "./money": {},
    "./person-currency": {},
    "./projection": { applyEventMutex: new Mutex() },
    "./receipt-method": { isMetal: () => false },
    "./reminder-device": {
      getReminderDeviceId: async () => device,
      getReminderDeviceIdSync: () => device,
    },
    "./recurring-schedule": schedule,
    "./tally-note-policy": {},
    "./transaction-view": {},
    "./vault-custom-role-policy": {},
    "./vault-roles": {},
    "./transaction-store": {
      TransactionAccessError,
      reportBookAccess: async () => ({ canCreate: true, canAccessTransactions: true }),
      writeTransaction: async (
        _session: unknown,
        _vault: unknown,
        input: { amount_minor: number },
        _original: unknown,
        _attachments: unknown,
        identity: { entryId: string; onPosted: (tx: typeof db) => Promise<void> },
      ) => {
        assert.equal(input.amount_minor, 300000);
        writes.push(identity.entryId);
        announced?.();
        await wait;
        if (fail) throw new Error("lost before write");
        await db.withTransactionAsync(async () => {
          await identity.onPosted(db);
        });
        posted.add(identity.entryId);
        return identity.entryId;
      },
    },
    "./transaction-sync": { notifyTransactions() {}, async syncTransactions() {} },
  });

  try {
    const today = schedule.localRecurringDate();
    const future = new Date(`${today}T00:00:00Z`);
    future.setUTCDate(future.getUTCDate() + 7);
    const nextDate = future.toISOString().slice(0, 10);
    const edit = {
      template: {
        kind: "transaction",
        direction: "income",
        currency: "AFN",
        category: "Rental income",
        note: "New terms",
      },
      schedule: {
        mode: "repeat",
        amountMinor: 42525,
        startDate: nextDate,
        pattern: { frequency: "weekly" },
      },
      nextDate,
      notification: "due",
    } satisfies RecurringStore.RecurringPlanEdit;
    const id = await store.saveRecurringPlan(
      vaultId,
      { kind: "transaction", direction: "expense", currency: "AFN", category: "Rent", note: "" },
      { mode: "repeat", amountMinor: 300000, startDate: today, pattern: { frequency: "daily" } },
      "off",
    );
    assert.equal(posted.size, 0, "saving a schedule creates no money entry");
    const before = await store.getRecurringPlanForEdit(vaultId, id);
    assert.ok(before.ok);
    assert.deepEqual(await store.updateReviewedRecurringPlan(before.value, edit), {
      ok: false,
      reason: "due",
    });
    const oldPlan = sql.prepare("SELECT key,value FROM app_meta").get()!;
    device = randomUUID();
    assert.deepEqual(
      await store.listRecurringPlans(),
      [],
      "a copied database cannot activate rules on another phone",
    );
    await assert.rejects(store.postRecurringOccurrence(id, today));
    device = originalDevice;
    fail = true;
    await assert.rejects(store.postRecurringOccurrence(id, today), /lost before write/);
    assert.equal((await store.listRecurringPlans())[0].posting, true);
    assert.deepEqual(await store.updateReviewedRecurringPlan(before.value, edit), {
      ok: false,
      reason: "posting",
    });
    assert.deepEqual(await store.deleteReviewedRecurringPlan(before.value), {
      ok: false,
      reason: "posting",
    });
    await assert.rejects(store.skipRecurringOccurrence(id, today));
    fail = false;
    const began = deferred<void>();
    const finish = deferred<void>();
    announced = () => began.resolve();
    wait = finish.promise;
    const first = store.postRecurringOccurrence(id, today);
    await began.promise;
    assert.deepEqual(await store.updateReviewedRecurringPlan(before.value, edit), {
      ok: false,
      reason: "posting",
    });
    assert.equal(await store.postRecurringOccurrence(id, today), "pending");
    finish.resolve();
    assert.equal(await first, "posted");
    assert.equal(await store.postRecurringOccurrence(id, today), "already");
    assert.equal(posted.size, 1);
    assert.notEqual((await store.listRecurringPlans())[0].dueDate, today);
    sql.prepare("INSERT OR REPLACE INTO app_meta VALUES(?,?)").run(oldPlan.key, oldPlan.value);
    assert.equal(await store.postRecurringOccurrence(id, today), "posted");
    assert.equal(posted.size, 1, "replaying a stale cursor uses the original financial row ID");
    assert.equal(
      new Set(writes).size,
      1,
      "failed, concurrent and restored reviews address one entry",
    );
    const moved = await store.updateReviewedRecurringPlan(before.value, edit);
    assert.ok(!moved.ok && moved.reason === "changed" && moved.fresh);
    assert.ok(moved.fields.includes("dueDate"));
    const active = await store.getRecurringPlanForEdit(vaultId, id);
    assert.ok(active.ok);
    let changes = 0;
    const unsubscribe = store.onRecurringChanged(() => changes++);
    assert.deepEqual(
      await store.updateReviewedRecurringPlan(active.value, {
        ...edit,
        template: { ...edit.template, currency: "USD" },
      }),
      { ok: false, reason: "currency_disabled" },
    );
    const updated = await store.updateReviewedRecurringPlan(active.value, edit);
    assert.ok(updated.ok);
    const mixed = { ...active.value, ref: updated.value.ref };
    const conflict = await store.updateReviewedRecurringPlan(mixed, edit);
    assert.ok(!conflict.ok && conflict.reason === "changed" && conflict.fresh);
    assert.ok(conflict.fields.includes("amountMinor") && conflict.fields.includes("category"));
    assert.deepEqual(conflict.fresh, updated.value);
    assert.deepEqual(await store.deleteReviewedRecurringPlan(mixed), conflict);
    const draft = { ...updated.value, template: {kind:"tally" as const, personId:randomUUID(),
      direction:"debt" as const, note:"", currency:"AFN"} };
    const other = await store.updateReviewedRecurringPlan(draft, edit);
    assert.ok(!other.ok && other.reason === "changed" && other.fields?.includes("personId"));
    assert.deepEqual(updated.value.template, edit.template);
    assert.equal(updated.value.schedule.amountMinor, 42525);
    assert.equal(updated.value.dueDate, nextDate);
    assert.equal((await store.listRecurringNotificationPlans())[0].dueDate, nextDate);
    assert.equal(posted.size, 1);
    assert.deepEqual(await store.deleteReviewedRecurringPlan(updated.value), {
      ok: true,
      value: undefined,
    });
    assert.deepEqual(await store.listRecurringNotificationPlans(), []);
    assert.deepEqual(await store.getRecurringPlanForEdit(vaultId, id), {
      ok: false,
      reason: "missing",
    });
    await assert.rejects(store.postRecurringOccurrence(id, today));
    assert.equal(sql.prepare("SELECT value FROM app_meta").get()?.value, "deleted");
    assert.equal(changes, 3, "edit, delete and attempted post notify the coordinator");
    unsubscribe();
    const overdue = await store.saveRecurringPlan(
      vaultId, edit.template, { ...edit.schedule, startDate: today }, "due",
    );
    await store.setRecurringPaused(overdue, true);
    const paused = await store.getRecurringPlanForEdit(vaultId, overdue);
    assert.ok(paused.ok);
    await assert.rejects(store.skipRecurringOccurrence(overdue, today));
    const edited = await store.updateReviewedRecurringPlan(paused.value, edit);
    assert.ok(edited.ok);
    assert.equal(edited.value.paused, true);
    assert.equal(edited.value.dueDate, nextDate);
    assert.equal(posted.size, 1);
    console.log("PASS recurring plan isolation, retry, editing, notification refresh and deletion");
  } finally {
    sql.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
