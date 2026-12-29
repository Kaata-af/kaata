import { randomUUID } from "expo-crypto";
import type { BillReplacementClaim, SavedReplacement } from "./bill-replacement-state";
import {
  applyForCurrentSession,
  applyForUnchangedLocalSession,
  SessionChangedError,
  type SessionSnapshot,
} from "./auth";
import {
  getActiveVaultIdSyncMaybe,
  getAppMetaInTx,
  getDb,
  isLimitedVault,
  setAppMetaInTx,
  withIsolatedLedgerWrite,
  type SQLiteTx,
} from "./db-tx";
import { DeletionUndoError, finalizeDeletionGroups, findDeletionForEvent, putDeletionGroup } from "./deletion-undo-state";
import { restrictedVisibility } from "./limited-access";
import type { OccurrencePosting } from "./event-log";
import { parseTransactionStock } from "./inventory-model";
import { hasGold } from "./pro";
import type { Commission } from "./profit-data";
import type { CostCatalog } from "./sale-cost";
import type { MediaDraft } from "./tally-media";
import { readCurrentTallyNoteRole } from "./tally-note-policy";
import { canAccessTransactions, grantKey, grantLasts } from "./transaction-access";
import { getInventoryAccess, lastStockGrant, stockGrant, stockGrantKey } from "./inventory-access";
import {
  changeTransaction,
  confirmedState,
  decodeTransaction,
  matchesTransactionVersion,
  mergeTransaction,
  TransactionChangedError,
  transactionUUID,
  visibleTransaction,
  withoutBillCosts,
  type BookTransaction,
  type StoredTransaction,
  type TransactionInput,
  type TransactionRecord,
  type TransactionState,
} from "./transaction-model";
import { customRoleAllowsAction, readCachedCustomRole } from "./vault-custom-role-policy";
import { canPerformAction, type VaultAction } from "./vault-roles";

export type Access = {
  owner: string;
  isOwner: boolean;
  canAccessTransactions: boolean;
  canReadInventory: boolean;
  canReadSaleCosts?: boolean;
  canUseInventory: boolean;
  canManageInventory: boolean;
  inventoryRoleCanUse: boolean;
  inventoryRoleCanManage: boolean;
  inventoryRequiresGold: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
};
export class TransactionAccessError extends Error {}

const stateColumns = "id,account_id,confirmed,pending,sending,problem";
const cursorKey = (vault: string) => "book_transactions_cursor:" + vault;
const replacementsCursorKey = (vault: string) => "book_replacements_cursor:" + vault;
// Replay the existing projection once on upgrade to recover stock recording times.
const costsCursorKey = (vault: string, owner: string) => "book_costs_cursor:" + vault + ":" + owner + ":v2";
const costVisibilityKey = (vault: string, owner: string) =>
  "book_transaction_costs:" + vault + ":" + owner;
const stockFactorKey = (vault: string, account: string) =>
  "transaction_stock_factors:" + vault + ":" + account;
const stockKey = (vault: string, account: string) => "transaction_stock:" + vault + ":" + account;
const stockPermissionsKey = (vault: string, account: string) =>
  "inventory_permissions:" + vault + ":" + account;
const stockDeniedKey = (vault: string, account: string) =>
  "inventory_denied:" + vault + ":" + account;
const deniedKey = (vault: string, account: string) =>
  "book_transactions_denied:" + vault + ":" + account;
const permissionsKey = (vault: string, account: string) =>
  "book_transactions_permissions:" + vault + ":" + account;

