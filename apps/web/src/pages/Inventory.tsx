import { ArrowRight, BookOpen, Box, Check, Minus, Plus, Wallet } from "lucide-react";
import { Link } from "react-router-dom";
import {
  AmountField,
  DemoBar,
  Sheet,
  Sum,
  typing,
  useExample,
  type Scene,
} from "../components/Demo";
import { Ask, Closing, Gains, Landing, LandingHero, Questions, Steps } from "../components/Landing";
import { TeamAccess } from "../components/ShopFeatures";
import { useI18n } from "../lib/i18n";
import { products, sampleBill, splitBill, type Goods } from "../lib/inventory-example";
import { publicProPrice, WEB_PRO_OFFERS } from "../lib/web-pro";
import { formatMinorAmount } from "../../../mobile/lib/money";
import { stockCopy } from "./inventory-demo-copy";
import { siteCopy } from "./site-copy";
import "./Inventory.css";

type Bill = {
  item: Goods;
  quantity: number;
  /** The amount someone typed. The other one is what remains of the total. */
  typed: "cash" | "left";
  text: string;
  /** Where the bill has arrived: 1 the stockroom, 2 the cash book, 3 the customer. */
  arrived: number;
};

const count = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
const BILL = "1042";
// What the books held before this bill, in minor AFN.
const sold = { sales: 420000, bill: 85000 };
const owed: Record<Goods, number> = { rice: 240000, cloth: 0, bricks: 850000 };

const amounts = (bill: Bill) => {
  const { total, remaining } = sampleBill(bill.item, bill.quantity);
  return { total, remaining, ...splitBill(total, bill.typed, bill.text) };
};

function sale(item: Goods, cash: number): Scene<Bill> {
  const { quantity, step } = products[item];
  const start: Bill = { item, quantity: quantity - step, typed: "cash", text: "", arrived: 0 };
  const packed = { ...start, quantity };
  const counted = { ...packed, arrived: 1 };
  const keys = typing(cash);
  const paid = { ...counted, text: keys[keys.length - 1] };
  return [
    { show: start, ms: 900 },
    { show: packed, ms: 500 },
    { show: counted, ms: 800 },
    ...keys.map((text) => ({ show: { ...counted, text }, ms: 140 })),
    { show: paid, ms: 500 },
    { show: { ...paid, arrived: 2 }, ms: 900 },
    { show: { ...paid, arrived: 3 }, ms: 3400 },
  ];
}
// One customer pays a part, one pays everything, and one takes it all on credit.
const scenes = [sale("rice", 2000), sale("cloth", 840), sale("bricks", 0)];

function Counter() {
  const { lang } = useI18n();
  const copy = stockCopy[lang].demo;
  const { stage, show, own, playing, run, scene, settle, change, pick, toggle } =
    useExample(scenes);
  const { item, quantity, typed, text, arrived } = show;
  const { unitMinor, opening, step } = products[item];
  const goods = copy.items[item];
  const { total, remaining, cash, left } = amounts(show);
  const number = `${copy.bill} ${BILL}`;
  const measure = (amount: number) => (amount === 1 ? goods.unit : goods.plural);

  function add(more: number) {
    change((bill) => {
      const before = amounts(bill);
      const next = { ...bill, quantity: bill.quantity + more };
      const after = amounts(next).total;
      // Someone who paid everything still does. Nobody pays more than the bill.
      const paid = before.cash === before.total ? after : Math.min(before.cash, after);
      return { ...next, typed: "cash", text: formatMinorAmount(paid) };
    });
  }
  const field = (side: "cash" | "left") => ({
    label: copy[side],
    value: typed === side ? text : formatMinorAmount(side === "cash" ? cash : left),
    onStart: settle,
    onChange: (next: string) => change((bill) => ({ ...bill, typed: side, text: next })),
    onDone: () =>
      own && change((bill) => ({ ...bill, text: formatMinorAmount(amounts(bill)[bill.typed]) })),
  });
  const intoBook = arrived > 1 ? cash : 0;
  const onAccount = arrived > 2 ? left : 0;

  return (
    <section className="demo" id="inventory-demo" ref={stage} aria-label={copy.label}>
      <div className="demo-paper">
        <div className="demo-row">
          <h2>
            {copy.bill} <bdi dir="ltr">{BILL}</bdi>
          </h2>
          <span className="bill-customer">{goods.customer}</span>
        </div>
        <div className="demo-row bill-goods">
          <span aria-hidden className={`bill-art bill-${item}`} />
          <p>
            <strong>{goods.name}</strong>
            <span>
              <Sum minor={unitMinor} /> <small>/ {goods.unit}</small>
            </span>
          </p>
          <div className="bill-count" role="group" aria-label={copy.quantity}>
            <button
              type="button"
              aria-label={copy.less}
              disabled={quantity <= step}
              onClick={() => add(-step)}
            >
              <Minus aria-hidden />
            </button>
            <output aria-label={copy.quantity}>
              <bdi dir="ltr" className="demo-drop" key={quantity}>
                {count.format(quantity)}
              </bdi>
              <small>{measure(quantity)}</small>
            </output>
            <button
              type="button"
              aria-label={copy.more}
              disabled={quantity + step > opening}
              onClick={() => add(step)}
            >
              <Plus aria-hidden />
            </button>
          </div>
        </div>
        <p className="demo-row bill-stock">
          <span>
            <Box aria-hidden />
            {copy.stock}
          </span>
          <span>
            {arrived > 0 && (
              <>
                <bdi dir="ltr">{count.format(opening)}</bdi>
                <ArrowRight aria-hidden className="rtl:-scale-x-100" />
              </>
            )}
            <strong key={arrived > 0 ? remaining : opening} className="demo-drop">
              <bdi dir="ltr">{count.format(arrived > 0 ? remaining : opening)}</bdi>
            </strong>
            {measure(arrived > 0 ? remaining : opening)}
          </span>
        </p>
        <p className="demo-row demo-total">
          <span>{copy.total}</span>
          <strong>
            <Sum minor={total} />
          </strong>
        </p>
        <div className="demo-amounts">
          <AmountField icon={Wallet} {...field("cash")} />
          <AmountField icon={BookOpen} {...field("left")} />
        </div>
        <DemoBar
          label={copy.label}
          names={copy.scenes}
          scene={own ? (cash === total ? 1 : cash ? 0 : 2) : scene}
          playing={playing}
          run={run}
          onPick={pick}
          onToggle={toggle}
        />
      </div>
      <Sheet
        place="start"
        icon={Wallet}
        title={copy.book}
        playing={playing}
        lines={[
          { id: "sales", text: copy.sales, minor: sold.sales, sign: "+" },
          { id: "earlier", text: `${copy.bill} 1041`, minor: sold.bill, sign: "+" },
          ...(intoBook
            ? [{ id: item, text: number, minor: intoBook, sign: "+" as const, fresh: true }]
            : []),
        ]}
        total={{ label: copy.today, minor: sold.sales + sold.bill + intoBook }}
      />
      <Sheet
        place="end"
        side="collect"
        icon={BookOpen}
        title={goods.account}
        playing={playing}
        lines={[
          ...(owed[item] ? [{ id: "before", text: copy.before, minor: owed[item] }] : []),
          ...(onAccount
            ? [{ id: item, text: number, minor: onAccount, sign: "+" as const, fresh: true }]
            : []),
        ]}
        clear={copy.clear}
        total={{ label: copy.owes, minor: owed[item] + onAccount }}
      />
      <p className="demo-note">{copy.note}</p>
    </section>
  );
}

