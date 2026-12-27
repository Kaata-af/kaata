import { useState, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import { editCopy, type RecordQuestion as Question } from "../../lib/mobile-domain";
import { hasPendingWebWrite } from "../../lib/web-ledger";
import { workspaceCopy } from "./copy";
import { FormDialog } from "./FormDialog";
import type { TallyWords } from "./tally-words";
import { mutationError } from "./WorkspaceModal";
import { Notice } from "./WorkspaceUI";

// One question before something is removed or deleted.
export function ConfirmDelete({
  title,
  body,
  note,
  confirm,
  keep,
  red = true,
  disabled,
  onConfirm,
  onClose,
}: {
  title: string;
  /** One paragraph, or one for each line. */
  body: string | readonly string[];
  note?: ReactNode;
  confirm: string;
  /** The word of the quiet button. "Keep it" fits nearly every question. */
  keep?: string;
  /** Filled red. No for what can come back, or what somebody else decides. */
  red?: boolean;
  /** It can't be done here, and `note` says why. */
  disabled?: boolean;
  onConfirm: () => Promise<void>;
  onClose: (saved: boolean) => void;
}) {
  const { lang } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    setBusy(true);
    setError("");
    try {
      await onConfirm();
      onClose(true);
    } catch (cause) {
      // The page offers to check a save that was never confirmed.
      if (hasPendingWebWrite()) return onClose(false);
      setError(mutationError(cause, workspaceCopy[lang]));
      setBusy(false);
    }
  }
  return (
    <FormDialog
      title={title}
      submit={confirm}
      cancel={keep ?? editCopy[lang].keep}
      danger={red}
      busy={busy}
      disabled={disabled}
      error={error}
      onSubmit={() => void submit()}
      onClose={() => onClose(false)}
    >
      <div className="workspace-dialog-description">
        {[body].flat().map((line, index) => (
          <p key={index}>{line}</p>
        ))}
      </div>
      {note && <Notice>{note}</Notice>}
    </FormDialog>
  );
}

/**
 * The question about a tally. What to ask comes from the shared rules
 * (`deleteQuestion` and the others in `mobile-domain.ts`), and everything in it is
 * known before it opens. It keeps its words until it closes.
 */
export function RecordQuestion({
  question,
  words,
  onConfirm,
  onClose,
}: {
  question: Question;
  words: TallyWords;
  /** Gets the question as it was read, so `undo` is what the person agreed to. */
  onConfirm: (question: Question) => Promise<void>;
  onClose: (saved: boolean) => void;
}) {
  const [asked] = useState(() => ({ question, text: words.question(question) }));
  const { title, lines, confirm, keep, red } = asked.text;
  return (
    <ConfirmDelete
      title={title}
      body={lines}
      confirm={confirm}
      keep={keep}
      red={red}
      onConfirm={() => onConfirm(asked.question)}
      onClose={onClose}
    />
  );
}