export async function bookAccess(
  db: SQLiteTx,
  vault: string,
  session: SessionSnapshot,
): Promise<Access> {
  const bound = await getAppMetaInTx(db, "account_id");
  const owner = session.accountId || bound || "";
  if (!transactionUUID.test(vault) || isLimitedVault(vault) || (bound && owner !== bound))
    throw new TransactionAccessError();
  // The note role reader is strict about pending, archived and revoked seats
  // while still recognizing an unregistered book on a local-only phone.
  const role = await readCurrentTallyNoteRole(db, vault, owner || null);
  const custom = role === "owner" ? null : await readCachedCustomRole(db, vault, owner || null);
  if (!role || custom === "unreadable" || restrictedVisibility(custom?.visibility))
    throw new TransactionAccessError();
  const financialLimits = await getAppMetaInTx(db, permissionsKey(vault, owner));
  // A full seat without the cashbook grant only receives current role limits
  // through inventory. Never use that response to authorize the cashbook.
  const inventoryLimits = await getAppMetaInTx(db, stockPermissionsKey(vault, owner));
  const access = canAccessTransactions(
    session,
    vault,
    role === "owner",
    grantLasts(await getAppMetaInTx(db, grantKey(vault, owner))),
  );
  const cached = access ? financialLimits : (inventoryLimits ?? financialLimits);
  const may = (action: VaultAction) =>
    canPerformAction(role, action) &&
    customRoleAllowsAction(custom, action) &&
    (cached === null || cached.split(",").includes(action));
  const paid = hasGold();
  const grant = getInventoryAccess(
    session,
    vault,
    role === "owner",
    lastStockGrant(await getAppMetaInTx(db, stockGrantKey(vault, owner))),
  );
  const stockActions = inventoryLimits?.split(",") ?? [];
  const hasStockCapabilities = stockActions.includes("inventory.read");
  // Sign-out clears the session but keeps the book's binding. Only its
  // owner can read without a session. Writes still require active Gold.
  const canReadInventory =
    (!!session.accountId || (!!bound && role === "owner")) &&
    grant !== "hidden" &&
    (grant !== "legacy" || paid) &&
    (await getAppMetaInTx(db, stockDeniedKey(vault, owner))) !== "1";
  const inventoryRoleCanUse =
    canPerformAction(role, "entry.create") &&
    (grant === "manage" ||
      grant === "use" ||
      (grant === "legacy" && (may("entry.create") || may("entry.amend"))));
  const inventoryRoleCanManage =
    canPerformAction(role, "entry.amend") &&
    (grant === "manage" || (grant === "legacy" && may("entry.amend")));
  const canUseInventory =
    canReadInventory &&
    paid &&
    inventoryRoleCanUse &&
    (!hasStockCapabilities || stockActions.includes("inventory.use"));
  const canManageInventory =
    canReadInventory &&
    paid &&
    inventoryRoleCanManage &&
    (!hasStockCapabilities || stockActions.includes("inventory.manage"));
  return {
    owner,
    isOwner: role === "owner",
    canAccessTransactions: access,
    canReadInventory,
    canReadSaleCosts: (await getAppMetaInTx(db, costVisibilityKey(vault, owner))) !== "0",
    canUseInventory,
    canManageInventory,
    inventoryRoleCanUse,
    inventoryRoleCanManage,
    inventoryRequiresGold: grant === "legacy",
    canCreate: may("entry.create"),
    canEdit: may("entry.amend"),
    canDelete: may("entry.delete"),
  };
}

/** Secondary books in a read-only report need the same checks as the active
 * one, including a server denial that may precede the membership update. */
export async function reportBookAccess(db: SQLiteTx, vault: string, session: SessionSnapshot) {
  const caps = await bookAccess(db, vault, session);
  if ((await getAppMetaInTx(db, deniedKey(vault, caps.owner))) === "1")
    throw new TransactionAccessError();
  return caps;
}

// Share the ledger's writer mutex. Never hold a database or session lock
// while waiting for the network. Recheck membership at each local boundary.
export async function withBookStore<T>(
  session: SessionSnapshot,
  vault: string,
  mode: "read" | "write" | "sync",
  work: (db: SQLiteTx, caps: Access) => Promise<T>,
): Promise<T> {
  const guard = mode === "sync" ? applyForCurrentSession : applyForUnchangedLocalSession;
  return guard(session, async () => {
    const { applyEventMutex } = require("./projection") as typeof import("./projection");
    const db = await getDb();
    return applyEventMutex.runExclusive(async () => {
      if (mode === "sync" && "rialFeedVersion" in session &&
          (await getAppMetaInTx(db, "rial_version:" + vault) ?? "0") !== session.rialFeedVersion)
        throw new Error("book_changed");
      const caps =
        mode === "sync"
          ? await bookAccess(db, vault, session)
          : await reportBookAccess(db, vault, session);
      if (mode !== "sync" && getActiveVaultIdSyncMaybe() !== vault)
        throw new TransactionAccessError();
      if (mode === "read") return work(db, caps);
      let result!: T;
      await db.withTransactionAsync(async () => {
        result = await work(db, caps);
      });
      return result;
    });
  });
}

const store = withBookStore;

function postingStore() {
  return require("./bill-posting") as typeof import("./bill-posting");
}

function notifyLedger(vault: string) {
  const { emitLedgerApplied } = require("./ledger-events") as typeof import("./ledger-events");
  emitLedgerApplied(vault, "remote");
}

function belongs(row: StoredTransaction, caps: Access) {
  return !row.pending || !row.account_id || row.account_id === caps.owner;
}

async function find(db: SQLiteTx, vault: string, caps: Access, id: string) {
  const row = await db.getFirstAsync<StoredTransaction>(
    `SELECT ${stateColumns} FROM book_transactions WHERE vault_id=? AND id=?`,
    vault,
    id,
  );
  if (row && !belongs(row, caps)) throw new TransactionAccessError();
  return row ? decodeTransaction(row) : confirmedState(null);
}

async function put(
  db: SQLiteTx,
  vault: string,
  owner: string,
  id: string,
  state: TransactionState,
) {
  if (!state.confirmed && !state.pending) {
    await db.runAsync("DELETE FROM book_transactions WHERE vault_id=? AND id=?", vault, id);
    return;
  }
  const encode = (value: TransactionRecord | null) => (value ? JSON.stringify(value) : null);
  await db.runAsync(
    `INSERT INTO book_transactions(vault_id,id,account_id,confirmed,pending,sending,problem)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(vault_id,id) DO UPDATE SET
      account_id=excluded.account_id,confirmed=excluded.confirmed,pending=excluded.pending,
      sending=excluded.sending,problem=excluded.problem`,
    vault,
    id,
    state.pending ? owner : "",
    encode(state.confirmed),
    encode(state.pending),
    encode(state.sending),
    state.problem,
  );
}

