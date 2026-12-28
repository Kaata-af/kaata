import * as Crypto from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";
import { getAppMeta } from "./db";
import { getDb } from "./db-tx";
import { checkedMigrations } from "./db-health";

// On a brand-new install the first time the app cold-starts, we mint the
// install_id AND record the wall-clock install timestamp from the device.
// Both go into app_meta and persist forever. We capture installed_at here
// (not server-side on first check-in) because the install can be offline
// for hours or days before its first check-in — and "when did this APK
// first run" is information that's only knowable at this moment.
//
// The device clock is the source of truth. Backend clamps to NOW() on
// receipt to defend against future-dated timestamps from a wrong clock.
//
// Called from app/_layout.tsx BEFORE initDb()'s migration phase runs, so
// that migration 006 (synthetic backfill) can stamp install_id as hlc.did
// on every backfilled event. To make that boot order legal, we bootstrap
// the app_meta table here ourselves — initDb's CREATE TABLE IF NOT EXISTS
// will be a no-op when it runs next.
export function newInstallId(): string {
  return Crypto.randomUUID();
}

export async function ensureInstallId(preallocatedId?: string): Promise<string> {
  return ensureInstallIdOn(await getDb(), preallocatedId);
}

// During a reset the schema owner already holds the migration connection.
export async function ensureInstallIdOn(db: SQLiteDatabase, preallocatedId?: string): Promise<string> {
  const readInstallId = () =>
    db.getFirstAsync<{ value: string }>("SELECT value FROM app_meta WHERE key = 'install_id'");
  // Normal requests only read the ID. initDb checks the schema once at boot.
  if (preallocatedId === undefined &&
      await db.getFirstAsync("SELECT 1 FROM sqlite_master WHERE type='table' AND name='app_meta'")) {
    const existing = await readInstallId();
    if (existing?.value) return existing.value;
  }
  // A system-restored copy might have no ID. Check before writing metadata.
  await checkedMigrations(db);
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  const id = preallocatedId ?? newInstallId();
  // An ordinary boot and a background task can race to initialize app_meta.
  // Only the ID already authorized by the server can replace an existing one
  // during a confirmed reset. Write its timestamp in the same statement.
  await db.runAsync(
    `INSERT INTO app_meta (key, value) VALUES ('install_id', ?), ('installed_at_unix_ms', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE app_meta.value = '' OR ?`,
    id,
    String(Date.now()),
    preallocatedId === undefined ? 0 : 1,
  );
  if (preallocatedId !== undefined) return preallocatedId;
  const installed = await readInstallId();
  if (!installed?.value) throw new Error("Install ID is missing after initialization");
  return installed.value;
}

export async function getInstalledAtUnixMs(): Promise<number | null> {
  const raw = await getAppMeta("installed_at_unix_ms");
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// "1" once the server has answered 410 for THIS install_id: an account the
// phone was signed in to has been deleted, and check-in plus every sign-in are
// refused for this id from then on (see InstallRetiredError in lib/auth.ts).
// app/account.tsx shows the reset notice while it is set. Two things remove
// it: resetRetiredInstall, which drops app_meta along with every other table,
// and clearInstallRetired, once a later check-in or sign-in for the same id
// succeeds.
export const INSTALL_RETIRED_KEY = "install_retired";
// ISO time from the server when the 410 came from an account still inside its
// 30-day deletion grace window. Until then, signing in with that account cancels
// the deletion and restores this phone, so Account offers that before a reset
// (which erases everything). Written and cleared with the flag above.
export const INSTALL_RETIRED_UNTIL_KEY = "install_retired_recoverable_until";

// Records a 410 for `installId`, but only while it is still this phone's
// install_id. A reset that minted a fresh id while the request was in flight
// must not inherit the old id's verdict, so the check and the write are ONE
// statement instead of a read followed by a write that a reset can slip between.
// `recoverableUntil`: a string records the server's grace deadline, null drops
// a stale one (check-in is authoritative), undefined leaves it as it is (a
// sign-in 410 says nothing about the deadline).
export async function markInstallRetired(
  installId: string,
  recoverableUntil?: string | null,
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT OR REPLACE INTO app_meta (key, value)
       SELECT ?, '1'
        WHERE EXISTS (SELECT 1 FROM app_meta WHERE key = 'install_id' AND value = ?)`,
    INSTALL_RETIRED_KEY,
    installId,
  );
  if (recoverableUntil === undefined) return;
  if (recoverableUntil) {
    await db.runAsync(
      `INSERT OR REPLACE INTO app_meta (key, value)
         SELECT ?, ?
          WHERE EXISTS (SELECT 1 FROM app_meta WHERE key = 'install_id' AND value = ?)`,
      INSTALL_RETIRED_UNTIL_KEY,
      recoverableUntil,
      installId,
    );
  } else {
    await db.runAsync(
      `DELETE FROM app_meta
        WHERE key = ?
          AND EXISTS (SELECT 1 FROM app_meta WHERE key = 'install_id' AND value = ?)`,
      INSTALL_RETIRED_UNTIL_KEY,
      installId,
    );
  }
}

// Forgets a recorded 410 once a check-in or sign-in for `installId` has
// SUCCEEDED. The server never accepts a retired id, so that 410 came from
// something else on the way (a proxy, a captive portal, a parked domain after
// a backend-URL move), and without this the notice would stay forever.
//
// The same one-statement id check as markInstallRetired, for the mirror-image
// reason: a success for an id that a reset has since replaced says nothing
// about the fresh id, so it must not erase a 410 recorded for that fresh id.
// Within one id the flag follows whichever answer is handled last. A success
// and a 410 for the same id that cross on the network can leave the wrong
// value, and the next check-in (every launch and foreground) puts it right.
export async function clearInstallRetired(installId: string): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `DELETE FROM app_meta
      WHERE key IN (?, ?)
        AND EXISTS (SELECT 1 FROM app_meta WHERE key = 'install_id' AND value = ?)`,
    INSTALL_RETIRED_KEY,
    INSTALL_RETIRED_UNTIL_KEY,
    installId,
  );
}

export async function isInstallRetired(): Promise<boolean> {
  return (await getAppMeta(INSTALL_RETIRED_KEY)) === "1";
}

/** The deletion grace deadline (ms) while it is still ahead, otherwise null. */
export async function getInstallRetiredRecoverableUntil(now = Date.now()): Promise<number | null> {
  const raw = await getAppMeta(INSTALL_RETIRED_UNTIL_KEY);
  const until = raw ? Date.parse(raw) : NaN;
  return Number.isFinite(until) && until > now ? until : null;
}
