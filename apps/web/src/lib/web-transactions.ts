import { withoutBillCosts, withoutBillQuotes } from "../../../mobile/lib/transaction-model";
import {
  getWebSession,
  isSameWebSession,
  WebApiError,
  webRequest,
  type WebSession,
} from "./web-auth";
import type { WebVault } from "./web-ledger";
import { limitedWebBook } from "./web-visibility";
import {
  stockLines,
  transactionInput,
  transactionRecord,
  transactionUUID,
  type TransactionInput,
  type TransactionRecord,
} from "./mobile-domain";

export const transactionKinds = ["sale", "income", "purchase", "expense"] as const;
export type TransactionKind = TransactionInput["kind"];
export type Transaction = TransactionRecord;
export type TransactionChange = Omit<Transaction, "revision"> & { base_revision: number };
type TransactionPage = {
  can_access_transactions?: boolean;
  transactions: Transaction[];
  has_more: boolean;
  permissions: string[];
  can_read_inventory?: boolean;
};
type Context = { session: WebSession; vaultID: string; signal: AbortSignal };

type Book = Pick<
  WebVault,
  "vault_id" | "role" | "archived_at_ms" | "visibility" | "can_access_transactions"
>;

export function transactionAccess(book: Book, permissions: readonly string[]) {
  return bookToolAccess(
    book,
    permissions,
    book.can_access_transactions === true ||
      (book.role === "owner" && book.can_access_transactions == null),
  );
}

// Inventory follows the same write permissions, independently of access to income and expenses.
export function bookToolAccess(ledger: Book, permissions: readonly string[], granted: boolean) {
  const visible = granted && ledger.archived_at_ms == null && !limitedWebBook(ledger);
  const editor = visible && ["editor", "manager", "owner"].includes(ledger.role);
  return {
    visible,
    create:
      (editor || (visible && ledger.role === "clerk")) && permissions.includes("entry.create"),
    amend: editor && permissions.includes("entry.amend"),
    delete: editor && permissions.includes("entry.delete"),
  };
}

export function validTransactionDate(date: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || date < "1900-01-01") return false;
  const parsed = new Date(date + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function route(ctx: Context) {
  if (ctx.signal.aborted || !isSameWebSession(getWebSession(), ctx.session))
    throw new DOMException("Session changed", "AbortError");
  if (!transactionUUID.test(ctx.vaultID)) throw new Error("Invalid book");
  return `/v1/vaults/${ctx.vaultID}/transactions`;
}

// Only advance the read cursor after all pages succeed. A PUT may have a
// higher revision than unread changes from other devices, so it never advances it.
export async function readTransactions(ctx: Context, after: number, owner = false) {
  const rows: Transaction[] = [];
  for (;;) {
    const page = await webRequest<TransactionPage>(`${route(ctx)}?after=${after}`, {
      headers: { "X-Kaata-Inventory-Units": "2" },
      signal: ctx.signal,
    });
    route(ctx);
    // During a rolling deployment a member must never accept a response from
    // a server that predates per-member grants, even after a newer listing.
    if (page.can_access_transactions !== true && !(owner && page.can_access_transactions == null))
      throw new WebApiError("Transaction permission required.", 403, "transaction_forbidden");
    if (
      !Array.isArray(page.transactions) ||
      !Array.isArray(page.permissions) ||
      typeof page.has_more !== "boolean" ||
      (page.has_more && !page.transactions.length)
    )
      throw new Error("Invalid transaction page");
    for (const value of page.transactions) {
      const row = transactionRecord(value);
      if (row.revision <= after) throw new Error("Invalid transaction revision");
      rows.push(row);
      after = row.revision;
    }
    // The server leaves product costs out of the rows for anyone else.
    if (!page.has_more)
      return {
        after,
        rows,
        permissions: page.permissions,
        canReadCosts: page.can_read_inventory === true,
      };
  }
}

export function transactionChange(
  original: Transaction | null,
  values: TransactionInput | null,
): TransactionChange {
  if (!values && !original) throw new Error("Missing transaction");
  return {
    id: original?.id ?? crypto.randomUUID(),
    mutation_id: crypto.randomUUID(),
    base_revision: original?.revision ?? 0,
    ...transactionInput(values ?? original!),
    deleted: !values,
  };
}

// The server keeps the payment method, bill and products that an edit leaves
// out. It also keeps what the products cost, and hides that from seats without
// inventory access. A deleted sale gets back the exchange rates that an older
// page left out. None of this makes the answer another transaction.
function savedFields(row: TransactionInput, kept: TransactionInput) {
  const bill = row.bill ?? kept.bill;
  return JSON.stringify(
    transactionInput({
      ...row,
      payment_method: row.payment_method ?? kept.payment_method,
      bill: bill && withoutBillCosts(withoutBillQuotes(bill)),
      stock: stockLines(row.stock ?? kept.stock ?? []),
    }),
  );
}

export function confirmsTransaction(saved: Transaction, change: TransactionChange) {
  return (
    saved.id === change.id &&
    saved.mutation_id === change.mutation_id &&
    saved.deleted === change.deleted &&
    saved.revision > change.base_revision &&
    savedFields(saved, saved) === savedFields(change, saved)
  );
}

export async function saveTransaction(ctx: Context, change: TransactionChange) {
  const { id, ...body } = change;
  transactionRecord({ ...change, revision: body.base_revision }, true);
  const saved = await webRequest<Transaction>(`${route(ctx)}/${id}`, {
    method: "PUT",
    body: JSON.stringify(body),
    headers: { "X-Kaata-Inventory-Units": "2" },
    signal: ctx.signal,
  });
  route(ctx);
  if (!confirmsTransaction(saved, change)) throw new Error("Unconfirmed transaction");
  return transactionRecord(saved);
}

export async function saveTransactionCheckout(ctx: Context, changes: readonly TransactionChange[]) {
  const checkoutID = changes[0]?.bill?.checkout_id;
  if (!checkoutID || !transactionUUID.test(checkoutID)) throw new Error("Invalid checkout");
  for (const change of changes)
    transactionRecord({ ...change, revision: change.base_revision }, true);
  const { transactions } = await webRequest<{ transactions: Transaction[] }>(
    `${route(ctx)}/checkouts/${checkoutID}`,
    {
      method: "POST",
      body: JSON.stringify({ changes }),
      headers: { "X-Kaata-Inventory-Units": "2" },
      signal: ctx.signal,
    },
  );
  route(ctx);
  if (transactions?.length !== changes.length) throw new Error("Unconfirmed checkout");
  const byID = new Map(transactions.map((row) => [row.id, row]));
  return changes.map((change) => {
    const row = byID.get(change.id);
    if (!row || !confirmsTransaction(row, change)) throw new Error("Unconfirmed checkout");
    return transactionRecord(row);
  });
}
