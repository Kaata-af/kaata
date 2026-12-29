import * as Popover from "@radix-ui/react-popover";
import { Calculator, Check, Coins, FileText, ShoppingCart, Tag, UserPlus } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { SelectField } from "../../components/ui/select-field";
import {
  billBookCopy,
  billNumber,
  BILL_ITEM_LIMIT,
  calculateBill,
  metalUnitLabel,
  nextBillNumber,
  transactionTime,
  type Product,
} from "../../lib/mobile-domain";
import {
  beyondStock,
  billRateCurrencies,
  emptySale,
  ratePrices,
  removeLine,
  saleFull,
  settleSale,
  stepLine,
  wrongDiscount,
  wrongRate,
} from "../../lib/mobile-sale";
import { catalogCopy, say, stockText } from "../../lib/mobile-stock";
import { webCustomerNumbersAvailable } from "../../lib/web-customer-numbers";
import type { WebLedger, WebPerson } from "../../lib/web-ledger";
import { waitsForLimit } from "../../lib/web-outbox";
import type { Transaction } from "../../lib/web-transactions";
import { workspaceCopy } from "./copy";
import { CustomerMenu } from "./CustomerMenu";
import { DateButton } from "./DateField";
import { HawalaAccountDialog, type HawalaAccountSeed } from "./HawalaAccountDialog";
import { LineCost } from "./LineCost";
import { posCopy } from "./inventory-pos-copy";
import { ActionMenu, MenuChoices, usePanel } from "./MenuSheet";
import { localDateValue, money, numberText } from "./model";
import { RateField } from "./RateField";
import { SaleSummary } from "./SaleSummary";
import {
  changeSaleCurrency,
  joinSale,
  nameLine,
  tapRate,
  typePrice,
  typeQuantity,
  typeRate,
  writeSplitPrice,
  type Paid,
  type WebSale,
} from "./stock-sale";
import { Stepper, StockMoney, useStockWords } from "./StockParts";
import { useTallyWords } from "./tally-words";
import { unsentCopy } from "./unsent-copy";
import { lineTotal, type Sale } from "./use-sale";
import { Icon, Notice } from "./WorkspaceUI";
import "./BillDialog.css";
import "./InventoryPOS.css";
import "./StockSell.css";

type Part = "discount" | "more";
/** A line to bring into view. One that is only an amount asks for it at once. */
export type LineShown = { key: number; ask?: boolean };

/** The bill that grows beside the products. The buttons below it say what happened with the
 *  money, so nothing else has to be filled in to sell for cash. */
