import type { CashRecord, InventoryRecord } from "./mobile-domain";
import type { WebSession } from "./web-auth";
import { saveWebCashbook } from "./web-cashbook";
import { saveInventory, type InventoryChange } from "./web-inventory";
import type { WebLedger } from "./web-ledger";
import { WebLedgerError } from "./web-ledger-protocol";
import { saveLinkedSale } from "./web-linked-bill";
import { outboxEnabled, queueOperation, savedRecords } from "./web-outbox";
import { creditSale, type BillBalanceCorrection, type RecordsOperation } from "./web-records";
import {
  saveTransaction,
  saveTransactionCheckout,
  type Transaction,
  type TransactionChange,
} from "./web-transactions";
import { limitedWebBook } from "./web-visibility";

// Every form saves sales, stock and cash through these. A browser that works
// offline keeps the change first. Any other one asks the server, as always.

type Place = {
  session: WebSession;
  ledger: WebLedger;
  signal: AbortSignal;
  /** Called right before a sale is asked of the server. From then on it may have it. */
  onSend?: () => void;
};
/** The version on the screen that the person changed. */
type Original = { mutation_id: string } | null | undefined;

/** Whether this browser keeps such work, so that it also counts without internet. */
export const keepsRecords = (ledger: WebLedger) => outboxEnabled() && !limitedWebBook(ledger);

/**
 * Keeps the change and answers with the saved records, or with the change
 * itself while the server does not have it. Its revision is then the old one.
 */
async function keep<Row>(
  { ledger }: Place,
  op: RecordsOperation,
  now: () => Promise<Row[]>,
): Promise<Row[]> {
  if (!keepsRecords(ledger)) return now();
  // Plain data, without the fields that were never filled in.
  op = JSON.parse(JSON.stringify(op)) as RecordsOperation;
  try {
    await queueOperation(ledger, op);
  } catch (error) {
    // This browser cannot keep it, and nothing was kept. The server still can.
    if (error instanceof WebLedgerError && error.code === "secure_storage" && navigator.onLine)
      return now();
    throw error;
  }
  const saved = savedRecords(op.changes[0].record.mutation_id);
  return (saved ?? op.changes.map(({ record }) => record)) as Row[];
}

const asRecord = <Row extends { base_revision: number }>({ base_revision, ...row }: Row) => ({
  ...row,
  revision: base_revision,
});

/** Several changes are the parts of one checkout, and are saved together. */
export function saveSales(
  place: Place,
  changes: readonly TransactionChange[],
  original?: Original,
  billBalanceCorrection?: BillBalanceCorrection,
): Promise<Transaction[]> {
  const base = original?.mutation_id ?? null;
  const op: RecordsOperation = {
    action: "records",
    feed: "sales",
    changes: changes.map((change) => ({ record: asRecord(change), base })),
    ...(billBalanceCorrection && { billBalanceCorrection }),
  };
  const { session, ledger, signal, onSend } = place;
  const ctx = { session, vaultID: ledger.vault_id, signal };
  return keep(place, op, async () => {
    const [change] = changes;
    // It has to be signed first, and that can fail before anything is sent.
    if (creditSale(op))
      return [await saveLinkedSale({ ...ctx, onSend }, ledger, change, billBalanceCorrection)];
    onSend?.();
    return changes.length > 1
      ? saveTransactionCheckout(ctx, changes)
      : [await saveTransaction(ctx, change)];
  });
}

export async function saveStock(
  place: Place,
  change: InventoryChange,
  original?: Original,
  label?: string,
): Promise<InventoryRecord> {
  const op: RecordsOperation = {
    action: "records",
    feed: "stock",
    changes: [{ record: asRecord(change) as InventoryRecord, base: original?.mutation_id ?? null }],
    label,
  };
  const { session, ledger, signal } = place;
  const [saved] = await keep(place, op, async () => [
    await saveInventory({ session, vaultID: ledger.vault_id, signal }, change),
  ]);
  return saved;
}

export async function saveCash(
  place: Place,
  record: CashRecord,
  original?: Original,
  label?: string,
): Promise<CashRecord> {
  const op: RecordsOperation = {
    action: "records",
    feed: "cash",
    changes: [{ record, base: original?.mutation_id ?? null }],
    label,
  };
  const { session, ledger, signal } = place;
  const [saved] = await keep(place, op, async () => [
    await saveWebCashbook({ session, vaultID: ledger.vault_id, signal }, record),
  ]);
  return saved;
}
