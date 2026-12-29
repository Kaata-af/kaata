import {
  Calculator,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  Pin,
  Plus,
} from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Link, useNavigate } from "react-router-dom";
import { useToast } from "../../components/Toast";
import {
  metalUnitLabel,
  parseQuantity,
  productSearch,
  soughtProduct,
  stockProblem,
  suggestPriceMinor,
  type Product,
} from "../../lib/mobile-domain";
import { lineOf, onBill, saleFull, stepLine } from "../../lib/mobile-sale";
import { catalogCopy, commaText, countOf, orderCatalog, say } from "../../lib/mobile-stock";
import type { WebSession } from "../../lib/web-auth";
import { WEB_ROUTES, WORKSPACE_PATHS } from "../../lib/web-routes";
import { canCreateInWebBook } from "../../lib/web-visibility";
import { workspaceCopy } from "./copy";
import { inventoryCopy } from "./inventory-copy";
import { posCopy } from "./inventory-pos-copy";
import { ListFooter, SearchField } from "./ListToolbar";
import { money, numberText } from "./model";
import { ReportLoading } from "./ReportControls";
import { sameCode } from "./stock-draft";
import {
  addToSale,
  hasProduct,
  searchGoods,
  sellAmount,
  sellTyped,
  typeQuantity,
  type WebSale,
} from "./stock-sale";
import { chooseSizeText, sellTypedText, stockWebCopy } from "./stock-web-copy";
import { StockBill, StockBillSheet, type LineShown } from "./StockBill";
import { StockEditor, type StockTask } from "./StockEditor";
import type { StockPageProps } from "./StockPage";
import {
  CodeLine,
  PriceTag,
  sharedNames,
  spokenName,
  StockLeft,
  StockMoney,
  Stepper,
  useStockWords,
} from "./StockParts";
import { StockUnsure } from "./StockUnsure";
import { useTallyWords } from "./tally-words";
import { unsentCopy } from "./unsent-copy";
import { SMALL_SCREEN, useMedia } from "./use-media";
import { useSale } from "./use-sale";
import { noTradeReason, useStock, useStockPhotos } from "./use-stock";
import { GoldLink, refreshWebProDisplays } from "./WebPro";
import { WorkspaceHeader } from "./WorkspaceHeader";
import { inventorySections } from "./workspace-navigation";
import { Empty, Icon, Notice } from "./WorkspaceUI";
import "./InventoryPOS.css";
import "./StockSell.css";

const PAGE = 60;
// Below this the bill no longer fits beside the products and lies over them.
const NARROW = "(max-width: 759px)";

/** Largest first, as somebody would name them. A product without sizes is sold in its unit. */
export const waysToSell = (product: Product) => {
  const sizes = (product.sizes ?? []).filter((size) => !size.retired).reverse();
  return sizes.length > 1
    ? sizes.map(({ id, name }) => ({ id, name, price: suggestPriceMinor(product, id) }))
    : [
        {
          id: sizes[0]?.id,
          name: sizes[0]?.name ?? product.unit,
          price: sizes[0] ? suggestPriceMinor(product, sizes[0].id) : product.price_minor,
        },
      ];
};
type WayToSell = ReturnType<typeof waysToSell>[number];

/** Selling: the products on one side, the bill that grows from them on the other. */
export function StockSell(props: StockPageProps) {
  const { online, onHand } = props;
  const { c, lang } = useStockWords();
  const w = workspaceCopy[lang];
  const t = inventoryCopy[lang];
  const p = posCopy[lang];
  const stock = useStock(props);
  const { inventory, sales } = stock;
  const small = useMedia(SMALL_SCREEN);
  if (!stock.visible) return null;
  const { session, view } = inventory;
  const tabs = (
    <nav className="workspace-segments small-screens" aria-label={t.title}>
      {inventorySections.map((section) => (
        <Link
          key={section}
          to={WORKSPACE_PATHS[section]}
          aria-current={section === "pos" ? "page" : undefined}
        >
          {section === "pos" ? c.sell : c.goods}
        </Link>
      ))}
    </nav>
  );
  const failure = inventory.failed && (
    <Notice error>
      {inventory.accessDenied ? t.accessDenied : t.error}{" "}
      <button className="workspace-button" onClick={inventory.refresh}>
        {w.retry}
      </button>
    </Notice>
  );
  const title = small ? t.title : c.sell;
  if (view && session && sales.create)
    return (
      <Selling
        {...props}
        stock={stock}
        session={session}
        products={view.products}
        title={title}
        top={
          <>
            {tabs}
            {failure}
          </>
        }
      />
    );
  return (
    <>
      <WorkspaceHeader id="stock-heading" title={title} />
      {view ? (
        <section className="workspace-report" aria-labelledby="stock-heading">
          {tabs}
          <Empty icon="inventory" title={c.sell} body={p.denied}>
            <button type="button" className="workspace-button" onClick={() => onHand({ open: "" })}>
              {c.goods}
            </button>
          </Empty>
        </section>
      ) : failure || inventory.missing ? (
        <section className="workspace-report" aria-labelledby="stock-heading">
          {tabs}
          {failure || <Notice>{unsentCopy[lang].missing}</Notice>}
        </section>
      ) : (
        online && <ReportLoading label={t.loading} />
      )}
    </>
  );
}

