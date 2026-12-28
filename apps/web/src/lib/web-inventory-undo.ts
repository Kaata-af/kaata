import type {
  AdjustmentUndoReason,
  AdjustmentUndoResult,
  AdjustmentUndoState,
} from "../../../mobile/lib/inventory-undo-types";
import { inventoryRecord, transactionUUID, type InventoryRecord } from "./mobile-domain";
import { getWebSession, isSameWebSession, WebApiError, webSessionRequest, type WebSession } from "./web-auth";
import { readWebBrowserValue, removeWebBrowserValue, writeWebBrowserValue } from "./web-browser-storage";
import { readInventory } from "./web-inventory";

export type { AdjustmentUndoReason, AdjustmentUndoResult, AdjustmentUndoState };

export type AdjustmentUndoOptions = {
  signal?: AbortSignal;
  snapshot?: {
    rows: Iterable<InventoryRecord>;
    transactionIds?: ReadonlySet<string>;
    supportsAdjustmentUndo: boolean;
    manageRequiresGold?: boolean;
    permissions: readonly string[];
  };
};

type Adjustment = Extract<InventoryRecord, { kind: "adjustment" }>;
type Reservation = { expected_revision: number; mutation_id: string };
type Refusal = Extract<AdjustmentUndoResult, { ok: false }>;

const receiptKey = (session: WebSession, vault: string, id: string) =>
  `kaata_web_inventory_undo:${session.account_id}:${vault}:${id}`;
const unavailable = (reason: AdjustmentUndoReason): AdjustmentUndoState => ({ state: "unavailable", reason });
const refusal = (reason: AdjustmentUndoReason): Refusal => ({ ok: false, reason });

function reservationFor(key: string, revision: number): Reservation | undefined {
  const raw = readWebBrowserValue(key);
  if (!raw) return undefined;
  const receipt = JSON.parse(raw) as Partial<Reservation> | null;
  if (receipt?.expected_revision === revision && typeof receipt.mutation_id === "string" &&
      transactionUUID.test(receipt.mutation_id))
    return { expected_revision: revision, mutation_id: receipt.mutation_id };
}

function fromError(error: unknown, afterSend: boolean): Refusal {
  if (!(error instanceof WebApiError)) return refusal(afterSend ? "pending" : "unavailable");
  switch (error.code) {
    case "adjustment_already_undone": {
      const id = error.details?.reversal_id;
      return {
        ok: false, reason: "already_undone",
        ...(typeof id === "string" && transactionUUID.test(id) && { reversalId: id }),
      };
    }
    case "adjustment_missing": return refusal("missing");
    case "not_adjustment": return refusal("not_adjustment");
    case "is_adjustment_undo": return refusal("is_undo");
    case "negative_stock": return refusal("negative_stock");
    case "product_missing": return refusal("product_missing");
    case "pro_required": return refusal("pro_required");
    case "session_changed":
    case "inventory_conflict": return refusal("changed");
    case "vault_unknown": return refusal("unavailable");
  }
  if (error.status === 401) return refusal("sign_in_required");
  if (error.status === 403) return refusal("forbidden");
  if (error.status === 404 || error.status === 405) return refusal("not_available_yet");
  if (error.status === 400) return refusal("changed");
  return refusal(afterSend ? "pending" : "unavailable");
}

