import { isMetal, validateTransfer, type TransferDraft } from "./mobile-domain";
import { balanceMap, minorUnits } from "./web-balances";
import { effectiveWebCreditPolicy, type WebCreditPolicy } from "./web-credit";
import type { WebLedger, WebPerson } from "./web-ledger";
import { WebLedgerError } from "./web-ledger-protocol";
import { canCreateInWebBook, limitedWebBook } from "./web-visibility";

export function canWebTransfer(ledger: WebLedger): boolean {
  return !limitedWebBook(ledger) && canCreateInWebBook(ledger, "entry.create");
}

export function isTransferAccount(person: WebPerson): boolean {
  if (person.archived_at != null || person.read_only_reason === "archived") return false;
  if (!person.shared) return !person.read_only && person.read_only_reason == null;
  // After a shared period closes the server can release the private account.
  // This also excludes a pending opening that has not been accepted yet.
  return (
    person.shared.private_writable === true &&
    person.shared.tabs.length > 0 &&
    person.shared.tabs.every((tab) => tab.closed_at_ms != null)
  );
}

export function canWebBalanceExchange(ledger: WebLedger, person: WebPerson): boolean {
  return (
    canWebTransfer(ledger) &&
    isTransferAccount(person) &&
    ledger.enabled_currencies.filter((currency) => !isMetal(currency)).length >= 2
  );
}

export type WebTransferReview = ReturnType<typeof reviewWebTransfer>;

export function reviewWebBalanceExchange(
  ledger: WebLedger,
  input: Omit<TransferDraft, "toId" | "exchangeSource">,
) {
  const balances = balanceMap(ledger.entries, ledger.people);
  const source = balances.get(input.fromId)?.get(input.fromCurrency) ?? 0n;
  const draft: TransferDraft =
    source > 0n
      ? {
          ...input,
          toId: input.fromId,
          fromCurrency: input.toCurrency,
          toCurrency: input.fromCurrency,
          fromAmount: input.toAmount,
          toAmount: input.fromAmount,
          exchangeSource: "to",
        }
      : { ...input, toId: input.fromId, exchangeSource: "from" };
  return reviewWebTransfer(ledger, draft, balances);
}

/** A tally recorded up to here belongs to history that no longer changes. */
export function closedThrough(person: WebPerson, currency: string): number {
  return Math.max(
    person.settled_through?.[currency] ?? 0,
    ...(person.shared?.tabs ?? []).flatMap((tab) => [tab.linked_at_ms ?? 0, tab.closed_at_ms ?? 0]),
  );
}

export function reviewWebTransfer(
  ledger: WebLedger,
  draft: TransferDraft,
  balances = balanceMap(ledger.entries, ledger.people),
) {
  if (!canWebTransfer(ledger))
    throw new WebLedgerError("Cannot transfer in this kaata.", "permission_denied");
  try {
    validateTransfer(draft, ledger.enabled_currencies);
  } catch {
    throw new WebLedgerError("Invalid transfer.", "invalid_transfer");
  }
  function account(id: string, currency: string, amount: number, direction: bigint) {
    const person = ledger.people.find((row) => row.relationship_id === id);
    if (!person || !isTransferAccount(person))
      throw new WebLedgerError("Choose a private account.", "transfer_requires_private_accounts");
    const before = balances.get(id)?.get(currency) ?? 0n;
    const minor = minorUnits(String(amount));
    const boundary = closedThrough(person, currency);
    return { person, currency, amount: minor, before, after: before + direction * minor, boundary };
  }
  const from = account(draft.fromId, draft.fromCurrency, draft.fromAmount, 1n);
  const to = account(draft.toId, draft.toCurrency, draft.toAmount, -1n);
  if (draft.exchangeSource) {
    const source = draft.exchangeSource === "from" ? from : to;
    if (
      draft.exchangeSource === "from"
        ? source.before > -source.amount
        : source.before < source.amount
    )
      throw new WebLedgerError(
        "Enter an amount within the outstanding balance.",
        "invalid_balance_exchange",
      );
  } else if (from.person.user_id === to.person.user_id) {
    throw new WebLedgerError("Choose two different customers.", "invalid_transfer");
  }
  return { vaultID: ledger.vault_id, draft: { ...draft }, from, to };
}

// Re-check just the two reviewed accounts. Other currencies, unrelated entries
// and device registration can all advance the book while the dialog is open.
export function checkWebTransfer(ledger: WebLedger, review: WebTransferReview) {
  const current = reviewWebTransfer(ledger, review.draft);
  for (const side of ["from", "to"] as const) {
    const a = review[side];
    const b = current[side];
    if (
      current.vaultID !== review.vaultID ||
      a.person.user_id !== b.person.user_id ||
      a.person.name !== b.person.name ||
      a.person.phone_e164 !== b.person.phone_e164 ||
      a.before !== b.before
    )
      throw new WebLedgerError("Review the account changes first.", "stale_transfer");
  }
  return current;
}

// The server applies the member's enforcement overrides when the pair is saved.
export function transferOverLimit(
  review: WebTransferReview,
  policies: readonly WebCreditPolicy[],
): boolean {
  return (["from", "to"] as const).some((side) => {
    const { person, currency, after } = review[side];
    const policy = effectiveWebCreditPolicy(policies, person.relationship_id, currency);
    const limit = side === "from" ? policy?.max_collect_minor : policy?.max_pay_minor;
    return limit != null && (side === "from" ? after : -after) > BigInt(limit);
  });
}
