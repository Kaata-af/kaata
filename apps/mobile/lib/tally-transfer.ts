import type { SessionSnapshot } from "./auth";
import { getCurrencyUnitForLocale } from "./currency-catalog";
import { customerReference, namesakeCodes } from "./customer-reference";
import { bidiIsolate, ltrIsolate } from "./direction";
import { formatAmount } from "./format";
import { transferCopy } from "./transfer-copy";
import { transferBalances, type TransferAccount, type TransferDraft } from "./transfer-model";
import {
  createTransfer,
  readTransferAccounts,
  transferCreditWarning,
  TransferError,
} from "./transfers";

export type TallyReview = {
  draft: TransferDraft;
  from: TransferAccount;
  to: TransferAccount;
  after: ReturnType<typeof transferBalances>;
  warning: boolean;
};

export async function reviewTallyTransfer(
  session: SessionSnapshot,
  vault: string,
  draft: TransferDraft,
  party: TransferAccount,
  customer: { id: string; name: string },
): Promise<TallyReview> {
  const { accounts, canCreate } = await readTransferAccounts(session, vault);
  if (!canCreate) throw new TransferError("access");
  const from = accounts.find((a) => a.id === draft.fromId);
  const to = accounts.find((a) => a.id === draft.toId);
  if (!from || !to) throw new TransferError("shared");
  const peer = from.id === party.id ? from : to;
  const self = peer === from ? to : from;
  if (
    peer.id !== party.id ||
    peer.name !== party.name ||
    peer.phone !== party.phone ||
    self.id !== customer.id ||
    self.name !== customer.name
  )
    throw new TransferError("changed");
  let after: TallyReview["after"];
  try {
    after = transferBalances(
      from.balances[draft.fromCurrency] ?? 0,
      to.balances[draft.toCurrency] ?? 0,
      draft.fromAmount,
      draft.toAmount,
    );
  } catch {
    throw new TransferError("invalid");
  }
  const warning = await transferCreditWarning(session, vault, draft);
  return { from, to, draft, after, warning };
}

/** Only for the question before saving. It names customers by number, so it is never saved or sent. */
export function transferDescription({ draft, from, to, after, warning }: TallyReview) {
  const copy = transferCopy[draft.locale];
  const unit = getCurrencyUnitForLocale(draft.fromCurrency, draft.locale);
  const codes = namesakeCodes([from, to]);
  const line = (account: TransferAccount, balance: number, verb: string) => {
    const result =
      balance === 0
        ? copy.settled
        : (balance > 0 ? copy.theyOwe : copy.weOwe) +
          " " +
          ltrIsolate(formatAmount(Math.abs(balance)) + " " + unit);
    return (
      verb + " · " + bidiIsolate(account.name) + " " +
      customerReference(account, codes) + "\n" + result
    );
  };
  return [
    ltrIsolate(formatAmount(draft.fromAmount) + " " + unit),
    line(from, after.from, copy.gave),
    line(to, after.to, copy.received),
    warning ? copy.creditWarning : copy.recordOnly,
  ].join("\n\n");
}

export async function confirmTallyTransfer(
  session: SessionSnapshot,
  vault: string,
  review: TallyReview,
  current: () => boolean,
) {
  const { draft, from, to } = review;
  const fresh = await reviewTallyTransfer(session, vault, draft, to, from);
  if (!current() || (fresh.warning && !review.warning) || fresh.from.phone !== from.phone)
    throw new TransferError("changed");
  // The shared transfer writer compares both reviewed balances in its write transaction.
  return createTransfer(session, vault, draft, {
    from: from.balances[draft.fromCurrency] ?? 0,
    to: to.balances[draft.toCurrency] ?? 0,
  });
}
