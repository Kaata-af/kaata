import { randomUUID } from "expo-crypto";
import { applyForUnchangedLocalSession, SessionChangedError } from "./auth";
import { emptyRelationshipSql, listLedgerCurrencies, removalBalances } from "./db";
import {
  getAppMetaInTx,
  getDb,
  getSessionAccountIdSync,
  setAppMetaInTx,
  withIsolatedLedgerWrite,
  type SQLiteTx,
} from "./db-tx";
import { batchContext } from "./empty-customer-batch";
import { findPhoneConflictInVault } from "./event-log";
import type { LedgerEvent } from "./events";
import { assertNoUnsentHawala, UnsentHawalaError } from "./hawala-queue";
import { hiddenSharedKey, publishHiddenBatch } from "./hidden-shared-customers";
import {
  belongsToOpenKaata,
  currentAmounts,
  customerScope,
  type CustomerScope,
} from "./home-scope";
import { restrictedVisibility } from "./limited-access";
import {
  applyEventMutex,
  applyLocalEventsAtomically,
  AtomicEventRejectionError,
} from "./projection";
import { releasedPhone } from "./released-phone";
import { readCurrentTallyNoteRole } from "./tally-note-policy";
import { customRoleAllowsAction, readCachedCustomRole } from "./vault-custom-role-policy";
import { readPreferences, stagePreference } from "./vault-preferences-model";
import { canPerformAction } from "./vault-roles";

type Relation = {
  id: string;
  personId: string;
  name: string;
  phone: string | null;
  elsewhere: number;
  shared: number;
  empty: number;
  version: string | null;
  userVersion: string | null;
  links: string | null;
};
export type RemovalRelationship = Readonly<
  Omit<Relation, "shared" | "empty"> & {
    shared: boolean;
    empty: boolean;
    hidden: boolean;
    mutation: string | null;
    open: readonly Readonly<{ currency: string; balance: number | null }>[];
  }
>;
export type ReviewedCustomer = Readonly<{
  id: string;
  name: string;
  phone: string | null;
  shared: boolean;
  empty: boolean;
  relationships: readonly RemovalRelationship[];
}>;
export type RemovalReview = Readonly<{
  scope: CustomerScope;
  people: readonly ReviewedCustomer[];
  missing: readonly string[];
  needsConfirmation: boolean;
}>;
type Archive = { id: string; eventId: string; version: string };
type Change = {
  id: string;
  name: string;
  archives: Archive[];
  phone: { previous: string | null; eventId: string } | null;
  hidden: { id: string; previous: boolean; mutation: string }[];
};
export type RemovalUndo = Readonly<{ scope: CustomerScope; changes: readonly Change[] }>;
type Refusal = {
  ok: false;
  reason: "unavailable" | "not_allowed" | "hawala_pending" | "missing" | "scope_changed";
};
export type PreparedRemoval = { ok: true; review: RemovalReview } | Refusal;
export type ConfirmedRemoval =
  | { ok: true; token: RemovalUndo }
  | Refusal
  | { ok: false; reason: "changed"; review: RemovalReview };
export type RemovalUndoResult =
  | { status: "done" | "superseded" | "not_allowed" | "unavailable" }
  | { status: "partly"; names: string[] };
class Refused extends Error {
  constructor(readonly reason: Refusal["reason"]) {
    super(reason);
  }
}
class Changed extends Error {}
function refusal(e: unknown): Refusal {
  const reason =
    e instanceof Refused
      ? e.reason
      : e instanceof SessionChangedError
        ? "scope_changed"
        : e instanceof UnsentHawalaError
          ? "hawala_pending"
          : e instanceof AtomicEventRejectionError && e.result.reason === "role_gate"
            ? "not_allowed"
            : "unavailable";
  return { ok: false, reason };
}
function guard(scope: CustomerScope) {
  if (!belongsToOpenKaata(scope)) throw new Refused("scope_changed");
}

async function access(tx: SQLiteTx, scope: CustomerScope, archive: boolean, phone: boolean) {
  guard(scope);
  const role = await readCurrentTallyNoteRole(tx, scope.vaultId, scope.accountId);
  const custom =
    role === "owner" ? null : await readCachedCustomRole(tx, scope.vaultId, scope.accountId);
  if (
    !role ||
    custom === "unreadable" ||
    restrictedVisibility(custom?.visibility) ||
    (archive &&
      (!canPerformAction(role, "person.archive") ||
        !customRoleAllowsAction(custom, "person.archive"))) ||
    (phone && !customRoleAllowsAction(custom, "person.change_phone"))
  )
    throw new Refused("not_allowed");
}

async function preferences(tx: SQLiteTx, scope: CustomerScope) {
  return scope.accountId
    ? readPreferences(await getAppMetaInTx(tx, hiddenSharedKey(scope.accountId, scope.vaultId)))
    : [];
}

