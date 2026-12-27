// What Home remembers about where a kaata is saved, per account and kaata.
//
// The answer comes from the database, so it is always a moment late. Home shows
// the remembered one straight away and refreshes it quietly. Remembering may
// never claim more than is true: a "safe" answer carries its own time, and an
// entry that is still on its way after SAVE_GRACE_MS is always mentioned.
import { readKaataSafety, readSafetyAtBoot, type KaataSafety } from "./backup-status";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  getAppMetaInTx,
  getDb,
  getSessionAccountIdSync,
  isSessionEnded,
  onAccountIdentityChanged,
  setAppMetaInTx,
} from "./db-tx";
import { onLedgerApplied } from "./ledger-events";
import { onTabApplied } from "./tabs/events";
import { subscribeTransactions } from "./transaction-sync";
import { onMediaChanged } from "./tally-media";
import { onCreditPoliciesChanged } from "./credit-policy-events";

/** Sending normally takes a second or two. Home says nothing about it until then. */
export const SAVE_GRACE_MS = 2_000;
/** After this, sending isn't just slow. It needs a look. */
export const SLOW_MS = 30_000;
/** Better news waits until the line before it could be read. */
export const READ_MS = 1_500;
export const QUIET_MS = 30_000;
const META_KEY = "home_safety";
const KEPT = 30;
/** The remembered time may lag this much. Writing it on every sync is a waste. */
const REWRITE_MS = 5 * 60_000;

/** Where a kaata with an account stands. Better news has a lower rank. */
export type CloudPhase = "safe" | "saving" | "offline" | "slow";
const RANK: Record<CloudPhase, number> = { safe: 0, saving: 1, offline: 2, slow: 2 };

export type SafetyNote = {
  /** The last answer. Null when it couldn't be read. */
  answer: KaataSafety | null;
  /** Everything up to this moment is in Kaata Cloud. */
  safeAt: number | null;
  /** When the oldest unsent entry was made. 0 when nobody saw it happen. */
  unsentSince: number | null;
  /** How long it has been waiting while there was internet. */
  onlineSince: number | null;
  /** A local write starts a clock. Only a read of the queue can confirm a delay. */
  waitingCheckedAt: number | null;
  offline: boolean;
  misses: number;
  run: number;
  shown: { phase: CloudPhase; at: number } | null;
};
export type SafetyView =
  | { kind: "cloud"; phase: "safe"; at: number }
  | { kind: "cloud"; phase: Exclude<CloudPhase, "safe"> }
  | { kind: "signedOut" }
  | { kind: "phone" }
  | { kind: "unknown" };

const notes = new Map<string, SafetyNote>();
let runs = 0;
let written = "";

const blank = (): SafetyNote => ({
  answer: null,
  safeAt: null,
  unsentSince: null,
  onlineSince: null,
  waitingCheckedAt: null,
  offline: false,
  misses: 0,
  run: 0,
  shown: null,
});
const signedOut: SafetyNote = { ...blank(), answer: { kind: "signedOut" } };
const keyFor = (account: string | null, vault: string) => `${account ?? ""}:${vault}`;
const keyOf = (vault: string) => keyFor(getSessionAccountIdSync(), vault);
// A clock that was set back must not keep an old line up.
const since = (now: number, then: number) => (then > now ? Infinity : now - then);

let identity = 0;
const dirtyListeners = new Set<(vault: string) => void>();
onAccountIdentityChanged(() => {
  identity++;
  notes.clear();
  written = "";
});

// Advance the generation even for a second edit in the same millisecond.
// An earlier clean read must never cancel the clock for a newer write.
function dirty(vault: string) {
  if (!getSessionAccountIdSync()) return;
  const key = keyOf(vault);
  const note = notes.get(key) ?? blank();
  note.run = ++runs;
  note.waitingCheckedAt = null;
  note.unsentSince ??= Date.now();
  if (!note.offline) note.onlineSince ??= Date.now();
  const answer = note.answer;
  if (answer?.kind !== "signedOut" && answer?.kind !== "waiting") {
    note.answer = { kind: "waiting", copies: answer?.copies };
    notes.set(key, note);
    void write().catch(() => {});
    for (const draw of dirtyListeners) draw(vault);
  }
}

// These live as long as the cache. A shared tab announces its local write
// separately because it intentionally skips the ledger's local push path.
onLedgerApplied((vault, origin) => { if (origin === "local") dirty(vault); });
onTabApplied(event => { if (event.origin === "local") dirty(event.vaultId); });
subscribeTransactions((vault, change) => { if (change === "data") dirty(vault); });
onMediaChanged(dirty);
onCreditPoliciesChanged(dirty);

