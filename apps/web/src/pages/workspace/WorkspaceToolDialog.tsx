import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import { openWebRouteDialog } from "../../lib/web-route-dialog";
import { Icon } from "./WorkspaceUI";
import "./WorkspaceToolDialog.css";

type Props = {
  title: string;
  subject: string;
  closeLabel: string;
  busy?: boolean;
  onClose: () => void;
  className: string;
  children: ReactNode;
};

export function WorkspaceToolDialog({
  title,
  subject,
  closeLabel,
  busy,
  onClose,
  className,
  children,
}: Props) {
  const { lang } = useI18n();
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (dialog.current) return openWebRouteDialog(dialog.current);
  }, []);
  return (
    <dialog
      ref={dialog}
      className={`workspace-dialog workspace-tool-dialog ${className}`}
      dir={lang === "en" ? "ltr" : "rtl"}
      aria-labelledby={heading}
      aria-describedby={heading + "-subject"}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <header className="workspace-dialog-heading">
        <div>
          <h2 id={heading}>{title}</h2>
          <p id={heading + "-subject"} title={subject}>
            <bdi>{subject}</bdi>
          </p>
        </div>
        <button
          type="button"
          className="workspace-icon-button"
          aria-label={closeLabel}
          disabled={busy}
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </header>
      {children}
    </dialog>
  );
}
