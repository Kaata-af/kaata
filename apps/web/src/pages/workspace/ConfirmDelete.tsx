import { useState, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import { hasPendingWebWrite } from "../../lib/web-ledger";
import { workspaceCopy } from "./copy";
import { FormDialog } from "./FormDialog";
import { mutationError } from "./WorkspaceModal";
import { Notice } from "./WorkspaceUI";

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
      danger
      busy={busy}
      error={error}
      onSubmit={() => void submit()}
      onClose={() => onClose(false)}
    >
      <p className="workspace-dialog-description">{body}</p>
      {note && <Notice>{note}</Notice>}
    </FormDialog>
  );
}