export function onSafetyDirty(draw: (vault: string) => void): () => void {
  dirtyListeners.add(draw);
  return () => { dirtyListeners.delete(draw); };
}

/** What is known about this kaata for whoever is signed in now. */
export function recallSafety(vault: string): SafetyNote | null {
  const account = getSessionAccountIdSync();
  // Nothing leaves a signed-out phone. That is known without asking.
  if (!account && (isSessionEnded() || getAccountIdSync())) return signedOut;
  const note = notes.get(keyFor(account, vault));
  if (note || account) return note ?? null;
  for (const key of notes.keys())
    if (key.endsWith(`:${vault}`) && !key.startsWith(":")) return signedOut;
  return null;
}

/** Asks again. The former answer stands until there is a newer one. */
export async function refreshSafety(vault: string, offline?: boolean): Promise<void> {
  const key = keyOf(vault);
  const run = ++runs;
  const owner = identity;
  const before = notes.get(key);
  if (before && offline !== undefined) {
    before.offline = offline;
    if (before.answer?.kind === "waiting")
      before.onlineSince = offline ? null : before.onlineSince ?? Date.now();
  }
  const answer = await readKaataSafety(vault).catch(() => null);
  // An answer for another account says nothing about this one.
  if (owner !== identity || key !== keyOf(vault)) return;
  const note = notes.get(key) ?? blank();
  if (run < note.run) return;
  note.run = run;
  notes.set(key, note);
  if (offline !== undefined) note.offline = offline;
  if (!answer) {
    if (++note.misses > 1) note.answer = null;
    return;
  }
  note.misses = 0;
  // The drives couldn't be read this time. What they had, they still have.
  const former = note.answer;
  if (answer.kind !== "signedOut" && !answer.copies && former && former.kind !== "signedOut")
    answer.copies = former.copies;
  note.answer = answer;
  note.waitingCheckedAt = answer.kind === "waiting" ? Date.now() : null;
  if (answer.kind === "waiting") {
    note.unsentSince ??= 0;
    note.onlineSince = note.offline ? null : (note.onlineSince ?? Date.now());
  } else {
    note.unsentSince = null;
    note.onlineSince = null;
    note.safeAt = answer.kind === "cloud" ? answer.at : null;
  }
  // From here on, what was true without an account no longer is.
  if (getSessionAccountIdSync()) notes.delete(keyFor(null, vault));
  await write();
}

/** What Home may say at this moment. */
export function safetyView(
  note: SafetyNote | null,
  offline: boolean,
  now: number,
): SafetyView | null {
  if (!note || (!note.answer && note.misses < 2)) return null;
  const { answer, safeAt, unsentSince, onlineSince, shown } = note;
  if (!answer) return { kind: "unknown" };
  if (answer.kind === "signedOut" || answer.kind === "phone") return { kind: answer.kind };
  // Home can spend minutes behind the customer page. The write notification
  // alone says nothing about what is still unsent when we return.
  if (
    answer.kind === "waiting" &&
    !offline &&
    onlineSince !== null &&
    since(now, onlineSince) >= SLOW_MS &&
    (note.waitingCheckedAt === null || since(now, note.waitingCheckedAt) >= SLOW_MS)
  ) return null;
  // Kaata Cloud has everything: no outage takes that away. It only counts when
  // something on this phone is still waiting.
  let phase: CloudPhase =
    answer.kind === "cloud"
      ? "safe"
      : offline
        ? "offline"
        : safeAt !== null && since(now, unsentSince ?? 0) < SAVE_GRACE_MS
          ? "safe"
          : onlineSince !== null && since(now, onlineSince) >= SLOW_MS
            ? "slow"
            : "saving";
  if (shown && RANK[phase] < RANK[shown.phase] && since(now, shown.at) < READ_MS)
    phase = shown.phase;
  if (phase !== "safe") return { kind: "cloud", phase };
  return { kind: "cloud", phase, at: answer.kind === "cloud" ? answer.at : safeAt! };
}

/** Called once a line is really on the screen, so it stays long enough to read. */
export function markShown(vault: string, view: SafetyView | null, now: number): void {
  const note = notes.get(keyOf(vault));
  if (!note) return;
  if (view?.kind !== "cloud") note.shown = null;
  else if (note.shown?.phase !== view.phase) note.shown = { phase: view.phase, at: now };
}

