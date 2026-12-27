import { getWebSession, isSameWebSession, signOut, type WebSession } from "./web-auth";
import { readWebBrowserValue, writeWebBrowserValue } from "./web-browser-storage";
import {
  createWorkStores,
  fenceVersion,
  handOff,
  legacyName,
  workName,
  workVersion,
} from "./web-store-migration";

// What this browser keeps for one account: the last copies of its kaatas, and
// the work that has not reached the server. Every account has its own database,
// so a sign-out erases exactly one of them.

const ACCOUNTS_KEY = "kaata_web_work_accounts";
const LEGACY_ACCOUNTS_KEY = "kaata_web_stores_v1";

/** `rows` has the long lists, one record each, so that one sale writes one row. */
export type StoreName = "copies" | "outbox" | "rows";

/** Where a kaata's credit limits are kept, for the people they apply to. */
/** When a ledger was last read, and how new it was. */
export const checkedKey = (vaultID: string) => `checked:${vaultID}`;
export const limitsKey = (vaultID: string) => `limits:${vaultID}`;
export const ratesKey = (vaultID: string) => `rates:${vaultID}`;
export const hawalaSettingsKey = (vaultID: string) => `hawala-settings:${vaultID}`;
/** One period of a shared account, as its last download had it. */
export const tabKey = (vaultID: string, tabID: string) => `tab:${vaultID}:${tabID}`;

type Handle = { database: IDBDatabase; close: () => void };
let opened: { accountID: string; ready: Promise<Handle>; handle?: Handle } | undefined;

export class WebStoreError extends Error {}

export class WebStoreUpgradeBlocked extends WebStoreError {
  readonly code = "close_other_tab";
}

const blocked = new Set<string>();
const resumed = new Set<(accountID: string) => void>();
export function onWebStoreUpgrade(listener: (accountID: string) => void) {
  resumed.add(listener);
  return () => resumed.delete(listener);
}

export function canStoreOffline(): boolean {
  // Two tabs may not send the same work, and only a lock keeps them apart.
  try {
    return typeof indexedDB !== "undefined" && typeof navigator !== "undefined" && !!navigator.locks;
  } catch {
    return false;
  }
}

function done(request: IDBRequest | IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    const failed = () => reject(new WebStoreError(request.error?.message ?? "Storage failed"));
    if ("oncomplete" in request) {
      request.oncomplete = () => resolve();
      request.onabort = failed;
    } else request.onsuccess = () => resolve();
    request.onerror = failed;
  });
}

function knownAccounts(key = ACCOUNTS_KEY): string[] {
  try {
    const value: unknown = JSON.parse(readWebBrowserValue(key) ?? "[]");
    return Array.isArray(value) ? value.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function rememberAccounts(ids: string[], key = ACCOUNTS_KEY) {
  try {
    writeWebBrowserValue(key, JSON.stringify(ids));
  } catch {
    // The database itself says whether storage works.
  }
}

// Serialize first opens, cleanup and sign-out across tabs. This is separate
// from the sender lock: a sender may need to reopen its own store.
async function exclusive<T>(account: string, work: () => Promise<T>): Promise<T> {
  return await navigator.locks.request(`kaata-store:${account}`, work);
}

function resume(account: string) {
  for (const listener of resumed) listener(account);
}

function connect(
  account: string,
  name: string,
  version: number,
  upgrade: (transaction: IDBTransaction, oldVersion: number) => void,
): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version);
    let stalled = false;
    request.onblocked = () => {
      stalled = true;
      blocked.add(account);
      reject(new WebStoreUpgradeBlocked());
    };
    request.onupgradeneeded = ({ oldVersion }) => {
      // The caller has released the lock and closed the destination by now.
      // Restart the entire move with a new handle after the blocker goes away.
      if (stalled) request.transaction!.abort();
      else upgrade(request.transaction!, oldVersion);
    };
    request.onsuccess = () => {
      if (!stalled) return resolve(request.result);
      request.result.close();
      blocked.delete(account);
      resume(account);
    };
    request.onerror = () => {
      if (stalled) {
        blocked.delete(account);
        resume(account);
      } else if (request.error?.name === "VersionError") {
        // A newer website owns these records. Never erase on a failed open.
        reject(new WebStoreUpgradeBlocked());
      } else reject(new WebStoreError(request.error?.message ?? "Storage failed"));
    };
  });
}

async function acquire(account: string): Promise<Handle> {
  if (blocked.has(account)) throw new WebStoreUpgradeBlocked();
  const database = await connect(account, workName(account), workVersion, (tx, previous) => {
    if (previous === 0) createWorkStores(tx.db);
  });
  let fence: IDBDatabase;
  try {
    fence = await connect(account, legacyName(account), fenceVersion, (tx) => handOff(tx, database));
  } catch (error) {
    database.close();
    throw error;
  }
  const close = () => {
    database.close();
    fence.close();
    if (opened?.handle?.database === database) opened = undefined;
  };
  database.onversionchange = database.onclose = fence.onclose = close;
  fence.onversionchange = (event) => {
    const active = opened?.handle?.database === database;
    close();
    // An old sign-out can remove the empty fence. Restore it even when
    // that sign-out cleared the session. A cold open does the same after
    // a crash and imports any work written into a recreated v1 database.
    if (active && event.newVersion === null) {
      // Queue the replacement before the deletion's success callback can
      // open v1 again. If another legacy writer was already queued, leave
      // its database intact for a normal, locked hand-off.
      void connect(account, legacyName(account), fenceVersion, (tx) => {
        if (tx.objectStoreNames.length) tx.abort();
      }).then(
        (replacement) => replacement.close(),
        () => {},
      ).then(async () => {
        if (opened && opened.accountID !== account) return;
        await open(account);
        resume(account);
      }).catch(() => {});
    }
  };
  return { database, close };
}

