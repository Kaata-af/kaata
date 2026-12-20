import * as Crypto from "expo-crypto";
import { applyForUnchangedLocalSession, captureCurrentSession, type SessionSnapshot } from "./auth";
import { reminderOwnerScope } from "./customer-reminders";
import { getEnabledCurrencies } from "./currency";
import { requireCurrencyCode } from "./currency-scope";
import { restrictedVisibility } from "./limited-access";
import {
  getActiveVaultIdSyncMaybe,
  getAppMetaInTx,
  getDb,
  isLimitedVault,
  setAppMetaInTx,
  type SQLiteTx,
} from "./db-tx";
import { fromMinorUnits } from "./money";
import { getPersonEnabledCurrencies } from "./person-currency";
import { isMetal } from "./receipt-method";
import { getReminderDeviceId, getReminderDeviceIdSync } from "./reminder-device";
import {
  isRecurringDate,
  nextRecurringDate,
  parseRecurringSchedule,
  type RecurringSchedule,
} from "./recurring-schedule";
import { readCurrentTallyNoteRole } from "./tally-note-policy";
import { transactionTime } from "./transaction-view";
import { customRoleAllowsAction, readCachedCustomRole } from "./vault-custom-role-policy";
import { canPerformAction } from "./vault-roles";

export type RecurringNotification = "off" | "due" | "day-before";
export type RecurringPostResult = "posted" | "pending" | "refused" | "already";
export type RecurringTemplate =
  | {
      kind: "tally";
      personId: string;
      direction: "debt" | "payment";
      currency: string;
      note: string;
    }
  | {
      kind: "transaction";
      direction: "income" | "expense";
      currency: string;
      category: string;
      note: string;
    };

type Receipt = { date: string; entryId: string; eventId: string };
type StoredPlan = {
  id: string;
  vaultId: string;
  device: string;
  owner: string;
  timezone: string;
  template: RecurringTemplate;
  schedule: RecurringSchedule;
  notification: RecurringNotification;
  tallyTarget: string | null;
  dueDate: string | null;
  paused: boolean;
  receipt: Receipt | null;
};

export type RecurringPlan = Pick<
  StoredPlan,
  "id" | "vaultId" | "timezone" | "template" | "schedule" | "notification" | "paused" | "dueDate"
> & {
  kind: RecurringTemplate["kind"];
  currency: string;
  name: string;
  today: string;
  posting: boolean;
};

type Scope = { vaultId: string; device: string; owner: string; session: SessionSnapshot };
type Filter = { kind?: RecurringTemplate["kind"]; personId?: string };
const prefix = "recurring_plan:";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const listeners = new Set<() => void>();
const posting = new Set<string>();

export function onRecurringChanged(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function changed() {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      /* A view can't undo a saved plan. */
    }
  }
}

function validTemplate(template: RecurringTemplate): boolean {
  if (!template || typeof template.currency !== "string" || typeof template.note !== "string")
    return false;
  try {
    if (requireCurrencyCode(template.currency) !== template.currency || isMetal(template.currency))
      return false;
  } catch {
    return false;
  }
  if (Array.from(template.note).length > 500) return false;
  if (template.kind === "tally")
    return (
      typeof template.personId === "string" &&
      !!template.personId &&
      (template.direction === "debt" || template.direction === "payment")
    );
  return (
    template.kind === "transaction" &&
    (template.direction === "income" || template.direction === "expense") &&
    typeof template.category === "string" &&
    Array.from(template.category).length <= 60
  );
}

export function recurringDateInZone(timezone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    calendar: "gregory",
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value;
  return `${part("year")?.padStart(4, "0")}-${part("month")}-${part("day")}`;
}

function decode(raw: string | null): StoredPlan | null {
  if (!raw) return null;
  try {
    const row = JSON.parse(raw) as StoredPlan;
    const schedule = parseRecurringSchedule(row.schedule);
    if (
      !schedule ||
      !uuid.test(row.id) ||
      !uuid.test(row.vaultId) ||
      typeof row.device !== "string" ||
      typeof row.owner !== "string" ||
      typeof row.timezone !== "string" ||
      !validTemplate(row.template) ||
      !["off", "due", "day-before"].includes(row.notification) ||
      typeof row.paused !== "boolean" ||
      (row.dueDate !== null &&
        (!isRecurringDate(row.dueDate) ||
          nextRecurringDate(schedule, row.dueDate) !== row.dueDate)) ||
      (row.receipt !== null &&
        (!row.receipt ||
          row.receipt.date !== row.dueDate ||
          !uuid.test(row.receipt.entryId) ||
          !uuid.test(row.receipt.eventId)))
    )
      return null;
    if (
      row.template.kind === "tally"
        ? row.tallyTarget !== "private" && !uuid.test(row.tallyTarget ?? "")
        : row.tallyTarget !== null
    )
      return null;
    if (!isRecurringDate(recurringDateInZone(row.timezone))) return null;
    return { ...row, schedule };
  } catch {
    return null;
  }
}

