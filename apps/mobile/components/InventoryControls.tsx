import type { useInventory } from "../lib/inventory";
import { fromMinorUnits } from "../lib/money";

export type Inventory = ReturnType<typeof useInventory>;
export const priceInput = (minor: number) => (minor ? String(fromMinorUnits(minor)) : "");