/** Call under the session/projection lock after checking this book's access. */
export async function readTransactionRows(db: SQLiteTx, vault: string, caps: Access) {
  if (!caps.canAccessTransactions) throw new TransactionAccessError();
  const records = await db.getAllAsync<StoredTransaction>(
    `SELECT ${stateColumns} FROM book_transactions WHERE vault_id=? ORDER BY rowid DESC`,
    vault,
  );
  const rows: BookTransaction[] = [];
  for (const row of records) {
    const state = decodeTransaction(row);
    const current = visibleTransaction(
      belongs(row, caps) ? state : confirmedState(state.confirmed),
    );
    if (current && (caps.canReadSaleCosts === false || !(caps.isOwner || caps.canReadInventory))) {
      if (current.bill) current.bill = withoutBillCosts(current.bill);
      if (current.server?.bill) current.server = { ...current.server, bill: withoutBillCosts(current.server.bill) };
    }
    if (current) rows.push(current);
  }
  return rows;
}

export function readTransactions(
  session: SessionSnapshot,
  vault: string,
  includeInventory = false,
) {
  return store(session, vault, "read", async (db, caps) => {
    if (includeInventory ? !caps.canReadInventory : !caps.canAccessTransactions)
      throw new TransactionAccessError();
    const rows = caps.canAccessTransactions ? await readTransactionRows(db, vault, caps) : [];
    let transactionStockMilli: Record<string, number> | undefined;
    if (!caps.canAccessTransactions) {
      const stock = await getAppMetaInTx(db, stockKey(vault, caps.owner));
      // Wait for the privacy-preserving stock snapshot instead of reporting
      // a quantity that ignores the book's purchases and sales.
      if (!stock) throw new Error("Inventory stock totals have not synced yet");
      transactionStockMilli = parseTransactionStock(JSON.parse(stock));
    }
    const inventory = includeInventory
      ? await (
          require("./inventory-store") as typeof import("./inventory-store")
        ).readInventoryRows(db, vault, caps.owner)
      : [];
    if (transactionStockMilli) {
      const factors = await getAppMetaInTx(db, stockFactorKey(vault, caps.owner));
      const { stockInCurrentUnits } =
        require("./inventory-units") as typeof import("./inventory-units");
      transactionStockMilli = stockInCurrentUnits(
        inventory,
        transactionStockMilli,
        factors ? parseTransactionStock(JSON.parse(factors)) : {},
      );
    }
    // Only the books show what the shop earned.
    let costs: CostCatalog | null = null;
    let commissions: Commission[] = [];
    if (caps.canAccessTransactions && !includeInventory) {
      const profit = require("./profit-data") as typeof import("./profit-data");
      costs = await profit.readSaleCosts(db, vault, caps, rows);
      commissions = await profit.readCommissions(db, vault);
    }
    return { ...caps, rows, inventory, transactionStockMilli, costs, commissions };
  });
}

export function saveTransactionStock(
  session: SessionSnapshot,
  vault: string,
  value: unknown,
  permissions: unknown,
  factors?: unknown,
) {
  const stock = value === undefined ? undefined : parseTransactionStock(value);
  if (!Array.isArray(permissions) || !permissions.every((p) => typeof p === "string"))
    throw new Error("Invalid inventory permissions");
  const limits = [
    "entry.create",
    "entry.amend",
    "entry.delete",
    "inventory.read",
    "inventory.use",
    "inventory.manage",
  ].filter((p) => permissions.includes(p));
  return store(session, vault, "sync", async (db, caps) => {
    if (stock !== undefined) {
      await setAppMetaInTx(db, stockKey(vault, caps.owner), JSON.stringify(stock));
      await setAppMetaInTx(
        db,
        stockFactorKey(vault, caps.owner),
        JSON.stringify(factors === undefined ? {} : parseTransactionStock(factors)),
      );
    }
    await setAppMetaInTx(db, stockPermissionsKey(vault, caps.owner), limits.join(","));
    await db.runAsync("DELETE FROM app_meta WHERE key=?", stockDeniedKey(vault, caps.owner));
    const grant = getInventoryAccess(session, vault, caps.isOwner);
    if (!caps.isOwner && grant !== "hidden")
      await setAppMetaInTx(db, stockGrantKey(vault, caps.owner), stockGrant(grant));
  });
}

export function setInventoryDenied(session: SessionSnapshot, vault: string) {
  return store(session, vault, "sync", async (db, caps) => {
    await setAppMetaInTx(db, stockDeniedKey(vault, caps.owner), "1");
    await db.runAsync("DELETE FROM app_meta WHERE key=?", stockGrantKey(vault, caps.owner));
  });
}

