import { applyForUnchangedLocalSession, captureCurrentSession, SessionChangedError, type SessionSnapshot } from "./auth";
import { keepSettledCustomersKey, parseCustomerIds } from "./customer-list-preferences";
import {
  getActiveVaultIdSyncMaybe, getAppMetaInTx, getAppMetaSync, getDb,
  getSessionAccountIdSync, isLimitedVault, isSessionEnded, onAccountIdentityChanged, setAppMetaInTx,
} from "./db-tx";
import { readCurrentTallyNoteRole } from "./tally-note-policy";

export type KeepSettledCustomerResult =
  | { ok: true }
  | { ok: false; reason: "changed" | "forbidden" | "missing" | "unavailable" };

const listeners = new Set<() => void>();

export function subscribeKeepSettledCustomers(listener: () => void): () => void {
  listeners.add(listener);
  const stop = onAccountIdentityChanged(listener);
  return () => {
    stop();
    listeners.delete(listener);
  };
}

/** Home can read the already-open database on its first render. */
export function readKeepSettledCustomers(vaultId: string): ReadonlySet<string> {
  if (isSessionEnded() || isLimitedVault(vaultId)) return new Set();
  return parseCustomerIds(getAppMetaSync(keepSettledCustomersKey(getSessionAccountIdSync(), vaultId)));
}

export async function setKeepSettledCustomer(
  vaultId: string,
  personId: string,
  keep: boolean,
  expectedSession?: SessionSnapshot,
): Promise<KeepSettledCustomerResult> {
  const current = () => getActiveVaultIdSyncMaybe() === vaultId && !isSessionEnded();
  try {
    if (!current()) return { ok: false, reason: "changed" };
    const session = expectedSession ?? await captureCurrentSession();
    const db = await getDb();
    const { applyEventMutex } = await import("./projection");
    let changed = false;
    const result = await applyForUnchangedLocalSession(session, () =>
      applyEventMutex.runExclusive(async (): Promise<KeepSettledCustomerResult> => {
        const isCurrent = () => current() && session.accountId === getSessionAccountIdSync();
        if (!isCurrent()) return { ok: false, reason: "changed" };
        if (isLimitedVault(vaultId) || !(await readCurrentTallyNoteRole(db, vaultId, session.accountId)))
          return { ok: false, reason: "forbidden" };
        const relationship = await db.getFirstAsync(
          "SELECT 1 FROM relationships WHERE vault_id=? AND user_b_id=? AND archived_at IS NULL LIMIT 1",
          vaultId, personId,
        );
        if (!relationship) return { ok: false, reason: "missing" };
        const key = keepSettledCustomersKey(session.accountId, vaultId);
        const ids = new Set(parseCustomerIds(await getAppMetaInTx(db, key)));
        if (!isCurrent()) return { ok: false, reason: "changed" };
        if (ids.has(personId) !== keep) {
          if (keep) ids.add(personId);
          else ids.delete(personId);
          await setAppMetaInTx(db, key, JSON.stringify([...ids].sort()));
          changed = true;
        }
        return { ok: true };
      }),
    );
    if (changed) for (const listener of [...listeners]) {
      try { listener(); } catch { /* A subscriber cannot roll back a preference. */ }
    }
    return result;
  } catch (error) {
    return { ok: false, reason: error instanceof SessionChangedError ? "changed" : "unavailable" };
  }
}
