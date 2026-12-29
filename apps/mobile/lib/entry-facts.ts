// Everything an opened tally needs, read once for the whole customer together
// with the list. So the buttons under a tally are right on the first frame, and
// nothing is asked again when a row opens.
//
// It only reads. Whether something may be changed is decided by
// lib/record-view.ts, and checked once more by the function that writes.
import { captureCurrentSession, type SessionSnapshot } from "./auth";
import { getDb, getInstallIdSync, isLimitedVault, type SQLiteTx } from "./db-tx";
import { isRecurringTallyId, isTransferUndoEntry, transferUndoId } from "./entry-correction-ids";
import {
  readCustomerEntryMoves,
  readRecurringTallyConflict,
  readTransferUndo,
  type TransferUndoState,
} from "./entry-corrections";
import {
  admittedInventory,
  decodeInventory,
  inventorySources,
  visibleInventory,
  type InventorySource,
  type StoredInventory,
} from "./inventory-state";
import { toMinorUnits } from "./money";
import { applyEventMutex } from "./projection";
import {
  moneyOf,
  NO_FACTS,
  reachedAccount,
  transferUndoStep,
  type EntryFacts,
  type MoveFact,
  type PeerFact,
  type SourceFact,
  type StockFact,
  type TransferUndoFact,
} from "./record-view";
import { openDrafts } from "./correction-draft";
import { listFailedCorrections } from "./tabs/db";
import type { TabLink } from "./tabs/types";
import { readPhotoCounts } from "./tally-photos";
import {
  billNumber,
  confirmedState,
  decodeTransaction,
  postedSale,
  visibleTransaction,
  type StoredTransaction,
} from "./transaction-model";
import { TransactionAccessError, withBookStore } from "./transaction-store";
import type { Entry } from "./types";

export type FactsRequest = {
  vaultId: string;
  personId: string;
  entries: readonly Entry[];
  /** The shared accounts these tallies belong to, open or ended. */
  links: readonly TabLink[];
  /** Whose photos were counted: the account that is signed in. */
  accountId: string | null;
  /** The phone is known to have no internet, so a move waits. */
  offline?: boolean;
  /** The facts from before. A row whose facts are the same keeps its object. */
  previous?: ReadonlyMap<string, EntryFacts>;
};

export type CustomerFacts = {
  facts: Map<string, EntryFacts>;
  /** This person may open bills and hawalas. Only asked when a tally came from one. */
  books: boolean;
};

/** Nothing is known to hang on it, and it has no photos. Most tallies are this one. */
const PLAIN: EntryFacts = Object.freeze({ ...NO_FACTS, photos: 0 });
/** An undo is looked up for the newest transfers. For older ones the button asks. */
const TRANSFERS = 24;

type Local = {
  cash: ReadonlySet<string>;
  /** Products are linked, whether or not this person may see them. */
  stocked: ReadonlySet<string>;
  photos: (entry: Entry) => number | null;
};

const scoped = (entry: Entry) => `${entry.tab ? "shared" : "private"}:${entry.id}`;

