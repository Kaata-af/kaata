// Forms of "Record again" that were begun and not saved yet. Nothing is typed
// twice: a phone that ran empty, or an app that was closed, opens the same form
// again with everything in it. Until the new one is saved the old one counts, and
// its row says that a form is waiting.
//
// It lives in this phone's own small store (app_meta), per kaata and account. It is
// never sent anywhere and changes no balance.
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  getAppMetaSync,
  getDb,
  setAppMetaInTx,
} from "./db-tx";

/** "open": the filled-in form waits. "left": the new one is saved, this old one
 *  still has to be deleted. */
export type DraftState = "open" | "left";
export type DraftKind = "tally" | "bill";

export type CorrectionDraft<T = unknown> = {
  /** The old tally or bill. */
  id: string;
  kind: DraftKind;
  state: DraftState;
  /** When it was last changed, in epoch ms. */
  at: number;
  /** What the form needs to open as it was left. */
  value: T;
};

/** More than anybody leaves open. The oldest ones go. */
const LIMIT = 40;

const listeners = new Set<() => void>();
// What was written last. The store may still be busy when the next page reads it.
const latest = new Map<string, string>();
let writing: Promise<void> = Promise.resolve();

function storeKey(vaultId: string): string {
  return `correction_drafts_v1:${getAccountIdSync() ?? "local"}:${vaultId}`;
}

const states: readonly unknown[] = ["open", "left"] satisfies DraftState[];
const kinds: readonly unknown[] = ["tally", "bill"] satisfies DraftKind[];

function isDraft(value: unknown): value is CorrectionDraft {
  if (!value || typeof value !== "object") return false;
  const draft = value as Partial<CorrectionDraft>;
  return (
    typeof draft.id === "string" &&
    draft.id !== "" &&
    kinds.includes(draft.kind) &&
    states.includes(draft.state) &&
    typeof draft.at === "number"
  );
}

function read(key: string): CorrectionDraft[] {
  const raw = latest.get(key) ?? getAppMetaSync(key);
  if (!raw) return [];
  try {
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) ? list.filter(isDraft) : [];
  } catch {
    return [];
  }
}

function write(key: string, drafts: readonly CorrectionDraft[]): void {
  const raw = JSON.stringify(drafts.slice(0, LIMIT));
  if ((latest.get(key) ?? getAppMetaSync(key) ?? "[]") === raw) return;
  latest.set(key, raw);
  // One after the other, so the last one written is the last one kept.
  writing = writing
    .then(async () => {
      await setAppMetaInTx(await getDb(), key, raw);
      if (latest.get(key) === raw) latest.delete(key);
    })
    .catch((error) => console.warn("[correction-draft] not kept", error));
  for (const listener of listeners) listener();
}

/** Every old tally and bill of this kaata with a waiting form. Right away, without
 *  waiting for the database, so a row is drawn correctly on its first frame. */
export function openDrafts(
  vaultId: string | null = getActiveVaultIdSyncMaybe(),
): ReadonlyMap<string, DraftState> {
  if (!vaultId) return new Map();
  return new Map(read(storeKey(vaultId)).map(({ id, state }) => [id, state]));
}

export function readDraft<T>(
  vaultId: string,
  id: string,
  kind: DraftKind,
): CorrectionDraft<T> | null {
  const found = read(storeKey(vaultId)).find((draft) => draft.id === id && draft.kind === kind);
  return (found as CorrectionDraft<T> | undefined) ?? null;
}

/** Keeps the form of one old tally or bill. The newest draft of it wins. */
export function keepDraft<T>(
  vaultId: string,
  draft: { id: string; kind: DraftKind; state?: DraftState; value: T },
): void {
  const key = storeKey(vaultId);
  const next: CorrectionDraft = { state: "open", ...draft, at: Date.now() };
  write(key, [next, ...read(key).filter(({ id }) => id !== draft.id)]);
}

/** Saved, given up, or the old one is gone. */
export function dropDraft(vaultId: string, id: string): void {
  const key = storeKey(vaultId);
  const drafts = read(key);
  if (drafts.some((draft) => draft.id === id))
    write(
      key,
      drafts.filter((draft) => draft.id !== id),
    );
}

/** After a draft was kept or dropped, also from another page. */
export function onDraftsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** For tests, and before something that must not lose the last key press. */
export function draftsWritten(): Promise<void> {
  return writing;
}
