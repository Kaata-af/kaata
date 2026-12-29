import {
  sizeFields,
  addBillProduct,
  BILL_ITEM_LIMIT,
  billNumber,
  calculateBill,
  changeBillCurrency,
  formatQuantity,
  isMetal,
  nextBillNumber,
  parseQuantity,
  prepareBill,
  setBillRate,
  startBill,
  stockProblem,
  transactionRecord,
  type BillDraft,
  type BillProblem,
  type Product,
  type TransactionInput,
} from "../../lib/mobile-domain";
import { parsePrice } from "../../lib/mobile-stock";
import { catalogPriceText } from "../../../../mobile/lib/exchange-rate";
import { isTransferAccount } from "../../lib/web-transfer";
import type { WebLedger, WebPerson } from "../../lib/web-ledger";
import { transactionChange, type TransactionChange } from "../../lib/web-transactions";
import { turned } from "./exchange-quote";
import { wholePieces } from "./stock-draft";

export {
  billRateCurrencies as posRateCurrencies,
  pricedBillDraft as pricedPOSDraft,
} from "../../../../mobile/lib/bill-rates";

export function posCurrencies(ledger: WebLedger) {
  return [...new Set([ledger.default_entry_currency, ...ledger.enabled_currencies])].filter(
    (code) => /^[A-Z]{3}$/.test(code) && !isMetal(code),
  );
}

export function newPOSDraft(currency: string, rates?: BillDraft["rates"]): BillDraft {
  const kept =
    rates &&
    Object.fromEntries(
      Object.entries(rates).filter(([, rate]) => typeof rate === "string" && rate.trim()),
    );
  return { ...startBill(currency), rates: kept, items: [], payment: "cash" };
}

export function changePOSCurrency(draft: BillDraft, currency: string): BillDraft {
  const rate = draft.rates?.[currency];
  const next = changeBillCurrency(draft, currency);
  return rate && next !== draft ? setBillRate(next, draft.currency, turned(rate)) : next;
}

// A sale in progress survives leaving the page, for example to look up what
// the customer already owes. It stays in this tab and never leaves it.
export function posCartKey(account: string, vaultID: string) {
  return `kaata_pos_cart:${account}:${vaultID}`;
}

/** The new page has a bill of its own, because the old one can't read every line of it. */
export function saleKey(account: string, vaultID: string) {
  return `kaata_stock_bill:${account}:${vaultID}`;
}

export function readPOSCart(
  storage: Pick<Storage, "getItem">,
  key: string,
  currencies: readonly string[],
): BillDraft {
  const empty = newPOSDraft(currencies[0] ?? "");
  try {
    const saved = JSON.parse(storage.getItem(key) ?? "null") as BillDraft | null;
    const text = (value: unknown) => typeof value === "string";
    if (
      saved &&
      currencies.includes(saved.currency) &&
      Array.isArray(saved.items) &&
      saved.items.length > 0 &&
      saved.items.length <= BILL_ITEM_LIMIT &&
      saved.items.every((line) =>
        (text(line.productId) || (line.productId === undefined && !line.catalog && !line.size_id)) &&
        [line.name, line.quantity, line.price].every(text),
      ) &&
      text(saved.discount) &&
      (saved.paid === null || text(saved.paid))
    )
      return { ...empty, ...saved };
  } catch {
    /* Start with an empty cart. */
  }
  return empty;
}

export type UnlistedLine = {
  name: string;
  quantity: string;
  price: string;
  currency: string;
  size?: string;
  cost?: string;
  costCurrency?: string;
};

