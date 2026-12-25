import { useEffect, useId, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { SelectField } from "../../components/ui/select-field";
import { useToast } from "../../components/Toast";
import { useI18n } from "../../lib/i18n";
import { getCurrencyNameForLocale, isMetal } from "../../lib/mobile-domain";
import type { WebLedger } from "../../lib/web-ledger";
import { rateSources, type ExchangeRates, type RateSource } from "../../lib/web-rates";
import { workspacePath } from "../../lib/web-routes";
import { workspaceCopy } from "./copy";
import { ratesCopy } from "./rates-copy";
import { ReportLoading } from "./ReportControls";
import { useRates, useSaveRates } from "./useExchangeRates";
import "./Rates.css";

// The switch for exchange rates. They stay off until somebody turns this on,
// and every kaata decides for itself.
export function RateSettings({ ledger, disabled }: { ledger: WebLedger; disabled: boolean }) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const r = ratesCopy[lang];
  const { loaded, failed, reload } = useRates();
  if (loaded) return <RateForm ledger={ledger} rates={loaded} disabled={disabled} />;
  return (
    <section className="settings-card">
      <div className="settings-card-body">
        <h2>{r.settings}</h2>
        {failed ? (
          <p>
            {r.loadError}{" "}
            <button type="button" className="workspace-inline-link" onClick={reload}>
              {c.retry}
            </button>
          </p>
        ) : (
          <ReportLoading label={c.loading} />
        )}
      </div>
    </section>
  );
}

function RateForm({
  ledger,
  rates,
  disabled,
}: {
  ledger: WebLedger;
  rates: ExchangeRates;
  disabled: boolean;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const r = ratesCopy[lang];
  const id = useId();
  const toast = useToast();
  const { settings, can_manage } = rates;
  const { busy, error, save } = useSaveRates(ledger.vault_id);
  // The offer of one total leads here, past the long list of currencies.
  const asked = useLocation().hash === "#rates";
  const card = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (asked) card.current?.scrollIntoView({ block: "start" });
  }, [asked]);
  const currencies = ledger.enabled_currencies.filter((code) => !isMetal(code));
  const saved = {
    revision: settings.revision,
    on: settings.source !== "off",
    source: settings.source === "off" ? ("sarai-shahzada" as RateSource) : settings.source,
    // Afghan markets price in afghanis, so that is the natural start.
    currency: settings.currency || (currencies.includes("AFN") ? "AFN" : (currencies[0] ?? "AFN")),
    total: settings.total || (asked && settings.source === "off"),
  };
  const [draft, setDraft] = useState(saved);
  if (draft.revision !== saved.revision) setDraft(saved);
  const locked = disabled || busy || !can_manage;
  const dirty =
    draft.on !== saved.on ||
    (draft.on &&
      (["source", "currency", "total"] as const).some((key) => draft[key] !== saved[key]));
  const change = (values: Partial<typeof draft>) => setDraft((old) => ({ ...old, ...values }));

  return (
    <form
      ref={card}
      className="settings-card rate-settings"
      aria-labelledby={id + "-title"}
      onSubmit={async (event) => {
        event.preventDefault();
        if (!dirty || locked) return;
        const { on, source, currency, total } = draft;
        const next = { ...settings, source: on ? source : ("off" as const), currency, total };
        if (await save(next)) toast.push(r.saved, "success");
      }}
    >
      <div className="settings-card-body">
        <label className="settings-switch">
          <span>
            <span className="vault-settings-field-title" id={id + "-title"}>
              {r.settings}
            </span>
            <small>{r.intro}</small>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="workspace-switch"
            checked={draft.on}
            disabled={locked}
            onChange={(event) => change({ on: event.target.checked })}
          />
        </label>
        {draft.on && (
          <fieldset disabled={locked}>
            <div className="rate-setting">
              <span id={id + "-source"}>{r.from}</span>
              <div className="workspace-choices" role="radiogroup" aria-labelledby={id + "-source"}>
                {rateSources.map((source) => (
                  <label key={source}>
                    <input
                      type="radio"
                      name={id + "-source"}
                      checked={draft.source === source}
                      onChange={() => change({ source })}
                    />
                    <span>
                      {r.sources[source][0]}
                      <small>{r.sources[source][1]}</small>
                    </span>
                  </label>
                ))}
              </div>
              {draft.source !== "own" && <small>{r.mixed}</small>}
            </div>
            <label className="rate-setting">
              <span>{r.priced}</span>
              <SelectField
                dir={lang === "en" ? "ltr" : "rtl"}
                value={draft.currency}
                disabled={locked}
                onValueChange={(currency) => change({ currency })}
                options={[...new Set([draft.currency, "AFN", ...currencies])].map((code) => ({
                  value: code,
                  label: `${code} · ${getCurrencyNameForLocale(code, lang)}`,
                }))}
              />
            </label>
            {(currencies.length > 1 || draft.total) && (
              <label className="settings-switch">
                <span>
                  {r.total}
                  <small>{r.totalHint.replace("{currency}", draft.currency)}</small>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  className="workspace-switch"
                  checked={draft.total}
                  onChange={(event) => change({ total: event.target.checked })}
                />
              </label>
            )}
          </fieldset>
        )}
        {!can_manage && <small>{r.managers}</small>}
        {error && (
          <p className="workspace-form-error" role="alert">
            {r[error]}
          </p>
        )}
      </div>
      <div className="settings-card-footer">
        {saved.on && (
          <Link className="workspace-inline-link rate-settings-open" to={workspacePath("rates")}>
            {r.open}
          </Link>
        )}
        <button
          type="button"
          className="workspace-button"
          disabled={locked || !dirty}
          onClick={() => setDraft(saved)}
        >
          {c.cancel}
        </button>
        <button type="submit" className="workspace-button primary" disabled={locked || !dirty}>
          {busy ? c.saving : c.save}
        </button>
      </div>
    </form>
  );
}
