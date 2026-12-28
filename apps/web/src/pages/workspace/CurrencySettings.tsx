import { Check } from "lucide-react";
import { useRef, useState } from "react";
import { SearchField } from "./ListToolbar";
import { WorkspaceToolDialog } from "./WorkspaceToolDialog";
import { Icon } from "./WorkspaceUI";
import "./CurrencySettings.css";
import { useI18n } from "../../lib/i18n";
import { MetalMark } from "../../components/MetalMark";
import {
  CURRENCIES,
  getCurrencyNameForLocale,
  metalHint,
  metalOf,
  searchCurrencies,
} from "../../lib/mobile-domain";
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

// A metal shows its stamp and what it weighs. Nobody knows its code.
function CurrencyChoice({ code }: { code: string }) {
  const { lang } = useI18n();
  const hint = metalHint(code, lang);
  return (
    <>
      <bdi>{metalOf(code) ? <MetalMark code={code} size={24} /> : code}</bdi>
      <span>
        {getCurrencyNameForLocale(code, lang)}
        {hint && <small>{hint}</small>}
      </span>
    </>
  );
}

export function CurrencyPicker({
  value,
  onChange,
  codes,
  disabled = false,
  label,
  placeholder,
}: {
  value: string;
  onChange: (code: string) => void;
  codes?: readonly string[];
  disabled?: boolean;
  label?: string;
  // Shown while nothing is chosen.
  placeholder?: string;
}) {
  const { lang } = useI18n();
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
          {value && <bdi>{metalOf(value) ? <MetalMark code={value} size={20} /> : value}</bdi>}
          <span>{value ? getCurrencyNameForLocale(value, lang) : placeholder}</span>
          <Icon name="chevron" />
        </summary>
        <div className="workspace-currency-options">
          <SearchField label={c.search} value={query} disabled={disabled} onChange={setQuery} />
          <div className="workspace-currency-list">
            {[...choices.map((item) => item.code), ...custom].map((code) => (
              <button
                type="button"
                key={code}
                disabled={disabled}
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
                <CurrencyChoice code={code} />
                {code === value && <Check aria-hidden="true" />}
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
  hiddenCode,
  defaultCurrency,
  onChange,
  disabled = false,
}: {
  value: readonly string[];
  hiddenCode?: string;
  defaultCurrency: string;
  onChange: (codes: string[]) => void;
  disabled?: boolean;
}) {
  const { lang } = useI18n();
  const c = copy[lang];
  const [query, setQuery] = useState("");
  const [selectedOnly, setSelectedOnly] = useState(false);
  const choices = searchCurrencies(query, lang).map((item) => item.code).filter(code => code !== hiddenCode);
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
      <div className="currency-choice-filter">
        <div className="workspace-segments" role="group" aria-label={c.enabled}>
          <button type="button" aria-pressed={!selectedOnly} onClick={() => setSelectedOnly(false)}>
            {c.all}
          </button>
          <button type="button" aria-pressed={selectedOnly} onClick={() => setSelectedOnly(true)}>
            {c.selectedOnly}
          </button>
        </div>
        <SearchField label={c.search} value={query} onChange={setQuery} />
      </div>
      <div className="workspace-currency-list">
        {shown.map((code) => (
          <label key={code}>
            <input
              type="checkbox"
              checked={value.includes(code)}
              disabled={
                disabled ||
                code === defaultCurrency ||
                (!value.includes(code) && value.length >= 64)
              }
              onChange={(event) =>
                onChange(
                  event.target.checked ? [...value, code] : value.filter((item) => item !== code),
                )
              }
            />
            <CurrencyChoice code={code} />
            {code === defaultCurrency && <small>{c.currentDefault}</small>}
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty =
    defaultCurrency !== baseline.default_entry_currency ||
    enabled.length !== baseline.enabled_currencies.length ||
    enabled.some((code) => !baseline.enabled_currencies.includes(code));
  const controlsDisabled = busy || disabled;
  const hiddenCode = ledger.rial_version
    ? ["IRR", "IRT"].find(code => !ledger.enabled_currencies.includes(code))
    : undefined;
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
        if (controlsDisabled || stale || (inline && !dirty)) return;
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
            codes={hiddenCode ? CURRENCIES.map(c => c.code).filter(code => code !== hiddenCode) : undefined}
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
            hiddenCode={hiddenCode}
            value={enabled}
            defaultCurrency={defaultCurrency}
            onChange={setEnabled}
            disabled={controlsDisabled}
          />
        </fieldset>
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
          disabled={controlsDisabled || stale || (inline && !dirty)}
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
