import { formatQuantity, parseQuantity } from "./inventory-model";
import { parsePrice } from "./inventory-view";
import { fromMinorUnits } from "./money";
import { isMetal, isReceiptMethod, type ReceiptMethod } from "./receipt-method";
import { normalize } from "./search";
import {
  billSubtotal,
  transactionInput,
  type Bill,
  type BillItem,
  type BookTransaction,
  type TransactionInput,
} from "./transaction-model";
import { formatTransactionAmount, needsReview, transactionDay } from "./transaction-view";

export type BillRow = BookTransaction & { bill: Bill };
export type DraftLine = { key: number; name: string; quantity: string; price: string };
export type BillDraft = {
  customer: string;
  date: string;
  currency: string;
  items: DraftLine[];
  discount: string;
  // null tracks the total while adding items. An explicit zero means unpaid.
  paid: string | null;
  method?: ReceiptMethod;
};

export function blankLine(key: number): DraftLine {
  return { key, name: "", quantity: "1", price: "" };
}

export function startBill(currency: string, row?: BillRow): BillDraft {
  const bill = row?.bill;
  return {
    currency: row?.currency ?? currency,
    date: row?.date ?? transactionDay(Date.now()),
    customer: bill?.customer ?? "",
    items: bill?.items.map((item, key) => ({
      key,
      name: item.name,
      quantity: formatQuantity(item.qty_milli),
      price: String(fromMinorUnits(item.unit_minor)),
    })) ?? [blankLine(0)],
    discount: bill?.discount_minor ? String(fromMinorUnits(bill.discount_minor)) : "",
    paid:
      bill && bill.paid_minor !== row?.amount_minor
        ? String(fromMinorUnits(bill.paid_minor))
        : null,
    method: row ? row.payment_method : "cash",
  };
}

export function readBillLine(line: DraftLine): BillItem {
  return {
    name: line.name.trim(),
    qty_milli: parseQuantity(line.quantity) ?? 0,
    unit_minor: parsePrice(line.price) ?? 0,
  };
}

export function calculateBill(draft: BillDraft) {
  const items = draft.items.map(readBillLine);
  const subtotal = billSubtotal(items);
  const discount = parsePrice(draft.discount);
  const total =
    Number.isFinite(subtotal) && discount !== null && discount < subtotal
      ? subtotal - discount
      : null;
  const paid = draft.paid == null ? total : draft.paid.trim() ? parsePrice(draft.paid) : null;
  const due = total !== null && paid !== null && paid <= total ? total - paid : null;
  return { items, subtotal, discount, total, paid, due };
}

export type BillProblem =
  | "invalidCustomer"
  | "invalidItem"
  | "invalidTotal"
  | "invalidDiscount"
  | "invalidPaid"
  | "invalidMethod"
  | "invalidCurrency";

export function prepareBill(
  draft: BillDraft,
  original?: BillRow,
): { input: TransactionInput } | { error: BillProblem; line?: number } {
  const { items, subtotal, total, discount, paid, due } = calculateBill(draft);
  if (!draft.currency || isMetal(draft.currency)) return { error: "invalidCurrency" };
  const customer = draft.customer.trim();
  if (Array.from(customer).length > 100) return { error: "invalidCustomer" };
  const invalid = items.findIndex(
    (item) =>
      !item.name || Array.from(item.name).length > 100 || !item.qty_milli || !item.unit_minor,
  );
  if (invalid >= 0) return { error: "invalidItem", line: invalid + 1 };
  if (!Number.isFinite(subtotal) || !subtotal || items.length > 50)
    return { error: "invalidTotal" };
  if (discount === null || total === null) return { error: "invalidDiscount" };
  if (paid === null || due === null) return { error: "invalidPaid" };
  if (paid > 0 && !isReceiptMethod(draft.method)) return { error: "invalidMethod" };
  try {
    return {
      input: transactionInput({
        kind: "sale",
        currency: draft.currency,
        amount_minor: total,
        date: draft.date,
        category: original?.category ?? "",
        note: original?.note ?? "",
        payment_method: draft.method,
        bill: { customer, items, discount_minor: discount, paid_minor: paid },
      }),
    };
  } catch {
    return { error: "invalidTotal" };
  }
}

export function billNumber(id: string) {
  return id.replaceAll("-", "").slice(0, 10).toUpperCase();
}

export function listBills(rows: readonly BookTransaction[], query: string) {
  const terms = normalize(query).replace(/^#/, "").split(/\s+/).filter(Boolean);
  return rows
    .filter((row): row is BillRow => {
      if (!row.bill || (row.deleted && !needsReview(row))) return false;
      if (!terms.length) return true;
      const text = normalize(
        [
          billNumber(row.id),
          row.bill.customer,
          row.date,
          row.currency,
          formatTransactionAmount(row.amount_minor).replaceAll(",", ""),
          ...row.bill.items.map((item) => item.name),
        ].join(" "),
      );
      return terms.every((term) => text.includes(term));
    })
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        Number(a.status === "saved") - Number(b.status === "saved") ||
        b.revision - a.revision,
    );
}

export function canShareBill(row: BookTransaction | undefined): row is BillRow {
  return !!row?.bill && !row.deleted && !needsReview(row);
}
