import { useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Box,
  Minus,
  Plus,
  RotateCcw,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { ProductLanding, OpenProduct } from "../components/ProductLanding";
import { useI18n } from "../lib/i18n";
import { products, sampleSale, type Goods, type Stage } from "../lib/inventory-example";
import { formatMinorAmount } from "../../../mobile/lib/money";
import { stockCopy } from "./inventory-demo-copy";
import "./Inventory.css";

const units = new Intl.NumberFormat("en-US");
const money = (minor: number) => formatMinorAmount(minor) + " AFN";

function Reading({
  icon: Icon,
  label,
  before,
  value,
  unit,
  incoming = false,
}: {
  icon: LucideIcon;
  label: string;
  before?: string;
  value: string;
  unit: string;
  incoming?: boolean;
}) {
  const { lang } = useI18n();
  return (
    <div className="sale-reading">
      <dt>
        <Icon aria-hidden />
        {label}
      </dt>
      <dd>
        {before !== undefined && (
          <span className="sale-before">
            <span className="sr-only">{stockCopy[lang].was} </span>
            <bdi dir="ltr">{before}</bdi>
            <ArrowRight aria-hidden className="rtl:-scale-x-100" />
          </span>
        )}
        <strong
          key={value}
          dir={unit === "AFN" ? "ltr" : undefined}
          className={incoming ? "sale-receive" : undefined}
        >
          <bdi dir="ltr">{value}</bdi> {unit}
        </strong>
      </dd>
    </div>
  );
}

function CreditSale() {
  const { lang } = useI18n();
  const copy = stockCopy[lang];
  const [item, setItem] = useState<Goods>("rice");
  const [stage, setStage] = useState<Stage>("ready");
  const heading = useRef<HTMLHeadingElement>(null);
  const [quantity, setQuantity] = useState<number>(products.rice.quantity);
  const product = products[item];
  const text = copy.items[item];
  const { total, remaining, due, cash } = sampleSale(item, quantity, stage);
  const ready = stage === "ready";
  const selling = stage === "sold";
  const paid = stage === "paid";
  const measure = (count: number) => (count === 1 ? text.unit : text.plural);

  // Each product illustrates a different shop and customer. A new example
  // starts with its own stock and a clean account, never a real ledger write.
  function start(next: Goods) {
    setItem(next);
    setQuantity(products[next].quantity);
    setStage("ready");
  }

  return (
    <section className="counter sale-demo" id="inventory-demo" aria-labelledby="sale-heading">
      <div className="counter-pair counter-heading">
        <h2 id="sale-heading" tabIndex={-1} ref={heading}>
          {copy[stage]}
        </h2>
        <button type="button" className="counter-light" onClick={() => start(item)}>
          <RotateCcw aria-hidden />
          {copy.reset}
        </button>
      </div>

      <div className="sale-shelf" role="group" aria-label={copy.product}>
        {(["rice", "cloth", "bricks"] as const).map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === item}
            onClick={() => {
              if (id !== item) start(id);
            }}
          >
            <span aria-hidden className={`sale-art sale-${id}`} />
            {copy.items[id].name}
          </button>
        ))}
      </div>

      <div className="counter-pair sale-order">
        <span>
          <bdi dir="ltr">{money(product.unitMinor)}</bdi> / {text.unit}
        </span>
        <div className="sale-count" role="group" aria-label={copy.quantity}>
          {ready && (
            <button
              type="button"
              aria-label={copy.less}
              disabled={quantity <= product.step}
              onClick={() => setQuantity(quantity - product.step)}
            >
              <Minus aria-hidden />
            </button>
          )}
          <output aria-label={copy.quantity}>
            <bdi dir="ltr">{units.format(quantity)}</bdi> {measure(quantity)}
          </output>
          {ready && (
            <button
              type="button"
              aria-label={copy.more}
              disabled={quantity >= product.opening}
              onClick={() => setQuantity(quantity + product.step)}
            >
              <Plus aria-hidden />
            </button>
          )}
        </div>
      </div>

      <div aria-live="polite" aria-atomic="true">
        <span className="sr-only">{copy[stage]}</span>
        <dl className="sale-book">
          <Reading
            icon={Box}
            label={copy.left}
            before={selling ? units.format(product.opening) : undefined}
            value={units.format(remaining)}
            unit={measure(remaining)}
          />
          <Reading
            icon={BookOpen}
            label={text.account}
            before={ready ? undefined : selling ? "0" : formatMinorAmount(total)}
            value={formatMinorAmount(due)}
            unit="AFN"
            incoming={selling}
          />
          <Reading
            icon={Wallet}
            label={copy.cash}
            before={paid ? "0" : undefined}
            value={formatMinorAmount(cash)}
            unit="AFN"
            incoming={paid}
          />
        </dl>
      </div>

      {paid ? (
        <OpenProduct product="inventory">{copy.start}</OpenProduct>
      ) : (
        <button
          type="button"
          className="market-download"
          onClick={() => {
            setStage(ready ? "sold" : "paid");
            if (selling) heading.current?.focus({ preventScroll: true });
          }}
        >
          {ready ? copy.sell : copy.collect}
          <span aria-hidden>·</span>
          <bdi dir="ltr">{money(total)}</bdi>
        </button>
      )}
      <p className="counter-note">{ready ? copy.note : paid ? copy.settled : copy.noCash}</p>
    </section>
  );
}

export function Inventory() {
  const { lang } = useI18n();
  return (
    <ProductLanding product="inventory" copy={stockCopy[lang]}>
      <CreditSale />
    </ProductLanding>
  );
}
