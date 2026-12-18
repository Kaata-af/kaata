import { useEffect, useRef, useSyncExternalStore } from "react";
import { Platform, type AppStateStatus } from "react-native";

const CAPTURE_KEY = "kaata-app-lock";
let wanted = false;
let requested = false;
let iosEnabled = false;
let queue: Promise<void> = Promise.resolve();
let androidCaptureBlocked = false;
const captureListeners = new Set<() => void>();

export const getAndroidCaptureBlocked = () => androidCaptureBlocked;
const subscribeCapture = (listener: () => void) => {
  captureListeners.add(listener);
  return () => captureListeners.delete(listener);
};

export function useAndroidCaptureBlocked(): boolean {
  return useSyncExternalStore(subscribeCapture, getAndroidCaptureBlocked, getAndroidCaptureBlocked);
}

function setAndroidCaptureBlocked(blocked: boolean) {
  if (androidCaptureBlocked === blocked) return;
  androidCaptureBlocked = blocked;
  for (const listener of captureListeners) listener();
}

/** Serialize native changes so a slow enable cannot undo a later disable. */
export function setAppLockScreenPrivacy(enabled: boolean): Promise<void> {
  wanted = enabled;
  if (enabled) {
    requested = true;
    if (Platform.OS === "android") setAndroidCaptureBlocked(true);
  }
  if (!requested) return Promise.resolve();
  const task = queue.then(async () => {
    if (wanted !== enabled || (Platform.OS !== "android" && Platform.OS !== "ios")) return;
    try {
      const capture = await import("expo-screen-capture");
      if (wanted !== enabled) return;
      if (Platform.OS === "android") {
        if (enabled) await capture.preventScreenCaptureAsync(CAPTURE_KEY);
        else await capture.allowScreenCaptureAsync(CAPTURE_KEY);
      } else if (enabled) {
        // SDK 58 registers native observers on every call; successful enable is
        // not idempotent. Retry failures, but never accumulate iOS observers.
        if (iosEnabled) return;
        await capture.enableAppSwitcherProtectionAsync(1);
        iosEnabled = true;
      } else {
        await capture.disableAppSwitcherProtectionAsync();
        iosEnabled = false;
      }
    } finally {
      // Keep dialogs usable even if the activity vanished during the write.
      if (Platform.OS === "android" && !enabled && !wanted) setAndroidCaptureBlocked(false);
    }
  });
  queue = task.catch(() => {});
  return task;
}

export function useAppLockScreenPrivacy(enabled: boolean, appState: AppStateStatus | null) {
  const previous = useRef<boolean | null>(null);
  useEffect(() => {
    const changed = previous.current !== enabled;
    previous.current = enabled;
    if (!changed && appState !== "active") return;
    // No photo permissions or screenshot listeners are needed to protect previews.
    // Retry on foreground if the native activity was unavailable during a write.
    void setAppLockScreenPrivacy(enabled).catch(() => {});
  }, [enabled, appState]);
  useEffect(() => {
    return () => {
      void setAppLockScreenPrivacy(false).catch(() => {});
    };
  }, []);
}
