// One tally in a list, private or shared. Closed it is two quiet lines, with the
// pencil and the bin as a short way on a wide screen. A click opens it where it
// stands, and its last line holds the buttons with their words.
//
// What an opened tally says and offers comes only from `recordView`, which the
// phone app uses too. The row draws it and never decides it again.
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  balanceText,
  deletedView,
  metalUnitLabel,
  moneyOf,
  NO_FACTS,
  recordView,
  refusalOn,
  sideOf,
  tallyValue,
  type BalanceNow,
  type EntryFacts,
  type RecordAccount,
  type RecordAction,
  type RecordButton,
  type RecordEntry,
  type RecordRights,
  type RecordView,
} from "../../lib/mobile-domain";
import { EntryLeft } from "./EntryLeft";
import { eventTime, money } from "./model";
import { useArmedPress } from "./armed-press";
import {
  focusUndo,
  RecordActions,
  recordBarButton,
  recordIcons,
  type BarButton,
} from "./RecordActions";
import { PickMark } from "./SelectionPanel";
import type { TallyMark, TallyWords } from "./tally-words";
import { Icon } from "./WorkspaceUI";
import "./TallyRow.css";

/** The parts of a row that belong to its page. Keep the object the same between
 *  renders (`useMemo`), or every row is drawn again. */
export type TallyRowParts = {
  /** Instead of the plain note, for example with the link to a hawala. */
  note?: (id: string) => ReactNode;
  /** Small buttons at the end of the line, for example the files. */
  tools?: (id: string) => ReactNode;
  /** Who wrote it and who answered. Only in an opened row. */
  details?: (id: string) => ReactNode;
};

/** Selecting several. Each of these is also a plain value, so the row stays memo. */
export type TallyRowPicking = {
  /** The page is selecting. The row is closed until that ends. */
  picking?: boolean;
  pickable?: boolean;
  picked?: boolean;
  onPick?: (id: string, range: boolean) => void;
  /** From the picture of the row, with a mouse. */
  onPickStart?: (id: string) => void;
  pickLabel?: string;
};

export type TallyRowProps = TallyRowPicking & {
  /** From `privateRecord` or `sharedRecord`. */
  entry: RecordEntry;
  facts?: EntryFacts;
  rights: RecordRights;
  account: RecordAccount;
  /** The day it was settled, or null while it is open. */
  settled?: number | null;
  words: TallyWords;
  /** Instead of `recordView`, for a tally that never reached the other side. */
  view?: RecordView;
  /** It was just deleted and keeps its place. "undo" as long as that is possible,
   *  "again" for one that can only be recorded again. */
  deleted?: "undo" | "again" | "gone" | null;
  /** A message has said it for several at once, so this row doesn't read it out. */
  told?: boolean;
  /** It is with another customer now. It keeps its place as a deleted one does. */
  moved?: boolean;
  open: boolean;
  onToggle: (id: string) => void;
  /** One handler for all rows and all buttons. */
  onAction: (entry: RecordEntry, button: RecordButton) => void;
  /** The button that works at the moment. */
  busy?: RecordAction | null;
  /** Something else is open or on its way, and no button takes a press. */
  disabled?: boolean;
  /** What was left after this tally, in cents. */
  left?: number;
  /** What the account in this currency comes to now, for "Then Karim owes you ...". */
  balance?: number | null;
  /** Instead of "I gave", for example the opening balance. */
  title?: string;
  /** Dates show the time too, as in a shared account. */
  clock?: boolean;
  /** It is still in this browser. */
  unsent?: boolean;
  /** A sentence that has to stand on the row, for example about a credit limit. */
  message?: string | null;
  /** For the first rows that answer one after the other when selecting starts. */
  order?: number;
  parts?: TallyRowParts;
};

export const tallyRowId = (id: string) => `tally-${id}`;

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Brings a tally into view and puts the focus on it. For "Show the new one", and
 *  for a page that was opened for one tally. */
export function showTally(id: string) {
  const row = document.getElementById(tallyRowId(id));
  row?.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" });
  row?.querySelector<HTMLElement>(".tally-open")?.focus({ preventScroll: true });
}