async function readLocal(db: SQLiteTx, request: FactsRequest): Promise<Local> {
  const { vaultId, entries, accountId } = request;
  const ids = JSON.stringify(entries.map((entry) => entry.id));
  const marked = await db.getAllAsync<{ kind: string; id: string }>(
    `SELECT kind,id FROM book_cashbook WHERE vault_id=? AND id IN (SELECT value FROM json_each(?))
     UNION SELECT substr(j.value,1,instr(j.value,':')-1),substr(j.value,instr(j.value,':')+1)
       FROM app_meta m,json_each(m.value) j WHERE m.key=?`,
    vaultId,
    ids,
    "book_cashbook_stock:" + vaultId,
  );
  // The same products the data layer counts before it lets a deletion be undone
  // (readRow in lib/entry-corrections.ts). A link that was taken off again is none.
  const stocked = await db.getAllAsync<{ kind: string; id: string }>(
    `SELECT i.kind,i.id FROM book_inventory i WHERE i.vault_id=? AND i.kind IN ('private','shared')
       AND i.id IN (SELECT value FROM json_each(?))
       AND ((json_array_length(i.pending,'$.stock')>0 AND json_extract(i.pending,'$.voided') IS NOT 1)
         OR (json_array_length(i.confirmed,'$.stock')>0 AND json_extract(i.confirmed,'$.voided') IS NOT 1)
         OR (json_array_length(i.sending,'$.stock')>0 AND json_extract(i.sending,'$.voided') IS NOT 1)
         OR json_array_length(i.prior)>0)`,
    vaultId,
    ids,
  );
  const queued = await db.getAllAsync<{ scope: string; id: string; photos: number }>(
    `SELECT scope,entry_id AS id,count(*) AS photos FROM tally_media_outbox
      WHERE vault_id=? AND install_id=? AND (account_id=? OR account_id='')
        AND entry_id IN (SELECT value FROM json_each(?)) GROUP BY scope,entry_id`,
    vaultId,
    getInstallIdSync(),
    accountId ?? "",
    ids,
  );
  const unsent = await db.getAllAsync<{ id: string }>(
    `SELECT target_id AS id FROM event_log WHERE vault_id=? AND origin='local'
       AND event_type='entry_created' AND server_acked_at IS NULL
       AND target_id IN (SELECT value FROM json_each(?))`,
    vaultId,
    ids,
  );
  const answered = await readPhotoCounts(db, vaultId, accountId);
  const waiting = new Map(queued.map((row) => [`${row.scope}:${row.id}`, row.photos]));
  const here = new Set(unsent.map((row) => row.id));
  return {
    cash: new Set(marked.map((row) => `${row.kind}:${row.id}`)),
    stocked: new Set(stocked.map((row) => `${row.kind}:${row.id}`)),
    photos: (entry) => {
      const own = waiting.get(scoped(entry)) ?? 0;
      // Only this phone knows it, or there is no account that could hold more.
      const onlyHere =
        !accountId ||
        (entry.tab
          ? entry.tab.local_pending && !reachedAccount(entry.tab)
          : here.has(entry.id));
      if (onlyHere) return own;
      const saved = answered(entry.id);
      // The remembered number is the account's. What waits here comes on top.
      return saved === null ? own || null : saved + own;
    },
  };
}

type Books = {
  stock: ReadonlyMap<string, readonly StockFact[]>;
  peers: ReadonlyMap<string, PeerFact>;
  sources: ReadonlyMap<string, SourceFact>;
  open: boolean;
};
const CLOSED: Books = { stock: new Map(), peers: new Map(), sources: new Map(), open: false };

async function readStock(
  db: SQLiteTx,
  vaultId: string,
  owner: string,
  entries: readonly Entry[],
): Promise<Map<string, StockFact[]>> {
  const lines = new Map<string, StockFact[]>();
  const rows = await db.getAllAsync<InventorySource>(
    `${inventorySources} WHERE i.vault_id=? AND i.kind IN ('private','shared')
       AND i.id IN (SELECT value FROM json_each(?))`,
    vaultId,
    JSON.stringify(entries.map((entry) => entry.id)),
  );
  const linked = rows.flatMap((row) => {
    if (row.removed) return [];
    const record = visibleInventory(admittedInventory(row), owner);
    return record && "stock" in record && !record.voided && record.stock.length
      ? [{ key: `${row.kind}:${row.id}`, stock: record.stock }]
      : [];
  });
  if (!linked.length) return lines;
  const products = await db.getAllAsync<StoredInventory>(
    `SELECT * FROM book_inventory WHERE vault_id=? AND kind='product'
       AND id IN (SELECT value FROM json_each(?))`,
    vaultId,
    JSON.stringify([
      ...new Set(linked.flatMap(({ stock }) => stock.map((item) => item.product_id))),
    ]),
  );
  const catalog = new Map(
    products.map((product) => [product.id, visibleInventory(decodeInventory(product), owner)]),
  );
  for (const { key, stock } of linked)
    lines.set(
      key,
      stock.flatMap(({ product_id, qty_milli, size }) => {
        const product = catalog.get(product_id);
        return product?.kind === "product"
          ? [{ name: product.name, unit: size ?? product.unit, qty_milli }]
          : [];
      }),
    );
  return lines;
}

