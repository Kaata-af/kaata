import { randomUUID } from "expo-crypto";
import { captureCurrentSession, type SessionSnapshot } from "./auth";
import {
  getActiveVaultIdSyncMaybe,
  getAppMetaInTx,
  isLimitedVault,
  setAppMetaInTx,
  type SQLiteTx,
} from "./db-tx";
import {
  inventoryRecord,
  type StockLine,
  type InventoryRecord,
  type InventoryInput,
  type InventoryRow,
} from "./inventory-model";
import {
  inventorySources,
  admittedInventory,
  type InventorySource as Source,
  assertInventoryOriginal,
  decodeInventory,
  inventoryBase,
  mergeInventory,
  visibleInventory,
  type StoredInventory,
  type InventoryState,
} from "./inventory-state";
import { bookAccess, markBackupChange, withBookStore, type Access } from "./transaction-store";
import { hasGold } from "./pro";
import type { prepareProductPhoto } from "./tally-media";

export type TallyInventory = { stock: StockLine[]; original?: InventoryRow };
type Kind = InventoryRecord["kind"];
const key = (vault: string) => "inventory_cursor:" + vault;
const uuid = () => randomUUID().toLowerCase();

async function find(db: SQLiteTx, vault: string, kind: Kind, id: string) {
  const row = await db.getFirstAsync<StoredInventory>(
    "SELECT * FROM book_inventory WHERE vault_id=? AND kind=? AND id=?",
    vault,
    kind,
    id,
  );
  return row ? decodeInventory(row) : inventoryBase(null);
}

async function put(db: SQLiteTx, vault: string, kind: Kind, id: string, state: InventoryState) {
  const encode = (data: InventoryRecord | null) => (data ? JSON.stringify(data) : null);
  if (!state.confirmed && !state.pending) {
    await db.runAsync(
      "DELETE FROM book_inventory WHERE vault_id=? AND kind=? AND id=?",
      vault,
      kind,
      id,
    );
    return;
  }
  await db.runAsync(
    `INSERT INTO book_inventory(vault_id,kind,id,account_id,confirmed,pending,sending,event_id,problem)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(vault_id,kind,id) DO UPDATE SET account_id=excluded.account_id,
    confirmed=excluded.confirmed,pending=excluded.pending,sending=excluded.sending,event_id=excluded.event_id,problem=excluded.problem,
    prior=CASE WHEN excluded.pending IS NULL THEN '[]' ELSE prior END`,
    vault,
    kind,
    id,
    state.account_id,
    encode(state.confirmed),
    encode(state.pending),
    encode(state.sending),
    state.event_id,
    state.problem,
  );
}

const sourceQuery = inventorySources + " WHERE i.vault_id=?";
// Expanded tally rows fetch just the issuing book's link. Never expose
// purchase cost or cached product details through a shared customer record.
export async function readTallyStock(vault: string, kind: "private" | "shared", id: string) {
  const session = await captureCurrentSession();
  return withBookStore(session, vault, "read", async (db, caps) => {
    if (!caps.canReadInventory) return [];
    const row = await db.getFirstAsync<Source>(
      sourceQuery + " AND i.kind=? AND i.id=?",
      vault,
      kind,
      id,
    );
    if (!row || row.removed) return [];
    const record = visibleInventory(admittedInventory(row), caps.owner);
    if (!record || !("stock" in record) || record.voided || !record.stock.length) return [];
    const products = await db.getAllAsync<StoredInventory>(
      "SELECT * FROM book_inventory WHERE vault_id=? AND kind='product' AND id IN (SELECT value FROM json_each(?))",
      vault,
      JSON.stringify(record.stock.map((item) => item.product_id)),
    );
    const catalog = new Map(
      products.map((product) => [
        product.id,
        visibleInventory(decodeInventory(product), caps.owner),
      ]),
    );
    return record.stock.flatMap(({ product_id, qty_milli }) => {
      const product = catalog.get(product_id);
      return product?.kind === "product"
        ? [{ name: product.name, unit: product.unit, qty_milli }]
        : [];
    });
  });
}

