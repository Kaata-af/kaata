import { readSizeFields, type SizeFields } from "./inventory-units";
import { stockLines, stockSource, stockTotal, type StockLine } from "./inventory-model";
import { isReceiptMethod, type ReceiptMethod } from "./receipt-method";
import type { HLC } from "./hlc";

export type BillItem = SizeFields & { name: string; qty_milli: number; unit_minor: number; product_id?: string; price_quote?: string; unit_cost_minor?: number };
export type Bill = {
  number?: string;
  checkout_id?: string;
  checkout_size?: number;
  discount_bps?: number;
  customer: string;
  customer_id?: string;
  relationship_id?: string;
  entry_id?: string;
  items: BillItem[];
  discount_minor: number;
  paid_minor: number;
};

// Amounts are positive integer hundredths. Only itemized sales can have a linked debt.
export type TransactionInput = {
  kind: "sale" | "income" | "purchase" | "expense";
  amount_minor: number;
  currency: string;
  date: string;
  category: string;
  note: string;
  payment_method?: ReceiptMethod;
  /** Printed names and prices are snapshots. IDs identify actual accounts and stock. */
  bill?: Bill;
  /** Missing preserves previous links on a legacy edit. [] deliberately clears them. */
  stock?: StockLine[];
};

// Only the local outbox carries this clock. The signed debt is admitted with
// the sale on the server and never goes through ordinary ledger push.
export type BillPosting = {
  type: "entry_created" | "entry_amended" | "entry_deleted";
  entry: string;
  relationship: string;
  hlc: HLC;
  recorded: number;
  deferred: boolean;
  refusal?: "credit_limit_exceeded" | "bill_requires_private_customer";
};

export type TransactionRecord = TransactionInput & {
  recorded_at_us?: number;
  id: string;
  revision: number;
  mutation_id: string;
  deleted: boolean;
  replaces_bill?: { id: string; revision: number; mutation_id: string };
  posting?: BillPosting;
};
export type BookTransaction = TransactionRecord & {
  status: "saved" | "pending" | "conflict" | "blocked";
  server?: TransactionRecord;
};

export function isIncome(kind: TransactionInput["kind"]): boolean {
  return kind === "sale" || kind === "income";
}

export function needsReview(row: BookTransaction): boolean {
  return row.status === "blocked" || row.status === "conflict";
}

// A rejected bill (or a credit sale awaiting admission) has no local debt.
// Keep the draft visible for correction but total only the accepted sale.
export function postedSale(row: BookTransaction): BookTransaction | null {
  if (!row.bill || (!needsReview(row) && !row.posting?.deferred)) return row;
  return row.server && !row.server.deleted ? { ...row.server, status: "saved" } : null;
}

// The drawer follows the same accepted copy as the stock it moved.
export function postedCashTransaction(row: BookTransaction): BookTransaction | null {
  const posted = stockSource(row);
  if (posted === row) return row;
  return posted && !posted.deleted ? { ...posted, status: "saved" } : null;
}

// Keep the last server copy separate from the user's latest draft. A request
// that may already have reached the server is frozen until its result is known.
// A second offline edit never changes the body under the first mutation ID.
export type TransactionState = {
  confirmed: TransactionRecord | null;
  pending: TransactionRecord | null;
  sending: TransactionRecord | null;
  problem: "conflict" | "blocked" | null;
};
export type StoredTransaction = {
  id: string;
  confirmed: string | null;
  pending: string | null;
  sending: string | null;
  problem: "conflict" | "blocked" | null;
  account_id: string;
};

export const transactionUUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const kinds = new Set(["sale", "income", "purchase", "expense"]);
const maxMoney = 999999999999;

function text(value: string, max: number) {
  return (
    typeof value === "string" &&
    !/[\u0000\uD800-\uDFFF]/u.test(value) &&
    Array.from(value).length <= max
  );
}

