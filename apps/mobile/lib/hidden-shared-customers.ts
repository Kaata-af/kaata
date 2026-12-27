import { randomUUID } from "expo-crypto";
import {
  applyForCurrentSession,
  captureCurrentSession,
  SessionChangedError,
  type SessionSnapshot,
} from "./auth";
import {
  getAppMetaInTx,
  getAppMetaSync,
  getDb,
  getSessionAccountIdSync,
  isLimitedVault,
  onAccountIdentityChanged,
  setAppMetaInTx,
} from "./db-tx";
import { canReadReminderVault } from "./customer-reminders";
import { sharedCustomerRequest } from "./vault-api";
import {
  hiddenIds,
  readPreferences,
  stagePreference,
  syncPreferences,
  type HiddenSharedCustomerState,
  type PreferenceRows,
  type UpdateRows,
} from "./vault-preferences-model";

export type { HiddenSharedCustomerState } from "./vault-preferences-model";

export const hiddenSharedKey = (account: string, vault: string) => `hidden_shared:${account}:${vault}`;
const key = hiddenSharedKey;
const listeners = new Set<() => void>();
function changed() {
  for (const notify of listeners) {
    try {
      notify();
    } catch {
      /* Observers cannot interrupt a local write. */
    }
  }
}
onAccountIdentityChanged(changed);

export function subscribeHiddenSharedCustomers(notify: () => void): () => void {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}

// The already-open database is the first-frame cache. No second in-memory
// copy survives a sign-out, restore, account deletion or start-fresh wipe.
function local(vault: string): PreferenceRows {
  const account = getSessionAccountIdSync();
  if (!account || isLimitedVault(vault)) return [];
  return readPreferences(getAppMetaSync(key(account, vault)));
}

export function readHiddenSharedCustomers(vault: string): ReadonlySet<string> {
  return hiddenIds(local(vault));
}

export function hiddenSharedCustomerState(
  vault: string,
): ReadonlyMap<string, HiddenSharedCustomerState> {
  return new Map(local(vault).map((r) => [r.relationship_id, r]));
}

function store(session: SessionSnapshot, vault: string, checkShared?: string): UpdateRows {
  return (edit) =>
    applyForCurrentSession(session, async () => {
      if (!session.accountId || session.accountId !== getSessionAccountIdSync())
        throw new SessionChangedError();
      const db = await getDb();
      const scope = key(session.accountId, vault);
      const { applyEventMutex } = await import("./projection");
      return applyEventMutex.runExclusive(async () => {
        if (
          checkShared &&
          (!(await canReadReminderVault(db, vault)) ||
            !(await db.getFirstAsync(
              `SELECT 1 FROM tab_links WHERE vault_id=? AND relationship_id=?
             AND (closed_at IS NULL OR unjoined_invitation IS NOT 1 OR EXISTS(
              SELECT 1 FROM tab_entries WHERE tab_id=tab_links.tab_id AND kind='entry')) LIMIT 1`,
              vault,
              checkShared,
            )))
        )
          throw new Error("not_shared_customer");
        const raw = await getAppMetaInTx(db, scope);
        const rows = readPreferences(raw);
        const next = edit(rows);
        if (next !== rows && JSON.stringify(next) !== (raw ?? "[]")) {
          await setAppMetaInTx(db, scope, JSON.stringify(next));
          changed();
        }
        return next;
      });
    });
}

async function sync(session: SessionSnapshot, vault: string, refresh: boolean): Promise<void> {
  if (!session.accountId || !session.jwt || isLimitedVault(vault)) return;
  const scope = key(session.accountId, vault) + ":" + session.bindingVersion;
  return syncPreferences(
    scope,
    vault,
    store(session, vault),
    (method, path, body) => sharedCustomerRequest(session, method, path, body),
    refresh,
  );
}

async function setHidden(vault: string, relationship: string, hidden: boolean): Promise<void> {
  const session = await captureCurrentSession();
  const update = store(session, vault, relationship);
  await update((rows) => stagePreference(rows, relationship, hidden, randomUUID().toLowerCase()));
  void sync(session, vault, false).catch(() => {});
}

/** The removal batch has committed the same preference alongside archive events. */
export function publishHiddenBatch(session:SessionSnapshot,vault:string) {
  changed();
  void sync(session,vault,false).catch(()=>{});
}

export function hideSharedCustomer(vault: string, relationship: string): Promise<void> {
  return setHidden(vault, relationship, true);
}
export function showSharedCustomer(vault: string, relationship: string): Promise<void> {
  return setHidden(vault, relationship, false);
}

// The scheduler also retries offline changes in books that are no longer active.
export async function flushHiddenSharedCustomers(refreshVault: string | null): Promise<void> {
  const session = await captureCurrentSession();
  if (!session.accountId || !session.jwt) return;
  const prefix = key(session.accountId, "");
  const queued = await applyForCurrentSession(session, async () =>
    (await getDb()).getAllAsync<{ key: string }>(
      `SELECT key FROM app_meta WHERE key GLOB ? AND instr(value,'"queued":true')>0`,
      prefix + "*",
    ),
  );
  const books = new Set(queued.map(({ key }) => key.slice(prefix.length)));
  if (refreshVault) books.add(refreshVault);
  for (const book of books) await sync(session, book, book === refreshVault);
}