// A handwritten size is part of the printed description. Only inventory
// products have size IDs and conversion factors. Both counters use this form.
export function addUnlistedLine<T extends BillDraft & { splitPayment?: boolean }>(
  draft: T,
  input: UnlistedLine,
  currencies: readonly string[],
): { draft: T; key: number } | {
  error: "limit" | "splitUnavailable" | "invalidCurrency" | "invalidItem" | "invalidQuantity" | "invalidPrice" | "invalidCost";
} {
  if (draft.splitPayment) return { error: "splitUnavailable" };
  if (draft.items.length >= BILL_ITEM_LIMIT) return { error: "limit" };
  const { currency, quantity, price } = input;
  if (!currencies.includes(currency) || isMetal(currency) ||
      (draft.items.length && currency !== draft.currency)) return { error: "invalidCurrency" };
  const size = input.size?.trim();
  const name = input.name.trim() + (size ? " (" + size + ")" : "");
  if (!input.name.trim() || Array.from(name).length > 100 || /[\u0000\uD800-\uDFFF]/u.test(name))
    return { error: "invalidItem" };
  if (!parseQuantity(quantity)) return { error: "invalidQuantity" };
  // Without a price the bill asks for it, like for a product that has none.
  if (price.trim() && !parsePrice(price)) return { error: "invalidPrice" };
  const cost = input.cost?.trim();
  const costCurrency = input.costCurrency ?? currency;
  if (cost && (parsePrice(cost) === null || !currencies.includes(costCurrency) || isMetal(costCurrency)))
    return { error: "invalidCost" };
  const key = 1 + Math.max(0, ...draft.items.map((line) => line.key));
  const started = changePOSCurrency(draft, currency);
  const line = { key, name, quantity, price, ...(cost && { cost, costCurrency }) };
  return { draft: { ...draft, ...started, items: [...started.items, line] }, key };
}

export function sellable(product: Product) {
  return !product.archived && !stockProblem(product);
}

export function addPOSProduct(
  current: BillDraft,
  product: Product,
  currencies: readonly string[],
  quantityToAdd = "1",
  sizeId?: string,
): BillDraft {
  const added = parseQuantity(quantityToAdd);
  if (!added || !sellable(product)) return current;
  // Like on the phone, a bill starts in its first product's currency.
  const draft =
    !current.items.length && currencies.includes(product.currency)
      ? changePOSCurrency(current, product.currency)
      : current;
  const size = sizeFields(product, sizeId);
  if (size.size_id && added % 1000 !== 0) return current;
  // A cart from before the sizes has lines without one, in the product's own unit.
  const own = sizeFields(product).size_id;
  const line = draft.items.find(
    (item) => item.productId === product.id && (item.size_id ?? own) === size.size_id,
  );
  if (!line) {
    const key = 1 + Math.max(0, ...draft.items.map((item) => item.key));
    const items = addBillProduct(draft, product, key, formatQuantity(added), sizeId);
    return items === draft.items ? current : { ...draft, items };
  }
  const quantity = parseQuantity(line.quantity);
  if (!quantity) return draft;
  const next = formatQuantity(quantity + added);
  if (!parseQuantity(next)) return draft;
  return {
    ...draft,
    items: draft.items.map((item) => (item === line ? { ...line, quantity: next } : item)),
  };
}

export function posCustomers(people: readonly WebPerson[]) {
  return people.filter(isTransferAccount);
}

export function preparePOS(
  draft: BillDraft,
  products: ReadonlyMap<string, Product>,
  currencies: readonly string[],
  people: readonly WebPerson[],
): { input: TransactionInput } | { error: BillProblem | "productChanged"; line?: number } {
  if (!currencies.includes(draft.currency)) return { error: "invalidCurrency" } as const;
  if (
    draft.items.some(({ productId, size_id, size_factor, catalog, catalogCost }) => {
      if (productId === undefined) return !!(size_id || size_factor || catalog || catalogCost);
      const product = products.get(productId);
      return (
        !product ||
        !sellable(product) ||
        (size_id &&
          !product.sizes?.some((s) => s.id === size_id && !s.retired && s.factor === size_factor))
      );
    })
  )
    return { error: "productChanged" } as const;
  const broken = draft.items.findIndex(
    (line) => line.productId && !wholePieces(products.get(line.productId), line.quantity, line.size_id),
  );
  if (broken >= 0) return { error: "invalidItem", line: broken + 1 };
  const customer = people.find(
    (person) => person.user_id === draft.customerId && isTransferAccount(person),
  );
  const result = prepareBill(
    draft,
    undefined,
    customer
      ? [
          {
            id: customer.user_id,
            name: customer.name,
            phone: customer.phone_e164,
            shared: false,
            balances: [],
          },
        ]
      : [],
  );
  if ("error" in result) return result;
  const { input } = result;
  return {
    input: customer
      ? { ...input, bill: { ...input.bill!, relationship_id: customer.relationship_id } }
      : input,
  };
}

