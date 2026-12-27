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
  hawalaDetails,
  hawalaNoteKey,
  postedHawalaNote,
  savedHawalaNote,
  type HawalaDetails,
  type HawalaLanguage,
} from "./hawala-notes";
import {
  hawalaNumbering,
  hawalaNumberUsed,
  usualHawalaNumbering,
  type HawalaNumbering,
} from "./hawala-numbering";
import {
  dropQueued,
  hawalaMeta,
  keepHawalaNotes,
  keepHawalas,
  keptHawalaNotes,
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
  hawalaNoteLanguages,
  hawalaPage,
  hawalaRefusal,
  readHawalaSettings,
  reviewHawala,
  type HawalaReview,
} from "./hawalas";
import { deserializeHLC, serializeHLC, tickLocal, type HLC } from "./hlc";
import { emitLedgerApplied } from "./ledger-events";
import { getDeviceSigner } from "./mesh/device-key";
import { readCurrentTallyNoteRole } from "./tally-note-policy";
import { markBackupChange, TransactionAccessError, withBookStore } from "./transaction-store";
import { notifyTransactions, syncTransactions } from "./transaction-sync";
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

function unsentRow(row: QueuedHawala, revision: number, owner: string): HawalaRow {
  const { status, reason, deferred } = row;
  const other = row.account_id !== owner && { other: true as const };
  return { ...row.input, revision, unsent: { status, reason, deferred, ...other } };
}

async function journalRows(db: SQLiteTx, vault: string, owner: string) {
  const saved = await db.getAllAsync<{ record: string }>(
    "SELECT record FROM hawala_journal WHERE vault_id=? ORDER BY revision",
    vault,
  );
  const rows: HawalaRow[] = saved.map(({ record }) => JSON.parse(record));
  // What this phone recorded last is also last in the journal's own order.
  const last = rows.at(-1)?.revision ?? 0;
  const unsent = await queuedHawalas(db, vault);
  return [...rows, ...unsent.map((row, i) => unsentRow(row, last + 1 + i, owner))];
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
  // Nobody opened a note, so each says the usual thing in the customer's language.
  const source = { number: input.number, about: hawalaDetails(input) };
  const notes = Object.fromEntries(
    accounts.map(({ relationship_id: id, currency }) => {
      const key = hawalaNoteKey(id, currency);
      return [key, review.notes[key] ?? savedHawalaNote(fresh.drafts[key], source)];
    }),
  );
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
    const postings = hawalaPayloads(input, randomUUID, now);
    // Their notes are kept by entry, so what waits here already reads like that.
    await keepHawalaNotes(
      db,
      vault,
      postings.map((posting) => [posting.entry_id, postedHawalaNote(notes, posting)]),
    );
    const row: QueuedHawala = {
      id: input.id,
      account_id: accountId,
      created_at: now,
      input,
      entries: postings.map((posting) => posting.entry_id),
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
    return unsentRow(row, (rows.at(-1)?.revision ?? 0) + 1, accountId);
  }).catch((error) => {
    if (error instanceof HawalaError) throw error;
    throw new HawalaError(error instanceof TransactionAccessError ? "access" : "unsaved");
  });
  changed(vault);
  return saved;
}

/** Take back a hawala that the server doesn't have. One of another account may
 * have been tried before that account left this phone. Nothing sends it now, so
 * a fresh journal shows whether it was saved. */
