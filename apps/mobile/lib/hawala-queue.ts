import { entryCurrencyMatchesSql } from "./currency-scope";
import { getInstallIdSync, type SQLiteTx } from "./db-tx";
import type { EntryCreatedEvent } from "./events";
import { serializeHLC } from "./hlc";
import {
  hawalaCashSides,
  hawalaPayloads,
  mergeHawalaHeads,
  type HawalaInput,
  type HawalaRecord,
} from "./hawala-model";
import { applyEntryCreated } from "./projection/entries";

// Hawalas that the server doesn't have yet. The row holds what the person
// recorded and the ids of its account entries. Nothing is signed until it is
// sent, because a late signature could fall inside a settled account.
export type QueuedHawala = {
  id: string;
  account_id: string;
  created_at: number;
  input: HawalaInput;
  entries: string[];
  // The exact signed request. It exists from the first try until the server
  // answers, and goes again unchanged when the answer was lost.
  request: string | null;
  status: "waiting" | "uncertain" | "refused";
  reason: string | null;
  // A hard credit limit keeps the amounts out of the balances until the
  // server has accepted them.
  deferred: boolean;
};
type Stored = Omit<QueuedHawala, "input" | "entries" | "deferred"> & {
  input: string;
  entries: string;
  deferred: number;
};

/** What this phone recorded without the server's answer, for the journal. */
export type HawalaUnsent = Pick<QueuedHawala, "status" | "reason" | "deferred"> & {
  // Another account recorded it on this phone, and only that account sends it.
  other?: true;
};
export type HawalaRow = HawalaRecord & { unsent?: HawalaUnsent };

/** Whether it counts now, on this phone. A slip is only for these. */
export const hawalaCounts = (row: HawalaRow) =>
  !row.cancelled && row.unsent?.status !== "refused" && !row.unsent?.deferred;

export class UnsentHawalaError extends Error {
  constructor() {
    super("A hawala with this customer has not been sent");
    this.name = "UnsentHawalaError";
  }
}

const read = (row: Stored): QueuedHawala => ({
  ...row,
  input: JSON.parse(row.input),
  entries: JSON.parse(row.entries),
  deferred: row.deferred === 1,
});
const columns = "id,account_id,created_at,input,entries,request,status,reason,deferred";

/** What waits in this kaata, from every account that used this phone. Their
 * amounts are in the balances, so nobody may lose sight of one. */
export async function queuedHawalas(db: SQLiteTx, vault: string) {
  const rows = await db.getAllAsync<Stored>(
    `SELECT ${columns} FROM hawala_outbox WHERE vault_id=? ORDER BY created_at,rowid`,
    vault,
  );
  return rows.map(read);
}

export async function queuedHawala(db: SQLiteTx, vault: string, id: string) {
  const row = await db.getFirstAsync<Stored>(
    `SELECT ${columns} FROM hawala_outbox WHERE vault_id=? AND id=?`,
    vault,
    id,
  );
  return row ? read(row) : null;
}

/** Cash moves as soon as the hawala is recorded, like the balances do. */
export async function queuedHawalaCash(db: SQLiteTx, vault: string) {
  return (await queuedHawalas(db, vault))
    .filter((row) => row.status !== "refused" && !row.deferred)
    .map(({ input }) => ({
      id: input.id,
      number: input.number,
      currency: input.currency,
      occurred_at_ms: input.occurred_at_ms,
      ...hawalaCashSides(input),
    }))
    .filter((row) => row.cash_in || row.cash_out);
}

// The server checks a hawala against accounts that are private, active and not
// settled later. Nothing may change that while one is on its way.
export async function hasUnsentHawala(
  db: Pick<SQLiteTx, "getFirstAsync">,
  vault: string,
  relationship: string,
) {
  const row = await db.getFirstAsync(
    `SELECT 1 FROM hawala_outbox WHERE vault_id=? AND status<>'refused'
      AND ? IN (json_extract(input,'$.sender.relationship_id'),
        json_extract(input,'$.recipient.relationship_id')) LIMIT 1`,
    vault,
    relationship,
  );
  return !!row;
}
export async function assertNoUnsentHawala(db: SQLiteTx, vault: string, relationship: string) {
  if (await hasUnsentHawala(db, vault, relationship)) throw new UnsentHawalaError();
}

export function queuedPayloads(row: Pick<QueuedHawala, "input" | "entries">, recorded: number) {
  let next = 0;
  return hawalaPayloads(row.input, () => row.entries[next++], recorded);
}

