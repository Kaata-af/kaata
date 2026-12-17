import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import * as SecureStore from "expo-secure-store";
import { applyForCurrentSession, captureCurrentSession, type SessionSnapshot } from "./auth";
import { getBackendUrl } from "./api";
import { getSessionAccountIdSync, onAccountIdentityChanged } from "./db-tx";
import { parseStatus, proExpiry, type ProStatus } from "./pro-model";

export async function proRequest(session: SessionSnapshot, path: string, body?: object) {
  if (!session.accountId || !session.jwt) throw Error("signed_out");
  const base = await getBackendUrl();
  await applyForCurrentSession(session, async () => {});
  const controller = new AbortController();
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
let generation = 0;
let interactiveCheck: number | undefined;
let expiry: ReturnType<typeof setTimeout> | undefined;
let stop: (() => void) | undefined;
const cacheKey = (id: string) => "pro.expiry." + id;
function publish(next: Snapshot) {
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
        void refreshPro();
      },
      Math.min(2_000_000_000, next.until - Date.now() + 10),
    );
  }
  for (const cb of listeners) cb();
}

// Only the server can grant membership. Keep an account-scoped expiry for
// offline display. A late response must never light up a different profile.
export async function refreshPro(expected?: SessionSnapshot): Promise<ProStatus | null> {
  const account = getSessionAccountIdSync();
  if (expected && expected.accountId !== account) return null;
  const turn = ++generation;
  if (expected) interactiveCheck = turn;
  const current = () => turn === generation && account === getSessionAccountIdSync();
  if (!account) {
    publish({ account: null, ready: true, until: 0 });
    return null;
  }
  if (snapshot.account !== account) publish({ account, ready: false, until: 0 });
  if (!snapshot.ready) {
    // Resolve the saved expiry even when the network fails immediately.
    // Otherwise a cold start in airplane mode could show a cached ad first.
    const until = Number(await SecureStore.getItemAsync(cacheKey(account)).catch(() => null));
    if (!current()) return null;
    if (Number.isFinite(until) && until > Date.now()) publish({ account, until, ready: true });
  }
  try {
    const session = expected ?? (await captureCurrentSession());
    if (!current() || session.accountId !== account) return null;
    const data = await proRequest(session, "/v1/web-pro");
    const status = parseStatus(data);
    if (!current()) return null;
    const until = proExpiry(status);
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
  } finally {
    if (interactiveCheck === turn) interactiveCheck = undefined;
  }
}
function subscribe(cb: () => void) {
  listeners.add(cb);
  if (!stop) {
    const update = () => {
      void refreshPro();
    };
    const unbind = onAccountIdentityChanged(update);
    // Returning from HesabPay mustn't invalidate a check already under way.
    // A change in account identity still supersedes it immediately.
    const wake = AppState.addEventListener("change", (state) => {
      if (state === "active" && interactiveCheck !== generation) update();
    });
    const timer = setInterval(() => {
      if (AppState.currentState === "active" && interactiveCheck !== generation) update();
    }, 5 * 60_000);
    stop = () => {
      unbind();
      wake.remove();
      clearInterval(timer);
      clearTimeout(expiry);
      generation++;
    };
    update();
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
