import { useCallback, useEffect, useId, useMemo, useRef, useSyncExternalStore } from "react";
import { useI18n } from "../../lib/i18n";
import { readWebBrowserValue, writeWebBrowserValue } from "../../lib/web-browser-storage";
import { openWebRouteDialog } from "../../lib/web-route-dialog";
import { workspaceCopy } from "./copy";
import { Button, Icon } from "./WorkspaceUI";

export const settledListCopy = {
  en: {
    title: "Account settled",
    description:
      "Keep this account in the settled list? If you hide it, you can still find it in search.",
    keep: "Keep in settled list",
    hide: "Hide from settled list",
    show: "Show in settled list",
    failed: "Couldn’t update the settled list. Try again.",
  },
  fa: {
    title: "حساب تصفیه شد",
    description:
      "این حساب در فهرست حساب‌های تصفیه‌شده بماند؟ اگر آن را پنهان کنید، هنوز می‌توانید آن را با جستجو پیدا کنید.",
    keep: "در فهرست تصفیه‌شده‌ها بماند",
    hide: "از فهرست تصفیه‌شده‌ها پنهان شود",
    show: "در فهرست تصفیه‌شده‌ها نشان بده",
    failed: "فهرست حساب‌های تصفیه‌شده به‌روز نشد. دوباره تلاش کنید.",
  },
  ps: {
    title: "حساب تصفیه شو",
    description:
      "دا حساب د تصفیه شویو حسابونو په لېست کې پاتې شي؟ که یې پټ کړئ، په لټون کې یې لا هم موندلی شئ.",
    keep: "د تصفیه شویو حسابونو په لېست کې یې وساتئ",
    hide: "د تصفیه شویو حسابونو له لېست څخه یې پټ کړئ",
    show: "د تصفیه شویو حسابونو په لېست کې یې وښایئ",
    failed: "د تصفیه شویو حسابونو لېست تازه نه شو. بیا هڅه وکړئ.",
  },
};

const CHANGED = "kaata:settled-list-changed";

function parseHiddenSettled(raw: string | null): Set<string> {
  try {
    const ids: unknown = JSON.parse(raw ?? "null");
    if (Array.isArray(ids)) return new Set(ids.filter((id) => typeof id === "string" && id));
  } catch {
    // A damaged list preference must not block the ledger.
  }
  return new Set();
}

export function useHiddenSettledCustomers(account: string, vault: string) {
  const key = `kaata_hidden_settled:${account}:${vault}`;
  const subscribe = useCallback(
    (changed: () => void) => {
      const storage = (event: StorageEvent) => {
        if (event.key === key || event.key === null) changed();
      };
      window.addEventListener("storage", storage);
      window.addEventListener(CHANGED, changed);
      return () => {
        window.removeEventListener("storage", storage);
        window.removeEventListener(CHANGED, changed);
      };
    },
    [key],
  );
  const snapshot = useCallback(() => {
    try {
      return readWebBrowserValue(key);
    } catch {
      return null;
    }
  }, [key]);
  const raw = useSyncExternalStore(subscribe, snapshot, () => null);
  return {
    hiddenSettledIds: useMemo(() => parseHiddenSettled(raw), [raw]),
    setHidden(relationship: string, hidden: boolean) {
      const ids = parseHiddenSettled(readWebBrowserValue(key));
      if (ids.has(relationship) === hidden) return;
      if (hidden) ids.add(relationship);
      else ids.delete(relationship);
      writeWebBrowserValue(key, JSON.stringify([...ids]));
      window.dispatchEvent(new Event(CHANGED));
    },
  };
}

export function SettledListChoice({
  name,
  onChoose,
  onClose,
}: {
  name: string;
  onChoose: (hidden: boolean) => void;
  onClose: () => void;
}) {
  const { lang } = useI18n();
  const copy = settledListCopy[lang];
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => (dialog.current ? openWebRouteDialog(dialog.current) : undefined), []);
  return (
    <dialog
      ref={dialog}
      className="workspace-dialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-description`}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="workspace-dialog-heading">
        <div>
          <h2 id={`${id}-title`}>{copy.title}</h2>
          <p className="workspace-dialog-person">
            <bdi dir="auto">{name}</bdi>
          </p>
        </div>
        <Button type="button" size="icon" aria-label={workspaceCopy[lang].close} onClick={onClose}>
          <Icon name="close" />
        </Button>
      </div>
      <p className="workspace-dialog-description" id={`${id}-description`}>
        {copy.description}
      </p>
      <div className="workspace-dialog-footer flex-wrap">
        <Button type="button" className="whitespace-normal" onClick={() => onChoose(true)}>
          {copy.hide}
        </Button>
        <Button
          type="button"
          variant="brand"
          className="whitespace-normal"
          autoFocus
          onClick={() => onChoose(false)}
        >
          {copy.keep}
        </Button>
      </div>
    </dialog>
  );
}
