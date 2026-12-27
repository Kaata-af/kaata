// What this phone knows about a customer's credit: how much of the limit is used, and
// the tallies that wait for an answer because of it. The customer's page reads it
// together with the tallies, so neither line appears a moment after them.
import { applyForUnchangedLocalSession, captureCurrentSession } from "./auth";
import {
  creditBalanceInTx,
  listCreditIntents,
  readEffectiveCreditPolicy,
  relationshipForCredit,
  type CreditIntent,
} from "./credit-limits";
import { creditStatusForExposure, type CreditStatus } from "./credit-policy";
import { getDb } from "./db-tx";
import { putAnswer } from "./last-answer";

export type CreditDetail = { status: CreditStatus; cap: number | null; exposure: number };
export type WaitingTallies = { rows: CreditIntent[]; signedIn: boolean };
export const NO_DETAIL: CreditDetail = { status: "none", cap: null, exposure: 0 };
export const NONE_WAIT: WaitingTallies = { rows: [], signedIn: true };

export const creditScope = (personId: string, vaultId: string | null, currency: string) =>
  JSON.stringify([personId, vaultId, currency]);

export async function readCreditDetail(
  personId: string,
  vaultId: string,
  currency: string,
): Promise<CreditDetail> {
  const rel = await relationshipForCredit(personId, vaultId);
  const p = await readEffectiveCreditPolicy(rel, vaultId, currency);
  const balance = await creditBalanceInTx(await getDb(), vaultId, rel, currency);
  // A zero balance shows the "they owe us" cap: that is the credit a
  // shopkeeper or clerk is about to give.
  const cap =
    balance > 0
      ? p?.max_collect_minor
      : balance < 0
        ? p?.max_pay_minor
        : (p?.max_collect_minor ?? p?.max_pay_minor);
  const exposure = Math.abs(balance);
  return { status: creditStatusForExposure(cap, exposure), cap: cap ?? null, exposure };
}

/** Reads both for the first frame. It never fails: the lines read again themselves. */
export async function prepareCustomerCredit(
  personId: string,
  vaultId: string,
  currencies: readonly string[],
): Promise<void> {
  try {
    const session = await captureCurrentSession();
    const [rows, ...details] = await Promise.all([
      listCreditIntents(personId, vaultId, undefined, { allCurrencies: true }).catch(() => null),
      ...currencies.map((currency) =>
        readCreditDetail(personId, vaultId, currency).catch(() => NO_DETAIL),
      ),
    ]);
    await applyForUnchangedLocalSession(session, async () => {
      if (rows)
        putAnswer("waiting", creditScope(personId, vaultId, "*"), {
          rows,
          signedIn: session.jwt != null,
        } satisfies WaitingTallies);
      details.forEach((detail, at) =>
        putAnswer("credit", creditScope(personId, vaultId, currencies[at]), detail),
      );
    });
  } catch (error) {
    console.warn("[customer-credit]", error);
  }
}
