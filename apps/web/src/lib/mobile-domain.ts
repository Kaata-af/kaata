// These modules are platform-independent release logic. Both clients use the
// same currency catalog and exact calculator instead of maintaining two rules.
export {
  ENTRY_ACTION_PRESETS,
  entryActionLabels,
  type EntryActionPreset,
} from "../../../mobile/lib/entry-action-presets";
export { restoreDaysLeft, restoreDeadline } from "../../../mobile/lib/kaata-deletion";
export {
  BILL_MESSAGE_MAX,
  defaultBillTemplate,
  renderBillTemplate,
  type BillLanguage,
} from "../../../mobile/lib/bill-template";
export {
  metalUnitLabel,
  isFineMetal,
  fineMetalWeight,
  fineGrams,
  metalCopy,
  metalFinenessChoices,
} from "../../../mobile/lib/metal-weight";
export {
  CURRENCIES,
  getCurrencyNameForLocale,
  searchCurrencies,
  type Currency,
} from "../../../mobile/lib/currency-catalog";
export {
  evaluateCalculation,
  normalizeCalculationInput,
  calculationOperand,
  MAX_CALCULATION_LENGTH,
} from "../../../mobile/lib/calculator";
export { leftAfterEach } from "../../../mobile/lib/running-balance";
export {
  calculatorDraft,
  calculatorKey,
  calculateDraft,
  selectCalculation,
  recallCalculationValue,
  rememberCalculation,
} from "../../../mobile/lib/calculator-input";
export { isValidGroupName, normalizeGroupName } from "../../../mobile/lib/group-name";
export { canonicalGroupIds } from "../../../mobile/lib/group-memberships";
export { isTallyPdf, MAX_TALLY_MEDIA_BYTES } from "../../../mobile/lib/tally-media-format";
export {
  billNumber,
  transactionInput,
  transactionRecord,
  transactionUUID,
  type TransactionInput,
  type TransactionRecord,
} from "../../../mobile/lib/transaction-model";
export {
  addBillProduct,
  BILL_ITEM_LIMIT,
  calculateBill,
  changeBillCurrency,
  nextBillNumber,
  prepareBill,
  setBillRate,
  startBill,
  type BillDraft,
  type BillProblem,
} from "../../../mobile/lib/bill-draft";
export { billBookCopy } from "../../../mobile/lib/bill-book-copy";
export { toAsciiDigits } from "../../../mobile/lib/digits";
export { catalogPriceMinor, parseExchangeRate } from "../../../mobile/lib/exchange-rate";
export { sameProductCode } from "../../../mobile/lib/product-barcode";
export { productSearch, stockProblem } from "../../../mobile/lib/inventory-view";
export {
  cashCurrency,
  cashDayId,
  cashRecord,
  deriveCashBook,
  type CashBook,
  type CashDay,
  type CashExchange,
  type CashMovement,
  type CashRecord,
  type CashSource,
} from "../../../mobile/lib/cash-book-model";
export { previewCount } from "../../../mobile/lib/cash-count";
export { cashCopy } from "../../../mobile/lib/cash-copy";
export { type CostCatalog } from "../../../mobile/lib/sale-cost";
export { profitOf, type Profit } from "../../../mobile/lib/profit";
export { profitCopy } from "../../../mobile/lib/profit-copy";
export { transactionTime } from "../../../mobile/lib/transaction-date";
export {
  inventoryRecord,
  inventoryView,
  parseTransactionStock,
  parseQuantity,
  formatQuantity,
  stockLines,
  stockTotal,
  type Product,
  type InventoryInput,
  type InventoryRecord,
  type StockLine,
  type Movement,
} from "../../../mobile/lib/inventory-model";
export {
  transferNote,
  transferRate,
  validateTransfer,
  type TransferDraft,
} from "../../../mobile/lib/transfer-model";
export { transferCopy } from "../../../mobile/lib/transfer-copy";
export * from "./web-hawala";
export * from "../../../mobile/lib/hawala-numbering";
export * from "../../../mobile/lib/hawala-notes";
export {
  calendarDay,
  calendarMonthDays,
  adjacentCalendarMonth,
  datePresetRange,
  shiftLocalDay,
} from "../../../mobile/lib/tally-date-filter";
export * from "../../../mobile/lib/typed-date";
export {
  formatCalendarDate,
  AFGHAN_MONTHS,
  AFGHAN_MONTHS_LATIN,
  AFGHAN_MONTHS_PS,
  toJalali,
} from "../../../mobile/lib/jalali";
export {
  balanceCheckCopy,
  compareBalances,
  parseBalanceInput,
} from "../../../mobile/lib/balance-check";
export {
  canClassifyReceipt,
  isMetal,
  isReceiptMethod,
  receiptForTally,
  type ReceiptMethod,
} from "../../../mobile/lib/receipt-method";
export { KAATA_UUID_NAMESPACE, uuidv5 } from "../../../mobile/lib/uuid-v5";
