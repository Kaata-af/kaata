import { useId, useLayoutEffect, useRef } from "react";
import { useI18n, type Lang } from "../../lib/i18n";
import { billLanguages } from "../../lib/web-bill-settings";
import { openWebRouteDialog } from "../../lib/web-route-dialog";
import { workspaceCopy } from "./copy";
import { Icon } from "./WorkspaceUI";

const names = { en: "English", fa: "دری", ps: "پښتو" };
export const billLanguageOptions = billLanguages.map((value) => ({ value, label: names[value] }));

const title = {
  en: "Choose bill language",
  fa: "زبان بیل را انتخاب کنید",
  ps: "د بل ژبه وټاکئ",
};

export function BillLanguageDialog({
  onSelect,
  onClose,
}: {
  onSelect: (language: Lang) => void;
  onClose: () => void;
}) {
  const { lang } = useI18n();
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (dialog.current) return openWebRouteDialog(dialog.current);
  }, []);
  return (
    <dialog
      ref={dialog}
      className="workspace-dialog"
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="workspace-dialog-heading">
        <h2 id={heading}>{title[lang]}</h2>
        <button
          type="button"
          className="workspace-icon-button"
          aria-label={workspaceCopy[lang].close}
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <div className="grid gap-2">
        {billLanguageOptions.map(({ value, label }) => (
          <button
            type="button"
            className="workspace-button"
            key={value}
            lang={value}
            onClick={() => onSelect(value)}
          >
            {label}
          </button>
        ))}
      </div>
    </dialog>
  );
}
