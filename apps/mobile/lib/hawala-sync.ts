import { randomUUID } from "expo-crypto";
import { SessionChangedError, type SessionSnapshot } from "./auth";
import { hardLimitApplies } from "./credit-admission";
import { getEnabledCurrencies } from "./currency";
import {
  getAppMetaInTx,
  getInstallIdSync,
  isLimitedVault,
  setAppMetaInTx,
  type SQLiteTx,
} from "./db-tx";
import { signEvent } from "./event-sig";
import {
  hawalaDeltas,
  hawalaPayloads,
  type HawalaInput,
  type HawalaRecord,
  type HawalaSettings,
} from "./hawala-model";
import {
  hawalaNumbering,
  hawalaNumberUsed,
  usualHawalaNumbering,
  type HawalaNumbering,
} from "./hawala-numbering";
import {
  dropQueued,
  hawalaMeta,
  keepHawalas,
  lastClosed,
  queuedHawala,
  queuedHawalas,
  queuedPayloads,
  refuseQueued,
  showQueuedEntries,
  type HawalaRow,
  type QueuedHawala,
} from "./hawala-queue";
import {
  callHawalas,
  confirmedHawala,
  HawalaError,
  hawalaPage,
  hawalaRefusal,
  readHawalaSettings,
  reviewHawala,
  type HawalaReview,
} from "./hawalas";
import { deserializeHLC, serializeHLC, tickLocal } from "./hlc";
import { emitLedgerApplied } from "./ledger-events";
import { getDeviceSigner } from "./mesh/device-key";
import { readCurrentTallyNoteRole } from "./tally-note-policy";
import { markBackupChange, TransactionAccessError, withBookStore } from "./transaction-store";
import { notifyTransactions } from "./transaction-sync";
import { Mutex } from "./util/mutex";

// The hawala journal on this phone, and hawalas on their way to the server.
// The rules are in docs/offline.md.

export type HawalaJournal = {
  rows: HawalaRow[];
  // False until the whole journal has arrived once.
  complete: boolean;
  numbering: HawalaNumbering | null;
  settings: unknown;
};

const json = (text: string | null) => (text ? JSON.parse(text) : null);

function unsentRow(row: QueuedHawala, revision: number): HawalaRow {
  const { status, reason, deferred } = row;
  return { ...row.input, revision, unsent: { status, reason, deferred } };
}

async function journalRows(db: SQLiteTx, vault: string, owner: string) {
  const saved = await db.getAllAsync<{ record: string }>(
    "SELECT record FROM hawala_journal WHERE vault_id=? ORDER BY revision",
    vault,
  );
  const rows: HawalaRow[] = saved.map(({ record }) => JSON.parse(record));
  // What this phone recorded last is also last in the journal's own order.
  const last = rows.at(-1)?.revision ?? 0;
  const unsent = await queuedHawalas(db, vault, owner);
  return [...rows, ...unsent.map((row, i) => unsentRow(row, last + 1 + i))];
}

export function readJournal(session: SessionSnapshot, vault: string): Promise<HawalaJournal> {
  return withBookStore(session, vault, "read", async (db, access) => {
    if (!access.canAccessTransactions) throw new HawalaError("access");
    const meta = async (key: string) => getAppMetaInTx(db, key);
    return {
      rows: await journalRows(db, vault, access.owner),
      complete: (await meta(hawalaMeta.complete(vault))) === "1",
      numbering: hawalaNumbering(json(await meta(hawalaMeta.numbering(vault)))),
      settings: json(await meta(hawalaMeta.settings(vault))),
    };
  });
}

export function keepHawalaSettings(
  session: SessionSnapshot,
  vault: string,
  settings: HawalaSettings,
) {
  // Without saved settings the calendar depends on this phone, so keep none.
  const value = settings.revision ? settings : { revision: 0 };
  return withBookStore(session, vault, "sync", (db, access) => {
    if (!access.canAccessTransactions) throw new HawalaError("access");
    return setAppMetaInTx(db, hawalaMeta.settings(vault), JSON.stringify(value));
  });
}

/** An answer to an edit or a cancellation, or a hawala opened from a tally. */
export async function keepHawala(session: SessionSnapshot, vault: string, record: HawalaRecord) {
  await withBookStore(session, vault, "sync", async (db, access) => {
    if (!access.canAccessTransactions) throw new HawalaError("access");
    await keepHawalas(db, vault, [record]);
  });
  notifyTransactions(vault);
}

