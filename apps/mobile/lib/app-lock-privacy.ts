import { useSyncExternalStore } from "react";
import { getAppLockSnapshot, subscribeAppLock } from "./app-lock";

/** A shared boolean selector keeps unrelated auth/status changes out of modals. */
export function getAppLockPrivacy(): boolean {
  const state = getAppLockSnapshot();
  return !state.initialized || state.locked || (state.enabled && state.appState !== "active");
}

/** Waits for the owner to open the lock. False once that takes longer than `limit`,
 *  so nothing starts by itself when they come back much later. */
export function afterAppLock(limit = 60_000): Promise<boolean> {
  if (!getAppLockPrivacy()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = (open: boolean) => {
      clearTimeout(timer);
      unsubscribe();
      resolve(open);
    };
    const timer = setTimeout(() => finish(false), limit);
    const unsubscribe = subscribeAppLock(() => {
      if (!getAppLockPrivacy()) finish(true);
    });
  });
}

export function useAppLockPrivacy(): boolean {
  return useSyncExternalStore(subscribeAppLock, getAppLockPrivacy, getAppLockPrivacy);
}
