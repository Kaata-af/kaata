import {
  mergeHawalaHeads,
  type HawalaNumbering,
  type HawalaRecord,
  type InventoryRecord,
} from "./mobile-domain";
import { bookVersion } from "./web-sync-headers";
import { WebApiError, type WebSession } from "./web-auth";
import { cashKey, readWebCashbook, type WebCashbook } from "./web-cashbook";
import { inventoryKey, readInventory } from "./web-inventory";
import { readWebHawalas } from "./web-ledger";
import { inWebStore, stored, type StoreName } from "./web-store";
import { readTransactions, type Transaction } from "./web-transactions";

// The four long lists of a kaata beside its ledger. The server sends each one
// from a revision on, so a browser can keep a copy and ask only for the rest.

type CashRow = WebCashbook["records"][number];
type Feeds = {
  sales: { row: Transaction; about: { permissions: string[]; canReadCosts: boolean } };
  stock: {
    row: InventoryRecord;
    about: {
      permissions: string[];
      transactionStockMilli?: Record<string, number>;
      transactionStockFactors?: Record<string, number>;
      supportsAdjustmentUndo?: boolean;
    };
  };
  cash: { row: CashRow; about: Omit<WebCashbook, "after" | "records"> };
  hawalas: { row: HawalaRecord; about: { numbering?: HawalaNumbering; managesNumbers: boolean } };
};

export type FeedName = keyof Feeds;
export type FeedRow<Feed extends FeedName> = Feeds[Feed]["row"];
/** What the server says about the whole list, with every answer. */
export type FeedAbout<Feed extends FeedName> = Feeds[Feed]["about"];
export type FeedRows<Feed extends FeedName> = ReadonlyMap<string, FeedRow<Feed>>;

type Changes<Feed extends FeedName> = {
  rows: FeedRow<Feed>[];
  about: FeedAbout<Feed>;
  /** The last revision that was read. Nothing before it is missing. */
  after: number;
  /** These are all rows, and older ones no longer count. */
  whole: boolean;
};
type Place = { session: WebSession; vaultID: string; signal: AbortSignal; owner: boolean };

export function feedKey<Feed extends FeedName>(feed: Feed, row: FeedRow<Feed>): string {
  if (feed === "stock") return inventoryKey(row as InventoryRecord);
  if (feed === "cash") return cashKey(row as CashRow);
  return row.id;
}

/** The newer version of one row. A hawala also keeps the numbers it had before. */
function newer<Feed extends FeedName>(
  feed: Feed,
  old: FeedRow<Feed> | undefined,
  row: FeedRow<Feed>,
): FeedRow<Feed> {
  if (!old) return row;
  if (feed === "hawalas") return mergeHawalaHeads([old as HawalaRecord], [row as HawalaRecord])[0];
  // An older page can have kept the same revision without the fields it doesn't know.
  return row.revision >= old.revision ? row : old;
}

/** Deleted rows stay in it, so that a late answer cannot bring them back. */
export function mergeFeed<Feed extends FeedName>(
  feed: Feed,
  rows: FeedRows<Feed>,
  changes: readonly FeedRow<Feed>[],
): FeedRows<Feed> {
  let merged: Map<string, FeedRow<Feed>> | undefined;
  for (const row of changes) {
    const key = feedKey(feed, row);
    const old = (merged ?? rows).get(key);
    const next = newer(feed, old, row);
    if (next !== old) (merged ??= new Map(rows)).set(key, next);
  }
  return merged ?? rows;
}

