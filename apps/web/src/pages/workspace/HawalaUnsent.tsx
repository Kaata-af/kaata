import { useState } from "react";
import { useToast } from "../../components/Toast";
import { useI18n } from "../../lib/i18n";
import { hawalaCopy } from "../../lib/mobile-domain";
import { getWebSession } from "../../lib/web-auth";
import { heldReason, outboxItems, removeOutboxItem } from "../../lib/web-outbox";
import { workspaceCopy } from "./copy";
import { FormDialog } from "./FormDialog";
import type { JournalRow } from "./hawala-journal-model";
import { refusalText, unsentCopy } from "./unsent-copy";
import { useOutbox } from "./UnsentWork";
import { mutationError } from "./WorkspaceModal";

type Unsent = NonNullable<JournalRow["unsent"]>;

/** One that may already be on the server can only be corrected there. */
export const canReplaceUnsent = (unsent?: Unsent) => !!unsent && unsent.state !== "uncertain";

/** What a hawala that the server does not have means for the shop. */
export function UnsentHawalaNote({ unsent, repeated }: { unsent?: Unsent; repeated: boolean }) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const item = useOutbox().items.find(({ id }) => id === unsent?.id);
  const refused = unsent?.state === "refused";
  const notes: string[] = [];
  if (refused) {
    const { reason } = unsent;
    notes.push(
      refusalText(reason, lang) ?? mutationError({ code: reason }, workspaceCopy[lang]),
      t.refusedNote,
    );
  } else if (unsent) {
    const held = item && heldReason(item);
    if (held === "transfer_customer_pending") notes.push(t.customerPending);
    else if (held === "future_hlc") notes.push(t.wrongClock);
    else if (held === "vault_archived") notes.push(unsentCopy[lang].bookDeleted);
    else if (held) notes.push(unsentCopy[lang].notYet);
    notes.push(unsent.deferred ? t.deferredNote : t.unsentNote);
    if (unsent.state === "uncertain") notes.push(t.uncertainNote);
  }
  if (repeated) notes.push(t.usedTwiceNote);
  if (!notes.length) return null;
  return (
    <div className="hawala-unsent" data-problem={refused || repeated || undefined} role="status">
      {notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
    </div>
  );
}

export function RemoveHawalaDialog({
  id,
  onRemoved,
  onClose,
}: {
  /** Of the unsent work, not of the hawala. */
  id: string;
  onRemoved: () => void;
  onClose: () => void;
}) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function remove() {
    const session = getWebSession();
    if (!session) return;
    setBusy(true);
    setError("");
    try {
      await removeOutboxItem(session, id);
      // It can have been sent while the question was open.
      if (outboxItems().some((item) => item.id === id)) setError(t.stale);
      else {
        toast.push(t.removed, "success");
        onRemoved();
      }
    } catch {
      setError(t.unsaved);
    }
    setBusy(false);
  }
  return (
    <FormDialog
      title={t.removeTitle}
      submit={t.remove}
      danger
      busy={busy}
      error={error}
      onSubmit={() => void remove()}
      onClose={onClose}
    >
      <p className="workspace-dialog-description">{t.removeBody}</p>
    </FormDialog>
  );
}
