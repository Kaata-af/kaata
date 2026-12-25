import { Check, Pause, Play, type LucideIcon } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type RefObject,
} from "react";
import { useI18n } from "../lib/i18n";
import { siteCopy } from "../pages/site-copy";
import { formatMinorAmount } from "../../../mobile/lib/money";
import "./Demo.css";

/** One moment of an example, and how long it stays. */
export type Moment<S> = { show: S; ms: number };
export type Scene<S> = readonly Moment<S>[];

const calm = () =>
  typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function useInView(target: RefObject<Element | null>) {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!target.current) return;
    const observer = new IntersectionObserver(([entry]) => setSeen(entry.isIntersecting), {
      threshold: 0.25,
    });
    observer.observe(target.current);
    return () => observer.disconnect();
  }, [target]);
  return seen;
}

// Long enough to see what the example is about before it starts over.
const OPENING = 1600;

/**
 * An example that plays by itself until someone takes it over. Every scene ends
 * in a finished picture: the first one is what the built page shows, and what
 * people keep who asked their device for less motion.
 */
export function useExample<S extends object>(scenes: readonly Scene<S>[]) {
  const finished = (scene: number) => ({ scene, step: scenes[scene].length - 1, opening: false });
  const [at, setAt] = useState(() => ({ ...finished(0), opening: true }));
  const [own, setOwn] = useState<S | null>(null);
  const [playing, setPlaying] = useState(() => !calm());
  const stage = useRef<HTMLElement>(null);
  const seen = useInView(stage);
  const moments = scenes[at.scene];

  useEffect(() => {
    if (!playing || !seen) return;
    const last = at.step + 1 === moments.length;
    const next = at.opening
      ? { ...at, step: 0, opening: false }
      : last
        ? { ...at, scene: (at.scene + 1) % scenes.length, step: 0 }
        : { ...at, step: at.step + 1 };
    const timer = window.setTimeout(() => setAt(next), at.opening ? OPENING : moments[at.step].ms);
    return () => window.clearTimeout(timer);
  }, [playing, seen, at, moments, scenes]);

  // Half a number is no place to start from, so a scene is finished first.
  function settle() {
    if (!playing) return;
    setPlaying(false);
    setAt(finished(at.scene));
  }
  return {
    stage,
    scene: at.scene,
    playing,
    /** How long the scene on screen takes, while it plays. */
    run: playing && !at.opening ? moments.reduce((sum, { ms }) => sum + ms, 0) : 0,
    /** The visitor's own numbers replace the example's. */
    own: own !== null,
    show: own ?? moments[at.step].show,
    settle,
    change(change: (from: S) => S) {
      setPlaying(false);
      setAt(finished(at.scene));
      setOwn(change(own ?? moments[moments.length - 1].show));
    },
    pick(scene: number) {
      setPlaying(false);
      setOwn(null);
      setAt(finished(scene));
    },
    toggle() {
      if (playing) return settle();
      setOwn(null);
      setAt({ ...finished(at.scene), step: 0 });
      setPlaying(true);
    },
  };
}

/** "2,000" the way it is typed: 2, 20, 200, 2,000. */
export function typing(amount: number): string[] {
  const digits = String(amount);
  return Array.from(digits, (_, index) =>
    formatMinorAmount(Number(digits.slice(0, index + 1)) * 100),
  );
}

/** A sum with its currency. The sign says which way the money goes. */
export function Sum({ minor, sign = "" }: { minor: number; sign?: "" | "+" | "−" }) {
  const { lang } = useI18n();
  return (
    <>
      <bdi dir="ltr">
        {minor ? sign : ""}
        {formatMinorAmount(minor)}
      </bdi>{" "}
      <small>{siteCopy[lang].currency}</small>
    </>
  );
}