/** Notes that differ from the reference in the signed entry: the ones chosen
 * here for a hawala that isn't sent yet, and later wording from the server. */
export async function keepHawalaNotes(db: SQLiteTx, vault: string, notes: [string, string][]) {
  for (const [entry, note] of notes)
    await db.runAsync(
      "INSERT OR REPLACE INTO hawala_notes(vault_id,entry_id,note) VALUES(?,?,?)",
      vault,
      entry,
      note,
    );
}
export async function keptHawalaNotes(db: SQLiteTx, vault: string, entries: string[]) {
  const rows = await db.getAllAsync<{ entry_id: string; note: string }>(
    `SELECT entry_id,note FROM hawala_notes
     WHERE vault_id=? AND entry_id IN (SELECT value FROM json_each(?))`,
    vault,
    JSON.stringify(entries),
  );
  return new Map(rows.map((row) => [row.entry_id, row.note]));
}

/** When these accounts were last settled or shared. A new entry has to be newer,
 * also when it is backdated or this phone's clock is slow. */
export async function lastClosed(
  db: SQLiteTx,
  vault: string,
  accounts: { relationship_id: string; currency: string }[],
) {
  let closed = 0;
  for (const { relationship_id: id, currency } of accounts) {
    const row = await db.getFirstAsync<{ floor: number | null }>(
      `SELECT MAX(ms) AS floor FROM (
        SELECT linked_at AS ms FROM tab_links WHERE vault_id=? AND relationship_id=?
        UNION ALL SELECT settled_at_ms FROM settlements s WHERE s.vault_id=? AND s.relationship_id=?
          AND ${entryCurrencyMatchesSql("s", currency)}
      )`,
      vault,
      id,
      vault,
      id,
    );
    closed = Math.max(closed, row?.floor ?? 0);
  }
  return closed;
}

// The balances move at once. The marker tells these rows from the real ones:
// the signed entries that a pull brings have the same ids and replace them.
export async function showQueuedEntries(
  db: SQLiteTx,
  vault: string,
  row: Pick<QueuedHawala, "input" | "entries" | "account_id">,
  recorded: number,
) {
  const hlc = { pms: recorded, l: 0, did: getInstallIdSync() };
  for (const payload of queuedPayloads(row, recorded)) {
    const known = await db.getFirstAsync<{ pending: string | null }>(
      "SELECT json_extract(field_hlcs,'$.hawala_pending') AS pending FROM entries WHERE id=?",
      payload.entry_id,
    );
    if (known && known.pending === null) continue;
    const event: EntryCreatedEvent = {
      event_id: payload.entry_id,
      event_type: "entry_created",
      vault_id: vault,
      target_id: payload.entry_id,
      relationship_id: payload.relationship_id,
      hlc,
      device_id: hlc.did,
      actor_account_id: row.account_id,
      payload_schema: 1,
      author_user_id_local_only: "",
      appended_at: recorded,
      server_acked_at: null,
      rejected_at: null,
      origin: "local",
      payload,
    };
    await applyEntryCreated(db, event);
    await db.runAsync(
      `UPDATE entries SET field_hlcs=json_set(field_hlcs,'$.hawala_pending',json(?))
       WHERE vault_id=? AND id=?`,
      serializeHLC(hlc),
      vault,
      payload.entry_id,
    );
  }
}

// A row that a pull has already replaced has no marker and stays.
export async function hideQueuedEntries(
  db: Pick<SQLiteTx, "runAsync">,
  vault: string,
  row: { id: string; entries: string[] },
) {
  const { changes } = await db.runAsync(
    `DELETE FROM entries WHERE vault_id=? AND hawala_id=?
      AND id IN (SELECT value FROM json_each(?))
      AND json_extract(field_hlcs,'$.hawala_pending') IS NOT NULL`,
    vault,
    row.id,
    JSON.stringify(row.entries),
  );
  return changes > 0;
}

/** The server has it. Its entries stay as they are until the pull brings the
 * signed ones. */
async function closeQueued(db: SQLiteTx, vault: string, id: string) {
  const row = await queuedHawala(db, vault, id);
  if (!row) return false;
  await db.runAsync(
    `UPDATE entries SET field_hlcs=json_remove(field_hlcs,'$.hawala_pending')
     WHERE vault_id=? AND hawala_id=? AND id IN (SELECT value FROM json_each(?))`,
    vault,
    id,
    JSON.stringify(row.entries),
  );
  await db.runAsync("DELETE FROM hawala_outbox WHERE vault_id=? AND id=?", vault, id);
  return true;
}

