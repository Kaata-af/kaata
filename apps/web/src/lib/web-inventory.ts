import { getWebSession, isSameWebSession, webRequest, type WebSession } from "./web-auth";
import {
  inventoryDevices,
  inventoryRecord,
  parseTransactionStock,
  transactionUUID,
  type InventoryRecord,
  type InventoryInput,
} from "./mobile-domain";

type Context = { session: WebSession; vaultID: string; signal: AbortSignal };
type Page = {
  records: InventoryRecord[];
  has_more: boolean;
  permissions: string[];
  supports_adjustment_undo?: boolean;
  transaction_stock_milli?: unknown;
  transaction_stock_factors?: unknown;
};
export type InventoryChange = InventoryInput & {
  id: string;
  base_revision: number;
  mutation_id: string;
};
export type TallyStock = Extract<InventoryInput, { kind: "private" | "shared" }> & {
  base_revision: number;
  /** The mutation of the version that the person changed. */
  base_mutation?: string;
};

function route(ctx: Context) {
  if (ctx.signal.aborted || !isSameWebSession(getWebSession(), ctx.session))
    throw new DOMException("Session changed", "AbortError");
  if (!transactionUUID.test(ctx.vaultID)) throw new Error("Invalid book");
  return "/v1/vaults/" + ctx.vaultID + "/inventory";
}

export function inventoryKey(row: Pick<InventoryRecord, "kind" | "id">) {
  return row.kind + ":" + row.id;
}

export async function checkInventoryDevices(ctx: Context) {
  const value = await webRequest<unknown>(route(ctx) + "?unit_check=1", {
    signal: ctx.signal,
    headers: { "X-Kaata-Inventory-Units": "2" },
  });
  route(ctx);
  return inventoryDevices(value);
}
export async function readInventory(ctx: Context, after: number) {
  const rows: InventoryRecord[] = [];
  for (;;) {
    const page = await webRequest<Page>(route(ctx) + "?after=" + after, {
      headers: { "X-Kaata-Inventory-Units": "2" },
      signal: ctx.signal,
    });
    route(ctx);
    if (
      !Array.isArray(page.records) ||
      page.records.length > 250 ||
      typeof page.has_more !== "boolean" ||
      (page.has_more && !page.records.length) ||
      !Array.isArray(page.permissions) ||
      !page.permissions.every((p) => typeof p === "string")
    )
      throw new Error("Invalid inventory page");
    for (const raw of page.records) {
      const row = inventoryRecord(raw);
      if (row.revision <= after) throw new Error("Invalid inventory cursor");
      rows.push(row);
      after = row.revision;
    }
    if (!page.has_more)
      return {
        after,
        rows,
        permissions: page.permissions,
        supportsAdjustmentUndo: page.supports_adjustment_undo === true,
        ...(page.transaction_stock_milli !== undefined && {
          transactionStockMilli: parseTransactionStock(page.transaction_stock_milli),
          transactionStockFactors:
            page.transaction_stock_factors === undefined
              ? {}
              : parseTransactionStock(page.transaction_stock_factors),
        }),
      };
  }
}

export function inventoryChange(
  input: InventoryInput,
  id: string,
  revision: number,
): InventoryChange {
  const { revision: base_revision, ...row } = inventoryRecord(
    {
      ...input,
      id,
      revision,
      mutation_id: crypto.randomUUID(),
    },
    true,
  );
  return { ...row, base_revision };
}

export async function saveInventory(ctx: Context, change: InventoryChange) {
  const { kind, id, ...body } = change;
  const { base_revision, ...values } = body;
  const request = inventoryRecord({ ...values, kind, id, revision: base_revision }, true);
  const raw = await webRequest<InventoryRecord>(
    route(ctx) + "/" + request.kind + "/" + request.id,
    {
      method: "PUT",
      body: JSON.stringify(body),
      headers: { "X-Kaata-Inventory-Units": "2" },
      signal: ctx.signal,
    },
  );
  route(ctx);
  const saved = inventoryRecord(raw);
  if (
    saved.revision <= base_revision ||
    JSON.stringify({ ...saved, revision: base_revision, recorded_at_us: undefined }) !== JSON.stringify(request)
  )
    throw new Error("Unexpected inventory response");
  return saved;
}
