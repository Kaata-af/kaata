import { getWebSession, isSameWebSession, signOut, type WebSession } from "./web-auth";
import { readWebBrowserValue, writeWebBrowserValue } from "./web-browser-storage";

// What this browser keeps for one account: the last copies of its kaatas, and
// the work that has not reached the server. Every account has its own database,
// so a sign-out erases exactly one of them.

const VERSION = 1;
const ACCOUNTS_KEY = "kaata_web_stores_v1";
const databaseName = (accountID: string) => `kaata-${accountID}`;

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

let opened: { accountID: string; ready: Promise<IDBDatabase> } | undefined;

export class WebStoreError extends Error {}

export function canStoreOffline(): boolean {
  // Two tabs may not send the same work, and only a lock keeps them apart.
  return typeof indexedDB !== "undefined" && typeof navigator !== "undefined" && !!navigator.locks;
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

function knownAccounts(): string[] {
  try {
    const value: unknown = JSON.parse(readWebBrowserValue(ACCOUNTS_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function rememberAccounts(ids: string[]) {
  try {
    writeWebBrowserValue(ACCOUNTS_KEY, JSON.stringify(ids));
  } catch {
    // The database itself says whether storage works.
  }
}

function open(accountID: string): Promise<IDBDatabase> {
  if (opened?.accountID === accountID) return opened.ready;
  closeWebStore();
  const ready = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName(accountID), VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      database.createObjectStore("copies", { keyPath: "key" });
      database.createObjectStore("outbox", { keyPath: "n", autoIncrement: true });
      database.createObjectStore("rows", { keyPath: ["vault", "feed", "key"] });
    };
    request.onsuccess = () => {
      const database = request.result;
      const forget = () => {
        if (opened?.ready === ready) opened = undefined;
      };
      // An open connection would block a sign-out, or a newer version of the
      // page, in every other tab.
      database.onversionchange = () => {
        database.close();
        forget();
      };
      database.onclose = forget;
      resolve(database);
    };
    request.onerror = () => reject(new WebStoreError(request.error?.message ?? "Storage failed"));
  });
  opened = { accountID, ready };
  ready.then(
    () => rememberAccounts([...new Set([...knownAccounts(), accountID])]),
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
  const database = await open(session.account_id);
  const transaction = database.transaction(stores, mode, {
    // The person sees "saved" next, so it has to survive a power cut.
    durability: mode === "readwrite" ? "strict" : "default",
  });
  const finished = done(transaction);
  finished.catch(() => {});
  try {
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

/** Erases everything this browser keeps for one account. */
export async function eraseWebStore(accountID: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  if (opened?.accountID === accountID) closeWebStore();
  await done(indexedDB.deleteDatabase(databaseName(accountID)));
  rememberAccounts(knownAccounts().filter((id) => id !== accountID));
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
  if (session && canStoreOffline())
    await inWebStore(session, "outbox", "readwrite", async (store) => {
      const left = unsent(await stored(store("outbox").getAll()));
      if (left > agreed) throw new UnsentWorkError(left);
      // No tab can save anything between this count and the end of the session.
      signOut();
    }).catch((error) => {
      if (error instanceof UnsentWorkError) throw error;
    });
  // Without storage there is nothing to count, and leaving still has to work.
  if (!session || isSameWebSession(getWebSession(), session)) signOut();
  if (session) await eraseWebStore(session.account_id).catch(() => {});
}

// Somebody else signs in, or nobody. The books of the account before must not
// stay on this computer. Its unsent work does, until that person is back.
export async function dropOtherWebStores(currentID: string | undefined): Promise<void> {
  if (!canStoreOffline()) return;
  for (const accountID of knownAccounts()) {
    if (accountID === currentID) continue;
    const request = indexedDB.open(databaseName(accountID), VERSION);
    let missing = false;
    request.onupgradeneeded = () => {
      missing = true;
      request.transaction?.abort();
    };
    try {
      await done(request);
      const transaction = request.result.transaction(["copies", "outbox", "rows"], "readwrite");
      const finished = done(transaction);
      transaction.objectStore("copies").clear();
      transaction.objectStore("rows").clear();
      const waiting = unsent(await stored(transaction.objectStore("outbox").getAll()));
      await finished;
      request.result.close();
      if (!waiting) await eraseWebStore(accountID);
    } catch {
      if (missing) rememberAccounts(knownAccounts().filter((id) => id !== accountID));
    }
  }
}