/** Save a hawala on this phone. Both balances and the cash book move at once.
 * With `replaces`, one that was never saved by the server makes room for it. */
export async function queueHawala(
  session: SessionSnapshot,
  vault: string,
  review: HawalaReview,
): Promise<HawalaRow> {
  const { input, replaces } = review;
  const fresh = await reviewHawala(session, vault, input, undefined, replaces);
  if (
    JSON.stringify(review.parties) !== JSON.stringify(fresh.parties) ||
    JSON.stringify(review.deltas) !== JSON.stringify(fresh.deltas) ||
    (fresh.warning && !review.warning)
  )
    throw new HawalaError("changed");
  const accounts = hawalaDeltas(null, input);
  // Say in the form that this phone cannot sign, not hours later in a list.
  if (accounts.length) await getDeviceSigner({ interactive: true });
  const saved = await withBookStore(session, vault, "write", async (db, access) => {
    const { accountId } = session;
    if (!session.jwt || !accountId || !access.canAccessTransactions || !access.canCreate)
      throw new HawalaError("access");
    if (!(await getEnabledCurrencies(vault)).includes(input.currency))
      throw new HawalaError("changed");
    if (replaces) {
      const old = await queuedHawala(db, vault, replaces.id);
      // It may have been sent while the form was open.
      if (!old || old.status === "uncertain" || old.account_id !== accountId)
        throw new HawalaError("stale");
      await dropQueued(db, vault, old);
    }
    const rows = await journalRows(db, vault, accountId);
    const numbering = hawalaNumbering(json(await getAppMetaInTx(db, hawalaMeta.numbering(vault))));
    if (rows.some((row) => row.id === input.id)) throw new HawalaError("stale");
    if (hawalaNumberUsed(rows, numbering ?? usualHawalaNumbering, input))
      throw new HawalaError("duplicate");
    const role = await readCurrentTallyNoteRole(db, vault, accountId);
    if (!role) throw new HawalaError("access");
    let deferred = false;
    for (const account of accounts)
      if (
        await hardLimitApplies(
          db,
          vault,
          account.relationship_id,
          role,
          accountId,
          account.currency,
        )
      )
        deferred = true;
    const now = Date.now();
    const row: QueuedHawala = {
      id: input.id,
      account_id: accountId,
      created_at: now,
      input,
      entries: hawalaPayloads(input, randomUUID, now).map((payload) => payload.entry_id),
      request: null,
      status: "waiting",
      reason: null,
      deferred,
    };
    await db.runAsync(
      `INSERT INTO hawala_outbox
        (vault_id,id,account_id,created_at,input,entries,request,status,reason,deferred)
        VALUES(?,?,?,?,?,?,NULL,'waiting',NULL,?)`,
      vault,
      row.id,
      accountId,
      now,
      JSON.stringify(input),
      JSON.stringify(row.entries),
      Number(deferred),
    );
    if (!deferred) {
      const recorded = Math.max(now, (await lastClosed(db, vault, accounts)) + 1);
      await showQueuedEntries(db, vault, row, recorded);
    }
    await markBackupChange(db);
    return unsentRow(row, (rows.at(-1)?.revision ?? 0) + 1);
  }).catch((error) => {
    if (error instanceof HawalaError) throw error;
    throw new HawalaError(error instanceof TransactionAccessError ? "access" : "unsaved");
  });
  changed(vault);
  return saved;
}

/** Take back a hawala that the server doesn't have. */
export async function removeHawala(session: SessionSnapshot, vault: string, id: string) {
  await withBookStore(session, vault, "write", async (db) => {
    const row = await queuedHawala(db, vault, id);
    if (!row || row.status === "uncertain" || row.account_id !== session.accountId)
      throw new HawalaError("stale");
    await dropQueued(db, vault, row);
    await markBackupChange(db);
  });
  changed(vault);
}

function changed(vault: string) {
  emitLedgerApplied(vault, "remote");
  notifyTransactions(vault);
}

// Final for this hawala. The server looked at it and stored nothing.
const REFUSED = new Set([
  "credit_limit_exceeded",
  "hawala_conflict",
  "insufficient_role",
  "invalid_hawala",
  "transaction_forbidden",
  "transfer_conflict",
  "transfer_requires_private_accounts",
]);
// Nothing else for this kaata would pass now either.
const HOLD = new Set([
  "device_removed",
  "hawala_upgrade_required",
  "membership_unverified",
  "not_member",
  "vault_archived",
  "vault_unknown",
  "visibility_restricted",
]);
const TAKEN = "hawala_number_taken";

