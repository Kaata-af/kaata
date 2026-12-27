import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { RecordQuestion } from "../../lib/mobile-domain";
import { useArmedPress } from "./armed-press";
import type { TallyWords } from "./tally-words";
import { useFocusKept } from "./use-focus-kept";

type Frame = {
  titleId?: string;
  busy?: boolean;
  disabled?: boolean;
  error?: string;
  onKeep: () => void;
};

/**
 * The question in a dialog that is already open. A dialog never opens over a
 * dialog: this takes the place of the form's content, and "Keep it" brings the
 * form back as it was. Leave the form mounted but `hidden`, so that nothing that
 * was typed is lost, and point the dialog's `aria-labelledby` at `titleId`. The
 * dialog's own `onCancel` (Back on a phone) calls `onKeep` while this is shown.
 */
export function QuestionStep({
  question,
  words,
  onConfirm,
  ...frame
}: Frame & {
  question: RecordQuestion;
  words: TallyWords;
  onConfirm: (question: RecordQuestion) => void;
}) {
  const [asked] = useState(() => ({ question, text: words.question(question) }));
  return <QuestionFrame {...asked.text} {...frame} onConfirm={() => onConfirm(asked.question)} />;
}

/** The same with its words given, for a question that is not about one tally. */
export function QuestionFrame({
  title,
  lines,
  confirm,
  keep,
  red,
  titleId,
  busy = false,
  error = "",
  note,
  disabled = false,
  onKeep,
  onConfirm,
}: Frame & {
  title: string;
  lines: readonly string[];
  confirm: string;
  keep: string;
  /** Filled red. No for what can come back. */
  red: boolean;
  /** Below the sentences, for example the way to Gold. */
  note?: ReactNode;
  /** It can't be done here, and `note` says why. */
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const armed = useArmedPress(null);
  const quiet = useRef<HTMLButtonElement>(null);
  // Enter never confirms by accident, and a screen reader starts at the title.
  useLayoutEffect(() => quiet.current?.focus(), []);
  useFocusKept(busy);
  return (
    <div
      className="workspace-question"
      role="group"
      aria-labelledby={titleId}
      aria-busy={busy}
      onKeyDown={(event) => {
        // Escape goes one step back. The dialog itself stays open.
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        if (!busy) onKeep();
      }}
    >
      <div className="workspace-dialog-heading">
        <h2 id={titleId}>{title}</h2>
      </div>
      <div className="workspace-dialog-description">
        {lines.map((line, index) => (
          <p key={index}>{line}</p>
        ))}
      </div>
      {note}
      {error && (
        <p className="workspace-form-error" role="alert">
          {error}
        </p>
      )}
      <div className="workspace-dialog-footer">
        <button
          ref={quiet}
          type="button"
          className="workspace-button"
          disabled={busy}
          onClick={onKeep}
        >
          {keep}
        </button>
        <button
          type="button"
          className={`workspace-button ${red ? "danger" : "primary"}`}
          disabled={busy || disabled}
          onPointerDown={armed.onPointerDown}
          onClick={(event) => {
            if (armed.takes(event)) onConfirm();
          }}
        >
          {busy && <span className="workspace-spinner" aria-hidden="true" />}
          {confirm}
        </button>
      </div>
    </div>
  );
}
