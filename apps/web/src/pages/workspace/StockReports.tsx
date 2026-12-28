// What the stock is worth, the price list, and what came in and went out. The sums and the
// printed page are the phone's.
import { Printer } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { useToast } from "../../components/Toast";
import { formatBillDate } from "../../lib/customer-dates";
import {
  datePresetRange,
  dateRangeBetween,
  formatDateRangeLabel,
  metalUnitLabel,
  productSearch,
  type Movement,
  type Product,
} from "../../lib/mobile-domain";
import {
  balanceText,
  buildInventoryReport,
  catalogCopy,
  countDigits,
  inventoryReportCopy,
  inventoryValues,
  isBelowZero,
  lacksCost,
  parsePrice,
  say,
  stockCost,
  stockValue,
  type InventoryReportDocument,
  type InventoryReportKind,
} from "../../lib/mobile-stock";
import type { WebLedger } from "../../lib/web-ledger";
import { workspaceCopy } from "./copy";
import { DateField } from "./DateField";
import { inventoryCSV } from "./inventory-list";
import { FilterChip, FilterMenu, ListFooter, SearchField } from "./ListToolbar";
import { MenuChoices } from "./MenuSheet";
import { localDateValue, money, numberText } from "./model";
import { stockWebCopy } from "./stock-web-copy";
import { Quantity, StockMoney, useStockWords } from "./StockParts";
import { useTallyWords } from "./tally-words";
import { transactionsCopy } from "./transactions-copy";
import { SMALL_SCREEN, useMedia } from "./use-media";
import { GoldLink } from "./WebPro";
import { WorkspaceHeader } from "./WorkspaceHeader";
import { CardAmount, Empty, Icon } from "./WorkspaceUI";
import "./StockReports.css";

const PAGE = 50;
const noon = (day: string) => new Date(day + "T12:00:00").getTime();
type Period = "all" | "today" | "month" | "custom";