/** Call only under the book lock after checking canReadInventory. */
export async function readInventoryRows(db: SQLiteTx, vault: string, owner: string) {
  const records: InventoryRow[] = [];
  for (const row of await db.getAllAsync<Source>(sourceQuery + " ORDER BY i.rowid DESC", vault)) {
    if (row.removed) continue;
    const current = visibleInventory(admittedInventory(row), owner);
    if (current && !("voided" in current && current.voided)) records.push(current);
  }
  return records;
}

export async function requireProducts(
  db: SQLiteTx,
  vault: string,
  owner: string,
  lines: readonly StockLine[],
  previous: readonly StockLine[] = [],
) {
  for (const line of lines) {
    const product = visibleInventory(await find(db, vault, "product", line.product_id), owner);
    const prior = previous.find((old) => old.product_id === line.product_id);
    if (
      !product ||
      product.kind !== "product" ||
      (product.archived && (!prior || line.qty_milli !== prior.qty_milli)) ||
      ((product.status === "blocked" || product.status === "conflict") && !prior)
    )
      throw new Error("Product unavailable");
  }
}

async function saveInTx(
  db: SQLiteTx,
  vault: string,
  caps: Access,
  input: InventoryInput,
  id: string,
  original?: InventoryRow,
  eventId?: string,
  photo?: Awaited<ReturnType<typeof prepareProductPhoto>>,
) {
  if (!hasGold()) throw new Error("pro_required");
  const state = await find(db, vault, input.kind, id);
  assertInventoryOriginal(state, caps.owner, original);
  const next = inventoryRecord(
    { ...input, id, revision: state.confirmed?.revision ?? 0, mutation_id: uuid() },
    true,
  );
  if (next.kind === "product") {
    if (!caps.canManageInventory) throw new Error("Cannot manage the catalog");
    const old = state.confirmed ?? state.pending;
    if (
      old &&
      (old.kind !== "product" || old.unit !== next.unit || old.opening_milli !== next.opening_milli)
    )
      throw new Error("Cannot change unit or opening stock");
    if (next.sku.trim()) {
      const existing = await db.getAllAsync<StoredInventory>(
        "SELECT * FROM book_inventory WHERE vault_id=? AND kind='product' AND id<>?",
        vault,
        id,
      );
      for (const other of existing) {
        const item = visibleInventory(decodeInventory(other), caps.owner);
        if (
          item?.kind === "product" &&
          item.sku.trim().toLowerCase() === next.sku.trim().toLowerCase()
        )
          throw new Error("Duplicate SKU");
      }
    }
  } else if (next.kind === "adjustment") {
    if (!caps.canManageInventory || original) throw new Error("Cannot adjust");
    await requireProducts(db, vault, caps.owner, [
      { product_id: next.product_id, qty_milli: Math.abs(next.delta_milli), unit_minor: 0 },
    ]);
  } else {
    if (next.voided || (state.confirmed && "voided" in state.confirmed && state.confirmed.voided))
      throw new Error("Linked tally removed");
    await requireProducts(
      db,
      vault,
      caps.owner,
      next.stock,
      original && "stock" in original ? original.stock : [],
    );
    if (eventId && state.pending && !state.problem) {
      await db.runAsync(
        `UPDATE book_inventory SET prior=json_insert(prior,'$[#]',
        json_object('event_id',event_id,'pending',json(pending))) WHERE vault_id=? AND kind='private' AND id=?`,
        vault,
        id,
      );
    }
    if (!next.stock.length && !state.confirmed && !state.sending && !eventId) {
      await put(db, vault, next.kind, id, inventoryBase(null));
      await markBackupChange(db);
      return;
    }
  }
  await put(db, vault, input.kind, id, {
    ...state,
    pending: next,
    account_id: caps.owner,
    problem: null,
    event_id: eventId ?? state.event_id,
  });
  if (next.kind === "product") {
    if (photo) await photo(db, vault, id, next.mutation_id);
    else if (state.pending) {
      // An offline metadata edit can supersede the original create before
      // either revision reaches the server. Keep the photo with the edit.
      await db.runAsync(
        "UPDATE tally_media_outbox SET bill_mutation=? WHERE vault_id=? AND scope='product' AND entry_id=? AND bill_mutation=?",
        next.mutation_id,
        vault,
        id,
        state.pending.mutation_id,
      );
    }
  }
  await markBackupChange(db);
}

