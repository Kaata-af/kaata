import { ChevronRight } from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import { MetalMark } from "../../components/MetalMark";
import { useI18n } from "../../lib/i18n";
import { getCurrencyNameForLocale, metalUnitLabel } from "../../lib/mobile-domain";
import { BOOK_SETTINGS_PATHS } from "../../lib/web-routes";
import { CombinedNote, useCombined } from "./CombinedTotal";
import {
  COMBINED,
  CurrencyBadge,
  CurrencyRail,
  netOf,
  SheetToggle,
  useIdle,
  useSwipe,
  type CurrencyLine,
} from "./CurrencyRail";
import { CardAmount, Icon } from "./WorkspaceUI";
import type { WorkspaceCopy } from "./copy";
import { money, type CurrencyTotal } from "./model";
import { PaperWave } from "./PaperWave";
import { ratesCopy } from "./rates-copy";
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
// one of them in full, and the sheet lays them out side by side. A kaata that
// asked for one total finds it in front of them.
export function BalanceOverview({
  totals,
  copy,
  canCombine = false,
}: {
  totals: readonly CurrencyTotal[];
  copy: WorkspaceCopy;
  // Whoever may switch that total on is told that it exists.
  canCombine?: boolean;
}) {
  const { lang } = useI18n();
  const id = useId();
  const section = useRef<HTMLElement>(null);
  const figures = useRef<HTMLDivElement>(null);
  const [key, setKey] = useState("");
  const [chosen, setChosen] = useState(false);
  const [open, setOpen] = useState(readSheetOpen);
  const [inView, setInView] = useState(false);
  const still = useMedia("(prefers-reduced-motion: reduce)");
  const combined = useCombined(totals);
  const lines = useMemo(() => {
    const all: CurrencyLine[] = totals.map((total) => ({
      ...total,
      key: total.currency,
      label: metalUnitLabel(total.currency, lang),
      name: getCurrencyNameForLocale(total.currency, lang),
    }));
    const r = ratesCopy[lang];
    if (combined)
      all.unshift({
        ...combined,
        key: COMBINED,
        label: r.all.replace("{currency}", combined.currency),
        name: r.middle,
      });
    return all;
  }, [totals, combined, lang]);
  const many = lines.length > 1;
  const shown =
    combined && !chosen
      ? 0
      : Math.max(
          0,
          lines.findIndex((line) => line.key === key),
        );
  const line = lines[shown];
  const about = line?.key === COMBINED;
  // Where one total says it all, nothing needs to turn by itself.
  const playing = useIdle(many && inView && !chosen && !open && !still && !combined);
  useEffect(() => {
    if (!many || !section.current) return;
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), {
      threshold: 0.6,
    });
    observer.observe(section.current);
    return () => observer.disconnect();
  }, [many]);
  const turn = (by: number) => setKey(lines[(shown + by + lines.length) % lines.length].key);
  function show(index: number) {
    setChosen(true);
    setKey(lines[index].key);
  }
  useSwipe(figures, many, (by) => {
    setChosen(true);
    turn(by);
  });
  if (!line) return null;
  const long = lines.some(({ collect, pay }) =>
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
            lines={lines}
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
        aria-label={many ? (about ? line.label : line.name) : undefined}
        ref={figures}
      >
        <BalanceCard
          label={copy.totalCollect}
          amounts={[{ currency: line.currency, amount: line.collect }]}
          side="collect"
          about={about}
        />
        <BalanceCard
          label={copy.totalPay}
          amounts={[{ currency: line.currency, amount: line.pay }]}
          side="pay"
          about={about}
        />
        <NetBalance line={line} copy={copy} />
      </div>
      {combined && about && <CombinedNote total={combined} />}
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
                {lines.map((row, index) => (
                  <li key={row.key} style={{ "--at": index } as CSSProperties}>
                    <CurrencyRow
                      line={row}
                      copy={copy}
                      pressed={index === shown}
                      onShow={() => show(index)}
                    />
                  </li>
                ))}
              </ul>
              {canCombine && !combined && (
                <Link className="currency-offer" to={BOOK_SETTINGS_PATHS.currencies + "#rates"}>
                  {ratesCopy[lang].total}
                  <ChevronRight aria-hidden="true" />
                </Link>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function CurrencyRow({
  line,
  copy,
  pressed,
  onShow,
}: {
  line: CurrencyLine;
  copy: WorkspaceCopy;
  pressed: boolean;
  onShow: () => void;
}) {
  const { net, side } = netOf(line);
  return (
    <button type="button" className="currency-row" aria-pressed={pressed} onClick={onShow}>
      <CurrencyBadge code={line.key} />
      <span className="currency-row-name">
        <bdi>{line.label}</bdi>{" "}
        <small data-about={line.key === COMBINED || undefined}>{line.name}</small>
      </span>
      <span className="currency-row-amount" data-side={line.collect ? "collect" : undefined}>
        <span className="sr-only">{copy.totalCollect} </span>
        <bdi dir="ltr">{money(line.collect)}</bdi>
      </span>
      <BalanceBar total={line} />
      <span className="currency-row-amount" data-side={line.pay ? "pay" : undefined}>
        <span className="sr-only">{copy.totalPay} </span>
        <bdi dir="ltr">{money(line.pay)}</bdi>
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

function NetBalance({ line, copy }: { line: CurrencyLine; copy: WorkspaceCopy }) {
  const { lang } = useI18n();
  const { net, side } = netOf(line);
  const label =
    side === "collect" ? copy.netCollect : side === "pay" ? copy.netPay : copy.netBalance;
  return (
    <div
      className="balance-overview-cell balance-overview-net money-paper"
      data-side={side}
      data-tint="light"
    >
      <PaperWave name={side + line.currency} />
      <div className="balance-overview-heading" key={label}>
        {side !== "even" && (
          <span className="balance-overview-arrow" aria-hidden="true">
            <Icon name={side === "collect" ? "down" : "up"} />
          </span>
        )}
        <span>{label}</span>
      </div>
      <div className="balance-overview-value" dir="ltr">
        <Figure value={money(net)} about={line.key === COMBINED} />{" "}
        <span key={line.currency}>{metalUnitLabel(line.currency, lang)}</span>
      </div>
      <BalanceBar total={line} />
    </div>
  );
}

// An estimate never looks like an exact figure.
function Figure({ value, about }: { value: string; about?: boolean }) {
  return (
    <CardAmount value={(about ? "≈ " : "") + value}>
      {about && "≈ "}
      <RollingNumber value={value} />
    </CardAmount>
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
  const { lang } = useI18n();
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
          <MetalMark code={currency} />
          <bdi dir="ltr">
            <bdi dir="ltr">{metalUnitLabel(currency, lang)}</bdi>{" "}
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
  about,
  waiting,
  detail,
}: {
  label: string;
  amounts: readonly { currency: string; amount: bigint }[];
  side: "collect" | "pay" | "net";
  icon?: ReactNode;
  signed?: boolean;
  className?: string;
  // Worked out with exchange rates.
  about?: boolean;
  // The figure is still being worked out, so a wrong one never shows.
  waiting?: boolean;
  detail?: ReactNode;
}) {
  const { lang } = useI18n();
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
              {waiting ? (
                <CardAmount value={value}>
                  <span className="figure-waiting" />
                </CardAmount>
              ) : (
                <Figure value={value} about={about} />
              )}{" "}
              <span key={currency}>{metalUnitLabel(currency, lang)}</span>
            </div>
          );
        })}
      </div>
      {detail}
    </div>
  );
}
