import {
  hawalaCashDeltas,
  hawalaDeltas,
  type HawalaInput,
  type HawalaRecord,
} from "../../lib/mobile-domain";
import { balanceMap } from "../../lib/web-balances";
import { effectiveWebCreditPolicy, type WebCreditPolicy } from "../../lib/web-credit";
import type { WebLedger } from "../../lib/web-ledger";
import { localDateValue } from "./model";

// Review the very same net postings used to sign the write. This includes
// releases from the old account and currency when either party changes.
export function reviewHawala(
  book: WebLedger,
  previous: HawalaRecord | null,
  next: HawalaInput | null,
) {
  const deltas = hawalaDeltas(previous, next);
  const balances = deltas.length ? balanceMap(book.entries, book.people) : null;
  const accounts = deltas.map(({ relationship_id, currency, amount_minor }) => {
    if (Math.abs(amount_minor) > 999_999_999_999) throw new Error("Invalid hawala posting");
    const person = book.people.find((p) => p.relationship_id === relationship_id);
    if (!person) throw new Error("Missing account");
    const before = balances?.get(relationship_id)?.get(currency) ?? 0n;
    return {
      relationship_id,
      currency,
      name: person.name,
      before,
      after: before + BigInt(amount_minor),
    };
  });
  const oldDate = previous && localDateValue(previous.occurred_at_ms);
  const newDate = next && localDateValue(next.occurred_at_ms);
  // A move between days reverses the old day and posts on the new day, even
  // when there is no overall change in the cash held by the shop.
  const cash =
    oldDate && newDate && oldDate !== newDate
      ? [
          ...hawalaCashDeltas(previous, null).map((row) => ({ ...row, date: oldDate })),
          ...hawalaCashDeltas(null, next).map((row) => ({ ...row, date: newDate })),
        ]
      : hawalaCashDeltas(previous, next).map((row) => ({ ...row, date: newDate ?? oldDate }));
  return { accounts, cash };
}

export type HawalaReview = ReturnType<typeof reviewHawala>;

export function exceedsHawalaCredit(review: HawalaReview, policies: readonly WebCreditPolicy[]) {
  return review.accounts.some(({ relationship_id, currency, before, after }) => {
    const policy = effectiveWebCreditPolicy(policies, relationship_id, currency);
    const cap = after > before ? policy?.max_collect_minor : policy?.max_pay_minor;
    return cap != null && (after > before ? after : -after) > BigInt(cap);
  });
}