export function StockBill({
  sale,
  ledger,
  products,
  records,
  line: shownLine,
  canWrite,
  canAddCustomer,
  empty,
  close,
  onAmount,
  onEmptied,
  onRefreshLedger,
}: {
  sale: Sale;
  ledger: WebLedger;
  products: readonly Product[];
  records?: ReadonlyMap<string, Transaction>;
  line?: LineShown;
  canWrite: boolean;
  canAddCustomer: boolean;
  /** In place of the lines, while there are none. */
  empty: ReactNode;
  /** Only where the bill lies over the page. */
  close?: () => void;
  onAmount: () => void;
  onEmptied: (before: WebSale) => void;
  onRefreshLedger: () => Promise<void>;
}) {
  const { c, lang } = useStockWords();
  const w = workspaceCopy[lang];
  const b = billBookCopy[lang];
  const p = posCopy[lang];
  const words = useTallyWords();
  const id = useId();
  const root = useRef<HTMLElement>(null);
  const panel = usePanel();
  const { sale: bill, priced, bills, split, problem, saving, currencies } = sale;
  const [open, setOpen] = useState<Part | undefined>(bill.discount ? "discount" : undefined);
  const [step, setStep] = useState<"bill" | "account">("bill");
  const [adding, setAdding] = useState<HawalaAccountSeed>();
  const [reviewed, setReviewed] = useState(true);
  /** "On account" was pressed, and only the customer is missing. */
  const asksWho = useRef(false);
  const busy = !!saving;
  const blocked = busy || !canWrite || !!sale.unavailable;
  const count = bill.items.length;
  const [first] = bills;
  const total = split ? null : first.totalMinor;
  const onAccount = step === "account" && !!bill.customerId && total !== null && !split;

  // Go where the problem can be put right.
  useEffect(() => {
    if (problem?.place === "discount" || problem?.place === "more") setOpen(problem.place);
    if (problem?.place && problem.place !== "customer") setStep("bill");
    if (problem?.place === "rate")
      root.current
        ?.querySelector<HTMLInputElement>(`[data-rate="${wrongRate(priced)}"] input`)
        ?.focus();
    if (problem?.line === undefined) return;
    setStep("bill");
    show(problem.line, true);
  }, [problem]);
  useEffect(() => {
    if (shownLine) show(shownLine.key, !!shownLine.ask);
  }, [shownLine]);
  useEffect(() => {
    if (count) return;
    setStep("bill");
    setOpen(undefined);
    setReviewed(true);
  }, [count]);
  function show(key: number, ask: boolean) {
    const line = root.current?.querySelector<HTMLElement>(`[data-line="${key}"]`);
    const body = line?.closest<HTMLElement>(".stock-bill-body");
    if (!line || !body) return;
    const [from, to] = [line, body].map((element) => element.getBoundingClientRect());
    if (from.top < to.top) body.scrollTop -= to.top - from.top;
    else if (from.bottom > to.bottom) body.scrollTop += from.bottom - to.bottom;
    if (!ask) return;
    // What is wrong comes first, also below a price that is right.
    const wrong = line.querySelector<HTMLInputElement>("input[aria-invalid]");
    const price = line.querySelector<HTMLInputElement>(".workspace-joined > input");
    (wrong ?? price)?.focus({ preventScroll: true });
  }

  const label = (code: string) => metalUnitLabel(code, lang);
  const pay = (how: Paid) => {
    if (blocked || !count) return;
    if (how !== "account") return void sale.save(how);
    if (split) return void sale.save("account");
    if (!sale.check()) return;
    if (bill.customerId) return setStep("account");
    panel.change(true);
    asksWho.current = true;
  };
  const choose = (person: WebPerson | null) => {
    sale.set({ customerId: person?.user_id, customer: person?.name ?? "" });
    if (person && asksWho.current) setStep("account");
    asksWho.current = false;
  };
  const paidNow = bill.paid ?? "";
  const by = bill.payment === "bank" ? "bank" : "cash";
  const account = calculateBill({ ...priced, paid: paidNow.trim() || "0" });
  const saveAccount = () => {
    if (!blocked && account.due !== null) void sale.save("account", paidNow.trim() || "0", by);
  };

  // Ctrl and Enter finish the sale from anywhere on the page.
  const finish = useRef(() => {});
  finish.current = () => {
    if (sale.receipt || sale.pending) return;
    if (onAccount) saveAccount();
    else pay("cash");
  };
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.repeat) return;
      // Another window on top has its own Enter.
      const over = [...document.querySelectorAll("dialog[open], .nav-popover")];
      if (over.some((element) => !element.contains(root.current))) return;
      event.preventDefault();
      finish.current();
    };
    window.addEventListener("keydown", press, true);
    return () => window.removeEventListener("keydown", press, true);
  }, []);

  const closeButton = close && (
    <button
      type="button"
      className="workspace-icon-button"
      aria-label={w.close}
      disabled={busy}
      onClick={close}
    >
      <Icon name="close" />
    </button>
  );
  const heading = (title: ReactNode, tools?: ReactNode, back?: () => void) => (
    <header className={close ? "workspace-dialog-heading" : undefined}>
      {back && (
        <button
          type="button"
          className="workspace-icon-button stock-back"
          aria-label={c.bill}
          disabled={busy}
          onClick={back}
        >
          <Icon name="back" />
        </button>
      )}
      <h2 id={id} tabIndex={-1}>
        {title}
      </h2>
      {tools}
      {closeButton}
    </header>
  );
  const frame = (content: ReactNode) => (
    <section ref={root} className="stock-bill workspace-form" aria-labelledby={id}>
      {content}
    </section>
  );

  if (sale.receipt)
    return frame(
      <>
        {heading(p.complete)}
        <div className="stock-bill-body pos-done">
          <span className="pos-done-mark" aria-hidden="true">
            <Check />
          </span>
          <p className="sr-only" role="status">
            {p.complete}
          </p>
          {sale.replaced ? (
            <p>{p.alreadyFiled}</p>
          ) : (
            <SaleSummary sale={sale.receipt[0]} relatedSales={sale.receipt} />
          )}
          {waitsForLimit(sale.receipt[0].id) && <p>{unsentCopy[lang].limitWaits}</p>}
          <button
            type="button"
            className="workspace-button primary"
            onClick={() => {
              sale.done();
              close?.();
            }}
          >
            {p.newSale}
          </button>
        </div>
      </>,
    );
  if (sale.pending)
    return frame(
      <>
        {heading(
          <>
            {c.bill} <bdi dir="ltr">#{billNumber(sale.pending[0].id, sale.pending[0].bill)}</bdi>
          </>,
        )}
        <div className="stock-bill-body pos-done">
          <p className="pos-amounts">
            {sale.pending.map(({ currency, amount_minor }) => (
              <StockMoney key={currency} minor={amount_minor} currency={currency} />
            ))}
          </p>
          <p role="status">{busy ? w.saving : problem?.text || p.pending}</p>
          <button
            type="button"
            className="workspace-button primary"
            disabled={busy || !canWrite}
            onClick={() => void sale.again()}
          >
            {p.checkSale}
          </button>
        </div>
      </>,
    );
  if (!count)
    return frame(
      <>
        {heading(c.bill)}
        <div className="stock-bill-body pos-blank">
          {(problem || sale.unavailable) && <Notice error>{problem?.text ?? p.storage}</Notice>}
          <ShoppingCart aria-hidden="true" />
          {empty}
        </div>
      </>,
    );

  const news = (
    <>
      {sale.changedPrices.slice(0, 3).map((name) => (
        <p key={name} className="stock-attention" role="status">
          {say(lang, "priceChanged", { name })}
        </p>
      ))}
      {(problem || sale.unavailable) && (
        <p className="workspace-form-error" role="alert">
          {problem?.text ?? p.storage}
        </p>
      )}
    </>
  );
  const customers = (trigger: ReactNode) => (
    <CustomerMenu
      people={sale.people}
      showNumbers={webCustomerNumbersAvailable(ledger)}
      value={bill.customerId}
      panel={{
        ...panel,
        change(next) {
          asksWho.current = false;
          panel.change(next);
        },
      }}
      trigger={<Popover.Trigger asChild>{trigger}</Popover.Trigger>}
      onChange={choose}
      onAdd={canAddCustomer ? (name) => setAdding({ name, phone: "" }) : undefined}
    />
  );
  const newCustomer = adding && (
    <HawalaAccountDialog
      side="customer"
      seed={adding}
      ledger={ledger}
      canAdd={canWrite}
      onRefresh={onRefreshLedger}
      onClose={() => setAdding(undefined)}
      onSelect={(person) => {
        setAdding(undefined);
        choose(person);
      }}
    />
  );

  if (onAccount)
    return frame(
      <>
        {heading(c.onAccount, undefined, () => {
          sale.setProblem(undefined);
          setStep("bill");
        })}
        <form
          className="stock-bill-form"
          onSubmit={(event) => {
            event.preventDefault();
            saveAccount();
          }}
        >
          <fieldset className="stock-bill-body" disabled={blocked}>
            {customers(
              <button type="button" ref={panel.button} className="stock-buyer">
                <bdi>{bill.customer}</bdi>
                <span>{c.change}</span>
              </button>,
            )}
            <div className="stock-sum">
              <span>{c.total}</span>
              <StockMoney minor={total!} currency={priced.currency} />
            </div>
            <label>
              {c.paidNow}
              <span className="workspace-joined">
                <input
                  // On a phone the keyboard would hide the button to save.
                  autoFocus={!close}
                  dir="ltr"
                  inputMode="decimal"
                  autoComplete="off"
                  maxLength={20}
                  placeholder="0"
                  value={paidNow}
                  aria-invalid={account.due === null || undefined}
                  onChange={(event) => sale.set({ paid: numberText(event.currentTarget.value) })}
                />
                <span dir="ltr">{label(priced.currency)}</span>
              </span>
              {account.due === null && <small className="pos-short">{b.invalidPaid}</small>}
            </label>
            {!!account.paid && (
              <div className="workspace-segments" role="group" aria-label={p.method}>
                {(["cash", "bank"] as const).map((way) => (
                  <button
                    key={way}
                    type="button"
                    aria-pressed={by === way}
                    onClick={() => sale.set({ payment: way })}
                  >
                    {way === "cash" ? c.cash : c.online}
                  </button>
                ))}
              </div>
            )}
          </fieldset>
          <footer>
            {news}
            <div className="stock-sum" data-total>
              <span>{say(lang, "goesOnAccount", { name: bill.customer })}</span>
              {account.due === null ? (
                "—"
              ) : (
                <StockMoney minor={account.due} currency={priced.currency} />
              )}
            </div>
            <button
              type="submit"
              className="workspace-button primary"
              aria-keyshortcuts="Control+Enter"
              disabled={blocked || account.due === null}
            >
              {busy ? w.saving : c.save}
              <FinishKey />
            </button>
          </footer>
        </form>
        {newCustomer}
      </>,
    );

  const today = localDateValue();
  const date = bill.dated ? bill.date : today;
  const foreign = split ? [] : billRateCurrencies(priced);
  const beyond = beyondStock(priced, products);
  const toggle = (part: Part) => setOpen(open === part ? undefined : part);
  const chip = (icon: ReactNode, text: string, onClick: () => void, expanded?: boolean) => (
    <button
      type="button"
      className="workspace-chip"
      aria-expanded={expanded}
      data-on={expanded || undefined}
      onClick={onClick}
    >
      {icon}
      {text}
    </button>
  );
  const lines = bills.map(({ bill: part, items }) => (
    <div key={part.currency}>
      {split && (
        <h3 className="stock-part">
          <bdi dir="ltr">{label(part.currency)}</bdi>
        </h3>
      )}
      <ul className="pos-lines">
        {part.items.map((item, index) => {
          const { key } = item;
          const product = products.find(({ id }) => id === item.productId);
          const short = beyond.get(key);
          const value = lineTotal(items[index]);
          const listed = item.catalog;
          const own = !item.productId;
          const name = own && item.name === b.amount ? "" : item.name;
          return (
            <li key={key} data-line={key}>
              <div className="pos-line-name">
                {own ? (
                  <input
                    className="bill-line-name"
                    dir="auto"
                    maxLength={100}
                    aria-label={c.lineName}
                    placeholder={c.lineName}
                    value={name}
                    onChange={(event) =>
                      sale.update(nameLine(bill, key, event.currentTarget.value, lang))
                    }
                  />
                ) : (
                  <strong>
                    <bdi>{item.name}</bdi>
                  </strong>
                )}
                <span>{value === null ? "—" : <StockMoney minor={value} />}</span>
                {own && (
                  <button
                    type="button"
                    className="workspace-icon-button bill-line-remove"
                    aria-label={`${c.removeLine} · ${item.name}`}
                    title={c.removeLine}
                    onClick={() => sale.update(removeLine(bill, key))}
                  >
                    <Icon name="trash" />
                  </button>
                )}
              </div>
              <div className="pos-line-fields">
                <Stepper
                  value={item.quantity}
                  label={[item.name, item.size].filter(Boolean).join(" · ")}
                  invalid={
                    !items[index].qty_milli ||
                    (!!item.size_id && items[index].qty_milli % 1000 !== 0)
                  }
                  least={own ? 1000 : undefined}
                  onStep={(by) => sale.update(stepLine(bill, key, by))}
                  onType={(text) => sale.update(typeQuantity(bill, key, text))}
                />
                {own ? (
                  <span className="pos-line-word" aria-hidden="true">
                    {c.price}
                  </span>
                ) : (
                  <bdi>{item.size ?? product?.unit}</bdi>
                )}
                <span
                  className="workspace-joined"
                  style={{ "--digits": item.price.length } as CSSProperties}
                >
                  <input
                    dir="ltr"
                    inputMode="decimal"
                    autoComplete="off"
                    maxLength={20}
                    placeholder="0"
                    aria-label={`${c.price} · ${item.name}`}
                    aria-invalid={!items[index].unit_minor || undefined}
                    value={item.price}
                    onFocus={(event) => event.currentTarget.select()}
                    onChange={(event) => {
                      const price = numberText(event.currentTarget.value);
                      sale.update(
                        split
                          ? writeSplitPrice(bill, item, price, part.currency)
                          : typePrice(bill, key, price),
                      );
                    }}
                  />
                  <span dir="ltr">{label(part.currency)}</span>
                </span>
              </div>
              <LineCost
                line={item}
                currency={part.currency}
                unitCost={items[index].unit_cost_minor}
                onChange={(patch) =>
                  sale.set({
                    items: bill.items.map((line) =>
                      line.key === key ? { ...line, ...patch } : line,
                    ),
                  })
                }
              />
              {settleSale({ ...bill, items: [item] }, products).gone && (
                <small className="pos-short" role="status">
                  {catalogCopy[lang].missing}{" "}
                  <button
                    type="button"
                    className="workspace-inline-link"
                    onClick={() => sale.update(removeLine(bill, key))}
                  >
                    {c.removeLine}
                  </button>
                </small>
              )}
              {!!listed?.minor && listed.currency !== part.currency && (
                <small>
                  {say(lang, "listPrice", {
                    price: `${money(BigInt(listed.minor))} ${label(listed.currency)}`,
                  })}
                </small>
              )}
              {short && (
                <small className="pos-short">
                  {short.on_hand_milli > 0
                    ? say(lang, "onlyLeft", { count: stockText(lang, short, short.on_hand_milli) })
                    : c.soldOut}
                </small>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  ));
  const splitStop =
    !bill.percent && bill.discount.trim() && !split ? p.splitFixedDiscount : undefined;
  return frame(
    <>
      {heading(
        <>
          {c.bill}
          <span className="workspace-tally">
            {say(lang, count === 1 ? "oneItem" : "items", { n: String(count) })}
          </span>
        </>,
        <button
          type="button"
          className="workspace-button ghost small"
          disabled={blocked}
          onClick={() => {
            sale.update(emptySale());
            onEmptied(bill);
          }}
        >
          <Icon name="trash" />
          {c.emptyBill}
        </button>,
      )}
      <form className="stock-bill-form" onSubmit={(event) => event.preventDefault()}>
        <fieldset className="stock-bill-body" disabled={blocked}>
          <div className="stock-chips">
            {customers(
              <button
                type="button"
                ref={panel.button}
                className="workspace-chip"
                data-on={!!bill.customerId || undefined}
              >
                <UserPlus aria-hidden="true" />
                <bdi>{bill.customerId ? bill.customer : c.customer}</bdi>
              </button>,
            )}
            <DateButton
              label={w.date}
              value={date}
              required
              text={date === today ? w.today : words.date(transactionTime(date))}
              onChange={(value) => value && sale.set({ date: value, dated: value !== today })}
            />
            {!split && currencies.length > 1 && (
              <ActionMenu
                label={b.billCurrency}
                text={label(bill.currency)}
                icon={<Coins aria-hidden="true" />}
                align="start"
              >
                {(done) => (
                  <MenuChoices
                    title={b.billCurrency}
                    value={bill.currency}
                    options={currencies.map((code) => ({ value: code, label: label(code) }))}
                    onChange={(code) => {
                      done();
                      if (code === bill.currency) return;
                      sale.update(changeSaleCurrency(bill, code));
                      setReviewed(false);
                    }}
                  />
                )}
              </ActionMenu>
            )}
          </div>
          {!reviewed && !split && (
            <p className="stock-attention" role="status">
              {b.reviewCurrencyAmounts}
            </p>
          )}
          {count >= BILL_ITEM_LIMIT && <p role="status">{p.limit}</p>}
          {sale.canSplit && (
            <div className="pos-split">
              <label>
                <input
                  type="checkbox"
                  checked={split}
                  disabled={!!splitStop}
                  aria-describedby={id + "-split"}
                  onChange={(event) => {
                    if (event.currentTarget.checked)
                      sale.set({ splitPayment: true, percent: true });
                    else sale.update(joinSale(bill));
                  }}
                />
                {p.splitCurrencies}
              </label>
              <small id={id + "-split"}>{splitStop ?? p.splitHint}</small>
            </div>
          )}
          {lines}
          {/* Also with exchange rates off. Then it stays empty until somebody writes one. */}
          {foreign.map((code) => (
            <RateField
              key={code}
              currency={priced.currency}
              code={code}
              rate={priced.rates?.[code]}
              defaulted={priced.rates?.[code] !== bill.rates?.[code]}
              hint={catalogCopy[lang][ratePrices(priced, code) ? "exchangeRateHint" : "rateCost"]}
              onChange={(rate) => sale.update(typeRate(bill, code, rate))}
              onTap={(rate) => sale.update(tapRate(bill, code, rate))}
            />
          ))}
          <div className="stock-chips">
            {!split && !saleFull(bill) && chip(<Calculator />, c.amountLine, onAmount)}
            {chip(<Tag />, c.discount, () => toggle("discount"), open === "discount")}
            {chip(<FileText />, c.billMore, () => toggle("more"), open === "more")}
          </div>
          {open === "discount" && (
            <label>
              {c.discount}
              <span className="workspace-joined">
                <input
                  autoFocus={!bill.discount}
                  dir="ltr"
                  inputMode="decimal"
                  autoComplete="off"
                  maxLength={20}
                  placeholder="0"
                  value={bill.discount}
                  aria-invalid={bills.some(wrongDiscount) || undefined}
                  onChange={(event) =>
                    sale.set({ discount: numberText(event.currentTarget.value) })
                  }
                />
                {split ? (
                  <span dir="ltr">%</span>
                ) : (
                  <SelectField
                    dir="ltr"
                    aria-label={`${c.discount} · ${w.currency}`}
                    value={bill.percent ? "percent" : "amount"}
                    disabled={blocked}
                    onValueChange={(value) => sale.set({ percent: value === "percent" })}
                    options={[
                      { value: "amount", label: label(priced.currency) },
                      { value: "percent", label: "%" },
                    ]}
                  />
                )}
              </span>
              {bills.some(wrongDiscount) && problem?.place !== "discount" && (
                <small className="pos-short">{b.invalidDiscount}</small>
              )}
            </label>
          )}
          {open === "more" && (
            <>
              <label>
                {b.number}
                <input
                  dir="ltr"
                  autoComplete="off"
                  maxLength={32}
                  placeholder={records ? nextBillNumber([...records.values()]) : undefined}
                  value={bill.numbered ? bill.number : ""}
                  aria-invalid={problem?.text === b.duplicateNumber || undefined}
                  onChange={(event) => {
                    const number = numberText(event.currentTarget.value);
                    sale.set({ number, numbered: !!number.trim() });
                  }}
                />
              </label>
              {!bill.customerId && (
                <label>
                  {b.customerHint}
                  <input
                    dir="auto"
                    autoComplete="off"
                    maxLength={100}
                    value={bill.customer}
                    onChange={(event) => sale.set({ customer: event.currentTarget.value })}
                  />
                </label>
              )}
              <label>
                {b.note}
                <textarea
                  dir="auto"
                  rows={2}
                  maxLength={500}
                  value={bill.note}
                  onChange={(event) => sale.set({ note: event.currentTarget.value })}
                />
              </label>
            </>
          )}
        </fieldset>
        <footer>
          {news}
          {bills.map(({ bill: part, totalMinor, discount }) => (
            <div key={part.currency} className="stock-sum" data-total>
              <span>
                {c.total}
                {!!discount && totalMinor !== null && (
                  <small>
                    {c.discount} <StockMoney minor={discount} />
                  </small>
                )}
              </span>
              {totalMinor === null ? (
                "—"
              ) : (
                <StockMoney minor={totalMinor} currency={part.currency} />
              )}
            </div>
          ))}
          <button
            type="button"
            className="workspace-button primary"
            aria-keyshortcuts="Control+Enter"
            disabled={blocked}
            onClick={() => pay("cash")}
          >
            {saving === "cash" ? w.saving : c.cashTaken}
            <FinishKey />
          </button>
          <div className="stock-ways">
            {(["account", "online"] as const).map((how) => (
              <button
                key={how}
                type="button"
                className="workspace-button"
                disabled={blocked}
                onClick={() => pay(how)}
              >
                {saving === how ? w.saving : how === "account" ? c.onAccount : c.onlineTaken}
              </button>
            ))}
          </div>
        </footer>
      </form>
      {newCustomer}
    </>,
  );
}

/** The keys that finish the sale, for people with a keyboard. */
function FinishKey() {
  const mac = /Mac/.test(navigator.platform ?? "");
  return (
    <kbd className="stock-key" dir="ltr" aria-hidden="true">
      {mac ? "⌘" : "Ctrl"} ⏎
    </kbd>
  );
}

/** The same bill over the page, where there is no room beside the products. */
export function StockBillSheet({
  label,
  busy,
  onClose,
  children,
}: {
  label: string;
  busy: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  // Before the bill looks for the line it should show.
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    // The first button in it empties the bill, so it doesn't start there.
    node.querySelector("h2")?.focus();
    return () => node.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="workspace-dialog stock-bill-sheet"
      aria-label={label}
      // The bill is kept, so a drag or a tap outside never loses anything.
      data-keep={busy}
      onCancel={(event) => {
        event.preventDefault();
        if (busy) return;
        // From "On account" it goes back to the bill.
        const back = dialog.current?.querySelector<HTMLButtonElement>(".stock-back");
        if (back) back.click();
        else onClose();
      }}
      // A second Back or Escape in a row closes it without asking.
      onClose={() => {
        if (dialog.current?.open) return;
        if (busy) dialog.current?.showModal();
        else onClose();
      }}
    >
      {children}
    </dialog>
  );
}
