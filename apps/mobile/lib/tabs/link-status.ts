import type { PersonWithBalance } from "../types";
import type { TabLink } from "./types";

export type SharedAccountStatus = "none" | "waiting" | "joined" | "declined" | "expired";

/** The server checks actual participation, including on older links with no flag. */
export function canCancelInvitation(link: TabLink | null | undefined): link is TabLink {
  return (
    !!link &&
    link.role === "a" &&
    link.closed_at == null &&
    link.other_joined_at == null &&
    link.unjoined_invitation !== 0
  );
}

export function invitationFailureKey(code?: string) {
  switch (code) {
    case "invitation_already_joined":
      return "tab.invite.alreadyJoined";
    case "invitation_changed":
    case "shared_account_changed":
      return "tab.invite.changed";
    case "shared_account_source_unsynced":
      return "tab.invite.syncFirst";
    case "forbidden":
      return "entry.roleDenied";
    default:
      return "tab.invite.failed";
  }
}

type PersonLinkState = Partial<
  Pick<
    PersonWithBalance,
    | "tab_id"
    | "tab_closed_at"
    | "tab_other_joined"
    | "tab_invitation_declined_at"
    | "tab_invitation_expires_at"
  >
> & { currency_balances?: readonly PersonLinkState[] };

/** Joined means the other person explicitly joined, not just that an invite exists. */
export function sharedAccountLinkStatus(
  link:
    | Pick<
        TabLink,
        "closed_at" | "other_joined_at" | "invitation_declined_at" | "invitation_expires_at"
      >
    | null
    | undefined,
  now = Date.now(),
): SharedAccountStatus {
  if (!link || link.closed_at != null) return "none";
  if (typeof link.other_joined_at === "number" && Number.isFinite(link.other_joined_at))
    return "joined";
  if (link.invitation_declined_at != null) return "declined";
  return link.invitation_expires_at != null && link.invitation_expires_at <= now
    ? "expired"
    : "waiting";
}

export function combinedSharedAccountStatus(
  statuses: readonly SharedAccountStatus[],
): SharedAccountStatus {
  if (statuses.includes("joined")) return "joined";
  if (statuses.includes("waiting")) return "waiting";
  if (statuses.includes("declined")) return "declined";
  return statuses.includes("expired") ? "expired" : "none";
}

/** Currency rows carry their own join state; the merged wrapper may mix fields. */
export function personSharedAccountStatus(
  person: PersonLinkState,
  now = Date.now(),
): SharedAccountStatus {
  const rows = person.currency_balances?.length ? person.currency_balances : [person];
  return combinedSharedAccountStatus(
    rows.map((row) => {
      if (!row.tab_id || row.tab_closed_at != null) return "none";
      if (row.tab_other_joined === 1) return "joined";
      if (row.tab_invitation_declined_at != null) return "declined";
      return row.tab_invitation_expires_at != null && row.tab_invitation_expires_at <= now
        ? "expired"
        : "waiting";
    }),
  );
}