type Answer = Awaited<ReturnType<typeof callHawalas>>;
type Verdict = {
  kind: "saved" | "refused" | "again" | "blocked" | "unknown";
  reason: string | null;
};

/** What an answer proves. "again" and "blocked" both mean that this request
 * saved nothing. Only after "again" is that also true of earlier tries. */
function verdict({ status, ok, data }: Answer): Verdict {
  if (ok) {
    if (!data) return { kind: "unknown", reason: null };
    if (!data.rejected?.length) return { kind: "saved", reason: null };
    const { reason } = data.rejected[0];
    return { kind: REFUSED.has(reason) ? "refused" : "again", reason };
  }
  const reason: string | null =
    typeof data?.error_code === "string" ? data.error_code : status === 401 ? "signed_out" : null;
  if (reason === TAKEN || (reason && REFUSED.has(reason))) return { kind: "refused", reason };
  // A page in between, such as a login page of a network, proves nothing.
  if (reason && (HOLD.has(reason) || status === 401)) return { kind: "blocked", reason };
  return { kind: "unknown", reason };
}

// Growing pauses, only in memory. Opening the app tries everything again.
const pauses = new Map<string, { tries: number; until: number }>();
function pause(id: string) {
  const tries = (pauses.get(id)?.tries ?? 0) + 1;
  pauses.set(id, { tries, until: Date.now() + Math.min(5000 * 2 ** (tries - 1), 300_000) });
}
const paused = (id: string) => (pauses.get(id)?.until ?? 0) > Date.now();

/** Kaatas with a hawala that should be tried now. */
export async function hawalaBooksDue(db: SQLiteTx, account: string) {
  const rows = await db.getAllAsync<{ vault_id: string; id: string }>(
    "SELECT vault_id,id FROM hawala_outbox WHERE status<>'refused' AND account_id=?",
    account,
  );
  return new Set(rows.filter((row) => !paused(row.id)).map((row) => row.vault_id));
}

/** Somebody asked for it, so don't wait for the pauses. */
export const retryHawalas = () => pauses.clear();

// Forms that still wait for the answer. Whoever takes the id out decides: a
// refusal then belongs to the form, or the form has already closed.
const forms = new Set<string>();
const locks = new Map<string, Mutex>();
function exclusive<T>(vault: string, work: () => Promise<T>) {
  let lock = locks.get(vault);
  if (!lock) locks.set(vault, (lock = new Mutex()));
  return lock.runExclusive(work);
}

/** Bring the journal up to date. Work that turns out to be saved is closed in
 * the same transaction. */
async function pull(session: SessionSnapshot, vault: string) {
  let after = await withBookStore(session, vault, "sync", async (db, access) => {
    if (!access.canAccessTransactions) throw new HawalaError("access");
    return Number((await getAppMetaInTx(db, hawalaMeta.cursor(vault))) ?? 0);
  });
  for (;;) {
    const { records, more, numbering } = await hawalaPage(session, vault, after);
    after = records.at(-1)?.revision ?? after;
    const closed = await withBookStore(session, vault, "sync", async (db, access) => {
      if (!access.canAccessTransactions) throw new HawalaError("access");
      const closed = await keepHawalas(db, vault, records);
      await setAppMetaInTx(db, hawalaMeta.cursor(vault), String(after));
      if (!more) await setAppMetaInTx(db, hawalaMeta.complete(vault), "1");
      if (numbering)
        await setAppMetaInTx(db, hawalaMeta.numbering(vault), JSON.stringify(numbering));
      if (closed) await markBackupChange(db);
      return closed;
    });
    if (closed) emitLedgerApplied(vault, "remote");
    if (records.length) notifyTransactions(vault);
    if (!more) return;
  }
}

async function pullSettings(session: SessionSnapshot, vault: string) {
  await keepHawalaSettings(session, vault, await readHawalaSettings(session, vault, "shamsi"));
}

/** Older tallies of these customers go first. A payment that is still here
 * could make the server refuse this hawala for its credit limit. */
async function olderWorkWaits(session: SessionSnapshot, vault: string, relationships: string[]) {
  const waits = () =>
    withBookStore(
      session,
      vault,
      "sync",
      async (db) =>
        !!(await db.getFirstAsync(
          `SELECT 1 FROM event_log WHERE vault_id=? AND server_acked_at IS NULL
            AND rejected_at IS NULL AND tombstone_reason IS NULL
            AND relationship_id IN (SELECT value FROM json_each(?)) LIMIT 1`,
          vault,
          JSON.stringify(relationships),
        )),
    );
  if (!relationships.length || !(await waits())) return false;
  const { pushEvents } = require("./sync/push") as typeof import("./sync/push");
  await pushEvents(vault);
  return waits();
}

