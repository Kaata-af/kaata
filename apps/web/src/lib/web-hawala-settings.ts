import {
  HAWALA_JOURNAL_VERSION,
  hawalaSettings,
  type HawalaCalendar,
  type HawalaSettings,
} from "./mobile-domain";
import { getWebSession, isSameWebSession, WebApiError, webRequest } from "./web-auth";
import { WEB_SYNC_HEADERS } from "./web-sync-headers";

// Preferences belong to this signed-in member in this book, independently
// of the book's ledger permissions. Never send a partial update or a logo
// from another session.
export async function requestHawalaSettings(
  vaultID: string,
  fallback: HawalaCalendar,
  signal: AbortSignal,
  update?: HawalaSettings,
) {
  const session = getWebSession();
  if (!session) throw new WebApiError("Sign in again.", 401, "session_expired");
  const raw = await webRequest<unknown>(
    `/v1/vaults/${encodeURIComponent(vaultID)}/hawala-settings`,
    {
      method: update ? "PUT" : "GET",
      signal,
      headers: { ...WEB_SYNC_HEADERS, "X-Kaata-Hawala": HAWALA_JOURNAL_VERSION },
      ...(update && { body: JSON.stringify(hawalaSettings(update, fallback)) }),
    },
  );
  if (signal.aborted || !isSameWebSession(getWebSession(), session))
    throw new DOMException("Session changed", "AbortError");
  const result = hawalaSettings(raw, fallback);
  if (
    update &&
    (result.revision <= update.revision ||
      result.amount_mode !== (update.amount_mode ?? "commission"))
  )
    throw new WebApiError("Unconfirmed hawala settings.", 502, "invalid_response");
  return result;
}

// A stale draft must never silently overwrite a newer profile. Return the
// full server version for the member to review before another explicit save.
export async function saveHawalaSettings(
  vaultID: string,
  draft: HawalaSettings,
  signal: AbortSignal,
) {
  const session = getWebSession();
  try {
    const settings = await requestHawalaSettings(vaultID, draft.calendar, signal, draft);
    return { settings, saved: true };
  } catch (cause) {
    if (!(cause instanceof WebApiError && cause.status === 409)) throw cause;
    if (signal.aborted || !isSameWebSession(getWebSession(), session))
      throw new DOMException("Session changed", "AbortError");
    const settings = await requestHawalaSettings(vaultID, draft.calendar, signal);
    return { settings, saved: false };
  }
}
