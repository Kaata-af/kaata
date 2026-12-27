// "Tap a tally to edit or delete it", above the first tally. It is for somebody who
// has not found it yet, so it goes for good after Edit or Delete was used from an
// opened tally on three different days. A page asks once, when it opens: the line is
// there from the first frame or not at all, and it never leaves while one looks.
import { getAppMetaSync, getDb, setAppMetaInTx } from "./db-tx";

const KEY = "tally_hint_days_v1";
const ENOUGH = 3;

function days(): string[] {
  try {
    const kept: unknown = JSON.parse(getAppMetaSync(KEY) ?? "[]");
    return Array.isArray(kept) ? kept.filter((day): day is string => typeof day === "string") : [];
  } catch {
    return [];
  }
}

/** Read it once per visit. */
export function wantsTallyHint(): boolean {
  return days().length < ENOUGH;
}

/** Edit or Delete was used from an opened tally. */
export async function noteTallyChanged(now = Date.now()): Promise<void> {
  const used = days();
  const date = new Date(now);
  const today = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
  if (used.length >= ENOUGH || used.includes(today)) return;
  try {
    await setAppMetaInTx(await getDb(), KEY, JSON.stringify([...used, today]));
  } catch {
    // The hint stays a day longer. Nothing else depends on it.
  }
}
