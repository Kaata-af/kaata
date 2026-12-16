import { getBackendUrl } from "./api";
import { applyForCurrentSession, captureCurrentSession, type SessionSnapshot } from "./auth";
import { getDb, isLimitedVault } from "./db-tx";
import { transactionRecord, transactionUUID, type TransactionRecord } from "./transaction-model";
import {
  denyTransactionAccess,
  nextTransaction,
  receiveTransactions,
  rejectTransaction,
  transactionCursor,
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

class ResponseError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
  ) {
    super("Transaction request failed");
  }
}
async function request(session: SessionSnapshot, vault: string, suffix: string, body?: unknown) {
  if (!transactionUUID.test(vault) || !session.jwt || !session.accountId)
    throw new ResponseError(401);
  const url = (await getBackendUrl()) + "/v1/vaults/" + vault + "/transactions" + suffix;
  await applyForCurrentSession(session, async () => {});
  if (isLimitedVault(vault)) throw new ResponseError(403);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch(url, {
      method: body ? "PUT" : "GET",
      headers: {
        Authorization: "Bearer " + session.jwt,
        "Cache-Control": "no-store",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    if (!response.ok) {
      const reason = await response.json().catch(() => null);
      throw new ResponseError(response.status, reason?.error_code);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function pull(session: SessionSnapshot, vault: string) {
  let after = await transactionCursor(session, vault);
  for (;;) {
    let page;
    try {
      page = await request(session, vault, "?after=" + after);
    } catch (err) {
      if (err instanceof ResponseError && err.status === 403 && err.code !== "vault_unknown") {
        await denyTransactionAccess(session, vault);
        notifyTransactions(vault);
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
    const records: TransactionRecord[] = [];
    const ids = new Set<string>();
    for (const value of page.transactions) {
      const row = transactionRecord(value);
      if (row.revision <= after || ids.has(row.id)) throw new Error("Invalid transaction cursor");
      ids.add(row.id);
      after = row.revision;
      records.push(row);
    }
    await receiveTransactions(session, vault, records, page.permissions);
    if (!page.has_more) return;
  }
}

async function exchange(vault: string) {
  const session = await captureCurrentSession();
  if (!session.accountId || !session.jwt || isLimitedVault(vault)) return;
  // Fetch concurrent work and check current access first. No transaction data
  // is sent to older servers that don't yet support the endpoint.
  await pull(session, vault);
  notifyTransactions(vault);
  for (let count = 0; count < 100; count++) {
    const next = await nextTransaction(session, vault);
    if (!next) break;
    if (next === "blocked") continue;
    const { id, revision, ...fields } = next;
    try {
      const saved = transactionRecord(
        await request(session, vault, "/" + id, {
          ...fields,
          base_revision: revision,
        }),
      );
      if (saved.id !== id || saved.mutation_id !== next.mutation_id || saved.revision <= revision)
        throw new Error("Invalid transaction acknowledgment");
      await receiveTransactions(session, vault, [saved], null);
    } catch (err) {
      // Timeouts, ambiguous errors and lost responses keep the same request
      // intact. The next pull can acknowledge it even if PUT never returned.
      if (!(err instanceof ResponseError) || ![400, 403, 409, 413, 422].includes(err.status))
        throw err;
      await rejectTransaction(session, vault, next, err.status === 409);
      if (err.status === 409 || err.status === 403) await pull(session, vault);
    }
  }
  notifyTransactions(vault);
}

const active = new Map<string, Promise<void>>();
const again = new Set<string>();
export function syncTransactions(vault: string): Promise<void> {
  const existing = active.get(vault);
  if (existing) {
    // Include an edit/poke arriving after this pass read the empty queue.
    again.add(vault);
    return existing;
  }
  const job = (async () => {
    try {
      do {
        again.delete(vault);
        await exchange(vault);
      } while (again.has(vault));
    } catch (error) {
      notifyTransactions(vault, "failed");
      throw error;
    } finally {
      active.delete(vault);
      again.delete(vault);
    }
  })();
  active.set(vault, job);
  return job;
}

// Retry pending writes even after leaving the page. Also seed a newly opened
// book and occasionally catch up if the user missed a live notification.
export async function flushTransactions(checkBook: string | null = null) {
  const session = await captureCurrentSession();
  if (!session.jwt || !session.accountId) return;
  const db = await getDb();
  const books = await db.getAllAsync<{ vault_id: string }>(
    `SELECT DISTINCT vault_id FROM book_transactions WHERE pending IS NOT NULL
       AND problem IS NULL AND account_id IN ('',?)`,
    session.accountId,
  );
  const queue = new Set(books.map((book) => book.vault_id));
  if (checkBook) queue.add(checkBook);
  for (const vault_id of queue) {
    if (isLimitedVault(vault_id) || active.has(vault_id)) continue;
    await applyForCurrentSession(session, async () => {});
    await syncTransactions(vault_id).catch(() => {});
  }
}