/** The amounts leave the balances. What was recorded stays, with the reason. */
export async function refuseQueued(
  db: SQLiteTx,
  vault: string,
  row: Pick<QueuedHawala, "id" | "entries">,
  reason: string,
) {
  const hidden = await hideQueuedEntries(db, vault, row);
  await db.runAsync(
    "UPDATE hawala_outbox SET status='refused',request=NULL,reason=? WHERE vault_id=? AND id=?",
    reason,
    vault,
    row.id,
  );
  return hidden;
}

export async function dropQueued(db: SQLiteTx, vault: string, row: QueuedHawala) {
  await hideQueuedEntries(db, vault, row);
  await db.runAsync(
    "DELETE FROM hawala_notes WHERE vault_id=? AND entry_id IN (SELECT value FROM json_each(?))",
    vault,
    JSON.stringify(row.entries),
  );
  await db.runAsync("DELETE FROM hawala_outbox WHERE vault_id=? AND id=?", vault, row.id);
}

/** Save confirmed records in the journal and the cash book, and close what was
 * waiting for them, all in one transaction. Cash is never counted twice. */
export async function keepHawalas(db: SQLiteTx, vault: string, records: HawalaRecord[]) {
  let closed = false;
  for (const record of records) {
    const { cash_in, cash_out } = hawalaCashSides(record);
    // An answer to one change says nothing about earlier numbers. Keep them,
    // so that an old slip can still be found until the next page brings them.
    const old = await db.getFirstAsync<{ record: string }>(
      "SELECT record FROM hawala_journal WHERE vault_id=? AND id=?",
      vault,
      record.id,
    );
    const [head] = mergeHawalaHeads(old ? [JSON.parse(old.record)] : [], [record]);
    await db.runAsync(
      `INSERT INTO hawala_journal(vault_id,id,revision,record) VALUES(?,?,?,?)
       ON CONFLICT(vault_id,id) DO UPDATE SET revision=excluded.revision,record=excluded.record
       WHERE excluded.revision>=hawala_journal.revision`,
      vault,
      record.id,
      head.revision,
      JSON.stringify(head),
    );
    await db.runAsync(
      `INSERT INTO book_hawala_cash
        (vault_id,id,revision,number,currency,amount_minor,occurred_at_ms,cash_in,cash_out,
          cash_in_minor,cash_out_minor)
        VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(vault_id,id) DO UPDATE SET
          revision=excluded.revision, number=excluded.number, currency=excluded.currency,
          amount_minor=excluded.amount_minor, occurred_at_ms=excluded.occurred_at_ms,
          cash_in=excluded.cash_in, cash_out=excluded.cash_out,
          cash_in_minor=excluded.cash_in_minor, cash_out_minor=excluded.cash_out_minor
        WHERE excluded.revision>book_hawala_cash.revision`,
      vault,
      record.id,
      record.revision,
      record.number,
      record.currency,
      record.amount_minor,
      record.occurred_at_ms,
      Number(cash_in > 0),
      Number(cash_out > 0),
      cash_in,
      cash_out,
    );
    if (await closeQueued(db, vault, record.id)) closed = true;
  }
  return closed;
}

// The journal is complete once every page has arrived. Until then the highest
// number here is not the highest number, so none is suggested.
export const hawalaMeta = {
  cursor: (vault: string) => "hawala_cursor:" + vault,
  complete: (vault: string) => "hawala_complete:" + vault,
  numbering: (vault: string) => "hawala_numbering:" + vault,
  settings: (vault: string) => "hawala_settings:" + vault,
  notes: (vault: string) => "hawala_notes:" + vault,
};

/** This account may no longer read the journal. The server refuses what waits
 * here as well, so it stops counting. If it was saved after all, its entries
 * come with the ledger, and the row closes when access returns. LostHawalas
 * tells the person. Returns whether a balance changed. */
export async function forgetHawalas(db: SQLiteTx, vault: string, owner: string, refuse: boolean) {
  await db.runAsync("DELETE FROM hawala_journal WHERE vault_id=?", vault);
  await db.runAsync("DELETE FROM book_hawala_cash WHERE vault_id=?", vault);
  for (const key of Object.values(hawalaMeta))
    await db.runAsync("DELETE FROM app_meta WHERE key=?", key(vault));
  if (!refuse) return false;
  let hidden = false;
  for (const row of await queuedHawalas(db, vault))
    if (row.account_id === owner && row.status !== "refused")
      hidden = (await refuseQueued(db, vault, row, "transaction_forbidden")) || hidden;
  return hidden;
}
