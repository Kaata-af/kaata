import { ChevronLeft, ChevronRight, Pin } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { productSearch, type Movement, type Product } from "../../lib/mobile-domain";
import {
  countDigits,
  orderCatalog,
  productsText,
  say,
  stockLevel,
  stockValue,
  type CatalogOrder,
  type StockValue,
} from "../../lib/mobile-stock";
import { workspaceCopy } from "./copy";
import { downloadInventory } from "./inventory-list";
import { ListFooter, SearchField } from "./ListToolbar";
import {
  CodeLine,
  PriceTag,
  sharedNames,
  StockLeft,
  StockMoney,
  useStockWords,
} from "./StockParts";
import { sameCode } from "./stock-draft";
import { UnsentMark } from "./UnsentWork";
import { Empty, Icon } from "./WorkspaceUI";

type Filter = "all" | "low" | "out" | "removed";
const PAGE = 50;

/** The shop's own products, with search, filters and what the stock is worth. */
export function StockGoods({
  products,
  movements,
  pins,
  order,
  openID,
  photo,
  tools,
  onOpen,
  onShown,
  onValue,
}: {
  products: readonly Product[];
  movements: readonly Movement[];
  pins: ReadonlySet<string>;
  order: CatalogOrder;
  openID?: string;
  photo: (id: string) => ReactNode;
  /** Beside the filters on a small screen. */
  tools?: ReactNode;
  onOpen: (product: Product) => void;
  /** Which rows are on the page, for their photos. */
  onShown: (ids: string[]) => void;
  onValue?: () => void;
}) {
  const { c, lang } = useStockWords();
  const w = workspaceCopy[lang];
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [limit, setLimit] = useState(PAGE);
  const list = useRef<HTMLUListElement>(null);
  const groups = useMemo(() => {
    const found: Record<Filter, Product[]> = { all: [], low: [], out: [], removed: [] };
    for (const product of orderCatalog(products, movements, order, pins)) {
      const level = stockLevel(product);
      if (level === "archived") found.removed.push(product);
      else {
        found.all.push(product);
        if (level === "low") found.low.push(product);
        else if (level !== "onHand") found.out.push(product);
      }
    }
    return found;
  }, [products, movements, order, pins]);
  const matches = useMemo(() => productSearch(groups[filter], query), [groups, filter, query]);
  const shown = matches.slice(0, limit);
  const shared = useMemo(() => sharedNames(products), [products]);
  const value = useMemo(() => stockValue(products), [products]);
  const ids = shown.map(({ id }) => id).join(",");
  useEffect(() => onShown(ids ? ids.split(",") : []), [ids, onShown]);
  // Bringing the last one back leaves nothing to look at there.
  const empty = filter === "removed" && !groups.removed.length;
  useEffect(() => {
    if (empty) setFilter("all");
  }, [empty]);
  function choose(next: Filter) {
    setFilter(next);
    setLimit(PAGE);
  }
  /** A barcode scanner types the code and presses Enter. */
  function find(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    const code = query.trim();
    const match =
      products.find(({ sku }) => sku && sku === code) ??
      products.find(({ sku }) => sameCode(sku, code)) ??
      (matches.length === 1 ? matches[0] : undefined);
    if (!code || !match) return;
    if (match.archived !== (filter === "removed")) choose(match.archived ? "removed" : "all");
    else if (!groups[filter].includes(match)) choose("all");
    onOpen(match);
  }
  function step(event: KeyboardEvent) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const rows = [
      ...(list.current?.querySelectorAll<HTMLButtonElement>(".workspace-row-open") ?? []),
    ];
    const at = rows.indexOf(event.target as HTMLButtonElement);
    const next = rows[at + (event.key === "ArrowDown" ? 1 : -1)];
    if (at < 0 || !next) return;
    event.preventDefault();
    next.focus();
  }
  const filters: Filter[] = ["all", "low", "out"];
  // Only while it is on: the way there is at the end of the list.
  if (filter === "removed") filters.push("removed");
  return (
    <>
      <div className="stock-top">
        <div className="stock-tools">
          <div className="stock-find" onKeyDown={find}>
            <SearchField
              label={c.search}
              value={query}
              onChange={(text) => {
                setQuery(text);
                setLimit(PAGE);
              }}
            />
          </div>
          <div className="workspace-segments stock-filters" role="group" aria-label={c.left}>
            {filters.map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                onClick={() => choose(key)}
              >
                <span>{c[key]}</span>
                <small>{countDigits(groups[key].length)}</small>
              </button>
            ))}
          </div>
          {tools}
          <button
            type="button"
            className="workspace-button collapsible stock-export"
            title={w.export}
            disabled={!matches.length}
            onClick={() => downloadInventory(matches, lang)}
          >
            <Icon name="download" />
            <span className="workspace-button-text">{w.export}</span>
          </button>
        </div>
        {/* What came in and went out is still behind it once every product is removed. */}
        {(groups.all.length > 0 || movements.length > 0) && filter !== "removed" && (
          <ValueLine value={value} onOpen={onValue} />
        )}
      </div>
      <div className="workspace-list stock-list">
        {!matches.length ? (
          <Empty
            icon="search"
            title={query.trim() ? say(lang, "notFound", { text: query.trim() }) : c.noneHere}
            body=""
          >
            <button
              type="button"
              className="workspace-button"
              onClick={() => {
                setQuery("");
                choose("all");
              }}
            >
              {c.showAll}
            </button>
          </Empty>
        ) : (
          <>
            <ul className="workspace-rows" role="list" ref={list} onKeyDown={step}>
              {shown.map((product) => (
                <li
                  key={product.id}
                  className="workspace-row stock-row"
                  data-open={product.id === openID || undefined}
                >
                  {photo(product.id)}
                  <div className="stock-name">
                    <button
                      type="button"
                      className="workspace-row-open"
                      aria-current={product.id === openID || undefined}
                      onClick={() => onOpen(product)}
                    >
                      {!product.archived && pins.has(product.id) && (
                        <Pin aria-label={c.pinned} role="img" />
                      )}
                      <bdi>{product.name}</bdi>
                      <UnsentMark id={product.id} />
                    </button>
                    {shared.has(product.name) && <CodeLine product={product} />}
                    <StockLeft product={product} />
                  </div>
                  <div className="stock-price">
                    <PriceTag product={product} />
                  </div>
                </li>
              ))}
            </ul>
            {matches.length > shown.length && (
              <ListFooter
                shown={shown.length}
                total={matches.length}
                onMore={() => setLimit((count) => count + PAGE)}
              />
            )}
          </>
        )}
      </div>
      {groups.removed.length > 0 && filter !== "removed" && (
        <button
          type="button"
          className="workspace-button ghost small stock-removed"
          onClick={() => choose("removed")}
        >
          <Icon name="box" />
          {c.removed}
          <span className="workspace-tally">{countDigits(groups.removed.length)}</span>
        </button>
      )}
    </>
  );
}