const key = (vault: string, id: string) => `${prefix}${vault}:${id}`;

async function capture(
  vaultId = getActiveVaultIdSyncMaybe(),
  expected?: SessionSnapshot,
): Promise<Scope> {
  if (!vaultId || !uuid.test(vaultId)) throw new Error("recurring_unavailable");
  const owner = reminderOwnerScope();
  const session = expected ?? (await captureCurrentSession());
  const device = await getReminderDeviceId();
  const scope = { vaultId, session, device, owner };
  assertCurrent(scope);
  return scope;
}

function assertCurrent(scope: Scope) {
  if (
    scope.vaultId !== getActiveVaultIdSyncMaybe() ||
    isLimitedVault(scope.vaultId) ||
    scope.owner !== reminderOwnerScope() ||
    scope.device !== getReminderDeviceIdSync()
  )
    throw new Error("recurring_unavailable");
}

function belongs(plan: StoredPlan | null, scope: Scope): plan is StoredPlan {
  return (
    !!plan &&
    plan.device === scope.device &&
    plan.owner === scope.owner &&
    plan.vaultId === scope.vaultId
  );
}

async function canUseTemplate(db: SQLiteTx, scope: Scope, template: RecurringTemplate) {
  if (isLimitedVault(scope.vaultId)) return null;
  if (template.kind === "transaction") {
    const { reportBookAccess, TransactionAccessError } = await import("./transaction-store");
    try {
      const caps = await reportBookAccess(db, scope.vaultId, scope.session);
      return caps.canAccessTransactions && caps.canCreate
        ? template.category || template.note
        : null;
    } catch (err) {
      if (err instanceof TransactionAccessError) return null;
      throw err;
    }
  }
  const role = await readCurrentTallyNoteRole(db, scope.vaultId, scope.session.accountId);
  if (!role || !canPerformAction(role, "entry.create")) return null;
  const custom =
    role === "owner"
      ? null
      : await readCachedCustomRole(db, scope.vaultId, scope.session.accountId);
  if (
    custom === "unreadable" ||
    restrictedVisibility(custom?.visibility) ||
    !customRoleAllowsAction(custom, "entry.create")
  )
    return null;
  const row = await db.getFirstAsync<{ name: string }>(
    `SELECT u.display_name AS name FROM users u
     WHERE u.id=? AND u.archived_at IS NULL AND u.is_local_self=0
       AND EXISTS (SELECT 1 FROM relationships r WHERE r.vault_id=? AND r.archived_at IS NULL
         AND (r.user_a_id=u.id OR r.user_b_id=u.id))`,
    template.personId,
    scope.vaultId,
  );
  return row?.name ?? null;
}

async function tallyTarget(template: RecurringTemplate) {
  if (template.kind !== "tally") return null;
  const { getTabGroupLinkForPerson, getTabLinkForPerson } = await import("./tabs/db");
  const link = await getTabLinkForPerson(template.personId, template.currency);
  if (link) return link.tab_id;
  if (await getTabGroupLinkForPerson(template.personId))
    throw new Error("recurring_target_changed");
  return "private";
}

async function writeScoped<T>(scope: Scope, work: (db: SQLiteTx) => Promise<T>): Promise<T> {
  return applyForUnchangedLocalSession(scope.session, async () => {
    const db = await getDb();
    const { applyEventMutex } = await import("./projection");
    return applyEventMutex.runExclusive(async () => {
      assertCurrent(scope);
      let result!: T;
      await db.withTransactionAsync(async () => {
        result = await work(db);
      });
      return result;
    });
  });
}

