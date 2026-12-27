// What the page that opens next needs for its first frame, handed over by the row
// that was tapped. Nobody waits for the database to see a name and an amount that
// were on the screen a moment ago. The page still reads everything itself.
//
// Only for the page that opens now: it is read once, it is thrown away when the
// kaata or the account changes, and after a few seconds.
import { customerScope, currentAmounts, type CustomerScope } from "./home-scope";
import type { EntryFacts } from "./record-view";
import type { Entry, PersonWithBalance } from "./types";

export type FirstTally = { entry: Entry; facts: EntryFacts; person: PersonWithBalance };

const FRESH_MS = 5_000;
// React may render a new page twice before it shows it. Both must see the same.
const SAME_VISIT_MS = 500;

type Kept<T> = {
  id: string;
  value: T;
  scope: CustomerScope | null;
  at: number;
  readAt: number | null;
};

let person: Kept<PersonWithBalance> | null = null;
let tally: Kept<FirstTally> | null = null;

function keep<T>(id: string, value: T, scope=customerScope()): Kept<T> {
  return {
    id,
    value,
    scope,
    at: Date.now(),
    readAt: null,
  };
}

function read<T>(kept: Kept<T> | null, id: string): T | null {
  if (!kept || kept.id !== id) return null;
  if (!currentAmounts(kept.scope)) return null;
  const now = Date.now();
  // A clock that jumped back is no reason to trust an old row.
  if (now < kept.at || now - kept.at > FRESH_MS) return null;
  if (kept.readAt !== null && now - kept.readAt > SAME_VISIT_MS) return null;
  kept.readAt ??= now;
  return kept.value;
}

/** Call it in the press that opens the customer. */
export function rememberPerson(row: PersonWithBalance, scope=customerScope()): void {
  person = keep(row.id, row,scope);
}

/** The customer of the row that was tapped, or null: then the page waits as before. */
export function firstPerson(personId: string): PersonWithBalance | null {
  return read(person, personId);
}

/** Call it in the press that opens the form or another page of this tally. */
export function rememberTally(entry: Entry, facts: EntryFacts, row: PersonWithBalance): void {
  tally = keep(entry.id, { entry, facts, person: row });
}

export function firstTally(entryId: string): FirstTally | null {
  return read(tally, entryId);
}

/** For signing out and for tests. */
export function forgetFirstFrames(): void {
  person = null;
  tally = null;
}