async function inspect(
  tx: SQLiteTx,
  scope: CustomerScope,
  ids: readonly string[],
): Promise<RemovalReview> {
  const vault = scope.vaultId;
  const rows = await tx.getAllAsync<Relation>(
    `SELECT r.id,r.user_b_id AS personId,u.display_name AS name,u.phone_e164 AS phone,
       r.field_hlcs AS version,u.field_hlcs AS userVersion,${emptyRelationshipSql("r")} AS empty,
       EXISTS(SELECT 1 FROM relationships o WHERE o.user_b_id=r.user_b_id AND o.archived_at IS NULL
         AND o.vault_id<>r.vault_id) AS elsewhere,
       EXISTS(SELECT 1 FROM tab_links t WHERE t.relationship_id=r.id AND t.vault_id=r.vault_id) AS shared,
       (SELECT json_group_array(json_array(t.tab_id,t.rev,t.closed_at,t.other_joined_at)) FROM tab_links t
         WHERE t.relationship_id=r.id AND t.vault_id=r.vault_id) AS links
       FROM relationships r JOIN users u ON u.id=r.user_b_id
       WHERE r.vault_id=? AND r.archived_at IS NULL AND u.is_local_self=0 AND r.user_b_id IN
         (SELECT value FROM json_each(?)) ORDER BY r.id`,
    vault,
    JSON.stringify(ids),
  );
  const flags = new Map((await preferences(tx, scope)).map((p) => [p.relationship_id, p]));
  const byId = new Map(
    rows.map((row) => [
      row.id,
      {
        ...row,
        shared: !!row.shared,
        empty: !!row.empty,
        hidden: flags.get(row.id)?.hidden ?? false,
        mutation: flags.get(row.id)?.mutation_id ?? null,
        open: [] as { currency: string; balance: number | null }[],
      },
    ]),
  );
  const selected = [...byId.keys()];
  for (const currency of await listLedgerCurrencies(vault, tx)) {
    for (const row of await removalBalances(tx, vault, selected, currency)) {
      if (row.tab_unsynced || row.balance !== 0)
        byId.get(row.id)!.open.push({ currency, balance: row.tab_unsynced ? null : row.balance });
    }
  }
  const grouped = new Map<string, ReviewedCustomer["relationships"][number][]>();
  for (const row of byId.values()) {
    for (const amount of row.open) Object.freeze(amount);
    Object.freeze(row.open);
    const list = grouped.get(row.personId) ?? [];
    list.push(Object.freeze(row));
    grouped.set(row.personId, list);
  }
  const people: ReviewedCustomer[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const relationships = grouped.get(id);
    if (!relationships) {
      missing.push(id);
      continue;
    }
    const { name, phone } = relationships[0];
    people.push(
      Object.freeze({
        id,
        name,
        phone,
        relationships: Object.freeze(relationships),
        shared: relationships.some((r) => !!r.shared),
        empty: relationships.every((r) => !!r.empty),
      }),
    );
  }
  await access(
    tx,
    scope,
    people.some((p) => !p.shared),
    false,
  );
  guard(scope);
  return Object.freeze({
    scope,
    people: Object.freeze(people),
    missing: Object.freeze(missing),
    needsConfirmation: people.some((p) => !p.shared && !p.empty),
  });
}

export async function prepareRemoval(
  input: readonly string[],
  scope = customerScope(),
): Promise<PreparedRemoval> {
  if (!scope) return { ok: false, reason: "not_allowed" };
  const ids = [...new Set(input)];
  if (!ids.length) return { ok: false, reason: "missing" };
  try {
    const db = await getDb();
    return {
      ok: true,
      review: await applyEventMutex.runExclusive(async () => {
        guard(scope);
        return inspect(db, customerScope(scope.vaultId)!, ids);
      }),
    };
  } catch (e) {
    return refusal(e);
  }
}

type Context = Awaited<ReturnType<typeof batchContext>>;
async function write(
  scope: CustomerScope,
  ctx: Context,
  events: LedgerEvent[],
  preflight: (tx: SQLiteTx) => Promise<void>,
) {
  const check = () => {
    guard(scope);
    ctx.guard();
  };
  await applyForUnchangedLocalSession(ctx.session, async () => {
    check();
    if (events.length)
      await applyLocalEventsAtomically(events, { guard: check, preflight, isolated: true });
    else
      await applyEventMutex.runExclusive(() =>
        withIsolatedLedgerWrite(async (tx) => {
          check();
          await preflight(tx);
          check();
        }),
      );
  });
}

