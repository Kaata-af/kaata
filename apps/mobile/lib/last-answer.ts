// The last answer to the same question, for a line that reads by itself. A page that
// is opened again shows it at once and changes it where it stands, instead of being
// empty for a moment while it is read once more. A page that reads everything
// together puts the answer here first, so the line is there on its first frame too.
import { useCallback, useState } from "react";
import { getAccountIdSync } from "./db-tx";

const MOST = 200;
const answers = new Map<string, unknown>();
let owner: string | null | undefined;

// What one account has seen is never shown to another one.
function sameOwner(): void {
  const now = getAccountIdSync();
  if (owner === now) return;
  owner = now;
  answers.clear();
}

/** `scope` names everything the answer depends on, the kaata too. */
export function putAnswer(kind: string, scope: string, value: unknown): void {
  sameOwner();
  const key = `${kind}|${scope}`;
  answers.delete(key);
  answers.set(key, value);
  if (answers.size > MOST) answers.delete(answers.keys().next().value!);
}

export function useLastAnswer<T>(kind: string, scope: string, empty: T): [T, (value: T) => void] {
  const key = `${kind}|${scope}`;
  const [, redraw] = useState<object>();
  sameOwner();
  const keep = useCallback(
    (value: T) => {
      putAnswer(kind, scope, value);
      redraw({});
    },
    [kind, scope],
  );
  return [answers.has(key) ? (answers.get(key) as T) : empty, keep];
}

/** For signing out and for tests. */
export function forgetAnswers(): void {
  answers.clear();
}
