import { useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { queuePendingToast } from "../components/Toast";
import { getLocale } from "./i18n";
import { inventoryCopy } from "./inventory-copy";
import type { useInventory } from "./inventory";
import {
  inventoryPinsKey,
  loadInventoryPins,
  peekInventoryPins,
  setInventoryPin,
} from "./inventory-pins";

const none: ReadonlySet<string> = new Set();
const same = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === b.size && [...a].every((id) => b.has(id));

/** The products this person keeps on top, on this phone. One set for both lists. */
export function useStockPins(
  account: string | null,
  inventory: ReturnType<typeof useInventory> | undefined,
) {
  const key = inventory?.vaultId ? inventoryPinsKey(account, inventory.vaultId) : null;
  const focused = useIsFocused();
  const [pins, setPins] = useState(() => (key ? peekInventoryPins(key) : none));
  const latest = useRef({ inventory, focused });
  latest.current = { inventory, focused };
  const saving = useRef(false);
  useEffect(() => {
    if (!key || !focused) return;
    let live = true;
    void loadInventoryPins(key)
      .then((stored) => live && setPins((old) => (same(old, stored) ? old : stored)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [key, focused]);

  async function toggle(id: string) {
    if (!key || saving.current) return;
    const pin = !pins.has(id);
    // The answer must not land in another kaata, or pin what was removed meanwhile.
    const current = () => {
      const now = latest.current;
      const product = now.inventory?.products.find((row) => row.id === id);
      return (
        now.focused &&
        now.inventory?.isCurrent() === true &&
        !!product &&
        (!pin || !product.archived)
      );
    };
    saving.current = true;
    try {
      const next = await setInventoryPin(key, id, pin, current);
      if (next && latest.current.inventory?.isCurrent()) setPins(next);
    } catch {
      if (current()) queuePendingToast(inventoryCopy[getLocale()].pinFailed, "error");
    } finally {
      saving.current = false;
    }
  }
  return { pins, toggle: key ? toggle : undefined };
}
