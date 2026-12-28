// The new Inventory of the phone app, for the one of the website: the same words, the
// same way to say a quantity, the same sums and the same answer to who may do what.
export { stockCopy, type StockWord } from "../../../mobile/lib/stock-copy";
export * from "../../../mobile/lib/stock-text";
export {
  catalogOrders,
  orderCatalog,
  parsePrice,
  productSuggestions,
  stockLevel,
} from "../../../mobile/lib/inventory-view";
export { unitSuggestions } from "../../../mobile/lib/inventory-units";
export * from "../../../mobile/lib/size-ladder";
export { type CatalogOrder } from "../../../mobile/lib/inventory-view";
export { stockValue, type StockValue } from "../../../mobile/lib/stock-value";
export {
  buildInventoryReport,
  inventoryValues,
  isBelowZero,
  lacksCost,
  stockCost,
  type InventoryReportDocument,
  type InventoryReportKind,
} from "../../../mobile/lib/inventory-report";
export { inventoryReportCopy } from "../../../mobile/lib/inventory-report-copy";
export {
  activeSizes,
  correctionBasis,
  countsNow,
  prepareCorrection,
  stepQuantity,
  type CorrectWay,
} from "../../../mobile/lib/stock-correct";
export {
  prepareTrade,
  sameTradeProduct,
  type TradeDraft,
  type TradeKind,
} from "../../../mobile/lib/inventory-trade";
export { productRights, type ProductVerb } from "../../../mobile/lib/product-rights";
export { inventoryCopy as catalogCopy } from "../../../mobile/lib/inventory-copy";
