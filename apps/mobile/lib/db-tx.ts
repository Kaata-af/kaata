// Low-level DB primitives shared by db.ts and event-log.ts.
//
// Exists for one reason: event-log.ts needs the bare db handle, transactional
// app_meta read/write, and the cached install_id + local-self user_id so the
// HLC tick + event_log INSERT + projection update + hlc_last write can all sit
// inside ONE withTransactionAsync() call. db.ts also needs every one of those
// primitives. Putting them here lets db.ts import the public appendEntry*
// helpers from event-log.ts without forming a cycle (db.ts -> event-log.ts ->
// db-tx.ts; event-log.ts -> db-tx.ts only).
//
// Anything in this file is intentionally small, sync-or-trivial, and free of
// business logic. Migrations, projection queries, person CRUD, etc. all stay
// in db.ts.

import * as SQLite from "expo-sqlite";

// ---------- db handle (singleton, lazy) ----------

export const DB_NAME = "kaata.db";

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;
let openedDb: SQLite.SQLiteDatabase | null = null;
let schemaChange: Promise<void> | null = null;

/** One indexed preference read after boot, without opening another connection. */
export function getAppMetaSync(key: string): string | null {
  if (schemaChange) return null;
  try {
    return openedDb?.getFirstSync<{ value: string }>(
      "SELECT value FROM app_meta WHERE key=?", key,
    )?.value ?? null;
  } catch {
    // A local reset drops app_meta before closing the shared handle.
    return null;
  }
}

/** One indexed row for the first frame of a page. null: not there, or not readable. */
export function getFirstRowSync<Row>(sql: string, ...args: SQLite.SQLiteBindValue[]): Row | null {
  if (schemaChange) return null;
  try {
    return openedDb?.getFirstSync<Row>(sql, ...args) ?? null;
  } catch {
    return null;
  }
}

/**
 * Connection PRAGMAs. Applied HERE, on every handle — not in initDb().
 *
 * `journal_mode` is a persistent property of the FILE, but `foreign_keys` and
 * `busy_timeout` are PER-CONNECTION and reset to their defaults on every open.
 * They used to be set only inside initDb(), whose sole caller is the foreground
 * boot — so any context that reached the database another way (the background
 * catch-up task, a headless run) ran with foreign keys OFF and no busy timeout,
 * and had to re-apply them by hand.
 *
 * `synchronous = FULL` is stated explicitly rather than inherited. In WAL mode
 * it fsyncs on each commit, which is what makes a power cut cost you the
 * in-flight transaction instead of the database. expo-sqlite currently compiles
 * SQLite without SQLITE_DEFAULT_SYNCHRONOUS, so FULL is already the default —
 * but that is a build-flag accident, and an upstream change would quietly
 * downgrade durability for a ledger with no diff to review.
 */
const CONNECTION_PRAGMAS = `
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  PRAGMA synchronous = FULL;
`;

export function getDb(): Promise<SQLite.SQLiteDatabase> {
  return schemaChange ? schemaChange.then(getDb) : sharedDatabase();
}

// Install the barrier before any await. A failed boot rejects its waiters,
// then releases the barrier so an explicit retry can start from disk.
// An already-issued handle (or another JS runtime) must never be able to
// roll back a migration through expo-sqlite's shared native connection.
export function changeDatabaseSchema(
  work: (db: SQLite.SQLiteDatabase) => Promise<void>,
  reset = false,
): Promise<void> {
  const previous = schemaChange;
  const change = (async () => {
    await previous?.catch(() => {});
    const shared = await sharedDatabase();
    if (reset) {
      await shared.closeAsync();
      _resetDbHandleForReset();
    }
    const db = await SQLite.openDatabaseAsync(DB_NAME, { useNewConnection: true });
    try {
      await db.execAsync(CONNECTION_PRAGMAS);
      await work(db);
    } finally {
      await db.closeAsync();
    }
  })();
  schemaChange = change;
  const release = () => {
    if (schemaChange === change) schemaChange = null;
  };
  void change.then(release, release);
  return change;
}

function sharedDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    // Cache the promise, not the handle, so concurrent callers share ONE open
    // and all of them await the PRAGMAs. Caching after the await would let a
    // second caller race in with an unconfigured connection.
    const opening = (async () => {
      // Headless tasks and notification handlers can open the ledger before
      // RootLayout boots. Never create an empty live file over a pending
      // restore. The lazy import avoids a static db-tx/db-backup cycle; this
      // file-only check never calls getDb(). A failure follows the same cached
      // rejection/reset path as an unsuccessful native open.
      const { finishInterruptedRestore } = await import("./db-backup");
      // Personal recovery verifies the current account before replacing a
      // pristine database. Let foreground boot do that before headless work
      // can open the pending database under a session lock.
      finishInterruptedRestore({ blockPendingPersonalRestore: true });
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      try {
        await db.execAsync(CONNECTION_PRAGMAS);
      } catch (err) {
        // The OPEN succeeded — openDatabaseAsync runs no SQL — so on a damaged
        // file these PRAGMAs are the first statements to read page 1, and this
        // is where the corruption surfaces. Close before rethrowing: expo-sqlite
        // ref-counts native connections per path and only calls sqlite3_close()
        // when the count reaches zero, so abandoning the handle here leaks a ref
        // permanently. Every later closeAsync() would then decrement to a
        // non-zero count and quietly do nothing — including the one the recovery
        // path performs before it renames the database file out from under it.
        try {
          await db.closeAsync();
        } catch {
          /* nothing more we can do */
        }
        throw err;
      }
      openedDb = db;
      return db;
    })();
    // Uncache a REJECTED open, or the first transient failure is permanent for
    // the life of the process: every later getDb() would hand back the same
    // rejection without retrying, so the in-process boot retry could never
    // succeed and the user would be stuck on the error screen until they
    // killed the app themselves. Android's file-based encryption can genuinely
    // refuse the open on an early boot and allow it moments later.
    //
    // The guard matters: by the time this handler runs, a newer open may have
    // been started, and nulling the field would orphan it.
    opening.catch(() => {
      if (dbPromise === opening) dbPromise = null;
    });
    dbPromise = opening;
  }
  return dbPromise;
}

/** Call with the ledger writer mutex held. Reads on the app's shared handle
 * keep seeing the last committed projection while a correction is in flight. */
export async function withIsolatedLedgerWrite(work: (tx: SQLiteTx) => Promise<void>): Promise<void> {
  while (schemaChange) await schemaChange;
  const tx = await SQLite.openDatabaseAsync(DB_NAME, { useNewConnection: true });
  try {
    await tx.execAsync(CONNECTION_PRAGMAS);
    await tx.withTransactionAsync(() => work(tx));
  } finally {
    await tx.closeAsync();
  }
}

// Invalidate the cached handle after closing it for a reset or restore.
export function _resetDbHandleForReset(): void {
  openedDb = null;
  dbPromise = null;
  notifyBookContextChanged();
}

// Re-export the database type for consumers that want to type a "tx" parameter.
// expo-sqlite's withTransactionAsync callback does NOT receive a separate tx
// object — the outer `db` handle IS the transaction inside the callback, which
// is fine because WAL mode + the single shared connection give us serial
// semantics. We just type any "must run inside a transaction" function as
// taking SQLiteDatabase, which both inside-tx and outside-tx callers can pass.
export type SQLiteTx = SQLite.SQLiteDatabase;

// ---------- transactional app_meta ----------
//
// The exported getAppMeta / setAppMeta in db.ts open their own implicit
// transaction (single runAsync / getFirstAsync). That's fine for the install
// banner UI but unsafe for hlc_last, which MUST be read at the start of the
// event-append transaction and written before commit. Callers inside a
// withTransactionAsync block use these variants instead, passing the same
// db handle so the read/write joins the parent transaction.

export async function getAppMetaInTx(tx: SQLiteTx, key: string): Promise<string | null> {
  const row = await tx.getFirstAsync<{ value: string }>(
    "SELECT value FROM app_meta WHERE key = ?",
    key,
  );
  return row?.value ?? null;
}

export async function setAppMetaInTx(tx: SQLiteTx, key: string, value: string): Promise<void> {
  await tx.runAsync(
    "INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    key,
    value,
  );
}

