// Taking customers off the list, the same three ways as in the phone app:
// - nothing was ever written: off the list at once;
// - with tallies: after one question, and the tallies stay;
// - an account shared with the other side is not removed. It is hidden from my list.
// Every way can be taken back in the message that follows.
import { sentenceValue } from "../../../../mobile/lib/bidi";
import { canArchiveWebPerson, emptyWebPeople, type WebLedger, type WebPerson } from "../../lib/web-ledger";
import { canActInWebBook } from "../../lib/web-visibility";
import type { CurrencyBalance } from "./model";
import { counted, selectionCopy } from "./selection-copy";
import { shortName, type TallyWords } from "./tally-words";

/** More customers than this would push the buttons off a small phone. */
const NAMED = 4;

/** Linked with the other side now, so removing is not possible. */
export const isSharedCustomer = (person: WebPerson): boolean =>
  person.archived_at == null && !canArchiveWebPerson(person);

/** What this person may do with a customer in the list. Hiding is only for oneself. */
export function leaveWay(ledger: WebLedger, person: WebPerson): "remove" | "hide" | null {
  if (person.archived_at != null || ledger.archived_at_ms != null) return null;
  if (isSharedCustomer(person)) return "hide";
  return ledger.observed_lifecycle === true && canActInWebBook(ledger, "person.edit")
    ? "remove"
    : null;
}

/** Only somebody with tallies who is not shared needs a question. */
export function needsQuestion(ledger: WebLedger, people: readonly WebPerson[]): boolean {
  const empty = emptyWebPeople(ledger);
  return people.some((person) => !isSharedCustomer(person) && !empty(person));
}

export type RemovalQuestion = { title: string; lines: readonly string[]; confirm: string };

/** A customer heading followed by one labelled line per open currency. */
function openLines(balances: readonly CurrencyBalance[], words: TallyWords): string[] {
  return balances
    .filter(({ balance }) => balance !== 0n)
    .map(({ balance, currency }) =>
      words.edit(balance > 0n ? "removeOwed" : "removeYouOwe", {
        amount: words.amount(Number(balance < 0n ? -balance : balance), currency),
      }),
    );
}

/** The one question. Everything in it is known before it opens. */
export function removalQuestion(
  people: readonly WebPerson[],
  balancesOf: (person: WebPerson) => readonly CurrencyBalance[],
  words: TallyWords,
): RemovalQuestion {
  const t = selectionCopy[words.lang];
  const confirm = words.edit("removeFromList");
  const phone = people.some((p) => !isSharedCustomer(p) && p.phone_e164)
    ? [words.edit("removePhone")] : [];
  if (people.length === 1) {
    const [person] = people;
    const name = shortName(person.name);
    return {
      title: words.edit("removeTitle", { name }),
      lines: [...openLines(balancesOf(person), words), words.edit("removeBody", { name }), ...phone],
      confirm,
    };
  }
  const open = people
    .filter((person) => !isSharedCustomer(person))
    .map((person) => ({ person, lines: openLines(balancesOf(person), words) }))
    .filter(({ lines }) => lines.length);
  const named = open.slice(0, NAMED).flatMap(({ person, lines }) => [
    sentenceValue(person.name),
    ...lines,
  ]);
  if (open.length > NAMED) named.push(`+${open.length - NAMED}`);
  return { title: counted(people.length, "", t.removeMany), lines: [...named, t.removeHelp, ...phone], confirm };
}
