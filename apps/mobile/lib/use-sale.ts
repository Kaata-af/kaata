import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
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
import { parseQuantity, type Product } from "./inventory-model";
import { parsePrice } from "./inventory-view";
import { ratesCopy } from "./rates-copy";
import { saleBoard } from "./rates-model";
import { isMetal } from "./receipt-method";
import { keepRunningBill, onRunningBill, runningBill, runningBillKey } from "./running-bill";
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
import { commaText, say } from "./stock-text";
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
const nothing: readonly Product[] = [];

/** The one running bill of the Sell tab. It stays while somebody looks something up, also
 *  when the phone closes the app, and it is saved like any other bill, also without
 *  internet. What stands on it always has the products as they are now. */
export function useSale(inventory?: Inventory, account: string | null = null) {
  const vault = inventory?.vaultId;
  const key = runningBillKey(account, vault ?? "");
  const running = useSyncExternalStore(onRunningBill, () => runningBill(key));
  const writing = useRef(false);
  const [saving, setSaving] = useState<Paid>();
  const [sold, setSold] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const [problem, setProblem] = useState<SaleProblem>();
  const products = inventory?.products ?? nothing;
  const newest = useRef(products);
  newest.current = products;
  // While a bill is being saved its goods already leave the stock. It rests until then.
  const settled = useMemo(
    () => (saving ? undefined : settleSale(running.sale, products)),
    [saving, running, products],
  );
  const sale = settled?.sale ?? running.sale;
  useEffect(() => {
    if (!settled || settled.sale === running.sale || writing.current) return;
    if (runningBill(key) !== running) return;
    keepRunningBill(key, settled.sale, [...new Set([...running.repriced, ...settled.repriced])]);
  }, [settled, running, key]);
  /** The bill as it is at this moment. A tap can come before the next frame. */
  const latest = () => settleSale(runningBill(key).sale, newest.current).sale;
  const update = (next: SaleBill) => {
    if (writing.current) return;
    keepRunningBill(key, next, next.items.length ? runningBill(key).repriced : []);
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
    const settled = settleSale(runningBill(key).sale, newest.current);
    if (settled.gone)
      return void stop({
        text: `${inventoryCopy[locale].missing}: ${settled.gone.name}`,
        line: settled.gone.key,
      });
    const draft = price(settled.sale);
    if (billRateCurrencies(draft).some((code) => badRate(draft.rates?.[code])))
      return void stop({ text: ratesCopy[locale].badRate, place: "rate" });
    const { unfinished, totalMinor } = saleTotals(draft);
    if (unfinished)
      return void stop({
        text:
          commaText(locale, unfinished.quantity, unfinished.price) ??
          say(locale, parsePrice(unfinished.price) ? "writeQuantity" : "writePrice", {
            name: unfinished.name,
          }),
        line: unfinished.key,
      });
    // The money was counted by the total that stood there when the button was pressed.
    if (totalMinor !== totals.totalMinor)
      return void stop({ text: say(locale, "totalChanged", {}) });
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
      keepRunningBill(key, emptySale());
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
    /** What costs something else than when it was put on the bill, until that was seen. */
    repriced: running.repriced,
    priceSeen() {
      const now = runningBill(key);
      if (now.repriced.length) keepRunningBill(key, now.sale);
    },
    ratesOn,
    /** How many bills were saved here. The list starts fresh after each. */
    sold,
    save,
    /** Whether it could be saved now. What is missing is said. */
    check: (people?: readonly BillCustomer[]) => !!prepare("cash", people),
    /** What the bill has besides its lines: customer, day, discount, number, note. */
    set: (change: Partial<SaleBill>) => update({ ...latest(), ...change }),
    put(product: Product, sizeId?: string) {
      if (!onBill(product)) return;
      const next = putOnBill(latest(), product, sizeId, currencyFor(product));
      update(next);
      return lineOf(next, product, sizeId)?.key;
    },
    /** Selling from the product's own page or menu: its line, opened. */
    begin(product: Product) {
      const line = lineOf(latest(), product)?.key ?? this.put(product);
      if (line !== undefined) setOpen(line);
      return line !== undefined;
    },
    /** From the list, where a line is known by its product and size. */
    stepProduct(product: Product, sizeId: string | undefined, by: 1 | -1) {
      const now = latest();
      const line = lineOf(now, product, sizeId);
      if (by > 0) this.put(product, sizeId);
      else if (line) update(stepLine(now, line.key, -1));
    },
    writeProduct(product: Product, sizeId: string | undefined, value: string) {
      const now = latest();
      const line = lineOf(now, product, sizeId);
      if (line) update(writeQuantity(now, line.key, value));
    },
    amount(name: string) {
      const next = addAmount(latest(), name, currencyFor());
      update(next.sale);
      if (next.key !== null) setOpen(next.key);
    },
    step: (line: number, by: 1 | -1) => update(stepLine(latest(), line, by)),
    /** In the open bill the last one goes with "Remove from bill", so a number that was
     *  only cleared leaves the line as it was. */
    quantity(line: number, value: string) {
      if (value.trim() && parseQuantity(value) !== 0) update(writeQuantity(latest(), line, value));
    },
    price: (line: number, value: string) => update(writePrice(latest(), line, value)),
    name(line: number, name: string) {
      const now = latest();
      update({
        ...now,
        items: now.items.map((item) =>
          item.key === line ? { ...item, name, amountOnly: false } : item,
        ),
      });
    },
    size(line: number, product: Product, sizeId: string) {
      const next = changeSize(latest(), line, product, sizeId);
      update(next.sale);
      setOpen(next.key);
    },
    remove: (line: number) => update(removeLine(latest(), line)),
    currency: (code: string) => update(changeBillCurrency(latest(), code)),
    rate: (code: string, rate: string) => update(setBillRate(latest(), code, rate)),
    /** Empties the bill and says how to take that back. */
    empty() {
      const before = latest();
      update(emptySale());
      setOpen(null);
      return () => {
        // The message can outlive the kaata it is about.
        if (inventory?.isCurrent() && !runningBill(key).sale.items.length) update(before);
      };
    },
  };
}
export type Sale = ReturnType<typeof useSale>;
