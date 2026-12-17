import { useCallback, useMemo, useRef, useState } from "react";
import { CURRENCIES, DEFAULT_CURRENCY, getCurrencyName } from "./currency";
import { MAX_ENABLED_CURRENCIES } from "./currency-settings";
import { getLocale } from "./i18n";
import { hasGold } from "./pro";
import { isMetal } from "./receipt-method";

type Selection = { currency: string; enabledCurrencies: string[] };
type Draft = Selection & { session: symbol };
const supported = new Set(CURRENCIES.map((item) => item.code));

/** Onboarding and Add a Kaata both edit a local draft. Only creating the
 * Kaata persists the saved selection, together with its owner and settings. */
export function useInitialCurrencies(canEdit: () => boolean) {
  const locale = getLocale();
  const options = useMemo(
    () => CURRENCIES.map(({ code, symbol }) => ({ code, symbol, label: getCurrencyName(code) })),
    [locale],
  );
  const [saved, setSaved] = useState<Selection>({
    currency: DEFAULT_CURRENCY,
    enabledCurrencies: [DEFAULT_CURRENCY],
  });
  const [presetCurrency, setPresetCurrency] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  // Native taps can arrive before a render. Read the latest selection on
  // every action and reject callbacks from a previous sheet presentation.
  const latest = useRef({ saved, draft, touched: false });
  const commit = useCallback((selection: Selection) => {
    latest.current.saved = selection;
    setSaved(selection);
  }, []);
  const edit = useCallback((next: Draft | null) => {
    latest.current.draft = next;
    setDraft(next);
  }, []);
  const canPreset = useCallback(() => canEdit() && !latest.current.touched, [canEdit]);
  const preset = useCallback(
    (codes: readonly string[]) => {
      if (!canPreset()) return;
      const allowed = codes.filter((code) => supported.has(code) && (!isMetal(code) || hasGold()));
      const enabledCurrencies = [...new Set(allowed)].slice(0, MAX_ENABLED_CURRENCIES);
      const currency = enabledCurrencies[0];
      if (!currency) return;
      commit({ currency, enabledCurrencies });
      setPresetCurrency(currency);
      return currency;
    },
    [canPreset, commit],
  );

  function open() {
    if (!canEdit() || latest.current.draft) return false;
    latest.current.touched = true;
    edit({ ...latest.current.saved, session: Symbol() });
    return true;
  }
  const dismissIfOpen = useCallback(() => {
    if (!canEdit() || !latest.current.draft) return false;
    edit(null);
    return true;
  }, [canEdit, edit]);
  function currentDraft() {
    const current = latest.current.draft;
    return canEdit() && current && current.session === draft?.session ? current : null;
  }
  function forCreation() {
    if (!canEdit() || latest.current.draft) return null;
    latest.current.touched = true;
    return latest.current.saved;
  }

  return {
    saved,
    presetCurrency,
    canPreset,
    preset,
    open,
    dismissIfOpen,
    forCreation,
    sheet: {
      visible: !!draft,
      options,
      selected: (draft ?? saved).enabledCurrencies,
      defaultCurrency: (draft ?? saved).currency,
      onToggle(code: string) {
        const current = currentDraft();
        if (!current || current.currency === code || !supported.has(code)) return;
        const codes = current.enabledCurrencies;
        const checked = codes.includes(code);
        if (!checked && codes.length >= MAX_ENABLED_CURRENCIES) return;
        edit({
          ...current,
          enabledCurrencies: checked ? codes.filter((item) => item !== code) : [...codes, code],
        });
      },
      onSetDefault(code: string) {
        const current = currentDraft();
        if (current?.enabledCurrencies.includes(code)) edit({ ...current, currency: code });
      },
      onSave() {
        const current = currentDraft();
        if (!current) return;
        commit({ currency: current.currency, enabledCurrencies: current.enabledCurrencies });
        edit(null);
      },
      onDismiss() {
        if (currentDraft()) edit(null);
      },
    },
  };
}
