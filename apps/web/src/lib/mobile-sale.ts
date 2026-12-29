// The running bill of the phone app, for the new Inventory of the website: the same lines
// for the same taps, and the same answer to what can be sold.
export {
  addAmount,
  beyondStock,
  chosenOnBill,
  emptySale,
  lineOf,
  onBill,
  putOnBill,
  removeLine,
  saleFull,
  saleTotals,
  settleSale,
  stepLine,
  writePrice,
  type SaleBill,
} from "../../../mobile/lib/sale-bill";
export { wrongDiscount } from "../../../mobile/lib/bill-draft";
export { billRateCurrencies, ratePrices, wrongRate } from "../../../mobile/lib/bill-rates";
