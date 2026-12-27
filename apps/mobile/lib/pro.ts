import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { addNetworkStateListener } from "expo-network";
import * as SecureStore from "expo-secure-store";
import { applyForCurrentSession, captureCurrentSession, type SessionSnapshot } from "./auth";
import { getBackendUrl } from "./api";
import { getSessionAccountIdSync, onAccountIdentityChanged } from "./db-tx";
import { parseStatus, proExpiry, type ProStatus } from "./pro-model";

export async function proRequest(
  session: SessionSnapshot,
  path: string,
  body?: object,
  controller = new AbortController(),
) {
  if (!session.accountId || !session.jwt) throw Error("signed_out");
  const base = await getBackendUrl();
  await applyForCurrentSession(session, async () => {});
  if (controller.signal.aborted) throw Error("cancelled");
  const timer = setTimeout(() => controller.abort(), 18000);
  try {
    const response = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + session.jwt,
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    if (!response.ok) throw Error("pro_request_" + response.status);
    const data: unknown = await response.json();
    await applyForCurrentSession(session, async () => {});
    return data;
  } finally {
    clearTimeout(timer);
  }
}

type Snapshot = {
  account: string | null;
  until: number;
  ready: boolean;
  status?: ProStatus;
  unavailable?: boolean;
};
let snapshot: Snapshot = { account: null, until: 0, ready: false };
const listeners = new Set<() => void>();
let checking:
  | {
      account: string;
      interactive: boolean;
      controller: AbortController;
      result: Promise<ProStatus | null>;
    }
  | undefined;
let expiry: ReturnType<typeof setTimeout> | undefined;
let recheck: ReturnType<typeof setTimeout> | undefined;
let stop: (() => void) | undefined;
const cacheKey = (id: string) => "pro.expiry." + id;
/** Zero without a saved grant, null when its status cannot be read. */
export const savedGoldUntil = (account: string) =>
  SecureStore.getItemAsync(cacheKey(account)).then(
    (saved) => saved == null ? 0 : /^\d+$/.test(saved) && Number.isSafeInteger(Number(saved)) ? Number(saved) : null,
    () => null,
  );
function publish(next: Snapshot) {
  // Avoid rerendering the whole ledger on an unchanged background check.
  const changed = JSON.stringify(snapshot) !== JSON.stringify(next);
  if (!changed) next = snapshot;
  if (snapshot.account !== next.account || next.until > Date.now()) clearTimeout(recheck);
  if (
    snapshot.account === next.account &&
    snapshot.until > Date.now() &&
    next.status?.status === "trial"
  ) {
    // A manual grant can be revoked and replaced in two separate operations.
    // Remove access immediately and catch the replacement without restarting.
    recheck = setTimeout(() => {
      if (AppState.currentState === "active" && listeners.size && snapshot.account === next.account)
        void refreshPro();
    }, 10_000);
  }
  snapshot = next;
  clearTimeout(expiry);
  if (next.until > Date.now()) {
    expiry = setTimeout(
      () => {
        if (snapshot !== next) return;
        if (next.until > Date.now()) {
          publish(next);
          return;
        }
        publish({ ...next, until: 0, ready: false, status: undefined });
        if (AppState.currentState === "active") void refreshPro();
      },
      Math.min(2_000_000_000, next.until - Date.now() + 10),
    );
  }
  if (changed) for (const cb of listeners) cb();
}

function cancelCheck() {
  checking?.controller.abort();
  checking = undefined;
}

// Automatic refreshes share a request. A check from the membership screen
// must read a fresh status, including when returning from a payment.
export function refreshPro(expected?: SessionSnapshot): Promise<ProStatus | null> {
  const account = getSessionAccountIdSync();
  if (expected && expected.accountId !== account) return Promise.resolve(null);
  if (!expected && checking && checking.account === account) return checking.result;
  cancelCheck();
  if (!account) {
    publish({ account: null, ready: true, until: 0 });
    return Promise.resolve(null);
  }
  if (snapshot.account !== account) publish({ account, ready: false, until: 0 });
  const controller = new AbortController();
  const result = Promise.resolve()
    .then(() => readStatus(account, controller, expected))
    .finally(() => {
      if (checking?.controller === controller) checking = undefined;
    });
  checking = { account, interactive: !!expected, controller, result };
  return result;
}

// Only the server can grant membership. Keep an account-scoped expiry for
// offline display. A late response must never light up a different profile.
async function readStatus(
  account: string,
  controller: AbortController,
  expected?: SessionSnapshot,
) {
  const current = () =>
    checking?.controller === controller && account === getSessionAccountIdSync();
  if (!current()) return null;
  if (!snapshot.ready) {
    // Resolve the saved expiry even when the network fails immediately.
    // Never treat an expired grant as eligible for offline access.
    const until = await savedGoldUntil(account);
    if (!current()) return null;
    if (until !== null && until > Date.now()) publish({ account, until, ready: true });
  }
  try {
    const session = expected ?? (await captureCurrentSession());
    if (!current() || session.accountId !== account) return null;
    const data = await proRequest(session, "/v1/web-pro", undefined, controller);
    const status = parseStatus(data);
    if (!current()) return null;
    const validUntil = proExpiry(status);
    const until = validUntil > Date.now() ? validUntil : 0;
    await applyForCurrentSession(session, async () => {
      if (!current()) return;
      const save = !snapshot.ready || snapshot.until !== until;
      publish({ account, status, ready: true, until });
      if (save) await SecureStore.setItemAsync(cacheKey(account), String(until)).catch(() => {});
    });
    return current() ? status : null;
  } catch {
    if (current()) publish({ ...snapshot, account, ready: true, unavailable: true });
    return null;
  }
}
function subscribe(cb: () => void) {
  listeners.add(cb);
  if (!stop) {
    const unbind = onAccountIdentityChanged(() => void refreshPro());
    // A suspended or disconnected automatic read may predate a grant.
    // A foreground event must never cancel an explicit membership check.
    const resume = () => {
      if (!listeners.size || checking?.interactive) return;
      cancelCheck();
      void refreshPro();
    };
    const wake = AppState.addEventListener("change", (state) => {
      if (state === "active") resume();
    });
    let offline = false;
    const network = addNetworkStateListener((state) => {
      const reachable = state.isInternetReachable ?? state.isConnected;
      if (reachable === undefined) return;
      if (reachable && (offline || snapshot.unavailable) && AppState.currentState === "active")
        resume();
      offline = !reachable;
    });
    const timer = setInterval(() => {
      if (AppState.currentState === "active" && getSessionAccountIdSync()) void refreshPro();
    }, 60_000);
    stop = () => {
      unbind();
      wake.remove();
      network.remove();
      clearInterval(timer);
      clearTimeout(expiry);
      clearTimeout(recheck);
      cancelCheck();
    };
    void refreshPro();
  }
  return () => {
    listeners.delete(cb);
    if (!listeners.size) {
      stop?.();
      stop = undefined;
    }
  };
}
// Recheck at the point of a write, including delayed callbacks from a
// confirmation sheet opened under an earlier account or membership.
export function hasGold() {
  const id = getSessionAccountIdSync();
  return !!id && snapshot.account === id && snapshot.until > Date.now();
}

export function usePro() {
  const state = useSyncExternalStore(subscribe, () => snapshot);
  const id = getSessionAccountIdSync();
  const matched = !!id && id === state.account;
  const active = matched && state.until > Date.now();
  return {
    account: id,
    active,
    ready: !id || (matched && state.ready),
    until: matched ? state.until : 0,
    status: matched ? state.status : undefined,
    unavailable: matched && state.unavailable,
  };
}
