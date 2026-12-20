import { useMemo, useRef } from "react";
import { captureCurrentSession, type SessionSnapshot } from "./auth";
import { getActiveVaultIdSyncMaybe, getAccountIdSync } from "./db-tx";
import { hasGold } from "./pro";
import {
  inventoryView,
  type Product,
  type ProductInput,
  type AdjustmentInput,
  type InventoryRow,
} from "./inventory-model";
import { saveInventory, resolveInventory } from "./inventory-store";
import { notifyTransactions, syncTransactions } from "./transaction-sync";
import { useTransactions } from "./transactions";
import type { MediaDraft } from "./tally-media";

// Read both sets of sources from the same book snapshot. A pending edit
// replaces its acknowledged source locally until sync confirms or refuses it.
export function useInventory() {
  const book = useTransactions(true);
  const { vaultId, inventory, rows, transactionStockMilli } = book;
  const scope = useRef(getAccountIdSync());
  const view = useMemo(
    () => inventoryView(inventory, rows, transactionStockMilli),
    [inventory, rows, transactionStockMilli],
  );
  async function write<T>(commit: (session: SessionSnapshot, vault: string) => Promise<T>) {
    const session = await captureCurrentSession();
    if (
      !book.ready ||
      !vaultId ||
      vaultId !== getActiveVaultIdSyncMaybe() ||
      session.accountId !== scope.current
    )
      throw new Error("Inventory unavailable");
    const saved = await commit(session, vaultId);
    notifyTransactions(vaultId);
    if (session.jwt) void syncTransactions(vaultId).catch(() => {});
    return saved;
  }
  return {
    ...view,
    canAccessTransactions: book.canAccessTransactions,
    vaultId,
    records: inventory,
    ready: book.ready,
    unavailable: book.unavailable,
    failed: book.loadingError || book.syncWarning,
    loadingError: book.loadingError,
    syncWarning: book.syncWarning,
    refreshing: book.refreshing,
    offline: book.offline,
    checking: book.checkingInventory,
    onlineAccount: book.onlineAccount,
    canManage: book.canManageInventory,
    canUse: book.canUseInventory,
    roleCanUse: book.inventoryRoleCanUse,
    roleCanManage: book.inventoryRoleCanManage,
    canCreate: book.canUseInventory && book.canCreate,
    book,
    isCurrent: book.isCurrent,
    refresh: book.refresh,
    saveProduct: (data: ProductInput, original?: Product, photo?: MediaDraft) =>
      write(async (session, vault) => {
        const media = photo ? await import("./tally-media") : undefined;
        const prepared =
          photo && media ? await media.prepareProductPhoto(photo, session, vault) : undefined;
        if (!book.isCurrent() || !hasGold()) throw new Error("Inventory unavailable");
        const id = await saveInventory(
          session,
          vault,
          { ...data, kind: "product" },
          original,
          prepared,
        );
        media?.notifyTallyMedia(vault);
        return id;
      }),
    adjust: (data: AdjustmentInput) =>
      write((session, vault) => saveInventory(session, vault, { ...data, kind: "adjustment" })),
    discard: (row: InventoryRow) =>
      write(async (session, vault) => {
        await resolveInventory(session, vault, row, true);
        if (row.kind === "product") (await import("./tally-media")).notifyTallyMedia(vault);
      }),
    retry: (row: InventoryRow) =>
      write((session, vault) => resolveInventory(session, vault, row, false)),
  };
}