async function inspect(
  session: WebSession | null,
  vault: string,
  id: string,
  options: AdjustmentUndoOptions,
): Promise<{ state: AdjustmentUndoState; original?: Adjustment }> {
  if (!session) return { state: unavailable("sign_in_required") };
  if (options.signal?.aborted || !isSameWebSession(getWebSession(), session))
    return { state: unavailable("changed") };
  if (!transactionUUID.test(vault) || !transactionUUID.test(id))
    return { state: unavailable("missing") };
  const page = options.snapshot ?? await readInventory({
    session, vaultID: vault, signal: options.signal ?? new AbortController().signal,
  }, 0);
  const rows = [...page.rows];
  const original = rows.find((row): row is Adjustment => row.kind === "adjustment" && row.id === id);
  if (!original) {
    const found = rows.some((row) => row.id === id) || options.snapshot?.transactionIds?.has(id);
    return { state: unavailable(found ? "not_adjustment" : "missing") };
  }
  if (original.undoes_adjustment_id)
    return { state: { state: "is_undo", originalId: original.undoes_adjustment_id } };
  const reversal = rows.find((row) => row.kind === "adjustment" && row.undoes_adjustment_id === id);
  if (reversal) return { state: { state: "undone", reversalId: reversal.id } };
  if (original.revision < 1) return { state: { state: "pending" } };
  if (!page.permissions.includes("inventory.manage")) {
    if (options.snapshot?.manageRequiresGold) return { state: unavailable("pro_required") };
    if (page.supportsAdjustmentUndo)
      return { state: unavailable("forbidden"), original };
  }
  if (reservationFor(receiptKey(session, vault, id), original.revision))
    return { state: { state: "pending", revision: original.revision }, original };
  if (!page.supportsAdjustmentUndo) return { state: unavailable("not_available_yet") };
  return { state: { state: "available", revision: original.revision }, original };
}

export async function readAdjustmentUndoState(
  session: WebSession | null,
  vault: string,
  id: string,
  options: AdjustmentUndoOptions = {},
): Promise<AdjustmentUndoState> {
  try {
    return (await inspect(session, vault, id, options)).state;
  } catch (error) {
    return unavailable(fromError(error, false).reason);
  }
}

export async function undoInventoryAdjustment(
  session: WebSession | null,
  vault: string,
  id: string,
  expectedRevision: number,
  options: AdjustmentUndoOptions = {},
): Promise<AdjustmentUndoResult> {
  if (!session) return refusal("sign_in_required");
  if (!transactionUUID.test(vault) || !transactionUUID.test(id) ||
      !Number.isSafeInteger(expectedRevision) || expectedRevision < 1) return refusal("changed");
  const key = receiptKey(session, vault, id);
  let original: Adjustment;
  let reservation: Reservation;
  try {
    const found = await inspect(session, vault, id, options);
    if (found.state.state === "undone")
      return { ok: false, reason: "already_undone", reversalId: found.state.reversalId };
    if (found.state.state === "is_undo") return refusal("is_undo");
    if (found.state.state === "unavailable" &&
        (found.state.reason !== "forbidden" || options.snapshot || !found.original))
      return refusal(found.state.reason);
    if (!found.original) return refusal("pending");
    if (found.original.revision !== expectedRevision) return refusal("changed");
    if (options.signal?.aborted || !isSameWebSession(getWebSession(), session)) return refusal("changed");
    original = found.original;
    reservation = reservationFor(key, expectedRevision) ?? {
      expected_revision: expectedRevision,
      mutation_id: crypto.randomUUID(),
    };
    writeWebBrowserValue(key, JSON.stringify(reservation));
  } catch (error) {
    return fromError(error, false);
  }
  const clear = () => {
    try {
      if (readWebBrowserValue(key) === JSON.stringify(reservation)) removeWebBrowserValue(key);
    } catch { /* A later retry can still use the stored identity. */ }
  };
  try {
    const saved = inventoryRecord(
      await webSessionRequest<InventoryRecord>(
        session,
        `/v1/vaults/${vault}/inventory/adjustment/${id}/undo`,
        {
          method: "PUT",
          headers: { "X-Kaata-Inventory-Units": "2" },
          body: JSON.stringify(reservation),
          signal: options.signal,
        },
      ),
    );
    if (
      saved.kind !== "adjustment" ||
      saved.undoes_adjustment_id !== id ||
      saved.revision <= expectedRevision ||
      saved.mutation_id !== reservation.mutation_id ||
      saved.product_id !== original.product_id ||
      saved.delta_milli !== -original.delta_milli ||
      saved.size_id !== original.size_id ||
      saved.size_factor !== original.size_factor ||
      saved.size !== original.size ||
      saved.date !== original.date
    )
      return refusal("pending");
    clear();
    return { ok: true, reversalId: saved.id };
  } catch (error) {
    const result = fromError(error, true);
    if (result.reason !== "pending" && result.reason !== "changed") clear();
    if (error instanceof WebApiError && error.code === "inventory_conflict") clear();
    return result;
  }
}
