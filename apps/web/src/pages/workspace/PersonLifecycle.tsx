import { useEffect, useId, useRef, useState } from "react";
import { useToast } from "../../components/Toast";
import { useI18n } from "../../lib/i18n";
import {
  hasPendingWebWrite,
  privateWebSettlementCurrencies,
  settleWebPerson,
  type WebLedger,
  type WebPerson,
} from "../../lib/web-ledger";
import { metalUnitLabel } from "../../lib/mobile-domain";
import { getWebSession, isSameWebSession } from "../../lib/web-auth";
import { openWebRouteDialog } from "../../lib/web-route-dialog";
import { Button, Icon } from "./WorkspaceUI";
import { workspaceCopy } from "./copy";

const copy = {
  en: {
    settle: "Settle account",
    settleHelp:
      "This closes the current chapter at a zero balance. Earlier tallies stay in settled history, and new tallies start a new chapter.",
    shared: "This account is shared now. Refresh it before trying again.",
    changed: "The account changed. Refresh it before trying again.",
    notZero: "The balance is no longer zero. Review the latest tallies before settling.",
    empty: "There are no new tallies to settle.",
    failed: "We couldn’t save this change. Try again.",
    pending: "The save hasn’t been confirmed. Retry the same action to check it.",
    settledSuccess: "Account settled",
    saving: "Saving…",
    retry: "Retry save",
    cancel: "Cancel",
  },
  fa: {
    settle: "تصفیۀ حساب",
    settleHelp:
      "این فصل با بیلانس صفر بسته می‌شود. ثبت‌های قبلی در تاریخچۀ تصفیه می‌مانند و ثبت‌های تازه فصل جدید را آغاز می‌کنند.",
    shared: "این حساب حالا مشترک است. پیش از کوشش دوباره آن را تازه کنید.",
    changed: "حساب تغییر کرده است. پیش از کوشش دوباره آن را تازه کنید.",
    notZero: "بیلانس دیگر صفر نیست. پیش از تصفیه آخرین ثبت‌ها را ببینید.",
    empty: "ثبت تازه‌ای برای تصفیه وجود ندارد.",
    failed: "این تغییر ذخیره نشد. دوباره کوشش کنید.",
    pending: "ذخیره هنوز تأیید نشده است. برای بررسی همان کار را دوباره انجام دهید.",
    settledSuccess: "حساب تصفیه شد",
    saving: "در حال ذخیره…",
    retry: "کوشش دوبارۀ ذخیره",
    cancel: "انصراف",
  },
  ps: {
    settle: "حساب تصفیه کړئ",
    settleHelp:
      "دا فصل په صفر بیلانس بندېږي. پخواني ثبتونه په تصفیه شوې تاریخچه کې پاتې کېږي او نوي ثبتونه نوی فصل پیلوي.",
    shared: "دا حساب اوس ګډ دی. له بیا هڅې مخکې یې تازه کړئ.",
    changed: "حساب بدل شوی دی. له بیا هڅې مخکې یې تازه کړئ.",
    notZero: "بیلانس نور صفر نه دی. له تصفیې مخکې وروستي ثبتونه وګورئ.",
    empty: "د تصفیې لپاره نوي ثبتونه نشته.",
    failed: "دا بدلون خوندي نه شو. بیا هڅه وکړئ.",
    pending: "خوندي کول لا نه دي تایید شوي. هماغه کار بیا وکړئ څو وکتل شي.",
    settledSuccess: "حساب تصفیه شو",
    saving: "خوندي کېږي…",
    retry: "بیا د خوندي کولو هڅه وکړئ",
    cancel: "لغوه",
  },
};

