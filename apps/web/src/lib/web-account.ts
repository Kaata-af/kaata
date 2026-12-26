import { WebApiError, clearWebSession, webSessionRequest, type WebSession } from "./web-auth";
import { eraseWebStore } from "./web-store";
import { normalizeWebEmailIdentifier } from "./web-email-rules";
import { clearSharedInvitation } from "./web-shared-invite";

const DELETION_GRACE_DAYS = 30;

/** "48219073" is easier to read out as "4821 9073". */
export function shownAccountNumber(number: string): string {
  return `${number.slice(0, 4)} ${number.slice(4)}`;
}

/** What someone typed, the way the server keeps it: a leading @ is only how it is shown. */
export function normalizeWebUsername(raw: string): string {
  return normalizeWebEmailIdentifier(raw).toLowerCase();
}

// Which names are reserved or taken is the server's answer.
export function isWebUsername(name: string): boolean {
  return /^[a-z][a-z0-9_.]{2,29}$/.test(name) && !name.includes("..") && !name.endsWith(".");
}

/** Saves the username, or removes it with "". */
export async function setWebUsername(session: WebSession, username: string): Promise<void> {
  const value = await webSessionRequest<{ username?: unknown } | null>(
    session,
    "/v1/account/username",
    { method: "PUT", body: JSON.stringify({ username }) },
  );
  if ((value?.username ?? "") !== username)
    throw new WebApiError("The username could not be confirmed.", 502, "invalid_response");
}

/** The day an account deleted now is gone for good. */
export function accountDeletionDate(now = Date.now()): number {
  return now + DELETION_GRACE_DAYS * 86_400_000;
}

/** Deletes the account and leaves it here. Answers when it is gone for good. */
export async function deleteWebAccount(session: WebSession): Promise<number> {
  // Never ask a server that would not keep the account for these days.
  const policy = await webSessionRequest<{ grace_days?: unknown } | null>(
    session,
    "/v1/account/deletion-policy",
  );
  if (policy?.grace_days !== DELETION_GRACE_DAYS)
    throw new WebApiError("The account cannot be deleted now.", 503, "deletion_unavailable");
  const value = await webSessionRequest<{ purge_at?: unknown } | null>(session, "/v1/account", {
    method: "DELETE",
    headers: { "X-Kaata-Deletion-Grace": String(DELETION_GRACE_DAYS) },
  });
  clearSharedInvitation();
  clearWebSession();
  await eraseWebStore(session.account_id).catch(() => {});
  const end = Date.parse(String(value?.purge_at));
  return Number.isFinite(end) ? end : accountDeletionDate();
}
