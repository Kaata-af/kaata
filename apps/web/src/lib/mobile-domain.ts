// These modules are platform-independent release logic. Both clients use the
// same currency catalog and exact calculator instead of maintaining two rules.
export {
  ENTRY_ACTION_PRESETS,
  entryActionLabels,
  type EntryActionPreset,
} from "../../../mobile/lib/entry-action-presets";
export { restoreDaysLeft, restoreDeadline } from "../../../mobile/lib/kaata-deletion";
export { customerNumberCopy } from "../../../mobile/lib/customer-number-words";
export { sentenceValue } from "../../../mobile/lib/bidi";
export {
  BILL_MESSAGE_MAX,
  defaultBillTemplate,
  renderBillTemplate,
  type BillLanguage,
} from "../../../mobile/lib/bill-template";
import { metalUnitLabel as unitLabel } from "../../../mobile/lib/metal-weight";
import { shownLanguage } from "./language";
/** What stands after an amount: "mg gold", and for money its code. */
export const metalUnitLabel = (code: string, lang: string = shownLanguage()) =>
  unitLabel(code, lang);
export {
  isFineMetal,
  fineMetalWeight,
  fineGrams,
  metalCopy,
  metalFinenessChoices,
  metalHint,
  metalOf,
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
  billStockMatches,
  blankLine,
  calculateBill,
  changeBillCurrency,
  nextBillNumber,
  prepareBill,
  readBillLine,
  setBillRate,
  startBill,
  typeCost,
  type BillDraft,
  type BillProblem,
  type BillRow,
} from "../../../mobile/lib/bill-draft";
export { billBookCopy } from "../../../mobile/lib/bill-book-copy";
export { toAsciiDigits } from "../../../mobile/lib/digits";
export { catalogPriceMinor, parseExchangeRate } from "../../../mobile/lib/exchange-rate";
export { sameProductCode, soughtProduct } from "../../../mobile/lib/product-barcode";
export * from "../../../mobile/lib/inventory-units";
export { productNameKey, productSearch, projectedStock, stockProblem } from "../../../mobile/lib/inventory-view";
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
export { previewCount, sameCountBasis } from "../../../mobile/lib/cash-count";
export { cashCopy } from "../../../mobile/lib/cash-copy";
export { type CostCatalog } from "../../../mobile/lib/sale-cost";
export { profitOf, type Profit } from "../../../mobile/lib/profit";
export { profitCopy } from "../../../mobile/lib/profit-copy";
export { transactionTime } from "../../../mobile/lib/transaction-date";
export {
  inventoryRecord,
  inventoryView,
  catalogCosts,
  parseTransactionStock,
  parseQuantity,
  unreadableQuantity,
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
  shownTransferNote,
  transferNote,
  transferRate,
  validateTransfer,
  type TransferDraft,
} from "../../../mobile/lib/transfer-model";
export { fromTo, transferSides } from "../../../mobile/lib/from-to";
export { transferCopy } from "../../../mobile/lib/transfer-copy";
export * from "./web-hawala";
export * from "../../../mobile/lib/hawala-numbering";
export * from "../../../mobile/lib/hawala-notes";
export {
  calendarDay,
  calendarMonthDays,
  adjacentCalendarMonth,
  datePresetRange,
  dateRangeBetween,
  formatDateRangeLabel,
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
// Editing and deleting: the same words, and the same buttons in every state, as
// on the phone. `pages/workspace/tally-words.ts` puts them into words here.
export { editCopy, fillEditCopy, type EditKey } from "../../../mobile/lib/edit-copy";
export {
  balanceText,
  balanceWithout,
  canUndoDelete,
  deletedView,
  deleteManyQuestion,
  deleteQuestion,
  isRedAction,
  moneyOf,
  NO_FACTS,
  notSentView,
  recordRights,
  recordView,
  refusalOn,
  refusalText,
  requestDeleteQuestion,
  requestOn,
  sharedRefusal,
  sideOf,
  tallyValue,
  transferUndoStep,
  undoTransferQuestion,
  yesDeleteQuestion,
  type BalanceNow,
  type CompareLine,
  type EntryFacts,
  type MoveFact,
  type PeerFact,
  type RecordAccount,
  type RecordAction,
  type RecordButton,
  type RecordPill,
  type RecordQuestion,
  type RecordRights,
  type RecordState,
  type RecordText,
  type RecordValue,
  type RecordView,
  type RefusalContext,
  type SharedAccount,
  type Side,
  type SourceFact,
  type StockFact,
  type TallyChange,
  type TransferUndoFact,
} from "../../../mobile/lib/record-view";
export type { Entry as RecordEntry } from "../../../mobile/lib/types";
export { isTransferUndoEntry, transferUndoId } from "../../../mobile/lib/entry-correction-ids";
