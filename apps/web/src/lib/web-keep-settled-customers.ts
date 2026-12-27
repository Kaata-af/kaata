import { keepSettledCustomersKey, parseCustomerIds } from "../../../mobile/lib/customer-list-preferences";
import { getWebSession, isSameWebSession, WEB_SESSION_EVENT, type WebSession } from "./web-auth";
import { readWebBrowserValue, writeWebBrowserValue } from "./web-browser-storage";

export type WebKeepSettledCustomerResult =
  | { ok: true }
  | { ok: false; reason: "changed" | "unavailable" };

const CHANGE = "kaata:keep-settled-changed";

export function subscribeKeepSettledCustomers(vaultId: string, listener: () => void): () => void {
  const storage = (event: StorageEvent) => {
    const session = getWebSession();
    if (event.key === null ||
        (session && event.key === keepSettledCustomersKey(session.account_id, vaultId)))
      listener();
  };
  window.addEventListener("storage", storage);
  window.addEventListener(WEB_SESSION_EVENT, listener);
  window.addEventListener(CHANGE, listener);
  return () => {
    window.removeEventListener("storage", storage);
    window.removeEventListener(WEB_SESSION_EVENT, listener);
    window.removeEventListener(CHANGE, listener);
  };
}

export function readKeepSettledCustomers(vaultId: string): ReadonlySet<string> {
  try {
    const session = getWebSession();
    return session
      ? parseCustomerIds(readWebBrowserValue(keepSettledCustomersKey(session.account_id, vaultId)))
      : new Set();
  } catch {
    return new Set();
  }
}

export function setKeepSettledCustomer(
  session: WebSession,
  vaultId: string,
  relationshipId: string,
  keep: boolean,
): WebKeepSettledCustomerResult {
  try {
    if (!isSameWebSession(getWebSession(), session)) return { ok: false, reason: "changed" };
    const key = keepSettledCustomersKey(session.account_id, vaultId);
    const ids = new Set(parseCustomerIds(readWebBrowserValue(key)));
    if (ids.has(relationshipId) === keep) return { ok: true };
    if (keep) ids.add(relationshipId);
    else ids.delete(relationshipId);
    writeWebBrowserValue(key, JSON.stringify([...ids].sort()));
    window.dispatchEvent(new Event(CHANGE));
    return { ok: true };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}