export function StockReports({
  kind,
  kinds,
  onKind,
  ledger,
  products,
  movements,
  photo,
  notice,
  needsGold,
  onShown,
  onCost,
  onCorrect,
  onClose,
}: {
  kind: InventoryReportKind;
  kinds: readonly InventoryReportKind[];
  onKind: (kind: InventoryReportKind) => void;
  ledger: WebLedger;
  products: readonly Product[];
  movements: readonly Movement[];
  photo: (id: string) => ReactNode;
  notice?: ReactNode;
  /** The gaps in the sum can be filled, but only with Gold. */
  needsGold?: boolean;
  /** Which products are on the page, for their photos. */
  onShown: (ids: string[]) => void;
  /** Writes what one of them cost. Gives the reason when that was not possible. */
  onCost?: (product: Product, minor: number) => Promise<string | undefined>;
  onCorrect?: (product: Product) => void;
  onClose: () => void;
}) {
  const { c, lang } = useStockWords();
  const r = inventoryReportCopy[lang];
  const w = workspaceCopy[lang];
  const t = transactionsCopy[lang];
  const small = useMedia(SMALL_SCREEN);
  const heading = useRef<HTMLHeadingElement>(null);
  const today = localDateValue();
  const [query, setQuery] = useState("");
  const [period, setPeriod] = useState<Period>("all");
  const [days, setDays] = useState({ from: today.slice(0, 8) + "01", to: today });
  const [limit, setLimit] = useState(PAGE);
  const [printing, setPrinting] = useState(false);
  const moving = kind === "in" || kind === "out";

  const range = useMemo(
    () =>
      period === "all"
        ? null
        : period === "custom"
          ? dateRangeBetween(noon(days.from), noon(days.to))
          : datePresetRange(period, noon(today), "gregorian"),
    [period, days, today],
  );
  const report = useMemo(
    () =>
      buildInventoryReport({
        ...{ kind, products, movements, query, range },
        locale: lang,
        calendar: "gregorian",
      }),
    [kind, products, movements, query, range, lang],
  );
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    // The browser's own Print gets the same page as the button.
    const start = () => flushSync(() => setPrinting(true));
    const done = () => setPrinting(false);
    window.addEventListener("beforeprint", start);
    window.addEventListener("afterprint", done);
    return () => {
      window.removeEventListener("beforeprint", start);
      window.removeEventListener("afterprint", done);
    };
  }, []);

  function print() {
    flushSync(() => setPrinting(true));
    window.print();
  }
  function download() {
    const rows = productSearch(products, query).filter(({ archived }) => !archived);
    const url = URL.createObjectURL(
      new Blob([inventoryCSV(rows, lang)], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `kaata-stock-${today}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const empty = !report.rows.length;
  const periods = { all: t.all, today: w.today, month: t.month, custom: t.custom };
  const back = (
    <button
      type="button"
      className={"workspace-button stock-report-back" + (small ? " ghost small" : "")}
      onClick={onClose}
    >
      <Icon name="back" />
      {c.goods}
    </button>
  );
  return (
    <>
      <WorkspaceHeader
        id="stock-report-heading"
        title={report.title}
        headingRef={heading}
        action={
          <button
            type="button"
            className="workspace-button primary"
            disabled={empty}
            onClick={print}
          >
            <Printer aria-hidden="true" />
            {r.print}
          </button>
        }
      >
        {!small && back}
        {kind === "value" && (
          <button
            type="button"
            className="workspace-button collapsible"
            title={w.export}
            disabled={empty}
            onClick={download}
          >
            <Icon name="download" />
            <span className="workspace-button-text">{w.export}</span>
          </button>
        )}
      </WorkspaceHeader>
      <section className="workspace-report stock-report" aria-labelledby="stock-report-heading">
        {small && back}
        {notice}
        <div className="workspace-toolbar plain">
          <div className="workspace-segments" role="group" aria-labelledby="stock-report-heading">
            {kinds.map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={key === kind}
                onClick={() => {
                  setLimit(PAGE);
                  onKind(key);
                }}
              >
                {r[key]}
              </button>
            ))}
          </div>
          <SearchField
            label={c.search}
            value={query}
            onChange={(text) => {
              setQuery(text);
              setLimit(PAGE);
            }}
          />
          {moving && (
            <FilterMenu count={period === "all" ? 0 : 1}>
              {(close) => (
                <>
                  <MenuChoices
                    title={t.period}
                    value={period}
                    options={Object.entries(periods).map(([value, label]) => ({ value, label }))}
                    onChange={(next) => {
                      setPeriod(next as Period);
                      setLimit(PAGE);
                      if (next !== "custom") close();
                    }}
                  />
                  {period === "custom" && (
                    <div className="nav-menu-dates">
                      {(["from", "to"] as const).map((key) => (
                        <DateField
                          key={key}
                          label={t[key]}
                          value={days[key]}
                          required
                          // Half a date changes nothing yet.
                          onChange={(day) => day && setDays((old) => ({ ...old, [key]: day }))}
                        />
                      ))}
                    </div>
                  )}
                </>
              )}
            </FilterMenu>
          )}
          {moving && period !== "all" && (
            <div className="workspace-chips">
              <FilterChip
                label={
                  period === "custom"
                    ? formatDateRangeLabel(range, lang, "gregorian")
                    : periods[period]
                }
                onClear={() => setPeriod("all")}
              />
            </div>
          )}
        </div>
        {kind === "value" ? (
          <Value {...{ ledger, products, query, photo, needsGold, onShown, onCost, onCorrect }} />
        ) : empty ? (
          <Nothing text={moving ? r.noMovement : undefined} query={moving ? "" : query} />
        ) : (
          <div className="workspace-list stock-report-list">
            <Lines report={report} limit={limit} />
            {report.rows.length > limit && (
              <ListFooter
                shown={limit}
                total={report.rows.length}
                onMore={() => setLimit((count) => count + PAGE)}
              />
            )}
          </div>
        )}
      </section>
      {printing &&
        createPortal(<Paper report={report} shop={ledger.name} day={today} />, document.body)}
    </>
  );
}

function Nothing({ text, query }: { text?: string; query: string }) {
  const { lang } = useStockWords();
  const sought = query.trim();
  return (
    <div className="workspace-list">
      <Empty
        icon="search"
        title={
          text ?? (sought ? say(lang, "notFound", { text: sought }) : catalogCopy[lang].noResults)
        }
        body=""
      />
    </div>
  );
}

/** The sum, what is missing from it with its way out, and what it is made of. */
export function Value({
  ledger,
  products,
  query,
  photo,
  needsGold,
  onShown,
  onCost,
  onCorrect,
}: Pick<
  Parameters<typeof StockReports>[0],
  "ledger" | "products" | "photo" | "needsGold" | "onShown" | "onCost" | "onCorrect"
> & { query: string }) {
  const { c, lang } = useStockWords();
  const here = stockWebCopy[lang];
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => setLimit(PAGE), [query]);
  const { all, without, below, counted, sums } = useMemo(() => {
    const found = productSearch(products, query)
      .filter(({ archived }) => !archived)
      .sort((a, b) => a.name.localeCompare(b.name) || a.sku.localeCompare(b.sku));
    const counted = found.filter((product) => !lacksCost(product) && !isBelowZero(product));
    // Nothing is converted, so every currency stands for itself. The kaata's own is first.
    const sums = inventoryValues(counted).sort(
      (a, b) =>
        Number(b.currency === ledger.default_entry_currency) -
        Number(a.currency === ledger.default_entry_currency),
    );
    const place = new Map(sums.map(({ currency }, index) => [currency, index]));
    const cost = new Map(counted.map((product) => [product, stockCost(product) ?? 0n]));
    // What holds the most money is what somebody looks for here.
    counted.sort((a, b) => {
      const apart = place.get(a.currency)! - place.get(b.currency)!;
      return apart || Number(cost.get(b)! - cost.get(a)!);
    });
    return {
      // The sum above the table is the sum below it, also while somebody searches.
      all: stockValue(found),
      without: found.filter(lacksCost),
      below: found.filter(isBelowZero),
      counted,
      sums,
    };
  }, [products, query, ledger.default_entry_currency]);
  const shown = counted.slice(0, limit);
  const ids = shown.map(({ id }) => id).join(",");
  useEffect(() => onShown(ids ? ids.split(",") : []), [ids, onShown]);
  const several = sums.length > 1;
  const gold = needsGold && (
    <>
      {" "}
      <GoldLink />
    </>
  );
  return (
    <div className="stock-worth">
      <div className="stock-worth-side">
        {(all.totals.length > 0 || all.withoutCost.length > 0) && (
          <div className="stock-worth-sum money-paper">
            <span>{all.totals.length ? c.stockCost : c.valueNone}</span>
            {all.totals.map(({ minor, currency }) => (
              <CardAmount key={currency} value={money(BigInt(minor))}>
                <StockMoney minor={minor} currency={currency} />
              </CardAmount>
            ))}
          </div>
        )}
        <Gap
          title={c.noCostTitle}
          rows={without}
          hint={onCost ? here.costHere : c.noCostOnly}
          more={gold}
        >
          {(product) =>
            onCost ? (
              <MissingCost product={product} onSave={onCost} />
            ) : (
              <div className="stock-gap-row">
                <Named product={product} />
              </div>
            )
          }
        </Gap>
        <Gap
          title={c.belowZero}
          rows={below}
          hint={onCorrect ? here.countHere : c.noCostOnly}
          more={gold}
        >
          {(product) => (
            <div className="stock-gap-row">
              <Named product={product} />
              {onCorrect && (
                <button
                  type="button"
                  className="workspace-button small"
                  aria-label={`${c.correct} · ${spoken(product)}`}
                  onClick={() => onCorrect(product)}
                >
                  {c.correct}
                </button>
              )}
            </div>
          )}
        </Gap>
      </div>
      {counted.length > 0 ? (
        <div className="workspace-list stock-report-list">
          <h2>
            {c.inTotal} <span className="workspace-tally">{countDigits(counted.length)}</span>
          </h2>
          <table className="stock-table stock-worth-table">
            <thead>
              <tr>
                <th scope="col">{c.product}</th>
                <th scope="col">{c.left}</th>
                <th scope="col">{catalogCopy[lang].costPrice}</th>
                <th scope="col">{c.value}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((product) => (
                <tr key={product.id}>
                  <th scope="row">
                    <div>
                      {photo(product.id)}
                      <bdi>{product.name}</bdi>
                    </div>
                  </th>
                  <td>
                    <Quantity product={product} milli={product.on_hand_milli} />
                  </td>
                  <td>
                    {!!product.cost_minor && (
                      <>
                        <StockMoney minor={product.cost_minor} />{" "}
                        <small>{say(lang, "per", { unit: product.unit })}</small>
                      </>
                    )}
                  </td>
                  <td>
                    <StockMoney
                      minor={stockCost(product) ?? 0n}
                      currency={several ? product.currency : undefined}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              {sums.map(({ currency, valueMinor }) => (
                <tr key={currency}>
                  <th scope="row" colSpan={3}>
                    {inventoryReportCopy[lang].total}
                  </th>
                  <td>
                    {valueMinor !== null && <StockMoney minor={valueMinor} currency={currency} />}
                  </td>
                </tr>
              ))}
            </tfoot>
          </table>
          {counted.length > shown.length && (
            <ListFooter
              shown={shown.length}
              total={counted.length}
              onMore={() => setLimit((count) => count + PAGE)}
            />
          )}
        </div>
      ) : (
        !without.length && !below.length && <Nothing query={query} />
      )}
    </div>
  );
}

/** Products that the sum leaves out, and why. */
function Gap({
  title,
  hint,
  more,
  rows,
  children,
}: {
  title: string;
  hint: string;
  more?: ReactNode;
  rows: readonly Product[];
  children: (product: Product) => ReactNode;
}) {
  const [limit, setLimit] = useState(PAGE);
  const id = useId();
  if (!rows.length) return null;
  return (
    <section className="workspace-list stock-gap" aria-labelledby={id}>
      <h2 id={id}>
        {title}{" "}
        <span className="workspace-tally" data-gap>
          {countDigits(rows.length)}
        </span>
      </h2>
      <p>
        {hint}
        {more}
      </p>
      <ul role="list">
        {rows.slice(0, limit).map((product) => (
          <li key={product.id}>{children(product)}</li>
        ))}
      </ul>
      {rows.length > limit && (
        <ListFooter
          shown={limit}
          total={rows.length}
          onMore={() => setLimit((count) => count + PAGE)}
        />
      )}
    </section>
  );
}

/** Two products can have the same name. Their codes tell them apart. */
const spoken = ({ name, sku }: Product) => (sku ? `${name}, ${sku}` : name);

function Named({ product }: { product: Product }) {
  const { lang } = useStockWords();
  return (
    <div>
      <strong>
        <bdi>{product.name}</bdi>
        {product.sku && (
          <>
            {" "}
            <small>
              <bdi>{product.sku}</bdi>
            </small>
          </>
        )}
      </strong>
      <span className="stock-left" data-below={isBelowZero(product) || undefined}>
        {balanceText(lang, product, product.on_hand_milli)}
      </span>
    </div>
  );
}

/** What it cost, typed right where it is missing. Enter goes on to the next one. */
export function MissingCost({
  product,
  onSave,
}: {
  product: Product;
  onSave: (product: Product, minor: number) => Promise<string | undefined>;
}) {
  const { c, lang } = useStockWords();
  const w = workspaceCopy[lang];
  const words = useTallyWords();
  const toast = useToast();
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const here = useRef(true);
  // A cost is meant in the currency and the size that stood here at its first digit.
  const [{ text, of }, setTyped] = useState({ text: "", of: product });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (text && of.mutation_id !== product.mutation_id) {
      setTyped({ text: "", of: product });
      setError(words.edit("changedSince"));
      field.current?.focus();
      return;
    }
    const minor = parsePrice(text);
    if (!minor) {
      setError(catalogCopy[lang].invalidPrice);
      field.current?.focus();
      return;
    }
    const fields = [...(field.current?.closest("ul")?.querySelectorAll("input") ?? [])];
    const after = fields.slice(fields.indexOf(field.current!) + 1);
    after.find((input) => !input.readOnly)?.focus();
    setBusy(true);
    setError("");
    const refused = await onSave(product, minor);
    // Its row is gone when something else is on the page by now.
    if (!here.current) return refused && toast.push(refused, "error");
    setBusy(false);
    setError(refused ?? "");
  }
  return (
    <form
      className="workspace-form stock-gap-row"
      noValidate
      onSubmit={(event) => void save(event)}
    >
      <Named product={product} />
      <div className="stock-gap-cost">
        <span className="workspace-joined">
          <input
            ref={field}
            dir="ltr"
            inputMode="decimal"
            enterKeyHint="next"
            autoComplete="off"
            maxLength={18}
            placeholder="0"
            aria-label={`${catalogCopy[lang].costPrice} · ${spoken(product)}`}
            aria-invalid={!!error || undefined}
            aria-describedby={error ? id : undefined}
            readOnly={busy}
            value={text}
            onChange={(event) => {
              setTyped({
                text: numberText(event.currentTarget.value),
                of: text ? of : product,
              });
              setError("");
            }}
          />
          <span dir="ltr">{metalUnitLabel(product.currency, lang)}</span>
        </span>
        <div>
          <small>{say(lang, "per", { unit: product.unit })}</small>
          {text.trim() && (
            <button type="submit" className="workspace-button primary small" disabled={busy}>
              {busy ? w.saving : c.save}
            </button>
          )}
        </div>
      </div>
      {error && (
        <p id={id} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

const isNumber = (report: InventoryReportDocument, column: number) =>
  column >= report.columns.length - (report.kind === "prices" ? 1 : 3);

/** The lines of a report as they stand on paper. */
function Lines({ report, limit }: { report: InventoryReportDocument; limit?: number }) {
  const { kind, columns, rows, totals, subtitle } = report;
  return (
    <>
      {limit !== undefined &&
        subtitle
          .split("\n")
          .slice(1)
          .map((note) => <p key={note}>{note}</p>)}
      <table className="stock-table stock-report-table" data-kind={kind}>
        <thead>
          <tr>
            {columns.map((label, column) => (
              <th key={label} scope="col" data-number={isNumber(report, column) || undefined}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, limit).map((cells, index) => (
            <tr key={index}>
              {cells.map((cell, column) => {
                const Cell = column ? "td" : "th";
                return (
                  <Cell
                    key={column}
                    scope={column ? undefined : "row"}
                    data-number={isNumber(report, column) || undefined}
                    data-none={!cell || cell === "—" || undefined}
                  >
                    <bdi>{cell}</bdi>
                  </Cell>
                );
              })}
            </tr>
          ))}
        </tbody>
        {totals.length > 0 && (
          <tfoot>
            {totals.map((line) => {
              const [label, amount] = line.split("   ");
              return (
                <tr key={line}>
                  <th scope="row" colSpan={2}>
                    {label}
                  </th>
                  <td colSpan={columns.length - 2} data-number>
                    <bdi>{amount}</bdi>
                  </td>
                </tr>
              );
            })}
          </tfoot>
        )}
      </table>
    </>
  );
}

/** The whole report for the printer, or to save as a PDF there. */
function Paper({
  report,
  shop,
  day,
}: {
  report: InventoryReportDocument;
  shop: string;
  day: string;
}) {
  const { lang, rtl } = useStockWords();
  return (
    <article className="stock-paper" lang={lang} dir={rtl ? "rtl" : "ltr"}>
      <header>
        <h1>{report.title}</h1>
        <p>
          <bdi>{shop}</bdi> · <bdi>{formatBillDate(noon(day), lang, "gregorian")}</bdi>
        </p>
        <p>{report.subtitle}</p>
      </header>
      <Lines report={report} />
    </article>
  );
}
