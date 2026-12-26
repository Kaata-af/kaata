import {
  readWebBrowserValue,
  removeWebBrowserValue,
  writeWebBrowserValue,
} from "./web-browser-storage";

// Whether this browser takes part in the trial of offline work. The session, the
// outbox and the saved page all ask here. docs/offline.md has the whole plan.

const KEY = "kaata_web_offline_v1";
const CHANGED = "kaata:offline";

export function offlineSwitch(): boolean {
  try {
    return readWebBrowserValue(KEY) === "1";
  } catch {
    return false;
  }
}

export function setOfflineSwitch(on: boolean) {
  if (on) writeWebBrowserValue(KEY, "1");
  else removeWebBrowserValue(KEY);
  window.dispatchEvent?.(new Event(CHANGED));
}

/** Another tab can change it too. */
export function watchOfflineSwitch(listener: () => void): () => void {
  window.addEventListener("storage", listener);
  window.addEventListener(CHANGED, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(CHANGED, listener);
  };
}
