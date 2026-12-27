// "Tap a tally to edit or delete it", above the first tally of a narrow list. It goes
// for good after Edit or Delete was used on three different days, as in the phone app.
// A page asks once, when it opens, so the line never comes or leaves while one looks.
import { readWebBrowserValue, writeWebBrowserValue } from "../../lib/web-browser-storage";
import { localDateValue } from "./model";

const KEY = "kaata_tally_hint_days_v1";
const ENOUGH = 3;

function days(): string[] {
  try {
    const kept: unknown = JSON.parse(readWebBrowserValue(KEY) ?? "[]");
    return Array.isArray(kept) ? kept.filter((day): day is string => typeof day === "string") : [];
  } catch {
    return [];
  }
}

/** Read it once per visit. */
export const wantsTallyHint = (): boolean => days().length < ENOUGH;

/** Edit or Delete was used. */
export function noteTallyChanged(today = localDateValue()): void {
  const used = days();
  if (used.length >= ENOUGH || used.includes(today)) return;
  try {
    writeWebBrowserValue(KEY, JSON.stringify([...used, today]));
  } catch {
    // The hint stays a day longer. Nothing else depends on it.
  }
}