export async function saveRecurringPlan(
  vault: string,
  template: RecurringTemplate,
  input: RecurringSchedule,
  notification: RecurringNotification,
  expected?: SessionSnapshot,
): Promise<string> {
  const scope = await capture(vault, expected);
  const schedule = parseRecurringSchedule(input);
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  if (
    !schedule ||
    schedule.startDate < recurringDateInZone(timezone) ||
    !validTemplate(template) ||
    !["off", "due", "day-before"].includes(notification)
  )
    throw new Error("recurring_invalid_schedule");
  const id = Crypto.randomUUID().toLowerCase();
  await writeScoped(scope, async (db) => {
    if ((await canUseTemplate(db, scope, template)) === null)
      throw new Error("recurring_unavailable");
    const plan: StoredPlan = {
      id,
      vaultId: vault,
      device: scope.device,
      owner: scope.owner,
      timezone,
      template,
      schedule,
      notification,
      tallyTarget: await tallyTarget(template),
      dueDate: schedule.startDate,
      paused: false,
      receipt: null,
    };
    // app_meta survives a recovery on this phone. Portable backups and cloud
    // projection already exclude private app_meta keys; the SecureStore device
    // ID also prevents an OS copy from activating a schedule on another phone.
    await setAppMetaInTx(db, key(vault, id), JSON.stringify(plan));
  });
  changed();
  return id;
}

async function readPlans(db: SQLiteTx, scope: Scope, filter?: Filter, allVaults = false) {
  const rows = await db.getAllAsync<{ value: string }>(
    "SELECT value FROM app_meta WHERE key GLOB ?",
    (allVaults ? prefix : `${prefix}${scope.vaultId}:`) + "*",
  );
  const plans: RecurringPlan[] = [];
  for (const { value } of rows) {
    const plan = decode(value);
    if (!plan) continue;
    const planScope = allVaults ? { ...scope, vaultId: plan.vaultId } : scope;
    if (!belongs(plan, planScope)) continue;
    const { template } = plan;
    if (filter?.kind && template.kind !== filter.kind) continue;
    if (filter?.personId && (template.kind !== "tally" || filter.personId !== template.personId))
      continue;
    const name = await canUseTemplate(db, planScope, template);
    if (name === null) continue;
    const { id, vaultId, timezone, schedule, notification, paused, dueDate } = plan;
    plans.push({
      id,
      vaultId,
      timezone,
      schedule,
      notification,
      paused,
      dueDate,
      template,
      name,
      kind: template.kind,
      currency: template.currency,
      today: recurringDateInZone(timezone),
      posting: !!plan.receipt,
    });
  }
  return plans.sort((a, b) => (a.dueDate ?? "~").localeCompare(b.dueDate ?? "~"));
}

export async function listRecurringPlans(filter?: Filter): Promise<RecurringPlan[]> {
  const vault = getActiveVaultIdSyncMaybe();
  if (!vault || isLimitedVault(vault)) return [];
  const scope = await capture(vault);
  return applyForUnchangedLocalSession(scope.session, async () => {
    const plans = await readPlans(await getDb(), scope, filter);
    assertCurrent(scope);
    return plans;
  });
}

export async function listRecurringNotificationPlans(): Promise<RecurringPlan[]> {
  const active = getActiveVaultIdSyncMaybe();
  if (!active) return [];
  const owner = reminderOwnerScope();
  const session = await captureCurrentSession();
  const device = await getReminderDeviceId();
  return applyForUnchangedLocalSession(session, async () => {
    if (owner !== reminderOwnerScope() || device !== getReminderDeviceIdSync()) return [];
    return (
      await readPlans(await getDb(), { vaultId: active, owner, session, device }, undefined, true)
    ).filter((plan) => !plan.paused && !!plan.dueDate && plan.notification !== "off");
  });
}