async function read(feed: FeedName, place: Place, after: number): Promise<Changes<FeedName>> {
  if (feed === "sales") {
    const { permissions, canReadCosts, ...page } = await readTransactions(
      place,
      after,
      place.owner,
    );
    return { ...page, about: { permissions, canReadCosts }, whole: !after };
  }
  if (feed === "stock") {
    const {
      permissions,
      transactionStockMilli,
      transactionStockFactors,
      supportsAdjustmentUndo,
      ...page
    } = await readInventory(place, after);
    return {
      ...page,
      about: {
        permissions,
        transactionStockMilli,
        transactionStockFactors,
        supportsAdjustmentUndo,
      },
      whole: !after,
    };
  }
  if (feed === "cash") {
    const { after: end, records, ...about } = await readWebCashbook(place, after);
    return { rows: records, after: end, about, whole: !after };
  }
  const page = await readWebHawalas(place.vaultID, after, place.signal);
  const { rows, numbering, managesNumbers } = page;
  const about = { managesNumbers, ...(numbering ? { numbering } : {}) };
  return { rows, after: rows.at(-1)?.revision ?? after, about, whole: !after };
}

/** What changed since `after`. `known` is what the last answer said. */
export async function readFeed<Feed extends FeedName>(
  feed: Feed,
  place: Place,
  after: number,
  known?: FeedAbout<Feed>,
): Promise<Changes<Feed>> {
  // Day keys contain the unit. A delta cannot remove an obsolete cash day.
  if (feed === "cash" && bookVersion(place.vaultID)) after = 0;
  const next = await read(feed, place, after);
  // A new grant shows or hides costs on sales that did not change.
  const costs = (about?: object) => (about as { canReadCosts?: boolean })?.canReadCosts;
  const again = feed === "sales" && after > 0 && costs(next.about) !== costs(known);
  return (again ? await read(feed, place, 0) : next) as Changes<Feed>;
}

/** The server said that this person may not read it, or not from there on. */
export const feedRefused = (cause: unknown) =>
  cause instanceof WebApiError && [401, 403, 404, 410, 422].includes(cause.status);

// ---- The copies in this browser ---------------------------------------------

type StoredAbout<Feed extends FeedName> = {
  key: string;
  feed: Feed;
  vault: string;
  after: number;
  about: FeedAbout<Feed>;
  /** The `FIELDS` of the page that wrote it. */
  fields?: number;
};
/** Goes up when this page reads more from a row than before. 1: what a typed item cost. */
const FIELDS: Partial<Record<FeedName, number>> = { sales: 1 };
/** Up to where a copy is complete. One of an older page lacks fields in every row, so it is
 *  shown, but read again from the start. */
const readUpTo = ({ feed, after, fields = 0 }: StoredAbout<FeedName>) =>
  fields < (FIELDS[feed] ?? 0) ? 0 : after;
type StoredRow = { vault: string; feed: FeedName; key: string; row: FeedRow<FeedName> };
type Stores = (name: StoreName) => IDBObjectStore;

export const FEEDS: readonly FeedName[] = ["sales", "stock", "cash", "hawalas"];
export const feedCopyKey = (feed: FeedName, vaultID: string) => `feed:${feed}:${vaultID}`;
const everyRow = (feed: FeedName, vaultID: string) =>
  IDBKeyRange.bound([vaultID, feed], [vaultID, feed, []]);

export type FeedCopy<Feed extends FeedName> = {
  rows: FeedRows<Feed>;
  about: FeedAbout<Feed>;
  after: number;
};

export function readFeedCopy<Feed extends FeedName>(
  session: WebSession,
  vaultID: string,
  feed: Feed,
): Promise<FeedCopy<Feed> | undefined> {
  return inWebStore(session, ["copies", "rows"], "readonly", async (store) => {
    const kept = await stored<StoredAbout<Feed> | undefined>(
      store("copies").get(feedCopyKey(feed, vaultID)),
    );
    if (!kept) return;
    const rows = await stored<StoredRow[]>(store("rows").getAll(everyRow(feed, vaultID)));
    return {
      rows: new Map(rows.map(({ key, row }) => [key, row as FeedRow<Feed>])),
      about: kept.about,
      after: readUpTo(kept),
    };
  }).catch(() => undefined);
}

async function putRows<Feed extends FeedName>(
  store: Stores,
  vault: string,
  feed: Feed,
  rows: Iterable<FeedRow<Feed>>,
  fresh = false,
) {
  for (const row of rows) {
    const key = feedKey(feed, row);
    const old = fresh
      ? undefined
      : await stored<StoredRow | undefined>(store("rows").get([vault, feed, key]));
    const next = newer(feed, old?.row as FeedRow<Feed> | undefined, row);
    if (next !== old?.row) store("rows").put({ vault, feed, key, row: next } satisfies StoredRow);
  }
}

