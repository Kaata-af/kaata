import { ChevronDown } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { MetalMark } from "../../components/MetalMark";
import { useI18n } from "../../lib/i18n";
import { CURRENCIES, metalOf } from "../../lib/mobile-domain";
import type { WorkspaceCopy } from "./copy";
import { money, type CurrencyTotal } from "./model";

const symbols = new Map(CURRENCIES.map(({ code, symbol }) => [code, symbol]));
export function CurrencyBadge({ code }: { code: string }) {
  const symbol = symbols.get(code) ?? code;
  if (metalOf(code))
    return (
      <span className="currency-badge" data-metal="" aria-hidden="true">
        <MetalMark code={code} size={32} />
      </span>
    );
  return (
    <span className="currency-badge" data-long={symbol.length > 2 || undefined} aria-hidden="true">
      {symbol}
    </span>
  );
}
// One line of the strip and of the sheet: a currency, or all of them in one.
export const COMBINED = "≈";
export type CurrencyLine = CurrencyTotal & { key: string; label: string; name: string };

export function netOf({ collect, pay }: Pick<CurrencyTotal, "collect" | "pay">) {
  const net = collect - pay;
  return {
    net,
    side: net > 0n ? ("collect" as const) : net < 0n ? ("pay" as const) : ("even" as const),
  };
}

// The strip moves on by itself while nobody touches the page. Reading, typing
// and scrolling hold it still, and choosing a currency ends it for good.
const QUIET = 3000;
export function useIdle(enabled: boolean) {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (!enabled) return setIdle(false);
    let timer = window.setTimeout(() => setIdle(true), QUIET / 2);
    const touched = () => {
      setIdle(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setIdle(true), QUIET);
    };
    const events = ["pointerdown", "pointermove", "keydown", "wheel", "scroll"] as const;
    const options = { capture: true, passive: true };
    for (const event of events) window.addEventListener(event, touched, options);
    return () => {
      window.clearTimeout(timer);
      for (const event of events) window.removeEventListener(event, touched, options);
    };
  }, [enabled]);
  return enabled && idle;
}

export function CurrencyRail({
  lines,
  shown,
  playing,
  controls,
  copy,
  onShow,
  onNext,
}: {
  lines: readonly CurrencyLine[];
  shown: number;
  playing: boolean;
  controls: string;
  copy: WorkspaceCopy;
  onShow: (index: number) => void;
  onNext: () => void;
}) {
  const { lang } = useI18n();
  const track = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const element = track.current!;
    const place = () => {
      const tab = element.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!tab) return;
      setThumb({ left: tab.offsetLeft, width: tab.offsetWidth });
      // Bring it into view inside the strip, never by moving the page.
      const start = tab.offsetLeft - (element.clientWidth - tab.offsetWidth) / 2;
      if (element.scrollWidth > element.clientWidth) element.scrollTo({ left: start });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    return () => observer.disconnect();
  }, [shown, lines]);
  function step(event: KeyboardEvent) {
    const forward = lang === "en" ? "ArrowRight" : "ArrowLeft";
    const by = event.key === forward ? 1 : /^Arrow(Left|Right)$/.test(event.key) ? -1 : 0;
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? lines.length - 1
          : by
            ? (shown + by + lines.length) % lines.length
            : -1;
    if (next < 0) return;
    event.preventDefault();
    onShow(next);
    track.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  }
  return (
    <div
      className="currency-rail"
      role="tablist"
      aria-label={copy.currency}
      ref={track}
      onKeyDown={step}
    >
      <span
        className="currency-thumb"
        aria-hidden="true"
        hidden={!thumb}
        style={thumb ? ({ "--left": `${thumb.left}px`, width: thumb.width } as CSSProperties) : {}}
      >
        {playing && <span key={shown} className="currency-time" onAnimationEnd={onNext} />}
      </span>
      {lines.map((line, index) => {
        const { net, side } = netOf(line);
        const label = side === "collect" ? copy.netCollect : side === "pay" ? copy.netPay : "";
        return (
          <button
            key={line.key}
            type="button"
            role="tab"
            className="currency-tab"
            aria-selected={index === shown}
            aria-controls={controls}
            tabIndex={index === shown ? 0 : -1}
            title={line.name}
            style={{ "--at": index } as CSSProperties}
            onClick={() => onShow(index)}
          >
            <CurrencyBadge code={line.key} />
            <bdi className="currency-code">{line.label}</bdi>
            <span className="currency-net" data-side={side}>
              {label && <span className="sr-only">{label} </span>}
              <bdi dir="ltr">
                {net > 0n ? "+" : net < 0n ? "−" : ""}
                {money(net)}
              </bdi>
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function SheetToggle({
  open,
  controls,
  label,
  onToggle,
}: {
  open: boolean;
  controls: string;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="currency-toggle"
      aria-expanded={open}
      aria-controls={controls}
      title={label}
      onClick={onToggle}
    >
      <span>{label}</span>
      <ChevronDown aria-hidden="true" />
    </button>
  );
}

// A sideways swipe over the figures turns to the next currency, as in the app.
export function useSwipe(
  target: RefObject<HTMLElement | null>,
  enabled: boolean,
  turn: (by: 1 | -1) => void,
) {
  const latest = useRef(turn);
  latest.current = turn;
  useEffect(() => {
    const element = target.current;
    if (!element || !enabled) return;
    let from: { x: number; y: number; id: number } | null = null;
    let offset = 0;
    const settle = () => {
      from = null;
      offset = 0;
      element.style.removeProperty("--pull");
      delete element.dataset.pulling;
    };
    const down = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" && event.isPrimary)
        from = { x: event.clientX, y: event.clientY, id: event.pointerId };
    };
    const move = (event: PointerEvent) => {
      if (!from || event.pointerId !== from.id) return;
      offset = event.clientX - from.x;
      if (Math.abs(offset) < 8) return;
      element.dataset.pulling = "";
      element.style.setProperty(
        "--pull",
        `${Math.sign(offset) * Math.min(28, Math.abs(offset) * 0.32)}px`,
      );
    };
    const up = (event: PointerEvent) => {
      if (!from || event.pointerId !== from.id) return;
      const far = event.type === "pointerup" && Math.abs(offset) > 44;
      const forward = getComputedStyle(element).direction === "rtl" ? offset > 0 : offset < 0;
      settle();
      if (far) latest.current(forward ? 1 : -1);
    };
    element.addEventListener("pointerdown", down);
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerup", up);
    element.addEventListener("pointercancel", up);
    return () => {
      settle();
      element.removeEventListener("pointerdown", down);
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerup", up);
      element.removeEventListener("pointercancel", up);
    };
  }, [target, enabled]);
}
