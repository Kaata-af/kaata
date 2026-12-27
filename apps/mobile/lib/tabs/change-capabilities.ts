import type { Entry } from "../types";
import { canPerformAction, type VaultRole } from "../vault-roles";
import type { TabLink } from "./types";
import { deny, tallyCapabilities, type TallyChangeCapabilities, type TallyChangeContext } from "./tally-policy";
export type { TallyChangeReason, TallyChangeCapabilities } from "./tally-policy";

export type TallyChangeAccess = TallyChangeContext & {
  role: VaultRole;
  resolved?: boolean;
  canAmend?: boolean;
  canDelete?: boolean;
};

export function getTallyChangeCapabilities(
  link: TabLink, entry: Entry, access: TallyChangeAccess,
): TallyChangeCapabilities {
  if (access.resolved === false) return deny("role_insufficient");
  if (!entry.tab || entry.tab.tab_id !== link.tab_id || entry.relationship_id !== link.relationship_id ||
      (entry.currency && entry.currency !== link.currency) || link.recording_mode_known === 0)
    return deny("stale_review");
  if (entry.settled_at != null) return deny("settled_record");
  return tallyCapabilities(link.recording_mode ?? "review", link.role, link.closed_at != null, entry.tab, {
    ...access,
    unjoinedInvitation: link.unjoined_invitation === 1,
    canAmend: access.canAmend !== false && canPerformAction(access.role, "entry.amend"),
    canDelete: access.canDelete !== false && canPerformAction(access.role, "entry.delete"),
    cash: access.cash || !!entry.receipt_method,
  });
}