function after(date: string) {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

async function readOwned(db: SQLiteTx, scope: Scope, id: string) {
  if (!uuid.test(id)) throw new Error("recurring_unavailable");
  const plan = decode(await getAppMetaInTx(db, key(scope.vaultId, id)));
  if (!belongs(plan, scope) || (await canUseTemplate(db, scope, plan.template)) === null)
    throw new Error("recurring_unavailable");
  return plan;
}

export async function setRecurringPaused(id: string, paused: boolean): Promise<void> {
  const scope = await capture();
  await writeScoped(scope, async (db) => {
    const plan = await readOwned(db, scope, id);
    await setAppMetaInTx(db, key(scope.vaultId, id), JSON.stringify({ ...plan, paused }));
  });
  changed();
}

async function advance(db: SQLiteTx, scope: Scope, id: string, date: string, receipt?: Receipt) {
  assertCurrent(scope);
  const plan = decode(await getAppMetaInTx(db, key(scope.vaultId, id)));
  if (!belongs(plan, scope)) throw new Error("recurring_unavailable");
  if (plan.dueDate !== date) return;
  if (plan.receipt?.eventId !== receipt?.eventId) throw new Error("recurring_already_started");
  plan.dueDate = nextRecurringDate(plan.schedule, after(date));
  plan.receipt = null;
  await setAppMetaInTx(db, key(scope.vaultId, id), JSON.stringify(plan));
}

export async function skipRecurringOccurrence(id: string, dueDate: string): Promise<void> {
  const scope = await capture();
  await writeScoped(scope, async (db) => {
    const plan = await readOwned(db, scope, id);
    if (plan.paused || plan.dueDate !== dueDate || dueDate > recurringDateInZone(plan.timezone))
      throw new Error("recurring_unavailable");
    await advance(db, scope, id, dueDate);
  });
  changed();
}

async function occurrenceId(planId: string, date: string, purpose: "entry" | "event") {
  // UUIDv8 layout with a namespaced, deterministic digest. Restoring an older
  // copy of this phone's cursor still addresses the original financial row.
  const digest = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    `kaata:recurring:v1:${purpose}:${planId}:${date}`,
  );
  const variant = (8 | (Number.parseInt(digest[16], 16) & 3)).toString(16);
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-${variant}${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

export async function postRecurringOccurrence(
  id: string,
  dueDate: string,
): Promise<RecurringPostResult> {
  const scope = await capture();
  if (!uuid.test(id) || !isRecurringDate(dueDate)) throw new Error("recurring_unavailable");
  if (posting.has(id)) return "pending";
  posting.add(id);
  try {
    const [entryId, eventId] = await Promise.all([
      occurrenceId(id, dueDate, "entry"),
      occurrenceId(id, dueDate, "event"),
    ]);
    const plan = await writeScoped(scope, async (db) => {
      const stored = await readOwned(db, scope, id);
      if (stored.dueDate !== dueDate) return null; // Another review already resolved it.
      if (stored.paused || dueDate > recurringDateInZone(stored.timezone))
        throw new Error("recurring_unavailable");
      if (stored.tallyTarget !== (await tallyTarget(stored.template)))
        throw new Error("recurring_target_changed");
      if (!stored.receipt) {
        const enabled =
          stored.template.kind === "transaction"
            ? await getEnabledCurrencies(scope.vaultId)
            : await getPersonEnabledCurrencies(scope.vaultId, stored.template.personId);
        if (!enabled.includes(stored.template.currency))
          throw new Error("recurring_currency_disabled");
        stored.receipt = { date: dueDate, entryId, eventId };
        await setAppMetaInTx(db, key(scope.vaultId, id), JSON.stringify(stored));
      }
      return stored;
    });
    if (!plan?.receipt) return "already";
    const receipt = plan.receipt;
    const template = plan.template;
    const onPosted = (db: SQLiteTx) => advance(db, scope, id, dueDate, receipt);
    if (template.kind === "transaction") {
      const { writeTransaction } = await import("./transaction-store");
      await writeTransaction(
        scope.session,
        scope.vaultId,
        {
          kind: template.direction,
          currency: template.currency,
          amount_minor: plan.schedule.amountMinor,
          date: dueDate,
          note: template.note,
          category: template.category,
        },
        undefined,
        undefined,
        { ...receipt, onPosted },
      );
      const { notifyTransactions, syncTransactions } = await import("./transaction-sync");
      notifyTransactions(scope.vaultId);
      if (scope.session.jwt) void syncTransactions(scope.vaultId).catch(() => {});
      return "posted";
    } else {
      const { createEntryDetailed } = await import("./db");
      const saved = await createEntryDetailed(
        template.personId,
        template.direction,
        fromMinorUnits(plan.schedule.amountMinor),
        template.note || null,
        {
          session: scope.session,
          vaultId: scope.vaultId,
          currency: template.currency,
          occurredAtMs: transactionTime(dueDate),
          occurrence: { ...receipt, target: plan.tallyTarget!, onPosted },
        },
      );
      return saved.admission_status ?? "posted";
    }
  } finally {
    posting.delete(id);
    changed();
  }
}