/** One part for each currency of the products, or none when a line has no such currency. */
export function currencyParts(
  draft: BillDraft,
  currencies: readonly string[],
  splitPrices?: ReadonlyMap<string, string>,
): BillDraft[] {
  const groups = new Map<string, BillDraft["items"]>();
  for (const line of draft.items) {
    const currency = line.catalog?.currency;
    if (!line.productId || !currency || !currencies.includes(currency)) return [];
    const override = splitPrices?.get(line.productId + (line.size_id ?? ""));
    const keepPrice = currency === draft.currency && line.priceOverride;
    const price = override ?? (keepPrice ? line.price : catalogPriceText(line.catalog, currency));
    let items = groups.get(currency);
    if (!items) {
      items = [];
      groups.set(currency, items);
    }
    items.push({ ...line, price, priceOverride: override !== undefined || keepPrice });
  }
  return [...groups].map(([currency, items]) => ({
    ...draft,
    currency,
    items,
    rates: undefined,
    discount: draft.percent ? draft.discount : "",
    paid: null,
  }));
}

export function splitPOSDrafts(
  draft: BillDraft,
  currencies: readonly string[],
  splitPrices?: ReadonlyMap<string, string>,
): BillDraft[] {
  const parts = currencyParts(draft, currencies, splitPrices);
  return parts.length < 2 ? [] : parts;
}

export function prepareSplitPOS(
  draft: BillDraft,
  products: ReadonlyMap<string, Product>,
  currencies: readonly string[],
  people: readonly WebPerson[],
  earlier?: Iterable<Pick<TransactionInput, "bill">>,
  splitPrices?: ReadonlyMap<string, string>,
):
  | { changes: TransactionChange[] }
  | {
      error:
        | BillProblem
        | "productChanged"
        | "splitUnavailable"
        | "splitFixedDiscount"
        | "splitFullPayment";
      line?: number;
    } {
  const sections = splitPOSDrafts(draft, currencies, splitPrices);
  if (!sections.length) return { error: "splitUnavailable" };
  if (draft.items.length > BILL_ITEM_LIMIT) return { error: "invalidTotal" };
  if (draft.paid !== null || draft.payment === "unpaid") return { error: "splitFullPayment" };
  if (!draft.percent && calculateBill(draft).discount !== 0) return { error: "splitFixedDiscount" };

  const seen = new Set<string>();
  for (const { productId, catalog, size_id } of draft.items) {
    if (
      !productId ||
      seen.has(productId + (size_id ?? "")) ||
      products.get(productId)?.currency !== catalog?.currency
    )
      return { error: "productChanged" };
    seen.add(productId + (size_id ?? ""));
  }

  const inputs: TransactionInput[] = [];
  for (const section of sections) {
    const result = preparePOS(section, products, currencies, people);
    if ("error" in result) {
      const invalid = result.line && section.items[result.line - 1];
      if (!invalid) return result;
      const index = draft.items.findIndex(
        (line) => line.productId === invalid.productId && line.size_id === invalid.size_id,
      );
      return { error: result.error, line: index + 1 };
    }
    inputs.push(result.input);
  }

  const checkoutID = crypto.randomUUID();
  const number = earlier ? nextBillNumber([...earlier]) : billNumber(checkoutID);
  return {
    changes: inputs.map((input) => ({
      ...transactionChange(null, input),
      bill: { ...input.bill!, number, checkout_id: checkoutID, checkout_size: inputs.length },
    })),
  };
}

