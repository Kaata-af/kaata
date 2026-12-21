// These modules are platform-independent release logic. Both clients use the
// same currency catalog and exact calculator instead of maintaining two rules.
export {
  ENTRY_ACTION_PRESETS,
  entryActionLabels,
  type EntryActionPreset,
} from "../../../mobile/lib/entry-action-presets";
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
  inventoryRecord,
  inventoryView,
  parseTransactionStock,
  parseQuantity,
  formatQuantity,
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
export * from "../../../mobile/lib/hawala-model";
export { hawalaCopy } from "../../../mobile/lib/hawala-copy";
export {
  calendarDay,
  calendarMonthDays,
  adjacentCalendarMonth,
  datePresetRange,
  shiftLocalDay,
} from "../../../mobile/lib/tally-date-filter";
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