export function saveInventory(
  session: SessionSnapshot,
  vault: string,
  data: Extract<InventoryInput, { kind: "product" | "adjustment" }>,
  original?: InventoryRow,
  photo?: Awaited<ReturnType<typeof prepareProductPhoto>>,
) {
  return withBookStore(session, vault, "write", async (db, caps) => {
    const id = original?.id ?? uuid();
    await saveInTx(db, vault, caps, data, id, original, undefined, photo);
    return id;
  });
}

// Must be invoked inside the same SQLite transaction as admission of the
// private event / shared outbox operation. Never queue an independent sale.
export async function saveTallyInventory(
  db: SQLiteTx,
  vault: string,
  session: SessionSnapshot,
  id: string,
  kind: "private" | "shared",
  type: "debt" | "payment",
  day: string,
  edit: TallyInventory,
  amend: boolean,
  eventId?: string,
) {
  const caps = await bookAccess(db, vault, session);
  if (
    getActiveVaultIdSyncMaybe() !== vault ||
    isLimitedVault(vault) ||
    !caps.canUseInventory ||
    (amend ? !caps.canEdit : !caps.canCreate) ||
    (!amend && edit.original)
  )
    throw new Error("Cannot link stock");
  await saveInTx(
    db,
    vault,
    caps,
    {
      kind,
      direction: type === "debt" ? "out" : "in",
      date: day,
      stock: edit.stock,
      voided: false,
    },
    id,
    edit.original,
    eventId,
  );
}

export function resolveInventory(
  session: SessionSnapshot,
  vault: string,
  row: InventoryRow,
  discard: boolean,
) {
  return withBookStore(session, vault, "write", async (db, caps) => {
    if (!caps.canReadInventory) throw new Error("Cannot access inventory");
    const state = await find(db, vault, row.kind, row.id);
    assertInventoryOriginal(state, caps.owner, row);
    if (!state.pending || !state.problem) throw new Error("Inventory changed");
    if (discard) {
      if (!state.confirmed && row.kind === "product") {
        // Do not strand a sale/adjustment referencing a product whose upload failed.
        const referenced = await db.getFirstAsync(
          `SELECT 1 FROM book_transactions WHERE vault_id=? AND instr(coalesce(pending,confirmed),?)>0
          UNION ALL SELECT 1 FROM book_inventory WHERE vault_id=? AND kind<>'product' AND instr(coalesce(pending,confirmed),?)>0 LIMIT 1`,
          vault,
          row.id,
          vault,
          row.id,
        );
        if (referenced) throw new Error("Product still used");
      }
      if (row.kind === "product")
        await db.runAsync(
          "DELETE FROM tally_media_outbox WHERE vault_id=? AND scope='product' AND entry_id=? AND bill_mutation=?",
          vault,
          row.id,
          state.pending.mutation_id,
        );
      await put(db, vault, row.kind, row.id, inventoryBase(state.confirmed));
    } else {
      if (state.pending.revision !== (state.confirmed?.revision ?? 0))
        throw new Error("Conflict requires review");
      if (!canSendInventory(row.kind, !!state.confirmed, caps)) throw new Error("Cannot retry");
      await put(db, vault, row.kind, row.id, { ...state, problem: null, account_id: caps.owner });
    }
    await markBackupChange(db);
  });
}

export function inventoryCursor(session: SessionSnapshot, vault: string) {
  return withBookStore(
    session,
    vault,
    "sync",
    async (db) => Number(await getAppMetaInTx(db, key(vault))) || 0,
  );
}