/** One line. What is behind the sum opens with a tap. */
function ValueLine({ value, onOpen }: { value: StockValue; onOpen?: () => void }) {
  const { c, lang, rtl } = useStockWords();
  const { totals } = value;
  const line = (
    <>
      <span>{c.value}</span>
      {totals.length > 0 && (
        <strong>
          {totals.map(({ minor, currency }, index) => (
            <span key={currency}>
              {index > 0 && (rtl ? "، " : ", ")}
              <StockMoney minor={minor} currency={currency} />
            </span>
          ))}
        </strong>
      )}
      <ValueMissing value={value} />
      {onOpen && (lang === "en" ? <ChevronRight aria-hidden /> : <ChevronLeft aria-hidden />)}
    </>
  );
  return onOpen ? (
    <button type="button" className="stock-value" onClick={onOpen}>
      {line}
    </button>
  ) : (
    <p className="stock-value">{line}</p>
  );
}

/** What the sum doesn't hold, in words. */
function ValueMissing({ value }: { value: StockValue }) {
  const { c, lang } = useStockWords();
  const { totals, withoutCost, belowZero } = value;
  if (!totals.length && withoutCost.length) return <small>{c.valueNone}</small>;
  const said = [
    withoutCost.length &&
      say(lang, "valueWithout", { count: productsText(lang, withoutCost.length) }),
    belowZero.length && say(lang, "valueBelow", { count: productsText(lang, belowZero.length) }),
  ].filter((line): line is string => !!line);
  if (!said.length) return null;
  return (
    <small>
      {said.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </small>
  );
}
