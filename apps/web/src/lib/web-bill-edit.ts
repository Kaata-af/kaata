import { billSubtotal, type BillItem } from "../../../mobile/lib/transaction-model";
import { stockLines, transactionUUID, type ReceiptMethod } from "./mobile-domain";
import { getWebSession, isSameWebSession, WebApiError, type WebSession } from "./web-auth";
import type { WebLedger } from "./web-ledger";
import { WebLedgerError } from "./web-ledger-protocol";
import { saveSales } from "./web-record-saves";
import type { BillBalanceCorrection } from "./web-records";
import { transactionChange, validTransactionDate, type Transaction, type TransactionChange } from "./web-transactions";

export type WebBillEditInput = {
  items: readonly BillItem[];
  date: string;
  paidMinor: number;
  discountMinor: number;
  discountBps?: number;
  paymentMethod?: ReceiptMethod;
};

export type PreparedWebBillEdit = {
  change: TransactionChange;
  baseMutationId: string;
  balanceCorrection?: BillBalanceCorrection;
};

export type WebBillEditReason =
  | "changed" | "not_bill" | "invalid" | "checkout_payment_locked"
  | "private_customer_required" | "forbidden" | "pro_required" | "credit_limit_exceeded"
  | "product_missing" | "pending" | "unavailable";
type Failure = { ok: false; reason: WebBillEditReason };
export type WebBillEditResult = { ok: true; state: "saved" | "pending"; bill: Transaction } | Failure;
type Place = { session: WebSession; ledger: WebLedger; signal: AbortSignal };

/** Build one stable mutation for the sale revision the editor opened. */
export function prepareWebBillEdit(
  expected: Transaction,
  input: WebBillEditInput,
): { ok: true; edit: PreparedWebBillEdit } | Failure {
  const previous = expected.bill;
  if (expected.kind !== "sale" || !previous) return { ok: false, reason: "not_bill" };
  if (expected.deleted || !Number.isSafeInteger(expected.revision) || expected.revision < 1 ||
      !transactionUUID.test(expected.id) || !transactionUUID.test(expected.mutation_id))
    return { ok: false, reason: "changed" };
  try {
    const items = input.items.map((item) => ({ ...item }));
    const amount = billSubtotal(items) - input.discountMinor;
    const due = amount - input.paidMinor;
    if (!validTransactionDate(input.date) || !Number.isSafeInteger(amount) || amount <= 0 ||
        !Number.isSafeInteger(input.paidMinor) || input.paidMinor < 0 || due < 0)
      return { ok: false, reason: "invalid" };
    if (previous.checkout_id && due !== 0) return { ok: false, reason: "checkout_payment_locked" };

    const oldDue = expected.amount_minor - previous.paid_minor;
    const { entry_id: oldEntry, ...billDetails } = previous;
    let entryId = oldEntry;
    let balanceCorrection: BillBalanceCorrection | undefined;
    if (oldEntry && due === 0) {
      entryId = undefined;
      balanceCorrection = { type: "entry_deleted", entryId: oldEntry };
    } else if (oldEntry && (due !== oldDue || input.date !== expected.date)) {
      balanceCorrection = { type: "entry_amended", entryId: oldEntry };
    } else if (!oldEntry && due > 0 && (due !== oldDue || input.date !== expected.date)) {
      if (!previous.customer_id || !previous.relationship_id)
        return { ok: false, reason: "private_customer_required" };
      entryId = crypto.randomUUID();
      balanceCorrection = { type: "entry_created", entryId };
    }
    const stock = stockLines(
      items.flatMap(({ product_id, qty_milli, unit_minor, size_id, size, size_factor }) =>
        product_id ? [{ product_id, qty_milli, unit_minor, size_id, size, size_factor }] : [],
      ),
    );
    const change = transactionChange(expected, {
      ...expected,
      amount_minor: amount,
      date: input.date,
      payment_method: input.paymentMethod ?? expected.payment_method,
      stock,
      bill: {
        ...billDetails,
        items,
        discount_minor: input.discountMinor,
        discount_bps: input.discountBps,
        paid_minor: input.paidMinor,
        ...(entryId && { entry_id: entryId }),
      },
    });
    return { ok: true, edit: { change, baseMutationId: expected.mutation_id, balanceCorrection } };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}

/** A financial edit saves its tally event and its sale in the same server transaction. */
export async function savePreparedWebBillEdit(place: Place, edit: PreparedWebBillEdit): Promise<WebBillEditResult> {
  const { change, baseMutationId, balanceCorrection } = edit;
  if (place.signal.aborted || !isSameWebSession(getWebSession(), place.session))
    return { ok: false, reason: "changed" };
  try {
    const [bill] = await saveSales(place, [change], { mutation_id: baseMutationId }, balanceCorrection);
    if (place.signal.aborted || !isSameWebSession(getWebSession(), place.session))
      return { ok: false, reason: "changed" };
    return { ok: true, state: bill.revision > change.base_revision ? "saved" : "pending", bill };
  } catch (error) {
    if (error instanceof WebApiError || error instanceof WebLedgerError) {
      switch (error.code) {
        case "transaction_conflict":
        case "bill_entry_rejected":
        case "session_changed": return { ok: false, reason: "changed" };
        case "bill_requires_private_customer":
        case "customer_missing":
        case "stale_person": return { ok: false, reason: "private_customer_required" };
        case "invalid_bill":
        case "invalid_transaction": return { ok: false, reason: "invalid" };
        case "credit_limit_exceeded":
        case "product_missing":
        case "pro_required": return { ok: false, reason: error.code };
        case "permission_denied": return { ok: false, reason: "forbidden" };
        case "network":
        case "invalid_response":
        case "bill_pending": return { ok: false, reason: "pending" };
      }
      if (error instanceof WebApiError && error.status === 403)
        return { ok: false, reason: "forbidden" };
      if (error instanceof WebApiError && error.status >= 500)
        return { ok: false, reason: "pending" };
    }
    if (place.signal.aborted || !isSameWebSession(getWebSession(), place.session))
      return { ok: false, reason: "changed" };
    return { ok: false, reason: "unavailable" };
  }
}

export async function editWebBill(place: Place, expected: Transaction, input: WebBillEditInput): Promise<WebBillEditResult> {
  const prepared = prepareWebBillEdit(expected, input);
  return prepared.ok ? savePreparedWebBillEdit(place, prepared.edit) : prepared;
}
