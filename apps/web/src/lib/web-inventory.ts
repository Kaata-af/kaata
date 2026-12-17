import { getWebSession, isSameWebSession, webRequest, type WebSession } from "./web-auth";
import {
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
  transaction_stock_milli?: unknown;
};
export type InventoryChange = InventoryInput & {
  id: string;
  base_revision: number;
  mutation_id: string;
};
export type TallyStock = Extract<InventoryInput, { kind: "private" | "shared" }> & {
  base_revision: number;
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

export function mergeInventory(
  current: ReadonlyMap<string, InventoryRecord>,
  changes: InventoryRecord[],
) {
  const next = new Map(current);
  for (const row of changes) {
    const key = inventoryKey(row);
    if ((next.get(key)?.revision ?? 0) < row.revision) next.set(key, row);
  }
  return next;
}

export async function readInventory(ctx: Context, after: number) {
  const rows: InventoryRecord[] = [];
  for (;;) {
    const page = await webRequest<Page>(route(ctx) + "?after=" + after, { signal: ctx.signal });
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
        ...(page.transaction_stock_milli !== undefined && {
          transactionStockMilli: parseTransactionStock(page.transaction_stock_milli),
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
      signal: ctx.signal,
    },
  );
  route(ctx);
  const saved = inventoryRecord(raw);
  if (
    saved.revision <= base_revision ||
    JSON.stringify({ ...saved, revision: base_revision }) !== JSON.stringify(request)
  )
    throw new Error("Unexpected inventory response");
  return saved;
}
