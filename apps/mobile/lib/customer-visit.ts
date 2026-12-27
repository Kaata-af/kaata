// What a customer's page showed the last time, for its next first frame. The page
// still reads everything itself; this only covers the moment until it has.
//
// It is used only while Home still says the same about the customer: the same
// balance, the same last tally, the same shared account. An old page never stands
// under a new amount.
import { getAccountIdSync, getActiveVaultIdSyncMaybe, getFirstRowSync } from "./db-tx";
import type { PersonWithBalance } from "./types";

const MOST = 10;
type Visit = { mark: string; page: unknown };
const visits = new Map<string, Visit>();
let owner: string | null = null;

function sameOwner(): void {
  const now = `${getAccountIdSync()}|${getActiveVaultIdSyncMaybe()}`;
  if (owner === now) return;
  owner = now;
  visits.clear();
}

/** Everything about a customer that Home and the page both know. */
export function customerMark(person: PersonWithBalance): string {
  const rows = person.currency_balances?.length ? person.currency_balances : [person];
  return JSON.stringify([
    person.name,
    person.phone,
    rows
      .map((row) => [
        row.currency ?? "",
        row.balance,
        row.last_entry_at,
        row.tab_id,
        row.tab_closed_at,
        row.tab_other_joined,
        row.tab_pending,
        row.tab_pending_count ?? 0,
        row.tab_unsynced ?? 0,
        row.is_settled ?? 0,
      ])
      .sort(([a], [b]) => (String(a) < String(b) ? -1 : 1)),
  ]);
}

/** Call it with every page that was read. `scope` names the customer and what else
 *  the page depends on. */
export function rememberVisit(scope: string, person: PersonWithBalance, page: unknown): void {
  sameOwner();
  visits.delete(scope);
  visits.set(scope, { mark: customerMark(person), page });
  if (visits.size > MOST) visits.delete(visits.keys().next().value!);
}

/** `row` is what Home has just shown. Without it nothing is known to be right. */
export function lastVisit<Page>(scope: string, row: PersonWithBalance | null): Page | null {
  sameOwner();
  const visit = row && visits.get(scope);
  return visit && visit.mark === customerMark(row) ? (visit.page as Page) : null;
}

/** Shares nothing and carries no note, so the balance can stand on the first frame in
 *  the place where it stays: nothing else will come above it. */
export function balanceStandsAlone(row: PersonWithBalance): boolean {
  const rows = row.currency_balances?.length ? row.currency_balances : [row];
  if (rows.some((one) => one.tab_id || one.tab_unsynced === 1 || !Number.isFinite(one.balance)))
    return false;
  const customer = getFirstRowSync<{ note: string | null }>(
    `SELECT note FROM relationships WHERE vault_id=? AND user_b_id=? AND archived_at IS NULL
      ORDER BY created_at DESC LIMIT 1`,
    getActiveVaultIdSyncMaybe(),
    row.id,
  );
  return !!customer && !customer.note?.trim();
}

/** For signing out and for tests. */
export function forgetVisits(): void {
  visits.clear();
}