async function readPeers(db: SQLiteTx, vaultId: string, entries: readonly Entry[]) {
  const peers = new Map<string, PeerFact>();
  const rows = await db.getAllAsync<{
    id: string;
    personId: string;
    name: string;
    amount: number;
    currency: string | null;
    same: number;
  }>(
    `SELECT e.id,r.user_b_id AS personId,u.display_name AS name,p.amount_afn AS amount,p.currency,
       p.relationship_id=e.relationship_id AS same
      FROM entries e JOIN entries p ON p.vault_id=e.vault_id AND p.transfer_id=e.transfer_id
        AND p.transfer_side<>e.transfer_side
      JOIN relationships r ON r.id=p.relationship_id AND r.vault_id=e.vault_id
      JOIN users u ON u.id=r.user_b_id
     WHERE e.vault_id=? AND e.id IN (SELECT value FROM json_each(?)) AND e.transfer_id IS NOT NULL
       AND e.deleted_at IS NULL AND p.deleted_at IS NULL`,
    vaultId,
    JSON.stringify(entries.map((entry) => entry.id)),
  );
  for (const row of rows)
    peers.set(row.id, {
      personId: row.personId,
      name: row.name,
      minor: Math.abs(toMinorUnits(row.amount)),
      currency: row.currency ?? "",
      same: row.same === 1,
    });
  return peers;
}

/** Which bill or hawala a tally came from, by its number. */
async function readSources(
  db: SQLiteTx,
  vaultId: string,
  owner: string,
  entries: readonly Entry[],
): Promise<Map<string, SourceFact>> {
  const sources = new Map<string, SourceFact>();
  const hawalas = entries.filter((entry) => entry.hawala_id);
  if (hawalas.length) {
    const numbers = new Map(
      (
        await db.getAllAsync<{ id: string; number: string | null }>(
          `SELECT id,json_extract(record,'$.number') AS number FROM hawala_journal
            WHERE vault_id=? AND id IN (SELECT value FROM json_each(?))`,
          vaultId,
          JSON.stringify(hawalas.map((entry) => entry.hawala_id)),
        )
      ).map((row) => [row.id, row.number]),
    );
    for (const entry of hawalas) {
      const number = numbers.get(entry.hawala_id!);
      sources.set(entry.id, {
        kind: "hawala",
        id: entry.hawala_id!,
        number: number == null ? null : String(number),
      });
    }
  }
  const bills = entries.filter((entry) => entry.bill_balance && !entry.hawala_id);
  if (bills.length) {
    const ids = JSON.stringify(bills.map((entry) => entry.id));
    const rows = await db.getAllAsync<StoredTransaction>(
      `SELECT id,account_id,confirmed,pending,sending,problem FROM book_transactions WHERE vault_id=?
        AND (json_extract(confirmed,'$.bill.entry_id') IN (SELECT value FROM json_each(?))
          OR json_extract(pending,'$.bill.entry_id') IN (SELECT value FROM json_each(?)))`,
      vaultId,
      ids,
      ids,
    );
    for (const row of rows) {
      const state = decodeTransaction(row);
      const mine = !row.pending || !row.account_id || row.account_id === owner;
      const shown = visibleTransaction(mine ? state : confirmedState(state.confirmed));
      const sale = shown && postedSale(shown);
      const entryId = sale?.bill?.entry_id;
      if (sale?.bill && entryId)
        sources.set(entryId, { kind: "bill", id: row.id, number: billNumber(row.id, sale.bill) });
    }
    for (const entry of bills)
      if (!sources.has(entry.id)) sources.set(entry.id, { kind: "bill", id: null, number: null });
  }
  return sources;
}

