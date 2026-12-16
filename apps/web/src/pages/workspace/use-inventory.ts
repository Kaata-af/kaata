import { useEffect, useMemo, useRef, useState } from "react";
import { getWebSession, isSameWebSession, WebApiError } from "../../lib/web-auth";
import { inventoryView, type InventoryRecord } from "../../lib/mobile-domain";
import { mergeTransactions, readTransactions, type Transaction } from "../../lib/web-transactions";
import { mergeInventory, readInventory } from "../../lib/web-inventory";

type Data = {
  inventory: ReadonlyMap<string, InventoryRecord>;
  transactions: ReadonlyMap<string, Transaction>;
  permissions: string[];
  vaultID: string;
};

// A complete snapshot needs both feeds. Publish neither cursor until both
// downloads succeed. Scope the snapshot to one mounted book and session.
export function useInventory(vaultID: string, active: boolean, refreshVersion = 0) {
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
          readTransactions(ctx, transactionCursor),
        ]);
        if (signal.aborted || !isSameWebSession(getWebSession(), session)) return;
        inventoryCursor = inventory.after;
        transactionCursor = transactions.after;
        setData((previous) => ({
          inventory: mergeInventory(previous?.inventory ?? new Map(), inventory.rows),
          transactions: mergeTransactions(previous?.transactions ?? new Map(), transactions.rows),
          permissions: inventory.permissions,
          vaultID,
        }));
        setFailed(false);
      } catch (cause) {
        if (signal.aborted) return;
        if (cause instanceof WebApiError && [401, 403, 404, 410].includes(cause.status)) {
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
  }, [session, vaultID, active]);
  useEffect(() => request.current(), [refreshVersion, active, vaultID]);
  const current =
    active && data?.vaultID === vaultID && isSameWebSession(getWebSession(), session) ? data : null;
  const view = useMemo(
    () =>
      current
        ? inventoryView(
            Array.from(current.inventory.values(), (record) => ({
              ...record,
              status: "saved" as const,
            })),
            [...current.transactions.values()],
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
    view,
    records: current?.inventory,
    permissions: current?.permissions ?? [],
    failed,
    session,
    apply,
    refresh: () => request.current(),
  };
}
