import {
  originalFactor,
  readSizeFields,
  stockKey,
  validateSizeChange,
  type SizeUse,
} from "./inventory-units";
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
  InventoryChangedError,
  inventoryBase,
  mergeInventory,
  visibleInventory,
  type StoredInventory,
  type InventoryState,
} from "./inventory-state";
import { bookAccess, markBackupChange, withBookStore, type Access } from "./transaction-store";
import { hasGold } from "./pro";
import type { prepareProductPhoto } from "./tally-media";
import { hasPendingEntryMove, PendingEntryMoveError } from "./entry-move-pair";

export type TallyInventory = { stock: StockLine[]; original?: InventoryRow };
type Kind = InventoryRecord["kind"];
const key = (vault: string) => "inventory_cursor:" + vault;
export const adjustmentUndoSupportKey = (vault: string) => "inventory_adjustment_undo:" + vault;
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
    return record.stock.flatMap(({ product_id, qty_milli, size }) => {
      const product = catalog.get(product_id);
      return product?.kind === "product"
        ? [{ name: product.name, unit: size ?? product.unit, qty_milli }]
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
  const seen = new Set<string>();
  for (const line of lines) {
    const product = visibleInventory(await find(db, vault, "product", line.product_id), owner);
    const prior = previous.find((old) => stockKey(old) === stockKey(line));
    if (
      !product ||
      product.kind !== "product" ||
      (line.size_id
        ? !product.sizes?.some(
            (s) =>
              s.id === line.size_id &&
              s.factor === line.size_factor &&
              (!s.retired || (prior && line.qty_milli === prior.qty_milli)),
          )
        : product.sizes && (line.qty_milli * originalFactor(product)) % 1000 !== 0) ||
      (line.cost_factor !== undefined && line.cost_factor !== originalFactor(product)) ||
      (product.archived && (!prior || line.qty_milli !== prior.qty_milli)) ||
      ((product.status === "blocked" || product.status === "conflict") && !prior)
    )
      throw new Error("Product unavailable");
    const key =
      line.product_id +
      (line.size_id ?? product.sizes?.find((s) => !s.retired && s.name === product.unit)?.id ?? "");
    if (seen.has(key)) throw new Error("Repeated product size");
    seen.add(key);
  }
}

// Check accepted and unsent movements, even a pending edit that hides a
// prior sale. This query only runs when a product conversion changes.
async function sizeUses(db: SQLiteTx, vault: string, id: string) {
  return db.getAllAsync<SizeUse>(
    `WITH records AS (
      SELECT confirmed AS data FROM book_inventory WHERE vault_id=? AND kind<>'product'
      UNION ALL SELECT pending FROM book_inventory WHERE vault_id=? AND kind<>'product'
      UNION ALL SELECT sending FROM book_inventory WHERE vault_id=? AND kind<>'product'
      UNION ALL SELECT confirmed FROM book_transactions WHERE vault_id=?
      UNION ALL SELECT pending FROM book_transactions WHERE vault_id=?
      UNION ALL SELECT sending FROM book_transactions WHERE vault_id=?
    ), lines AS (
      SELECT data AS line FROM records WHERE json_extract(data,'$.kind')='adjustment'
      UNION ALL SELECT l.value FROM records r JOIN json_each(r.data,'$.stock') l
    )
    SELECT DISTINCT json_extract(line,'$.size_id') AS size_id,
      COALESCE(json_extract(line,'$.qty_milli'),json_extract(line,'$.delta_milli')) AS milli
    FROM lines WHERE json_extract(line,'$.product_id')=?`,
    vault,
    vault,
    vault,
    vault,
    vault,
    vault,
    id,
  );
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
  replacement?: { mutationId: string; previous: readonly StockLine[] },
) {
  if (!hasGold()) throw new Error("pro_required");
  const state = await find(db, vault, input.kind, id);
  assertInventoryOriginal(state, caps.owner, original);
  const next = inventoryRecord(
    { ...input, id, revision: state.confirmed?.revision ?? 0, mutation_id: replacement?.mutationId ?? uuid() },
    true,
  );
  if (next.kind === "product") {
    if (!caps.canManageInventory) throw new Error("Cannot manage the catalog");
    const old = state.pending ?? state.confirmed;
    if (
      old &&
      (old.kind !== "product" ||
        old.unit !== next.unit ||
        (old.sizes && !next.sizes) ||
        old.opening_milli !== next.opening_milli)
    )
      throw new Error("Cannot change unit or opening stock");
    if (next.sizes && (!old || old.kind === "product")) {
      const changed =
        old &&
        (!old.sizes ||
          originalFactor(old) !== originalFactor(next) ||
          old.sizes.find((s) => !s.retired && s.name === old.unit)?.id !==
            next.sizes.find((s) => !s.retired && s.name === next.unit)?.id ||
          old.sizes.some((s) => !next.sizes!.some((n) => n.id === s.id && n.factor === s.factor)));
      if (!validateSizeChange(old ?? undefined, next, changed ? await sizeUses(db, vault, id) : []))
        throw new Error("Cannot change a size used in stock history");
    }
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
      {
        ...readSizeFields(next, next.delta_milli),
        product_id: next.product_id,
        qty_milli: Math.abs(next.delta_milli),
        unit_minor: 0,
      },
    ]);
  } else {
    if (next.voided || (state.confirmed && "voided" in state.confirmed && state.confirmed.voided))
      throw new Error("Linked tally removed");
    await requireProducts(
      db,
      vault,
      caps.owner,
      next.stock,
      replacement?.previous ?? (original && "stock" in original ? original.stock : []),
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

/** Takes back that a product left the list, and nothing else. What another phone
 *  changed on it meanwhile stays. False where there is no such product any more. */
export async function relistProduct(session: SessionSnapshot, vault: string, id: string) {
  let photos = false;
  const back = await withBookStore(session, vault, "write", async (db, caps) => {
    const state = await find(db, vault, "product", id);
    const product = caps.canReadInventory ? visibleInventory(state, caps.owner) : null;
    if (product?.kind !== "product") return false;
    if (!product.archived) return true;
    const { confirmed, pending, sending } = state;
    // The local copy is from before the other phone's change, or was not accepted.
    const server = product.server?.kind === "product" ? product.server : null;
    const listed = (record: InventoryRecord) =>
      JSON.stringify({ ...record, archived: false, mutation_id: "", revision: 0 });
    const onlyRemoved =
      !!pending && !sending && !!confirmed && listed(pending) === listed(confirmed);
    if (pending && confirmed?.kind === "product" && !confirmed.archived && (server || onlyRemoved)) {
      // The server still has it in the list, so nothing has to be sent.
      await put(db, vault, "product", id, inventoryBase(confirmed));
      photos = await releaseProductPhotos(db, vault, id, pending.mutation_id);
      await markBackupChange(db);
    } else await saveInTx(db, vault, caps, { ...(server ?? product), archived: false }, id, product);
    return true;
  });
  if (photos) sendProductPhotos(vault);
  return back;
}

/** A photo waits for the revision it was chosen with. That one is on the server now, or
 *  is not needed any more. */
async function releaseProductPhotos(db: SQLiteTx, vault: string, id: string, mutation: string) {
  const released = await db.runAsync(
    "UPDATE tally_media_outbox SET bill_mutation=NULL WHERE vault_id=? AND scope='product' AND entry_id=? AND bill_mutation=?",
    vault,
    id,
    mutation,
  );
  return released.changes > 0;
}

function sendProductPhotos(vault: string) {
  const media = require("./tally-media") as typeof import("./tally-media");
  media.notifyTallyMedia(vault);
  void media.flushTallyMedia().catch(() => {});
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
  if (amend && kind === "private" && await hasPendingEntryMove(db, vault, id)) throw new PendingEntryMoveError();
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

export async function readRecordAgainStock(db: SQLiteTx, vault: string, session: SessionSnapshot, id: string) {
  const caps = await bookAccess(db, vault, session);
  const state = await find(db, vault, "private", id);
  const row = visibleInventory(state, caps.owner);
  if (row?.kind !== "private" || row.voided) return { stock: [], ids: [] };
  if (!caps.canUseInventory || row.status === "blocked" || row.status === "conflict") throw new Error("Cannot copy stock");
  const ids = [...new Set([row.mutation_id, state.confirmed?.mutation_id].filter((value): value is string => !!value))];
  return { stock: row.stock, ids };
}

export async function saveRecordAgainStock(
  db: SQLiteTx, vault: string, session: SessionSnapshot, id: string, eventId: string,
  link: { direction: "in" | "out"; date: string; stock: StockLine[]; voided: false }, previous: StockLine[],
) {
  const caps = await bookAccess(db, vault, session);
  if (!caps.canCreate || !caps.canUseInventory) throw new Error("Cannot copy stock");
  await saveInTx(db, vault, caps, { ...link, kind: "private" }, id, undefined, eventId, undefined,
    { mutationId: eventId, previous });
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
    if (!state.pending || !state.problem) throw new InventoryChangedError();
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

export function hasInventorySizes(session: SessionSnapshot, vault: string) {
  return withBookStore(session, vault, "read", async (db, caps) => {
    if (!caps.canReadInventory) throw new Error("Inventory unavailable");
    return !!(await db.getFirstAsync(
      `SELECT 1 FROM book_inventory WHERE vault_id=? AND kind='product'
        AND json_type(confirmed,'$.sizes')='array' LIMIT 1`,
      vault,
    ));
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

// The supported replay also fills in times omitted by older inventory clients.
const adjustmentUndoRefreshKey = (vault: string) => "inventory_undo_refresh_v2:" + vault;

/** null means a complete supported read, zero means start from the beginning. */
export function inventoryUndoRefreshCursor(session: SessionSnapshot, vault: string): Promise<number | null> {
  return withBookStore(session, vault, "sync", async (db) => {
    const saved = await getAppMetaInTx(db, adjustmentUndoRefreshKey(vault));
    return saved === "complete" ? null : Number(saved) || 0;
  });
}

export async function receiveInventory(
  session: SessionSnapshot,
  vault: string,
  records: InventoryRecord[],
  fromPull: boolean,
  supportsAdjustmentUndo?: boolean,
  undoRefresh?: { after: number; complete: boolean },
) {
  if (!records.length && supportsAdjustmentUndo === undefined) return;
  let releasePhotos = false;
  await withBookStore(session, vault, "sync", async (db) => {
    for (const r of records) {
      const local = await find(db, vault, r.kind, r.id);
      const merged = mergeInventory(local, r);
      if (merged !== local) await put(db, vault, r.kind, r.id, merged);
      if (r.kind === "product" && local.pending && !merged.pending && merged.confirmed === r) {
        if (await releaseProductPhotos(db, vault, r.id, r.mutation_id)) releasePhotos = true;
      }
    }
    if (fromPull && (records.length || undoRefresh?.complete)) {
      const latest = undoRefresh?.after ?? records[records.length - 1].revision;
      const cursor = Number(await getAppMetaInTx(db, key(vault))) || 0;
      // A legacy page only opens a gap when it advances the ordinary cursor.
      // Preserve any earlier gap and keep Undo disabled until repair finishes.
      if (!undoRefresh && supportsAdjustmentUndo === false && latest > cursor &&
        (await getAppMetaInTx(db, adjustmentUndoRefreshKey(vault))) === "complete")
        await setAppMetaInTx(db, adjustmentUndoRefreshKey(vault), String(cursor));
      await setAppMetaInTx(db, key(vault), String(Math.max(cursor, latest)));
    }
    if (supportsAdjustmentUndo !== undefined)
      await setAppMetaInTx(db, adjustmentUndoSupportKey(vault), supportsAdjustmentUndo ? "1" : "0");
    if (undoRefresh)
      await setAppMetaInTx(db, adjustmentUndoRefreshKey(vault),
        undoRefresh.complete ? "complete" : String(undoRefresh.after));
    if (records.length) await markBackupChange(db);
  });
  if (releasePhotos) sendProductPhotos(vault);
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
