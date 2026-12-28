import * as Crypto from "expo-crypto";
import {
  applyForUnchangedLocalSession,
  captureCurrentSession,
  SessionChangedError,
  type SessionSnapshot,
} from "./auth";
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
  revision?: number;
  notificationRevision?: number;
};

export type RecurringPlan = Pick<
  StoredPlan,
  "id" | "vaultId" | "timezone" | "template" | "schedule" | "notification" | "paused" | "dueDate" |
  "notificationRevision"
> & {
  kind: RecurringTemplate["kind"];
  currency: string;
  name: string;
  today: string;
  posting: boolean;
};

export type RecurringPlanRef = { vaultId: string; id: string; revision: number };
export type RecurringPlanEdit = {
  template: RecurringTemplate;
  schedule: RecurringSchedule;
  nextDate: string;
  notification: RecurringNotification;
};
export type RecurringPlanChangeReason =
  | "missing"
  | "forbidden"
  | "changed"
  | "due"
  | "posting"
  | "invalid"
  | "target_changed"
  | "currency_disabled"
  | "unavailable";
export type RecurringPlanChangeResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: RecurringPlanChangeReason; fresh?: never; fields?: never }
  | { ok: false; reason: "changed"; fresh: EditableRecurringPlan; fields: RecurringChangedField[] };
export type RecurringChangedField = "personId" | "category" | "kind" | "direction" | "currency" |
  "note" | "amountMinor" | "mode" | "pattern" | "startDate" | "monthEnd" | "dueDate" |
  "notification" | "timezone" | "paused" | "name";
export type EditableRecurringPlan = RecurringPlan & { ref: RecurringPlanRef };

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
      (row.revision !== undefined &&
        (!Number.isSafeInteger(row.revision) || row.revision < 0)) ||
      (row.notificationRevision !== undefined &&
        (!Number.isSafeInteger(row.notificationRevision) || row.notificationRevision < 1)) ||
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

async function canManagePlan(db: SQLiteTx, scope: Scope, kind: RecurringTemplate["kind"]) {
  if (isLimitedVault(scope.vaultId)) return false;
  if (kind === "transaction") {
    const { reportBookAccess, TransactionAccessError } = await import("./transaction-store");
    try {
      const caps = await reportBookAccess(db, scope.vaultId, scope.session);
      return caps.canAccessTransactions && caps.canCreate;
    } catch (err) {
      if (err instanceof TransactionAccessError) return false;
      throw err;
    }
  }
  const role = await readCurrentTallyNoteRole(db, scope.vaultId, scope.session.accountId);
  if (!role || !canPerformAction(role, "entry.create")) return false;
  const custom =
    role === "owner"
      ? null
      : await readCachedCustomRole(db, scope.vaultId, scope.session.accountId);
  return (
    custom !== "unreadable" &&
    !restrictedVisibility(custom?.visibility) &&
    customRoleAllowsAction(custom, "entry.create")
  );
}

async function templateName(db: SQLiteTx, scope: Scope, template: RecurringTemplate) {
  if (template.kind === "transaction") return template.category || template.note;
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

async function canUseTemplate(db: SQLiteTx, scope: Scope, template: RecurringTemplate) {
  return (await canManagePlan(db, scope, template.kind))
    ? templateName(db, scope, template)
    : null;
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
    plans.push(editablePlan(plan, name));
  }
  return plans.sort((a, b) => (a.dueDate ?? "~").localeCompare(b.dueDate ?? "~"));
}

function editablePlan(plan: StoredPlan, name: string): EditableRecurringPlan {
  const { id, vaultId, timezone, schedule, notification, paused, dueDate, template } = plan;
  return {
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
    posting: !!plan.receipt || posting.has(id),
    notificationRevision: plan.notificationRevision,
    ref: { vaultId, id, revision: plan.revision ?? 0 },
  };
}

class NewPlanVersion extends Error {
  constructor(
    readonly fresh: EditableRecurringPlan,
    readonly fields: RecurringChangedField[],
  ) {
    super("changed");
  }
}

function planDifferences(before: EditableRecurringPlan, now: EditableRecurringPlan) {
  const flatten = (p: EditableRecurringPlan) =>
    ({
      ...p.template,
      ...p.schedule,
      dueDate: p.dueDate,
      notification: p.notification,
      timezone: p.timezone,
      paused: p.paused,
      name: p.name,
    }) as Partial<Record<RecurringChangedField, unknown>>;
  const a = flatten(before),
    b = flatten(now);
  return (Object.keys({ ...a, ...b }) as RecurringChangedField[]).filter(
    (field) => JSON.stringify(a[field]) !== JSON.stringify(b[field]),
  );
}

class PlanChangeError extends Error {
  constructor(readonly reason: RecurringPlanChangeReason) {
    super(reason);
  }
}

