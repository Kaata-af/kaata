// Taking customers off the list, in one place for Home, the search and the edit page.
//
// Three ways, and the person never has to know which one it was:
// - nothing was ever written: off the list at once, all of them or none;
// - with tallies: off the list after one question, the tallies stay;
// - an account shared with the other side can't be removed, it is hidden from my list.
// Every way can be taken back in the message that follows.
import { confirmRemoval, prepareRemoval, undoRemoval, type RemovalReview } from "./customer-removal";
import type { CustomerScope } from "./home-scope";
import { belongsToOpenKaata, currentAmounts, customerScope } from "./home-scope";
import { sayDeleted } from "./deletions";
import { bidiIsolate } from "./direction";
import { amountText, editText } from "./edit-text";
import { showSharedCustomer } from "./hidden-shared-customers";
import { t } from "./i18n";
import { relationshipsOf } from "./list-choices";
import { toMinorUnits } from "./money";
import { personCurrencyRows } from "./multi-currency-view";
import { hasCustomerLedgerActivity } from "./settled-customers";
import type { PersonWithBalance } from "./types";

/** Keep the tab for history even when the only invitation was withdrawn unused. */
export function isSharedCustomer(person: PersonWithBalance): boolean {
  return personCurrencyRows(person).some((row) => !!(row.shared_for_list ?? row.tab_id));
}

/** Only somebody with tallies who is not shared needs a question. */
export function needsQuestion(people: readonly PersonWithBalance[]): boolean {
  return people.some((person) => !isSharedCustomer(person) && hasCustomerLedgerActivity(person));
}

export type RemovalQuestion = {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
};

export type RemovalPrompt = { review: RemovalReview; changed: boolean };
export function reviewQuestion(prompt: RemovalPrompt | null): RemovalQuestion {
  if (!prompt) return { title: "", description: "", confirmLabel: "", cancelLabel: "" };
  const { people, missing } = prompt.review;
  const one = people.length === 1 ? people[0] : null;
  const stale = !currentAmounts(prompt.review.scope);
  const lines = people.map((person) => {
    const open = person.relationships.flatMap((r) => r.open);
    const amounts = open.map(({ currency, balance }) => {
      if (balance === null) return editText("reviewUnknown", { currency });
      return editText(balance > 0 ? "removeOwed" : "removeYouOwe", {
        amount: amountText(toMinorUnits(Math.abs(balance)), currency),
      });
    });
    if (!one || one.shared) amounts.unshift(bidiIsolate(person.name));
    if (person.shared) amounts.push(editText("reviewHidden"));
    return amounts.join("\n");
  });
  if (one && !one.shared && one.relationships.every((r) => !r.open.length)) lines.length = 0;
  if (prompt.changed) lines.unshift(editText("reviewChanged"));
  if (missing.length) lines.push(t("personAdd.personNotFound"));
  else if (!one) lines.push(t("selection.removeContactsDescription"));
  else if (!one.shared) lines.push(editText("removeBody", { name: one.name }));
  if (people.some((p) => !p.shared && p.phone && !p.relationships[0]?.elsewhere))
    lines.push(editText("removePhone"));
  return {
    title: one
      ? editText(one.shared ? "hide" : "removeTitle", { name: one.name })
      : t("selection.removeContactsTitle", { count: people.length }),
    description: stale ? editText("reviewChanged") : lines.join("\n"),
    confirmLabel: stale ? t("common.retry") : editText(one?.shared ? "hide" : "removeFromList"),
    cancelLabel: editText("keep"),
  };
}

export type RemovalResult = {
  /** Off the list now. */
  gone: string[];
  /** Still there. */
  left: string[];
  /** Why, in words for the person who pressed. */
  problem?: string;
  prompt?: RemovalPrompt;
};

function reasonText(reason: string): string {
  return reason === "hawala_pending"
    ? t("person.hawalaUnsent")
    : reason === "not_allowed"
      ? t("entry.roleDenied")
      : editText("failed");
}