function StockPicture() {
  const { lang } = useI18n();
  const { demo, pictures } = stockCopy[lang];
  const { rice } = demo.items;
  return (
    <div className="gain-card">
      <p>
        <strong>{pictures.oil.name}</strong>
        <span className="stock-low">{pictures.low}</span>
        <span>
          <bdi dir="ltr">3</bdi> {pictures.oil.count}
        </span>
      </p>
      <p>
        <strong>{rice.name}</strong>
        <span>
          <bdi dir="ltr">16</bdi> {rice.plural}
        </span>
      </p>
      <p>
        <strong>{pictures.sugar.name}</strong>
        <span>
          <bdi dir="ltr">24</bdi> {pictures.sugar.count}
        </span>
      </p>
    </div>
  );
}

function EveningPicture() {
  const { lang } = useI18n();
  const { demo, pictures } = stockCopy[lang];
  const today = sold.sales + sold.bill + 200000;
  return (
    <div className="gain-card">
      <p>
        <span>{demo.book}</span>
        <strong>
          <Sum minor={today} />
        </strong>
      </p>
      <p>
        <span>{pictures.till}</span>
        <strong>
          <Sum minor={today} />
        </strong>
      </p>
      <p className="gain-equal">
        <Check aria-hidden />
        {pictures.equal}
      </p>
    </div>
  );
}

function ChatPicture() {
  const { lang } = useI18n();
  const { demo, pictures } = stockCopy[lang];
  const { rice } = demo.items;
  return (
    <div className="gain-chat">
      <div>
        <p>
          <strong>
            {demo.bill} <bdi dir="ltr">{BILL}</bdi>
          </strong>
        </p>
        <p>
          <span>
            {rice.name} · <bdi dir="ltr">2</bdi> {rice.plural}
          </span>
          <bdi dir="ltr">3,300</bdi>
        </p>
        <p>
          <span>{demo.cash}</span>
          <bdi dir="ltr">2,000</bdi>
        </p>
        <p>
          <strong>{demo.left}</strong>
          <strong>
            <Sum minor={130000} />
          </strong>
        </p>
      </div>
      <div>{pictures.reply}</div>
    </div>
  );
}

export function Inventory() {
  const { lang } = useI18n();
  const copy = stockCopy[lang];
  const { title, ask, gains, steps, questions, closing } = copy;
  return (
    <Landing page="inventory" ask={ask}>
      <LandingHero page="inventory" title={title} second={<Ask text={ask} />}>
        <Counter />
      </LandingHero>
      <Gains
        {...gains}
        pictures={[
          <StockPicture key="stock" />,
          <EveningPicture key="evening" />,
          <ChatPicture key="chat" />,
        ]}
      />
      <Steps {...steps} />
      <TeamAccess />
      <div className="border-t border-neutral-200">
        <Questions questions={questions}>
          <p className="landing-price">
            {copy.price}{" "}
            <strong>
              {publicProPrice(WEB_PRO_OFFERS[0].amount_minor, lang)} {copy.month}
            </strong>
            .{" "}
            <Link to="/pricing" className="underline underline-offset-4">
              {siteCopy[lang].prices}
            </Link>
          </p>
        </Questions>
      </div>
      <Closing page="inventory" {...closing} ask={ask} />
    </Landing>
  );
}