/** Settling an account of its own. It stands under Details. */
export function PersonLifecycle({
  ledger,
  person,
  canSettle,
  onChanged,
  onPendingChange,
  onSettled,
}: {
  ledger: WebLedger;
  person: WebPerson;
  canSettle: boolean;
  onChanged: () => Promise<void> | void;
  onPendingChange?: (pending: boolean) => void;
  onSettled?: () => Promise<void>;
}) {
  const { lang } = useI18n();
  const c = copy[lang];
  const toast = useToast();
  const [currency, setCurrency] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingRetry, setPendingRetry] = useState(false);
  const [error, setError] = useState("");
  const working = useRef(false);
  const mounted = useRef(true);
  const scope = useRef({ vault: ledger.vault_id, person: person.relationship_id });
  scope.current = { vault: ledger.vault_id, person: person.relationship_id };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const currencies = privateWebSettlementCurrencies(ledger, person);

  function open(next: string) {
    setCurrency(next);
    setError("");
    setPendingRetry(false);
  }

  async function confirm() {
    if (!currency || working.current || (!canSettle && !pendingRetry)) return;
    const session = getWebSession();
    const target = scope.current;
    const current = () =>
      mounted.current &&
      isSameWebSession(getWebSession(), session) &&
      scope.current.vault === target.vault &&
      scope.current.person === target.person;
    if (!session) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      await settleWebPerson(ledger, person, currency);
      if (!current()) return;
      setCurrency(null);
      setPendingRetry(false);
      onPendingChange?.(hasPendingWebWrite());
      toast.push(c.settledSuccess, "success");
      await Promise.resolve()
        .then(onSettled ?? onChanged)
        .catch(() => {});
    } catch (cause) {
      if (!current()) return;
      const pending = hasPendingWebWrite();
      setPendingRetry(pending);
      // The next try is about the balance that this brings.
      if (!pending) void onChanged();
      const code = typeof cause === "object" && cause && "code" in cause ? cause.code : "";
      setError(
        pending
          ? c.pending
          : code === "person_shared_active" || code === "shared_tally_required"
            ? c.shared
            : code === "settlement_not_zero"
              ? c.notZero
              : code === "settlement_empty"
                ? c.empty
                : /^(settlement_changed|person_changed|balance_changed)$/.test(String(code))
                  ? c.changed
                  : c.failed,
      );
    } finally {
      working.current = false;
      if (current()) {
        setBusy(false);
        onPendingChange?.(hasPendingWebWrite());
      }
    }
  }

  return (
    <>
      {currencies.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {currencies.map((code) => (
            <Button
              key={code}
              type="button"
              variant="outline"
              size="sm"
              disabled={!canSettle}
              onClick={() => open(code)}
            >
              {c.settle} · {metalUnitLabel(code, lang)}
            </Button>
          ))}
        </div>
      )}
      {currency && (
        <SettleDialog
          currency={currency}
          person={person}
          busy={busy}
          enabled={canSettle || pendingRetry}
          pending={pendingRetry}
          error={error}
          onCancel={() => setCurrency(null)}
          onConfirm={() => void confirm()}
        />
      )}
    </>
  );
}

function SettleDialog({
  currency,
  person,
  busy,
  enabled,
  pending,
  error,
  onCancel,
  onConfirm,
}: {
  currency: string;
  person: WebPerson;
  busy: boolean;
  enabled: boolean;
  pending: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { lang } = useI18n();
  const c = copy[lang];
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => (dialog.current ? openWebRouteDialog(dialog.current) : undefined), []);
  const title = `${c.settle} · ${metalUnitLabel(currency, lang)}`;
  return (
    <dialog
      ref={dialog}
      className="workspace-dialog"
      aria-labelledby={`${id}-title`}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <form
        aria-busy={busy}
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && enabled) onConfirm();
        }}
      >
        <div className="workspace-dialog-heading">
          <div>
            <h2 id={`${id}-title`}>{title}</h2>
            <p className="workspace-dialog-person">
              <bdi dir="auto">{person.name}</bdi>
            </p>
          </div>
          <Button
            type="button"
            size="icon"
            aria-label={workspaceCopy[lang].close}
            disabled={busy}
            onClick={onCancel}
          >
            <Icon name="close" />
          </Button>
        </div>
        <p className="workspace-dialog-description">{c.settleHelp}</p>
        {error && (
          <p className="workspace-form-error" role="alert">
            {error}
          </p>
        )}
        <div className="workspace-dialog-footer">
          <Button type="button" disabled={busy} onClick={onCancel}>
            {c.cancel}
          </Button>
          <Button
            type="submit"
            variant="brand"
            disabled={busy || !enabled}
          >
            {busy ? c.saving : pending ? c.retry : c.settle}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
