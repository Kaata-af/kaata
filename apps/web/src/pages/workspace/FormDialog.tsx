import { useId, useLayoutEffect, useRef, type FormEvent, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import { useArmedPress } from "./armed-press";
import { workspaceCopy } from "./copy";
import { useFocusKept } from "./use-focus-kept";
import { Icon } from "./WorkspaceUI";

/** A small form over the page: a title, what it asks, and its buttons. */
export function FormDialog({
  title,
  submit,
  danger,
  busy,
  disabled,
  error,
  step,
  keep,
  noCancel,
  cancel,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  /** The button that sends the form, if it has one. */
  submit?: string;
  danger?: boolean;
  busy: boolean;
  disabled?: boolean;
  error?: string;
  /** The part that is open, in a form with several. Each starts in its first field. */
  step?: string;
  /** A stray tap or drag leaves it open, and Back has to be pressed twice. The
   * first time says this, or that nothing is saved yet. */
  keep?: string | boolean;
  /** There is nothing to cancel, or not anymore. */
  noCancel?: boolean;
  /** The word of the quiet button in a question, such as "Keep it". It gets the
   * focus, so that Enter never confirms by accident. */
  cancel?: string;
  onSubmit?: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(0);
  const quiet = useRef<HTMLButtonElement>(null);
  const armed = useArmedPress(step);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  useLayoutEffect(() => {
    shown.current = performance.now();
    const field = dialog.current?.querySelector<HTMLInputElement>("fieldset input");
    (field ?? quiet.current ?? (step ? heading.current : null))?.focus();
  }, [step]);
  useLayoutEffect(() => {
    // The buttons stay in view and would cover it.
    if (error && !busy)
      dialog.current?.querySelector(".workspace-form-error")?.scrollIntoView({ block: "nearest" });
  }, [error, busy]);
  useFocusKept(busy);
  return (
    <dialog
      ref={dialog}
      className="workspace-dialog"
      aria-labelledby={id}
      data-keep={keep ? "true" : undefined}
      data-held={typeof keep === "string" ? keep : undefined}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      // A second Back or Escape in a row closes it without asking.
      onClose={() => {
        if (dialog.current?.open) return;
        if (busy) dialog.current?.showModal();
        else onClose();
      }}
    >
      <form
        noValidate
        aria-busy={busy}
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          // One tap too many as the last step appears must not take it away.
          if (noCancel && event.timeStamp - shown.current < 500) return;
          if (!busy && !disabled) onSubmit?.();
        }}
      >
        <div className="workspace-dialog-heading">
          <h2 id={id} ref={heading} tabIndex={step ? -1 : undefined}>
            {title}
          </h2>
          <button
            type="button"
            className="workspace-icon-button"
            disabled={busy}
            aria-label={c.close}
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>
        {children}
        {error && (
          <p className="workspace-form-error" role="alert">
            {error}
          </p>
        )}
        <span className="sr-only" role="status">
          {busy && submit ? c.saving : ""}
        </span>
        {(submit || !noCancel) && (
          <div className="workspace-dialog-footer">
            {!noCancel && (
              <button
                type="button"
                ref={cancel ? quiet : undefined}
                className="workspace-button"
                disabled={busy}
                onClick={onClose}
              >
                {cancel ?? c.cancel}
              </button>
            )}
            {submit && (
              <button
                type="submit"
                className={`workspace-button ${danger ? "danger" : "primary"}`}
                disabled={busy || disabled}
                onPointerDown={armed.onPointerDown}
                // The second tap of a double tap never deletes anything.
                onClick={(event) => {
                  if (danger && !armed.takes(event)) event.preventDefault();
                }}
              >
                {busy && <span className="workspace-spinner" aria-hidden="true" />}
                {submit}
              </button>
            )}
          </div>
        )}
      </form>
    </dialog>
  );
}
