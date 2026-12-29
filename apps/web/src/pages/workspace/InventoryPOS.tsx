import { Check, ChevronsUpDown, Minus, Plus, ShoppingCart } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { SelectField } from "../../components/ui/select-field";
import { useI18n } from "../../lib/i18n";
import { webCustomerNumbersAvailable } from "../../lib/web-customer-numbers";
import { CustomerMenu } from "./CustomerMenu";
import {
  BILL_ITEM_LIMIT,
  billBookCopy,
  billNumber,
  calculateBill,
  formatQuantity,
  lineMilli,
  metalUnitLabel,
  parseQuantity,
  sameProductCode,
  setBillRate,
  soughtProduct,
  stockKey,
  stockTotal,
  unreadableQuantity,
  type BillDraft,
  type Product,
} from "../../lib/mobile-domain";
import { ratePrices, wrongRate } from "../../lib/mobile-sale";
import { commaText, say } from "../../lib/mobile-stock";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import type { WebLedger, WebPerson } from "../../lib/web-ledger";
import { WebLedgerError } from "../../lib/web-ledger-protocol";
import { waitsForLimit } from "../../lib/web-outbox";
import { saveSales } from "../../lib/web-record-saves";
import type { Transaction, TransactionChange } from "../../lib/web-transactions";
import type { ExchangeRates } from "../../lib/web-rates";
import { canCreateInWebBook } from "../../lib/web-visibility";
import { workspaceCopy } from "./copy";
import { HawalaAccountDialog, type HawalaAccountSeed } from "./HawalaAccountDialog";
import { inventoryCopy } from "./inventory-copy";
import { posCopy } from "./inventory-pos-copy";
import {
  addPOSProduct,
  changePOSCurrency,
  keepPendingSale,
  neverSent,
  newPOSDraft,
  pendingPOSKey,
  pendingSaleLeaves,
  posCartKey,
  posCurrencies,
  posCustomers,
  posRateCurrencies,
  posSaleChange,
  preparePOS,
  prepareSplitPOS,
  pricedPOSDraft,
  readPendingPOSCheckout,
  readPOSCart,
  sellable,
  splitPOSDrafts,
} from "./inventory-pos-model";
import { LineCost } from "./LineCost";
import { SearchField } from "./ListToolbar";
import { usePanel } from "./MenuSheet";
import { endField, fieldDigits, localDateValue, money } from "./model";
import { RateField } from "./RateField";
import { ratesCopy } from "./rates-copy";
import { saleBoard } from "./rates-model";
import { saleRefusal } from "./sale-refusal";
import { SaleSummary } from "./SaleSummary";
import { wholePieces } from "./stock-draft";
import { hasProduct, searchGoods, sellTyped, wrongCost } from "./stock-sale";
import { sellTypedText } from "./stock-web-copy";
import { StockCount } from "./StockCount";
import { transactionsCopy } from "./transactions-copy";
import { unsentCopy } from "./unsent-copy";
import { useRates } from "./useExchangeRates";
import { useMedia } from "./use-media";
import { GoldLink, refreshWebProDisplays } from "./WebPro";
import { WorkspaceHeader } from "./WorkspaceHeader";
import { Empty, Icon, Notice } from "./WorkspaceUI";
import * as Popover from "@radix-ui/react-popover";
import "./BillDialog.css";
import "./InventoryPOS.css";

const pageSize = 60;
// Below this the cart no longer fits beside the products and opens as a sheet.
const NARROW = "(max-width: 759px)";

// One line per product and size. A typed one is only itself.
const lineKey = (line: BillDraft["items"][number]) =>
  line.productId
    ? stockKey({ product_id: line.productId, size_id: line.size_id })
    : `typed:${line.key}`;

type Props = {
  ledger: WebLedger;
  session: WebSession;
  products: Product[];
  records?: ReadonlyMap<string, Transaction>;
  canSell: boolean;
  canWrite: boolean;
  upgrade: boolean;
  tabs: ReactNode;
  // What to do in a shop that has nothing to sell yet.
  start: ReactNode;
  photo: (id: string) => ReactNode;
  onShown: (ids: string[]) => void;
  onSaved: (rows: Transaction[]) => void;
  onDenied: () => void;
  onRefresh: () => void;
  onRefreshLedger: () => Promise<void>;
};