/** The part that needs the books. Closed books are no error: the row then says so. */
async function readBooks(
  session: SessionSnapshot,
  vaultId: string,
  entries: readonly Entry[],
  stocked: ReadonlySet<string>,
): Promise<Books> {
  const withStock = entries.filter((entry) => stocked.has(scoped(entry)));
  const transfers = entries.filter((entry) => !entry.tab && entry.transfer_id && !entry.hawala_id);
  const sourced = entries.filter((entry) => !entry.tab && (entry.hawala_id || entry.bill_balance));
  if (!withStock.length && !transfers.length && !sourced.length) return CLOSED;
  try {
    return await withBookStore(session, vaultId, "read", async (db, caps) => ({
      stock:
        caps.canReadInventory && withStock.length
          ? await readStock(db, vaultId, caps.owner, withStock)
          : CLOSED.stock,
      peers: transfers.length ? await readPeers(db, vaultId, transfers) : CLOSED.peers,
      sources:
        caps.canAccessTransactions && sourced.length
          ? await readSources(db, vaultId, caps.owner, sourced)
          : CLOSED.sources,
      open: caps.canAccessTransactions,
    }));
  } catch (error) {
    if (error instanceof TransactionAccessError) return CLOSED;
    throw error;
  }
}

async function readMoves(request: FactsRequest): Promise<Map<string, MoveFact>> {
  const moves = new Map<string, MoveFact>();
  const result = await readCustomerEntryMoves(request.personId);
  if (!result.ok || !result.moves.length) return moves;
  const db = await getDb();
  const names = new Map(
    (
      await db.getAllAsync<{ id: string; personId: string; name: string; gone: number }>(
        `SELECT r.id,r.user_b_id AS personId,u.display_name AS name,r.archived_at IS NOT NULL AS gone
          FROM relationships r JOIN users u ON u.id=r.user_b_id
         WHERE r.vault_id=? AND r.id IN (SELECT value FROM json_each(?))`,
        request.vaultId,
        JSON.stringify(result.moves.map((move) => move.targetRelationshipId)),
      )
    ).map((row) => [row.id, row]),
  );
  // Newest first, so the first answer about a tally is the one that counts.
  for (const move of result.moves) {
    const target = names.get(move.targetRelationshipId);
    if (!target) continue;
    const fact: MoveFact = {
      name: target.name,
      personId: target.gone ? null : target.personId,
      state: move.pending ? (request.offline ? "later" : "going") : "failed",
      code: move.reason ?? null,
    };
    for (const id of move.pending ? [move.sourceEntryId, move.entryId] : [move.sourceEntryId])
      if (!moves.has(id)) moves.set(id, fact);
  }
  return moves;
}

/** Undone or not follows from the list itself. The data layer is only asked about
 *  transfers that still stand. */
async function readTransferUndos(entries: readonly Entry[]): Promise<Map<string, TransferUndoFact>> {
  const undos = new Map<string, TransferUndoFact>();
  const transfers = entries.filter((entry) => !entry.tab && entry.transfer_id && !entry.hawala_id);
  if (!transfers.length) return undos;
  const undoing = new Map<string, Entry>();
  const open: Entry[] = [];
  for (const entry of transfers)
    if (isTransferUndoEntry(entry.transfer_id, entry.transfer_side, entry.id))
      undoing.set(entry.transfer_id!, entry);
    else open.push(entry);
  const standing: Entry[] = [];
  for (const entry of open) {
    const undo = undoing.get(transferUndoId(entry.transfer_id!) ?? "");
    if (!undo) {
      standing.push(entry);
      continue;
    }
    undos.set(entry.id, { step: "undone", at: undo.created_at });
    undos.set(undo.id, { step: "open", at: entry.created_at });
  }
  standing.sort((a, b) => b.created_at - a.created_at);
  const asked = new Map<string, TransferUndoState>();
  for (const entry of standing.slice(0, TRANSFERS)) {
    const id = entry.transfer_id!;
    let state = asked.get(id);
    if (!state) {
      state = await readTransferUndo(entry.id);
      asked.set(id, state);
    }
    undos.set(entry.id, { step: transferUndoStep(state), at: null });
  }
  return undos;
}

