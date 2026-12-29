import { getBackendUrl } from "./api";
import { applyForCurrentSession, captureCurrentSession, type SessionSnapshot } from "./auth";
import { getDb, isLimitedVault } from "./db-tx";
import { hasGold } from "./pro";
import { beginTransactionCheck, setTransactionAccess } from "./transaction-access";
import { withoutBillQuotes, transactionRecord, transactionUUID, type TransactionRecord } from "./transaction-model";
import { inventoryRecord, type InventoryRecord } from "./inventory-model";
import {
  inventoryCursor,
  inventoryUndoRefreshCursor,
  nextInventory,
  receiveInventory,
  rejectInventory,
} from "./inventory-store";
import {
  setBookDenied,
  nextTransaction,
  receiveTransactions,
  rejectTransaction,
  saveTransactionStock,
  setInventoryDenied,
  TransactionAccessError,
  transactionPullCursors,
  updateTransactionCostVisibility,
} from "./transaction-store";

type Change = "data" | "refresh" | "failed";
const listeners = new Set<(vault: string, change: Change) => void>();
export function subscribeTransactions(listener: (vault: string, change: Change) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function notifyTransactions(vault: string, change: Change = "data") {
  for (const listener of listeners) listener(vault, change);
}

export class ResponseError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
    readonly reversalId?: string,
    readonly replacementId?: string,
    readonly sourceId?: string,
    /** The server knows the buying price of a typed line, so the refusal isn't about that. */
    readonly knowsBillCosts?: boolean,
  ) {
    super("Transaction request failed");
  }
}

function deniesBookAccess(code: string | undefined) {
  return (
    code === "not_member" ||
    code === "visibility_restricted" ||
    code === "vault_archived" ||
    code === "device_removed"
  );
}

