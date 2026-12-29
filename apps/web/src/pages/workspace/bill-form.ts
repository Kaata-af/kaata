// The numbers behind the form of a saved bill: what was typed, what is wrong with it,
// and what it does to the customer's account. The arithmetic is the phone's.
import {
  billBookCopy,
  billStockMatches,
  calculateBill,
  prepareBill,
  startBill,
  type BillDraft,
  type BillRow,
  type ReceiptMethod,
} from "../../lib/mobile-domain";
import type { WebBillEditInput } from "../../lib/web-bill-edit";
import { validTransactionDate, type Transaction } from "../../lib/web-transactions";

export type BillForm = {
  draft: BillDraft;
  method: ReceiptMethod | null;
  category: string;
  note: string;
};
export type BillProblemKey = Extract<
  keyof typeof billBookCopy.en,
  "invalidItem" | "invalidTotal" | "invalidDiscount" | "invalidPaid"
>;

export const isBill = (row: Transaction): row is Transaction & BillRow =>
  row.kind === "sale" && !!row.bill;

export const openBillForm = (row: Transaction & BillRow): BillForm => ({
  draft: startBill(row.currency, row),
  method: row.payment_method ?? null,
  category: row.category,
  note: row.note,
});

/** The products of an old bill can stand in the stock on their own. Nobody knows which
 *  line is which, so its lines stay as they are. */
export const linesFixed = (row: Transaction & BillRow) => !billStockMatches(row);

/** Only a customer of this kaata can owe something, and only on a bill in one part. */
export const mayOwe = ({ bill, amount_minor }: Transaction & BillRow) =>
  !bill.checkout_id &&
  ((!!bill.customer_id && !!bill.relationship_id) || amount_minor > bill.paid_minor);

export type ReadBill =
  | { input: WebBillEditInput; total: number; due: number; problem: null }
  | {
      input: null;
      total: number | null;
      due: number | null;
      problem: BillProblemKey | "date" | "cost";
    };

export function readBillForm({ draft, method }: BillForm): ReadBill {
  const { items, subtotal, discount, bps, total, paid, due, invalidCost } = calculateBill(draft);
  const no = (problem: BillProblemKey | "date" | "cost"): ReadBill => ({ input: null, total, due, problem });
  if (!items.length || items.some((item) => !item.name || !item.qty_milli || !item.unit_minor))
    return no("invalidItem");
  if (invalidCost !== undefined) return no("cost");
  if (!Number.isFinite(subtotal) || !subtotal) return no("invalidTotal");
  if (discount === null || total === null) return no("invalidDiscount");
  if (paid === null || due === null) return no("invalidPaid");
  if (!validTransactionDate(draft.date)) return no("date");
  return {
    input: {
      items,
      date: draft.date,
      paidMinor: paid,
      discountMinor: discount,
      ...(bps ? { discountBps: bps } : {}),
      ...(method ? { paymentMethod: method } : {}),
    },
    total,
    due,
    problem: null,
  };
}

/** What saving does to the customer's account, for the line above Save. */
export function accountEffect(
  row: Transaction & BillRow,
  read: ReadBill,
): "willPost" | "willCorrect" | "willClear" | null {
  if (!read.input) return null;
  const before = row.amount_minor - row.bill.paid_minor;
  if (!row.bill.entry_id)
    return read.due > 0 && (read.due !== before || read.input.date !== row.date) ? "willPost" : null;
  if (!read.due) return "willClear";
  return read.due !== before || read.input.date !== row.date ? "willCorrect" : null;
}

// A confirmed deletion can be recorded again as a new sale. Never carry a
// checkout ID, event ID, or balance link across to the new transaction.
export function newBillInput(
  row: Transaction & BillRow,
  form: BillForm,
  customer?: { user_id: string; relationship_id: string; name: string },
): ReturnType<typeof prepareBill> {
  const { draft } = form;
  const costs = new Map(
    row.stock?.map((item) => [item.product_id + (item.size_id ?? ""), item.unit_cost_minor]),
  );
  const prepared = prepareBill(
    {
      ...draft,
      note: form.note.trim(),
      items: draft.items.map((line) => {
        const minor = line.productId ? costs.get(line.productId + (line.size_id ?? "")) : undefined;
        return minor === undefined
          ? line
          : { ...line, catalogCost: { currency: row.currency, minor } };
      }),
    },
    undefined,
    customer
      ? [
          {
            name: customer.name,
            id: customer.user_id,
            phone: null,
            shared: false,
            balances: [],
          },
        ]
      : [],
  );
  if ("error" in prepared) return prepared;
  const input = prepared.input;
  return { input: {
    ...input,
    category: form.category.trim(),
    payment_method: form.method ?? row.payment_method ?? input.payment_method,
    bill: { ...input.bill!, ...(customer && { relationship_id: customer.relationship_id }) },
  } };
}