export async function confirmRemoval(
  review: RemovalReview,
  current: () => boolean = () => true,
): Promise<ConfirmedRemoval> {
  const { scope, people } = review;
  if (review.missing.length || !people.length) return { ok: false, reason: "missing" };
  const ids = people.map((p) => p.id);
  try {
    guard(scope);
    const ctx = await batchContext(scope);
    const events: LedgerEvent[] = [];
    const changes: Change[] = [];
    for (const p of people) {
      const change: Change = { id: p.id, name: p.name, archives: [], phone: null, hidden: [] };
      changes.push(change);
      for (const r of p.relationships) {
        if (p.shared) {
          // Hiding a shared customer is saved with the account, so it needs a sign-in.
          if (!getSessionAccountIdSync()) throw new Refused("not_allowed");
          if (r.shared)
            change.hidden.push({
              id: r.id,
              previous: r.hidden,
              mutation: randomUUID().toLowerCase(),
            });
          continue;
        }
        const event = ctx.event(p.id, r.id);
        events.push({ ...event, event_type: "person_archived", payload: {} });
        change.archives.push({ id: r.id, eventId: event.event_id, version: r.version ?? "{}" });
      }
      if (!p.shared && !p.relationships[0].elsewhere) {
        const event = ctx.event(p.id, null);
        events.push({
          ...event,
          event_type: "person_phone_changed",
          payload: { phone_e164: null },
        });
        change.phone = { previous: p.phone, eventId: event.event_id };
      }
    }
    const hidden = changes.flatMap((c) => c.hidden);
    await write(scope, ctx, events, async (tx) => {
      if (!current()) throw new Refused("scope_changed");
      const now = await inspect(tx, scope, ids);
      if (now.missing.length || JSON.stringify(now.people) !== JSON.stringify(people))
        throw new Changed();
      await access(
        tx,
        scope,
        !!events.length,
        changes.some((c) => !!c.phone),
      );
      for (const c of changes)
        for (const r of c.archives) await assertNoUnsentHawala(tx, scope.vaultId, r.id);
      if (hidden.length) {
        let prefs = await preferences(tx, scope);
        for (const h of hidden) prefs = stagePreference(prefs, h.id, true, h.mutation);
        await setAppMetaInTx(
          tx,
          hiddenSharedKey(scope.accountId!, scope.vaultId),
          JSON.stringify(prefs),
        );
      }
      if (!current()) throw new Refused("scope_changed");
    });
    if (hidden.length) publishHiddenBatch(ctx.session, scope.vaultId);
    for (const change of changes) {
      for (const archive of change.archives) Object.freeze(archive);
      for (const flag of change.hidden) Object.freeze(flag);
      if (change.phone) Object.freeze(change.phone);
      Object.freeze(change.archives);
      Object.freeze(change.hidden);
      Object.freeze(change);
    }
    return { ok: true, token: Object.freeze({ scope, changes: Object.freeze(changes) }) };
  } catch (e) {
    if (!(e instanceof Changed)) return refusal(e);
    const active = customerScope(scope.vaultId);
    if (!active || !belongsToOpenKaata(scope)) return { ok: false, reason: "scope_changed" };
    const fresh = await prepareRemoval(ids, active);
    return fresh.ok ? { ok: false, reason: "changed", review: fresh.review } : fresh;
  }
}

async function undoPlan(tx: SQLiteTx, token: RemovalUndo) {
  const { scope } = token;
  const prefs = new Map((await preferences(tx, scope)).map((p) => [p.relationship_id, p]));
  const archives: { id: string; person: string }[] = [];
  const phones: { id: string; phone: string }[] = [];
  const hidden: string[] = [];
  const names: string[] = [];
  for (const c of token.changes) {
    let skipped = false;
    for (const h of c.hidden) {
      if (h.previous) continue;
      const now = prefs.get(h.id);
      if (now?.hidden && now.mutation_id === h.mutation) hidden.push(h.id);
      else skipped = true;
    }
    for (const a of c.archives) {
      const owned = await tx.getFirstAsync(
        `SELECT 1 FROM relationships r JOIN event_log e ON e.relationship_id=r.id AND e.vault_id=r.vault_id
           AND e.target_id=r.user_b_id
         WHERE r.id=? AND r.vault_id=? AND r.user_b_id=? AND r.archived_at IS NOT NULL
           AND e.event_id=? AND e.event_type='person_archived' AND e.rejected_at IS NULL AND e.device_id=?
           AND json_extract(r.field_hlcs,'$.archived_at.pms')=e.hlc_physical_ms
           AND json_extract(r.field_hlcs,'$.archived_at.l')=e.hlc_logical
           AND json_extract(r.field_hlcs,'$.archived_at.did')=e.hlc_device_id
           AND json_remove(r.field_hlcs,'$.archived_at')=json_remove(?,'$.archived_at')`,
        a.id,
        scope.vaultId,
        c.id,
        a.eventId,
        scope.installId,
        a.version,
      );
      if (owned) archives.push({ id: a.id, person: c.id });
      else skipped = true;
    }
    if (c.phone?.previous && !skipped) {
      const ownsClear = await tx.getFirstAsync(
        `SELECT 1 FROM users u JOIN event_log e ON e.target_id=u.id
          WHERE u.id=? AND u.phone_e164 IS NULL AND e.vault_id=? AND e.event_id=?
            AND e.device_id=? AND e.event_type='person_phone_changed' AND e.rejected_at IS NULL
            AND json_type(e.payload_json,'$.phone_e164')='null'
            AND json_extract(u.field_hlcs,'$.phone_e164.pms')=e.hlc_physical_ms
            AND json_extract(u.field_hlcs,'$.phone_e164.l')=e.hlc_logical
            AND json_extract(u.field_hlcs,'$.phone_e164.did')=e.hlc_device_id`,
        c.id,
        scope.vaultId,
        c.phone.eventId,
        scope.installId,
      );
      if (ownsClear && !(await findPhoneConflictInVault(c.phone.previous, scope.vaultId, c.id, tx)))
        phones.push({ id: c.id, phone: c.phone.previous });
      else skipped = true;
    }
    if (skipped) names.push(c.name);
  }
  return { archives, phones, hidden, names };
}

