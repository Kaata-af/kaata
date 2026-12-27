// Tallies that just left the list and keep their place in it: deleted here, or
// moved to another customer. The list itself no longer has them, so this page
// remembers how they looked until the next visit.
//
// The store lives outside the pages. Undo works after somebody went to another
// customer and came back in time.
import { useMemo, useState, useSyncExternalStore } from "react";
import type { EntryFacts, RecordText } from "../../lib/mobile-domain";
import { getWebSession } from "../../lib/web-auth";
import type { WebDeletionUndoToken } from "../../lib/web-entry-corrections";
import type { WebEntry } from "../../lib/web-ledger";

export type KeptTally = {
  /** Who was signed in. Nobody else sees it, also in the same browser. */
  account: string;
  vault: string;
  entry: WebEntry;
  facts: EntryFacts;
  /** What was left after it, as it stood on the row. */
  left?: number;
  /** "undo": it can come back. "again": it can only be recorded again. "gone": that
   *  is over, or it never was possible. "moved": it is with another customer now. */
  way: "undo" | "again" | "gone" | "moved";
  /** One of several. The message speaks for all of them. */
  several?: boolean;
  token?: WebDeletionUndoToken;
  /** The save is through, and the list on the screen may still be the older one. */
  saved?: boolean;
  /** The customer it was moved to. */
  to?: { id: string; name: string };
  /** The visit of the page in which it left. */
  visit: symbol;
};

let kept: readonly KeptTally[] = [];
const listeners = new Set<() => void>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function show(next: readonly KeptTally[]) {
  kept = next;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const read = () => kept;

const same = (row: KeptTally, vault: string, id: string) =>
  row.vault === vault && row.entry.id === id;

/** Before the save begins, so that the row never leaves for a moment. */
export function keepTallies(rows: readonly KeptTally[]) {
  if (!rows.length) return;
  const ids = new Set(rows.map((row) => `${row.vault}:${row.entry.id}`));
  const { visit } = rows[0];
  show([
    ...kept.filter(
      (row) =>
        !ids.has(`${row.vault}:${row.entry.id}`) && (row.visit === visit || row.way === "undo"),
    ),
    ...rows,
  ]);
}

export function changeKept(vault: string, ids: readonly string[], change: Partial<KeptTally>) {
  const wanted = new Set(ids);
  if (!kept.some((row) => row.vault === vault && wanted.has(row.entry.id))) return;
  show(
    kept.map((row) =>
      row.vault === vault && wanted.has(row.entry.id) ? { ...row, ...change } : row,
    ),
  );
}

/** It was not deleted after all, or it is back. */
export function dropKept(vault: string, ids: readonly string[]) {
  const wanted = new Set(ids);
  const next = kept.filter((row) => row.vault !== vault || !wanted.has(row.entry.id));
  if (next.length !== kept.length) show(next);
}

/** Undo stands as long as the deletion itself says, and no longer. */
export function openUndo(token: WebDeletionUndoToken) {
  changeKept(token.vaultId, token.entryIds, { token });
  clearTimeout(timers.get(token.groupId));
  timers.set(
    token.groupId,
    setTimeout(
      () => {
        timers.delete(token.groupId);
        closeUndo(token);
      },
      Math.max(0, token.undoUntil - Date.now()),
    ),
  );
}

function closeUndo({ vaultId, groupId }: WebDeletionUndoToken) {
  show(
    kept.map((row) =>
      row.vault === vaultId && row.token?.groupId === groupId && row.way === "undo"
        ? { ...row, way: "gone" }
        : row,
    ),
  );
}

/** Which of them are drawn: those of this visit, and those that can still come back.
 *  One that the list has again is a living tally, unless its deletion is saved and
 *  the list is only behind. */
export function keptFor(
  all: readonly KeptTally[],
  place: { account: string; vault: string; person: string; visit: symbol },
  live: readonly WebEntry[],
): ReadonlyMap<string, KeptTally> {
  const mine = all.filter(
    (row) =>
      row.account === place.account &&
      row.vault === place.vault &&
      row.entry.relationship_id === place.person &&
      (row.visit === place.visit || row.way === "undo"),
  );
  if (!mine.length) return NONE;
  const standing = new Map(live.map((entry) => [entry.id, entry.current_event_id]));
  return new Map(
    mine
      .filter((row) => {
        const event = standing.get(row.entry.id);
        return (
          event === undefined || (row.saved === true && event === row.entry.current_event_id)
        );
      })
      .map((row) => [row.entry.id, row]),
  );
}
const NONE: ReadonlyMap<string, KeptTally> = new Map();

/** The list with the ones that just left it, in the order of the list. */
export function withKept(
  live: readonly WebEntry[],
  gone: ReadonlyMap<string, KeptTally>,
): readonly WebEntry[] {
  if (!gone.size) return live;
  return [
    ...live.filter((entry) => !gone.has(entry.id)),
    ...Array.from(gone.values(), ({ entry }) => entry),
  ];
}

/** The tallies that left this customer's page while it was open. */
export function useKeptTallies(vault: string, person: string, live: readonly WebEntry[]) {
  const [visit] = useState(() => Symbol("visit"));
  const [account] = useState(() => getWebSession()?.account_id ?? "");
  const all = useSyncExternalStore(subscribe, read, read);
  const gone = useMemo(
    () => keptFor(all, { account, vault, person, visit }, live),
    [all, account, vault, person, visit, live],
  );
  const rows = useMemo(() => withKept(live, gone), [live, gone]);
  return { gone, rows, visit, account };
}

export const keptTally = (vault: string, id: string) => kept.find((row) => same(row, vault, id));

/** "Moved to Farid", for the row that is no longer this customer's. */
export const movedText = (name: string): RecordText => ({
  key: "moved",
  values: { name: { text: name } },
});

/** Only for tests. */
export function forgetKept() {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
  show([]);
}
