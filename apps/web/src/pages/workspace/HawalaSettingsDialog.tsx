import { useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ImagePlus } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import {
  hawalaCopy,
  hawalaSettings,
  hawalaSample,
  type HawalaSettings,
} from "../../lib/mobile-domain";
import { compressHawalaLogo } from "../../lib/hawala-image";
import { saveHawalaSettings } from "../../lib/web-hawala-settings";
import { WebApiError } from "../../lib/web-auth";
import { HawalaCalendarChoice } from "./HawalaDateField";
import { HawalaActions } from "./HawalaActions";
import { Icon } from "./WorkspaceUI";
import "./HawalaDialog.css";

const fields = [
  ["company", 100],
  ["phones", 100],
  ["office", 180],
  ["note", 140],
] as const;

const amountEntry = {
  en: {
    journal: "Recording defaults",
    slip: "Shared slip",
    label: "How to enter amounts",
    commission: "Amount + commission",
    sides: "Sender + recipient amounts",
    commissionHint:
      "Enter the amount and commission. Choose whether to deduct the fee or charge it separately.",
    sidesHint:
      "Kaata calculates the difference as commission. If the sender pays 15,100 and the recipient gets 15,000, the commission is 100.",
  },
  fa: {
    journal: "پیش‌فرض‌های ثبت حواله",
    slip: "رسید اشتراکی",
    label: "روش وارد کردن مبلغ",
    commission: "مبلغ + کمیشن",
    sides: "مبلغ فرستنده و گیرنده",
    commissionHint: "مبلغ حواله و کمیشن را بنویسید. کمیشن را از مبلغ کم کنید یا جداگانه بگیرید.",
    sidesHint:
      "کاتا تفاوت دو مبلغ را کمیشن حساب می‌کند. اگر فرستنده ۱۵٬۱۰۰ بدهد و گیرنده ۱۵٬۰۰۰ بگیرد، کمیشن ۱۰۰ است.",
  },
  ps: {
    journal: "د حوالې د ثبت اصلي امستنې",
    slip: "شریکېدونکی رسید",
    label: "د مبلغ لیکلو طریقه",
    commission: "مبلغ + کمېشن",
    sides: "د لېږونکي او اخیستونکي مبلغونه",
    commissionHint: "د حوالې مبلغ او کمېشن ولیکئ. کمېشن له مبلغ څخه کم کړئ یا یې جلا واخلئ.",
    sidesHint:
      "کاټه د دواړو مبلغونو توپیر د کمېشن په توګه حسابوي. که لېږونکی ۱۵٬۱۰۰ ورکړي او اخیستونکی ۱۵٬۰۰۰ واخلي، کمېشن ۱۰۰ دی.",
  },
};