/** The button that was pressed is gone. The focus stays at the tally it was about. */
export const stayAt = (id: string) =>
  requestAnimationFrame(() => {
    if (document.activeElement === document.body)
      document
        .getElementById(tallyRowId(id))
        ?.querySelector<HTMLElement>(".tally-open")
        ?.focus({ preventScroll: true });
  });

/** The list around the rows. It decides by its own width how they look. */
export function TallyList({
  children,
  hint,
  picking = false,
  className = "",
}: {
  children: ReactNode;
  /** Above the first tally of a narrow list, where the pencil and the bin are gone. */
  hint?: string;
  /** The page is selecting, as in its rows. */
  picking?: boolean;
  className?: string;
}) {
  return (
    <div className={`tally-box ${className}`.trim()} data-picking={picking || undefined}>
      {hint && (
        <p className="tally-hint" aria-hidden="true">
          <Icon name="edit" />
          {hint}
        </p>
      )}
      <ol className="tally-list">{children}</ol>
    </div>
  );
}

const own = "a, button, input, select, textarea, summary, label, audio, .tally-panel";
const shortcuts: readonly RecordAction[] = ["edit", "askCorrect", "delete", "askDelete"];

export const TallyRow = memo(function TallyRow({
  entry,
  facts = NO_FACTS,
  rights,
  account,
  settled = null,
  words,
  view: given,
  deleted = null,
  told = false,
  moved = false,
  open: opened,
  onToggle,
  onAction,
  busy = null,
  disabled = false,
  left,
  balance = null,
  title,
  clock = false,
  unsent = false,
  message,
  order,
  parts,
  picking = false,
  pickable = false,
  picked = false,
  onPick,
  onPickStart,
  pickLabel,
}: TallyRowProps) {
  const { id } = entry;
  const view = useMemo(
    () =>
      deleted
        ? deletedView(deleted === "gone" ? null : deleted)
        : (given ?? recordView(entry, facts, rights, settled, account)),
    [deleted, given, entry, facts, rights, settled, account],
  );
  // While selecting, the row is one checkbox, and buttons would be in the way.
  const open = opened && !picking;
  const gone = !!deleted || moved || !!entry.tab?.voided;
  const gave = sideOf(entry) === "gave";
  const { minor, currency } = moneyOf(entry);
  const amount = money(BigInt(minor));
  const unit = currency && metalUnitLabel(currency, words.lang);
  const what = words.value(tallyValue(entry));
  const day = words.date(entry.created_at);
  const name = words.about(what, day);

  // What stood under the amount leaves a gap when the tally is deleted, so that
  // nothing on the row moves.
  const away = !!deleted || moved;
  const hadLeft = useRef(left !== undefined);
  if (!away) hadLeft.current = left !== undefined;

  // Coming back to a page with a deleted tally is not the moment it was deleted.
  const before = useRef(!!deleted);
  if (!deleted) before.current = false;

  // Opening shows the whole row, also above the buttons at the bottom of a phone.
  const panel = useRef<HTMLDivElement>(null);
  const byHand = useRef(false);
  useLayoutEffect(() => {
    if (open && byHand.current)
      panel.current?.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" });
    byHand.current = false;
  }, [open]);
  const toggle = (event: MouseEvent) => {
    // The second click of a double click doesn't close what the first one opened.
    if (event.detail > 1) return;
    byHand.current = !opened;
    onToggle(id);
  };
  const click = (event: MouseEvent<HTMLElement>) => {
    if (picking || (event.target as Element).closest(own)) return;
    // Somebody marks the note to copy it.
    const marked = getSelection();
    if (marked && !marked.isCollapsed && event.currentTarget.contains(marked.anchorNode)) return;
    toggle(event);
  };

  // Undo takes its own button away, and so does the end of its time. The focus stays
  // on this row.
  const opener = useRef<HTMLButtonElement>(null);
  const inside = useRef(false);
  const was = useRef(deleted);
  useEffect(() => {
    const over = was.current === "undo" && deleted === "gone" && inside.current;
    if (((was.current && !deleted) || over) && document.activeElement === document.body)
      opener.current?.focus({ preventScroll: true });
    was.current = deleted;
  }, [deleted]);

  const press = (button: RecordButton) => () => onAction(entry, button);
  const bar = (button: RecordButton | null) =>
    button &&
    recordBarButton(button, words, press(button), {
      about: what,
      busy: busy === button.action,
      disabled,
    });

  const marks = pillsOf(view, entry, settled, unsent);
  const request =
    view.state === "fixTheirs" ? "fixIn" : view.state === "dropTheirs" ? "dropIn" : null;
  // A new tally that waits for my answer has its buttons on the closed row too.
  const answers = view.pills && !picking;
  // Their width stays when the row opens or is deleted, so no amount moves.
  const short = useRef<readonly RecordButton[]>([]);
  if (!away) short.current = [view.start, view.end].filter(isShortcut);
  const resting = open || away;
  // My change that the account did not take has to be heard on the closed row too.
  const lost = open || !facts.refused ? null : refusalOn(entry, facts, account.name)[0];

  return (
    <li
      id={tallyRowId(id)}
      className="tally-row"
      data-open={open || undefined}
      data-gone={gone || undefined}
      data-struck={gone || entry.tab?.status === "disputed" || undefined}
      data-off={(picking && !pickable) || undefined}
      data-pick={pickable ? id : undefined}
      data-picked={picked || undefined}
      style={order === undefined ? undefined : ({ "--pick-order": order } as CSSProperties)}
      onClick={click}
      onFocus={() => (inside.current = true)}
      onBlur={() => (inside.current = false)}
    >
      {pickable && !picking && onPickStart && (
        <button
          type="button"
          className="pick-handle"
          tabIndex={-1}
          aria-label={pickLabel ? words.about(pickLabel, name) : name}
          onClick={() => onPickStart(id)}
        />
      )}
      {pickable && picking && (
        <button
          type="button"
          className="pick-row"
          role="checkbox"
          aria-checked={picked}
          aria-label={name}
          onClick={(event) => onPick?.(id, event.shiftKey)}
        />
      )}
      <span className="tally-side pick-slot" data-side={gave ? "gave" : "received"} aria-hidden>
        <Icon name={gave ? "up" : "down"} />
        {pickable && <PickMark />}
      </span>
      <div className="tally-title">
        <strong data-plain={title ? undefined : ""}>{title ?? words.side(sideOf(entry))}</strong>
        {marks.map((mark) => (
          <span key={mark} className="tally-pill" data-status={mark}>
            {words.pill(mark)}
          </span>
        ))}
        {view.state === "deleted" && !open && (
          <Deleted
            undo={picking ? null : bar(view.start)}
            word={words.edit("deletedHere")}
            now={!!deleted && !told && !before.current}
          />
        )}
      </div>
      <div className="tally-head">
        <strong className="tally-amount" data-side={gave ? "gave" : "received"}>
          <bdi dir="ltr" data-long={amount.length > 14 || undefined}>
            {amount} <small>{unit}</small>
          </bdi>
        </strong>
        <time
          dateTime={new Date(entry.created_at).toISOString()}
          title={clock ? undefined : eventTime(entry.created_at, words.lang)}
        >
          {clock ? eventTime(entry.created_at, words.lang) : day}
        </time>
      </div>
      <div className="tally-note">
        {parts?.note ? parts.note(id) : entry.note && <p dir="auto">{entry.note}</p>}
        {request && !open && (
          <p className="tally-asks">{words.edit(request, { name: account.name })}</p>
        )}
        {lost && <p className="tally-asks">{words.text(lost)}</p>}
        {message && (
          <p className="tally-message" role="status">
            {message}
          </p>
        )}
      </div>
      <div className="tally-left">
        {away ? (
          hadLeft.current && <span aria-hidden>{"\u00a0"}</span>
        ) : (
          <EntryLeft minor={left} />
        )}
      </div>
      <div className="tally-tools" inert={picking}>
        {parts?.tools?.(id)}
        <span className="tally-short" data-resting={resting || undefined} inert={resting}>
          {short.current.map((button) => (
            <button
              key={button.action}
              type="button"
              className="workspace-icon-button"
              aria-label={words.about(words.action(button), what)}
              title={words.action(button)}
              disabled={disabled || !!busy}
              onClick={press(button)}
            >
              <Icon name={recordIcons[button.action]} />
            </button>
          ))}
        </span>
      </div>
      <button
        ref={opener}
        type="button"
        className="workspace-icon-button tally-open"
        aria-expanded={open}
        aria-label={name}
        inert={picking}
        onClick={toggle}
      >
        <Icon name="chevron" />
      </button>
      {(open || answers) && (
        <div className="tally-panel" ref={panel}>
          {open && (
            <div className="tally-says">
              {parts?.details?.(id)}
              {facts.stock.length > 0 && <p>{words.list(facts.stock.map(words.stock))}</p>}
              <Says
                view={view}
                account={account}
                balance={balance}
                currency={currency}
                words={words}
                onClose={view.close ? press(view.close) : undefined}
              />
              {view.link && (
                <button type="button" className="tally-link" onClick={press(view.link)}>
                  {words.action(view.link)}
                </button>
              )}
            </div>
          )}
          <RecordActions
            start={bar(view.start)}
            end={view.word ? { word: words.edit(view.word) } : bar(view.end)}
          />
        </div>
      )}
    </li>
  );
});

