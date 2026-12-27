import { uuidv5 } from "./uuid-v5";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const recurringId = /^[\da-f]{8}-[\da-f]{4}-8[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;

export function isRecurringTallyId(id: string): boolean {
  return recurringId.test(id);
}

// Keep this shared ID helper independent of the phone's signed event modules.
type TallyIdentity = {
  entry_id?: string;
  relationship_id?: string;
  transfer_id?: string;
  hawala_id?: string;
  hawala_change_id?: string;
  bill_balance?: true;
  entry_move_id?: string;
};

export function isPrivateRecurringTally(eventId: string, entryId: string, relationshipId: string | null,
  payload: TallyIdentity): boolean {
  return !!payload && isRecurringTallyId(eventId) && isRecurringTallyId(entryId) && payload.entry_id === entryId &&
    payload.relationship_id === relationshipId && !payload.transfer_id && !payload.hawala_id &&
    !payload.hawala_change_id && !payload.bill_balance && !payload.entry_move_id;
}

export function transferUndoId(original: string): string | null {
  return uuid.test(original) ? uuidv5(original, "kaata:transfer-undo") : null;
}

export function transferUndoEntryId(undo: string, side: "from" | "to"): string {
  return uuidv5(undo, `entry:${side}`);
}

export function transferUndoEventId(undo: string, side: "from" | "to", install: string, attempt = 0): string {
  // The pair and its row IDs have one name worldwide. Event envelopes are
  // signed by different devices, so they need different event IDs. Otherwise
  // pull can mistake a losing local signature for the accepted envelope.
  return uuidv5(undo, `event:${side}:${install}${attempt ? `:${attempt}` : ""}`);
}

export function isTransferUndoEntry(
  transferId: string | null | undefined,
  side: "from" | "to" | null | undefined,
  entryId: string,
): boolean {
  return !!transferId && uuid.test(transferId) && (side === "from" || side === "to") &&
    entryId === transferUndoEntryId(transferId, side);
}

export function isTransferUndoEvent(event: { event_type: string; payload: unknown }): boolean {
  if (event.event_type !== "entry_created" || !event.payload || typeof event.payload !== "object") return false;
  const { transfer_id, transfer_side, entry_id } = event.payload as {
    transfer_id?: string; transfer_side?: "from" | "to"; entry_id?: string;
  };
  return !!entry_id && isTransferUndoEntry(transfer_id, transfer_side, entry_id);
}