export async function removeHawala(session: SessionSnapshot, vault: string, id: string) {
  const asked = await withBookStore(session, vault, "read", (db) => queuedHawala(db, vault, id));
  if (asked?.status === "uncertain" && asked.account_id !== session.accountId)
    await pullHawalas(session, vault);
  await withBookStore(session, vault, "write", async (db, access) => {
    const row = await queuedHawala(db, vault, id);
    if (!row) throw new HawalaError("stale");
    if (row.account_id !== session.accountId) {
      if (!access.canAccessTransactions || !access.canDelete) throw new HawalaError("access");
    } else if (row.status === "uncertain") throw new HawalaError("stale");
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
// The server doesn't know this customer yet. Their first entry is on its way.
const PENDING = "transfer_customer_pending";
const NOT_PRIVATE = "transfer_requires_private_accounts";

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
  if (reason === PENDING) return { kind: "again", reason };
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
  const due = rows.filter((row) => !paused(row.id) && !editing.has(row.id));
  return new Set(due.map((row) => row.vault_id));
}

/** Somebody asked for it, so don't wait for the pauses. */
export const retryHawalas = () => pauses.clear();

// Forms that still wait for the answer. Whoever takes the id out decides: a
// refusal then belongs to the form, or the form has already closed.
type Form = {
  open: () => boolean;
  // It makes room for a hawala that was in the list. Refused, it stays in the
  // list too, because closing the form must not lose both.
  replaces: boolean;
  keepsNumber: boolean;
};
const forms = new Map<string, Form>();
const inForm = (id: string) => !!forms.get(id)?.open();

// Unsent hawalas that somebody is changing now. The old version stays here.
const editing = new Set<string>();
export function holdHawala(vault: string, id: string) {
  editing.add(id);
  return () => {
    editing.delete(id);
    void syncTransactions(vault).catch(() => {});
  };
}

const locks = new Map<string, Mutex>();
function exclusive<T>(vault: string, work: () => Promise<T>) {
  let lock = locks.get(vault);
  if (!lock) locks.set(vault, (lock = new Mutex()));
  return lock.runExclusive(work);
}

// When the journal last arrived whole, for a page that failed to load it.
const pulled = new Map<string, number>();
export const hawalasPulledAt = (vault: string) => pulled.get(vault) ?? 0;
/** The journal as the server has it now. Fails without internet. */
export const pullHawalas = (session: SessionSnapshot, vault: string) =>
  exclusive(vault, () => pull(session, vault));

/** Bring the journal up to date. Work that turns out to be saved is closed in
 * the same transaction. */
async function pull(session: SessionSnapshot, vault: string) {
  let { after, known } = await withBookStore(session, vault, "sync", async (db, access) => {
    if (!access.canAccessTransactions) throw new HawalaError("access");
    return {
      after: Number((await getAppMetaInTx(db, hawalaMeta.cursor(vault))) ?? 0),
      known: (await getAppMetaInTx(db, hawalaMeta.notes(vault))) ?? "",
    };
  });
  for (;;) {
    const { records, more, numbering, notes } = await hawalaPage(session, vault, after, known);
    after = records.at(-1)?.revision ?? after;
    const closed = await withBookStore(session, vault, "sync", async (db, access) => {
      if (!access.canAccessTransactions) throw new HawalaError("access");
      const closed = await keepHawalas(db, vault, records);
      if (notes) {
        await keepHawalaNotes(db, vault, notes.notes);
        await setAppMetaInTx(db, hawalaMeta.notes(vault), notes.version);
      }
      await setAppMetaInTx(db, hawalaMeta.cursor(vault), String(after));
      if (!more) await setAppMetaInTx(db, hawalaMeta.complete(vault), "1");
      if (numbering)
        await setAppMetaInTx(db, hawalaMeta.numbering(vault), JSON.stringify(numbering));
      if (closed) await markBackupChange(db);
      return closed;
    });
    if (closed || notes?.notes.length) emitLedgerApplied(vault, "remote");
    if (records.length) notifyTransactions(vault);
    if (!more) return void pulled.set(vault, Date.now());
  }
}

async function pullSettings(session: SessionSnapshot, vault: string) {
  await keepHawalaSettings(session, vault, await readHawalaSettings(session, vault, "shamsi"));
}

/** Older work on these customers goes first. The server has to know a customer,
 * and a payment that is still here could make it refuse this hawala for its
 * credit limit. A tally that the server didn't take, or that another account
 * has to send, may stay here for good, so it holds nothing back. */
async function olderWorkWaits(
  session: SessionSnapshot,
  vault: string,
  { sender, recipient }: HawalaInput,
) {
  const customers = [sender.relationship_id, recipient.relationship_id].filter(Boolean);
  const waits = () =>
    withBookStore(
      session,
      vault,
      "sync",
      async (db) =>
        !!(await db.getFirstAsync(
          `SELECT 1 FROM event_log WHERE vault_id=? AND server_acked_at IS NULL
            AND rejected_at IS NULL AND tombstone_reason IS NULL
            AND relationship_id IN (SELECT value FROM json_each(?))
            AND (event_type='person_added' OR (last_reject_reason IS NULL
              AND COALESCE(actor_account_id,'') IN ('',?))) LIMIT 1`,
          vault,
          JSON.stringify(customers),
          session.accountId,
        )),
    );
  if (!customers.length || !(await waits())) return false;
  const { pushEvents } = require("./sync/push") as typeof import("./sync/push");
  await pushEvents(vault);
  return waits();
}

type Ready = {
  row: QueuedHawala & { request: string };
  events: string[];
  tried: boolean;
  // The phone's clock before and after this signature.
  clock?: { from: string; to: string };
};

/** The request for the next try. It is stored before it leaves, and it stays
 * the same until the server has answered. A request that no longer fits is
 * signed again under the same hawala id, which the server accepts only once. */
async function sign(
  session: SessionSnapshot,
  vault: string,
  first: QueuedHawala,
): Promise<Ready | "older" | null> {
  const accounts = hawalaDeltas(null, first.input);
  if (await olderWorkWaits(session, vault, first.input)) return "older";
  const signer = accounts.length ? await getDeviceSigner({ interactive: inForm(first.id) }) : null;
  return withBookStore(session, vault, "sync", async (db): Promise<Ready | null> => {
    const row = await queuedHawala(db, vault, first.id);
    if (!row || row.status === "refused" || row.account_id !== session.accountId) return null;
    if (editing.has(row.id)) return null;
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
    let hlc: HLC | null = last ? deserializeHLC(last) : null;
    // The date was wrong once. The server refuses such a clock until that day
    // has come. These entries are new and change nothing older, so today is right.
    const ahead = hlc !== null && hlc.pms > recorded + 86_400_000;
    if (ahead) hlc = null;
    const events = [];
    const notes = await keptHawalaNotes(db, vault, row.entries);
    for (const posting of queuedPayloads({ input, entries: row.entries }, recorded)) {
      if (!signer) throw new HawalaError("changed");
      const payload = { ...posting, note: notes.get(posting.entry_id) ?? posting.note };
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
    let clock: Ready["clock"];
    if (events.length && hlc && !ahead) {
      const to = serializeHLC(hlc);
      await setAppMetaInTx(db, "hlc_last", to);
      if (last) clock = { from: last, to };
    }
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
      clock,
    };
  });
}

export type HawalaNoteEntry = {
  id: string;
  note: string;
  name: string;
  language: HawalaLanguage;
  details: (HawalaDetails & { number: string }) | undefined;
};

/** A saved note that this person may reword. Null for one that isn't on the
 * server yet: its note is written in the hawala itself. */
export function readNoteEntry(
  session: SessionSnapshot,
  vault: string,
  id: string,
): Promise<HawalaNoteEntry | null> {
  return withBookStore(session, vault, "read", async (db, access) => {
    if (!session.jwt || !access.canAccessTransactions || !access.canEdit) return null;
    const row = await db.getFirstAsync<{
      note: string | null;
      name: string;
      relationship_id: string;
      record: string | null;
    }>(
      `SELECT e.note,u.display_name AS name,e.relationship_id,j.record FROM entries e
        JOIN relationships r ON r.id=e.relationship_id JOIN users u ON u.id=r.user_b_id
        LEFT JOIN hawala_journal j ON j.vault_id=e.vault_id AND j.id=e.hawala_id
       WHERE e.vault_id=? AND e.id=? AND e.hawala_id IS NOT NULL AND e.is_deleted=0
        AND NOT EXISTS (SELECT 1 FROM hawala_outbox o,json_each(o.entries) posted
          WHERE o.vault_id=e.vault_id AND posted.value=e.id)`,
      vault,
      id,
    );
    if (!row) return null;
    const record: HawalaRecord | null = json(row.record);
    const language = await hawalaNoteLanguages(vault, [row.relationship_id]);
    return {
      id,
      note: row.note ?? "",
      name: row.name,
      language: language(row.relationship_id),
      details: record ? { ...hawalaDetails(record), number: record.number } : undefined,
    };
  });
}

/** Reword a saved note. The server compares it with what was read before, so
 * nobody writes over somebody else's words. Needs internet. */
export async function saveHawalaNote(
  session: SessionSnapshot,
  vault: string,
  entry: Pick<HawalaNoteEntry, "id" | "note">,
  note: string,
) {
  let answer: Answer;
  try {
    answer = await callHawalas(
      session,
      vault,
      "/v1/vaults/" + vault + "/hawala-notes/" + entry.id,
      JSON.stringify({ note, previous: entry.note }),
      "PUT",
    );
  } catch (error) {
    if (error instanceof SessionChangedError || error instanceof HawalaError) throw error;
    throw new HawalaError("needsInternet");
  }
  const { ok, status, data } = answer;
  if (!ok || data?.note !== note) {
    if (data?.error_code === "hawala_note_conflict") {
      await pullHawalas(session, vault);
      throw new HawalaError("stale");
    }
    throw new HawalaError(
      [401, 403, 404].includes(status) && data?.error_code ? "access" : "storage",
    );
  }
  await withBookStore(session, vault, "sync", async (db) => {
    await keepHawalaNotes(db, vault, [[entry.id, note]]);
    await markBackupChange(db);
  });
  changed(vault);
}

// The slip may already be in the customer's hand. A request that nobody waits
// for tells the server to keep a number that is in use.
const keepingNumber = (request: string) => request.slice(0, -1) + ',"offline":true}';

// `typed`: the refusal went back into the form, and nothing is left here.
type Result = { saved?: HawalaRecord; refused?: string; typed?: boolean; stop?: boolean };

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
  let renewed = false;
  let ready = await sign(session, vault, first);
  for (;;) {
    if (!ready) return {};
    if (ready === "older") {
      pause(id);
      await hold("", PENDING);
      return {};
    }
    const { row, events, tried, clock }: Ready = ready;
    const asking = inForm(id) && !forms.get(id)!.keepsNumber;
    let answer: Answer;
    try {
      answer = await callHawalas(
        session,
        vault,
        "/v1/sync/hawala",
        asking ? row.request : keepingNumber(row.request),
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
    if (reason === TAKEN && !inForm(id)) {
      // The form closed in the meantime. Send it as one nobody waits for.
      if (asking) continue;
      kind = "again";
    }
    if (reason === NOT_PRIVATE && !renewed) {
      // Another phone may have settled this account since it was signed. Then
      // only the signature is too old.
      renewed = true;
      try {
        const { pullEvents } = require("./sync/pull") as typeof import("./sync/pull");
        await pullEvents(vault, session);
        const next = await sign(session, vault, first);
        if (next === null || next === "older" || next.row.request !== row.request) {
          ready = next;
          continue;
        }
      } catch (error) {
        if (error instanceof SessionChangedError || error instanceof TransactionAccessError)
          throw error;
        kind = "again";
      }
    }
    if (reason === "future_hlc" && clock)
      // Tallies must not go on from the wrong date either.
      await withBookStore(session, vault, "sync", async (db) => {
        if ((await getAppMetaInTx(db, "hlc_last")) === clock.to)
          await setAppMetaInTx(db, "hlc_last", clock.from);
      });
    if (kind === "refused" && reason) {
      const why = reason;
      const form = forms.get(id);
      const typed = !!form?.open() && !form.replaces;
      forms.delete(id);
      // It could still be an earlier try that was saved.
      if (tried || why === "hawala_conflict") await pull(session, vault);
      const refused = await withBookStore(session, vault, "sync", async (db) => {
        const current = await queuedHawala(db, vault, id);
        if (!current) return false;
        if (typed) await dropQueued(db, vault, current);
        else await refuseQueued(db, vault, current, why);
        await markBackupChange(db);
        return true;
      });
      pauses.delete(id);
      changed(vault);
      return refused ? { refused: why, typed } : {};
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
    const { rows, known } = await withBookStore(session, vault, "sync", async (db) => ({
      rows: await queuedHawalas(db, vault),
      known: (await getAppMetaInTx(db, hawalaMeta.settings(vault))) !== null,
    }));
    let failure: unknown;
    for (const row of rows) {
      if (row.status === "refused" || (only ? row.id !== only : forms.has(row.id))) continue;
      if (row.account_id !== session.accountId || editing.has(row.id)) continue;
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
 * the form. Without an answer it stays on this phone and goes later. `open` says
 * whether somebody still looks at the form. */
export async function recordHawala(
  session: SessionSnapshot,
  vault: string,
  review: HawalaReview,
  open: () => boolean = () => true,
): Promise<HawalaRow> {
  const row = await queueHawala(session, vault, review);
  if (isLimitedVault(vault)) return row;
  const { replaces, input } = review;
  // The slip may already be in the customer's hand with this number.
  const keepsNumber = !!replaces && replaces.number === input.number;
  forms.set(row.id, { open, replaces: !!replaces, keepsNumber });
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
  if (result.typed) throw hawalaRefusal(result.refused);
  if (result.refused)
    return { ...row, unsent: { ...row.unsent!, status: "refused", reason: result.refused } };
  return result.saved ?? row;
}
