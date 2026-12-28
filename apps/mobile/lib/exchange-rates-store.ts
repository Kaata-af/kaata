import { useCallback, useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { getBackendUrl } from "./api";
import {
  applyForCurrentSession,
  captureCurrentSession,
  SessionChangedError,
  type SessionSnapshot,
} from "./auth";
import { getAppMeta, setAppMeta } from "./db";
import { currencyRequestHeaders } from "./currency-sync";
import {
  getDb,
  getActiveVaultIdSyncMaybe,
  getSessionAccountIdSync,
  isLimitedVault,
  onAccountIdentityChanged,
  onLimitedAccessChanged,
} from "./db-tx";
import { exchangeRates, type ExchangeRates, type RateSettings } from "./exchange-rates";

// A board changes a few times a day. While the rates are off, the phone only
// asks now and then whether somebody switched them on, for example on the web.
const FRESH_MS = 5 * 60_000;
const OFF_MS = 60 * 60_000;
const RETRY_MS = 60_000;

export type RatesState = {
  // Somebody has switched them on for this kaata.
  on: boolean;
  // Null while they are off, and until the first answer.
  rates: ExchangeRates | null;
  // The settings can also be read while they are off.
  loaded: ExchangeRates | null;
  failed: boolean;
  // Nobody is signed in, so there is nobody to load them for.
  signedOut?: boolean;
};
const NONE: RatesState = { on: false, rates: null, loaded: null, failed: false };
// Nothing is asked in these two, so no page may wait for an answer.
const SIGNED_OUT: RatesState = { ...NONE, signedOut: true };
const NO_ACCESS: RatesState = { ...NONE, failed: true };

// One kaata is open at a time, so one answer is enough.
let current = { key: "", state: NONE, asked: 0, tried: 0 };
let opening: { key: string; run: Promise<void> } | null = null;
let asking: { key: string; run: Promise<void> } | null = null;
const listeners = new Set<() => void>();

// Exchange rates belong to a kaata on the server, so they need an account.
function scope() {
  const vault = getActiveVaultIdSyncMaybe();
  const account = getSessionAccountIdSync();
  return vault && account && !isLimitedVault(vault)
    ? { vault, account, key: `exchange_rates:${account}:${vault}` }
    : null;
}
function snapshot(): RatesState {
  const now = scope();
  if (now) return now.key === current.key ? current.state : NONE;
  return getSessionAccountIdSync() ? NO_ACCESS : SIGNED_OUT;
}

function show(key: string, loaded: ExchangeRates | null, failed: boolean, asked: number) {
  const on = !!loaded && loaded.settings.source !== "off";
  current = {
    key,
    asked,
    tried: current.key === key ? current.tried : 0,
    state: { on, rates: on ? loaded : null, loaded, failed },
  };
  for (const listener of listeners) listener();
}

// The last prices, with their own times, until the server answers.
async function open(key: string) {
  let asked = 0;
  let loaded: ExchangeRates | null = null;
  try {
    const kept = await getAppMeta(key);
    if (kept) {
      const saved = JSON.parse(kept) as { asked?: unknown; answer?: unknown };
      if (saved.answer) loaded = exchangeRates(saved.answer);
      // A clock that was set back must not keep old prices for days.
      asked = Math.min(Number(saved.asked) || 0, Date.now());
    }
  } catch {
    // Kept by another version, or not readable. The server is asked again.
  }
  if (opening?.key === key) opening = null;
  if (scope()?.key === key && current.key !== key) show(key, loaded, false, asked);
}

class RatesError extends Error {
  constructor(readonly status: number) {
    super("Exchange rates request failed");
  }
}

async function request(session: SessionSnapshot, vault: string, body?: unknown) {
  if (!session.jwt || !session.accountId) throw new RatesError(401);
  const url = `${await getBackendUrl()}/v1/vaults/${encodeURIComponent(vault)}/exchange-rates`;
  await applyForCurrentSession(session, async () => {});
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(url, {
      method: body ? "PUT" : "GET",
      headers: {
        ...await currencyRequestHeaders(await getDb(), vault),
        Authorization: `Bearer ${session.jwt}`,
        "Cache-Control": "no-store",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    if (!response.ok) throw new RatesError(response.status);
    return exchangeRates(await response.json());
  } finally {
    clearTimeout(timer);
  }
}

async function accept(session: SessionSnapshot, key: string, answer: ExchangeRates | null) {
  const shown = current.key === key ? current.state.loaded : null;
  // An answer that was on its way while someone saved is older than the save.
  if (shown && answer && shown.settings.revision > answer.settings.revision) return;
  const asked = Date.now();
  await applyForCurrentSession(session, () =>
    setAppMeta(key, JSON.stringify({ asked, answer })).catch(() => {}),
  );
  if (scope()?.key === key) show(key, answer, !answer, asked);
}

async function ask(vault: string, key: string) {
  try {
    const session = await captureCurrentSession();
    try {
      await accept(session, key, await request(session, vault));
    } catch (cause) {
      const status = cause instanceof RatesError ? cause.status : 0;
      // This member may not see them, or the server doesn't know them yet.
      if (status !== 403 && status !== 404) throw cause;
      await accept(session, key, null);
    }
  } catch (cause) {
    if (cause instanceof SessionChangedError || scope()?.key !== key) return;
    show(key, current.state.loaded, true, current.asked);
  }
}

async function check(force = false): Promise<void> {
  const now = scope();
  if (!now) return;
  if (current.key !== now.key) {
    if (opening?.key !== now.key) opening = { key: now.key, run: open(now.key) };
    await opening.run;
    if (current.key !== now.key) return;
  }
  if (asking?.key === now.key) return asking.run;
  const age = Date.now() - current.asked;
  if (!force) {
    if (AppState.currentState !== "active") return;
    if (age < (current.state.on ? FRESH_MS : OFF_MS)) return;
    if (Date.now() - current.tried < RETRY_MS) return;
  }
  current.tried = Date.now();
  const run = ask(now.vault, now.key).finally(() => {
    if (asking?.run === run) asking = null;
  });
  asking = { key: now.key, run };
  return run;
}

let stop: (() => void) | null = null;
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!stop) {
    const again = () => void check();
    const changed = () => {
      for (const one of listeners) one();
      again();
    };
    const timer = setInterval(again, 60_000);
    const state = AppState.addEventListener("change", again);
    const identity = onAccountIdentityChanged(changed);
    const access = onLimitedAccessChanged(changed);
    stop = () => {
      clearInterval(timer);
      state.remove();
      identity();
      access();
    };
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    stop?.();
    stop = null;
  };
}

export const refreshRates = () => check(true);

/** The open kaata's exchange rates. They are off until someone switches them on. */
export function useRates(): RatesState {
  const state = useSyncExternalStore(subscribe, snapshot);
  const key = scope()?.key;
  useEffect(() => {
    void check();
  }, [key]);
  return state;
}

/** Reads the settings again when a screen that changes them opens. */
export function useFreshRates(): RatesState & { reload: () => void } {
  const state = useRates();
  const reload = useCallback(() => void check(true), []);
  useEffect(reload, [reload]);
  return { ...state, reload };
}

export type RatesSaved = "saved" | "stale" | "failed";

// Saves the switch and one's own prices alike, because they are one record.
// Settings made from older ones than the saved are refused, instead of undoing
// what somebody else just chose.
export async function saveRates(settings: RateSettings): Promise<RatesSaved> {
  const now = scope();
  if (!now) return "failed";
  const { revision, source, currency, total } = settings;
  const own = Object.fromEntries(
    Object.entries(settings.own).map(([pair, { buy, sell, at }]) => [pair, { buy, sell, at }]),
  );
  try {
    const session = await captureCurrentSession();
    const saved = await request(session, now.vault, { revision, source, currency, total, own });
    if (saved.settings.revision <= revision) return "failed";
    await accept(session, now.key, saved);
    return "saved";
  } catch (cause) {
    if (!(cause instanceof RatesError) || cause.status !== 409) return "failed";
    await check(true);
    return "stale";
  }
}
