import { stockLineForSize } from "./inventory-units";
import { parseQuantity, stockTotal, type Product } from "./inventory-model";
import { parsePrice, projectedStock, stockProblem } from "./inventory-view";
import { isMetal } from "./receipt-method";
import { transactionInput, type TransactionInput } from "./transaction-model";

export type TradeKind = "purchase" | "sale";
export type TradeDraft = {
  sizeId?: string;
  quantity: string;
  price: string;
  date: string;
  note: string;
};

// A stock movement may update the preview. A different catalog revision must
// never inherit an open form's quantity, unit price or currency.
export function sameTradeProduct(original: Product, current: Product) {
  return (
    !current.archived &&
    !stockProblem(current) &&
    original.id === current.id &&
    original.mutation_id === current.mutation_id &&
    original.name === current.name &&
    original.sku === current.sku &&
    original.category === current.category &&
    original.currency === current.currency &&
    original.unit === current.unit &&
    original.price_minor === current.price_minor &&
    (original.derivedCost ? 0 : original.cost_minor) === (current.derivedCost ? 0 : current.cost_minor)
  );
}

type TradeResult = {
  after: number | null;
  total: number | null;
} & (
  | { input: TransactionInput; error?: never }
  | {
      input?: never;
      error: "invalidQty" | "invalidPrice" | "invalidLine" | "tooLarge" | "textLimit";
    }
);

export function prepareTrade(product: Product, kind: TradeKind, draft: TradeDraft): TradeResult {
  const qty = parseQuantity(draft.quantity);
  if (!qty) return { after: null, total: null, error: "invalidQty" };
  const price = parsePrice(draft.price);
  let line;
  try {
    line = stockLineForSize(product, draft.sizeId, qty, kind, price ?? 0);
  } catch {
    return { after: null, total: null, error: "invalidQty" };
  }
  const after = projectedStock(product, undefined, line, kind === "purchase" ? "in" : "out");
  if (!price) return { after, total: null, error: "invalidPrice" };
  const total = stockTotal([line]);
  if (total > 999_999_999_999) return { after, total: null, error: "tooLarge" };
  if (!total) return { after, total: null, error: "invalidLine" };
  const note = draft.note.trim();
  if (Array.from(note).length > 500) return { after, total, error: "textLimit" };
  try {
    const input = transactionInput({
      kind,
      amount_minor: total,
      currency: product.currency,
      date: draft.date,
      category: product.category,
      note,
      ...(!isMetal(product.currency) ? { payment_method: "cash" } : {}),
      stock: [line],
    });
    return { after, total, input };
  } catch {
    return { after, total, error: "invalidLine" };
  }
}
