import { printAsync } from "expo-print";
import { captureCurrentSession } from "./auth";
import { billNumber, canShareBill, type BillRow } from "./bill-book";
import { billBookCopy } from "./bill-book-copy";
import { listActiveVaults } from "./db";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  onAccountIdentityChanged,
  onLimitedAccessChanged,
} from "./db-tx";
import { shareExportFile } from "./export/data";
import { renderBillPdf } from "./export/pdf";
import { formatDate } from "./format";
import { getLocale } from "./i18n";
import { formatQuantity } from "./inventory-model";
import { receiptMethodCopy } from "./receipt-method";
import { onTransactionAccessChanged } from "./transaction-access";
import { billSubtotal } from "./transaction-model";
import { readTransactions } from "./transaction-store";
import { formatTransactionAmount as money, transactionTime } from "./transaction-view";

// Build a receipt from the immutable item snapshots, never the live inventory.
export function billDocument(row: BillRow, shop: string) {
  const locale = getLocale();
  const c = billBookCopy[locale];
  const bill = row.bill;
  const due = row.amount_minor - bill.paid_minor;
  const method =
    bill.paid_minor && row.payment_method ? receiptMethodCopy[locale][row.payment_method] : "";
  return {
    locale,
    shop,
    title: c.bill,
    number: "#" + billNumber(row.id),
    date: formatDate(transactionTime(row.date)),
    currency: row.currency,
    customerLabel: c.customer,
    customer: bill.customer || c.walkIn,
    columns: [c.item, c.quantity, c.price, c.lineTotal],
    items: bill.items.map((item) => ({
      name: item.name,
      quantity: formatQuantity(item.qty_milli),
      price: money(item.unit_minor),
      amount: money(billSubtotal([item])),
    })),
    totals: [
      { label: c.subtotal, value: money(billSubtotal(bill.items)) },
      { label: c.discount, value: money(bill.discount_minor) },
      { label: c.total, value: money(row.amount_minor) + " " + row.currency, strong: true },
      { label: method ? c.paid + " · " + method : c.paid, value: money(bill.paid_minor) },
      { label: c.due, value: money(due) + " " + row.currency, strong: true },
    ],
  };
}

export async function outputBill(
  action: "print" | "share",
  vault: string,
  row: BillRow,
  isCurrent: () => boolean,
) {
  // A dialog may still be opening when a different session or role takes over.
  const account = getAccountIdSync();
  let invalid = false;
  const clear = () => {
    invalid = true;
  };
  const stopAccount = onAccountIdentityChanged(clear);
  const stopRole = onLimitedAccessChanged(clear);
  const stopAccess = onTransactionAccessChanged((id) => {
    if (id === vault) clear();
  });
  const check = () => {
    if (
      invalid ||
      !isCurrent() ||
      getAccountIdSync() !== account ||
      getActiveVaultIdSyncMaybe() !== vault
    )
      throw new Error("Bill scope changed");
  };
  try {
    check();
    const session = await captureCurrentSession();
    const snapshot = await readTransactions(session, vault);
    const saved = snapshot.rows.find((item) => item.id === row.id);
    if (
      !snapshot.canAccessTransactions ||
      !canShareBill(saved) ||
      saved.mutation_id !== row.mutation_id
    )
      throw new Error("Bill changed");
    const shop = (await listActiveVaults()).find((book) => book.id === vault)?.name;
    check();
    if (shop === undefined) throw new Error("Missing Kaata");
    const file = await renderBillPdf(
      billDocument(saved, shop),
      `kaata-bill-${billNumber(row.id)}-${row.date}.pdf`,
    );
    check();
    if (action === "print") await printAsync({ uri: file.uri });
    else await shareExportFile(file.uri, "pdf", check);
  } finally {
    stopAccess();
    stopRole();
    stopAccount();
  }
}