// Portable cloud backups normally detect changes through event_log. These
// records live outside it, including on a phone used for cash sales alone.
export async function markBackupChange(db: SQLiteTx) {
  await db.runAsync(
    `INSERT INTO app_meta(key,value) VALUES('book_transactions_changes','1')
     ON CONFLICT(key) DO UPDATE SET value=CAST(value AS INTEGER)+1`,
  );
}

export async function stageTransactionDeletion(
  session: SessionSnapshot, vault: string, id: string,
  record: (tx: SQLiteTx, eventId: string, localDraft?: string) => Promise<void>,
  expected?: BookTransaction,
): Promise<void> {
  await applyForUnchangedLocalSession(session, async () => {
    const { applyEventMutex } = require("./projection") as typeof import("./projection");
    await applyEventMutex.runExclusive(() => withIsolatedLedgerWrite(async (db) => {
      if (getActiveVaultIdSyncMaybe() !== vault) throw new DeletionUndoError("changed");
      const caps = await reportBookAccess(db, vault, session);
      if (!caps.canAccessTransactions || !caps.canDelete) throw new DeletionUndoError("role");
      const state = await find(db, vault, caps, id);
      const original = visibleTransaction(state);
      if (expected && (expected.id !== id || !matchesTransactionVersion(original, expected)))
        throw new DeletionUndoError("changed");
      if (!original || original.deleted) throw new DeletionUndoError("missing");
      if (original.bill || original.posting || state.confirmed?.bill) throw new DeletionUndoError("bill");
      if (original.stock?.length || state.confirmed?.stock?.length) throw new DeletionUndoError("stock");
      if (state.sending || state.problem || (state.pending && state.confirmed)) throw new DeletionUndoError("pending");
      const eventId = randomUUID().toLowerCase();
      const localDraft = state.pending && !state.confirmed ? JSON.stringify(state.pending) : undefined;
      const next = localDraft
        ? { ...state, pending: { ...state.pending!, mutation_id: eventId, deleted: true } }
        : changeTransaction(state, original, "delete", id, eventId);
      await put(db, vault, caps.owner, id, next);
      await record(db, eventId, localDraft);
      await markBackupChange(db);
      if (getActiveVaultIdSyncMaybe() !== vault) throw new DeletionUndoError("changed");
    }));
  });
}

export async function writeTransaction(
  session: SessionSnapshot,
  vault: string,
  edit: TransactionInput | "delete" | "discard",
  original?: BookTransaction,
  attachments?: MediaDraft[],
  occurrence?: OccurrencePosting,
  preflight?: (db: SQLiteTx, caps: Access) => Promise<void>,
) {
  if (
    occurrence &&
    (typeof edit === "string" ||
      original ||
      !transactionUUID.test(occurrence.entryId) ||
      !transactionUUID.test(occurrence.eventId))
  )
    throw new Error("Invalid recurring transaction identity");
  if (attachments?.length && (typeof edit === "string" || !edit.bill || !hasGold()))
    throw new TransactionAccessError();
  // Read bounded bytes before entering the database write lock. The outbox
  // insertion below commits or rolls back with the sale, posting and stock.
  const media = attachments?.length
    ? await (require("./tally-media") as typeof import("./tally-media")).prepareBillMedia(
        attachments,
        session,
        vault,
      )
    : null;
  let mediaChanged = !!media;
  let ledgerChanged = false;
  const saved = await store(session, vault, "write", async (db, caps) => {
    if (!caps.canAccessTransactions) throw new TransactionAccessError();
    if (
      edit !== "discard" &&
      !(edit === "delete" ? caps.canDelete : original ? caps.canEdit : caps.canCreate)
    )
      throw new TransactionAccessError();
    await preflight?.(db, caps);
    const id = occurrence?.entryId ?? original?.id ?? randomUUID().toLowerCase();
    const current = await find(db, vault, caps, id);
    if (occurrence && (current.confirmed || current.pending || current.sending)) {
      await occurrence.onPosted?.(db);
      return id;
    }
    const mutationId = occurrence?.eventId ?? randomUUID().toLowerCase();
    const next = changeTransaction(current, original, edit, id, mutationId);
    const before = visibleTransaction(current);
    const after = next.pending;
    if (typeof edit !== "string" && after?.bill?.items.some((item) => item.unit_cost_minor !== undefined) &&
        (caps.canReadSaleCosts === false || !(caps.isOwner || caps.canReadInventory)))
      throw new TransactionAccessError();
    const stockChange =
      (before?.stock?.length || after?.stock?.length) &&
      (after?.deleted ||
        before?.kind !== after?.kind ||
        before?.currency !== after?.currency ||
        JSON.stringify(before?.stock) !== JSON.stringify(after?.stock));
    if (edit !== "discard" && stockChange && !caps.canUseInventory)
      throw new TransactionAccessError();
    if (edit !== "discard" && after && !hasGold() && stockChange)
      throw new TransactionAccessError();
    if (stockChange && typeof edit !== "string" && next.pending?.stock?.length) {
      const { requireProducts } =
        require("./inventory-store") as typeof import("./inventory-store");
      await requireProducts(
        db,
        vault,
        caps.owner,
        next.pending.stock,
        original?.kind === next.pending.kind ? original.stock : undefined,
      );
    }
    if (
      current.pending?.posting ||
      current.confirmed?.bill?.entry_id ||
      next.pending?.bill?.customer_id ||
      (next.pending?.bill &&
        !next.pending.deleted &&
        next.pending.amount_minor > next.pending.bill.paid_minor)
    ) {
      await postingStore().preparePosting(db, vault, session, caps, current, next);
      ledgerChanged = !!(current.pending?.posting || next.pending?.posting);
    } else if (current.sending?.bill && next.pending?.bill) {
      throw Object.assign(new Error("Bill is syncing"), { code: "bill_pending" });
    }
    await put(db, vault, caps.owner, id, next);
    if (current.pending?.bill) {
      // Offline edits supersede the previous unsynced mutation. A discarded
      // change cannot leak new files into an older confirmed revision.
      if (after?.bill && !after.deleted) {
        await db.runAsync(
          "UPDATE tally_media_outbox SET bill_mutation=? WHERE vault_id=? AND scope='bill' AND entry_id=? AND bill_mutation=?",
          after.mutation_id,
          vault,
          id,
          current.pending.mutation_id,
        );
      } else {
        const removed = await db.runAsync(
          "DELETE FROM tally_media_outbox WHERE vault_id=? AND scope='bill' AND entry_id=? AND bill_mutation=?",
          vault,
          id,
          current.pending.mutation_id,
        );
        if (removed.changes) mediaChanged = true;
      }
    }
    if (media) {
      if (!after?.bill || after.deleted || !hasGold()) throw new TransactionAccessError();
      await media(db, vault, id, after.mutation_id);
    }
    await markBackupChange(db);
    await occurrence?.onPosted?.(db);
    return id;
  });
  if (ledgerChanged) notifyLedger(vault);
  if (mediaChanged)
    (require("./tally-media") as typeof import("./tally-media")).notifyTallyMedia(vault);
  return saved;
}