/** Milliseconds until time alone changes the line, or null when it won't. */
export function nextChange(note: SafetyNote | null, offline: boolean, now: number): number | null {
  if (!note?.answer) return null;
  const ends: number[] = [];
  if (note.shown && note.shown.phase !== "safe") ends.push(note.shown.at + READ_MS);
  if (note.answer.kind === "waiting" && !offline) {
    ends.push((note.unsentSince ?? 0) + SAVE_GRACE_MS);
    if (note.onlineSince !== null) ends.push(note.onlineSince + SLOW_MS);
  }
  const left = ends.filter((end) => end > now).map((end) => end - now);
  return left.length ? Math.min(...left) : null;
}

/** Work on its way is followed closely. A quiet kaata is left alone (null). */
export function nextRead(note: SafetyNote | null, offline: boolean, now: number): number | null {
  if (!note?.answer) return note && note.misses > 1 ? 5_000 : 1_000;
  if (note.misses) return 1_000;
  if (note.answer.kind !== "waiting") return null;
  if (offline) return 5_000;
  if (since(now, note.unsentSince ?? 0) < SAVE_GRACE_MS) return 600;
  return note.onlineSince !== null && since(now, note.onlineSince) >= SLOW_MS ? 5_000 : 2_000;
}

/** Changes that no save announces: signing in or out, and a finished backup. */
export function onSafetyMayChange(listener: () => void): () => void {
  let stopped = false;
  let stopPersonal: (() => void) | undefined;
  const stopAccount = onAccountIdentityChanged(listener);
  void import("./personal-cloud-backup").then(
    ({ subscribePersonalCloudBackup }) => {
      if (!stopped) stopPersonal = subscribePersonalCloudBackup(listener);
    },
    () => {},
  );
  return () => {
    stopped = true;
    stopAccount();
    stopPersonal?.();
  };
}

type Kept = Pick<SafetyNote, "answer" | "safeAt" | "offline">;

async function write(): Promise<void> {
  // Only this account's kaatas are written down.
  const owner = `${getSessionAccountIdSync() ?? ""}:`;
  const rows = [...notes]
    .filter(([key, note]) => key.startsWith(owner) && note.answer)
    .sort(([, a], [, b]) => b.run - a.run)
    .slice(0, KEPT)
    .map(([key, { answer, safeAt, offline }]): [string, Kept] => [key, { answer, safeAt, offline }]);
  const next = JSON.stringify(
    [...rows].sort(([a], [b]) => (a < b ? -1 : 1)),
    (name, value) =>
      name === "safeAt" || name === "at" ? value && Math.floor(value / REWRITE_MS) : value,
  );
  if (next === written) return;
  const before = written;
  written = next;
  try {
    await setAppMetaInTx(await getDb(), META_KEY, JSON.stringify(rows));
  } catch {
    // The next answer tries again.
    if (written === next) written = before;
  }
}

/** Boot: the answers from last time, ready before Home draws its first frame. */
export async function primeSafety(): Promise<void> {
  try {
    const owner = identity;
    const prefix = `${getSessionAccountIdSync() ?? ""}:`;
    const raw = await getAppMetaInTx(await getDb(), META_KEY);
    const kept = new Map<string, Kept>();
    for (const [key, value] of JSON.parse(raw ?? "[]") as [string, Kept][]) {
      if (!key.startsWith(prefix) || !value?.answer || notes.has(key)) continue;
      if (["cloud", "waiting", "signedOut", "phone"].includes(value.answer.kind))
        kept.set(key.slice(prefix.length), value);
    }
    // A slow keychain or backup query may leave the first line blank, but
    // must not hold up the whole app. Home will ask again when it mounts.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const checked = await Promise.race([
      readSafetyAtBoot([...kept.keys()]),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), 1_000); }),
    ]).finally(() => clearTimeout(timer));
    if (!checked || owner !== identity) return;
    for (const [id, answer] of checked) {
      const key = keyOf(id);
      if (notes.has(key)) continue;
      notes.set(key, {
        ...blank(),
        answer,
        offline: kept.get(id)?.offline === true,
        safeAt: answer.kind === "cloud" ? answer.at : null,
        unsentSince: answer.kind === "waiting" ? 0 : null,
      });
    }
  } catch {
    // Home asks for itself.
  }
  const vault = getActiveVaultIdSyncMaybe();
  if (vault) void refreshSafety(vault);
}