export function billSubtotal(items: readonly BillItem[]): number {
  for (const line of items) {
    if (
      !line ||
      !Number.isSafeInteger(line.qty_milli) ||
      line.qty_milli < 1 ||
      line.qty_milli > 999999999 ||
      !Number.isSafeInteger(line.unit_minor) ||
      line.unit_minor < 1 ||
      line.unit_minor > maxMoney
    )
      return Infinity;
  }
  // Use exactly the same per-line rounding as the inventory editor. The
  // placeholder ID is never stored or interpreted as a product reference.
  const total = stockTotal(items.map((item) => ({ ...item, product_id: "" })));
  return total <= maxMoney ? total : Infinity;
}

export function billNumber(id: string, bill?: Bill) {
  return bill?.number ?? id.replaceAll("-", "").slice(0, 10).toUpperCase();
}

export const billNumberPattern = /^[\p{L}\p{N}][\p{L}\p{N}._/-]{0,31}$/u;

// Round the percentage once, after summing individually rounded lines.
export function billDiscount(subtotal: number, bps: number): number | null {
  if (!Number.isSafeInteger(subtotal) || !Number.isInteger(bps) || bps < 0 || bps >= 10000)
    return null;
  return Number((BigInt(subtotal) * BigInt(bps) + BigInt(5000)) / BigInt(10000));
}

