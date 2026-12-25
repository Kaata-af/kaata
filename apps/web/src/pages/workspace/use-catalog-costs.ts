import { useEffect, useRef, useState } from "react";
import type { CostCatalog } from "../../lib/mobile-domain";
import type { WebSession } from "../../lib/web-auth";
import { readInventory } from "../../lib/web-inventory";

// Older sales have no cost of their own. Look up today's catalog for those,
// and only while one of them is part of the figures on the page.
export function useCatalogCosts(
  session: WebSession,
  vaultID: string,
  needed: boolean,
  refreshVersion: number,
) {
  const [costs, setCosts] = useState<CostCatalog | null>(null);
  const cursor = useRef(0);
  useEffect(() => {
    if (!needed) return;
    const controller = new AbortController();
    void readInventory({ session, vaultID, signal: controller.signal }, cursor.current).then(
      ({ after, rows }) => {
        if (controller.signal.aborted) return;
        cursor.current = after;
        setCosts((old) => {
          const next = new Map(old);
          for (const row of rows) if (row.kind === "product") next.set(row.id, row);
          return next;
        });
      },
      () => {
        // The sales still show. Only their profit waits for the next refresh.
      },
    );
    return () => controller.abort();
  }, [session, vaultID, needed, refreshVersion]);
  return costs;
}
