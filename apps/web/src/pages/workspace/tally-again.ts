// Recording a tally again writes the new one first and deletes the old one after it,
// so there is never a moment without either. When the second step did not happen, both
// stand in the list. This browser remembers the pair: the old one says so, and its
// deletion is tried once more on the next visit.
import { useSyncExternalStore } from "react";
import { getWebSession } from "../../lib/web-auth";
import { readWebBrowserValue, writeWebBrowserValue } from "../../lib/web-browser-storage";
import type { WebEntry } from "../../lib/web-ledger";

export type LeftPair = { vault: string; old: string; new: string };

const KEEP = 40;
const key = (account: string) => `kaata_web_again_v1:${account}`;
const NONE: readonly LeftPair[] = [];

let read: { account: string; pairs: readonly LeftPair[] } | null = null;
const listeners = new Set<() => void>();

export function parsePairs(text: string | null): readonly LeftPair[] {
  try {
    const value: unknown = JSON.parse(text ?? "[]");
    if (!Array.isArray(value)) return NONE;
    return value.filter(
      (pair): pair is LeftPair =>
        !!pair && ["vault", "old", "new"].every((name) => typeof pair[name] === "string"),
    );
  } catch {
    return NONE;
  }
}

function pairs(): readonly LeftPair[] {
  const account = getWebSession()?.account_id;
  if (!account) return NONE;
  if (read?.account !== account) {
    let text: string | null = null;
    try {
      text = readWebBrowserValue(key(account));
    } catch {
      // Without storage only this page remembers it.
    }
    read = { account, pairs: parsePairs(text) };
  }
  return read.pairs;
}

function save(next: readonly LeftPair[]) {
  const account = getWebSession()?.account_id;
  if (!account) return;
  read = { account, pairs: next.slice(-KEEP) };
  try {
    writeWebBrowserValue(key(account), JSON.stringify(read.pairs));
  } catch {
    // As above.
  }
  for (const listener of listeners) listener();
}

/** Before the old one is deleted, so that a closed page doesn't lose it. */
export const rememberLeft = (pair: LeftPair) =>
  save([...pairs().filter(({ old }) => old !== pair.old), pair]);

export const forgetLeft = (vault: string, old: string) => {
  const known = pairs();
  const next = known.filter((pair) => pair.vault !== vault || pair.old !== old);
  if (next.length !== known.length) save(next);
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useLeftPairs = () => useSyncExternalStore(subscribe, pairs, () => NONE);

/** The old ones that still stand beside their new one. A new one that never came
 *  leaves the old one alone, and it is an ordinary tally again. */
export function leftBeside(
  known: readonly LeftPair[],
  vault: string,
  entries: readonly WebEntry[],
): ReadonlyMap<string, string> {
  const mine = known.filter((pair) => pair.vault === vault);
  if (!mine.length) return new Map();
  const ids = new Set(entries.filter((entry) => !entry.is_deleted).map((entry) => entry.id));
  return new Map(
    mine
      .filter((pair) => ids.has(pair.old) && ids.has(pair.new))
      .map((pair) => [pair.old, pair.new]),
  );
}
