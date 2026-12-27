// One line of the books: a transaction, a line of the cash book, a change of the
// stock. A click opens it where it stands. What it opens to says where the line came
// from and why it can't be changed, and its last line is the one bar, as in a tally.
import { useEffect, useLayoutEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { RecordActions, type BarButton } from "./RecordActions";
import { Icon } from "./WorkspaceUI";
import "./TallyRow.css";
import "./BookLine.css";

const own = "a, button, input, select, textarea, summary, label, audio, .tally-panel";
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export const bookLineId = (id: string) => "line-" + id;

/** Call it before a line leaves the list: the next one gets the focus that the line
 *  or its question had. Somebody who went on to another place stays there. */
export function keepFocusNear(id: string) {
  const line = document.getElementById(bookLineId(id));
  const lines = [...(line?.parentElement?.querySelectorAll<HTMLElement>(".book-line") ?? [])];
  const at = line ? lines.indexOf(line) : -1;
  const next = lines[at + 1] ?? lines[at - 1];
  if (at < 0 || !next) return;
  // Until then the question has closed and the line is gone.
  setTimeout(() => {
    if (document.activeElement === document.body)
      next.querySelector<HTMLElement>(".tally-open")?.focus({ preventScroll: true });
  }, 50);
}

/** What an opened line says, and its buttons. */
export type LinePanel = {
  says?: readonly (string | null | undefined | false)[];
  /** Above the sentences, for example "Was it cash?". */
  more?: ReactNode;
  start?: BarButton | null;
  end?: BarButton | null;
};

export function BookLine({
  id,
  label,
  open,
  arrive,
  onToggle,
  panel,
  className = "",
  children,
  ...data
}: {
  /** Of what the line shows. */
  id: string;
  /** What a screen reader says on the arrow: "Sale 500 AFN, 3 March". */
  label: string;
  open: boolean;
  /** Somebody came here for this line, for example with "Open bill". */
  arrive?: boolean;
  onToggle: () => void;
  /** Read only while it is open, so a long list stays light. */
  panel: () => LinePanel;
  className?: string;
  children: ReactNode;
  "data-cash"?: string | boolean;
  "data-undone"?: boolean;
}) {
  const place = useRef<HTMLDivElement>(null);
  const byHand = useRef(false);
  // Opening shows the whole line, also above the buttons at the bottom of a phone.
  useLayoutEffect(() => {
    if (open && byHand.current)
      place.current?.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" });
    byHand.current = false;
  }, [open]);
  const arrow = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!arrive) return;
    arrow.current?.closest("li")?.scrollIntoView({ block: "nearest" });
    arrow.current?.focus({ preventScroll: true });
  }, [arrive]);
  const toggle = (event: MouseEvent) => {
    // The second click of a double click doesn't close what the first one opened.
    if (event.detail > 1) return;
    byHand.current = !open;
    onToggle();
  };
  const click = (event: MouseEvent<HTMLElement>) => {
    if ((event.target as Element).closest(own)) return;
    // Somebody marks the note to copy it.
    const marked = getSelection();
    if (marked && !marked.isCollapsed && event.currentTarget.contains(marked.anchorNode)) return;
    toggle(event);
  };
  const { says = [], more, start, end } = open ? panel() : ({} as LinePanel);
  const lines = says.filter((line): line is string => !!line);
  return (
    <li
      {...data}
      id={bookLineId(id)}
      className={`book-line ${className}`.trim()}
      data-open={open || undefined}
      onClick={click}
    >
      {children}
      <button
        ref={arrow}
        type="button"
        className="workspace-icon-button tally-open"
        aria-expanded={open}
        aria-label={label}
        onClick={toggle}
      >
        <Icon name="chevron" />
      </button>
      {open && (
        <div className="tally-panel" ref={place}>
          {(more || lines.length > 0) && (
            <div className="tally-says">
              {more}
              {lines.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          )}
          <RecordActions start={start} end={end} />
        </div>
      )}
    </li>
  );
}

/** The pencil and the bin at the end of a wide line. They step aside while the line
 *  is open, because the bar has them with their words, and keep their width. */
export function LineShortcuts({
  open,
  about,
  items,
}: {
  open: boolean;
  /** Which line it is, for a screen reader. */
  about: string;
  items: readonly BarButton[];
}) {
  return (
    <span className="tally-short" data-resting={open || undefined} inert={open}>
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          className="workspace-icon-button"
          title={item.label}
          aria-label={`${item.label} · ${about}`}
          disabled={item.disabled}
          onClick={item.onPress}
        >
          <Icon name={item.icon} />
        </button>
      ))}
    </span>
  );
}
