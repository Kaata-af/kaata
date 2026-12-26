import {
  addBillProduct,
  BILL_ITEM_LIMIT,
  billNumber,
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
import { isTransferAccount } from "../../lib/web-transfer";
import type { WebLedger, WebPerson } from "../../lib/web-ledger";
import type { ExchangeRates } from "../../lib/web-rates";
import { transactionChange, type TransactionChange } from "../../lib/web-transactions";
import { turned } from "./exchange-quote";
import { saleRateDefaults } from "./rates-model";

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

export function posRateCurrencies(draft: BillDraft) {
  return [
    ...new Set(
      draft.items.flatMap(({ catalog: price, catalogCost: cost }) =>
        price && (price.minor || cost?.minor) && price.currency !== draft.currency
          ? [price.currency]
          : [],
      ),
    ),
  ];
}

// Derive prices for review and checkout. Only rates entered in the cart are
// stored or carried to the next sale.
export function pricedPOSDraft(draft: BillDraft, board: ExchangeRates | null): BillDraft {
  const entered = draft.rates ?? {};
  const codes = posRateCurrencies(draft);
  const rates = saleRateDefaults(board, draft.currency, codes, entered);
  if (rates === entered) return draft;
  let priced = draft;
  for (const code of codes) {
    if (rates[code] !== undefined && !Object.hasOwn(entered, code))
      priced = setBillRate(priced, code, rates[code]);
  }
  return priced;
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
        [line.productId, line.name, line.quantity, line.price].every(text),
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

export function sellable(product: Product) {
  return !product.archived && !stockProblem(product);
}

export function addPOSProduct(
  current: BillDraft,
  product: Product,
  currencies: readonly string[],
  quantityToAdd = "1",
): BillDraft {
  const added = parseQuantity(quantityToAdd);
  if (!added || !sellable(product)) return current;
  // Like on the phone, a bill starts in its first product's currency.
  const draft =
    !current.items.length && currencies.includes(product.currency)
      ? changePOSCurrency(current, product.currency)
      : current;
  const line = draft.items.find((item) => item.productId === product.id);
  if (!line) {
    const key = 1 + Math.max(0, ...draft.items.map((item) => item.key));
    const items = addBillProduct(draft, product, key, formatQuantity(added));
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
    draft.items.some(({ productId }) => {
      const product = productId ? products.get(productId) : undefined;
      return !product || !sellable(product);
    })
  )
    return { error: "productChanged" } as const;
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

export function readPendingPOS(
  storage: Pick<Storage, "getItem">,
  key: string,
): TransactionChange | null {
  const value = storage.getItem(key);
  if (value === null) return null;
  const change = JSON.parse(value) as TransactionChange;
  const row = transactionRecord({ ...change, revision: 0 }, true);
  if (
    change.base_revision !== 0 ||
    row.deleted ||
    row.kind !== "sale" ||
    !row.bill ||
    !row.stock?.length
  )
    throw new Error("Invalid pending sale");
  if (row.bill.paid_minor < row.amount_minor !== !!row.bill.entry_id)
    throw new Error("Invalid pending bill link");
  return change;
}
