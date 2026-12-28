import { randomUUID } from "expo-crypto";
import { SessionChangedError, type SessionSnapshot } from "./auth";
import { getAppMetaInTx, setAppMetaInTx, type SQLiteTx } from "./db-tx";
import { inventoryRecord, type InventoryRecord } from "./inventory-model";
import type { AdjustmentUndoReason, AdjustmentUndoResult, AdjustmentUndoState } from "./inventory-undo-types";
import { decodeInventory, type StoredInventory } from "./inventory-state";
import { adjustmentUndoSupportKey, receiveInventory } from "./inventory-store";
import { hasGold } from "./pro";
import { transactionUUID } from "./transaction-model";
import { TransactionAccessError, withBookStore, type Access } from "./transaction-store";
import { notifyTransactions, requestAdjustmentUndo, ResponseError } from "./transaction-sync";

export type { AdjustmentUndoReason, AdjustmentUndoResult, AdjustmentUndoState };
type Adjustment = Extract<InventoryRecord, { kind: "adjustment" }>;
type Reservation = { expected_revision: number; mutation_id: string };
type Prepared =
  | { original: Adjustment; reservation: Reservation }
  | { result: AdjustmentUndoResult };

const receiptKey = (vault: string, account: string, id: string) =>
  `inventory_undo_receipt:${vault}:${account}:${id}`;

function reasonFor(error: unknown): AdjustmentUndoReason {
  if (error instanceof SessionChangedError) return "changed";
  if (error instanceof TransactionAccessError) return "forbidden";
  return "unavailable";
}

async function inspect(
  db: SQLiteTx,
  session: SessionSnapshot,
  vault: string,
  id: string,
  caps: Access,
): Promise<{ state: AdjustmentUndoState; original?: Adjustment; reservation?: Reservation }> {
  if (!caps.canReadInventory) return { state: { state: "unavailable", reason: "forbidden" } };
  const local = await db.getFirstAsync<StoredInventory>(
    "SELECT * FROM book_inventory WHERE vault_id=? AND id=? AND kind='adjustment'",
    vault,
    id,
  );
  if (!local) {
    const other = await db.getFirstAsync(
      `SELECT 1 FROM book_inventory WHERE vault_id=? AND id=?
       UNION ALL SELECT 1 FROM book_transactions WHERE vault_id=? AND id=? LIMIT 1`,
      vault,
      id,
      vault,
      id,
    );
    return { state: { state: "unavailable", reason: other ? "not_adjustment" : "missing" } };
  }
  if (local.account_id && local.account_id !== caps.owner && !local.confirmed)
    return { state: { state: "unavailable", reason: "missing" } };
  const original = decodeInventory(local).confirmed;
  if (!original || original.kind !== "adjustment") return { state: { state: "pending" } };
  if (original.undoes_adjustment_id)
    return { state: { state: "is_undo", originalId: original.undoes_adjustment_id } };
  const reversal = await db.getFirstAsync<{ id: string }>(
    `SELECT id FROM book_inventory WHERE vault_id=? AND kind='adjustment'
      AND json_extract(confirmed,'$.undoes_adjustment_id')=?`,
    vault,
    id,
  );
  if (reversal) return { state: { state: "undone", reversalId: reversal.id } };
  if (!session.accountId || !session.jwt)
    return { state: { state: "unavailable", reason: "sign_in_required" } };
  if (!caps.canManageInventory)
    return {
      state: {
        state: "unavailable",
        reason: caps.inventoryRoleCanManage && !hasGold() ? "pro_required" : "forbidden",
      },
    };
  const raw = await getAppMetaInTx(db, receiptKey(vault, session.accountId, id));
  if (raw) {
    const reservation = JSON.parse(raw) as Reservation;
    if (
      reservation.expected_revision === original.revision &&
      transactionUUID.test(reservation.mutation_id)
    )
      return { state: { state: "pending", revision: original.revision }, original, reservation };
  }
  if ((await getAppMetaInTx(db, adjustmentUndoSupportKey(vault))) !== "1")
    return { state: { state: "unavailable", reason: "not_available_yet" }, original };
  return { state: { state: "available", revision: original.revision }, original };
}