async function request(
  session: SessionSnapshot,
  vault: string,
  suffix: string,
  body?: unknown,
  resource: "inventory" | "transactions" | "cashbook" = "transactions",
) {
  if (!transactionUUID.test(vault) || !session.jwt || !session.accountId)
    throw new ResponseError(401);
  const url = (await getBackendUrl()) + "/v1/vaults/" + vault + "/" + resource + suffix;
  const bookHeaders = await (require("./currency-sync") as typeof import("./currency-sync"))
    .currencyRequestHeaders(await getDb(), vault);
  await applyForCurrentSession(session, async () => {});
  if (isLimitedVault(vault)) throw new ResponseError(403);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch(url, {
      method: body ? "PUT" : "GET",
      headers: {
        ...bookHeaders,
        "X-Kaata-Inventory-Units": "1",
        Authorization: "Bearer " + session.jwt,
        "Cache-Control": "no-store",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    if (!response.ok) {
      const reason = await response.json().catch(() => null);
      // Version conflicts are never a verdict on the queued mutation.
      if (reason?.error_code === "book_changed") throw new Error("book_changed");
      throw new ResponseError(response.status, reason?.error_code, reason?.reversal_id, reason?.replacement_id, reason?.source_id,
        reason?.supports_bill_costs === true);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function checkInventoryDevices(
  vault: string,
  here: { platform: string; version: string },
) {
  const { inventoryDevices } = await import("./inventory-units");
  const session = await captureCurrentSession();
  const devices = await request(session, vault, "?unit_check=1", undefined, "inventory");
  await applyForCurrentSession(session, async () => {});
  return inventoryDevices(devices, { ...here, account_id: session.accountId ?? "" });
}

export function requestAdjustmentUndo(
  session: SessionSnapshot,
  vault: string,
  id: string,
  input: { expected_revision: number; mutation_id: string },
): Promise<unknown> {
  if (!transactionUUID.test(id)) throw new ResponseError(400);
  return request(session, vault, "/adjustment/" + id + "/undo", input, "inventory");
}

async function pull(session: SessionSnapshot, vault: string) {
  const cursors = await transactionPullCursors(session, vault);
  let after = cursors.transactions;
  let first = true;
  for (;;) {
    const check = beginTransactionCheck();
    let page;
    try {
      page = await request(session, vault, "?after=" + after);
    } catch (err) {
      if (err instanceof ResponseError && (err.status === 401 || err.status === 403)) {
        const fullSeat = err.code === "transaction_forbidden";
        if (err.status === 403 && !fullSeat && !deniesBookAccess(err.code)) throw err;
        await applyForCurrentSession(session, async () =>
          setTransactionAccess(session, vault, check, false, false),
        );
        // A book can be fully readable without permission to read the cashbook.
        if (err.status === 401) throw err;
        await setBookDenied(session, vault, !fullSeat);
        notifyTransactions(vault);
        if (fullSeat) return false;
      }
      throw err;
    }
    if (
      !Array.isArray(page?.transactions) ||
      page.transactions.length > 250 ||
      !Array.isArray(page.permissions) ||
      !page.permissions.every((p: unknown) => typeof p === "string") ||
      typeof page.has_more !== "boolean" ||
      (page.has_more && !page.transactions.length)
    )
      throw new Error("Invalid transaction page");
    const replacements = page.supports_bill_replacements === true;
    const costs = page.can_access_transactions === true && page.supports_stock_costs === true &&
      typeof page.can_read_inventory === "boolean";
    if (costs && await updateTransactionCostVisibility(session, vault, page.can_read_inventory))
      cursors.costs = 0;
    // Probe at the ordinary cursor. Rewind at most once per pull, and only
    // for fields this server can supply. Later gaps wait for the next pull.
    if (first) {
      first = false;
      const resume = Math.min(
        after, replacements ? cursors.replacements : after, costs ? cursors.costs : after,
      );
      if (resume < after) {
        after = resume;
        continue;
      }
    }
    const start = after;
    const records: TransactionRecord[] = [];
    const ids = new Set<string>();
    for (const value of page.transactions) {
      const row = transactionRecord(value);
      if (row.revision <= after || ids.has(row.id)) throw new Error("Invalid transaction cursor");
      ids.add(row.id);
      after = row.revision;
      records.push(row);
    }
    // Only a contiguous run of capable pages proves coverage. A capable
    // final page cannot fill a hole left by a legacy server in the middle.
    const covered = (through: number, supported: boolean) => {
      if (through < start || after === start) return through;
      if (!supported) return start;
      return Math.max(through, after);
    };
    cursors.replacements = covered(cursors.replacements, replacements);
    cursors.costs = covered(cursors.costs, costs);
    cursors.transactions = Math.max(cursors.transactions, after);
    try {
      const owner = await receiveTransactions(
        session,
        vault,
        records,
        page.permissions,
        page.can_access_transactions,
        cursors,
      );
      await applyForCurrentSession(session, async () =>
        setTransactionAccess(session, vault, check, true, owner),
      );
    } catch (error) {
      if (error instanceof TransactionAccessError)
        await applyForCurrentSession(session, async () =>
          setTransactionAccess(session, vault, check, false, false),
        );
      throw error;
    }
    if (!page.has_more)
      return {
        supportsCash: page.supports_cashbook === true,
        supportsHawalas: page.supports_hawalas === true,
        supportsLinks: page.supports_bill_links === true,
        supportsReplacements: replacements,
        supportsBillCosts: page.supports_bill_costs === true,
        supportsQuotes: page.supports_bill_quotes === true,
        supportsDetails: page.supports_bill_details === true,
        supportsCosts: page.supports_stock_costs === true,
      };
    // Skip any already downloaded range that can no longer extend either
    // checkpoint on this pass. Ordinary changes still follow the main cursor.
    if (after < cursors.transactions)
      after = Math.min(
        cursors.transactions,
        cursors.replacements >= after ? cursors.replacements : cursors.transactions,
        cursors.costs >= after ? cursors.costs : cursors.transactions,
      );
  }
}

async function pullInventory(session: SessionSnapshot, vault: string) {
  let after = await inventoryCursor(session, vault);
  let refreshing: boolean | undefined;
  for (;;) {
    const page = await request(session, vault, "?after=" + after, undefined, "inventory");
    if (
      !Array.isArray(page?.records) ||
      page.records.length > 250 ||
      typeof page.has_more !== "boolean" ||
      (page.has_more && !page.records.length)
    )
      throw new Error("Invalid inventory page");
    const supportsUndo = page.supports_adjustment_undo === true;
    if (!supportsUndo && refreshing) {
      // A different server may answer the next page. Keep the last supported
      // checkpoint rather than advancing past records that lack their links.
      await receiveInventory(session, vault, [], false, false);
      return;
    }
    if (!supportsUndo) refreshing = undefined;
    if (supportsUndo && refreshing === undefined) {
      const refreshAfter = await inventoryUndoRefreshCursor(session, vault);
      refreshing = refreshAfter !== null;
      if (refreshAfter !== null && after !== refreshAfter) {
        after = refreshAfter;
        continue;
      }
    }
    const records: InventoryRecord[] = [];
    for (const value of page.records) {
      const row = inventoryRecord(value);
      if (row.revision <= after) throw new Error("Invalid inventory cursor");
      after = row.revision;
      records.push(row);
    }
    const undoRefresh = refreshing && supportsUndo ? { after, complete: !page.has_more } : undefined;
    await receiveInventory(
      session, vault, records, !refreshing || undoRefresh?.complete === true,
      supportsUndo && (!refreshing || undoRefresh?.complete === true), undoRefresh,
    );
    if (!page.has_more) {
      await saveTransactionStock(
        session,
        vault,
        page.transaction_stock_milli,
        page.permissions,
        page.transaction_stock_factors,
      );
    }
    if (!page.has_more) return;
  }
}

async function exchangeInventory(session: SessionSnapshot, vault: string) {
  try {
    await pullInventory(session, vault);
  } catch (err) {
    if (!(err instanceof ResponseError) || err.status !== 403) throw err;
    // The edge can reject a request before it reaches the book. Only a
    // denial with an access code from the API revokes the local stock view.
    if (
      !deniesBookAccess(err.code) &&
      err.code !== "inventory_forbidden" &&
      err.code !== "pro_required"
    )
      throw err;
    await setInventoryDenied(session, vault);
    return;
  }
  if (!hasGold()) return;
  const skip = new Set<string>();
  for (let count = 0; count < 100; count++) {
    const record = await nextInventory(session, vault, skip);
    if (!record) return;
    const { kind, id, revision, ...fields } = record;
    try {
      const saved = inventoryRecord(
        await request(
          session,
          vault,
          "/" + kind + "/" + id,
          { ...fields, base_revision: revision },
          "inventory",
        ),
      );
      if (
        saved.kind !== kind ||
        saved.id !== id ||
        saved.mutation_id !== record.mutation_id ||
        saved.revision <= revision
      )
        throw new Error("Invalid inventory acknowledgment");
      await receiveInventory(session, vault, [saved], false);
    } catch (err) {
      if (!(err instanceof ResponseError)) throw err;
      if (err.status === 403 && err.code === "pro_required") return;
      // A credit decision or a shared append can finish on a different sync
      // tick. Never let one missing parent starve another product or sale.
      if (
        err.status === 404 &&
        err.code === "tally_missing" &&
        (kind === "private" || kind === "shared")
      ) {
        skip.add(kind + ":" + id);
        continue;
      }
      if (![400, 403, 404, 409, 413, 422].includes(err.status)) throw err;
      await rejectInventory(session, vault, record, err.status === 409);
      if (err.status === 409) await pullInventory(session, vault);
      if (err.status === 403) return;
    }
  }
}

async function exchange(vault: string, includeCash: boolean, includeInventory: boolean) {
  const here = await captureCurrentSession();
  if (!here.accountId || !here.jwt || isLimitedVault(vault)) return;
  // The feed may have left the server before the phone installed a newer
  // snapshot. Pin the entire pass and check again inside each local writer.
  const version = await (await getDb()).getFirstAsync<{ value: string }>(
    "SELECT value FROM app_meta WHERE key=?", "rial_version:" + vault,
  );
  const session = { ...here, rialFeedVersion: version?.value ?? "0" };
  if (includeInventory)
    await import("./vault-api").then((api) => api.listVaults(session)).catch(() => {});
  // Fetch concurrent work and check current access first. No transaction data
  // is sent to older servers that don't yet support the endpoint.
  const access = await pull(session, vault);
  // A rollout can have transaction support before the inventory endpoint.
  // Older servers must never receive a sale stripped of its stock lines.
  let inventoryFailure: unknown;
  if (includeInventory || hasGold()) {
    try {
      await exchangeInventory(session, vault);
    } catch (err) {
      inventoryFailure = err;
    }
  }
  notifyTransactions(vault);
  if (!access) {
    if (inventoryFailure) throw inventoryFailure;
    return;
  }
  const delayed: string[] = [];
  for (let count = 0; count < 100; count++) {
    const next = await nextTransaction(
      session,
      vault,
      !inventoryFailure,
      access.supportsCash,
      access.supportsLinks,
      delayed,
      access.supportsDetails,
      access.supportsCosts,
      access.supportsReplacements,
      access.supportsBillCosts,
    );
    if (!next) break;
    if (next === "blocked") continue;
    const { id, revision, posting, replacement, replaces_bill: _readOnlyLink, ...fields } = next;
    if (replacement === "wait") {
      delayed.push(id);
      continue;
    }
    if (replacement === "changed") {
      await rejectTransaction(session, vault, next, true, "bill_replacement_source_changed");
      continue;
    }
    try {
      if (fields.bill && !access.supportsQuotes) fields.bill = withoutBillQuotes(fields.bill);
      const transaction = { ...fields, base_revision: revision, ...(replacement && { replacement }) };
      const event = posting
        ? await (require("./bill-posting") as typeof import("./bill-posting")).signedBillEvent(
            session,
            vault,
            next,
          )
        : undefined;
      const send = () => event
        ? request(session, vault, "/" + id + "/bill", { transaction, event })
        : request(session, vault, "/" + id, transaction);
      const saved = transactionRecord(await send().catch((err) => {
        // During a rolling deployment a different server can answer the PUT.
        // Only a definitive schema rejection permits a metadata-only retry.
        if (!(err instanceof ResponseError) || err.status !== 400 ||
            err.code !== "invalid_transaction" || !transaction.bill?.items.some((i) => i.price_quote))
          throw err;
        transaction.bill = withoutBillQuotes(transaction.bill);
        return send();
      }));
      if (saved.id !== id || saved.mutation_id !== next.mutation_id || saved.revision <= revision)
        throw new Error("Invalid transaction acknowledgment");
      await receiveTransactions(session, vault, [saved], null);
    } catch (err) {
      // Timeouts, ambiguous errors and lost responses keep the same request
      // intact. The next pull can acknowledge it even if PUT never returned.
      if (
        err instanceof ResponseError &&
        ((err.status === 404 && err.code === "customer_missing") ||
          (err.status === 503 && err.code === "bill_pending"))
      ) {
        delayed.push(id);
        continue;
      }
      // The same during a deployment for a buying price. It is never left out of a sale, so
      // the sale waits for a server that knows it.
      if (err instanceof ResponseError && err.status === 400 && err.code === "invalid_transaction" &&
          !err.knowsBillCosts && fields.bill?.items.some((item) => item.unit_cost_minor !== undefined)) {
        delayed.push(id);
        continue;
      }
      if (err instanceof ResponseError && err.status === 404 && err.code === "product_missing") {
        // The server definitively refused this revision. A corrected SKU or
        // a sale with the line removed must not replay the stale payload.
        await rejectTransaction(session, vault, next, false);
        continue;
      }
      if (!(err instanceof ResponseError) || ![400, 403, 409, 413, 422].includes(err.status))
        throw err;
      await rejectTransaction(session, vault, next, err.status === 409, err.code, err.replacementId, err.sourceId);
      if (err.status === 409 || err.status === 403) await pull(session, vault);
    }
  }
  // Every pass brings the journal along, so it also opens without internet.
  let hawalaFailure: unknown;
  if (access.supportsHawalas) {
    try {
      const { syncHawalas } = require("./hawala-sync") as typeof import("./hawala-sync");
      await syncHawalas(session, vault);
    } catch (err) {
      hawalaFailure = err;
    }
  }
  if (includeCash) {
    if (!access.supportsCash) throw new Error("Cash book sync unavailable");
    const { exchangeCash } = require("./cash-book-sync") as typeof import("./cash-book-sync");
    const check = beginTransactionCheck();
    try {
      await exchangeCash(session, vault, (suffix, body) =>
        request(session, vault, suffix, body, "cashbook"),
      );
    } catch (error) {
      if (
        error instanceof TransactionAccessError ||
        (error instanceof ResponseError && (error.status === 401 || error.status === 403))
      )
        await applyForCurrentSession(session, async () =>
          setTransactionAccess(session, vault, check, false, false),
        );
      throw error;
    }
  }
  notifyTransactions(vault);
  if (inventoryFailure) throw inventoryFailure;
  // The hawala page reports its own problems. The cash book counts hawalas.
  if (hawalaFailure && includeCash) throw hawalaFailure;
}

const active = new Map<string, Promise<void>>();
const again = new Set<string>();
const retryAfterFailure = new Set<string>();
const cashRequested = new Set<string>();
const inventoryRequested = new Set<string>();
export function syncTransactions(
  vault: string,
  includeCash = false,
  includeInventory = false,
  { retryActiveFailure = false }: { retryActiveFailure?: boolean } = {},
): Promise<void> {
  if (includeCash) cashRequested.add(vault);
  if (includeInventory) inventoryRequested.add(vault);
  const existing = active.get(vault);
  if (existing) {
    // Include an edit/poke arriving after this pass read the empty queue.
    again.add(vault);
    if (retryActiveFailure) retryAfterFailure.add(vault);
    return existing;
  }
  const job = (async () => {
    try {
      do {
        again.delete(vault);
        retryAfterFailure.delete(vault);
        const cash = cashRequested.delete(vault);
        const inventory = inventoryRequested.delete(vault);
        try {
          await exchange(vault, cash, inventory);
        } catch (error) {
          // A reconnect can join a request made before the connection returned.
          // Complete its fresh pass before publishing a failure to the books.
          if (!retryAfterFailure.has(vault)) throw error;
          if (cash) cashRequested.add(vault);
          if (inventory) inventoryRequested.add(vault);
        }
      } while (again.has(vault));
    } catch (error) {
      notifyTransactions(vault, "failed");
      throw error;
    } finally {
      active.delete(vault);
      again.delete(vault);
      retryAfterFailure.delete(vault);
      cashRequested.delete(vault);
      inventoryRequested.delete(vault);
    }
  })();
  active.set(vault, job);
  return job;
}

// Retry pending writes even after leaving the page. Also seed a newly opened
// book and occasionally catch up if the user missed a live notification.
export async function flushTransactions(checkBook: string | null = null, asked = false) {
  const session = await captureCurrentSession();
  if (!session.jwt || !session.accountId) return;
  const db = await getDb();
  const books = await db.getAllAsync<{ vault_id: string }>(
    `SELECT DISTINCT vault_id FROM book_transactions WHERE pending IS NOT NULL
       AND problem IS NULL AND account_id IN ('',?)
     UNION SELECT vault_id FROM book_inventory WHERE pending IS NOT NULL
       AND problem IS NULL AND account_id IN ('',?)`,
    session.accountId,
    session.accountId,
  );
  const queue = new Set(books.map((book) => book.vault_id));
  const cash = new Set(
    (
      await db.getAllAsync<{ vault_id: string }>(
        "SELECT DISTINCT vault_id FROM book_cashbook WHERE pending IS NOT NULL AND problem IS NULL AND account_id IN ('',?)",
        session.accountId,
      )
    ).map((row) => row.vault_id),
  );
  for (const id of cash) queue.add(id);
  const { hawalaBooksDue, retryHawalas } =
    require("./hawala-sync") as typeof import("./hawala-sync");
  if (asked) retryHawalas();
  for (const id of await hawalaBooksDue(db, session.accountId)) queue.add(id);
  if (checkBook) queue.add(checkBook);
  for (const vault_id of queue) {
    if (isLimitedVault(vault_id) || active.has(vault_id)) continue;
    await applyForCurrentSession(session, async () => {});
    // The cash book comes along, so that it also opens without internet.
    await syncTransactions(vault_id, cash.has(vault_id) || vault_id === checkBook).catch(() => {});
  }
}