/** An amount anyone may change. The example types into it as well. */
export function AmountField({
  icon: Icon,
  label,
  value,
  invalid = false,
  describedBy,
  onStart,
  onChange,
  onDone,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  invalid?: boolean;
  describedBy?: string;
  onStart: () => void;
  onChange: (text: string) => void;
  onDone?: () => void;
}) {
  const { lang } = useI18n();
  function start({ target }: FocusEvent<HTMLInputElement>) {
    onStart();
    // The finished example may put another number here first.
    requestAnimationFrame(() => target.select());
  }
  return (
    <label className="demo-amount">
      <span>
        <Icon aria-hidden />
        {label}
      </span>
      <span className="demo-input">
        <input
          dir="ltr"
          inputMode="decimal"
          autoComplete="off"
          maxLength={14}
          value={value}
          aria-invalid={invalid}
          aria-describedby={invalid ? describedBy : undefined}
          onFocus={start}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onDone}
        />
        <small aria-hidden>{siteCopy[lang].currency}</small>
      </span>
    </label>
  );
}

/** Choose a scene, or let the example play on. */
export function DemoBar({
  label,
  names,
  scene,
  playing,
  run,
  onPick,
  onToggle,
}: {
  label: string;
  names: readonly string[];
  scene: number;
  playing: boolean;
  /** Milliseconds for the line under the scene's name, or 0 without one. */
  run: number;
  onPick: (scene: number) => void;
  onToggle: () => void;
}) {
  return (
    <div className="demo-bar">
      <div role="group" aria-label={label} className="demo-scenes">
        {names.map((name, index) => (
          <button
            key={name}
            type="button"
            aria-pressed={index === scene}
            data-running={(run > 0 && index === scene) || undefined}
            style={{ "--run": `${run}ms` } as CSSProperties}
            onClick={() => onPick(index)}
          >
            {name}
          </button>
        ))}
      </div>
      <DemoPlay playing={playing} onToggle={onToggle} />
    </div>
  );
}

export function DemoPlay({ playing, onToggle }: { playing: boolean; onToggle: () => void }) {
  const { lang } = useI18n();
  const label = playing ? siteCopy[lang].pause : siteCopy[lang].play;
  return (
    <button type="button" className="demo-play" aria-label={label} title={label} onClick={onToggle}>
      {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
    </button>
  );
}

export type SheetLine = {
  id: string;
  text: string;
  minor: number;
  sign?: "+" | "−";
  /** Written just now. Earlier lines stay in the background. */
  fresh?: boolean;
};

/** A page of a kaata, tucked in beside the paper it is written from. */
export function Sheet({
  place,
  side,
  icon: Icon,
  title,
  lines,
  clear,
  total,
  playing,
}: {
  place: "start" | "end";
  /** Green comes toward you, rose goes away. The cash book has neither. */
  side?: "collect" | "pay";
  icon: LucideIcon;
  title: string;
  lines: readonly SheetLine[];
  /** Says so when the page has no lines. */
  clear?: string;
  total: { label: string; minor: number };
  playing: boolean;
}) {
  return (
    <div className="demo-sheet" data-place={place} role="group" aria-label={title}>
      <div className="demo-page money-paper" data-side={side}>
        <p className="demo-page-title">
          <Icon aria-hidden />
          {title}
        </p>
        <ul>
          {lines.map(({ id, text, minor, sign = "", fresh }) => (
            <li key={id} data-fresh={fresh || undefined}>
              <span>{text}</span>
              <bdi dir="ltr">
                {sign}
                {formatMinorAmount(minor)}
              </bdi>
            </li>
          ))}
          {!lines.length && clear && (
            <li className="demo-clear">
              <span>
                <Check aria-hidden />
                {clear}
              </span>
            </li>
          )}
        </ul>
        <p className="demo-page-total" aria-live={playing ? "off" : "polite"}>
          <span>{total.label}</span>
          <strong key={total.minor}>
            <Sum minor={total.minor} />
          </strong>
        </p>
      </div>
    </div>
  );
}