const isShortcut = (button: RecordButton | null): button is RecordButton =>
  !!button && shortcuts.includes(button.action);

/** A closed row that was deleted: Undo stands beside its name, in the height that
 *  the line has already. */
function Deleted({
  undo,
  word,
  now,
}: {
  undo: BarButton | null;
  word: string;
  /** It was deleted a moment ago, on this page. */
  now: boolean;
}) {
  const armed = useArmedPress(!!undo);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (now) focusUndo(button.current?.closest("li") ?? null, button.current);
  }, [now]);
  return (
    <>
      <span className="tally-pill" role={now ? "status" : undefined}>
        {word}
      </span>
      {undo && (
        <button
          ref={button}
          type="button"
          className="tally-link"
          aria-label={undo.about}
          disabled={undo.disabled}
          onPointerDown={armed.onPointerDown}
          onClick={(event) => {
            if (armed.takes(event) && !undo.busy) undo.onPress();
          }}
        >
          {undo.label}
        </button>
      )}
    </>
  );
}

function pillsOf(
  view: RecordView,
  entry: RecordEntry,
  settled: number | null,
  unsent: boolean,
): readonly TallyMark[] {
  if (view.state === "deleted") return [];
  const marks: TallyMark[] = [];
  if (view.pill) marks.push(view.pill);
  else if (unsent) marks.push("sending");
  // A private one from an old version that the customer did not agree with.
  if (!entry.tab && entry.disputed_at != null) marks.push("rejected");
  if (!entry.tab && settled != null) marks.push("settled");
  return marks;
}

