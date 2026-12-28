import { useEffect, useRef, useState } from "react";
import type { Inventory } from "../components/InventoryControls";
import { changeBillCurrency, prepareBill, setBillRate, type BillCustomer } from "./bill-draft";
import { billFailure, duplicateBillNumber, nextBillNumber } from "./bill-book";
import { billBookCopy } from "./bill-book-copy";
import { billRateCurrencies, pricedBillDraft } from "./bill-rates";
import { getCurrentCurrencyCode } from "./currency";
import { badRate } from "./exchange-quote";
import type { ExchangeRates } from "./exchange-rates";
import { useRates } from "./exchange-rates-store";
import { getLocale, t } from "./i18n";
import { inventoryCopy } from "./inventory-copy";
import type { Product } from "./inventory-model";
import { ratesCopy } from "./rates-copy";
import { saleBoard } from "./rates-model";
import { isMetal } from "./receipt-method";
import {
  addAmount,
  changeSize,
  chosenOnBill,
  emptySale,
  lineOf,
  onBill,
  putOnBill,
  removeLine,
  saleTotals,
  settleSale,
  stepLine,
  writePrice,
  writeQuantity,
  type SaleBill,
} from "./sale-bill";
import { readCurrencies, seenCurrencies } from "./seen-before";
import { say } from "./stock-text";
import { transactionCopy } from "./transaction-copy";
import { transactionDay } from "./transaction-date";

export type Paid = "cash" | "online" | "account";
/** What stops the sale, and the place where it can be put right. */
export type SaleProblem = {
  text: string;
  line?: number;
  place?: "customer" | "discount" | "more" | "rate";
};
const money = (codes: string[] | null) => codes && codes.filter((code) => !isMetal(code));

/** The one running bill of the Sell tab. It stays while somebody looks something up,
 *  and it is saved like any other bill, also without internet. */
