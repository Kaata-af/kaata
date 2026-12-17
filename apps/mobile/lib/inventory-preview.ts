import type { LocaleCode } from "./i18n";
import { inventoryPreviewCopy } from "./inventory-copy";
import { inventoryView, stockTotal, type InventoryRow, type StockLine } from "./inventory-model";
import { transactionDay } from "./transaction-view";

// This example shop has no vault, identifiers usable by the store, or write
// methods. Use the regular stock calculation so the history explains each count.
export function inventoryPreview(locale: LocaleCode) {
  const c = inventoryPreviewCopy[locale];
  const samples = [
    {
      name: c.rice,
      sku: "R-101",
      unit: c.bag,
      cost: 1350,
      price: 1650,
      opening: 12,
      bought: 10,
      sold: 4,
    },
    {
      name: c.tea,
      sku: "T-102",
      unit: c.box,
      cost: 130,
      price: 150,
      opening: 8,
      bought: 6,
      sold: 11,
    },
    {
      name: c.soap,
      sku: "S-103",
      unit: c.piece,
      cost: 35,
      price: 45,
      opening: 10,
      bought: 12,
      sold: 22,
    },
  ];
  const products: InventoryRow[] = [];
  const purchase: StockLine[] = [];
  const sale: StockLine[] = [];
  for (const item of samples) {
    const id = "sample-" + item.sku;
    products.push({
      kind: "product",
      id,
      mutation_id: id,
      revision: 1,
      status: "saved",
      name: item.name,
      sku: item.sku,
      unit: item.unit,
      category: "",
      currency: "AFN",
      cost_minor: item.cost * 100,
      price_minor: item.price * 100,
      opening_milli: item.opening * 1000,
      low_milli: 5000,
      archived: false,
    });
    purchase.push({ product_id: id, qty_milli: item.bought * 1000, unit_minor: item.cost * 100 });
    sale.push({ product_id: id, qty_milli: item.sold * 1000, unit_minor: item.price * 100 });
  }
  const day = new Date();
  const today = transactionDay(day.getTime());
  const yesterday = transactionDay(day.setDate(day.getDate() - 1));
  const common = { revision: 1, deleted: false, currency: "AFN", category: "", note: "" };
  return inventoryView(products, [
    {
      ...common,
      id: "sample-purchase",
      mutation_id: "sample-purchase",
      kind: "purchase",
      date: yesterday,
      stock: purchase,
      amount_minor: stockTotal(purchase),
    },
    {
      ...common,
      id: "sample-sale",
      mutation_id: "sample-sale",
      kind: "sale",
      date: today,
      stock: sale,
      amount_minor: stockTotal(sale),
    },
  ]);
}
