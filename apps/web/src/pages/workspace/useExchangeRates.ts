import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { getWebSession, WebApiError } from "../../lib/web-auth";
import { keepRatesCopy, readRatesCopy } from "../../lib/web-copies";
import type { WebLedger } from "../../lib/web-ledger";
import {
  rateSources,
  readWebExchangeRates,
  saveWebExchangeRates,
  type ExchangeRates,
  type RateSettings,
} from "../../lib/web-rates";

// A board changes a few times a day. The server asks it, and only for kaatas
// that switched the rates on.
const FRESH_MS = 5 * 60_000;

export type ExchangeRatesState = {
  // Somebody has switched them on for this kaata.
  on: boolean;
  // Null while they are off, and until the first answer.
  rates: ExchangeRates | null;
  // The settings can also be read while they are off.
  loaded: ExchangeRates | null;
  failed: boolean;
  accept: (answer: ExchangeRates) => void;
  reload: () => void;
};

export const ExchangeRatesContext = createContext<ExchangeRatesState>({
  on: false,
  rates: null,
  loaded: null,
  failed: false,
  accept: () => {},
  reload: () => {},
});
export const useRates = () => useContext(ExchangeRatesContext);

export function useExchangeRates(
  vault: string,
  // What the ledger says about them. An older server says nothing.
  saved: WebLedger["exchange_rates"],
  settingsOpen: boolean,
  online: boolean,
): ExchangeRatesState {
  const [answer, setAnswer] = useState<{ vault: string; rates: ExchangeRates }>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [session] = useState(getWebSession);
  const loaded = answer?.vault === vault ? answer.rates : null;
  const revision = loaded?.settings.revision ?? -1;
  const source =
    !saved || saved.revision > revision ? (saved?.source ?? "off") : loaded!.settings.source;
  const on = !!saved && rateSources.some((known) => known === source);
  const wanted = !!vault && online && !!saved && (on || settingsOpen);
  const outdated = !!saved && saved.revision > revision;
  const loadedAt = useRef(0);
  const accept = useCallback(
    (rates: ExchangeRates) => {
      loadedAt.current = Date.now();
      setAnswer((old) =>
        old?.vault === vault && old.rates.settings.revision > rates.settings.revision
          ? old
          : { vault, rates },
      );
      setFailed(false);
      if (session) void keepRatesCopy(session, vault, rates).catch(() => {});
    },
    [vault, session],
  );
  // The last prices, with their own times, until the server answers.
  useEffect(() => {
    if (!vault || !session || !on) return;
    let left = false;
    void readRatesCopy(session, vault).then((rates) => {
      if (rates && !left) setAnswer((old) => (old?.vault === vault ? old : { vault, rates }));
    });
    return () => {
      left = true;
    };
  }, [vault, session, on]);
  const reload = useCallback(() => {
    loadedAt.current = 0;
    setAttempt((count) => count + 1);
  }, []);
  useEffect(() => {
    if (!wanted) return;
    if (outdated) loadedAt.current = 0;
    let request: AbortController | null = null;
    const check = () => {
      if (request || document.hidden || Date.now() - loadedAt.current < FRESH_MS) return;
      const current = (request = new AbortController());
      void readWebExchangeRates(vault, current.signal)
        .then((rates) => {
          if (!current.signal.aborted) accept(rates);
        })
        .catch(() => {
          if (!current.signal.aborted) setFailed(true);
        })
        .finally(() => {
          if (request === current) request = null;
        });
    };
    check();
    const timer = window.setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      request?.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [vault, wanted, outdated, attempt, accept]);
  const rates = on && !outdated && loaded?.settings.source !== "off" ? loaded : null;
  return useMemo(
    () => ({ on, rates, loaded, failed, accept, reload }),
    [on, rates, loaded, failed, accept, reload],
  );
}

// Saves the switch and one's own prices alike, because they are one record.
// When somebody else was faster, it asks for what they saved.
export function useSaveRates(vault: string) {
  const { accept, reload } = useRates();
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"stale" | "failed" | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function save(settings: RateSettings) {
    if (request.current) return false;
    const current = (request.current = new AbortController());
    setBusy(true);
    setError(null);
    try {
      accept(await saveWebExchangeRates(vault, settings, current.signal));
      return !current.signal.aborted;
    } catch (cause) {
      const stale = cause instanceof WebApiError && cause.status === 409;
      if (current.signal.aborted) return false;
      setError(stale ? "stale" : "failed");
      if (stale) reload();
      return false;
    } finally {
      request.current = null;
      setBusy(false);
    }
  }
  return { busy, error, save };
}
