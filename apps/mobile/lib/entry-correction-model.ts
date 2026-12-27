export const DELETE_UNDO_WINDOW_MS = 15_000;

export type EntryExpectedVersion = {
  updated_at: number;
  current_event_id?: string | null;
  field_hlcs?: string | null;
};

export type EntryMutationState = { pending: boolean; credit_pending: boolean };

export type EntryCorrectionReason =
  | "missing" | "changed" | "role" | "limited" | "archived" | "settled" | "shared"
  | "transfer" | "hawala" | "bill" | "stock" | "attachment" | "attachment_unverified" | "cash"
  | "atomic_move_unavailable" | "currency_disabled" | "credit_limit" | "pending" | "invalid"
  | "too_late" | "already_undone" | "is_undo" | "not_transfer" | "conversion_balance" | "unverified" | "refused" | "storage";

export type EntryCorrectionResult<T> = ({ ok: true } & T) | { ok: false; reason: EntryCorrectionReason };

export function matchesEntryVersion(current: EntryExpectedVersion, expected: EntryExpectedVersion): boolean {
  return current.updated_at === expected.updated_at &&
    (expected.current_event_id === undefined || expected.current_event_id === current.current_event_id) &&
    (expected.field_hlcs === undefined || expected.field_hlcs === current.field_hlcs);
}
