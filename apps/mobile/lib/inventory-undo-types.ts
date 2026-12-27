export type AdjustmentUndoReason =
  | "not_available_yet"
  | "missing"
  | "not_adjustment"
  | "is_undo"
  | "already_undone"
  | "forbidden"
  | "pro_required"
  | "sign_in_required"
  | "changed"
  | "negative_stock"
  | "product_missing"
  | "pending"
  | "unavailable";

export type AdjustmentUndoState =
  | { state: "available"; revision: number }
  | { state: "pending"; revision?: number }
  | { state: "undone"; reversalId: string }
  | { state: "is_undo"; originalId: string }
  | { state: "unavailable"; reason: AdjustmentUndoReason };

export type AdjustmentUndoResult =
  | { ok: true; reversalId: string }
  | { ok: false; reason: AdjustmentUndoReason; reversalId?: string };