// ---------- sync-cached identity (install_id + local-self users.id) ----------
//
// appendEvent runs on every entry write — at the worst on a tight burst from a
// shopkeeper banging in 12 entries during a customer's visit. We don't want to
// pay a SELECT on app_meta + a SELECT on users for each one. ensureInstallId()
// is awaited once during _layout.tsx boot, so install_id is guaranteed-loaded
// by the time the first user-driven write fires. getLocalSelf() is awaited in
// the same boot block. We cache both via setters called from those code paths
// and a synchronous getter for the hot path.
//
// If a caller hits the hot path before boot has primed the cache (e.g. a unit
// test, or a write-on-app-cold-start race), the sync getter throws — callers
// MUST await primeIdentityCache(...) first. We considered making the getter
// async, but that means the event-log transaction can't read it inside
// withTransactionAsync without a second await, which complicates the txn
// boundary.

let cachedInstallId: string | null = null;
let cachedLocalSelfUserId: string | null = null;

// The reopened database may carry the same account and vault IDs as before.
const bookContextListeners = new Set<() => void>();
export function onBookContextChanged(listener: () => void): () => void {
  bookContextListeners.add(listener);
  return () => { bookContextListeners.delete(listener); };
}
function notifyBookContextChanged() {
  for (const listener of bookContextListeners) {
    try { listener(); } catch { /* A subscriber cannot interrupt a switch. */ }
  }
}

export function setInstallIdCache(id: string): void {
  if (cachedInstallId === id) return;
  cachedInstallId = id;
  notifyBookContextChanged();
}

export function setLocalSelfUserIdCache(id: string | null): void {
  cachedLocalSelfUserId = id;
}

export function getInstallIdSync(): string {
  if (!cachedInstallId) {
    throw new Error(
      "install_id not cached — call ensureInstallId() and setInstallIdCache() during boot before any event append",
    );
  }
  return cachedInstallId;
}

// Returns null when no local-self user has been created yet (pre-onboarding).
// Event-log callers refuse to append in that case — there is no author to
// stamp on author_user_id_local_only.
export function getLocalSelfUserIdSync(): string | null {
  return cachedLocalSelfUserId;
}

// Async helper used during boot AND from db.ts's createSelfProfile() right
// after the first users row is inserted, so the cache is hot before the
// first event append fires.
export async function refreshLocalSelfUserIdCache(): Promise<string | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ id: string }>(
    "SELECT id FROM users WHERE is_local_self = 1 LIMIT 1",
  );
  cachedLocalSelfUserId = row?.id ?? null;
  return cachedLocalSelfUserId;
}

// ---------- active vault cache ----------
//
// active_vault_id is the vault every read/write filters by. In Phase 2 the UI
// is single-vault — Migration 007 created a "default" vault per install and
// wrote its id to app_meta.active_vault_id during the same transaction that
// backfilled every existing entries.vault_id / relationships.vault_id row.
//
// Like install_id, this is hot-path: every listAllPeople / getPerson / listEntries
// needs it. We prime the cache once during boot (primeActiveVaultId, awaited
// from _layout.tsx right after initDb) and serve it synchronously thereafter.
//
// On a brand-new install before onboarding completes, the cache may legitimately
// be null — there's no vault yet, and listAllPeople()/etc shouldn't crash. The
// sync getter throws ONLY if a caller tries to use it before priming for an
// install that HAS a vault. For pre-vault state, callers use the maybe variant.

export const ACTIVE_VAULT_META_KEY = "active_vault_id";

let cachedActiveVaultId: string | null = null;

