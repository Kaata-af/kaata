import { WebApiError } from "../../lib/web-auth";
import { WebLedgerError } from "../../lib/web-ledger";
import type { PersonProfileCopy } from "./person-profile-copy";

/** Why adding or inviting somebody didn't work, in words that say what to do. */
export function profileFailure(cause: unknown, c: PersonProfileCopy, otherwise: string): string {
  const code = cause instanceof WebApiError || cause instanceof WebLedgerError ? cause.code : "";
  const known: Record<string, string> = {
    contact_archived: c.restoreFirst,
    people_request_cooldown: c.recentlyDeclined,
    people_request_pending: c.alreadyWaiting,
    people_request_ended: c.alreadyWaiting,
    people_request_inbox_full: c.inboxFull,
    recipient_unavailable: c.unavailable,
    already_member: c.alreadyMember,
    invite_role_conflict: c.roleConflict,
    member_readmission_required: c.readmission,
    readmission_device_unavailable: c.readmission,
    too_many_invites: c.tooManyInvites,
    shared_history_pending: c.historyPending,
    role_insufficient: c.notAllowed,
  };
  if (known[code]) return known[code];
  if (!(cause instanceof WebApiError)) return otherwise;
  if (cause.status === 429) return c.rateLimited;
  if (cause.status === 403) return c.notAllowed;
  return otherwise;
}

/** No clear answer came back, so the change may still have been made. */
export function unanswered(cause: unknown): boolean {
  return !(cause instanceof WebApiError) || cause.status === 0 || cause.status >= 500;
}