export async function receiveInventory(
  session: SessionSnapshot,
  vault: string,
  records: InventoryRecord[],
  fromPull: boolean,
) {
  if (!records.length) return;
  let releasePhotos = false;
  await withBookStore(session, vault, "sync", async (db) => {
    for (const r of records) {
      const local = await find(db, vault, r.kind, r.id);
      const merged = mergeInventory(local, r);
      if (merged !== local) await put(db, vault, r.kind, r.id, merged);
      if (r.kind === "product" && local.pending && !merged.pending && merged.confirmed === r) {
        const released = await db.runAsync(
          "UPDATE tally_media_outbox SET bill_mutation=NULL WHERE vault_id=? AND scope='product' AND entry_id=? AND bill_mutation=?",
          vault,
          r.id,
          r.mutation_id,
        );
        if (released.changes) releasePhotos = true;
      }
    }
    if (fromPull)
      await setAppMetaInTx(db, key(vault), String(records[records.length - 1].revision));
    await markBackupChange(db);
  });
  if (releasePhotos) {
    const media = require("./tally-media") as typeof import("./tally-media");
    media.notifyTallyMedia(vault);
    void media.flushTallyMedia().catch(() => {});
  }
}

export function nextInventory(session: SessionSnapshot, vault: string, skip: Set<string>) {
  return withBookStore(session, vault, "sync", async (db, caps) => {
    if (!caps.canUseInventory && !caps.canManageInventory) return null;
    const rows = await db.getAllAsync<Source>(
      sourceQuery +
        ` AND i.pending IS NOT NULL AND i.account_id IN ('',?)
      ORDER BY i.kind='product' DESC,i.rowid`,
      vault,
      caps.owner,
    );
    for (const row of rows) {
      const state = decodeInventory(row);
      if (row.refused) {
        await put(db, vault, row.kind, row.id, admittedInventory(row));
        await markBackupChange(db);
        continue;
      }
      if (row.removed) {
        // A pending local void can be refused. Keep the link until the
        // deletion is confirmed, and hide its contribution in the meantime.
        const final = await db.getFirstAsync(
          row.kind === "private"
            ? "SELECT 1 FROM event_log WHERE vault_id=? AND target_id=? AND event_type='entry_deleted' AND server_acked_at IS NOT NULL AND rejected_at IS NULL"
            : "SELECT 1 FROM tab_entries WHERE id=? AND voided_by_entry_id IS NOT NULL AND local_action_pending=0",
          ...(row.kind === "private" ? [vault, row.id] : [row.id]),
        );
        if (final) await put(db, vault, row.kind, row.id, inventoryBase(null));
        continue;
      }
      if (row.held || row.waiting || state.problem || skip.has(row.kind + ":" + row.id)) continue;
      const request = (state.sending ?? state.pending)!;
      if (!canSendInventory(row.kind, request.revision > 0, caps)) continue;
      // A deliberate unlink before the first upload cancels the movement.
      // Only drop the prior quantity after the financial edit was admitted.
      if ("stock" in request && !request.stock.length && !request.revision) {
        await put(db, vault, row.kind, row.id, inventoryBase(null));
        continue;
      }
      if (!state.sending)
        await put(db, vault, row.kind, row.id, {
          ...state,
          sending: request,
          account_id: caps.owner,
        });
      return request;
    }
    return null;
  });
}

function canSendInventory(kind: Kind, amend: boolean, caps: Access) {
  if (kind === "product" || kind === "adjustment") return caps.canManageInventory;
  return caps.canUseInventory && (amend ? caps.canEdit : caps.canCreate || caps.canEdit);
}

export function rejectInventory(
  session: SessionSnapshot,
  vault: string,
  record: InventoryRecord,
  conflict: boolean,
) {
  return withBookStore(session, vault, "sync", async (db, caps) => {
    const state = await find(db, vault, record.kind, record.id);
    if (state.sending?.mutation_id !== record.mutation_id || state.account_id !== caps.owner)
      return;
    await put(db, vault, record.kind, record.id, {
      ...state,
      sending: null,
      problem: conflict ? "conflict" : "blocked",
    });
  });
}
