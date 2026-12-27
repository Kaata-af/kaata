// The last activity calendar of the signed-in account, so the page opens with
// it. Every sign-out drops it (clearWebSession), also one the server asked for.
import {
  readWebBrowserValue,
  removeWebBrowserValue,
  writeWebBrowserValue,
} from "./web-browser-storage";

const KEY = "kaata_web_activity_v1";

export function readSavedActivity(account: string): unknown {
  try {
    const saved = JSON.parse(readWebBrowserValue(KEY) ?? "null");
    return saved?.account === account ? saved.calendar : null;
  } catch {
    return null;
  }
}

export function keepSavedActivity(account: string, calendar: object) {
  try {
    writeWebBrowserValue(KEY, JSON.stringify({ account, calendar }));
  } catch {
    // Without storage the page asks the server on every visit.
  }
}

export function dropSavedActivity() {
  try {
    removeWebBrowserValue(KEY);
  } catch {
    // Never stands in the way of a sign-out.
  }
}