export async function readAdjustmentUndoState(
  session: SessionSnapshot,
  vault: string,
  id: string,
): Promise<AdjustmentUndoState> {
  try {
    return await withBookStore(
      session,
      vault,
      "read",
      async (db, caps) => (await inspect(db, session, vault, id, caps)).state,
    );
  } catch (error) {
    return { state: "unavailable", reason: reasonFor(error) };
  }
}

function refusal(error: ResponseError): AdjustmentUndoResult {
  switch (error.code) {
    case "adjustment_already_undone":
      return {
        ok: false,
        reason: "already_undone",
        ...(error.reversalId &&
          transactionUUID.test(error.reversalId) && { reversalId: error.reversalId }),
      };
    case "adjustment_missing":
      return { ok: false, reason: "missing" };
    case "not_adjustment":
      return { ok: false, reason: "not_adjustment" };
    case "is_adjustment_undo":
      return { ok: false, reason: "is_undo" };
    case "negative_stock":
      return { ok: false, reason: "negative_stock" };
    case "product_missing":
      return { ok: false, reason: "product_missing" };
    case "pro_required":
      return { ok: false, reason: "pro_required" };
    case "inventory_conflict":
      return { ok: false, reason: "changed" };
    case "vault_unknown":
      return { ok: false, reason: "unavailable" };
  }
  if (error.status === 404 || error.status === 405)
    return { ok: false, reason: "not_available_yet" };
  if (error.status === 401) return { ok: false, reason: "sign_in_required" };
  if (error.status === 403) return { ok: false, reason: "forbidden" };
  if (error.status === 400) return { ok: false, reason: "changed" };
  return { ok: false, reason: "pending" };
}

/** Persist the request identity before sending. A lost reply never creates a
 * speculative adjustment, and retry uses the same mutation ID. */
export async function undoInventoryAdjustment(
  session: SessionSnapshot,
  vault: string,
  id: string,
  expectedRevision: number,
): Promise<AdjustmentUndoResult> {
  if (!session.accountId || !session.jwt) return { ok: false, reason: "sign_in_required" };
  if (!transactionUUID.test(id) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1)
    return { ok: false, reason: "changed" };
  const key = receiptKey(vault, session.accountId, id);
  let prepared: Prepared;
  try {
    prepared = await withBookStore<Prepared>(session, vault, "write", async (db, caps) => {
      const { state, original, reservation } = await inspect(db, session, vault, id, caps);
      if (state.state === "undone")
        return { result: { ok: false, reason: "already_undone", reversalId: state.reversalId } };
      if (state.state === "is_undo") return { result: { ok: false, reason: "is_undo" } };
      if (state.state === "unavailable" && state.reason !== "not_available_yet")
        return { result: { ok: false, reason: state.reason } };
      if (!original) return { result: { ok: false, reason: "pending" } };
      if (original.revision !== expectedRevision)
        return { result: { ok: false, reason: "changed" } };
      const next = reservation ?? {
        expected_revision: expectedRevision,
        mutation_id: randomUUID(),
      };
      if (!reservation) await setAppMetaInTx(db, key, JSON.stringify(next));
      return { original, reservation: next };
    });
  } catch (error) {
    return { ok: false, reason: reasonFor(error) };
  }
  if ("result" in prepared) return prepared.result;
  const { original, reservation } = prepared;
  let result: AdjustmentUndoResult;
  let clearReceipt = false;
  try {
    const saved = inventoryRecord(await requestAdjustmentUndo(session, vault, id, reservation));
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
      return { ok: false, reason: "pending" };
    await receiveInventory(session, vault, [saved], false, true);
    result = { ok: true, reversalId: saved.id };
    clearReceipt = true;
  } catch (error) {
    result =
      error instanceof ResponseError
        ? refusal(error)
        : { ok: false, reason: error instanceof SessionChangedError ? "changed" : "pending" };
    clearReceipt = error instanceof ResponseError && !result.ok && result.reason !== "pending";
  }
  if (clearReceipt) {
    await withBookStore(session, vault, "write", async (db) => {
      if (!result.ok && result.reason === "not_available_yet")
        await setAppMetaInTx(db, adjustmentUndoSupportKey(vault), "0");
      await db.runAsync(
        "DELETE FROM app_meta WHERE key=? AND value=?",
        key,
        JSON.stringify(reservation),
      );
    }).catch(() => {});
  }
  notifyTransactions(vault);
  return result;
}