/** What was asked for, and why something can't be done. */
function Says({
  view,
  account,
  balance,
  currency,
  words,
  onClose,
}: {
  view: RecordView;
  account: RecordAccount;
  balance: number | null;
  currency: string;
  words: TallyWords;
  /** The cross behind the first sentence, for a refusal that was read. */
  onClose?: () => void;
}) {
  const { compare, change, reasons } = view;
  const now: BalanceNow =
    change !== null && balance !== null && Number.isSafeInteger(balance + change)
      ? { minor: balance + change, currency }
      : null;
  return (
    <>
      {compare && (
        <div className="tally-change">
          <strong>{words.text(compare.title)}</strong>
          {compare.lines.map((line) => (
            <p key={line.field}>
              {/* Never read as a crossed-out number. */}
              <span className="sr-only">{words.change(line)}</span>
              <span className="tally-change-line" aria-hidden="true">
                <span>{words.edit(line.field)}</span>
                <bdi>{line.before ? words.value(line.before) : words.edit("nothing")}</bdi>
                <i>{words.lang === "en" ? "→" : "←"}</i>
                <b dir="auto">{line.after ? words.value(line.after) : words.edit("nothing")}</b>
              </span>
            </p>
          ))}
        </div>
      )}
      {reasons.map((reason, index) => {
        const said = (
          <p key={reason.key} className={reason.key === "dropIn" ? "tally-asks" : undefined}>
            {words.text(reason)}
          </p>
        );
        return index || !onClose ? (
          said
        ) : (
          <div key={reason.key} className="tally-lost">
            {said}
            <button
              type="button"
              className="workspace-icon-button"
              aria-label={words.edit("close")}
              title={words.edit("close")}
              onClick={onClose}
            >
              <Icon name="close" />
            </button>
          </div>
        );
      })}
      {now && <p>{words.text(balanceText(account.name, now.minor, now.currency))}.</p>}
    </>
  );
}