/** A changed archive, phone register or personal preference belongs to the later writer. */
export async function undoRemoval(token: RemovalUndo): Promise<RemovalUndoResult> {
  const { scope } = token;
  if (!belongsToOpenKaata(scope)) return { status: "not_allowed" };
  try {
    const ctx = await batchContext(scope);
    const db = await getDb();
    const plan = await applyEventMutex.runExclusive(() => undoPlan(db, token));
    const events: LedgerEvent[] = [];
    for (const a of plan.archives)
      events.push({ ...ctx.event(a.person, a.id), event_type: "person_unarchived", payload: {} });
    for (const p of plan.phones)
      events.push({
        ...ctx.event(p.id, null),
        event_type: "person_phone_changed",
        payload: { phone_e164: p.phone },
      });
    if (!events.length && !plan.hidden.length)
      return { status: plan.names.length ? "superseded" : "done" };
    await write(scope, ctx, events, async (tx) => {
      await access(tx, scope, !!events.length, !!plan.phones.length);
      if (JSON.stringify(await undoPlan(tx, token)) !== JSON.stringify(plan)) throw new Changed();
      if (plan.hidden.length) {
        let prefs = await preferences(tx, scope);
        for (const id of plan.hidden)
          prefs = stagePreference(prefs, id, false, randomUUID().toLowerCase());
        await setAppMetaInTx(
          tx,
          hiddenSharedKey(scope.accountId!, scope.vaultId),
          JSON.stringify(prefs),
        );
      }
    });
    if (plan.hidden.length) publishHiddenBatch(ctx.session, scope.vaultId);
    return plan.names.length ? { status: "partly", names: plan.names } : { status: "done" };
  } catch (e) {
    if (e instanceof Changed) return { status: "superseded" };
    return { status: refusal(e).reason === "unavailable" ? "unavailable" : "not_allowed" };
  }
}

export async function restoreCustomer(
  scope: CustomerScope,
  id: string,
): Promise<{ ok: true; phoneTaken: boolean } | Refusal> {
  if (!currentAmounts(scope) || !scope.canEditPerson) return { ok: false, reason: "not_allowed" };
  try {
    const ctx = await batchContext(scope);
    const archived = (db: SQLiteTx) =>
      db.getAllAsync<{ id: string; version: string | null }>(
        `SELECT id,field_hlcs AS version FROM relationships WHERE vault_id=? AND user_b_id=?
       AND archived_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM relationships
       WHERE vault_id=? AND user_b_id=? AND archived_at IS NULL) ORDER BY id`,
        scope.vaultId,
        id,
        scope.vaultId,
        id,
      );
    const db = await getDb();
    const rows = await archived(db);
    if (!rows.length) return { ok: false, reason: "missing" };
    const candidate = await releasedPhone(db, scope.vaultId, id);
    const events: LedgerEvent[] = rows.map((r) => ({
      ...ctx.event(id, r.id),
      event_type: "person_unarchived",
      payload: {},
    }));
    const phone = candidate.taken ? null : candidate.phone;
    if (phone)
      events.push({
        ...ctx.event(id, null),
        event_type: "person_phone_changed",
        payload: { phone_e164: phone },
      });
    await write(scope, ctx, events, async (tx) => {
      await access(tx, scope, true, !!phone);
      const now = await releasedPhone(tx, scope.vaultId, id);
      if (
        !currentAmounts(scope) ||
        now.phone !== candidate.phone ||
        now.taken !== candidate.taken ||
        JSON.stringify(rows) !== JSON.stringify(await archived(tx))
      ) throw new Refused("scope_changed");
    });
    return { ok: true, phoneTaken: candidate.taken };
  } catch (e) {
    return refusal(e);
  }
}