export function InventoryPOS({
  ledger,
  session,
  products,
  records,
  canSell,
  canWrite,
  upgrade,
  tabs,
  start,
  photo,
  onShown,
  onSaved,
  onDenied,
  onRefresh,
  onRefreshLedger,
}: Props) {
  const { lang } = useI18n();
  const { rates } = useRates();
  const board = useRef<ExchangeRates | null>(null);
  const c = workspaceCopy[lang];
  const t = inventoryCopy[lang];
  const p = posCopy[lang];
  const b = billBookCopy[lang];
  const narrow = useMedia(NARROW);
  const currencies = posCurrencies(ledger);
  const pendingKey = pendingPOSKey(session.account_id, ledger.vault_id);
  const cartKey = posCartKey(session.account_id, ledger.vault_id);
  const [initial] = useState(() => {
    try {
      const pending = readPendingPOSCheckout(window.sessionStorage, pendingKey);
      const draft = readPOSCart(window.sessionStorage, cartKey, currencies);
      const saved = draft as BillDraft & {
        splitPayment?: unknown;
        splitPrices?: Record<string, unknown>;
      };
      const splitPrices = new Map<string, string>();
      for (const line of draft.items) {
        if (!line.productId) continue;
        const price = saved.splitPrices?.[lineKey(line)];
        if (typeof price === "string" && price.length <= 20) splitPrices.set(lineKey(line), price);
      }
      return {
        pending,
        unavailable: false,
        draft,
        splitPayment: saved.splitPayment === true,
        splitPrices,
      };
    } catch {
      return {
        pending: null,
        unavailable: true,
        draft: newPOSDraft(currencies[0] ?? ""),
        splitPayment: false,
        splitPrices: new Map<string, string>(),
      };
    }
  });
  const [draft, setDraft] = useState(initial.draft);
  const [splitPayment, setSplitPayment] = useState(initial.splitPayment);
  const [splitPrices, setSplitPrices] = useState(initial.splitPrices);
  const [pending, setPending] = useState(initial.pending);
  const [receipt, setReceipt] = useState<Transaction[] | null>(null);
  const [replaced, setReplaced] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [quantityToAdd, setQuantityToAdd] = useState("1");
  const [addIssue, setAddIssue] = useState<
    "invalidQuantity" | "wholeOnly" | "cartQuantity" | "limit" | { text: string } | null
  >(null);
  const typed = soughtProduct(query).name ?? "";
  const quantityMessage = useId();
  const [category, setCategory] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const [busy, setBusy] = useState(false);
  const [reviewCurrency, setReviewCurrency] = useState(false);
  const [discounting, setDiscounting] = useState(!!initial.draft.discount);
  const [cartOpen, setCartOpen] = useState(false);
  // A typed line that was just added. It still lacks its price, so the cursor goes there.
  const [asked, setAsked] = useState<number>();
  useEffect(() => {
    if (asked === undefined) return;
    setAsked(undefined);
    const line = document.querySelector(`.pos-lines > [data-line="${asked}"]`);
    line?.scrollIntoView({ block: "nearest" });
    const fields = [...(line?.querySelectorAll<HTMLInputElement>("input:required") ?? [])];
    fields.find((field) => !field.value)?.focus({ preventScroll: true });
  }, [asked]);
  const [adding, setAdding] = useState<HawalaAccountSeed | null>(null);
  const sending = useRef<AbortController | null>(null);
  // A sale that somebody confirmed is still sent when only the page changes. It stays in this
  // tab, and the next visit finds it among the saved ones.
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => void (gone.current = true);
  }, []);
  useEffect(() => {
    try {
      if (draft.items.length) {
        window.sessionStorage.setItem(
          cartKey,
          JSON.stringify({ ...draft, splitPayment, splitPrices: Object.fromEntries(splitPrices) }),
        );
      } else window.sessionStorage.removeItem(cartKey);
    } catch {
      /* The cart still works until this page closes. */
    }
  }, [cartKey, draft, splitPayment, splitPrices]);

  // A scanner types into the search field, so have it ready at a real keyboard.
  const search = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (window.matchMedia("(hover: hover)").matches)
      search.current?.querySelector("input")?.focus({ preventScroll: true });
  }, []);

  const catalog = useMemo(() => products.filter(sellable), [products]);
  const byID = useMemo(() => new Map(catalog.map((product) => [product.id, product])), [catalog]);
  const categories = useMemo(
    () =>
      [...new Set(catalog.map((product) => product.category.trim()).filter(Boolean))].sort((a, z) =>
        a.localeCompare(z, lang),
      ),
    [catalog, lang],
  );
  const matches = useMemo(() => searchGoods(catalog, category, query), [catalog, category, query]);
  const shown = matches.slice(0, limit);
  const shownKey = shown.map((product) => product.id).join(",");
  useEffect(() => onShown(shownKey ? shownKey.split(",") : []), [shownKey, onShown]);
  const people = useMemo(
    () => posCustomers(ledger.people).sort((a, z) => a.name.localeCompare(z.name, lang)),
    [ledger.people, lang],
  );
  const foreign = posRateCurrencies(draft);
  const rateBoard = (board.current = saleBoard(board.current, rates, foreign));
  const priced = useMemo(() => pricedPOSDraft(draft, rateBoard), [draft, rateBoard]);
  const single = calculateBill(priced);
  const sections = splitPOSDrafts(draft, currencies, splitPrices);
  const canSplit = sections.length > 1;
  const split = splitPayment && canSplit;
  useEffect(() => {
    if (!canSplit) setSplitPayment(false);
  }, [canSplit]);
  const sales = (split ? sections : [priced]).map((part) => ({
    draft: part,
    ...(split ? calculateBill(part) : single),
  }));
  const mode = draft.paid === null ? "full" : draft.payment === "unpaid" ? "unpaid" : "partial";
  const blocked = !canSell || !!pending || busy || initial.unavailable;
  const validQuantityToAdd = !!parseQuantity(quantityToAdd);
  const quantityIssue = addIssue === "invalidQuantity" || addIssue === "wholeOnly";
  const amount = (minor: number, code = draft.currency) => (
    <bdi dir="ltr">
      {money(BigInt(minor))} {metalUnitLabel(code, lang)}
    </bdi>
  );

  function confirm(rows: Transaction[], submitted: TransactionChange[]) {
    try {
      window.sessionStorage.removeItem(pendingKey);
    } catch {
      setError(p.storage);
      return;
    }
    setReceipt(rows);
    setReplaced(
      rows.some((row, index) => row.mutation_id !== submitted[index].mutation_id || row.deleted),
    );
    setPending(null);
    setError("");
    setDraft(newPOSDraft(draft.currency, draft.rates));
    setSplitPayment(false);
    setSplitPrices(new Map());
    setQuantityToAdd("1");
    setAddIssue(null);
    setDiscounting(false);
    setReviewCurrency(false);
    onSaved(rows);
  }
  // A refresh can bring the sale back before its own answer does.
  useEffect(() => {
    if (!canSell || busy || !pending || !records) return;
    const rows = pending.flatMap((change) => records.get(change.id) ?? []);
    if (rows.length === pending.length) confirm(rows, pending);
  }, [pending, records, canSell, busy]);

  function update(patch: Partial<BillDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError("");
    setAddIssue(null);
  }
  function revise(id: string, patch: Partial<BillDraft["items"][number]>) {
    setDraft((current) => ({
      ...current,
      items: current.items.map((line) => (lineKey(line) === id ? { ...line, ...patch } : line)),
    }));
    setError("");
    setAddIssue(null);
  }
  function remove(id: string) {
    update({ items: draft.items.filter((line) => lineKey(line) !== id) });
    setSplitPrices((current) => new Map([...current].filter(([line]) => line !== id)));
  }
  function step(id: string, quantity: string, by: number) {
    if (unreadableQuantity(quantity)) return;
    const next = (parseQuantity(quantity) ?? 0) + by * 1000;
    if (next <= 0) remove(id);
    else if (parseQuantity(formatQuantity(next))) revise(id, { quantity: formatQuantity(next) });
  }
  function add(product: Product) {
    if (blocked || sending.current) return false;
    if (!validQuantityToAdd) {
      setAddIssue("invalidQuantity");
      return false;
    }
    if (product.sizes && parseQuantity(quantityToAdd)! % 1000 !== 0) {
      setAddIssue("wholeOnly");
      return false;
    }
    const next = addPOSProduct(draft, product, currencies, quantityToAdd);
    if (next === draft) {
      const inCart = draft.items.some((line) => line.productId === product.id);
      setAddIssue(inCart ? "cartQuantity" : "limit");
      return false;
    }
    // The next product after a finished sale starts the next sale.
    setReceipt(null);
    setDraft(next);
    setQuantityToAdd("1");
    setAddIssue(null);
    setError("");
    return true;
  }

  /** What isn't among the products can be sold too, as a line of its own. Without a name
   *  the line asks for that first. */
  function addTyped(name: string) {
    if (blocked || sending.current) return;
    if (!validQuantityToAdd) return setAddIssue("invalidQuantity");
    const next = sellTyped(
      split ? { ...draft, splitPayment: true } : draft,
      name || b.item,
      quantityToAdd,
      currencies,
      lang,
    );
    if ("problem" in next) return setAddIssue({ text: next.problem });
    const { sale, key } = next;
    setReceipt(null);
    setDraft({
      ...sale,
      items: sale.items.map((line) => (line.key === key ? { ...line, name } : line)),
    });
    setQuantityToAdd("1");
    setAddIssue(null);
    setError("");
    setQuery("");
    setAsked(key);
    if (narrow) setCartOpen(true);
  }

  function addSearchMatch() {
    if (!query.trim()) return;
    // A barcode scanner types the code and presses Enter.
    const exact = [...matches, ...catalog].find((product) => sameProductCode(product.sku, query));
    const product = exact ?? (matches.length === 1 ? matches[0] : undefined);
    if (!product) return;
    if (!add(product)) return false;
    setQuery("");
    return true;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSell || sending.current || initial.unavailable) return;
    let changes = pending;
    if (!changes) {
      const date = localDateValue();
      const grouped = commaText(lang, ...draft.items.map((line) => line.quantity));
      if (split) {
        const prepared = prepareSplitPOS(
          { ...draft, date },
          byID,
          currencies,
          people,
          records?.values(),
          splitPrices,
        );
        if ("error" in prepared) {
          const reason = prepared.error;
          if (reason === "splitFixedDiscount") return setError(p.splitFixedDiscount);
          if (reason === "splitFullPayment") return setError(p.splitFullPayment);
          if (reason === "splitUnavailable") return setError(p.splitUnavailable);
          return setError(reason === "productChanged" ? p.unavailable : (grouped ?? b[reason]));
        }
        changes = prepared.changes;
      } else {
        const { currentTarget: form } = event;
        const focus = (place: string) => form.querySelector<HTMLInputElement>(place)?.focus();
        const rate = wrongRate(priced);
        if (rate) {
          focus(`[data-rate="${rate}"] input`);
          return setError(ratesCopy[lang].badRate);
        }
        const cost = wrongCost(priced, lang);
        if (cost) {
          focus(`[data-line="${cost.line}"] .pos-line-cost input`);
          return setError(cost.text);
        }
        const prepared = preparePOS({ ...priced, date }, byID, currencies, people);
        if ("error" in prepared)
          return setError(
            prepared.error === "productChanged" ? p.unavailable : (grouped ?? b[prepared.error]),
          );
        changes = [posSaleChange(prepared.input, records?.values())];
      }
      try {
        keepPendingSale(window.sessionStorage, pendingKey, changes);
      } catch {
        setError(p.storage);
        return;
      }
      setPending(changes);
    }
    const controller = new AbortController();
    sending.current = controller;
    setBusy(true);
    setError("");
    try {
      const onSend = () => pendingSaleLeaves(window.sessionStorage, pendingKey);
      const rows = await saveSales(
        { session, ledger, signal: controller.signal, onSend },
        changes,
      );
      if (!gone.current)
        confirm(
          rows.map((row) => {
            const latest = records?.get(row.id);
            return latest && latest.revision > row.revision ? latest : row;
          }),
          changes,
        );
    } catch (cause) {
      if (gone.current) return;
      const unsent = neverSent(window.sessionStorage, pendingKey, changes);
      const rejected = saleRefusal(cause, !!pending, lang, unsent);
      if (cause instanceof WebApiError) {
        if (cause.code === "pro_required") refreshWebProDisplays();
        else if (cause.status === 401 || cause.status === 403) onDenied();
      } else if (cause instanceof WebLedgerError && cause.code === "permission_denied") onDenied();
      if (rejected?.clear) {
        try {
          window.sessionStorage.removeItem(pendingKey);
          setPending(null);
        } catch {
          setError(p.storage);
          return;
        }
      }
      if (rejected) setError(rejected.message);
      onRefresh();
    } finally {
      sending.current = null;
      if (!gone.current) setBusy(false);
    }
  }

  const manual = (
    <button
      type="button"
      className="workspace-button"
      disabled={blocked || draft.items.length >= BILL_ITEM_LIMIT}
      onClick={() => addTyped("")}
    >
      <Icon name="plus" />
      {b.manual}
    </button>
  );
  const header = (action?: ReactNode) => (
    <WorkspaceHeader id="inventory-heading" title={p.pos} action={action} />
  );
  if ((!canSell || (!catalog.length && !draft.items.length)) && !pending && !receipt)
    return (
      <>
        {header()}
        <section className="workspace-report" aria-labelledby="inventory-heading">
          {tabs}
          <div className="workspace-list">
            {error && <Notice error>{error}</Notice>}
            {canSell ? (
              <Empty icon="inventory" title={t.empty} body={start ? t.emptyHint : ""}>
                {start}
                {manual}
              </Empty>
            ) : (
              <Empty icon="inventory" title={p.pos} body={upgrade ? p.gold : p.denied}>
                {upgrade && <GoldLink />}
              </Empty>
            )}
          </div>
        </section>
      </>
    );

  const count = draft.items.length;
  const splitRestriction =
    mode !== "full"
      ? p.splitFullPayment
      : !draft.percent && draft.discount.trim()
        ? p.splitFixedDiscount
        : "";
  const line = (
    item: BillDraft["items"][number],
    pricedItem: (typeof single.items)[number],
    currency: string,
  ) => {
    const id = lineKey(item);
    const own = !item.productId;
    const name = item.name || b.item;
    const product = own ? undefined : byID.get(item.productId!);
    const quantity = parseQuantity(item.quantity);
    const value =
      pricedItem.unit_minor && quantity
        ? stockTotal([{ ...pricedItem, product_id: item.productId ?? "" }])
        : null;
    const listed = item.catalog;
    // A typed line has a button of its own to remove it.
    const last = !own && !!quantity && quantity <= 1000;
    return (
      <li key={id} data-line={item.key}>
        <div className="pos-line-name">
          {own ? (
            <input
              required
              className="bill-line-name"
              dir="auto"
              autoComplete="off"
              maxLength={100}
              aria-label={b.item}
              placeholder={b.item}
              value={item.name}
              onChange={(event) => revise(id, { name: event.currentTarget.value })}
            />
          ) : (
            <strong>
              <bdi>{item.name}</bdi>
              {(item.size ?? product?.unit) && (
                <small>
                  {" · "}
                  <bdi>{item.size ?? product?.unit}</bdi>
                </small>
              )}
            </strong>
          )}
          <span>{value === null || !Number.isFinite(value) ? "—" : amount(value, currency)}</span>
          {own && (
            <button
              type="button"
              className="workspace-icon-button bill-line-remove"
              aria-label={`${b.remove} · ${name}`}
              title={b.remove}
              onClick={() => remove(id)}
            >
              <Icon name="trash" />
            </button>
          )}
        </div>
        <div className="pos-line-fields">
          <div className="pos-stepper" role="group" aria-label={b.quantity + " · " + name}>
            <button
              type="button"
              aria-label={last ? b.remove : p.less}
              disabled={own && (quantity ?? 0) <= 1000}
              onClick={() => step(id, item.quantity, -1)}
            >
              {last ? <Icon name="trash" /> : <Minus />}
            </button>
            <input
              required
              dir="ltr"
              inputMode="decimal"
              maxLength={18}
              aria-label={b.quantity + " · " + name}
              style={fieldDigits(item.quantity)}
              value={item.quantity}
              aria-invalid={!quantity || !wholePieces(product, item.quantity, item.size_id)}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => revise(id, { quantity: event.currentTarget.value })}
            />
            <button
              type="button"
              aria-label={(own ? p.more : p.add) + " · " + name}
              onClick={() => step(id, item.quantity, 1)}
            >
              <Plus />
            </button>
          </div>
          {own && (
            <span className="pos-line-word" aria-hidden="true">
              {b.price}
            </span>
          )}
          <span className="workspace-joined">
            <input
              required
              dir="ltr"
              inputMode="decimal"
              maxLength={20}
              placeholder="0.00"
              aria-label={b.price + " · " + name}
              value={item.price}
              onChange={(event) => {
                const value = event.currentTarget.value;
                if (split) {
                  setSplitPrices((current) => new Map(current).set(id, value));
                  setError("");
                } else {
                  revise(id, { price: value, priceOverride: true });
                  // The last price in the product's own currency counts in a split bill too.
                  if (item.catalog?.currency === currency)
                    setSplitPrices(
                      (current) => new Map([...current].filter(([line]) => line !== id)),
                    );
                }
              }}
            />
            <span dir="ltr">{currency}</span>
          </span>
        </div>
        <LineCost
          line={item}
          currency={currency}
          unitCost={pricedItem.unit_cost_minor}
          onChange={(patch) => revise(id, patch)}
        />
        {!own && !product && <small role="status">{p.unavailable}</small>}
        {!!listed?.minor && listed.currency !== currency && (
          <small>
            {t.price} · {amount(listed.minor, listed.currency)}
          </small>
        )}
        {product &&
        quantity &&
        product.on_hand_milli < lineMilli(product, { ...item, qty_milli: quantity }) ? (
          <small className="pos-short">{t.negativeHint}</small>
        ) : null}
      </li>
    );
  };

  const checkout = receipt ? (
    <div className="pos-done">
      <span className="pos-done-mark" aria-hidden="true">
        <Check />
      </span>
      <p className="sr-only" role="status">
        {p.complete}
      </p>
      {replaced ? (
        <p>{p.alreadyFiled}</p>
      ) : (
        <SaleSummary sale={receipt[0]} relatedSales={receipt} />
      )}
      {waitsForLimit(receipt[0].id) && <p>{unsentCopy[lang].limitWaits}</p>}
      <button
        type="button"
        className="workspace-button primary"
        onClick={() => {
          setReceipt(null);
          setCartOpen(false);
          setQuery("");
        }}
      >
        {p.newSale}
      </button>
    </div>
  ) : pending ? (
    <form className="pos-done" onSubmit={(event) => void submit(event)}>
      <h2>
        {b.bill} <bdi dir="ltr">#{billNumber(pending[0].id, pending[0].bill)}</bdi>
      </h2>
      <p className="pos-amounts">
        {pending.map((change) => (
          <span key={change.currency}>{amount(change.amount_minor, change.currency)}</span>
        ))}
      </p>
      <p role="status">{busy ? c.saving : error || p.pending}</p>
      <button type="submit" className="workspace-button primary" disabled={busy || !canSell}>
        {p.checkSale}
      </button>
    </form>
  ) : !count ? (
    <div className="pos-blank">
      {error && <Notice error>{error}</Notice>}
      <ShoppingCart aria-hidden="true" />
      <p>{p.empty}</p>
    </div>
  ) : (
    <form className="pos-checkout" onSubmit={(event) => void submit(event)}>
      <fieldset disabled={blocked}>
        {initial.unavailable && <Notice error>{p.storage}</Notice>}
        {count >= BILL_ITEM_LIMIT && <p role="status">{p.limit}</p>}
        {canSplit && (
          <div className="pos-split">
            <label>
              <input
                type="checkbox"
                checked={split}
                disabled={!!splitRestriction}
                aria-describedby="pos-split-hint"
                onChange={(event) => {
                  const enabled = event.currentTarget.checked;
                  setSplitPayment(enabled);
                  if (enabled && !draft.percent) update({ percent: true });
                  setError("");
                }}
              />
              {p.splitCurrencies}
            </label>
            <small id="pos-split-hint">{splitRestriction || p.splitHint}</small>
          </div>
        )}
        {sales.map(({ draft: part, items }) => (
          <div className={split ? "pos-currency-section" : undefined} key={part.currency}>
            {split && (
              <h3>
                <bdi dir="ltr">{part.currency}</bdi>
              </h3>
            )}
            <ul className="pos-lines" onKeyDown={endField}>
              {part.items.map((item, index) => line(item, items[index], part.currency))}
            </ul>
          </div>
        ))}
        {!split && currencies.length > 1 && (
          <label>
            {b.billCurrency}
            <SelectField
              dir="ltr"
              value={draft.currency}
              options={currencies.map((code) => ({ value: code, label: code }))}
              disabled={blocked}
              onValueChange={(code) => {
                if (code === draft.currency) return;
                setDraft((current) => changePOSCurrency(current, code));
                setReviewCurrency(true);
                setError("");
              }}
            />
            {reviewCurrency && <small role="status">{b.reviewCurrencyAmounts}</small>}
          </label>
        )}
        {!split &&
          foreign.map((code) => (
            <RateField
              key={code}
              currency={draft.currency}
              code={code}
              rate={priced.rates?.[code]}
              defaulted={priced.rates?.[code] !== draft.rates?.[code]}
              hint={ratePrices(draft, code) ? t.rateBoth : t.rateCost}
              onChange={(rate) => {
                setDraft((current) => setBillRate(current, code, rate));
                setError("");
              }}
            />
          ))}
        <CustomerChoice
          people={people}
          showNumbers={webCustomerNumbersAvailable(ledger)}
          value={draft.customerId}
          disabled={blocked}
          attention={!split && !!single.due && !draft.customerId}
          onChange={(person) =>
            update({ customerId: person?.user_id, customer: person?.name ?? "" })
          }
          onAdd={
            canWrite && canCreateInWebBook(ledger, "person.add")
              ? (name) => setAdding({ name, phone: "" })
              : undefined
          }
        />
        {!split && (
          <div className="pos-choice" role="group" aria-label={b.payment}>
            <span>{b.payment}</span>
            <div className="workspace-segments">
              {(["full", "partial", "unpaid"] as const).map((choice) => (
                <button
                  key={choice}
                  type="button"
                  aria-pressed={mode === choice}
                  onClick={() =>
                    update({
                      payment:
                        choice === "unpaid" ? "unpaid" : draft.payment === "bank" ? "bank" : "cash",
                      paid: choice === "full" ? null : choice === "unpaid" ? "0" : "",
                    })
                  }
                >
                  {choice === "partial" ? p.partial : b[choice]}
                </button>
              ))}
            </div>
          </div>
        )}
        {!split && mode === "partial" && (
          <label>
            {b.advance}
            <span className="workspace-joined">
              <input
                autoFocus
                required
                dir="ltr"
                inputMode="decimal"
                maxLength={20}
                placeholder="0.00"
                value={draft.paid ?? ""}
                onChange={(event) => update({ paid: event.currentTarget.value })}
              />
              <span dir="ltr">{draft.currency}</span>
            </span>
          </label>
        )}
        {mode !== "unpaid" && (
          <div className="pos-choice" role="group" aria-label={p.method}>
            <span>{p.method}</span>
            <div className="workspace-segments">
              {(["cash", "bank"] as const).map((choice) => (
                <button
                  key={choice}
                  type="button"
                  aria-pressed={(draft.payment === "bank" ? "bank" : "cash") === choice}
                  onClick={() => update({ payment: choice })}
                >
                  {choice === "cash" ? b.cash : p.bank}
                </button>
              ))}
            </div>
          </div>
        )}
        {discounting ? (
          <label>
            {b.discount}
            <span className="workspace-joined">
              <input
                autoFocus
                dir="ltr"
                inputMode="decimal"
                maxLength={20}
                placeholder="0"
                value={draft.discount}
                aria-invalid={sales.some(
                  ({ discount, total }) => discount === null || total === null,
                )}
                onChange={(event) => update({ discount: event.currentTarget.value })}
              />
              {split ? (
                <span dir="ltr">%</span>
              ) : (
                <SelectField
                  dir="ltr"
                  aria-label={b.discount + " · " + c.currency}
                  value={draft.percent ? "percent" : "amount"}
                  disabled={blocked}
                  onValueChange={(value) => update({ percent: value === "percent" })}
                  options={[
                    { value: "amount", label: draft.currency },
                    { value: "percent", label: "%" },
                  ]}
                />
              )}
            </span>
          </label>
        ) : (
          <button
            type="button"
            className="workspace-inline-link pos-discount"
            onClick={() => setDiscounting(true)}
          >
            {p.discount}
          </button>
        )}
      </fieldset>
      <footer className="pos-total">
        {sales.map(({ draft: part, subtotal, total, paid, due, discount }) => (
          <dl key={part.currency}>
            {!!discount && Number.isFinite(subtotal) && (
              <>
                <div>
                  <dt>{b.subtotal}</dt>
                  <dd>{amount(subtotal, part.currency)}</dd>
                </div>
                <div>
                  <dt>{b.discount}</dt>
                  <dd>
                    <bdi dir="ltr">
                      −{money(BigInt(discount))} {part.currency}
                    </bdi>
                  </dd>
                </div>
              </>
            )}
            <div className="pos-total-sum">
              <dt>{b.total}</dt>
              <dd>{total === null ? "—" : amount(total, part.currency)}</dd>
            </div>
            {!!due && (
              <>
                <div>
                  <dt>{b.paid}</dt>
                  <dd>{amount(paid ?? 0, part.currency)}</dd>
                </div>
                <div>
                  <dt>{b.due}</dt>
                  <dd>{amount(due, part.currency)}</dd>
                </div>
              </>
            )}
          </dl>
        ))}
        {!split && !!single.due && !draft.customerId && <p>{b.choosePrivate}</p>}
        {error && (
          <p className="workspace-form-error" role="alert">
            {error}
          </p>
        )}
        <button className="workspace-button primary" type="submit" disabled={blocked}>
          {busy ? c.saving : b.completeSale}
        </button>
      </footer>
    </form>
  );
  const cartTitle = (
    <>
      {receipt ? p.complete : p.cart}
      {!receipt && count > 0 && <span className="workspace-tally">{count}</span>}
    </>
  );
  const clear = !receipt && !pending && count > 0 && (
    <button
      type="button"
      className="workspace-button ghost small"
      disabled={blocked}
      onClick={() => {
        setDraft(newPOSDraft(draft.currency, draft.rates));
        setSplitPayment(false);
        setSplitPrices(new Map());
        setQuantityToAdd("1");
        setAddIssue(null);
        setDiscounting(false);
        setReviewCurrency(false);
        setError("");
      }}
    >
      {p.clear}
    </button>
  );

  return (
    <>
      {header(
        narrow && (count > 0 || pending || receipt) && (
          <button
            type="button"
            className="workspace-button primary pos-open"
            aria-haspopup="dialog"
            onClick={() => setCartOpen(true)}
          >
            <ShoppingCart aria-hidden="true" />
            <span>{receipt ? p.complete : pending ? p.checkSale : p.cart}</span>
            {!receipt && !pending && (
              <>
                <span className="workspace-count">{count}</span>
                {sales.length === 1 && single.total !== null && (
                  <span className="pos-open-total">{amount(single.total)}</span>
                )}
              </>
            )}
          </button>
        ),
      )}
      <section className="workspace-report" aria-labelledby="inventory-heading">
        {tabs}
        <div className="pos">
          <div className="pos-products">
            <div className="pos-product-controls">
              <div
                ref={search}
                className="pos-search"
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                  if (addSearchMatch() === false)
                    event.currentTarget.querySelector("input")?.select();
                }}
              >
                <SearchField
                  label={p.scan}
                  value={query}
                  onChange={(value) => {
                    setQuery(value);
                    setLimit(pageSize);
                  }}
                />
              </div>
              <label className="pos-add-quantity">
                <span>{p.quantityToAdd}</span>
                <input
                  type="text"
                  dir="ltr"
                  inputMode="decimal"
                  maxLength={18}
                  value={quantityToAdd}
                  disabled={blocked}
                  aria-invalid={quantityIssue || undefined}
                  aria-describedby={quantityIssue ? quantityMessage : undefined}
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => {
                    setQuantityToAdd(event.currentTarget.value);
                    setAddIssue(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    if (!validQuantityToAdd) {
                      setAddIssue("invalidQuantity");
                      return;
                    }
                    if (addSearchMatch() === false) return;
                    const input = search.current?.querySelector("input");
                    input?.focus();
                    input?.select();
                  }}
                />
              </label>
            </div>
            {addIssue && (
              <div id={quantityMessage}>
                <Notice error>
                  {typeof addIssue === "object"
                    ? addIssue.text
                    : addIssue === "wholeOnly"
                      ? t.wholeOnly
                      : (commaText(
                          lang,
                          quantityToAdd,
                          ...draft.items.map((line) => line.quantity),
                        ) ?? p[addIssue])}
                </Notice>
              </div>
            )}
            {categories.length > 1 && (
              <div
                className="pos-categories"
                role="group"
                aria-label={transactionsCopy[lang].category}
              >
                {["", ...categories].map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={category === value}
                    onClick={() => {
                      setCategory(value);
                      setLimit(pageSize);
                    }}
                  >
                    <bdi>{value || p.all}</bdi>
                  </button>
                ))}
              </div>
            )}
            {shown.length ? (
              <ul className="pos-tiles" role="list">
                {shown.map((product) => {
                  const inCart = draft.items.find((item) => item.productId === product.id);
                  return (
                    <li key={product.id}>
                      <button
                        type="button"
                        disabled={blocked || (!inCart && count >= BILL_ITEM_LIMIT)}
                        aria-label={`${p.add} · ${product.name}`}
                        data-in-cart={!!inCart || undefined}
                        onClick={() => add(product)}
                      >
                        {photo(product.id)}
                        <strong>
                          <bdi>{product.name}</bdi>
                        </strong>
                        <span>
                          {product.price_minor > 0 && amount(product.price_minor, product.currency)}
                          {product.price_minor > 0 && product.sizes && (
                            <>
                              {" "}
                              / <bdi>{product.unit}</bdi>
                            </>
                          )}
                        </span>
                        <small data-short={product.on_hand_milli <= 0 || undefined}>
                          {product.sizes ? (
                            <StockCount product={product} milli={product.on_hand_milli} />
                          ) : (
                            p.stock.split("{count}").flatMap((part, index) =>
                              index
                                ? [
                                    <bdi key="count" dir="ltr">
                                      {formatQuantity(product.on_hand_milli)}
                                    </bdi>,
                                    part,
                                  ]
                                : [part],
                            )
                          )}
                        </small>
                        {inCart && (
                          <span className="pos-badge">
                            <bdi dir="ltr">{inCart.quantity}</bdi>
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="workspace-list">
                <Empty
                  title={
                    query.trim() ? say(lang, "notFound", { text: query.trim() }) : t.noResults
                  }
                  body=""
                  icon="search"
                >
                  {typed && !hasProduct(products, typed) ? (
                    <button
                      type="button"
                      className="workspace-button primary pos-typed"
                      disabled={blocked || count >= BILL_ITEM_LIMIT}
                      onClick={() => addTyped(typed)}
                    >
                      {sellTypedText(lang, typed)}
                    </button>
                  ) : (
                    manual
                  )}
                </Empty>
              </div>
            )}
            {typed && shown.length > 0 && !hasProduct(products, typed) && (
              <button
                type="button"
                className="workspace-button pos-typed"
                disabled={blocked || count >= BILL_ITEM_LIMIT}
                onClick={() => addTyped(typed)}
              >
                {sellTypedText(lang, typed)}
              </button>
            )}
            {matches.length > limit && (
              <button
                type="button"
                className="workspace-button"
                onClick={() => setLimit((value) => value + pageSize)}
              >
                {transactionsCopy[lang].more}
              </button>
            )}
          </div>
          {!narrow && (
            <aside className="pos-cart workspace-form" aria-labelledby="pos-cart">
              <header>
                <h2 id="pos-cart">{cartTitle}</h2>
                {clear}
              </header>
              {checkout}
            </aside>
          )}
        </div>
      </section>
      {narrow && cartOpen && (count > 0 || pending || receipt) && (
        <CartSheet
          title={cartTitle}
          extra={clear}
          busy={busy}
          onClose={() => {
            setCartOpen(false);
            setReceipt(null);
          }}
        >
          {checkout}
        </CartSheet>
      )}
      {adding && (
        <HawalaAccountDialog
          side="customer"
          seed={adding}
          ledger={ledger}
          canAdd={canWrite}
          onRefresh={onRefreshLedger}
          onClose={() => setAdding(null)}
          onSelect={(person) => {
            update({ customerId: person.user_id, customer: person.name });
            setAdding(null);
          }}
        />
      )}
    </>
  );
}

function CartSheet({
  title,
  extra,
  busy,
  onClose,
  children,
}: {
  title: ReactNode;
  extra: ReactNode;
  busy: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const close = workspaceCopy[useI18n().lang].close;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="workspace-dialog pos-sheet"
      aria-labelledby="pos-sheet-title"
      // The cart is kept, so a drag or a tap outside never loses anything.
      data-keep={busy}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      // A second Back or Escape in a row closes it without asking.
      onClose={() => {
        if (dialog.current?.open) return;
        if (busy) dialog.current?.showModal();
        else onClose();
      }}
    >
      <div className="workspace-dialog-heading">
        <h2 id="pos-sheet-title">{title}</h2>
        {extra}
        <button
          type="button"
          className="workspace-icon-button"
          aria-label={close}
          disabled={busy}
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  );
}

function CustomerChoice({
  people,
  showNumbers,
  value,
  disabled,
  attention,
  onChange,
  onAdd,
}: {
  people: readonly WebPerson[];
  value?: string;
  showNumbers: boolean;
  disabled: boolean;
  attention: boolean;
  onChange: (person: WebPerson | null) => void;
  onAdd?: (name: string) => void;
}) {
  const b = billBookCopy[useI18n().lang];
  const panel = usePanel();
  const chosen = people.find((person) => person.user_id === value);
  return (
    <div className="pos-choice">
      <span>{b.customer}</span>
      <CustomerMenu
        people={people}
        showNumbers={showNumbers}
        value={value}
        panel={panel}
        onChange={onChange}
        onAdd={onAdd}
        trigger={
          <Popover.Trigger asChild>
            <button
              type="button"
              ref={panel.button}
              className="workspace-button pos-customer"
              data-attention={attention || undefined}
              disabled={disabled}
            >
              <bdi>{chosen?.name ?? b.walkIn}</bdi>
              <ChevronsUpDown aria-hidden="true" />
            </button>
          </Popover.Trigger>
        }
      />
    </div>
  );
}