type Ready = { row: QueuedHawala & { request: string }; events: string[]; tried: boolean };

/** The request for the next try. It is stored before it leaves, and it stays
 * the same until the server has answered. A request that no longer fits is
 * signed again under the same hawala id, which the server accepts only once. */
async function sign(session: SessionSnapshot, vault: string, first: QueuedHawala) {
  const accounts = hawalaDeltas(null, first.input);
  const waits = await olderWorkWaits(
    session,
    vault,
    accounts.map((account) => account.relationship_id),
  );
  if (waits) return "older";
  const signer = accounts.length
    ? await getDeviceSigner({ interactive: forms.has(first.id) })
    : null;
  return withBookStore(session, vault, "sync", async (db): Promise<Ready | null> => {
    const row = await queuedHawala(db, vault, first.id);
    if (!row || row.status === "refused" || row.account_id !== session.accountId) return null;
    const device = getInstallIdSync();
    const tried = row.status === "uncertain";
    const closed = await lastClosed(db, vault, accounts);
    if (row.request) {
      const old = JSON.parse(row.request) as {
        device_id: string;
        events: { event_id: string; payload: { recorded_at_ms: number } }[];
      };
      if (
        old.device_id === device &&
        old.events.every((event) => event.payload.recorded_at_ms > closed)
      )
        return {
          row: { ...row, request: row.request },
          events: old.events.map((event) => event.event_id),
          tried,
        };
    }
    const now = Date.now();
    // Recorded while this phone's clock was ahead. Date it today.
    const input: HawalaInput =
      row.created_at > now && row.input.occurred_at_ms > now
        ? { ...row.input, occurred_at_ms: now }
        : row.input;
    const recorded = Math.max(now, closed + 1);
    const last = await getAppMetaInTx(db, "hlc_last");
    let hlc = last ? deserializeHLC(last) : null;
    const events = [];
    for (const payload of queuedPayloads({ input, entries: row.entries }, recorded)) {
      if (!signer) throw new HawalaError("changed");
      hlc = tickLocal(hlc, recorded, device);
      const event = {
        event_id: randomUUID(),
        event_type: "entry_created",
        actor_account_id: session.accountId,
        target_id: payload.entry_id,
        relationship_id: payload.relationship_id,
        hlc,
        payload,
      };
      const signature = await signEvent(
        { ...event, vault_id: vault, device_id: device, payload_schema: 1 },
        signer.sign,
      );
      events.push({
        ...event,
        schema_version: 1,
        hlc: { physical_ms: hlc.pms, logical: hlc.l, device_id: device },
        event_sig_b64: signature,
        signer_device_pubkey: signer.pubkey_b64,
      });
    }
    if (events.length && hlc) await setAppMetaInTx(db, "hlc_last", serializeHLC(hlc));
    if (!row.deferred) await showQueuedEntries(db, vault, { ...row, input }, recorded);
    const request = JSON.stringify({ vault_id: vault, device_id: device, hawala: input, events });
    await db.runAsync(
      `UPDATE hawala_outbox SET input=?,request=?,status='uncertain',reason=NULL
       WHERE vault_id=? AND id=?`,
      JSON.stringify(input),
      request,
      vault,
      row.id,
    );
    return {
      row: { ...row, input, request, status: "uncertain", reason: null },
      events: events.map((event) => event.event_id),
      tried,
    };
  });
}

// The slip may already be in the customer's hand. A request that nobody waits
// for tells the server to keep a number that is in use.
const keepingNumber = (request: string) => request.slice(0, -1) + ',"offline":true}';

type Result = { saved?: HawalaRecord; refused?: string; stop?: boolean };

