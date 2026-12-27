// How many photos hang on a tally, for the first frame and without internet.
// Files that wait on this phone are counted from the queue; what the server holds
// is what it answered the last time, kept in one small row per kaata and account.
import { getAppMetaInTx, getDb, setAppMetaInTx, type SQLiteTx } from "./db-tx";

// The newest answers win. A shop with more tallies than this only waits for the
// network again on the old ones.
const MOST = 2_000;
const key = (vaultId: string, accountId: string) => `tally_photos:${vaultId}:${accountId}`;
// 48 random bits of the id are enough to tell two tallies apart.
const short = (entryId: string) => entryId.slice(0, 13);

type Counts = Record<string, number>;
let kept: { key: string; counts: Counts } | null = null;

function parse(value: string | null): Counts {
  if (!value) return {};
  try {
    const saved: unknown = JSON.parse(value);
    return saved && typeof saved === "object" && !Array.isArray(saved) ? (saved as Counts) : {};
  } catch {
    return {};
  }
}

async function load(db: SQLiteTx, name: string): Promise<Counts> {
  if (kept?.key !== name) kept = { key: name, counts: parse(await getAppMetaInTx(db, name)) };
  return kept.counts;
}

/** What the server answered the last time, or null for a tally it was never asked about. */
export async function readPhotoCounts(
  db: SQLiteTx,
  vaultId: string,
  accountId: string | null,
): Promise<(entryId: string) => number | null> {
  if (!accountId) return () => null;
  const counts = await load(db, key(vaultId, accountId));
  return (entryId) => {
    const count = counts[short(entryId)];
    return Number.isInteger(count) && count >= 0 ? count : null;
  };
}

/** Called with every answer of the server. Best effort: it is only a memory. */
export async function rememberPhotoCounts(
  vaultId: string,
  accountId: string,
  answered: ReadonlyMap<string, number>,
): Promise<void> {
  try {
    const db = await getDb();
    const name = key(vaultId, accountId);
    const counts = await load(db, name);
    if ([...answered].every(([id, count]) => counts[short(id)] === count)) return;
    const next = { ...counts };
    for (const [id, count] of answered) {
      // The last ones written are the ones that stay.
      delete next[short(id)];
      next[short(id)] = count;
    }
    const saved = Object.fromEntries(Object.entries(next).slice(-MOST));
    kept = { key: name, counts: saved };
    await setAppMetaInTx(db, name, JSON.stringify(saved));
  } catch {
    kept = null;
  }
}

export function forgetPhotoCounts(): void {
  kept = null;
}