function Selling({
  ledger,
  refreshVersion,
  online,
  onCheckout,
  onDenied,
  handed,
  members,
  onTaken,
  onHand,
  stock,
  session,
  products,
  title,
  top,
}: StockPageProps & {
  stock: ReturnType<typeof useStock>;
  session: WebSession;
  products: readonly Product[];
  title: string;
  top: ReactNode;
}) {
  const { c, lang, rtl } = useStockWords();
  const t = inventoryCopy[lang];
  const p = posCopy[lang];
  const words = useTallyWords();
  const { edit } = words;
  const toast = useToast();
  const navigate = useNavigate();
  const narrow = useMedia(NARROW);
  const issueID = useId();
  const { inventory, pins, canBill, canTrade, canManage, locked } = stock;
  const records = inventory.transactions;
  const noTrade = noTradeReason(stock, words);
  // It was scanned and is sold in several sizes, but nobody has chosen one yet.
  const scanned = useRef<string>(undefined);
  function openScan(): Product | undefined {
    const product = products.find(({ id }) => id === scanned.current);
    if (product && onBill(product) && waysToSell(product).length > 1) return product;
    scanned.current = undefined;
  }
  const sale = useSale({
    ledger,
    session,
    products,
    records,
    noTrade,
    missing() {
      const product = openScan();
      // Said once. Whoever pays again doesn't want it.
      scanned.current = undefined;
      return product && chooseSizeText(lang, product.name);
    },
    onSaved(rows) {
      scanned.current = undefined;
      inventory.applySales(rows);
      inventory.refresh();
      setQuery("");
      setUnfolded(undefined);
      if (rows.some((row) => row.bill?.entry_id)) void onCheckout();
    },
    onDenied,
    onRefresh: inventory.refresh,
  });
  const { sale: bill, currencies } = sale;
  const [query, setQuery] = useState("");
  // Something the shop doesn't keep can still be sold. A code is no name for a customer.
  const { name: typed } = soughtProduct(query);
  const [quantity, setQuantity] = useState("1");
  const [issue, setIssue] = useState("");
  const [category, setCategory] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [unfolded, setUnfolded] = useState<string>();
  const [sheet, setSheet] = useState(false);
  const [line, setLine] = useState<LineShown>();
  const [task, setTask] = useState<StockTask>();

  const goods = useMemo(
    () => orderCatalog(products.filter(onBill), inventory.view!.movements, "nameAsc", pins),
    [products, inventory.view, pins],
  );
  const categories = useMemo(
    () =>
      [...new Set(goods.map((product) => product.category.trim()).filter(Boolean))].sort((a, z) =>
        a.localeCompare(z, lang),
      ),
    [goods, lang],
  );
  const inside = categories.includes(category) ? category : "";
  const matches = useMemo(() => searchGoods(goods, inside, query), [goods, inside, query]);
  // What the shop does have but can't put on a bill. Without it, somebody would read that
  // it is missing and add it a second time.
  const elsewhere = useMemo(() => {
    if (matches.length) return [];
    const others = products.filter((product) => !onBill(product));
    return query.trim()
      ? productSearch(others, query)
      : others.filter((product) => !product.archived);
  }, [products, matches, query]);
  const shown = matches.slice(0, limit);
  const ids = useMemo(() => shown.map(({ id }) => id), [matches, limit]);
  const { photo } = useStockPhotos(stock, { ledger, refreshVersion, online }, ids);
  const full = saleFull(bill);
  const resting = !!sale.pending || !!sale.saving || !!sale.unavailable;

  // A scanner types into the search field, so have it ready at a real keyboard.
  const search = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typedButton = useRef<HTMLButtonElement>(null);
  const searchField = () => search.current?.querySelector("input");
  useEffect(() => {
    if (window.matchMedia("(hover: hover)").matches) searchField()?.focus({ preventScroll: true });
  }, []);
  // It also types while a button has the focus. What it types is always a search.
  useEffect(() => {
    const type = (event: globalThis.KeyboardEvent) => {
      if (event.key.length !== 1 || event.key === " " || event.isComposing) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const at = event.target as HTMLElement;
      if (
        at.closest(
          "input, textarea, select, [contenteditable], dialog, .nav-popover, [role=listbox]",
        )
      )
        return;
      if (document.querySelector("dialog[open]")) return;
      searchField()?.focus({ preventScroll: true });
      searchField()?.select();
    };
    window.addEventListener("keydown", type);
    return () => window.removeEventListener("keydown", type);
  }, []);

  const gold = () => navigate(WEB_ROUTES.subscription);
  const shared = useMemo(() => sharedNames(goods), [goods]);
  function chosen(product: Product) {
    if (scanned.current !== product.id) return;
    scanned.current = undefined;
    setIssue("");
  }
  /** Puts a product on the bill. Gives false when it can't be. */
  function add(product: Product, sizeId?: string, count = quantity): boolean {
    if (resting) return false;
    if (!canTrade) {
      if (locked.trade) gold();
      return false;
    }
    const next = addToSale(bill, product, sizeId, count, currencies, sale.last);
    if ("problem" in next) {
      const { problem } = next;
      setIssue(
        problem === "wholeOnly"
          ? t.wholeOnly
          : problem === "tooMany"
            ? stockWebCopy[lang].tooMany
            : (commaText(lang, count, lineOf(bill, product, sizeId)?.quantity ?? "") ?? p[problem]),
      );
      return false;
    }
    sale.update(next.sale);
    chosen(product);
    setIssue("");
    setQuantity("1");
    const key = lineOf(next.sale, product, sizeId)?.key;
    if (key !== undefined) setLine({ key });
    return true;
  }
  // Somebody pressed Sell on the page of a product.
  const wanted = handed && "sell" in handed ? handed.sell : undefined;
  useEffect(() => {
    // What it hands to the products page itself stays until that page is there.
    if (wanted === undefined) return;
    onTaken();
    const product = products.find(({ id }) => id === wanted);
    if (!product) return;
    const there = lineOf(bill, product);
    if (there) setLine({ key: there.key });
    else if (!onBill(product) || !add(product, undefined, "1")) return;
    if (narrow) setSheet(true);
  }, [handed]);

  /** A line without a product. The bill asks for what is missing in it. */
  function addLine(next: ReturnType<typeof sellAmount>): boolean {
    if (resting || !canBill) return false;
    if ("problem" in next) {
      setIssue(next.problem);
      return false;
    }
    sale.update(next.sale);
    setIssue("");
    setLine({ key: next.key, ask: true });
    if (narrow) setSheet(true);
    return true;
  }
  const addAmountLine = () => void addLine(sellAmount(bill, currencies, lang));
  function addTyped(name: string) {
    if (!addLine(sellTyped(bill, name, narrow ? "1" : quantity, currencies, lang))) return;
    setQuery("");
    setQuantity("1");
  }
  function focusSize(id: string) {
    window.setTimeout(() =>
      list.current
        ?.querySelector<HTMLButtonElement>(`[data-product="${CSS.escape(id)}"] .stock-sizes button`)
        ?.focus(),
    );
  }
  /** The next scan replaces what stands in the search field, once it stands there. */
  const selectSearch = () => window.setTimeout(() => searchField()?.select());
  /** Enter in the search field: a scanner types the code and presses it. */
  function find(): boolean | undefined {
    const code = query.trim();
    if (!code) return;
    const open = openScan();
    if (open) {
      // It would be lost without a word, so whatever is scanned after it waits.
      setCategory("");
      setQuery(open.sku || open.name);
      setUnfolded(open.id);
      setIssue(chooseSizeText(lang, open.name));
      selectSearch();
      return false;
    }
    const known = [...matches, ...goods, ...products];
    const product =
      known.find(({ sku }) => sku && sku === code) ??
      known.find(({ sku }) => sameCode(sku, code)) ??
      (matches.length === 1 ? matches[0] : undefined);
    if (!product) return;
    if (!onBill(product)) {
      setQuery(product.sku || product.name);
      return;
    }
    if (waysToSell(product).length > 1) {
      // Which size is still open, so its buttons are next.
      setCategory("");
      if (!matches.includes(product)) setQuery(product.sku);
      setUnfolded(product.id);
      scanned.current = product.id;
      if (narrow) selectSearch();
      else focusSize(product.id);
      return;
    }
    const added = add(product);
    if (added) setQuery("");
    return added;
  }
  /** The arrows go through the products and their sizes. */
  function move(event: KeyboardEvent) {
    const across = event.key === "ArrowLeft" || event.key === "ArrowRight";
    const down = event.key === "ArrowDown";
    if (!across && !down && event.key !== "ArrowUp") return;
    const rows = [...(list.current?.querySelectorAll<HTMLElement>(".stock-sizes") ?? [])].map(
      (row) => [...row.querySelectorAll("button")],
    );
    const from = event.target as HTMLButtonElement;
    const at = rows.findIndex((row) => row.includes(from));
    if (at < 0) return;
    event.preventDefault();
    const row = rows[at];
    const place = row.indexOf(from);
    if (across) return row[place + ((event.key === "ArrowRight") === rtl ? -1 : 1)]?.focus();
    const next = rows[at + (down ? 1 : -1)];
    if (next) next[Math.max(0, next.length - (row.length - place))].focus();
    else if (!down) searchField()?.focus();
  }

  const count = bill.items.length;
  const blank = !goods.length && !elsewhere.length && !query;
  const adding = !!inventory.canManage || locked.manage;
  const newProduct = adding && (
    <button
      type="button"
      className={typed ? "workspace-button" : "workspace-button primary"}
      disabled={!canManage && !locked.manage}
      onClick={() =>
        locked.manage ? gold() : setTask({ kind: "add", ...soughtProduct(query.trim()) })
      }
    >
      <Icon name="plus" />
      {c.addProduct}
    </button>
  );
  const typedOnly = typed && !hasProduct(products, typed) && (
    <button
      ref={typedButton}
      type="button"
      className={`workspace-button pos-typed${elsewhere.length || shown.length ? "" : " primary"}`}
      disabled={!canBill || resting || full}
      onClick={() => addTyped(typed)}
    >
      {sellTypedText(lang, typed)}
    </button>
  );
  const amountOnly = (
    <button
      type="button"
      className="workspace-button"
      disabled={!canBill || resting || full}
      title={c.amountOnlyHint}
      onClick={addAmountLine}
    >
      <Calculator aria-hidden="true" />
      {c.amountOnly}
    </button>
  );
  const billPane = (
    <StockBill
      sale={sale}
      ledger={ledger}
      products={products}
      records={records}
      line={line}
      canWrite={canBill}
      canAddCustomer={canBill && canCreateInWebBook(ledger, "person.add")}
      empty={
        locked.trade && !canTrade ? (
          <>
            <p>{`${c.sell} ${c.needsGold}`}</p>
            <GoldLink />
          </>
        ) : (
          <p>{goods.length && !noTrade ? p.empty : c.amountOnlyHint}</p>
        )
      }
      close={narrow ? () => setSheet(false) : undefined}
      onAmount={addAmountLine}
      onEmptied={(before: WebSale) =>
        toast.push(c.billEmptied, "success", {
          label: edit("undo"),
          run: () => sale.restore(before),
        })
      }
      onRefreshLedger={onCheckout}
    />
  );
  const waiting = count > 0 || !!sale.pending || !!sale.receipt;
  // An emptied bill closes. The next + must not open it over the list again.
  useEffect(() => {
    if (!waiting) setSheet(false);
  }, [waiting]);
  const [only] = sale.bills;
  const Forward = rtl ? ChevronLeft : ChevronRight;
  const row = (product: Product) => {
    const ways = waysToSell(product);
    const pinned = pins.has(product.id);
    const press = (way: WayToSell) => add(product, way.id, narrow ? "1" : quantity);
    const step = (way: WayToSell, by: 1 | -1) => {
      const there = lineOf(bill, product, way.id);
      if (by > 0 || !there) return press(way);
      sale.update(stepLine(bill, there.key, -1));
      chosen(product);
    };
    const parts = {
      product,
      ways,
      pinned,
      picture: photo(product.id),
      disabled: resting || (!canTrade && !locked.trade),
      full,
      shared: shared.has(product.name),
      quantityOf: (way: WayToSell) => lineOf(bill, product, way.id)?.quantity,
    };
    return narrow ? (
      <NarrowRow
        key={product.id}
        {...parts}
        // A search that finds one product has found what will be sold.
        open={
          unfolded === product.id || (unfolded !== "" && !!query.trim() && matches.length === 1)
        }
        onOpen={(open) => setUnfolded(open ? product.id : "")}
        onStep={step}
        onType={(way, text) => {
          const there = lineOf(bill, product, way.id);
          if (there) sale.update(typeQuantity(bill, there.key, text));
          chosen(product);
        }}
      />
    ) : (
      <WideRow
        key={product.id}
        {...parts}
        currency={product.currency === currencies[0] ? undefined : product.currency}
        onPress={press}
      />
    );
  };

  return (
    <>
      <WorkspaceHeader
        id="stock-heading"
        title={title}
        action={
          narrow
            ? waiting && (
                <button
                  type="button"
                  className="workspace-button primary stock-bill-bar"
                  aria-haspopup="dialog"
                  onClick={() => setSheet(true)}
                >
                  <span>
                    {sale.receipt ? p.complete : sale.pending ? p.checkSale : c.bill}
                    {!sale.receipt && !sale.pending && (
                      <small>
                        {say(lang, count === 1 ? "oneItem" : "items", { n: String(count) })}
                      </small>
                    )}
                  </span>
                  {!sale.receipt && !sale.pending && !sale.split && only.totalMinor !== null && (
                    <StockMoney minor={only.totalMinor} currency={bill.currency} />
                  )}
                  <Forward aria-hidden="true" />
                </button>
              )
            : !blank && amountOnly
        }
      />
      <div className="stock-sell">
        <section className="stock-goods" aria-labelledby="stock-heading">
          {top}
          {noTrade && !inventory.failed && !inventory.goldLoading && !locked.trade && (
            <Notice>
              {inventory.goldUnknown ? (
                <button type="button" className="workspace-button" onClick={refreshWebProDisplays}>
                  {noTrade}
                </button>
              ) : (
                noTrade
              )}
            </Notice>
          )}
          {blank ? (
            <Empty
              icon="bill"
              title={c.sellEmpty}
              body={adding ? c.sellEmptyHint : c.amountOnlyHint}
            >
              {newProduct}
              {amountOnly}
            </Empty>
          ) : (
            <>
              <div className="stock-tools">
                <div
                  ref={search}
                  className="stock-find"
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey) return;
                    if (event.key === "ArrowDown" && !narrow) {
                      const first =
                        list.current?.querySelector<HTMLElement>(".stock-sizes button") ??
                        typedButton.current;
                      if (first) event.preventDefault();
                      first?.focus();
                    }
                    if (event.key === "Enter" && find() === false) searchField()?.select();
                  }}
                >
                  <SearchField
                    label={c.search}
                    value={query}
                    onChange={(text) => {
                      setQuery(text);
                      setLimit(PAGE);
                      setUnfolded(undefined);
                      // Emptied by hand: the customer doesn't want it.
                      if (text || !scanned.current) return;
                      scanned.current = undefined;
                      setIssue("");
                    }}
                  />
                </div>
                {!narrow && (
                  <label className="stock-count">
                    <span>{c.quantity}</span>
                    <input
                      dir="ltr"
                      inputMode="decimal"
                      autoComplete="off"
                      maxLength={18}
                      value={quantity}
                      disabled={resting}
                      aria-invalid={!!issue && !parseQuantity(quantity) ? true : undefined}
                      aria-describedby={issue ? issueID : undefined}
                      onFocus={(event) => event.currentTarget.select()}
                      onChange={(event) => {
                        setQuantity(numberText(event.currentTarget.value));
                        setIssue("");
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                        if (event.ctrlKey || event.metaKey) return;
                        event.preventDefault();
                        if (!parseQuantity(quantity))
                          return setIssue(commaText(lang, quantity) ?? p.invalidQuantity);
                        if (find() === false) return;
                        if (!list.current?.contains(document.activeElement)) searchField()?.focus();
                      }}
                    />
                  </label>
                )}
              </div>
              {issue && (
                <div id={issueID}>
                  <Notice error>{issue}</Notice>
                </div>
              )}
              {full && <Notice>{catalogCopy[lang].limit}</Notice>}
              {categories.length > 1 && (
                <div className="pos-categories" role="group" aria-label={c.category}>
                  {["", ...categories].map((value) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={inside === value}
                      onClick={() => {
                        setCategory(value);
                        setLimit(PAGE);
                      }}
                    >
                      <bdi>{value || c.all}</bdi>
                    </button>
                  ))}
                </div>
              )}
              <div className="workspace-list stock-list">
                {shown.length ? (
                  <ul className="workspace-rows" role="list" ref={list} onKeyDown={move}>
                    {shown.map(row)}
                  </ul>
                ) : elsewhere.length ? (
                  <ul className="workspace-rows" role="list">
                    {elsewhere.slice(0, limit).map((product) => (
                      <li key={product.id} className="workspace-row stock-row">
                        {photo(product.id)}
                        <div className="stock-name">
                          <button
                            type="button"
                            className="workspace-row-open"
                            onClick={() => onHand({ open: product.id })}
                          >
                            <bdi>{product.name}</bdi>
                          </button>
                          <span className="stock-left">
                            {product.archived
                              ? c.removed
                              : stockProblem(product)
                                ? c.reviewFirst
                                : c.metalAlone}
                          </span>
                        </div>
                        <Forward aria-hidden="true" className="stock-go" />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <Empty
                    icon="search"
                    title={
                      query.trim() ? say(lang, "notFound", { text: query.trim() }) : c.noneHere
                    }
                    body=""
                  >
                    {typedOnly}
                    {newProduct}
                    {narrow && !typed && amountOnly}
                  </Empty>
                )}
                {matches.length > shown.length && (
                  <ListFooter
                    shown={shown.length}
                    total={matches.length}
                    onMore={() => setLimit((rows) => rows + PAGE)}
                  />
                )}
              </div>
              {(shown.length > 0 || elsewhere.length > 0) && typedOnly}
              {narrow
                ? shown.length > 0 && amountOnly
                : shown.length > 0 && (
                    <p className="stock-keys" aria-hidden="true">
                      <span dir="ltr">
                        <kbd>↑</kbd> <kbd>↓</kbd> <kbd>←</kbd> <kbd>→</kbd>
                      </span>
                      {stockWebCopy[lang].choose}
                      <kbd>Enter</kbd>
                      {c.add}
                    </p>
                  )}
            </>
          )}
        </section>
        {!narrow && <aside className="stock-bill-aside">{billPane}</aside>}
      </div>
      {narrow && sheet && waiting && (
        <StockBillSheet
          label={c.bill}
          busy={!!sale.saving}
          onClose={() => {
            setSheet(false);
            if (sale.receipt) sale.done();
          }}
        >
          {billPane}
        </StockBillSheet>
      )}
      <StockUnsure
        {...{ ledger, inventory, photo }}
        open={!!task}
        onClose={() => setTask(undefined)}
      >
        {task && (
          <StockEditor
            {...{ task, stock, ledger, members, online, photo }}
            onTask={setTask}
            onSaved={(record) => {
              // It stands alone in the list now, so Enter sells it.
              if (record.kind !== "product") return;
              setCategory("");
              setQuery(record.sku || record.name);
              window.setTimeout(() => searchField()?.focus());
            }}
          />
        )}
      </StockUnsure>
    </>
  );
}