export async function removeReviewed(
  targets: readonly { id: string; name: string }[],
  scope: CustomerScope,
  options: {
    prompt?: RemovalPrompt | null;
    current: () => boolean;
    onChanged?: () => void;
    afterList?: (announce: () => void) => void;
    alwaysAsk?: boolean;
    expectPrivate?: boolean;
  },
): Promise<RemovalResult> {
  const ids = targets.map((p) => p.id);
  const left = [...ids];
  const failure = (reason: string) => ({ gone: [], left, problem: reasonText(reason) });
  if (!options.current() || !belongsToOpenKaata(scope)) return failure("scope_changed");
  // A withdrawal between opening Hide and retrying it must never archive.
  const wouldRemoveInstead = (review: RemovalReview) =>
    options.expectPrivate === false && review.people.some((person) => !person.shared);
  let review = options.prompt?.review;
  if (review && wouldRemoveInstead(review)) return failure("changed");
  if (review && !belongsToOpenKaata(review.scope)) return failure("scope_changed");
  const retry = !!review && !currentAmounts(review.scope);
  if (!review || retry) {
    const next = await prepareRemoval(ids, scope);
    if (!next.ok) return failure(next.reason);
    if (!options.current() || !belongsToOpenKaata(next.review.scope))
      return failure("scope_changed");
    review = next.review;
    if (review.missing.length) return failure("missing");
    if (wouldRemoveInstead(review)) return failure("changed");
    const sharedNow = !!options.expectPrivate && review.people.some((person) => person.shared);
    // Retry only refreshes the question, even when every balance was just settled.
    if (retry || review.needsConfirmation || options.alwaysAsk || sharedNow)
      return { gone: [], left, prompt: { review, changed: retry || sharedNow } };
  }
  if (review.people.length !== ids.length || review.people.some((p) => !ids.includes(p.id)))
    return failure("missing");
  const result = await confirmRemoval(review, options.current);
  if (!result.ok)
    return result.reason === "changed" && !wouldRemoveInstead(result.review)
      ? { gone: [], left, prompt: { review: result.review, changed: true } }
      : failure(result.reason);
  const announce = () => announceRemoval(result.token, options.onChanged);
  if (options.afterList) options.afterList(announce);
  else {
    announce();
    options.onChanged?.();
  }
  return { gone: result.token.changes.map((p) => p.id), left: [] };
}

function announceRemoval(
  token: import("./customer-removal").RemovalUndo,
  onChanged?: () => void,
): void {
  const people = token.changes;
  const one = people.length === 1 ? people[0] : null;
  let reason: string | undefined;
  sayDeleted({
    text: one
      ? editText(one.hidden.length ? "hidden" : "removed", { name: one.name })
      : editText("removedMany", { count: people.length }),
    undo: {
      refusal: () => reason,
      run: async () => {
        const back = await undoRemoval(token);
        if (back.status === "partly")
          reason = editText("undoPartial", {
            names: back.names.map((n) => bidiIsolate(n)).join(" · "),
          });
        else if (back.status === "superseded") reason = editText("undoNewer");
        else if (back.status === "not_allowed") reason = t("entry.roleDenied");
        else if (back.status === "unavailable") reason = t("peopleRemoved.restoreFailed");
        onChanged?.();
        return back.status === "done";
      },
    },
    restored: t("peopleRemoved.restoredToast", {
      name: people.map((person) => bidiIsolate(person.name)).join(" · "),
    }),
  });
}

/** Hidden customers come back into the list. */
export async function showInList(vaultId: string, personId: string): Promise<boolean> {
  try {
    const scope = customerScope(vaultId);
    if (!scope) return false;
    const accounts = (await relationshipsOf(vaultId, [personId])).get(personId) ?? [];
    for (const id of accounts) {
      if (!belongsToOpenKaata(scope)) return false;
      await showSharedCustomer(vaultId, id);
    }
    return accounts.length > 0;
  } catch (error) {
    console.warn("[removal] showing failed", error);
    return false;
  }
}
