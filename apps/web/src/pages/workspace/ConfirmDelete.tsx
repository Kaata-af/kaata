import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import { hasPendingWebWrite } from "../../lib/web-ledger";
import { workspaceCopy } from "./copy";
import { mutationError } from "./WorkspaceModal";
import { Icon, Notice } from "./WorkspaceUI";

// One question before something is removed or deleted.
export function ConfirmDelete({
  title,
  body,
  note,
  confirm,
  onConfirm,
  onClose,
}: {
  title: string;
  body: string;
  note?: ReactNode;
  confirm: string;
  onConfirm: () => Promise<void>;
  onClose: (saved: boolean) => void;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onConfirm();
      onClose(true);
    } catch (cause) {
      // The page offers to check a save that was never confirmed.
      if (hasPendingWebWrite()) return onClose(false);
      setError(mutationError(cause, c));
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="workspace-dialog"
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose(false);
      }}
    >
      <form onSubmit={(event) => void submit(event)}>
        <div className="workspace-dialog-heading">
          <h2 id={id}>{title}</h2>
          <button
            type="button"
            className="workspace-icon-button"
            disabled={busy}
            aria-label={c.close}
            onClick={() => onClose(false)}
          >
            <Icon name="close" />
          </button>
        </div>
        <p className="workspace-dialog-description">{body}</p>
        {note && <Notice>{note}</Notice>}
        {error && (
          <p className="workspace-form-error" role="alert">
            {error}
          </p>
        )}
        <div className="workspace-dialog-footer">
          <button
            type="button"
            className="workspace-button"
            disabled={busy}
            onClick={() => onClose(false)}
          >
            {c.cancel}
          </button>
          <button type="submit" className="workspace-button danger" disabled={busy}>
            {busy ? c.saving : confirm}
          </button>
        </div>
      </form>
    </dialog>
  );
}
