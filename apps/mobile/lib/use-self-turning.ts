import { useIsFocused } from "expo-router";
import { useEffect, useState } from "react";
import { AccessibilityInfo, AppState, Platform } from "react-native";

/** Whether something may move by itself right now: the screen is in front, the
 * app is open, and nobody is listening to a screen reader. */
export function useSelfTurning(): boolean {
  const focused = useIsFocused();
  const [open, setOpen] = useState(AppState.currentState === "active");
  const [windowFocused, setWindowFocused] = useState(true);
  // Until the phone has answered, nothing moves.
  const [screenReader, setScreenReader] = useState(true);
  useEffect(() => {
    let alive = true;
    let changed = false;
    const listeners = [
      AccessibilityInfo.addEventListener("screenReaderChanged", (value) => {
        changed = true;
        setScreenReader(value);
      }),
      AppState.addEventListener("change", (value) => setOpen(value === "active")),
      // Android keeps the app active under the notification shade.
      ...(Platform.OS === "android"
        ? [
            AppState.addEventListener("blur", () => setWindowFocused(false)),
            AppState.addEventListener("focus", () => setWindowFocused(true)),
          ]
        : []),
    ];
    void AccessibilityInfo.isScreenReaderEnabled()
      .then((value) => {
        if (alive && !changed) setScreenReader(value);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      for (const listener of listeners) listener.remove();
    };
  }, []);
  return focused && open && windowFocused && !screenReader;
}