const same = (a: EntryFacts, b: EntryFacts) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * The facts of every tally in the list. It never throws for a part that is closed
 * or can't be read: such a part is left out, and the write says what is wrong.
 */
export async function readCustomerFacts(request: FactsRequest): Promise<CustomerFacts> {
  const { vaultId, entries, links, previous } = request;
  const facts = new Map<string, EntryFacts>();
  if (!entries.length || isLimitedVault(vaultId)) return { facts, books: false };
  const session = await captureCurrentSession();
  const db = await getDb();
  const local = await applyEventMutex.runExclusive(() => readLocal(db, request));
  const books = await readBooks(session, vaultId, entries, local.stocked).catch(() => CLOSED);
  const drafts = openDrafts(vaultId);
  const [moves, undos, failed] = await Promise.all([
    readMoves(request).catch(() => new Map<string, MoveFact>()),
    readTransferUndos(entries).catch(() => new Map<string, TransferUndoFact>()),
    Promise.all(
      [...new Map(links.map((link) => [link.tab_id, link])).values()].map((link) =>
        listFailedCorrections(link).catch(() => []),
      ),
    ),
  ]);
  // The newest one of each tally comes first.
  const refused = new Map<
    string,
    Required<Pick<EntryFacts, "refused" | "refusedDirect" | "refusedId">>
  >();
  for (const row of failed.flat())
    if (!refused.has(row.entryId))
      refused.set(row.entryId, {
        refused: row.code,
        refusedDirect: row.direct ?? null,
        refusedId: row.requestId,
      });
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const money = (id: string | null | undefined) => {
    const other = id ? byId.get(id) : undefined;
    return other ? { ...moneyOf(other), id: other.id, date: other.created_at } : null;
  };

  for (const entry of entries) {
    const key = scoped(entry);
    const stock = books.stock.get(key) ?? NO_FACTS.stock;
    const count = local.photos(entry);
    const older = money(entry.tab?.replaces_entry_id);
    const answer = !entry.tab && isRecurringTallyId(entry.id)
      ? await readRecurringTallyConflict(entry.id)
      : null;
    const next: EntryFacts = {
      ...(answer?.ok && answer.conflict ? { recurringConflict: answer.conflict } : {}),
      stock,
      cash: local.cash.has(key),
      // Products this person may not see still keep a deletion from being undone.
      photos: count === 0 && !stock.length && local.stocked.has(key) ? null : count,
      move: moves.get(entry.id) ?? null,
      peer: books.peers.get(entry.id) ?? null,
      source: books.sources.get(entry.id) ?? null,
      undo: undos.get(entry.id) ?? null,
      draft: drafts.get(entry.id) ?? null,
      newer: money(entry.tab?.replaced_by_entry_id),
      older: older && { minor: older.minor, currency: older.currency, id: older.id },
      ...(refused.get(entry.id) ?? { refused: null }),
    };
    const before = previous?.get(entry.id);
    facts.set(
      entry.id,
      before && same(before, next)
        ? before
        : same(next, PLAIN)
          ? PLAIN
          : same(next, NO_FACTS)
            ? NO_FACTS
            : next,
    );
  }
  return { facts, books: books.open };
}

/** The same for somebody who only needs the tallies. */
export async function readEntryFacts(request: FactsRequest): Promise<Map<string, EntryFacts>> {
  return (await readCustomerFacts(request)).facts;
}

const counted = new WeakMap<EntryFacts, Map<number, EntryFacts>>();
/** The same facts with the number of photos the network has just answered. The
 *  same number gives the same object, so a row that did not change stays memo. */
export function withPhotos(facts: EntryFacts, photos: number | null): EntryFacts {
  if (photos === null || photos === facts.photos) return facts;
  let known = counted.get(facts);
  if (!known) counted.set(facts, (known = new Map()));
  let next = known.get(photos);
  if (!next) known.set(photos, (next = { ...facts, photos }));
  return next;
}
