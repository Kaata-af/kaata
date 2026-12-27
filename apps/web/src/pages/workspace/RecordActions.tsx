// The one bar for changing and deleting, wherever something was opened: Edit at
// the start, Delete at the end. The phone app has the same one, and which buttons
// there are comes from the shared rules (`recordView`), never from a page.
import { useEffect, useRef, type ReactNode } from "react";
import { isRedAction, type RecordAction, type RecordButton } from "../../lib/mobile-domain";
import { useArmedPress } from "./armed-press";
import type { TallyWords } from "./tally-words";
import { Icon, type IconName } from "./WorkspaceUI";
import "./RecordActions.css";

export type BarButton = {
  label: string;
  icon: IconName;
  onPress: () => void;
  /** Said by a screen reader instead of the word: "Edit, I gave 5,000 AFN". */
  about?: string;
  /** Red word and red bin. Only where something disappears. */
  red?: boolean;
  /** Black, for the answer that decides. */
  strong?: boolean;
  /** The sign becomes a spinner. Word and width stay. */
  busy?: boolean;
  disabled?: boolean;
};
/** Stands in the place of the last button: "Deleted". */
export type BarWord = { word: string };

export const recordIcons: Record<RecordAction, IconName> = {
  edit: "edit",
  delete: "trash",
  undo: "undo",
  askCorrect: "edit",
  askDelete: "trash",
  takeBack: "undo",
  recordCorrection: "correct",
  recordAgain: "refresh",
  goOn: "edit",
  accept: "check",
  reject: "close",
  keepOld: "close",
  useNew: "check",
  keep: "close",
  yesDelete: "trash",
  undoTransfer: "undo",
  newTransfer: "transfer",
  openBill: "bill",
  openHawala: "bill",
  openPerson: "user",
  showNew: "eye",
  showOld: "eye",
  askAgain: "refresh",
  bringBack: "undo",
  signIn: "signIn",
  close: "close",
};

/** A button that `recordView` gave, with its word, sign and color. */
export function recordBarButton(
  button: RecordButton,
  words: TallyWords,
  onPress: () => void,
  { about, busy, disabled }: { about?: string; busy?: boolean; disabled?: boolean } = {},
): BarButton {
  const { action } = button;
  const label = words.action(button);
  return {
    label,
    icon: recordIcons[action],
    onPress,
    about: about ? words.about(label, about) : undefined,
    red: isRedAction(action),
    strong: action === "accept" || action === "useNew",
    busy,
    disabled,
  };
}

const isWord = (item: BarButton | BarWord | null | undefined): item is BarWord =>
  !!item && "word" in item;

/** After a deletion Undo is the next thing to reach. The focus comes from the button
 *  that is gone, or from the question once that has closed. Somebody who went on
 *  to another place stays there. */
export function focusUndo(place: Element | null, button: HTMLElement | null | undefined) {
  const move = () => {
    const { activeElement: focused, body } = document;
    if (!focused || focused === body || place?.contains(focused))
      button?.focus({ preventScroll: true });
  };
  // Nothing outside an open question takes the focus.
  const question = [...document.querySelectorAll("dialog")].find(
    (dialog) => dialog.open && !dialog.contains(place),
  );
  if (!question) return move();
  // Its "close" event comes late, and not at all once it has left the page.
  new MutationObserver((_, watch) => {
    if (question.open) return;
    watch.disconnect();
    move();
  }).observe(question, { attributeFilter: ["open"] });
}

/** Two halves of a phone hold this many letters in one line. */
const LONG = 13;

export function RecordActions({
  start,
  end,
  className = "",
}: {
  start?: BarButton | null;
  end?: BarButton | BarWord | null;
  className?: string;
}) {
  const word = isWord(end) ? end.word : null;
  const last = isWord(end) ? null : (end ?? null);
  const first = start ?? null;
  const busy = !!first?.busy || !!last?.busy;
  // A new button in the same place is as new as the whole bar.
  const armed = useArmedPress([first?.label, last?.label, word].join("|"));
  const bar = useRef<HTMLDivElement>(null);

  // After a deletion the word is read out, and Undo is the next thing to reach.
  const lastWord = useRef(word);
  useEffect(() => {
    const before = lastWord.current;
    lastWord.current = word;
    if (word && before !== word)
      focusUndo(bar.current?.closest("li") ?? bar.current, bar.current?.querySelector("button"));
  }, [word]);

  if (!first && !last && !word) return null;

  const draw = (item: BarButton): ReactNode => (
    <button
      type="button"
      className={`workspace-button ${item.red ? "danger-quiet" : item.strong ? "primary" : ""}`}
      aria-label={item.about}
      aria-busy={item.busy || undefined}
      aria-disabled={busy || undefined}
      disabled={item.disabled && !item.busy}
      onClick={(event) => {
        if (armed.takes(event) && !busy) item.onPress();
      }}
    >
      <span className="record-label">
        {item.busy ? (
          <span className="workspace-spinner" aria-hidden="true" />
        ) : (
          <Icon name={item.icon} />
        )}
        <span>{item.label}</span>
      </span>
    </button>
  );
  return (
    <div
      ref={bar}
      className={`record-actions ${className}`.trim()}
      data-alone={!word && !(first && last) ? (first ? "start" : "end") : undefined}
      data-long={
        (first && last && Math.max(first.label.length, last.label.length) > LONG) || undefined
      }
      onPointerDown={armed.onPointerDown}
    >
      {first && draw(first)}
      {last && draw(last)}
      {word && (
        <span className="record-word" aria-hidden="true">
          {word}
        </span>
      )}
      <span className="sr-only" role="status">
        {word}
      </span>
    </div>
  );
}
