import { CircleCheck, X } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import { metalUnitLabel } from "../../lib/mobile-domain";
import { hasPendingWebWrite } from "../../lib/web-ledger";
import { workspaceCopy } from "./copy";
import { money } from "./model";
import { RollingNumber } from "./RollingNumber";
import { selectionCopy } from "./selection-copy";
import type { Selection } from "./use-selection";
import { mutationError } from "./WorkspaceModal";
import { Icon, Notice } from "./WorkspaceUI";
import "./SelectionPanel.css";

type SelectionTotal = {
  currency: string;
  incoming: bigint;
  outgoing: bigint;
  net: bigint;
};

export function SelectButton({
  selection,
  className = "",
  compact = false,
}: {
  selection: Selection;
  className?: string;
  compact?: boolean;
}) {
  const t = selectionCopy[useI18n().lang];
  return (
    <button
      type="button"
      className={`workspace-button ${compact ? "icon-only" : ""} ${className}`}
      aria-label={compact ? t.select : undefined}
      title={t.select}
      aria-pressed={selection.active}
      data-dock-focus=""
      onClick={() => (selection.active ? selection.stop() : selection.start())}
    >
      <CircleCheck aria-hidden="true" />
      {!compact && <span className="workspace-button-text">{t.select}</span>}
    </button>
  );
}

// The tick that turns a row's picture into a checkbox.
export function PickMark() {
  return (
    <span className="pick-mark" aria-hidden="true">
      <svg viewBox="0 0 24 24">
        <path pathLength="1" d="m6 12.5 4 4 8-9" />
      </svg>
    </span>
  );
}

export function SelectionPanel({
  selection,
  totals,
  labels,
  action,
}: {
  selection: Selection;
  totals: readonly SelectionTotal[];
  labels: { incoming: string; outgoing: string };
  action?: ReactNode;
}) {
  const { lang } = useI18n();
  const t = selectionCopy[lang];
  const c = workspaceCopy[lang];
  const count = selection.ids.size;
  const [before, after] = t.count.split("{count}");
  const sum = (amount: bigint, side?: "collect" | "pay", arrow = false) => (
    <td data-side={amount ? side : undefined}>
      {arrow && side && (
        <>
          <span className="sr-only">{side === "collect" ? c.netCollect : c.netPay} </span>
          <Icon name={side === "collect" ? "down" : "up"} />
        </>
      )}
      <bdi dir="ltr">
        <RollingNumber value={money(amount)} />
      </bdi>
    </td>
  );
  return (
    <section className="pick-panel" aria-label={t.select}>
      <button
        type="button"
        className="workspace-button icon-only pick-done"
        aria-label={t.done}
        title={t.done}
        data-dock-focus=""
        onClick={selection.stop}
      >
        <X aria-hidden="true" />
      </button>
      <p className="pick-count" role="status">
        <span>
          {before}
          <RollingNumber value={String(count)} />
          {after}
        </span>
        {!count && <small>{t.empty}</small>}
      </p>
      <button
        type="button"
        className="workspace-button pick-all"
        disabled={!selection.some}
        onClick={selection.toggleAll}
      >
        {selection.all ? t.none : t.all}
      </button>
      {count > 0 && totals.length > 0 && (
        <div className="pick-totals">
          <table>
            <thead>
              <tr>
                <th scope="col">
                  <span className="sr-only">{c.currency}</span>
                </th>
                <th scope="col" data-side="collect">
                  <Icon name="down" />
                  {labels.incoming}
                </th>
                <th scope="col" data-side="pay">
                  <Icon name="up" />
                  {labels.outgoing}
                </th>
                <th scope="col">{c.netBalance}</th>
              </tr>
            </thead>
            <tbody>
              {totals.map(({ currency, incoming, outgoing, net }) => (
                <tr key={currency}>
                  <th scope="row">
                    <bdi>{metalUnitLabel(currency)}</bdi>
                  </th>
                  {sum(incoming, "collect")}
                  {sum(outgoing, "pay")}
                  {sum(net, net < 0n ? "pay" : net > 0n ? "collect" : undefined, true)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {count > 0 && action && <div className="pick-actions">{action}</div>}
    </section>
  );
}

// One question before a selection is removed or deleted.
export function SelectionConfirm({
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
