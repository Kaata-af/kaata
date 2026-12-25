import { ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import { getCurrencyNameForLocale, metalUnitLabel } from "../../lib/mobile-domain";
import { CurrencyBadge, CurrencyRail, netOf, SheetToggle, useIdle, useSwipe } from "./CurrencyRail";
import { CardAmount, Icon } from "./WorkspaceUI";
import type { WorkspaceCopy } from "./copy";
import { money, type CurrencyTotal } from "./model";
import { PaperWave } from "./PaperWave";
import { RollingNumber } from "./RollingNumber";
import { useMedia } from "./use-media";
import "./BalanceOverview.css";

const sheetKey = "kaata_web_currency_sheet";
function readSheetOpen() {
  try {
    return localStorage.getItem(sheetKey) === "1";
  } catch {
    return false;
  }
}

// Every currency at a glance. The strip names them all, the figures below show
// one of them in full, and the sheet lays them out side by side.
export function BalanceOverview({
  totals,
  copy,
}: {
  totals: readonly CurrencyTotal[];
  copy: WorkspaceCopy;
}) {
  const { lang } = useI18n();
  const id = useId();
  const section = useRef<HTMLElement>(null);
  const figures = useRef<HTMLDivElement>(null);
  const [currency, setCurrency] = useState("");
  const [chosen, setChosen] = useState(false);
  const [open, setOpen] = useState(readSheetOpen);
  const [inView, setInView] = useState(false);
  const still = useMedia("(prefers-reduced-motion: reduce)");
  const many = totals.length > 1;
  const shown = Math.max(
    0,
    totals.findIndex((total) => total.currency === currency),
  );
  const total = totals[shown];
  const playing = useIdle(many && inView && !chosen && !open && !still);
  useEffect(() => {
    if (!many || !section.current) return;
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), {
      threshold: 0.6,
    });
    observer.observe(section.current);
    return () => observer.disconnect();
  }, [many]);
  const turn = (by: number) =>
    setCurrency(totals[(shown + by + totals.length) % totals.length].currency);
  function show(index: number) {
    setChosen(true);
    setCurrency(totals[index].currency);
  }
  useSwipe(figures, many, (by) => {
    setChosen(true);
    turn(by);
  });
  if (!total) return null;
  const long = totals.some(({ collect, pay }) =>
    [collect, pay, collect - pay].some((amount) => money(amount).length > 12),
  );
  function toggleSheet() {
    setOpen(!open);
    try {
      localStorage.setItem(sheetKey, open ? "0" : "1");
    } catch {
      /* The sheet also opens with browser storage disabled. */
    }
  }

  return (
    <section className="balance-overview" aria-label={copy.balance} ref={section}>
      {many && (
        <div className="currency-bar">
          <CurrencyRail
            totals={totals}
            shown={shown}
            playing={playing}
            controls={id}
            copy={copy}
            onShow={show}
            onNext={() => turn(1)}
          />
          <SheetToggle
            open={open}
            controls={id + "-sheet"}
            label={copy.allCurrencies}
            onToggle={toggleSheet}
          />
        </div>
      )}
      <div
        className="balance-overview-grid"
        id={id}
        role={many ? "tabpanel" : undefined}
        aria-label={many ? getCurrencyNameForLocale(total.currency, lang) : undefined}
        ref={figures}
      >
        <BalanceCard
          label={copy.totalCollect}
          amounts={[{ currency: total.currency, amount: total.collect }]}
          side="collect"
        />
        <BalanceCard
          label={copy.totalPay}
          amounts={[{ currency: total.currency, amount: total.pay }]}
          side="pay"
        />
        <NetBalance total={total} copy={copy} />
      </div>
      {many && (
        <div className="currency-sheet" id={id + "-sheet"} data-open={open} inert={!open}>
          <div>
            <div className="currency-sheet-card" data-long={long || undefined}>
              <div className="currency-sheet-head" aria-hidden="true">
                <span>{copy.currency}</span>
                <span>{copy.totalCollect}</span>
                <span>{copy.totalPay}</span>
                <span>{copy.netBalance}</span>
              </div>
              <ul role="list">
                {totals.map((row, index) => (
                  <li key={row.currency} style={{ "--at": index } as CSSProperties}>
                    <CurrencyRow
                      total={row}
                      copy={copy}
                      name={getCurrencyNameForLocale(row.currency, lang)}
                      pressed={index === shown}
                      onShow={() => show(index)}
                    />
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function CurrencyRow({
  total,
  copy,
  name,
  pressed,
  onShow,
}: {
  total: CurrencyTotal;
  copy: WorkspaceCopy;
  name: string;
  pressed: boolean;
  onShow: () => void;
}) {
  const { net, side } = netOf(total);
  return (
    <button type="button" className="currency-row" aria-pressed={pressed} onClick={onShow}>
      <CurrencyBadge code={total.currency} />
      <span className="currency-row-name">
        <bdi>{metalUnitLabel(total.currency)}</bdi> <small>{name}</small>
      </span>
      <span className="currency-row-amount" data-side={total.collect ? "collect" : undefined}>
        <span className="sr-only">{copy.totalCollect} </span>
        <bdi dir="ltr">{money(total.collect)}</bdi>
      </span>
      <BalanceBar total={total} />
      <span className="currency-row-amount" data-side={total.pay ? "pay" : undefined}>
        <span className="sr-only">{copy.totalPay} </span>
        <bdi dir="ltr">{money(total.pay)}</bdi>
      </span>
      <span className="currency-row-net" data-side={side}>
        <span className="sr-only">
          {side === "collect"
            ? copy.netCollect
            : side === "pay"
              ? copy.netPay
              : copy.netBalance}{" "}
        </span>
        {side !== "even" && <Icon name={side === "collect" ? "down" : "up"} />}
        <bdi dir="ltr">{money(net)}</bdi>
      </span>
    </button>
  );
}

// How the two sides weigh against each other.
function BalanceBar({ total: { collect, pay } }: { total: CurrencyTotal }) {
  const whole = collect + pay;
  const share = whole > 0n ? Number((collect * 1000n) / whole) / 10 : 50;
  return (
    <span
      className="balance-bar"
      aria-hidden="true"
      data-empty={whole === 0n || undefined}
      style={{ "--share": `${share}%` } as CSSProperties}
    >
      <i hidden={whole > 0n && collect === 0n} />
      <i hidden={whole > 0n && pay === 0n} />
    </span>
  );
}

function NetBalance({ total, copy }: { total: CurrencyTotal; copy: WorkspaceCopy }) {
  const { net, side } = netOf(total);
  const label =
    side === "collect" ? copy.netCollect : side === "pay" ? copy.netPay : copy.netBalance;
  return (
    <div
      className="balance-overview-cell balance-overview-net money-paper"
      data-side={side}
      data-tint="light"
    >
      <PaperWave name={side + total.currency} />
      <div className="balance-overview-heading" key={label}>
        {side !== "even" && (
          <span className="balance-overview-arrow" aria-hidden="true">
            <Icon name={side === "collect" ? "down" : "up"} />
          </span>
        )}
        <span>{label}</span>
      </div>
      <div className="balance-overview-value" dir="ltr">
        <CardAmount value={money(net)}>
          <RollingNumber value={money(net)} />
        </CardAmount>{" "}
        <span key={total.currency}>{metalUnitLabel(total.currency)}</span>
      </div>
      <BalanceBar total={total} />
    </div>
  );
}

// A shop with two currencies must never read one of them as the whole.
export function OtherCurrencies({
  totals,
  copy,
  onPick,
}: {
  totals: readonly { currency: string; amount: bigint }[];
  copy: WorkspaceCopy;
  onPick: (currency: string) => void;
}) {
  const id = useId();
  if (!totals.length) return null;
  return (
    <div className="other-currencies" role="group" aria-labelledby={id}>
      <span id={id}>{copy.moreCurrencies}</span>
      {totals.map(({ currency, amount }) => (
        <button
          key={currency}
          type="button"
          className="workspace-button small"
          onClick={() => onPick(currency)}
        >
          <bdi dir="ltr">
            {metalUnitLabel(currency)}{" "}
            <b data-side={amount > 0n ? "collect" : amount < 0n ? "pay" : undefined}>
              {amount > 0n ? "+" : amount < 0n ? "−" : ""}
              {money(amount)}
            </b>
          </bdi>
          <ChevronRight aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

export function BalanceCard({
  label,
  amounts,
  side,
  icon,
  signed = side === "net",
  className = "",
  waiting,
  detail,
}: {
  label: string;
  amounts: readonly { currency: string; amount: bigint }[];
  side: "collect" | "pay" | "net";
  icon?: ReactNode;
  signed?: boolean;
  className?: string;
  // The figure is still being worked out, so a wrong one never shows.
  waiting?: boolean;
  detail?: ReactNode;
}) {
  return (
    <div
      className={`balance-overview-cell balance-overview-card money-paper ${className}`}
      data-side={side}
      aria-busy={waiting || undefined}
    >
      <PaperWave name={side + amounts.map(({ currency }) => currency).join()} />
      <div className="balance-overview-heading">
        <span className="balance-overview-arrow" aria-hidden="true">
          {icon ?? (
            <Icon name={side === "net" ? "transactions" : side === "collect" ? "down" : "up"} />
          )}
        </span>
        <span>{label}</span>
      </div>
      <div className="balance-overview-values">
        {amounts.map(({ currency, amount }, index) => {
          const sign = !signed || amount === 0n ? "" : amount < 0n ? "−" : "+";
          const value = sign + money(amount);
          return (
            <div className="balance-overview-value" dir="ltr" key={index}>
              <CardAmount value={value}>
                {waiting ? <span className="figure-waiting" /> : <RollingNumber value={value} />}
              </CardAmount>{" "}
              <span key={currency}>{metalUnitLabel(currency)}</span>
            </div>
          );
        })}
      </div>
      {detail}
    </div>
  );
}