// A limited seat never uses a local replica. Retain its old signed log and
// any unsent work, but quarantine them even across sign-out or offline boot.
export type LimitedBook = {
  id: string;
  owner: string;
  name: string;
  currency: string;
  active: boolean;
  policy?: string;
  // A different account on this phone explicitly granted full access.
  fullReader?: string;
};
export type LimitedState = { books: LimitedBook[]; noMesh: string[] };
export const LIMITED_STATE_KEY = "limited_vault_access_v1";
let limitedState: LimitedState = { books: [], noMesh: [] };
const accessListeners = new Set<(lostActive?: string) => void>();
export function getLimitedState(): LimitedState {
  return limitedState;
}
export function isLimitedVault(id: string): boolean {
  const account = getSessionAccountIdSync();
  return limitedState.books.some((row) => row.id === id && (!account || row.fullReader !== account));
}
export function isVaultMeshDisabled(id: string): boolean {
  return isLimitedVault(id) || limitedState.noMesh.includes(id);
}
export function onLimitedAccessChanged(listener: (lostActive?: string) => void): () => void {
  accessListeners.add(listener);
  return () => { accessListeners.delete(listener); };
}
export function cacheLimitedState(state: LimitedState): void {
  limitedState = state;
  const lost = cachedActiveVaultId && isLimitedVault(cachedActiveVaultId) ? cachedActiveVaultId : undefined;
  if (lost) cachedActiveVaultId = null;
  for (const listener of accessListeners) {
    try { listener(lost); } catch { /* Never interrupt persistence of a restriction. */ }
  }
}

export function setActiveVaultIdCache(id: string | null): void {
  const next = id && isLimitedVault(id) ? null : id;
  if (next === cachedActiveVaultId) return;
  cachedActiveVaultId = next;
  notifyBookContextChanged();
}

export function getActiveVaultIdSyncMaybe(): string | null {
  return cachedActiveVaultId;
}

export function getActiveVaultIdSync(): string {
  if (!cachedActiveVaultId) {
    throw new Error(
      "active_vault_id not cached — Migration 007 must have run and primeActiveVaultId() must have been awaited during boot",
    );
  }
  return cachedActiveVaultId;
}

export async function getActiveVaultId(): Promise<string | null> {
  if (cachedActiveVaultId) return cachedActiveVaultId;
  const db = await getDb();
  const value = await getAppMetaInTx(db, ACTIVE_VAULT_META_KEY);
  if (!value || isLimitedVault(value)) return null;
  setActiveVaultIdCache(value);
  return value;
}

// Primes the cache from app_meta. Called from _layout.tsx after initDb() so
// every subsequent sync read in db.ts / event-log.ts can rely on it. Safe
// to call multiple times. Returns null when no vault exists yet (pre-
// onboarding / pre-sign-in fresh install).
export async function primeActiveVaultId(): Promise<string | null> {
  const raw = await getAppMetaInTx(await getDb(), LIMITED_STATE_KEY);
  if (raw) cacheLimitedState(JSON.parse(raw) as LimitedState);
  return getActiveVaultId();
}

// Switches the active vault (Phase 4 vault picker; Phase 2 UI does not call
// this). Release Undo for the previous book before changing the active scope.
// The same writer lock serializes this with staging and withdrawing a deletion.
export async function setActiveVaultId(id: string): Promise<void> {
  const db = await getDb();
  if (isLimitedVault(id)) throw new Error("limited_vault");
  const { finalizeDeletionGroups, emitDeletionUndoChanged } = await import("./deletion-undo-state");
  const { applyEventMutex } = await import("./projection");
  let finalized = false;
  await applyEventMutex.runExclusive(async () => {
    await db.withTransactionAsync(async () => {
      await setAppMetaInTx(db, ACTIVE_VAULT_META_KEY, id);
      if (isLimitedVault(id)) throw new Error("limited_vault");
      if (cachedActiveVaultId && cachedActiveVaultId !== id)
        finalized = await finalizeDeletionGroups(db, Date.now(), cachedActiveVaultId, true);
    });
    setActiveVaultIdCache(id);
  });
  if (finalized) emitDeletionUndoChanged();
}

// Clears the active vault pointer. Used by the archive-last-vault flow
// (vault/settings.tsx onArchive) when no surviving non-archived vault
// exists, so subsequent reads of active_vault_id resolve to null and the
// UI prompts the user to create / restore a Kaata. Deletes the row from
// app_meta — leaving an explicit `("active_vault_id", "")` would leak a
// confusing sentinel into debugging tools and the next migration. Clear the
// cache after the transaction commits, while the writer lock is still held.
export async function clearActiveVaultId(): Promise<void> {
  const db = await getDb();
  const { finalizeDeletionGroups, emitDeletionUndoChanged } = await import("./deletion-undo-state");
  const { applyEventMutex } = await import("./projection");
  let finalized = false;
  await applyEventMutex.runExclusive(async () => {
    await db.withTransactionAsync(async () => {
      await db.runAsync("DELETE FROM app_meta WHERE key = ?", ACTIVE_VAULT_META_KEY);
      if (cachedActiveVaultId) finalized = await finalizeDeletionGroups(db, Date.now(), cachedActiveVaultId, true);
    });
    setActiveVaultIdCache(null);
  });
  if (finalized) emitDeletionUndoChanged();
}