export function useSale(inventory?: Inventory) {
  const vault = inventory?.vaultId;
  const [sale, setSale] = useState<SaleBill>(() => emptySale());
  const latest = useRef(sale);
  const writing = useRef(false);
  const [saving, setSaving] = useState<Paid>();
  const [sold, setSold] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const [problem, setProblem] = useState<SaleProblem>();
  const update = (next: SaleBill) => {
    if (writing.current) return;
    latest.current = next;
    setSale(next);
    setProblem(undefined);
  };

  const [choices, setChoices] = useState(() => money(vault ? seenCurrencies(vault) : null));
  const started = sale.items.length > 0;
  useEffect(() => {
    if (!vault) return;
    let live = true;
    readCurrencies(vault).then(
      (codes) => live && setChoices(money(codes)),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [vault, started]);
  // The first product decides the currency. Nothing is ever converted by itself.
  const currencyFor = (product?: Product) =>
    [product?.currency, getCurrentCurrencyCode()].find(
      (code) => !!code && (choices ? choices.includes(code) : !isMetal(code)),
    ) ??
    choices?.[0] ??
    "";

  // Today's middle rate, and only for a kaata that switched exchange rates on.
  const { on: ratesOn, rates } = useRates();
  const board = useRef<ExchangeRates | null>(null);
  const price = (from: SaleBill) => {
    const today = transactionDay(Date.now());
    const dated = from.dated ? from : { ...from, date: today };
    board.current = saleBoard(
      board.current,
      dated.date === today ? rates : null,
      billRateCurrencies(dated),
    );
    return pricedBillDraft(dated, board.current);
  };
  const priced = price(sale);
  const totals = saleTotals(priced);

  const stop = (next: SaleProblem) => {
    if (next.line !== undefined) setOpen(next.line);
    setProblem(next);
  };
  /** The bill as it will be saved, or nothing after saying what is still missing. */
  function prepare(
    how: Paid,
    people?: readonly BillCustomer[],
    paid = "0",
    by: "cash" | "bank" = "cash",
  ) {
    if (writing.current || !inventory || !inventory.isCurrent()) return;
    const locale = getLocale();
    const c = billBookCopy[locale];
    const { book } = inventory;
    const settled = settleSale(latest.current, inventory.products);
    if (settled.gone)
      return void stop({
        text: `${inventoryCopy[locale].missing}: ${settled.gone.name}`,
        line: settled.gone.key,
      });
    const draft = price(settled.sale);
    if (billRateCurrencies(draft).some((code) => badRate(draft.rates?.[code])))
      return void stop({ text: ratesCopy[locale].badRate, place: "rate" });
    const { unfinished } = saleTotals(draft);
    if (unfinished)
      return void stop({
        text: say(locale, unfinished.price.trim() ? "writeQuantity" : "writePrice", {
          name: unfinished.name,
        }),
        line: unfinished.key,
      });
    const number = settled.sale.numbered ? settled.sale.number : nextBillNumber(book.rows);
    const prepared = prepareBill(
      {
        ...draft,
        number,
        payment: how === "account" ? by : how === "online" ? "bank" : "cash",
        paid: how === "account" ? paid : null,
      },
      undefined,
      people,
    );
    if ("error" in prepared) {
      const { error } = prepared;
      return void stop({
        text: c[error],
        line: prepared.line === undefined ? undefined : draft.items[prepared.line - 1]?.key,
        place:
          error === "invalidDiscount"
            ? "discount"
            : error === "invalidNumber" || error === "invalidCustomer"
              ? "more"
              : error === "choosePrivate" ||
                  error === "customerUnavailable" ||
                  error === "sharedHint"
                ? "customer"
                : undefined,
      });
    }
    if (settled.sale.numbered && duplicateBillNumber(book.rows, number))
      return void stop({ text: c.duplicateNumber, place: "more" });
    const { stock } = prepared.input;
    if (!book.canAccessTransactions || !book.canCreate || !inventory.ready || inventory.unavailable)
      return void stop({ text: inventoryCopy[locale].failed });
    if (stock?.length && !inventory.canCreate)
      return void stop({ text: inventoryCopy[locale].readOnly });
    return prepared.input;
  }

  async function save(...asked: Parameters<typeof prepare>): Promise<string | undefined> {
    const input = prepare(...asked);
    if (!input || !inventory || !vault) return;
    const [how] = asked;
    const locale = getLocale();
    writing.current = true;
    setSaving(how);
    setProblem(undefined);
    try {
      const enabled = money(await readCurrencies(vault)) ?? [];
      if (!enabled.includes(input.currency)) {
        setChoices(enabled);
        return void stop({ text: t("entry.currency.disabled") });
      }
      const id = await inventory.book.save(input, undefined, []);
      board.current = null;
      latest.current = emptySale();
      setSale(latest.current);
      setOpen(null);
      setSold((n) => n + 1);
      return id;
    } catch (reason) {
      const failure = billFailure(reason);
      stop({
        text: failure ? billBookCopy[locale][failure] : transactionCopy[locale].saveFailed,
        place: failure === "customerUnavailable" ? "customer" : undefined,
      });
    } finally {
      writing.current = false;
      setSaving(undefined);
    }
  }

  return {
    sale,
    priced,
    totals,
    chosen: chosenOnBill(sale),
    choices,
    open,
    setOpen,
    saving,
    problem,
    setProblem,
    ratesOn,
    /** How many bills were saved here. The list starts fresh after each. */
    sold,
    save,
    /** Whether it could be saved now. What is missing is said. */
    check: (people?: readonly BillCustomer[]) => !!prepare("cash", people),
    /** What the bill has besides its lines: customer, day, discount, number, note. */
    set: (change: Partial<SaleBill>) => update({ ...latest.current, ...change }),
    put(product: Product, sizeId?: string) {
      if (!onBill(product)) return;
      const next = putOnBill(latest.current, product, sizeId, currencyFor(product));
      update(next);
      return lineOf(next, product, sizeId)?.key;
    },
    /** Selling from the product's own page or menu: its line, opened. */
    begin(product: Product) {
      const key = lineOf(latest.current, product)?.key ?? this.put(product);
      if (key !== undefined) setOpen(key);
      return key !== undefined;
    },
    /** From the list, where a line is known by its product and size. */
    stepProduct(product: Product, sizeId: string | undefined, by: 1 | -1) {
      const line = lineOf(latest.current, product, sizeId);
      if (by > 0) this.put(product, sizeId);
      else if (line) update(stepLine(latest.current, line.key, -1));
    },
    writeProduct(product: Product, sizeId: string | undefined, value: string) {
      const line = lineOf(latest.current, product, sizeId);
      if (line) update(writeQuantity(latest.current, line.key, value));
    },
    amount(name: string) {
      const next = addAmount(latest.current, name, currencyFor());
      update(next.sale);
      if (next.key !== null) setOpen(next.key);
    },
    step: (key: number, by: 1 | -1) => update(stepLine(latest.current, key, by)),
    quantity: (key: number, value: string) => update(writeQuantity(latest.current, key, value)),
    price: (key: number, value: string) => update(writePrice(latest.current, key, value)),
    name: (key: number, name: string) =>
      update({
        ...latest.current,
        items: latest.current.items.map((line) =>
          line.key === key ? { ...line, name, amountOnly: false } : line,
        ),
      }),
    size(key: number, product: Product, sizeId: string) {
      const next = changeSize(latest.current, key, product, sizeId);
      update(next.sale);
      setOpen(next.key);
    },
    remove: (key: number) => update(removeLine(latest.current, key)),
    currency: (code: string) => update(changeBillCurrency(latest.current, code)),
    rate: (code: string, rate: string) => update(setBillRate(latest.current, code, rate)),
    /** Empties the bill and says how to take that back. */
    empty() {
      const before = latest.current;
      update(emptySale());
      setOpen(null);
      return () => {
        if (!latest.current.items.length) update(before);
      };
    },
  };
}
export type Sale = ReturnType<typeof useSale>;