function saleBill(bill: Bill, amount: number, currency: string, stock?: StockLine[]): Bill {
  if (
    !bill ||
    (bill.number !== undefined &&
      (!text(bill.number, 32) || !billNumberPattern.test(bill.number))) ||
    [bill.customer_id, bill.relationship_id, bill.entry_id].some(
      (id) => id !== undefined && (typeof id !== "string" || !transactionUUID.test(id)),
    ) ||
    (bill.checkout_id === undefined
      ? bill.checkout_size !== undefined
      : typeof bill.checkout_id !== "string" ||
        !transactionUUID.test(bill.checkout_id) ||
        !bill.number ||
        !Number.isInteger(bill.checkout_size) ||
        bill.checkout_size! < 2 ||
        bill.checkout_size! > 50 ||
        bill.entry_id !== undefined ||
        bill.paid_minor !== amount) ||
    (bill.relationship_id !== undefined && !bill.customer_id) ||
    (bill.entry_id !== undefined && (!bill.relationship_id || bill.paid_minor === amount)) ||
    !text(bill.customer, 100) ||
    !Array.isArray(bill.items) ||
    bill.items.length < 1 ||
    bill.items.length > 50 ||
    (bill.discount_bps !== undefined &&
      (!bill.discount_bps ||
        billDiscount(billSubtotal(bill.items), bill.discount_bps) !== bill.discount_minor)) ||
    !Number.isSafeInteger(bill.discount_minor) ||
    bill.discount_minor < 0 ||
    !Number.isSafeInteger(bill.paid_minor) ||
    bill.paid_minor < 0 ||
    bill.paid_minor > amount ||
    billSubtotal(bill.items) - bill.discount_minor !== amount
  )
    throw new Error("Invalid bill");
  const items = bill.items.map(({ name, qty_milli, unit_minor, product_id, price_quote, unit_cost_minor, ...fields }) => {
    const size = readSizeFields(fields, qty_milli);
    if (size.size_id && !product_id) throw new Error("Missing product");
    if (!text(name, 100) || !name.trim()) throw new Error("Invalid bill item");
    if (
      product_id !== undefined &&
      (typeof product_id !== "string" || !transactionUUID.test(product_id))
    )
      throw new Error("Invalid product");
    if (unit_cost_minor !== undefined && (
      product_id || !Number.isSafeInteger(unit_cost_minor) || unit_cost_minor < 0 ||
      unit_cost_minor > maxMoney || unit_cost_minor * qty_milli > maxMoney * 1000 + 499
    )) throw new Error("Invalid handwritten cost");
    if (price_quote !== undefined && (
      !product_id || typeof price_quote !== "string" ||
      !/^[A-Z]{3}:(?:1\/)?\d{1,12}(?:\.\d{1,12})?$/.test(price_quote) ||
      price_quote.slice(0, 3) === currency || !/[1-9]/.test(price_quote.slice(4).replace(/^1\//, ""))
    )) throw new Error("Invalid bill quote");
    return { name, qty_milli, unit_minor, ...size, ...(product_id ? { product_id } : {}),
      ...(price_quote && { price_quote }),
      ...(unit_cost_minor !== undefined && { unit_cost_minor }) };
  });
  const products = items.filter((line) => !!line.product_id);
  if (
    (products.length > 0 && products.length !== (stock?.length ?? 0)) ||
    products.some((line, index) => {
      const product = stock?.[index];
      return (
        !product ||
        line.product_id !== product.product_id ||
        line.size_id !== product.size_id ||
        line.size_factor !== product.size_factor ||
        line.size !== product.size ||
        line.qty_milli !== product.qty_milli ||
        line.unit_minor !== product.unit_minor
      );
    })
  )
    throw new Error("Bill stock must match item quantities and prices");
  return {
    ...(bill.number ? { number: bill.number } : {}),
    ...(bill.checkout_id
      ? { checkout_id: bill.checkout_id, checkout_size: bill.checkout_size }
      : {}),
    ...(bill.discount_bps ? { discount_bps: bill.discount_bps } : {}),
    customer: bill.customer,
    ...(bill.customer_id ? { customer_id: bill.customer_id } : {}),
    ...(bill.relationship_id ? { relationship_id: bill.relationship_id } : {}),
    ...(bill.entry_id ? { entry_id: bill.entry_id } : {}),
    items,
    discount_minor: bill.discount_minor,
    paid_minor: bill.paid_minor,
  };
}

export function transactionInput(data: TransactionInput): TransactionInput {
  const { kind, amount_minor, currency, date, category, note, payment_method, bill } = data;
  if (
    !kinds.has(kind) ||
    !Number.isSafeInteger(amount_minor) ||
    amount_minor <= 0 ||
    amount_minor > maxMoney ||
    (payment_method !== undefined && !isReceiptMethod(payment_method)) ||
    (bill !== undefined && kind !== "sale") ||
    typeof currency !== "string" ||
    !/^[A-Z]{3}$/.test(currency) ||
    typeof date !== "string" ||
    !/^(?:19|[2-9]\d)\d{2}-\d{2}-\d{2}$/.test(date) ||
    new Date(date + "T00:00:00Z").toISOString().slice(0, 10) !== date ||
    !text(category, 60) ||
    !text(note, 500)
  )
    throw new Error("Invalid transaction");
  const stock = data.stock === undefined ? undefined : stockLines(data.stock, true);
  if (stock?.length && kind !== "sale" && kind !== "purchase")
    throw new Error("Only sales and purchases can move stock");
  return {
    kind,
    amount_minor,
    currency,
    date,
    category,
    note,
    ...(payment_method ? { payment_method } : {}),
    ...(bill === undefined ? {} : { bill: saleBill(bill, amount_minor, currency, stock) }),
    ...(stock ? { stock } : {}),
  };
}

export function withoutBillCosts(bill: Bill): Bill {
  return { ...bill, items: bill.items.map(({ unit_cost_minor: _, ...line }) => line) };
}

export function withoutBillQuotes(bill: Bill): Bill {
  return { ...bill, items: bill.items.map(({ price_quote: _, ...line }) => line) };
}

function sameFields(a: TransactionInput, b: TransactionInput, compareCosts = true) {
  // An edit leaves out which split sale the bill is a part of. The server keeps it.
  const split = a.bill?.checkout_id && b.bill?.checkout_id;
  // The same mutation may have been saved on a pre-quote server.
  const fields = (row: TransactionInput) => transactionInput({
    ...row,
    bill:
      row.bill && {
        ...(compareCosts ? row.bill : withoutBillCosts(withoutBillQuotes(row.bill))),
        ...(!split && { checkout_id: undefined, checkout_size: undefined }),
      },
    stock: compareCosts ? row.stock ?? [] : stockLines(row.stock ?? []),
  });
  return JSON.stringify(fields(a)) === JSON.stringify(fields(b));
}

export function transactionRecord(value: unknown, allowLocal = false): TransactionRecord {
  const row = value as TransactionRecord;
  if (
    !row ||
    typeof row.id !== "string" ||
    !transactionUUID.test(row.id) ||
    typeof row.mutation_id !== "string" ||
    !transactionUUID.test(row.mutation_id) ||
    !Number.isSafeInteger(row.revision) ||
    row.revision < (allowLocal ? 0 : 1) ||
    typeof row.deleted !== "boolean"
  )
    throw new Error("Invalid transaction record");
  const link = row.replaces_bill;
  if (link !== undefined && (!link || !row.bill || row.kind !== "sale" ||
    !transactionUUID.test(link.id) || link.id === row.id ||
    !Number.isSafeInteger(link.revision) || link.revision < 1 || !transactionUUID.test(link.mutation_id)))
    throw new Error("Invalid bill replacement link");
  return {
    ...transactionInput(row),
    id: row.id,
    mutation_id: row.mutation_id,
    revision: row.revision,
    ...(!allowLocal && row.stock?.length && Number.isSafeInteger(row.recorded_at_us) &&
      { recorded_at_us: row.recorded_at_us }),
    deleted: row.deleted,
    ...(link && { replaces_bill: { id: link.id, revision: link.revision, mutation_id: link.mutation_id } }),
  };
}

export function decodeTransaction(row: StoredTransaction): TransactionState {
  const read = (raw: string | null, local: boolean) => {
    if (raw === null) return null;
    const parsed = JSON.parse(raw);
    const record = transactionRecord(parsed, local);
    if (local && parsed.posting !== undefined) {
      const p = parsed.posting as BillPosting;
      if (
        !record.bill ||
        !p ||
        !["entry_created", "entry_amended", "entry_deleted"].includes(p.type) ||
        !transactionUUID.test(p.entry) ||
        !transactionUUID.test(p.relationship) ||
        !p.hlc ||
        !Number.isSafeInteger(p.hlc.pms) ||
        p.hlc.pms < 1 ||
        !Number.isSafeInteger(p.hlc.l) ||
        p.hlc.l < 0 ||
        !transactionUUID.test(p.hlc.did) ||
        !Number.isSafeInteger(p.recorded) ||
        p.recorded < 1 ||
        typeof p.deferred !== "boolean"
      )
        throw new Error("Invalid bill posting");
      record.posting = p;
    }
    if (record.id !== row.id) throw new Error("Wrong transaction");
    return record;
  };
  const confirmed = read(row.confirmed, false);
  const pending = read(row.pending, true);
  const sending = read(row.sending, true);
  if (
    (!pending && (!confirmed || sending || row.problem)) ||
    (sending && (sending.revision !== (confirmed?.revision ?? 0) || row.problem)) ||
    (pending && !row.problem && pending.revision !== (confirmed?.revision ?? 0)) ||
    (row.problem !== null && row.problem !== "blocked" && row.problem !== "conflict")
  )
    throw new Error("Inconsistent transaction");
  return { confirmed, pending, sending, problem: row.problem };
}

export function visibleTransaction(state: TransactionState): BookTransaction | null {
  const { confirmed, pending, problem } = state;
  if (!pending) return confirmed && !confirmed.deleted ? { ...confirmed, status: "saved" } : null;
  return {
    ...pending,
    revision: confirmed?.revision ?? 0,
    status: problem ?? "pending",
    ...((problem || pending.posting?.deferred) && confirmed ? { server: confirmed } : {}),
  };
}

export function confirmedState(confirmed: TransactionRecord | null): TransactionState {
  return { confirmed, pending: null, sending: null, problem: null };
}

export function mergeTransaction(
  state: TransactionState,
  remote: TransactionRecord,
): TransactionState {
  const { confirmed, pending, sending } = state;
  if (!remote.replaces_bill && confirmed?.replaces_bill)
    remote = { ...remote, replaces_bill: confirmed.replaces_bill };
  if (confirmed && remote.revision <= confirmed.revision) {
    // Cost visibility can change while the saved transaction stays immutable.
    if (
      remote.revision === confirmed.revision &&
      remote.mutation_id === confirmed.mutation_id &&
      remote.deleted === confirmed.deleted &&
      (!sameFields(confirmed, remote) || (!confirmed.replaces_bill && !!remote.replaces_bill) ||
        (confirmed.recorded_at_us === undefined && remote.recorded_at_us !== undefined)) &&
      sameFields(confirmed, remote, false)
    ) return { ...state, confirmed: remote };
    return state;
  }
  if (!pending || (pending.deleted && remote.deleted)) return confirmedState(remote);
  const matches = (draft: TransactionRecord) =>
    remote.mutation_id === draft.mutation_id &&
    remote.deleted === draft.deleted &&
    // A cost can be redacted in the acknowledgement after a role change.
    sameFields(remote, draft, false);
  if (matches(pending)) return confirmedState(remote);
  if (sending && matches(sending) && !remote.deleted) {
    // Only rebase over our own acknowledged change. Deletes must repeat the
    // exact fields at the revision being removed, even after an offline edit.
    return {
      confirmed: remote,
      sending: null,
      problem: null,
      pending: pending.deleted
        ? { ...remote, mutation_id: pending.mutation_id, deleted: true }
        : { ...pending, revision: remote.revision },
    };
  }
  return { confirmed: remote, pending, sending: null, problem: "conflict" };
}

export class TransactionChangedError extends Error {
  readonly code = "changed";

  constructor(message = "Transaction changed") {
    super(message);
  }
}

export function matchesTransactionVersion(
  current: BookTransaction | null | undefined,
  expected: BookTransaction,
): boolean {
  if (!current || current.mutation_id !== expected.mutation_id) return false;
  if (current.revision === expected.revision && current.status === expected.status) return true;
  // An editor can stay open while the same local mutation gets its server
  // revision. Acknowledgment alone does not invalidate the user's form.
  return expected.status === "pending" &&
    (current.status === "saved" || current.status === "pending") &&
    current.deleted === expected.deleted && sameFields(current, expected);
}

export function changeTransaction(
  state: TransactionState,
  original: BookTransaction | undefined,
  edit: TransactionInput | "delete" | "discard",
  id: string,
  mutation: string,
): TransactionState {
  const current = visibleTransaction(state);
  const { confirmed, pending, sending } = state;
  if (
    original
      ? !matchesTransactionVersion(current, original)
      : !!confirmed || !!pending || typeof edit === "string"
  )
    throw new TransactionChangedError();
  if (edit === "discard") {
    if (!state.problem) throw new Error("Unconfirmed request");
    return confirmedState(confirmed);
  }
  if (confirmed?.deleted || (pending?.deleted && !state.problem))
    throw new TransactionChangedError("Transaction removed");
  if (edit === "delete" && !confirmed && !sending) return confirmedState(null);
  const data: TransactionInput =
    edit === "delete"
      ? (confirmed ?? sending)!
      : {
          ...edit,
          stock: edit.stock === undefined ? original?.stock : edit.stock,
          payment_method:
            edit.payment_method === undefined ? original?.payment_method : edit.payment_method,
          bill: edit.bill === undefined ? original?.bill : edit.bill,
        };
  if (
    edit !== "delete" &&
    original?.bill &&
    edit.bill === undefined &&
    (edit.currency !== original.currency ||
      edit.amount_minor !== original.amount_minor ||
      edit.kind !== original.kind ||
      JSON.stringify(data.stock ?? []) !== JSON.stringify(original.stock ?? []))
  )
    throw new Error("Reopen the bill to change its items or amount");
  const next = transactionRecord(
    {
      ...transactionInput(data),
      id,
      mutation_id: mutation,
      revision: confirmed?.revision ?? 0,
      deleted: edit === "delete",
    },
    true,
  );
  return { confirmed, sending, pending: next, problem: null };
}
