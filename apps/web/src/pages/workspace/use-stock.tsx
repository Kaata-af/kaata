import { useContext } from "react";
import { useBrowserIdSet } from "../../lib/use-browser-id-set";
import type { WebLedger } from "../../lib/web-ledger";
import { bookToolAccess } from "../../lib/web-transactions";
import { limitedWebBook } from "../../lib/web-visibility";
import { ProductPhoto, useProductPhotos } from "./ProductPhoto";
import { UnsentRows, useOutbox } from "./UnsentWork";
import { InventoryTransactionAccess, useInventory } from "./use-inventory";

type Place = { ledger: WebLedger; refreshVersion: number; online: boolean };

/** The stock of one kaata and what this person may do with it, for every page of the new
 *  Inventory. */
export function useStock({
  ledger,
  refreshVersion,
  online,
  canWrite,
}: Place & { canWrite: boolean }) {
  const vaultID = ledger.vault_id;
  const allowed = ledger.archived_at_ms == null && !limitedWebBook(ledger);
  // This browser can keep changes until the server gets them.
  const connected = useOutbox().enabled || online;
  const inventory = useInventory(vaultID, allowed && connected, online, refreshVersion);
  const visible = allowed && inventory.access.read;
  const pinScope = visible ? inventory.session : null;
  const { ids: pins, setIncluded: setPinned } = useBrowserIdSet(
    pinScope ? `kaata_inventory_pins:${pinScope.account_id}:${vaultID}` : null,
  );
  const hasBook = !!useContext(InventoryTransactionAccess);
  const sales = bookToolAccess(ledger, inventory.permissions, hasBook);
  const writable = canWrite && connected && !inventory.failed;
  return {
    inventory,
    visible,
    pinScope,
    pins,
    setPinned,
    sales,
    canManage: inventory.canManage && writable,
    /** A sale can also be an amount alone. That needs no stock. */
    canBill: sales.create && canWrite && connected,
    canTrade: sales.create && inventory.canUse && writable,
    locked: { manage: inventory.manageRequiresGold, trade: inventory.useRequiresGold },
  };
}

/** The pictures of these products. One that waits to be sent has none on the server. */
export function useStockPhotos(
  { inventory, visible }: Pick<ReturnType<typeof useStock>, "inventory" | "visible">,
  { ledger, refreshVersion, online }: Place,
  ids: readonly string[],
) {
  const { session, view } = inventory;
  const unsent = useContext(UnsentRows);
  const photos = useProductPhotos(
    ledger.vault_id,
    visible && online && view ? session : null,
    ids.filter((id) => !unsent.has(id)),
    refreshVersion,
  );
  const photo = (id: string, large = false) =>
    session && (
      <ProductPhoto
        thumbnail={!large}
        vaultID={ledger.vault_id}
        session={session}
        item={photos.rows?.get(id)?.items[0]}
      />
    );
  return { photos, photo };
}