export function HawalaSettingsDialog({
  vault,
  initial,
  online,
  onClose,
  onDenied,
  onUpdate,
  inline = false,
}: {
  vault: string;
  initial: HawalaSettings;
  online: boolean;
  onClose?: () => void;
  inline?: boolean;
  onDenied: () => void;
  onUpdate: (settings: HawalaSettings, saved: boolean) => void;
}) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const dialog = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const logoInput = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [draft, setDraft] = useState(initial);
  const entry = amountEntry[lang];
  const mode = draft.amount_mode ?? "commission";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty = Object.entries(draft).some(
    ([key, value]) => value !== initial[key as keyof HawalaSettings],
  );
  const preview = useMemo(() => {
    try {
      return hawalaSettings(draft, draft.calendar);
    } catch {
      return null;
    }
  }, [draft]);
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => {
      request.current?.abort();
      node?.close();
    };
  }, []);
  function change(update: Partial<HawalaSettings>) {
    setDraft((old) => ({ ...old, ...update }));
    setError("");
  }
  async function upload(file: File) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const logo = await compressHawalaLogo(file);
      if (formRef.current) change({ logo });
    } catch {
      if (formRef.current) setError(t.invalidLogo);
    } finally {
      if (formRef.current) setBusy(false);
    }
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!preview || busy || !online || request.current || (inline && !dirty)) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      const { settings, saved } = await saveHawalaSettings(vault, preview, controller.signal);
      if (controller.signal.aborted) return;
      onUpdate(settings, saved);
      setDraft(settings);
      if (!saved) setError(t.settingsStale);
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause instanceof WebApiError && [401, 403, 410].includes(cause.status)) return onDenied();
      setError(
        cause instanceof WebApiError && cause.code === "hawala_upgrade_required"
          ? t.upgrade
          : t.settingsFailed,
      );
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const form = (
    <form
      ref={formRef}
      onSubmit={save}
      className={inline ? "settings-card hawala-settings-inline" : undefined}
    >
      {!inline && (
        <div className="workspace-dialog-heading">
          <h2 id="hawala-settings-heading">{t.settings}</h2>
          <button
            type="button"
            className="workspace-icon-button"
            disabled={busy}
            aria-label={t.close}
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>
      )}
      <div className="hawala-panel-content hawala-profile">
        <fieldset disabled={busy}>
          <section className="hawala-form-section" aria-labelledby="hawala-settings-entry">
            <h3 id="hawala-settings-entry">{entry.journal}</h3>
            <div className="hawala-amount-choice">
              <span>{entry.label}</span>
              <div
                className="workspace-segments"
                role="group"
                aria-label={entry.label}
                aria-describedby="hawala-amount-hint"
              >
                {(["commission", "sides"] as const).map((amount_mode) => (
                  <button
                    type="button"
                    key={amount_mode}
                    aria-pressed={mode === amount_mode}
                    onClick={() => change({ amount_mode })}
                  >
                    {entry[amount_mode]}
                  </button>
                ))}
              </div>
              <small id="hawala-amount-hint" aria-live="polite">
                {mode === "sides" ? entry.sidesHint : entry.commissionHint}
              </small>
            </div>
            <HawalaCalendarChoice
              value={draft.calendar}
              onChange={(calendar) => change({ calendar })}
            />
          </section>
          <section className="hawala-form-section" aria-labelledby="hawala-settings-slip">
            <h3 id="hawala-settings-slip">{entry.slip}</h3>
            <div className="hawala-calendar-choice">
              <span>{t.format}</span>
              <div className="workspace-segments" role="group" aria-label={t.format}>
                {(["image", "text"] as const).map((format) => (
                  <button
                    type="button"
                    key={format}
                    aria-pressed={draft.format === format}
                    onClick={() => change({ format })}
                  >
                    {t[format]}
                  </button>
                ))}
              </div>
            </div>
            <div className="hawala-logo" role="group" aria-label={t.logo}>
              {draft.logo ? (
                <img src={draft.logo} alt={t.logo} />
              ) : (
                <ImagePlus aria-hidden="true" />
              )}
              <input
                type="file"
                hidden
                ref={logoInput}
                accept="image/png,image/jpeg"
                aria-label={t.logo}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void upload(file);
                }}
              />
              <button
                type="button"
                className="workspace-button"
                onClick={() => logoInput.current?.click()}
              >
                {t.chooseLogo}
              </button>
              {draft.logo && (
                <button
                  type="button"
                  className="workspace-button"
                  onClick={() => change({ logo: "" })}
                >
                  {t.removeLogo}
                </button>
              )}
            </div>
            {fields.map(([key, limit]) => (
              <label key={key}>
                {t[key]}
                <input
                  type="text"
                  dir={key === "phones" ? "ltr" : "auto"}
                  data-latin-digits={key === "phones" || undefined}
                  maxLength={limit}
                  autoComplete="off"
                  value={draft[key]}
                  placeholder={t.optional}
                  onChange={(e) => change({ [key]: e.target.value })}
                />
              </label>
            ))}
            <label className="hawala-inclusion">
              <span>
                {t.includeContacts}
                <small>{t.contactsHint}</small>
              </span>
              <input
                type="checkbox"
                role="switch"
                className="workspace-switch"
                checked={draft.include_contacts}
                onChange={(e) => change({ include_contacts: e.target.checked })}
              />
            </label>
          </section>
        </fieldset>
        <div className="hawala-sample">
          <h3>{t.preview}</h3>
          {preview && (
            <HawalaActions row={hawalaSample} settings={preview} fixedFormat previewOnly />
          )}
        </div>
      </div>
      <div className="hawala-panel-end">
        {(error || !preview) && (
          <p className="workspace-form-error" role="alert">
            {error || t.settingsFailed}
          </p>
        )}
        <div className={inline ? "settings-card-footer" : "workspace-dialog-footer"}>
          <button
            type="button"
            className="workspace-button"
            disabled={busy || (inline && !dirty)}
            onClick={
              inline
                ? () => {
                    setDraft(initial);
                    setError("");
                  }
                : onClose
            }
          >
            {t.cancel}
          </button>
          <button
            type="submit"
            className="workspace-button primary"
            disabled={busy || !preview || !online || (inline && !dirty)}
          >
            {t.save}
          </button>
        </div>
      </div>
    </form>
  );
  if (inline) return form;
  return (
    <dialog
      ref={dialog}
      aria-labelledby="hawala-settings-heading"
      className="workspace-dialog hawala-dialog hawala-settings-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose?.();
      }}
    >
      {form}
    </dialog>
  );
}
