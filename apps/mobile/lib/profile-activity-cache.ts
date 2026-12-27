// The last activity calendar this phone's account received, so Profile opens
// with it instead of an empty card. One copy for one account: it goes with the
// session (auth.ts) and with every local wipe (db.ts).
//
// The file is read and written synchronously because the first frame needs it.
// It holds a year of dates and levels, about 15 KB at most. The cache folder is
// outside device backups, and losing it only costs one ordinary load.
import { File, Paths } from "expo-file-system";
import { readActivityCalendar, sameActivity, type ActivityCalendar } from "./profile-activity";

type Saved = { account: string; calendar: ActivityCalendar };

const file = () => new File(Paths.cache, "profile-activity.json");
/** Undefined until the file was read in this run of the app. */
let saved: Saved | null | undefined;
let latest: object | null = null;

/** Both owner screens share one file. An older screen cannot publish after a
 * newer visit, even when it still has its own live request. */
export function beginActivityRead(): () => boolean {
  const token = {};
  latest = token;
  return () => latest === token;
}

function readFile(): Saved | null {
  try {
    const stored = file();
    if (!stored.exists) return null;
    const { account, calendar: value } = JSON.parse(stored.textSync());
    const calendar = readActivityCalendar(value);
    return typeof account === "string" && calendar ? { account, calendar } : null;
  } catch {
    // A damaged or unreadable copy is the same as none.
    return null;
  }
}

export function savedActivity(account: string): ActivityCalendar | null {
  if (saved === undefined) saved = readFile();
  return saved?.account === account ? saved.calendar : null;
}

/** Returns the copy already shown when nothing changed, so nothing redraws. */
export function saveActivity(account: string, calendar: ActivityCalendar): ActivityCalendar {
  const previous = savedActivity(account);
  if (previous && sameActivity(previous, calendar)) return previous;
  saved = { account, calendar };
  try {
    file().writeSync(JSON.stringify(saved));
  } catch {
    // It still lasts until the app closes.
  }
  return calendar;
}

export function clearSavedActivity(): void {
  latest = null;
  saved = null;
  try {
    const stored = file();
    if (stored.exists) stored.delete();
  } catch {
    // Never interrupts a sign-out or a wipe. The copy names its account, so it
    // could not be shown to anybody else.
  }
}
