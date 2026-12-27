import type { TabEntryKind, TabEntryStatus, TabRecordingMode, TabRole } from "./types";

export type TallyChangeReason =
  | "tab_closed" | "settled_record" | "recorded_history_final" | "one_way_read_only"
  | "correction_conflict" | "correction_ineligible" | "role_insufficient" | "review_final"
  | "written_by_other_side" | "not_author" | "already_voided" | "join_required" | "stale_review"
  | "correction_cash" | "correction_stock" | "local_pending";
export type TallyChangeCapabilities = {
  edit: "direct" | "ask" | null;
  remove: "direct" | "ask" | null;
  reason?: TallyChangeReason;
  editReason?: TallyChangeReason;
  removeReason?: TallyChangeReason;
};
export type TallyChangeContext = {
  settledThroughSeq?: number;
  historyFinal?: boolean;
  hasStock?: boolean;
  cash?: boolean;
};
type Tally = {
  kind: TabEntryKind;
  status: TabEntryStatus;
  created_by?: TabRole;
  seq?: number;
  rev?: number;
  change_blocked?: "settled_record" | "recorded_history_final";
  proposal?: unknown;
  direct_change?: unknown;
  removal_state?: string | null;
  voided_by_entry_id?: string | null;
  voided?: boolean;
  local_pending?: boolean | number;
  local_action_pending?: number;
  dispatch_pending?: boolean;
  receipt_method?: string | null;
};

export function deny(reason: TallyChangeReason): TallyChangeCapabilities {
  return { edit: null, remove: null, reason, editReason: reason, removeReason: reason };
}

/** Server rechecks history and permissions under lock, including anything
 * on the opposite side that the local book cannot disclose. */
export function tallyCapabilities(
  mode: TabRecordingMode, role: TabRole, closed: boolean, row: Tally,
  access: TallyChangeContext & { canAmend: boolean; canDelete: boolean; unjoinedInvitation?: boolean },
): TallyChangeCapabilities {
  const pendingMine = mode === "review" && row.status === "pending" && row.created_by === role;
  if (closed && (!pendingMine || !row.rev)) return deny("tab_closed");
  if (mode === "notify_one_way" && role !== "a") return deny("one_way_read_only");
  if (row.kind !== "entry" && row.kind !== "opening") return deny("correction_ineligible");
  if (row.voided || row.voided_by_entry_id) return deny("already_voided");
  if (row.dispatch_pending || row.local_action_pending || row.direct_change) return deny("local_pending");
  const draft = row.rev === 0 && row.kind === "entry" && row.created_by === role &&
    (row.status === "pending" || row.status === "recorded");
  const ask = mode === "review" && row.status === "accepted";
  const inherited = row.change_blocked === "recorded_history_final" || access.historyFinal;
  if (!draft) {
    if (row.local_pending) return deny("local_pending");
    if (!row.rev || !row.seq || !row.created_by) return deny("stale_review");
    if (row.change_blocked === "settled_record" || row.seq <= (access.settledThroughSeq ?? 0))
      return deny("settled_record");
    if (inherited && !(pendingMine && row.kind === "opening")) return deny("recorded_history_final");
    if (row.proposal || row.removal_state === "pending") return deny("correction_conflict");
    if (row.status === "disputed") return deny("review_final");
    if (mode === "review") {
      if (!ask && row.status !== "pending") return deny("correction_ineligible");
    } else if (row.status !== "recorded") return deny("join_required");
    if (!ask && row.created_by !== role)
      return deny(row.status === "recorded" ? "written_by_other_side" : "not_author");
  }
  const path = ask ? "ask" : "direct";
  const editReason = closed ? "tab_closed" : !draft && inherited ? "recorded_history_final"
    : !(ask ? access.canDelete : access.canAmend) ? "role_insufficient"
    : row.receipt_method || access.cash ? "correction_cash"
    : access.hasStock ? "correction_stock" : undefined;
  const removeReason = !access.canDelete ? "role_insufficient"
    : row.kind === "opening" && access.unjoinedInvitation ? "join_required"
    : draft && access.hasStock ? "correction_stock" : undefined;
  return {
    edit: editReason ? null : path, remove: removeReason ? null : path,
    ...(editReason && { editReason }), ...(removeReason && { removeReason }),
    ...((editReason || removeReason) && { reason: editReason ?? removeReason }),
  };
}
