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
      category: c.grocery,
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
      category: c.drink,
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
      category: c.care,
      sku: "S-103",
      unit: c.piece,
      cost: 35,
      price: 45,
      opening: 10,
      bought: 12,
      sold: 22,
    },
    {
      name: c.oil,
      category: c.grocery,
      sku: "O-104",
      unit: c.bottle,
      cost: 460,
      price: 540,
      opening: 9,
      bought: 14,
      sold: 7,
    },
    {
      name: c.coffee,
      category: c.drink,
      sku: "C-105",
      unit: c.pack,
      cost: 280,
      price: 340,
      opening: 6,
      bought: 12,
      sold: 14,
    },
    {
      name: c.flour,
      category: c.grocery,
      sku: "F-106",
      unit: c.bag,
      cost: 960,
      price: 1080,
      opening: 18,
      bought: 8,
      sold: 13,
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
      category: item.category,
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
  const now = new Date();
  const day = (ago: number) =>
    transactionDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - ago).getTime());
  const common = { revision: 1, deleted: false, currency: "AFN", category: "", note: "" };
  return inventoryView(products, [
    {
      ...common,
      id: "sample-purchase",
      mutation_id: "sample-purchase",
      kind: "purchase",
      date: day(5),
      stock: purchase,
      amount_minor: stockTotal(purchase),
    },
    ...sale.map((line, index) => ({
      ...common,
      id: "sample-sale-" + index,
      mutation_id: "sample-sale-" + index,
      kind: "sale" as const,
      date: day(index % 4),
      stock: [line],
      amount_minor: stockTotal([line]),
    })),
  ]);
}