// Used by resetAllLocalData() after dropping tables so the next initDb()
// + primeActiveVaultId() picks up the fresh state.
export function _resetActiveVaultIdCacheForReset(): void {
  setActiveVaultIdCache(null);
  cacheLimitedState({ books: [], noMesh: [] });
}

// ---------- account_id cache ----------
//
// After a successful Google sign-in we cache the account_id (server's UUID
// for the Google identity) so that every event_log INSERT can stamp
// actor_account_id directly, instead of relying on the post-hoc
// account_bound retroactive re-stamping. The retroactive event still ships
// for the events authored BEFORE sign-in; events authored AFTER sign-in
// carry their own actor_account_id and don't need re-attribution.

let cachedAccountId: string | null = null;
// A sign-out (or an expired session) clears cachedAccountId for the rest of
// the session, but the next launch primes it again from app_meta.account_id,
// which a sign-out keeps. app_meta.session_ended remembers the sign-out so
// personal device state scoped by account (customer reminders) stays hidden
// across a relaunch, as docs/customer-reminders.md promises; it used to come
// back after a restart (audit #25). Ledger writes and role checks keep using
// getAccountIdSync, whose meaning this does not change.
export const SESSION_ENDED_KEY = "session_ended";
let sessionEnded = false;

export function isSessionEnded(): boolean {
  return sessionEnded;
}

export function setSessionEndedSync(ended: boolean): void {
  if (sessionEnded === ended) return;
  sessionEnded = ended;
  // Signing back in as the account the cache already holds changes no id, so
  // personal device services would not hear of it otherwise.
  notifyAccountIdentity();
}

/** The signed-in account, or null on a signed-out phone, launch after launch. */
export function getSessionAccountIdSync(): string | null {
  return sessionEnded ? null : cachedAccountId;
}

export function setAccountIdCache(id: string | null, signedIn = false): void {
  const changed = cachedAccountId !== id;
  cachedAccountId = id;
  // A restored SQLite binding can outlive SecureStore. Wake AutoSync even
  // when signing back in leaves that binding unchanged.
  if (changed || signedIn) notifyAccountIdentity();
}

function notifyAccountIdentity(): void {
  if (cachedActiveVaultId && isLimitedVault(cachedActiveVaultId))
    cacheLimitedState(limitedState);
  for (const listener of [...accountIdentityListeners]) {
    try {
      listener();
    } catch {
      /* A consumer cannot interrupt sign-in. */
    }
  }
}

const accountIdentityListeners = new Set<() => void>();
/** Personal device services must immediately discard the old account's work. */
export function onAccountIdentityChanged(fn: () => void): () => void {
  accountIdentityListeners.add(fn);
  return () => {
    accountIdentityListeners.delete(fn);
  };
}

// Returns null when the user has not signed in yet — every event append
// stamps actor_account_id with this value (null pre-sign-in, the account
// UUID afterwards). Pre-sign-in events are retroactively re-stamped by
// the account_bound event on the backend.
export function getAccountIdSync(): string | null {
  return cachedAccountId;
}

// Async helper: primes the cache from app_meta. Called from boot AND from
// auth.ts postSignInHousekeeping after a successful sign-in.
export async function refreshAccountIdCache(): Promise<string | null> {
  const db = await getDb();
  const v = await getAppMetaInTx(db, "account_id");
  // Before the cache, so identity listeners already see the right scope.
  setSessionEndedSync((await getAppMetaInTx(db, SESSION_ENDED_KEY)) === "1");
  setAccountIdCache(v);
  return v;
}

// Used by resetAllLocalData().
export function _resetAccountIdCacheForReset(): void {
  setSessionEndedSync(false);
  setAccountIdCache(null);
}
