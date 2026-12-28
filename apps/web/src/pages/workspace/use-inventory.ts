import { createContext, useCallback, useContext, useMemo, useRef } from "react";
import { getWebSession, isSameWebSession, WebApiError } from "../../lib/web-auth";
import { stockInCurrentUnits, inventoryView, type InventoryRecord } from "../../lib/mobile-domain";
import type { WebRole } from "../../lib/web-ledger";
import type { Transaction } from "../../lib/web-transactions";
import { inventorySeatAccess, type InventorySeat } from "../../lib/web-inventory-access";
import { useFeed } from "./use-feed";
import { refreshWebProDisplays, WebProAccess } from "./WebPro";

export const InventoryTransactionAccess = createContext<WebRole | null>(null);
export const InventoryBookSeat = createContext<InventorySeat>("legacy");
export const InventoryModuleVisible = createContext(true);

const NO_PERMISSIONS: string[] = [];
const NO_SALES: ReadonlyMap<string, Transaction> = new Map();

// Only fetch the transaction feed with an explicit grant. Otherwise the
// inventory endpoint supplies net stock offsets without transaction details.
export function useInventory(vaultID: string, enabled: boolean, online = true, refreshVersion = 0) {
  const plan = useContext(WebProAccess);
  const seat = useContext(InventoryBookSeat);
  const access = inventorySeatAccess(seat, plan === "active");
  const active = access.read && enabled;
  const transactionAccess = useContext(InventoryTransactionAccess);
  const session = useRef(getWebSession()).current;
  const place = {
    vaultID,
    session,
    online,
    isOwner: transactionAccess === "owner",
    refreshVersion,
    onRefused: (cause: unknown) => {
      if (cause instanceof WebApiError && cause.code === "pro_required") refreshWebProDisplays();
    },
  };
  const stock = useFeed("stock", { ...place, active });
  const sales = useFeed("sales", { ...place, active: active && transactionAccess !== null });
  const about = isSameWebSession(getWebSession(), session) ? stock.about : null;
  const totals = about?.transactionStockMilli;
  const permissions = about?.permissions ?? NO_PERMISSIONS;
  const denied = seat !== "legacy" && !!about && !permissions.includes("inventory.read");
  // A stock without its sales would show goods that are gone.
  const ready = !!about && !denied && (!!totals || !!sales.rows);
  const records = ready ? (stock.rows ?? undefined) : undefined;
  const transactions = ready && !totals ? (sales.rows ?? undefined) : undefined;
  const view = useMemo(
    () =>
      records
        ? inventoryView(
            Array.from(records.values(), (record) => ({ ...record, status: "saved" as const })),
            [...(transactions ?? NO_SALES).values()],
            stockInCurrentUnits(records.values(), totals, about?.transactionStockFactors),
          )
        : null,
    [records, transactions, totals, about?.transactionStockFactors],
  );
  const accessDenied =
    denied || (stock.cause instanceof WebApiError && stock.cause.code === "inventory_forbidden");
  const apply = useCallback((record: InventoryRecord) => stock.merge([record]), [stock.merge]);
  const refresh = useCallback(() => {
    stock.reload();
    sales.reload();
  }, [stock.reload, sales.reload]);
  return {
    access,
    manageRequiresGold: plan === "free" && inventorySeatAccess(seat, true).manage,
    useRequiresGold: plan === "free" && inventorySeatAccess(seat, true).use,
    /** Whether this person has Gold isn't known yet, and selling depends on it. */
    goldLoading: plan === "loading" && inventorySeatAccess(seat, true).use,
    /** It could not be found out. */
    goldUnknown: plan === "unavailable" && inventorySeatAccess(seat, true).use,
    view,
    records,
    supportsAdjustmentUndo: !!about?.supportsAdjustmentUndo,
    // Only when this seat can read them. An empty book is not the same thing.
    transactions,
    permissions: ready ? permissions : NO_PERMISSIONS,
    canUse:
      access.use &&
      ready &&
      (permissions.includes("inventory.use") ||
        (seat === "legacy" &&
          !permissions.includes("inventory.read") &&
          (permissions.includes("entry.create") || permissions.includes("entry.amend")))),
    canManage:
      access.manage &&
      ready &&
      (permissions.includes("inventory.manage") ||
        (seat === "legacy" &&
          !permissions.includes("inventory.read") &&
          permissions.includes("entry.amend"))),
    failed: accessDenied || stock.failed || (!totals && sales.failed),
    accessDenied,
    /** Offline, and this browser never had the stock. */
    missing: stock.missing || (!totals && sales.missing),
    session,
    apply,
    applySales: sales.merge,
    refresh,
  };
}
