// One preference across this person's books. It never changes a book's
// membership, inventory entitlement, or transaction permissions.
export const KAATA_USE_KEY = "kaata_use";
export const KAATA_USES = ["personal", "hawala", "inventory"] as const;
export type KaataUse = (typeof KAATA_USES)[number];

// Existing installations already have Inventory in the middle of the dock.
export function parseKaataUse(value: string | null): KaataUse {
  return KAATA_USES.find((choice) => choice === value) ?? "inventory";
}
