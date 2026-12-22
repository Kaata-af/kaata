import { useContext, useRef, useState } from "react";
import { WorkspaceToolDialog } from "./WorkspaceToolDialog";
import { Icon } from "./WorkspaceUI";
import "./CurrencySettings.css";
import { useI18n } from "../../lib/i18n";
import {
  CURRENCIES,
  getCurrencyNameForLocale,
  isMetal,
  searchCurrencies,
} from "../../lib/mobile-domain";
import { GoldLink, WebProAccess } from "./WebPro";
import {
  getWebLedger,
  updateWebCurrencies,
  WebLedgerError,
  type WebLedger,
} from "../../lib/web-ledger";

const copy = {
  en: {
    title: "Currencies",
    search: "Search currency or country",
    default: "Default for new tallies",
    enabled: "Enabled currencies",
    hint: "Choose up to 64. Saved tallies keep their original currency.",
    limit: "Choose no more than 64 currencies.",
    save: "Save",
    saving: "Saving…",
    cancel: "Cancel",
    error: "Currencies could not be saved. Try again.",
    stale: "Currencies changed on another device. Load the latest choices before saving.",
    reload: "Load latest choices",
    none: "No currencies found",
    close: "Close",
    selected: "selected",
    all: "All currencies",
    selectedOnly: "Selected",
    currentDefault: "Default",
  },
  fa: {
    title: "واحدهای پول",
    search: "جستجوی واحد پول یا کشور",
    default: "واحد پیش‌فرض ثبت‌های جدید",
    enabled: "واحدهای فعال",
    hint: "تا ۶۴ واحد انتخاب کنید. واحد پول ثبت‌های قبلی تغییر نمی‌کند.",
    limit: "بیشتر از ۶۴ واحد انتخاب نکنید.",
    save: "ثبت",
    saving: "در حال ثبت…",
    cancel: "لغو",
    error: "واحدهای پول ثبت نشد. دوباره کوشش کنید.",
    stale: "واحدهای پول در دستگاه دیگری تغییر کرده‌اند. پیش از ثبت، گزینه‌های تازه را بار کنید.",
    reload: "بارگذاری گزینه‌های تازه",
    none: "واحد پول پیدا نشد",
    close: "بستن",
    selected: "انتخاب‌شده",
    all: "همه واحدها",
    selectedOnly: "انتخاب‌شده",
    currentDefault: "پیش‌فرض",
  },
  ps: {
    title: "د پیسو واحدونه",
    search: "د پیسو واحد یا هېواد ولټوئ",
    default: "د نویو ثبتونو اصلي واحد",
    enabled: "فعال واحدونه",
    hint: "تر ۶۴ واحدونو وټاکئ. د پخوانیو ثبتونو واحد نه بدلېږي.",
    limit: "له ۶۴ څخه ډېر واحدونه مه ټاکئ.",
    save: "ساتل",
    saving: "ساتل کېږي…",
    cancel: "لغوه",
    error: "واحدونه خوندي نه شول. بیا هڅه وکړئ.",
    stale: "واحدونه په بله وسیله بدل شوي. له ساتلو مخکې تازه ټاکنې راواخلئ.",
    reload: "تازه ټاکنې راواخلئ",
    none: "واحد ونه موندل شو",
    close: "تړل",
    selected: "ټاکل شوي",
    all: "ټول واحدونه",
    selectedOnly: "ټاکل شوي",
    currentDefault: "اصلي",
  },
};