async function send(session: SessionSnapshot, vault: string, first: QueuedHawala): Promise<Result> {
  const { id } = first;
  const hold = (update: string, reason: string | null) =>
    withBookStore(session, vault, "sync", async (db) => {
      await db.runAsync(
        `UPDATE hawala_outbox SET ${update}reason=? WHERE vault_id=? AND id=?`,
        reason,
        vault,
        id,
      );
    });
  const ready = await sign(session, vault, first);
  if (!ready) return {};
  if (ready === "older") {
    pause(id);
    await hold("", "transfer_customer_pending");
    return {};
  }
  const { row, events, tried } = ready;
  for (;;) {
    const inForm = forms.has(id);
    let answer: Answer;
    try {
      answer = await callHawalas(
        session,
        vault,
        "/v1/sync/hawala",
        inForm ? row.request : keepingNumber(row.request),
        "POST",
        false,
      );
    } catch (error) {
      pause(id);
      if (error instanceof SessionChangedError || error instanceof HawalaError) throw error;
      return { stop: true };
    }
    let { kind, reason } = verdict(answer);
    if (kind === "saved") {
      let record: HawalaRecord | null = null;
      try {
        record = confirmedHawala(answer.data, row.input, events);
      } catch {}
      if (record) {
        const saved = record;
        await withBookStore(session, vault, "sync", async (db) => {
          await keepHawalas(db, vault, [saved]);
          await markBackupChange(db);
        });
        pauses.delete(id);
        changed(vault);
        return { saved };
      }
      kind = "unknown";
    }
    if (reason === TAKEN && !forms.has(id)) {
      // The form closed in the meantime. Send it as one nobody waits for.
      if (inForm) continue;
      kind = "again";
    }
    if (kind === "refused" && reason) {
      const why = reason;
      const form = forms.delete(id);
      // It could still be an earlier try that was saved.
      if (tried || why === "hawala_conflict") await pull(session, vault);
      const refused = await withBookStore(session, vault, "sync", async (db) => {
        const current = await queuedHawala(db, vault, id);
        if (!current) return false;
        if (form) await dropQueued(db, vault, current);
        else await refuseQueued(db, vault, current, why);
        await markBackupChange(db);
        return true;
      });
      pauses.delete(id);
      changed(vault);
      return refused ? { refused: why } : {};
    }
    pause(id);
    if (kind === "again" || (kind === "blocked" && !tried))
      await hold("status='waiting',request=NULL,", reason);
    else await hold("", reason);
    notifyTransactions(vault);
    return { stop: kind === "blocked" || answer.status === 429 };
  }
}

/** Download the journal and send what waits. With `only`, just the hawala of an
 * open form. One that has to wait never holds back the others. */
export function syncHawalas(
  session: SessionSnapshot,
  vault: string,
  { only, settings = false }: { only?: string; settings?: boolean } = {},
): Promise<Result> {
  return exclusive(vault, async () => {
    if (only && !forms.has(only)) return {};
    await pull(session, vault);
    const { rows, known } = await withBookStore(session, vault, "sync", async (db, access) => ({
      rows: await queuedHawalas(db, vault, access.owner),
      known: (await getAppMetaInTx(db, hawalaMeta.settings(vault))) !== null,
    }));
    let failure: unknown;
    for (const row of rows) {
      if (row.status === "refused" || (only ? row.id !== only : forms.has(row.id))) continue;
      if (!only && paused(row.id)) continue;
      try {
        const result = await send(session, vault, row);
        if (only) return result;
        if (result.stop) break;
      } catch (error) {
        if (only || error instanceof SessionChangedError || error instanceof TransactionAccessError)
          throw error;
        // This phone cannot sign now, for example. The others may still pass.
        pause(row.id);
        failure = error;
      }
    }
    if (settings || (!only && !known)) await pullSettings(session, vault);
    if (failure) throw failure;
    return {};
  });
}

const PATIENCE = 4000;
let unreachable = 0;

/** Save a hawala and wait a moment for the server, so that a refusal appears in
 * the form. Without an answer it stays on this phone and goes later. */
export async function recordHawala(
  session: SessionSnapshot,
  vault: string,
  review: HawalaReview,
): Promise<HawalaRow> {
  const row = await queueHawala(session, vault, review);
  if (isLimitedVault(vault)) return row;
  forms.add(row.id);
  const work = syncHawalas(session, vault, { only: row.id }).then(
    (result) => {
      unreachable = result.stop ? Date.now() : 0;
      return result;
    },
    (): Result => {
      unreachable = Date.now();
      return {};
    },
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const patience = Date.now() - unreachable < 60_000 ? 0 : PATIENCE;
  const result = await Promise.race([
    work,
    new Promise<Result>((resolve) => {
      timer = setTimeout(() => {
        // An answer that is being handled already belongs to this form.
        if (!forms.delete(row.id)) return void work.then(resolve);
        unreachable = Date.now();
        resolve({});
      }, patience);
    }),
  ]);
  clearTimeout(timer);
  forms.delete(row.id);
  if (result.refused) throw hawalaRefusal(result.refused);
  return result.saved ?? row;
}