type RowParts = {
  product: Product;
  ways: readonly WayToSell[];
  pinned: boolean;
  picture: ReactNode;
  disabled: boolean;
  full: boolean;
  /** Another product has the same name. */
  shared?: boolean;
  /** What the bill has of it, as it was typed. */
  quantityOf: (way: WayToSell) => string | undefined;
};

function RowName({ product, pinned, shared }: Pick<RowParts, "product" | "pinned" | "shared">) {
  const { c } = useStockWords();
  return (
    <>
      <strong>
        {pinned && <Pin aria-label={c.pinned} role="img" />}
        <bdi>{product.name}</bdi>
      </strong>
      {shared && <CodeLine product={product} />}
    </>
  );
}

/** Every size is a button with its price. One press puts one on the bill. */
export function WideRow({
  product,
  ways,
  pinned,
  picture,
  disabled,
  full,
  shared,
  quantityOf,
  currency,
  onPress,
}: RowParts & {
  /** Only said where it isn't the shop's usual one. */
  currency?: string;
  onPress: (way: WayToSell) => void;
}) {
  const { c, lang } = useStockWords();
  return (
    <li className="workspace-row stock-sell-row" data-product={product.id}>
      {picture}
      <div className="stock-name">
        <RowName {...{ product, pinned, shared }} />
        <StockLeft product={product} />
      </div>
      <div className="stock-sizes">
        {ways.map((way) => {
          const quantity = quantityOf(way);
          const said = [
            `${c.add} · ${shared ? spokenName(product) : product.name}`,
            way.name,
            way.price
              ? [money(BigInt(way.price)), currency && metalUnitLabel(currency, lang)]
                  .filter(Boolean)
                  .join(" ")
              : c.noPrice,
            quantity && say(lang, "inBill", { count: quantity }),
          ];
          return (
            <button
              key={way.id ?? ""}
              type="button"
              disabled={disabled || (full && quantity === undefined)}
              data-on={quantity !== undefined || undefined}
              aria-label={said.filter(Boolean).join(" · ")}
              onClick={() => onPress(way)}
            >
              <small>
                <bdi>{way.name}</bdi>
              </small>
              {way.price ? (
                <StockMoney minor={way.price} currency={currency} />
              ) : (
                <small>{c.noPrice}</small>
              )}
              {!!quantity && (
                <em>
                  <bdi dir="ltr">{quantity}</bdi>
                </em>
              )}
            </button>
          );
        })}
      </div>
    </li>
  );
}

