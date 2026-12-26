import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { hasPendingWebWrite } from "../../lib/web-ledger";
import { outboxItems, outboxProblem, sendOutbox } from "../../lib/web-outbox";
import { workspaceCopy } from "./copy";
import { problemText, unsentCopy, unsentWarning } from "./unsent-copy";
import { useOutbox } from "./UnsentWork";
import { Notice } from "./WorkspaceUI";

/** Asked only while something would be lost. */
export function SignOutDialog({
  least,
  busy,
  onCancel,
  onConfirm,
}: {
  /** Another tab can have more unsent work than this one shows. */
  least: number;
  busy: boolean;
  onCancel: () => void;
  /** With the amount of unsent work that may be lost. */
  onConfirm: (agreed: number) => void;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const { items } = useOutbox();
  const unsent = items.filter((item) => item.state !== "sent");
  const canSend = unsent.some((item) => item.state !== "refused");
  const count = Math.max(unsent.length, least);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState("");
  async function send() {
    setSending(true);
    setFailed("");
    await sendOutbox();
    const left = outboxItems().some(({ state }) => state === "waiting" || state === "uncertain");
    setFailed(left ? problemText(outboxProblem(), lang) : "");
    setSending(false);
  }
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  // Everything arrived while the question was open.
  const asked = useRef(unsent.length);
  useEffect(() => {
    if (asked.current && !unsent.length && !hasPendingWebWrite()) onConfirm(0);
  }, [unsent.length]);
  return (
    <dialog
      ref={dialog}
      className="workspace-dialog"
      aria-labelledby="workspace-signout-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <div className="workspace-dialog-heading">
        <h2 id="workspace-signout-title">{c.signOut}</h2>
      </div>
      <p className="workspace-dialog-description">
        {unsentWarning(count, lang) || c.signOutPending}
      </p>
      {failed && <Notice error>{failed}</Notice>}
      <div className="workspace-dialog-footer">
        <button className="workspace-button" disabled={busy} onClick={onCancel}>
          {c.cancel}
        </button>
        <button
          className="workspace-button danger"
          disabled={busy}
          onClick={() => onConfirm(count)}
        >
          {c.signOutAnyway}
        </button>
        {canSend && (
          <button
            className="workspace-button primary"
            disabled={busy || sending}
            onClick={() => void send()}
          >
            {unsentCopy[lang].sendNow}
          </button>
        )}
      </div>
    </dialog>
  );
}