export function CurrencyPicker({
  value,
  onChange,
  codes,
  disabled = false,
  label,
}: {
  value: string;
  onChange: (code: string) => void;
  codes?: readonly string[];
  disabled?: boolean;
  label?: string;
}) {
  const { lang, t } = useI18n();
  const gold = useContext(WebProAccess) === "active";
  const c = copy[lang];
  const [query, setQuery] = useState("");
  const details = useRef<HTMLDetailsElement>(null);
  const available = codes ? new Set(codes) : null;
  const choices = searchCurrencies(query, lang).filter(
    (item) => !available || available.has(item.code),
  );
  const custom =
    codes?.filter(
      (code) =>
        !CURRENCIES.some((item) => item.code === code) &&
        code.toLowerCase().includes(query.toLowerCase()),
    ) ?? [];
  return (
    <div className="workspace-currency-picker">
      {label && <p className="workspace-control-label">{label}</p>}
      <details
        ref={details}
        onKeyDown={(event) => {
          if (event.key === "Escape" && event.currentTarget.open) {
            event.preventDefault();
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }
        }}
      >
        <summary
          aria-disabled={disabled}
          onClick={(event) => {
            if (disabled) event.preventDefault();
          }}
        >
          <bdi>{value}</bdi>
          <span>{getCurrencyNameForLocale(value, lang)}</span>
          <Icon name="chevron" />
        </summary>
        <div className="workspace-currency-options">
          <input
            type="search"
            onKeyDown={(event) => {
              if (event.key === "Enter") event.preventDefault();
            }}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={c.search}
            placeholder={c.search}
            disabled={disabled}
          />
          <div className="workspace-currency-list">
            {[...choices.map((item) => item.code), ...custom].map((code) => (
              <button
                type="button"
                key={code}
                disabled={disabled || (!gold && isMetal(code))}
                aria-pressed={code === value}
                onClick={() => {
                  onChange(code);
                  if (details.current) {
                    details.current.open = false;
                    details.current.querySelector("summary")?.focus();
                  }
                  setQuery("");
                }}
              >
                <bdi>{code}</bdi>
                <span>{getCurrencyNameForLocale(code, lang)}</span>
                {!gold && isMetal(code) && <small>{t("pricing.pro.name")}</small>}
                {code === value && (
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="m5 12 4 4L19 6" />
                  </svg>
                )}
              </button>
            ))}
            {!choices.length && !custom.length && <p>{c.none}</p>}
          </div>
        </div>
      </details>
    </div>
  );
}

export function EnabledCurrencies({
  value,
  defaultCurrency,
  onChange,
  disabled = false,
}: {
  value: readonly string[];
  defaultCurrency: string;
  onChange: (codes: string[]) => void;
  disabled?: boolean;
}) {
  const { lang, t } = useI18n();
  const gold = useContext(WebProAccess) === "active";
  const c = copy[lang];
  const [query, setQuery] = useState("");
  const [selectedOnly, setSelectedOnly] = useState(false);
  const choices = searchCurrencies(query, lang).map((item) => item.code);
  const custom = value.filter(
    (code) =>
      !CURRENCIES.some((item) => item.code === code) &&
      code.toLowerCase().includes(query.toLowerCase()),
  );
  const shown = selectedOnly
    ? value.filter((code) => choices.includes(code) || custom.includes(code))
    : [...choices, ...custom];
  return (
    <fieldset className="workspace-enabled-currencies" disabled={disabled}>
      <legend>
        {c.enabled}{" "}
        <small>
          <bdi>{value.length}/64</bdi> {c.selected}
        </small>
      </legend>
      <p>{c.hint}</p>
      <div className="currency-choice-filter" role="group" aria-label={c.enabled}>
        <button type="button" aria-pressed={!selectedOnly} onClick={() => setSelectedOnly(false)}>
          {c.all}
        </button>
        <button type="button" aria-pressed={selectedOnly} onClick={() => setSelectedOnly(true)}>
          {c.selectedOnly}
        </button>
      </div>
      <input
        type="search"
        onKeyDown={(event) => {
          if (event.key === "Enter") event.preventDefault();
        }}
        aria-label={c.search}
        placeholder={c.search}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div className="workspace-currency-list">
        {shown.map((code) => (
          <label key={code}>
            <input
              type="checkbox"
              checked={value.includes(code)}
              disabled={
                disabled ||
                (!gold && isMetal(code) && !value.includes(code)) ||
                code === defaultCurrency ||
                (!value.includes(code) && value.length >= 64)
              }
              onChange={(event) =>
                onChange(
                  event.target.checked ? [...value, code] : value.filter((item) => item !== code),
                )
              }
            />
            <bdi>{code}</bdi>
            <span>{getCurrencyNameForLocale(code, lang)}</span>
            {code === defaultCurrency && <small>{c.currentDefault}</small>}
            {!gold && isMetal(code) && <small>{t("pricing.pro.name")}</small>}
          </label>
        ))}
        {!shown.length && <p role="status">{c.none}</p>}
      </div>
    </fieldset>
  );
}