async function accessPlan<T>(
  vaultId: string,
  id: string,
  work: (db: SQLiteTx, scope: Scope, plan: StoredPlan) => Promise<T>,
): Promise<RecurringPlanChangeResult<T>> {
  try {
    if (getActiveVaultIdSyncMaybe() !== vaultId) return { ok: false, reason: "changed" };
    if (isLimitedVault(vaultId)) return { ok: false, reason: "forbidden" };
    const scope = await capture(vaultId);
    const value = await writeScoped(scope, async (db) => {
      const plan = uuid.test(id) && decode(await getAppMetaInTx(db, key(vaultId, id)));
      if (!plan || !belongs(plan, scope)) throw new PlanChangeError("missing");
      if (!(await canManagePlan(db, scope, plan.template.kind)))
        throw new PlanChangeError("forbidden");
      assertCurrent(scope);
      return work(db, scope, plan);
    });
    return { ok: true, value };
  } catch (error) {
    if (error instanceof NewPlanVersion)
      return { ok: false, reason: "changed", fresh: error.fresh, fields: error.fields };
    if (error instanceof PlanChangeError) return { ok: false, reason: error.reason };
    if (error instanceof SessionChangedError) return { ok: false, reason: "changed" };
    return { ok: false, reason: "unavailable" };
  }
}

export function getRecurringPlanForEdit(
  vaultId: string,
  id: string,
): Promise<RecurringPlanChangeResult<EditableRecurringPlan>> {
  return accessPlan(vaultId, id, async (db, scope, plan) => {
    const name = await templateName(db, scope, plan.template);
    assertCurrent(scope);
    return editablePlan(plan, name ?? "");
  });
}

async function checkPlanChange(
  db: SQLiteTx,
  scope: Scope,
  plan: StoredPlan,
  seen: EditableRecurringPlan,
) {
  if (plan.receipt || posting.has(plan.id)) throw new PlanChangeError("posting");
  const { ref } = seen;
  const name = await templateName(db, scope, plan.template);
  assertCurrent(scope);
  const fresh = editablePlan(plan, name ?? "");
  const fields = planDifferences(seen, fresh);
  if (
    fields.length ||
    fresh.ref.revision !== ref.revision ||
    seen.id !== ref.id ||
    seen.vaultId !== ref.vaultId
  )
    throw new NewPlanVersion(fresh, fields);
}

export async function updateReviewedRecurringPlan(
  seen: EditableRecurringPlan,
  edit: RecurringPlanEdit,
): Promise<RecurringPlanChangeResult<EditableRecurringPlan>> {
  const { ref } = seen;
  const result = await accessPlan(seen.vaultId, seen.id, async (db, scope, plan) => {
    await checkPlanChange(db, scope, plan, seen);
    if (!plan.paused && plan.dueDate && plan.dueDate <= recurringDateInZone(plan.timezone))
      throw new PlanChangeError("due");
    const schedule = parseRecurringSchedule(edit.schedule);
    const { template, nextDate, notification } = edit;
    if (
      !schedule ||
      !validTemplate(template) ||
      template.kind !== plan.template.kind ||
      !isRecurringDate(nextDate) ||
      nextRecurringDate(schedule, nextDate) !== nextDate ||
      !["off", "due", "day-before"].includes(notification)
    )
      throw new PlanChangeError("invalid");
    const name = await templateName(db, scope, template);
    if (name === null) throw new PlanChangeError("target_changed");
    const target = await tallyTarget(template).catch((error: unknown) => {
      if (error instanceof Error && error.message === "recurring_target_changed")
        throw new PlanChangeError("target_changed");
      throw error;
    });
    const enabled =
      template.kind === "transaction"
        ? await getEnabledCurrencies(scope.vaultId)
        : await getPersonEnabledCurrencies(scope.vaultId, template.personId);
    if (!enabled.includes(template.currency)) throw new PlanChangeError("currency_disabled");
    assertCurrent(scope);
    await checkPlanChange(db, scope, plan, seen);
    const today = recurringDateInZone(plan.timezone);
    if (!plan.paused && plan.dueDate && plan.dueDate <= today) throw new PlanChangeError("due");
    if (nextDate <= today) throw new PlanChangeError("invalid");
    const updated: StoredPlan = {
      ...plan,
      template,
      schedule,
      notification,
      tallyTarget: target,
      dueDate: nextDate,
      revision: ref.revision + 1,
      notificationRevision: ref.revision + 1,
    };
    await setAppMetaInTx(db, key(plan.vaultId, plan.id), JSON.stringify(updated));
    return editablePlan(updated, name);
  });
  if (result.ok) changed();
  return result;
}

export async function deleteReviewedRecurringPlan(
  seen: EditableRecurringPlan,
): Promise<RecurringPlanChangeResult<void>> {
  const result = await accessPlan(seen.vaultId, seen.id, async (db, scope, plan) => {
    await checkPlanChange(db, scope, plan, seen);
    // Older readers also treat this local tombstone as absent. Posting and
    // advancing must successfully decode a live plan before writing its key.
    await setAppMetaInTx(db, key(plan.vaultId, plan.id), "deleted");
  });
  if (result.ok) changed();
  return result;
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
    if (!paused && (plan.template.currency === "IRR" || plan.template.currency === "IRT") &&
        await getAppMetaInTx(db, "rial_version:" + scope.vaultId) &&
        !(await getEnabledCurrencies(scope.vaultId)).includes(plan.template.currency))
      throw new Error("currency_disabled");
    plan.paused = paused;
    plan.revision = (plan.revision ?? 0) + 1;
    await setAppMetaInTx(db, key(scope.vaultId, id), JSON.stringify(plan));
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
  plan.revision = (plan.revision ?? 0) + 1;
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
