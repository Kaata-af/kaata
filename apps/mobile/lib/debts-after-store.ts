// One private row for each account, on this phone only: it is never sent to a server.
// Nothing in here is ever logged: it holds somebody's name, number and last words.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { captureCurrentSession, onSessionBindingChanged, peekSessionBinding } from "./auth";
import {
  getAppMetaInTx,
  getAppMetaSync,
  getDb,
  getFirstRowSync,
  onAccountIdentityChanged,
} from "./db-tx";
import {
  debtsAfterKey,
  editDebtsAfter,
  NOBODY,
  readDebtsAfter,
  type DebtsAfter,
} from "./debts-after-model";

const listeners = new Set<() => void>();
export function debtsAfterChanged() {
  for (const notify of [...listeners]) {
    try {
      notify();
    } catch {
      /* A page cannot interrupt a write. */
    }
  }
}
function subscribe(notify: () => void) {
  listeners.add(notify);
  const stops = [onAccountIdentityChanged(notify), onSessionBindingChanged(notify)];
  return () => {
    listeners.delete(notify);
    stops.forEach((stop) => stop());
  };
}

/** Whose row this is, or null when that is not certain. The only place that decides it.
 * The account in the database can outlive its session, after a sign-out or a switch that
 * was cut short, or in a copy of the whole phone. So the session has to name the same
 * account and this installation. A guest's row needs the opposite: no session at all, so
 * that nobody whose sign-in was cut short writes into it. None of this needs internet. */
export function debtsAfterScope(): string | null {
  const row = getFirstRowSync<{ account: string | null; install: string | null }>(
    `SELECT (SELECT value FROM app_meta WHERE key='account_id') AS account,
            (SELECT value FROM app_meta WHERE key='install_id') AS install`,
  );
  const session = peekSessionBinding();
  if (!row || !session || session === "session_unreadable") return null;
  if (session === "signed_out") return row.account ? null : debtsAfterKey(null);
  const same = session.accountId === row.account && session.installId === row.install;
  return row.account && same ? debtsAfterKey(row.account) : null;
}
/** The account, or the person on the button, is another one by now. */
export class DebtsAfterChanged extends Error {
  constructor() {
    super("debts_after_changed");
  }
}

/** The person of whoever holds this phone. `looked` is false until the session was read. */
export function useDebtsAfter() {
  const scope = useSyncExternalStore(subscribe, debtsAfterScope, debtsAfterScope);
  const read = useCallback(() => scope && getAppMetaSync(scope), [scope]);
  const raw = useSyncExternalStore(subscribe, read, read);
  const value = useMemo(() => readDebtsAfter(raw), [raw]);
  const [looked, setLooked] = useState(false);
  useEffect(() => {
    if (scope === null)
      void captureCurrentSession().catch(() => {}).then(() => {
        debtsAfterChanged();
        setLooked(true);
      });
  }, [scope]);
  return { scope, value, looked: looked || scope !== null };
}

/** The same without a page. */
export function currentDebtsAfter(): DebtsAfter {
  const scope = debtsAfterScope();
  return readDebtsAfter(scope && getAppMetaSync(scope));
}

/** Written on the phone when this resolves. `scope` is whose page asked for it. The row
 * is theirs also when their session ended meanwhile, so the last words are not lost. */
export async function saveDebtsAfter(
  scope: string,
  change: (now: DebtsAfter) => DebtsAfter,
): Promise<void> {
  const db = await getDb();
  const { applyEventMutex } = await import("./projection");
  await applyEventMutex.runExclusive(async () => {
    const now = readDebtsAfter(await getAppMetaInTx(db, scope));
    const next = editDebtsAfter(now, change(now));
    if (next === now) return;
    // Somebody else may sign in while this waits, so the write itself looks once more.
    const { changes } = await db.runAsync(
      `INSERT INTO app_meta(key,value) SELECT ?,? WHERE ?=COALESCE(
         '${debtsAfterKey("")}'||NULLIF((SELECT value FROM app_meta WHERE key='account_id'),''),
         '${debtsAfterKey(null)}')
       ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
      scope,
      JSON.stringify(next),
      scope,
    );
    if (!changes) throw new DebtsAfterChanged();
    debtsAfterChanged();
  });
}
export const removeDebtsAfter = (scope: string) => saveDebtsAfter(scope, () => NOBODY);

/** The words while they are being typed. They are kept until they are really written,
 * and only one write runs at a time. */
export function draftOf(write: (words: string) => Promise<void>) {
  let draft: string | null = null;
  let running: Promise<void> | null = null;
  return {
    set(words: string) {
      draft = words;
    },
    get open() {
      return draft !== null;
    },
    /** Resolves when everything typed until now is written. It fails when that did not
     * work, and the next call tries the same words again. */
    keep(): Promise<void> {
      return (running ??= (async () => {
        // `running` is set before this goes on, also when there is nothing to write.
        await null;
        try {
          while (draft !== null) {
            const words = draft;
            await write(words);
            if (draft === words) draft = null;
          }
        } finally {
          running = null;
        }
      })());
    },
  };
}
