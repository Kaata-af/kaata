import { AppState } from "react-native";

/** Run ledger work once per trip to the background. Face ID and other
 * system dialogs can go inactive and active without leaving the app. */
export function subscribeBackgroundCycle(onResume: () => void, onBackground?: () => void) {
  let away = AppState.currentState === "background";
  return AppState.addEventListener("change", (next) => {
    if (next === "background" && !away) {
      away = true;
      onBackground?.();
    } else if (next === "active" && away) {
      away = false;
      onResume();
    }
  });
}