/**
 * Keeps an answer of the server. `from` is the revision it was asked from, and
 * `all` are the rows as this page knows them now, for a copy that is missing or
 * further behind. Without them such a copy stays as it is.
 */
export async function keepFeedCopy<Feed extends FeedName>(
  session: WebSession,
  vaultID: string,
  feed: Feed,
  from: number,
  changes: Changes<Feed>,
  all?: FeedRows<Feed>,
) {
  await inWebStore(session, ["copies", "rows"], "readwrite", async (store) => {
    const key = feedCopyKey(feed, vaultID);
    const kept = await stored<StoredAbout<Feed> | undefined>(store("copies").get(key));
    // Another tab may know newer ones.
    if (kept && kept.after > changes.after) return;
    if (kept && !changes.whole && readUpTo(kept) >= from)
      await putRows(store, vaultID, feed, changes.rows);
    else {
      const rows = all?.values() ?? (changes.whole ? changes.rows : undefined);
      if (!rows) return;
      store("rows").delete(everyRow(feed, vaultID));
      await putRows(store, vaultID, feed, rows, true);
    }
    const about = { ...kept?.about, ...changes.about };
    store("copies").put({
      key,
      feed,
      vault: vaultID,
      after: changes.after,
      about,
      fields: FIELDS[feed],
    } satisfies StoredAbout<Feed>);
  });
}

/**
 * Adds rows that the server confirmed, inside a transaction. They say nothing
 * about the revisions before them, so the cursor stays.
 */
export async function addToFeedCopy<Feed extends FeedName>(
  store: Stores,
  vaultID: string,
  feed: Feed,
  rows: readonly FeedRow<Feed>[],
) {
  if (await stored(store("copies").get(feedCopyKey(feed, vaultID))))
    await putRows(store, vaultID, feed, rows);
}

export function dropFeedCopy(store: Stores, vaultID: string, feed: FeedName) {
  store("copies").delete(feedCopyKey(feed, vaultID));
  store("rows").delete(everyRow(feed, vaultID));
}

/** This person may no longer read it. */
export async function forgetFeedCopy(session: WebSession, vaultID: string, feed: FeedName) {
  await inWebStore(session, ["copies", "rows"], "readwrite", (store) =>
    dropFeedCopy(store, vaultID, feed),
  ).catch(() => {});
}

const EVERY_MS = 5 * 60_000;
const refreshed = new Map<string, number>();

/** Asks for what is new, for a page that may be opened later without internet. */
export async function refreshFeedCopy(
  session: WebSession,
  vaultID: string,
  feed: FeedName,
  owner: boolean,
  /** Also a list that was never read here, and also one that was just read. */
  { evenNew = false, atOnce = false } = {},
): Promise<void> {
  const name = `${session.install_id}:${vaultID}:${feed}`;
  if (!atOnce && Date.now() - (refreshed.get(name) ?? 0) < EVERY_MS) return;
  refreshed.set(name, Date.now());
  try {
    const kept = await inWebStore(session, "copies", "readonly", (store) =>
      stored<StoredAbout<FeedName> | undefined>(store("copies").get(feedCopyKey(feed, vaultID))),
    );
    if (!kept && !evenNew) return;
    const from = kept ? readUpTo(kept) : 0;
    const place = { session, vaultID, owner, signal: new AbortController().signal };
    const changes = await readFeed(feed, place, from, kept?.about);
    await keepFeedCopy(session, vaultID, feed, from, changes);
  } catch (error) {
    refreshed.delete(name);
    if (feedRefused(error)) await forgetFeedCopy(session, vaultID, feed);
    throw error;
  }
}

/** For when this browser forgets everything, so that the next look starts over. */
export const forgetFeedTimes = () => refreshed.clear();
