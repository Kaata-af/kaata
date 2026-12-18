import type { WebRole } from "./web-ledger";

export const inventoryGrants = ["hidden", "view", "use", "manage"] as const;
export type InventoryGrant = (typeof inventoryGrants)[number];
export type InventorySeat = InventoryGrant | "legacy";

export function inventoryGrantsForRole(role: WebRole): readonly InventoryGrant[] {
  if (role === "viewer") return ["hidden", "view"];
  if (role === "clerk") return ["hidden", "view", "use"];
  return inventoryGrants;
}

export function inventorySeatAccess(seat: InventorySeat | undefined, gold: boolean) {
  switch (seat ?? "legacy") {
    case "hidden":
      return { read: false, use: false, manage: false };
    case "view":
      return { read: true, use: false, manage: false };
    case "use":
      return { read: true, use: gold, manage: false };
    case "manage":
      return { read: true, use: gold, manage: gold };
    case "legacy":
      return { read: gold, use: gold, manage: gold };
    default:
      return { read: false, use: false, manage: false };
  }
}
