import { useMemo } from "react";
import { catalogCosts, type CostCatalog } from "../../lib/mobile-domain";
import type { Transaction } from "../../lib/web-transactions";
import type { WebSession } from "../../lib/web-auth";
import { useFeed } from "./use-feed";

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
}, transactions: ReadonlyMap<string, Transaction>): CostCatalog | null {
  const { rows } = useFeed("stock", place);
  return useMemo(
    () => rows ? catalogCosts(rows.values(), transactions.values()) : null,
    [rows, transactions],
  );
}