export function CurrencySettings({
  ledger,
  onClose,
  onSaved,
  onSettled,
  inline = false,
  disabled = false,
}: {
  ledger: WebLedger;
  onClose?: () => void;
  onSaved: () => Promise<void>;
  onSettled?: () => void;
  inline?: boolean;
  disabled?: boolean;
}) {
  const { lang } = useI18n();
  const c = copy[lang];
  const [defaultCurrency, setDefaultCurrency] = useState(ledger.default_entry_currency);
  const [baseline, setBaseline] = useState(ledger);
  const [stale, setStale] = useState(false);
  const [enabled, setEnabled] = useState([...ledger.enabled_currencies]);
  const gold = useContext(WebProAccess) === "active";
  const blocked =
    !gold &&
    ((defaultCurrency !== baseline.default_entry_currency && isMetal(defaultCurrency)) ||
      enabled.some((code) => isMetal(code) && !baseline.enabled_currencies.includes(code)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty =
    defaultCurrency !== baseline.default_entry_currency ||
    enabled.length !== baseline.enabled_currencies.length ||
    enabled.some((code) => !baseline.enabled_currencies.includes(code));
  const controlsDisabled = busy || disabled;
  function reset() {
    setDefaultCurrency(baseline.default_entry_currency);
    setEnabled([...baseline.enabled_currencies]);
    setError("");
  }
  const form = (
    <form
      className={inline ? "settings-card currency-settings" : undefined}
      onSubmit={async (event) => {
        event.preventDefault();
        if (controlsDisabled || blocked || stale || (inline && !dirty)) return;
        setBusy(true);
        setError("");
        try {
          await updateWebCurrencies(baseline, {
            default_entry_currency: defaultCurrency,
            enabled_currencies: enabled,
          });
          if (inline)
            setBaseline({
              ...baseline,
              default_entry_currency: defaultCurrency,
              enabled_currencies: enabled,
            });
          await onSaved();
        } catch (reason) {
          const changed = reason instanceof WebLedgerError && reason.code === "stale_currencies";
          setStale(changed);
          setError(changed ? c.stale : c.error);
        } finally {
          onSettled?.();
          setBusy(false);
        }
      }}
    >
      <div className={inline ? "settings-card-body" : undefined}>
        <fieldset disabled={controlsDisabled}>
          <CurrencyPicker
            label={c.default}
            value={defaultCurrency}
            disabled={controlsDisabled}
            onChange={(code) => {
              if (!enabled.includes(code) && enabled.length >= 64) {
                setError(c.limit);
                return;
              }
              setDefaultCurrency(code);
              setEnabled((current) => (current.includes(code) ? current : [...current, code]));
              setError("");
            }}
          />
          <EnabledCurrencies
            value={enabled}
            defaultCurrency={defaultCurrency}
            onChange={setEnabled}
            disabled={controlsDisabled}
          />
        </fieldset>
        {blocked && <GoldLink />}
        {error && (
          <p role="alert" className="workspace-form-error">
            {error}
          </p>
        )}
        {stale && (
          <button
            type="button"
            className="workspace-inline-link"
            disabled={controlsDisabled}
            onClick={async () => {
              setBusy(true);
              try {
                const fresh = await getWebLedger(ledger.vault_id);
                setBaseline(fresh);
                setDefaultCurrency(fresh.default_entry_currency);
                setEnabled([...fresh.enabled_currencies]);
                setStale(false);
                setError("");
              } catch {
                setError(c.error);
              } finally {
                setBusy(false);
              }
            }}
          >
            {c.reload}
          </button>
        )}
      </div>
      <div className={inline ? "settings-card-footer" : "workspace-dialog-footer"}>
        <button
          type="button"
          className="workspace-button"
          disabled={controlsDisabled || (inline && (!dirty || stale))}
          onClick={inline ? reset : onClose}
        >
          {c.cancel}
        </button>
        <button
          type="submit"
          className="workspace-button primary"
          disabled={controlsDisabled || stale || blocked || (inline && !dirty)}
        >
          {busy ? c.saving : c.save}
        </button>
      </div>
    </form>
  );
  if (inline) return form;
  return (
    <WorkspaceToolDialog
      className="currency-settings"
      title={c.title}
      subject={ledger.name}
      closeLabel={c.close}
      busy={busy}
      onClose={onClose ?? reset}
    >
      {form}
    </WorkspaceToolDialog>
  );
}
