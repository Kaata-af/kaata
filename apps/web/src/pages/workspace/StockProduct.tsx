import {
  ArrowDownLeft,
  ArrowUpRight,
  ClipboardList,
  EllipsisVertical,
  Lock,
  Package,
  Pin,
  PinOff,
  Receipt,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  billNumber,
  suggestPriceMinor,
  transactionTime,
  type Movement,
  type Product,
} from "../../lib/mobile-domain";
import {
  altogetherText,
  changeText,
  countOf,
  lowText,
  say,
  stockLevel,
  stockParts,
  type ProductVerb,
} from "../../lib/mobile-stock";
import { BookLine } from "./BookLine";
import { workspaceCopy } from "./copy";
import { inventoryCopy } from "./inventory-copy";
import { listCopy } from "./ListToolbar";
import { ActionMenu } from "./MenuSheet";
import { useMovementPanel } from "./StockHistory";
import { StockMark, StockMoney, useStockWords } from "./StockParts";
import { useTallyWords } from "./tally-words";
import { transactionsCopy } from "./transactions-copy";
import { UnsentMark } from "./UnsentWork";
import { Icon } from "./WorkspaceUI";

const verbIcon: Record<ProductVerb, LucideIcon> = {
  sell: Receipt,
  buy: Package,
  correct: ClipboardList,
};

/** What is left, what can be done, what it costs, what happened. In that order, as on
 *  the phone. */
export function StockProduct({
  product,
  photo,
  verbs,
  locked,
  manageLocked,
  pinned,
  notice,
  history,
  onVerb,
  onEdit,
  onPin,
  onRemove,
  onBringBack,
  onSizes,
  onClose,
}: {
  product: Product;
  photo: ReactNode;
  verbs: readonly ProductVerb[];
  /** Without Gold a button stays and leads there. */
  locked: (verb: ProductVerb) => boolean;
  manageLocked: boolean;
  pinned: boolean;
  notice?: ReactNode;
  history: ReactNode;
  onVerb: (verb: ProductVerb) => void;
  onEdit?: () => void;
  onPin?: () => void;
  onRemove?: () => void;
  onBringBack?: () => void;
  onSizes?: () => void;
  onClose: () => void;
}) {
  const { c, lang } = useStockWords();
  const { edit } = useTallyWords();
  const heading = useRef<HTMLHeadingElement>(null);
  const meta = [product.category, product.sku].filter(Boolean);
  const lock = manageLocked && <Lock aria-hidden="true" />;
  return (
    <section className="stock-product" aria-labelledby="stock-product-name">
      <header>
        {photo}
        <div>
          <h2 id="stock-product-name" ref={heading} tabIndex={-1}>
            <bdi>{product.name}</bdi>
            <UnsentMark id={product.id} />
          </h2>
          {meta.length > 0 && (
            <p>
              {meta.map((part, index) => (
                <span key={index}>
                  {index > 0 && " · "}
                  <bdi>{part}</bdi>
                </span>
              ))}
            </p>
          )}
        </div>
        {onBringBack && (
          <button type="button" className="workspace-button small" onClick={onBringBack}>
            {lock || <Icon name="undo" />}
            {edit("bringBack")}
          </button>
        )}
        {onEdit && (
          <button type="button" className="workspace-button small" onClick={onEdit}>
            {lock || <Icon name="edit" />}
            {edit("edit")}
          </button>
        )}
        {(onPin || onRemove) && (
          <ActionMenu
            className="ghost small"
            label={`${listCopy[lang].more} · ${product.name}`}
            icon={<EllipsisVertical aria-hidden="true" />}
          >
            {(close) => (
              <>
                {onPin && (
                  <button
                    type="button"
                    className="nav-menu-row"
                    onClick={() => {
                      close();
                      onPin();
                    }}
                  >
                    {pinned ? <PinOff /> : <Pin />}
                    <span className="nav-menu-text">{pinned ? c.unpin : c.pin}</span>
                  </button>
                )}
                {onRemove && (
                  <button
                    type="button"
                    className="nav-menu-row"
                    onClick={() => {
                      close();
                      onRemove();
                    }}
                  >
                    {lock || <Icon name="box" />}
                    <span className="nav-menu-text">{edit("removeFromList")}</span>
                  </button>
                )}
              </>
            )}
          </ActionMenu>
        )}
        <button
          type="button"
          className="workspace-icon-button stock-close"
          aria-label={workspaceCopy[lang].close}
          title={workspaceCopy[lang].close}
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </header>
      {notice}
      <div className="stock-now">
        <LeftCard product={product} />
        {verbs.length > 0 && (
          <div className="stock-verbs">
            {verbs.map((verb, index) => {
              const VerbIcon = locked(verb) ? Lock : verbIcon[verb];
              return (
                <button
                  key={verb}
                  type="button"
                  className={`workspace-button ${index ? "" : "primary"}`}
                  aria-label={`${c[verb]} · ${locked(verb) ? c.needsGold : product.name}`}
                  onClick={() => onVerb(verb)}
                >
                  <VerbIcon aria-hidden="true" />
                  {c[verb]}
                </button>
              );
            })}
          </div>
        )}
      </div>
      <Prices product={product} onSizes={onSizes} lock={lock} />
      {history}
    </section>
  );
}

