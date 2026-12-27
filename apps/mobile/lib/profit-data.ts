import type { SQLiteTx } from "./db-tx";
import type { StockLine } from "./inventory-model";
import type { ProfitRow } from "./profit";
import type { CostCatalog } from "./sale-cost";
import { transactionDay } from "./transaction-date";

export type Commission = ProfitRow & { date: string };

/** Today's cost prices, for sales that did not keep what their goods cost.
 * Null when this person may not see what goods cost. */
export async function readSaleCosts(
  db: SQLiteTx,
  vault: string,
  caps: {
    owner: string;
    isOwner: boolean;
    canReadInventory: boolean;
    canReadSaleCosts?: boolean;
  },
  sales: Iterable<{
    kind: ProfitRow["kind"];
    deleted: boolean;
    stock?: readonly StockLine[];
  } | null>,
): Promise<CostCatalog | null> {
  if (caps.canReadSaleCosts === false || !(caps.isOwner || caps.canReadInventory)) return null;
  const costs = new Map<string, { currency: string; cost_minor: number }>();
  let needed = false;
  for (const row of sales)
    needed ||=
      row?.kind === "sale" &&
      !row.deleted &&
      !!row.stock?.some((line) => line.unit_cost_minor === undefined);
  if (!needed || !caps.canReadInventory) return costs;
  const { readInventoryRows } = require("./inventory-store") as typeof import("./inventory-store");
  for (const row of await readInventoryRows(db, vault, caps.owner))
    if (row.kind === "product" && row.status !== "blocked" && row.status !== "conflict")
      costs.set(row.id, row);
  return costs;
}

/** What the hawalas on this phone earned, those that wait to be sent included. */
export async function readCommissions(db: SQLiteTx, vault: string): Promise<Commission[]> {
  const rows = await db.getAllAsync<{ id: string; currency: string; at: number; amount: number }>(
    `SELECT id, json_extract(record,'$.currency') AS currency,
        json_extract(record,'$.occurred_at_ms') AS at,
        json_extract(record,'$.commission_minor') AS amount
      FROM hawala_journal WHERE vault_id=? AND json_extract(record,'$.commission_minor')>0
        AND COALESCE(json_extract(record,'$.cancelled'),0)=0
     UNION ALL
     SELECT id, json_extract(input,'$.currency'), json_extract(input,'$.occurred_at_ms'),
        json_extract(input,'$.commission_minor')
      FROM hawala_outbox WHERE vault_id=? AND json_extract(input,'$.commission_minor')>0
        AND status<>'refused' AND NOT deferred`,
    vault,
    vault,
  );
  return rows.map(({ id, currency, at, amount }) => ({
    kind: "income",
    hawalaId: id,
    currency,
    amount_minor: amount,
    date: transactionDay(at),
  }));
}
