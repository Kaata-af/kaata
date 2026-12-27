// What is still said and done about a product after its page was left: Undo in the
// message that it is off the list, and what became of undoing a stock change.
import { queuePendingToast } from "../components/Toast";
import type { UndoOutcome } from "../components/StockLine";
import { captureCurrentSession } from "./auth";
import { getAccountIdSync, getActiveVaultIdSyncMaybe } from "./db-tx";
import { bidiIsolate } from "./direction";
import { editText } from "./edit-text";
import { getLocale } from "./i18n";
import { inventoryCopy } from "./inventory-copy";
import { relistProduct } from "./inventory-store";
import { notifyTransactions, syncTransactions } from "./transaction-sync";

/** The account and the kaata that are open now, to ask later whether they still are. */
function here(vault: string): () => boolean {
  const account = getAccountIdSync();
  return () => getAccountIdSync() === account && getActiveVaultIdSyncMaybe() === vault;
}

/** Puts it back into the list. False where that is not possible any more. */
export function bringProductBack(vault: string, id: string): () => Promise<boolean> {
  const account = getAccountIdSync();
  const open = here(vault);
  return async () => {
    const session = await captureCurrentSession();
    if (session.accountId !== account || !open()) return false;
    if (!(await relistProduct(session, vault, id))) return false;
    notifyTransactions(vault);
    if (session.jwt) void syncTransactions(vault).catch(() => {});
    return true;
  };
}

/** For the moment the answer comes: the line that would say it is gone with its page. */
export function sayStockUndo(vault: string, product: string): (outcome: UndoOutcome) => void {
  const open = here(vault);
  return (outcome) => {
    // Never the name of a product in another account or another kaata.
    if (!open()) return;
    const copy = inventoryCopy[getLocale()];
    const done = outcome === "done";
    const said = done
      ? copy.changeUndone
      : outcome === "negative_stock"
        ? editText("undoAdjustShort")
        : outcome === "pending"
          ? editText("undoAdjustLater")
          : copy.changeNotUndone;
    queuePendingToast(`${bidiIsolate(product)}: ${said}`, done ? "success" : "error");
  };
}
