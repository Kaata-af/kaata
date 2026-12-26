import { useMemo } from "react";
import type { CostCatalog, InventoryRecord } from "../../lib/mobile-domain";
import type { WebSession } from "../../lib/web-auth";
import { useFeed } from "./use-feed";

type Product = Extract<InventoryRecord, { kind: "product" }>;

// Older sales have no cost of their own. Look up today's catalog for those,
// and only while one of them is part of the figures on the page. Without it the
// sales still show, and only their profit waits for the next refresh.
export function useCatalogCosts(place: {
  session: WebSession;
  vaultID: string;
  active: boolean;
  online: boolean;
  isOwner: boolean;
  refreshVersion: number;
}): CostCatalog | null {
  const { rows } = useFeed("stock", place);
  return useMemo(() => {
    if (!rows) return null;
    const products = new Map<string, Product>();
    for (const row of rows.values()) if (row.kind === "product") products.set(row.id, row);
    return products;
  }, [rows]);
}