// Bills count up like the phone's. Without the earlier ones, the sale's own
// ID gives a number that no other bill can share.
export function posSaleChange(
  input: TransactionInput,
  earlier?: Iterable<Pick<TransactionInput, "bill">>,
): TransactionChange {
  const change = transactionChange(null, input);
  if (!change.bill) throw new Error("Missing sale bill");
  const number = earlier ? nextBillNumber([...earlier]) : billNumber(change.id);
  const entry = change.bill.paid_minor < change.amount_minor ? crypto.randomUUID() : undefined;
  return { ...change, bill: { ...change.bill, number, ...(entry && { entry_id: entry }) } };
}

export function pendingPOSKey(account: string, vaultID: string) {
  return `kaata_pos_sale:${account}:${vaultID}`;
}

/** The new page keeps its own unanswered sale too, so each page only confirms what it sent. */
export function pendingSaleKey(account: string, vaultID: string) {
  return `kaata_stock_sale:${account}:${vaultID}`;
}

type Tab = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const unsentKey = (key: string) => key + ":unsent";
/** Keeps a sale until its answer is known, and beside it that it hasn't been sent yet. */
export function keepPendingSale(tab: Tab, key: string, changes: readonly TransactionChange[]) {
  tab.setItem(unsentKey(key), changes[0].mutation_id);
  tab.setItem(key, JSON.stringify(changes.length > 1 ? changes : changes[0]));
}
/** It is on its way now. When this can't be written down, it must not be sent. */
export const pendingSaleLeaves = (tab: Tab, key: string) => tab.removeItem(unsentKey(key));
/** Whether no try of it has ever left this browser. */
export function neverSent(tab: Tab, key: string, changes: readonly TransactionChange[]) {
  try {
    return tab.getItem(unsentKey(key)) === changes[0].mutation_id;
  } catch {
    return false;
  }
}

function pendingPOSChange(value: unknown): TransactionChange {
  const change = value as TransactionChange;
  const row = transactionRecord({ ...change, revision: 0 }, true);
  if (change.base_revision !== 0 || row.deleted || row.kind !== "sale" || !row.bill)
    throw new Error("Invalid pending sale");
  if (row.bill.paid_minor < row.amount_minor !== !!row.bill.entry_id)
    throw new Error("Invalid pending bill link");
  return change;
}

export function readPendingPOS(
  storage: Pick<Storage, "getItem">,
  key: string,
): TransactionChange | null {
  const value = storage.getItem(key);
  return value === null ? null : pendingPOSChange(JSON.parse(value));
}

export function readPendingPOSCheckout(
  storage: Pick<Storage, "getItem">,
  key: string,
): TransactionChange[] | null {
  const value = storage.getItem(key);
  if (value === null) return null;
  const parsed: unknown = JSON.parse(value);
  const changes = (Array.isArray(parsed) ? parsed : [parsed]).map(pendingPOSChange);
  const bill = changes[0]?.bill;
  if (changes.length === 1 && !bill?.checkout_id) return changes;
  if (
    !bill?.checkout_id ||
    !bill.number ||
    changes.length < 2 ||
    changes.length > BILL_ITEM_LIMIT ||
    new Set(changes.map((change) => change.id)).size !== changes.length ||
    new Set(changes.map((change) => change.mutation_id)).size !== changes.length ||
    new Set(changes.map((change) => change.currency)).size !== changes.length ||
    changes.some(
      (change) =>
        !change.bill ||
        change.bill.checkout_id !== bill.checkout_id ||
        change.bill.checkout_size !== changes.length ||
        change.bill.number !== bill.number ||
        change.bill.paid_minor !== change.amount_minor,
    )
  ) {
    throw new Error("Invalid pending checkout");
  }
  return changes;
}