function open(accountID: string): Promise<Handle> {
  if (blocked.has(accountID)) return Promise.reject(new WebStoreUpgradeBlocked());
  if (opened?.accountID === accountID) return opened.ready;
  closeWebStore();
  const ready = exclusive(accountID, () => acquire(accountID));
  opened = { accountID, ready };
  ready.then(
    (handle) => {
      if (opened?.ready === ready) opened.handle = handle;
      rememberAccounts([...new Set([...knownAccounts(), accountID])]);
    },
    () => {
      if (opened?.ready === ready) opened = undefined;
    },
  );
  return ready;
}

/** Runs `work` in one transaction. Nothing is written once the session changed. */
export async function inWebStore<T>(
  session: WebSession,
  stores: StoreName | StoreName[],
  mode: IDBTransactionMode,
  work: (store: (name: StoreName) => IDBObjectStore) => Promise<T> | T,
): Promise<T> {
  if (!canStoreOffline()) throw new WebStoreError("This browser cannot keep work offline.");
  const { database } = await open(session.account_id);
  const transaction = database.transaction(stores, mode, {
    // The person sees "saved" next, so it has to survive a power cut.
    durability: mode === "readwrite" ? "strict" : "default",
  });
  const finished = done(transaction);
  finished.catch(() => {});
  try {
    // A new transaction can queue behind sign-out. Check the session only
    // once our write actually has the store, before handing it to the caller.
    if (mode === "readwrite")
      await stored(transaction.objectStore(transaction.objectStoreNames[0]).count(0));
    if (!isSameWebSession(getWebSession(), session)) throw new WebStoreError("Session changed");
    const value = await work((name) => transaction.objectStore(name));
    await finished;
    return value;
  } catch (error) {
    try {
      transaction.abort();
    } catch {
      // It ended by itself.
    }
    throw error;
  }
}

/** The value of one request, inside a transaction. */
export async function stored<T>(request: IDBRequest<T>): Promise<T> {
  await done(request);
  return request.result;
}

export function closeWebStore() {
  const previous = opened;
  opened = undefined;
  previous?.ready.then((database) => database.close()).catch(() => {});
}

async function erase(accountID: string) {
  if (opened?.accountID === accountID) closeWebStore();
  // Closing the work database first releases the fence in other current
  // tabs too. This way a deliberate sign-out does not recreate either one.
  await done(indexedDB.deleteDatabase(workName(accountID)));
  await done(indexedDB.deleteDatabase(legacyName(accountID)));
  rememberAccounts(knownAccounts().filter((id) => id !== accountID));
  const legacy = knownAccounts(LEGACY_ACCOUNTS_KEY);
  if (legacy.includes(accountID))
    rememberAccounts(legacy.filter((id) => id !== accountID), LEGACY_ACCOUNTS_KEY);
}

/** Explicit deletion of this account, including its offline work. */
export async function eraseWebStore(accountID: string): Promise<void> {
  if (canStoreOffline()) await exclusive(accountID, () => erase(accountID));
}

export class UnsentWorkError extends Error {
  constructor(public count: number) {
    super("Unsent work would be lost");
  }
}

const unsent = (rows: { state: string }[]) => rows.filter((row) => row.state !== "sent").length;

/**
 * Signs out, and forgets what this browser kept for the account. The person must
 * have agreed to lose this much unsent work.
 */
export async function leaveWeb(agreed = 0): Promise<void> {
  const session = getWebSession();
  if (!session || !canStoreOffline()) return signOut();
  const account = session.account_id;
  try {
    const { database } = await open(account);
    await exclusive(account, async () => {
      const transaction = database.transaction("outbox", "readwrite");
      const finished = done(transaction);
      finished.catch(() => {});
      const left = unsent(await stored(transaction.objectStore("outbox").getAll()));
      if (!isSameWebSession(getWebSession(), session)) return;
      if (left > agreed) throw new UnsentWorkError(left);
      // End the session inside the counting transaction. A queued writer
      // must recheck its session before it can add another item.
      signOut();
      await finished;
      await erase(account);
    });
  } catch (error) {
    if (error instanceof UnsentWorkError || error instanceof WebStoreUpgradeBlocked) throw error;
    // Private browsing can expose the APIs but refuse all storage. A failed
    // count never authorizes deletion. A later sign-in can recover the work.
    if (isSameWebSession(getWebSession(), session)) signOut();
  }
}

// An inactive account keeps only its pending work. The separate directory
// survives a legacy sign-out removing the account from its own directory.
export async function dropOtherWebStores(currentID: string | undefined): Promise<void> {
  if (!canStoreOffline()) return;
  for (const account of new Set([...knownAccounts(), ...knownAccounts(LEGACY_ACCOUNTS_KEY)])) {
    if (account === currentID) continue;
    await exclusive(account, async () => {
      if (getWebSession()?.account_id === account) return;
      if (opened?.accountID === account) closeWebStore();
      const handle = await acquire(account);
      let waiting: number;
      try {
        const transaction = handle.database.transaction(["copies", "outbox", "rows"], "readwrite");
        const finished = done(transaction);
        finished.catch(() => {});
        transaction.objectStore("copies").clear();
        transaction.objectStore("rows").clear();
        waiting = unsent(await stored(transaction.objectStore("outbox").getAll()));
        await finished;
      } finally {
        handle.close();
      }
      if (waiting) rememberAccounts([...new Set([...knownAccounts(), account])]);
      else if (getWebSession()?.account_id !== account) await erase(account);
    }).catch(() => {});
  }
}
