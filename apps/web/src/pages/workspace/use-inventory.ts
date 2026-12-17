import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { getWebSession, isSameWebSession, WebApiError } from "../../lib/web-auth";
import { inventoryView, type InventoryRecord } from "../../lib/mobile-domain";
import type { WebRole } from "../../lib/web-ledger";
import { mergeTransactions, readTransactions, type Transaction } from "../../lib/web-transactions";
import { mergeInventory, readInventory } from "../../lib/web-inventory";
import { refreshWebProDisplays, WebProAccess } from "./WebPro";

export const InventoryTransactionAccess = createContext<WebRole | null>(null);

type Data = {
  inventory: ReadonlyMap<string, InventoryRecord>;
  transactions: ReadonlyMap<string, Transaction>;
  transactionStockMilli?: Record<string, number>;
  transactionAccess: WebRole | null;
  permissions: string[];
  vaultID: string;
};

// Only fetch the transaction feed with an explicit grant. Otherwise the
// inventory endpoint supplies net stock offsets without transaction details.
export function useInventory(vaultID: string, enabled: boolean, refreshVersion = 0) {
  const gold = useContext(WebProAccess) === "active";
  const active = gold && enabled;
  const transactionAccess = useContext(InventoryTransactionAccess);
  const session = useRef(getWebSession()).current;
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const request = useRef<() => void>(() => {});
  useEffect(() => {
    setData(null);
    setFailed(false);
    if (!active || !session || !vaultID) return;
    const controller = new AbortController();
    const { signal } = controller;
    const ctx = { session, vaultID, signal };
    let inventoryCursor = 0,
      transactionCursor = 0;
    let running = false,
      deferred = false;
    async function load() {
      if (running) {
        deferred = true;
        return;
      }
      running = true;
      try {
        const [inventory, transactions] = await Promise.all([
          readInventory(ctx, inventoryCursor),
          transactionAccess
            ? readTransactions(ctx, transactionCursor, transactionAccess === "owner")
            : null,
        ]);
        if (signal.aborted || !isSameWebSession(getWebSession(), session)) return;
        if (!transactions && !inventory.transactionStockMilli)
          throw new Error("Missing inventory totals");
        inventoryCursor = inventory.after;
        const history = inventory.transactionStockMilli ? null : transactions;
        transactionCursor = history?.after ?? 0;
        setData((previous) => ({
          inventory: mergeInventory(previous?.inventory ?? new Map(), inventory.rows),
          transactions: history
            ? mergeTransactions(previous?.transactions ?? new Map(), history.rows)
            : new Map(),
          transactionStockMilli: inventory.transactionStockMilli,
          transactionAccess,
          permissions: inventory.permissions,
          vaultID,
        }));
        setFailed(false);
      } catch (cause) {
        if (signal.aborted) return;
        if (cause instanceof WebApiError && [401, 403, 404, 410].includes(cause.status)) {
          if (cause.code === "pro_required") refreshWebProDisplays();
          setData(null);
          inventoryCursor = transactionCursor = 0;
        }
        setFailed(true);
      } finally {
        running = false;
        if (deferred && !signal.aborted) {
          deferred = false;
          void load();
        }
      }
    }
    request.current = () => void load();
    return () => {
      request.current = () => {};
      controller.abort();
    };
  }, [session, vaultID, active, transactionAccess]);
  useEffect(() => request.current(), [refreshVersion, active, vaultID, transactionAccess]);
  const current =
    active &&
    data?.vaultID === vaultID &&
    data.transactionAccess === transactionAccess &&
    isSameWebSession(getWebSession(), session)
      ? data
      : null;
  const view = useMemo(
    () =>
      current
        ? inventoryView(
            Array.from(current.inventory.values(), (record) => ({
              ...record,
              status: "saved" as const,
            })),
            [...current.transactions.values()],
            current.transactionStockMilli,
          )
        : null,
    [current],
  );
  function apply(record: InventoryRecord) {
    setData((old) =>
      old?.vaultID === vaultID
        ? { ...old, inventory: mergeInventory(old.inventory, [record]) }
        : old,
    );
  }
  return {
    gold,
    view,
    records: current?.inventory,
    permissions: current?.permissions ?? [],
    failed,
    session,
    apply,
    refresh: () => request.current(),
  };
}
