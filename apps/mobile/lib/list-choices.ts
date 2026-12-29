// Which customers this account keeps out of its own list, and which settled ones it
// keeps in it. Personal choices: nobody else sees them, no balance knows them.
import { getDb } from "./db-tx";
import { customerScope, belongsToOpenKaata, onCustomerScopeChanged } from "./home-scope";
import {
  readHiddenSharedCustomers,
  subscribeHiddenSharedCustomers,
} from "./hidden-shared-customers";
import { readKeepSettledCustomers, subscribeKeepSettledCustomers } from "./keep-settled-customers";
import { sharedCustomerSql } from "./tabs/history";

export type ListChoices = {
  /** Customers with a shared account that were hidden. */
  hidden: ReadonlySet<string>;
  /** Settled customers that stay in the main list. */
  keep: ReadonlySet<string>;
};
const nobody: ReadonlySet<string> = new Set();
export const noChoices: ListChoices = { hidden: nobody, keep: nobody };

/** The accounts of these customers in one kaata. Someone added twice by a sync has two. */
export async function relationshipsOf(
  vaultId: string,
  personIds: readonly string[],
): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>();
  const scope=customerScope(vaultId);
  if (!scope || !personIds.length) return found;
  const rows = await (
    await getDb()
  ).getAllAsync<{ id: string; person: string }>(
    `SELECT id, user_b_id AS person FROM relationships
      WHERE vault_id = ? AND archived_at IS NULL
        AND user_b_id IN (SELECT value FROM json_each(?))
      ORDER BY id`,
    vaultId,
    JSON.stringify(personIds),
  );
  if (!belongsToOpenKaata(scope)) return found;
  for (const row of rows) found.set(row.person, [...(found.get(row.person) ?? []), row.id]);
  return found;
}

export async function readListChoices(vaultId: string): Promise<ListChoices> {
  const scope=customerScope(vaultId);
  if (!scope) return noChoices;
  const keep = readKeepSettledCustomers(vaultId);
  // The choice is kept per account, the list is made of customers. Nearly nobody has
  // a hidden one, and then nothing is read.
  const accounts = [...readHiddenSharedCustomers(vaultId)];
  if (!accounts.length) return { hidden: nobody, keep };
  const rows = await (
    await getDb()
  ).getAllAsync<{ person: string }>(
    `SELECT DISTINCT r.user_b_id AS person FROM relationships r
      WHERE r.vault_id = ? AND r.archived_at IS NULL
        AND r.id IN (SELECT value FROM json_each(?)) AND ${sharedCustomerSql}`,
    vaultId,
    JSON.stringify(accounts),
  );
  return belongsToOpenKaata(scope) ? { hidden: new Set(rows.map((row) => row.person)), keep } : noChoices;
}

export function onListChoicesChanged(listener: () => void): () => void {
  let before=customerScope();
  const stops = [subscribeHiddenSharedCustomers(listener), subscribeKeepSettledCustomers(listener),onCustomerScopeChanged(()=>{
    const now=customerScope();
    if(before?.epoch!==now?.epoch) listener();
    before=now;
  })];
  return () => stops.forEach((stop) => stop());
}