/** On a phone a product with sizes unfolds, and everything is added with + and −. */
function NarrowRow({
  product,
  ways,
  pinned,
  picture,
  disabled,
  full,
  shared,
  quantityOf,
  open,
  onOpen,
  onStep,
  onType,
}: RowParts & {
  open: boolean;
  onOpen: (open: boolean) => void;
  onStep: (way: WayToSell, by: 1 | -1) => void;
  onType: (way: WayToSell, text: string) => void;
}) {
  const { c, lang } = useStockWords();
  const sized = ways.length > 1;
  const counter = (way: WayToSell) => {
    const quantity = quantityOf(way);
    const name = shared ? spokenName(product) : product.name;
    const label = sized ? `${name} · ${way.name}` : name;
    return quantity === undefined ? (
      <button
        type="button"
        className="stock-round"
        aria-label={`${c.add} · ${label}`}
        disabled={disabled || full}
        onClick={() => onStep(way, 1)}
      >
        <Plus aria-hidden="true" />
      </button>
    ) : (
      <Stepper
        value={quantity}
        label={label}
        onStep={(by) => onStep(way, by)}
        onType={(text) => onType(way, text)}
      />
    );
  };
  const onIt = ways.flatMap((way) => {
    const milli = parseQuantity(quantityOf(way) ?? "");
    return milli ? [countOf(lang, way.name, milli)] : [];
  });
  return (
    <li className="workspace-row stock-sell-row" data-product={product.id}>
      {picture}
      <div className="stock-name">
        {sized ? (
          <button
            type="button"
            className="workspace-row-open"
            aria-expanded={open}
            onClick={() => onOpen(!open)}
          >
            <RowName {...{ product, pinned, shared }} />
          </button>
        ) : (
          <RowName {...{ product, pinned, shared }} />
        )}
        {!open && (
          <span className="stock-price-line">
            <PriceTag product={product} />
          </span>
        )}
        <StockLeft product={product} />
        {sized && !open && onIt.length > 0 && (
          <span className="stock-on-bill">
            {say(lang, "inBill", { count: onIt.join(lang === "en" ? ", " : "، ") })}
          </span>
        )}
      </div>
      {sized ? (
        <span className="stock-round" aria-hidden="true">
          {open ? <ChevronUp /> : <ChevronDown />}
        </span>
      ) : (
        counter(ways[0])
      )}
      {sized && open && (
        <ul className="stock-unfold" role="list">
          {ways.map((way) => (
            <li key={way.id}>
              <span>
                <bdi>{way.name}</bdi>
                {way.price ? (
                  <StockMoney minor={way.price} currency={product.currency} />
                ) : (
                  <small>{c.noPrice}</small>
                )}
              </span>
              {counter(way)}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
