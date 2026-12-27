import { useEffect, useState } from "react";
import { useToast } from "../../components/Toast";
import { useI18n } from "../../lib/i18n";
import { hawalaCopy } from "../../lib/mobile-domain";
import { getWebSession } from "../../lib/web-auth";
import { holdOutboxItem, heldReason, outboxItems, removeOutboxItem } from "../../lib/web-outbox";
import { workspaceCopy } from "./copy";
import { QuestionFrame } from "./QuestionStep";
import { useTallyWords } from "./tally-words";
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

export function RemoveHawalaStep({
  current,
  busy,
  setBusy,
  id,
  onRemoved,
  onClose,
}: {
  current?: Unsent;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  /** Of the unsent work, not of the hawala. */
  id: string;
  onRemoved: () => void;
  onClose: () => void;
}) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const toast = useToast();
  const words = useTallyWords();
  const stale = current?.id !== id || !canReplaceUnsent(current);
  useEffect(() => holdOutboxItem(id), [id]);
  const [error, setError] = useState("");
  async function remove() {
    const session = getWebSession();
    if (!session || busy || stale || !outboxItems().some((item) =>
      item.id === id && item.op.action === "hawala" &&
      (item.state === "waiting" || item.state === "refused"))) return setError(t.stale);
    setBusy(true);
    setError("");
    try {
      await removeOutboxItem(session, id);
      // It can have been sent while the question was open.
      if (outboxItems().some((item) => item.id === id)) setError(t.stale);
      else {
        toast.push(words.edit("hawalaDeleted"), "success");
        onRemoved();
      }
    } catch {
      setError(t.unsaved);
    }
    setBusy(false);
  }
  return (
    <QuestionFrame
      titleId="hawala-title"
      title={words.edit("askDeleteHawala")}
      lines={[words.edit("hawalaNeverSent"), words.edit("cantUndo")]}
      confirm={words.edit("delete")}
      keep={words.edit("keep")}
      red
      disabled={stale}
      busy={busy}
      error={stale ? t.stale : error}
      onConfirm={() => void remove()}
      onKeep={onClose}
    />
  );
}