/** The count as somebody would say it out loud, one figure per size. */
function LeftCard({ product }: { product: Product }) {
  const { c, lang } = useStockWords();
  const parts = stockParts(lang, product, product.on_hand_milli);
  return (
    <div className="stock-card" data-level={stockLevel(product)}>
      <small>
        {c.left}
        {product.on_hand_milli < 0 ? (
          <em className="stock-mark">{c.belowZero}</em>
        ) : (
          <StockMark product={product} />
        )}
      </small>
      <div className="stock-parts">
        {parts.map((part) => (
          <div key={part.name}>
            <b dir="ltr">{part.count}</b>
            <bdi>{part.unit}</bdi>
          </div>
        ))}
      </div>
      {(parts.length > 1 || product.low_milli > 0) && (
        <footer>
          {parts.length > 1 && <span>{altogetherText(lang, product)}</span>}
          {product.low_milli > 0 && (
            <span>{say(lang, "lowAt", { count: lowText(lang, product) })}</span>
          )}
        </footer>
      )}
    </div>
  );
}

function Prices({
  product,
  onSizes,
  lock,
}: {
  product: Product;
  onSizes?: () => void;
  lock: ReactNode;
}) {
  const { c, lang } = useStockWords();
  const active = (product.sizes ?? []).filter((size) => !size.retired).reverse();
  const rows = active.length
    ? active.map((size, index) => {
        const next = active[index + 1];
        return {
          key: size.id,
          name: size.name,
          note: next && `= ${countOf(lang, next.name, (size.factor / next.factor) * 1000)}`,
          price: suggestPriceMinor(product, size.id),
          cost: suggestPriceMinor(product, size.id, "purchase"),
        };
      })
    : [
        {
          key: "one",
          name: product.unit,
          note: undefined,
          price: product.price_minor,
          cost: product.cost_minor,
        },
      ];
  const amount = (minor: number) =>
    minor ? <StockMoney minor={minor} currency={product.currency} /> : <small>{c.noPrice}</small>;
  return (
    <div className="stock-block">
      <h3>
        {active.length > 1 ? c.unitsAndPrices : c.price}
        {onSizes && active.length > 1 && (
          <button type="button" className="workspace-button ghost small" onClick={onSizes}>
            {lock}
            {c.change}
          </button>
        )}
      </h3>
      <table className="stock-table">
        <thead>
          <tr>
            <th>{inventoryCopy[lang].unit}</th>
            <th>{c.sellingPrice}</th>
            <th>{c.purchaseCost}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row">
                <bdi>{row.name}</bdi>
                {row.note && <small> {row.note}</small>}
              </th>
              <td>{amount(row.price)}</td>
              <td className="quiet">{amount(row.cost)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {onSizes && active.length < 2 && (
        <button type="button" className="stock-offer" onClick={onSizes}>
          <span>{c.addUnits}</span>
          {lock || <Icon name="chevron" />}
        </button>
      )}
    </div>
  );
}

const FEW = 4;
const PAGE = 50;

/** The last few changes. The rest unfolds where it stands. */
export function StockChanges({
  movements,
  customerOf,
  ...props
}: Parameters<typeof useMovementPanel>[0] & {
  movements: readonly Movement[];
  customerOf: (movement: Movement) => string | undefined;
}) {
  const { c, lang } = useStockWords();
  const words = useTallyWords();
  const t = inventoryCopy[lang];
  const tc = transactionsCopy[lang];
  const { product, undone } = props;
  const [open, setOpen] = useState("");
  const [limit, setLimit] = useState(FEW);
  const panel = useMovementPanel(props, open);
  const more = useRef<HTMLButtonElement>(null);
  const whole = limit > FEW;
  useEffect(() => {
    if (!movements.length) setOpen("");
  }, [movements.length]);
  if (!movements.length) return null;
  return (
    <div className="stock-block">
      <h3>
        {c.history}
        {movements.length > FEW && (
          <button
            type="button"
            className="workspace-button ghost small"
            aria-expanded={whole}
            onClick={() => setLimit(whole ? FEW : PAGE)}
          >
            {whole ? c.close : c.wholeHistory}
          </button>
        )}
      </h3>
      <ul className="stock-changes">
        {movements.slice(0, limit).map((m) => {
          // One bill can move two sizes of the same product.
          const key = m.kind + ":" + m.id + (m.size_id ? ":" + m.size_id : "");
          const kind = m.kind === "sale" || m.kind === "purchase" ? tc[m.kind] : t[m.kind];
          // An undo carries the reason of the change that it undid: "Broken, + 1 tray"
          // would be wrong.
          const name = m.undoesAdjustmentId
            ? words.edit("undoOf", { what: m.note || kind })
            : kind;
          const note = [
            m.bill && `${c.bill} ${m.billNumber || billNumber(m.id)}`,
            customerOf(m),
            !m.undoesAdjustmentId && m.note,
          ].filter((part): part is string => !!part);
          const change = changeText(lang, product, m);
          const date = m.date && words.date(transactionTime(m.date));
          const incoming = m.delta_milli > 0;
          return (
            <BookLine
              key={key}
              id={key}
              open={open === key}
              panel={() => panel(m)}
              label={words.list([name, change, date].filter(Boolean))}
              data-undone={!!m.undoneByAdjustmentId || undone.has(m.id) || undefined}
              onToggle={() => setOpen(open === key ? "" : key)}
            >
              <span className="stock-arrow">
                {incoming ? (
                  <ArrowDownLeft aria-hidden="true" />
                ) : (
                  <ArrowUpRight aria-hidden="true" />
                )}
              </span>
              <strong>{name}</strong>
              <span className="stock-note">
                {note.map((part, index) => (
                  <span key={index}>
                    {index > 0 && " · "}
                    <bdi>{part}</bdi>
                  </span>
                ))}
                <UnsentMark id={m.id} />
              </span>
              <time dateTime={m.date || undefined}>{date}</time>
              <b>{change}</b>
            </BookLine>
          );
        })}
      </ul>
      {whole && movements.length > limit && (
        <button
          type="button"
          ref={more}
          className="workspace-button small stock-more"
          onClick={() => setLimit((shown) => shown + PAGE)}
        >
          {listCopy[lang].next}
        </button>
      )}
    </div>
  );
}