export type BookCorrectionReason = "changed" | "forbidden" | "unavailable";
export type BookCorrectionResult<T> = { ok: true; value: T } | { ok: false; reason: BookCorrectionReason };

/** The form passes the transaction it originally opened. */
export async function correctTransaction(
  session: SessionSnapshot,
  vault: string,
  expected: BookTransaction,
  edit: TransactionInput | "delete",
): Promise<BookCorrectionResult<string>> {
  try {
    return { ok: true, value: await writeTransaction(session, vault, edit, expected) };
  } catch (error) {
    if (error instanceof TransactionChangedError || error instanceof SessionChangedError ||
        getActiveVaultIdSyncMaybe() !== vault)
      return { ok: false, reason: "changed" };
    return { ok: false, reason: error instanceof TransactionAccessError ? "forbidden" : "unavailable" };
  }
}

export function transactionAccess(session: SessionSnapshot, vault: string) {
  return store(session, vault, "read", async (_db, caps) => caps.canAccessTransactions);
}

async function readCursor(db: SQLiteTx, key: string) {
  const value = Number(await getAppMetaInTx(db, key));
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

export function transactionCursor(session: SessionSnapshot, vault: string) {
  return store(session, vault, "sync", (db) => readCursor(db, cursorKey(vault)));
}

// Each projection can be missing independently. A phone upgraded with an
// existing book has no proof of coverage until it reads a capable feed.
type TransactionCursors = { transactions: number; replacements: number; costs: number };

export function transactionPullCursors(session: SessionSnapshot, vault: string): Promise<TransactionCursors> {
  return store(session, vault, "sync", async (db, caps) => ({
    transactions: await readCursor(db, cursorKey(vault)),
    replacements: await readCursor(db, replacementsCursorKey(vault)),
    costs: await readCursor(db, costsCursorKey(vault, caps.owner)),
  }));
}

// These fields are projected per membership. A grant can reveal costs on
// transactions whose revision did not change. Replay them on a grant change.
export function updateTransactionCostVisibility(session: SessionSnapshot, vault: string, visible: boolean) {
  return store(session, vault, "sync", async (db, caps) => {
    const key = costVisibilityKey(vault, caps.owner);
    const value = visible ? "1" : "0";
    if ((await getAppMetaInTx(db, key)) === value) return false;
    await setAppMetaInTx(db, key, value);
    await setAppMetaInTx(db, costsCursorKey(vault, caps.owner), "0");
    return true;
  });
}

// A verified full seat without cashbook permission can still use the
// dashboard, transfers and inventory after a previous ledger restriction.
export async function setBookDenied(session: SessionSnapshot, vault: string, denied: boolean) {
  const changed = await store(session, vault, "sync", async (db, caps) => {
    if (denied) await setAppMetaInTx(db, deniedKey(vault, caps.owner), "1");
    else await db.runAsync("DELETE FROM app_meta WHERE key=?", deniedKey(vault, caps.owner));
    await db.runAsync("DELETE FROM app_meta WHERE key=?", grantKey(vault, caps.owner));
    // The journal holds names and phone numbers of people who are not customers.
    const { forgetHawalas } = require("./hawala-queue") as typeof import("./hawala-queue");
    return forgetHawalas(db, vault, caps.owner, !denied);
  });
  if (changed) notifyLedger(vault);
}

/** Forget grants for kaatas that the server no longer lists with this access. */
export async function keepBookGrants(
  session: SessionSnapshot,
  readable: string[],
  listed: string[],
) {
  const account = session.accountId;
  if (!account) return;
  await applyForCurrentSession(session, async () => {
    const db = await getDb();
    const stocked = listed.filter((vault) => getInventoryAccess(session, vault, false) !== "hidden");
    for (const [key, kept] of [
      [grantKey, readable],
      [stockGrantKey, stocked],
    ] as const)
      await db.runAsync(
        `DELETE FROM app_meta WHERE key LIKE ? AND key NOT IN (SELECT value FROM json_each(?))`,
        key("%", account),
        JSON.stringify(kept.map((vault) => key(vault, account))),
      );
  });
}

// Only advance after an entire pull page commits. A newly acknowledged PUT
// can be many revisions ahead of changes from the other phones.
export async function receiveTransactions(
  session: SessionSnapshot,
  vault: string,
  records: TransactionRecord[],
  permissions: string[] | null,
  explicitlyGranted?: boolean,
  cursors?: TransactionCursors,
) {
  let ledgerChanged = false;
  let mediaChanged = false;
  const owner = await store(session, vault, "sync", async (db, caps) => {
    if (permissions) {
      if (explicitlyGranted !== true && !(caps.isOwner && explicitlyGranted == null))
        throw new TransactionAccessError();
      await db.runAsync("DELETE FROM app_meta WHERE key=?", deniedKey(vault, caps.owner));
      await db.runAsync("DELETE FROM app_meta WHERE key=?", stockKey(vault, caps.owner));
      await setAppMetaInTx(db, permissionsKey(vault, caps.owner), permissions.join(","));
      if (!caps.isOwner)
        await setAppMetaInTx(db, grantKey(vault, caps.owner), String(Date.now()));
      if (cursors) {
        await setAppMetaInTx(db, cursorKey(vault), String(cursors.transactions));
        await setAppMetaInTx(db, replacementsCursorKey(vault), String(cursors.replacements));
        await setAppMetaInTx(db, costsCursorKey(vault, caps.owner), String(cursors.costs));
      }
    }
    if (!records.length) return caps.isOwner;
    const rows = await db.getAllAsync<StoredTransaction>(
      `SELECT ${stateColumns} FROM book_transactions WHERE vault_id=? AND id IN (${records.map(() => "?").join(",")})`,
      vault,
      ...records.map((r) => r.id),
    );
    const known = new Map(rows.map((row) => [row.id, row]));
    let changed = false;
    for (const remote of records) {
      const row = known.get(remote.id);
      // A previous account's unsent edit stays private and bound to that
      // account. Its presence must not stall this book's entire pull cursor.
      const local = row ? decodeTransaction(row) : confirmedState(null);
      let next = mergeTransaction(local, remote);
      if (next !== local) {
        const newer = remote.revision > (local.confirmed?.revision ?? 0);
        if (newer && remote.deleted) {
          const admitted = await findDeletionForEvent(db, remote.mutation_id);
          if (admitted?.kind === "transaction" && admitted.refusal && admitted.vaultId === vault &&
            admitted.refs[0].entryId === remote.id) {
            await putDeletionGroup(db, { ...admitted, refusal: undefined });
            ledgerChanged = true;
          }
        }
        if (newer && local.pending?.deleted && next.problem) {
          const group = await findDeletionForEvent(db, local.pending.mutation_id);
          if (group?.kind === "transaction") {
            next = confirmedState(remote);
            await putDeletionGroup(db, { ...group, state: "final", refusal: "changed", localDraft: undefined });
            ledgerChanged = true;
          }
        }
        if (newer && local.pending?.posting) {
          const accepted = remote.mutation_id === local.pending.mutation_id && !next.problem;
          await postingStore().finishPosting(db, vault, local, accepted);
          ledgerChanged = true;
        }
        await put(db, vault, row?.account_id || caps.owner, remote.id, next);
        if (newer && remote.deleted && (local.confirmed?.bill || local.pending?.bill)) {
          const removed = await db.runAsync(
            "DELETE FROM tally_media_outbox WHERE vault_id=? AND scope='bill' AND entry_id=?",
            vault,
            remote.id,
          );
          if (removed.changes) mediaChanged = true;
        } else if (newer && local.pending?.bill && remote.bill && !next.problem && !next.pending) {
          const released = await db.runAsync(
            "UPDATE tally_media_outbox SET bill_mutation=NULL WHERE vault_id=? AND scope='bill' AND entry_id=? AND bill_mutation=?",
            vault,
            remote.id,
            remote.mutation_id,
          );
          if (released.changes) mediaChanged = true;
        }
        changed = true;
      }
    }
    if (changed) await markBackupChange(db);
    if (permissions && !cursors)
      await setAppMetaInTx(db, cursorKey(vault), String(records[records.length - 1].revision));
    return caps.isOwner;
  });
  if (ledgerChanged) notifyLedger(vault);
  if (mediaChanged) {
    const { notifyTallyMedia, flushTallyMedia } =
      require("./tally-media") as typeof import("./tally-media");
    notifyTallyMedia(vault);
    void flushTallyMedia().catch(() => {});
  }
  return owner;
}

export function nextTransaction(
  session: SessionSnapshot,
  vault: string,
  stockAvailable = true,
  cashAvailable = true,
  linksAvailable = true,
  skip: readonly string[] = [],
  detailsAvailable = true,
  costsAvailable = true,
  replacementsAvailable = true,
  billCostsAvailable = true,
): Promise<(TransactionRecord & { replacement?: BillReplacementClaim | "wait" | "changed" }) | "blocked" | null> {
  return store(session, vault, "sync", async (db, caps) => {
    if (!caps.canAccessTransactions) return null;
    await finalizeDeletionGroups(db, Date.now(), vault);
    // Older servers reject unknown bill fields. Hold these requests locally
    // until supported, without blocking other sales or unrelated expenses.
    // The inventory pass is bounded. A new product or a pending restore may
    // still be queued, so leave its sale and signed balance untouched. A
    // rejected product goes through the normal conflict/review path.
    const row = await db.getFirstAsync<StoredTransaction>(
      `SELECT ${stateColumns} FROM book_transactions WHERE vault_id=? AND account_id IN ('',?)
        AND pending IS NOT NULL AND problem IS NULL
        AND NOT EXISTS (SELECT 1 FROM app_meta ref JOIN app_meta g ON g.key='deletion_undo:'||ref.value
          WHERE ref.key='deletion_undo_ref:'||json_extract(pending,'$.mutation_id') AND json_extract(g.value,'$.state')='open')
        AND id NOT IN (SELECT value FROM json_each(?))
        AND (?=1 OR (json_type(COALESCE(sending,pending),'$.bill.number') IS NULL
          AND json_type(COALESCE(sending,pending),'$.bill.discount_bps') IS NULL))
        AND (?=1 OR (json_type(COALESCE(sending,pending),'$.posting') IS NULL
          AND json_type(COALESCE(sending,pending),'$.bill.customer_id') IS NULL
          AND NOT EXISTS(SELECT 1 FROM json_each(COALESCE(sending,pending),'$.bill.items') item
            WHERE json_type(item.value,'$.product_id') IS NOT NULL)))
        AND (?=1 OR NOT EXISTS (SELECT 1 FROM json_each(COALESCE(sending,pending),'$.bill.items') item
          WHERE json_type(item.value,'$.unit_cost_minor') IS NOT NULL))
        AND (?=1 OR json_type(COALESCE(sending,pending),'$.stock') IS NULL)
        AND (?=1 OR NOT EXISTS (SELECT 1
          FROM json_each(COALESCE(sending,pending),'$.stock') line
          WHERE json_type(line.value,'$.unit_cost_minor') IS NOT NULL))
        AND NOT EXISTS (
          SELECT 1 FROM json_each(COALESCE(book_transactions.sending,book_transactions.pending),'$.stock') line
          JOIN book_inventory product ON product.vault_id=book_transactions.vault_id
            AND product.kind='product' AND product.id=json_extract(line.value,'$.product_id')
          WHERE product.pending IS NOT NULL AND product.problem IS NULL AND product.account_id IN ('',?)
            AND (product.confirmed IS NULL OR json_extract(product.pending,'$.sizes') IS NOT json_extract(product.confirmed,'$.sizes') OR (json_extract(product.confirmed,'$.archived')=1
              AND json_extract(product.pending,'$.archived')=0)))
        AND (?=1 OR (json_type(COALESCE(sending,pending),'$.bill') IS NULL
          AND json_type(COALESCE(sending,pending),'$.payment_method') IS NULL))
        ORDER BY rowid LIMIT 1`,
      vault,
      caps.owner,
      JSON.stringify(skip),
      detailsAvailable ? 1 : 0,
      linksAvailable ? 1 : 0,
      billCostsAvailable ? 1 : 0,
      stockAvailable ? 1 : 0,
      costsAvailable ? 1 : 0,
      caps.owner,
      cashAvailable ? 1 : 0,
    );
    if (!row) return null;
    const state = decodeTransaction(row);
    const request = (state.sending ?? state.pending)!;
    const replacement = request.revision === 0 && request.bill
      ? await replacementUpload(db, vault, session.accountId, request.id, caps, replacementsAvailable)
      : undefined;
    if (replacement === "wait") return { ...request, replacement };
    if (!state.sending) {
      const allowed = request.deleted
        ? caps.canDelete
        : request.revision
          ? caps.canEdit
          : caps.canCreate;
      if (!allowed) {
        const group = request.deleted && await findDeletionForEvent(db, request.mutation_id);
        if (group && group.kind === "transaction") {
          await put(db, vault, caps.owner, row.id, confirmedState(state.confirmed));
          await putDeletionGroup(db, { ...group, state: "final", refusal: "role" });
          await markBackupChange(db);
          return "blocked" as const;
        }
        if (state.pending?.posting) await postingStore().finishPosting(db, vault, state, false);
        await put(db, vault, caps.owner, row.id, { ...state, problem: "blocked" });
        return "blocked" as const;
      }
      await put(db, vault, caps.owner, row.id, { ...state, sending: request });
    }
    return replacement ? { ...request, replacement } : request;
  });
}

async function replacementMarker(db: SQLiteTx, vault: string, id: string) {
  return db.getFirstAsync<{ key: string; value: string }>(
    `SELECT key,value FROM app_meta WHERE key GLOB ?
      AND CASE WHEN json_valid(value) THEN json_extract(value,'$.replacementId')=? ELSE 0 END LIMIT 1`,
    `bill_replacement:${vault}:*`,
    id,
  );
}

async function replacementUpload(
  db: SQLiteTx,
  vault: string,
  account: string | null,
  id: string,
  caps: Access,
  supported: boolean,
): Promise<BillReplacementClaim | "wait" | "changed" | undefined> {
  const marker = await replacementMarker(db, vault, id);
  if (!marker) return;
  const { billReplacementPrefix } = require("./bill-replacement-state") as typeof import("./bill-replacement-state");
  if (!marker.key.startsWith(billReplacementPrefix(vault, account))) return "wait";
  const note = JSON.parse(marker.value) as SavedReplacement;
  if (note.refusal) return "wait";
  if (note.originalRemovedLocally) return;
  if (!supported) return "wait";
  const original = note.original;
  if (!original.revision) {
    const source = await find(db, vault, caps, original.id);
    if (source.confirmed?.mutation_id !== original.mutationId || source.confirmed.deleted) {
      return source.pending?.mutation_id === original.mutationId ||
        source.sending?.mutation_id === original.mutationId ? "wait" : "changed";
    }
    original.revision = source.confirmed.revision;
    await setAppMetaInTx(db, marker.key, JSON.stringify(note));
  }
  return {
    source_id: original.id,
    source_revision: original.revision,
    source_mutation_id: original.mutationId,
  };
}

export async function rejectTransaction(
  session: SessionSnapshot,
  vault: string,
  request: TransactionRecord,
  conflict: boolean,
  code?: string,
  competingReplacementId?: string,
  blockingSourceId?: string,
) {
  let deletionRefused = false;
  let replacementRefused = false;
  await store(session, vault, "sync", async (db, caps) => {
    const state = await find(db, vault, caps, request.id);
    if (state.sending?.mutation_id !== request.mutation_id) return;
    if (!state.confirmed && (code === "bill_replacement_conflict" || code === "bill_replacement_source_changed" ||
      code === "bill_replacement_source_alive")) {
      const marker = await replacementMarker(db, vault, request.id);
      const prefix = `bill_replacement:${vault}:${session.accountId ?? "local"}:`;
      if (marker?.key.startsWith(prefix)) {
        const note = JSON.parse(marker.value) as SavedReplacement;
        const refusal = code === "bill_replacement_conflict" ? "replacement_conflict"
          : code === "bill_replacement_source_alive" ? "replacement_source_alive" : "changed";
        if (state.pending?.posting) await postingStore().finishPosting(db, vault, state, false);
        await put(db, vault, caps.owner, request.id, confirmedState(null));
        await db.runAsync("DELETE FROM tally_media_outbox WHERE vault_id=? AND scope='bill' AND entry_id=?",
          vault, request.id);
        await setAppMetaInTx(db, marker.key, JSON.stringify({
          ...note,
          refusal,
          dismissed: false,
          ...(competingReplacementId && transactionUUID.test(competingReplacementId) && { competingReplacementId }),
          ...(blockingSourceId && transactionUUID.test(blockingSourceId) && { blockingSourceId }),
        }));
        await markBackupChange(db);
        replacementRefused = true;
        return;
      }
    }
    const group = request.deleted && await findDeletionForEvent(db, request.mutation_id);
    if (group && group.kind === "transaction") {
      await put(db, vault, caps.owner, request.id, confirmedState(state.confirmed));
      await putDeletionGroup(db, { ...group, state: "final", refusal: conflict ? "changed"
        : code === "credit_limit_exceeded" ? "credit_limit" : !code || code === "insufficient_role" || code === "forbidden"
          ? "role" : "refused" });
      await markBackupChange(db);
      deletionRefused = true;
      return;
    }
    if (state.pending?.posting) {
      await postingStore().finishPosting(db, vault, state, false);
      if (code === "credit_limit_exceeded" || code === "bill_requires_private_customer")
        state.pending.posting.refusal = code;
    }
    await put(db, vault, caps.owner, request.id, {
      ...state,
      sending: null,
      problem: conflict ? "conflict" : "blocked",
    });
  });
  if (request.posting || deletionRefused || replacementRefused) notifyLedger(vault);
}
