import {
  getWebSession,
  isSameWebSession,
  webSessionRequest,
  WebApiError,
  WEB_SESSION_EVENT,
  type WebSession,
} from "./web-auth";
import { readWebBrowserValue, writeWebBrowserValue } from "./web-browser-storage";
import {
  readPreferences,
  hiddenIds,
  stagePreference,
  syncPreferences,
  type HiddenSharedCustomerState,
  type PreferenceRows,
  type UpdateRows,
} from "../../../mobile/lib/vault-preferences-model";

export type { HiddenSharedCustomerState } from "../../../mobile/lib/vault-preferences-model";

const storageKey = "kaata_hidden_shared_v1";
const listeners = new Set<() => void>();
function changed() {
  for (const notify of listeners) {
    try {
      notify();
    } catch {
      /* Isolate observers. */
    }
  }
}
export function subscribeHiddenSharedCustomers(notify: () => void): () => void {
  listeners.add(notify);
  const storage = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null) notify();
  };
  window.addEventListener("storage", storage);
  window.addEventListener(WEB_SESSION_EVENT, notify);
  return () => {
    listeners.delete(notify);
    window.removeEventListener("storage", storage);
    window.removeEventListener(WEB_SESSION_EVENT, notify);
  };
}

function books(session: WebSession): Map<string, string> {
  try {
    const raw = readWebBrowserValue(storageKey);
    const cache = raw && JSON.parse(raw);
    if (cache?.account === session.account_id && cache.install === session.install_id)
      return new Map(cache.vaults);
  } catch {
    /* Damaged cache or unavailable browser storage. */
  }
  return new Map();
}

function local(vault: string): PreferenceRows {
  const session = getWebSession();
  return session ? readPreferences(books(session).get(vault) ?? null) : [];
}

export function readHiddenSharedCustomers(vault: string): ReadonlySet<string> {
  return hiddenIds(local(vault));
}

export function hiddenSharedCustomerState(
  vault: string,
): ReadonlyMap<string, HiddenSharedCustomerState> {
  return new Map(local(vault).map((r) => [r.relationship_id, r]));
}

function store(session: WebSession, vault: string): UpdateRows {
  return async (edit) => {
    if (!isSameWebSession(session, getWebSession()))
      throw new WebApiError("session_changed", 401, "session_changed");
    const cache = books(session);
    const raw = cache.get(vault) ?? "[]";
    const rows = readPreferences(raw);
    const next = edit(rows);
    if (next !== rows && JSON.stringify(next) !== raw) {
      cache.set(vault, JSON.stringify(next));
      writeWebBrowserValue(
        storageKey,
        JSON.stringify({
          account: session.account_id,
          install: session.install_id,
          vaults: [...cache],
        }),
      );
      changed();
    }
    return next;
  };
}

let retry: ReturnType<typeof setTimeout> | undefined;
function retryLater() {
  if (retry) return;
  retry = setTimeout(() => {
    retry = undefined;
    void flushHiddenSharedCustomers(null).catch(() => {});
  }, 30_000);
}

async function sync(session: WebSession, vault: string, refresh: boolean): Promise<void> {
  const scope = session.account_id + ":" + session.install_id + ":" + vault;
  try {
    await syncPreferences(
      scope,
      vault,
      store(session, vault),
      (method, path, body) =>
        webSessionRequest(session, path, { method, body: JSON.stringify(body) }),
      refresh,
    );
  } finally {
    if (isSameWebSession(session, getWebSession()) && local(vault).some((r) => r.queued))
      retryLater();
  }
}

async function setHidden(vault: string, relationship: string, hidden: boolean): Promise<void> {
  const session = getWebSession();
  if (!session) throw new WebApiError("session_changed", 401, "session_changed");
  const update = store(session, vault);
  await update((rows) => stagePreference(rows, relationship, hidden, crypto.randomUUID()));
  void sync(session, vault, false).catch(() => {});
}
export function hideSharedCustomer(vault: string, relationship: string): Promise<void> {
  return setHidden(vault, relationship, true);
}
export function showSharedCustomer(vault: string, relationship: string): Promise<void> {
  return setHidden(vault, relationship, false);
}

export async function flushHiddenSharedCustomers(refreshVault: string | null): Promise<void> {
  const session = getWebSession();
  if (!session) return;
  const queued = new Set<string>();
  for (const [vault, raw] of books(session)) {
    if (readPreferences(raw).some((r) => r.queued)) queued.add(vault);
  }
  if (refreshVault) queued.add(refreshVault);
  for (const vault of queued) await sync(session, vault, vault === refreshVault);
}
