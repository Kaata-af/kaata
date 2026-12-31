// What the owner owes, read from the book each time. Nothing of it is stored.
import { getAccountIdSync, getDb, isLimitedVault } from "./db-tx";
import { listActiveVaults, listAllPeopleForSearch, listEntriesForExport } from "./db";
import type { Debt } from "./debts-after-model";
import { resolveAccountIdCandidates } from "./effective-account";
import { balanceContribution } from "./export/shared-record";
import { fromMinorUnits, toMinorUnits } from "./money";
import { personCurrencyRows } from "./multi-currency-view";
import { hasWaitingReview } from "./rial-restore";
import type { PersonWithBalance } from "./types";

export type MyDebts = {
  debts: Debt[];
  /** Something of the owner's is not on this phone yet, so the list may miss a debt. */
  waiting: boolean;
};

/** The debts of one kaata: the same rows as "I owe" on Home, biggest first. */
export function debtsOfKaata(
  vault: { id: string; name: string; currency: string },
  people: readonly PersonWithBalance[],
): MyDebts {
  const debts: Debt[] = [];
  let waiting = false;
  for (const person of people)
    for (const row of personCurrencyRows(person)) {
      if (row.tab_unsynced === 1) waiting = true;
      else if (row.balance < 0) {
        const minor = -toMinorUnits(row.balance);
        debts.push({
          vaultId: vault.id,
          vaultName: vault.name,
          personId: person.id,
          name: person.name,
          phone: person.phone ?? null,
          currency: row.currency ?? vault.currency,
          amount: fromMinorUnits(minor),
          minor,
        });
      }
    }
  // Two currencies have no order between them, so each stands together, the kaata's
  // own first.
  const place = (code: string) => (code === vault.currency ? "" : code);
  debts.sort(
    (a, b) =>
      place(a.currency).localeCompare(place(b.currency)) ||
      b.minor - a.minor ||
      a.name.localeCompare(b.name) ||
      a.personId.localeCompare(b.personId),
  );
  return { debts, waiting };
}

type Seat = {
  vault_id: string;
  account_id: string;
  role: string | null;
  accepted_at: number | null;
  revoked_at: number | null;
};

/** Where somebody is only a member, the debts belong to the owner of that kaata.
 * The same order of my own seats as in lib/home-scope.ts. */
export function ownsKaata(
  vault: { id: string; account_id: string | null },
  seats: readonly Seat[],
  mine: readonly string[],
): boolean {
  const here = seats.filter((seat) => seat.vault_id === vault.id);
  if (!here.length) return vault.account_id == null || mine.includes(vault.account_id);
  for (const id of mine) {
    const seat = here.find(({ account_id }) => account_id === id);
    if (seat) return seat.role === "owner" && seat.accepted_at != null && seat.revoked_at == null;
  }
  return false;
}

/** The kaatas of the owner, and whether one of them is not completely on this phone. */
async function ownKaatas() {
  const db = await getDb();
  const mine = await resolveAccountIdCandidates(getAccountIdSync());
  const [active, saved, seats, marks] = await Promise.all([
    listActiveVaults(),
    db.getAllAsync<{
      id: string;
      account_id: string | null;
      registered: number | null;
      archived_at: number | null;
    }>(
      "SELECT id,account_id,registered_with_server_at AS registered,archived_at FROM vaults",
    ),
    db.getAllAsync<Seat>(
      "SELECT vault_id,account_id,role,accepted_at,revoked_at FROM vault_members_mirror",
    ),
    db.getAllAsync<{ key: string; value: string }>(
      `SELECT key,value FROM app_meta WHERE key GLOB 'vault_restore:*' OR key GLOB 'rial_hold:*'
         OR key GLOB 'portable_pull:*' OR key GLOB 'rial_attempt:*'
         OR key GLOB 'vault_recovery_pending:*' OR key GLOB 'restore_skipped_for_account_*'`,
    ),
  ]);
  const meta = new Map(marks.map(({ key, value }) => [key, value]));
  const kaatas = new Map(saved.map((row) => [row.id, row]));
  const own = (id: string) => {
    const vault = kaatas.get(id);
    return !!vault && vault.archived_at == null && !isLimitedVault(id) && ownsKaata(vault, seats, mine);
  };
  // What the phone still waits for in a kaata: its download, the first look at the server
  // after a restored backup, or a change of its currency that isn't finished.
  const unsure = ({ id, registered }: (typeof saved)[number]) =>
    !!meta.get(`vault_restore:${id}`) ||
    !!meta.get(`rial_hold:${id}`) ||
    (registered != null && !!meta.get(`portable_pull:${id}`)) ||
    marks.some(
      ({ key }) =>
        key.endsWith(`:${id}`) && mine.some((account) => key.startsWith(`rial_attempt:${account}:`)),
    );
  // A kaata that is only in the cloud has no row here at all.
  const missing =
    saved.some((vault) => own(vault.id) && unsure(vault)) ||
    mine.some(
      (account) =>
        meta.get(`restore_skipped_for_account_${account}`) === "1" ||
        (meta.get(`vault_recovery_pending:${account}`) ?? "")
          .split(",")
          .some((id) => id && (kaatas.has(id) ? own(id) : !seats.some((seat) => seat.vault_id === id))),
    );
  return { kaatas: active.filter(({ id }) => own(id)), missing };
}

export async function readMyDebts(): Promise<MyDebts> {
  const debts: Debt[] = [];
  const { kaatas, missing } = await ownKaatas();
  const db = await getDb();
  let waiting = missing;
  for (const vault of kaatas) {
    // A tally that waits for the owner's answer is in no balance.
    waiting ||= await hasWaitingReview(db, vault.id);
    const people = await listAllPeopleForSearch(vault.id, vault.currency, { allCurrencies: true });
    const kaata = debtsOfKaata(vault, people);
    debts.push(...kaata.debts);
    waiting ||= kaata.waiting;
  }
  return { debts, waiting };
}

/** Since when the owner owes without a break: the day the account last turned from
 * nothing owed to owed. Empty when the account's history is not complete here. */
export async function readDebtsSince(debts: readonly Debt[]): Promise<ReadonlyMap<Debt, number>> {
  const since = new Map<Debt, number>();
  const books = new Map(debts.map((d) => [`${d.vaultId} ${d.currency}`, d]));
  for (const { vaultId, currency } of books.values()) {
    const open = new Map<string, { minor: number; at: number }>();
    try {
      for (const row of await listEntriesForExport(vaultId, currency)) {
        const now = open.get(row.person_id) ?? { minor: 0, at: 0 };
        const minor = now.minor + toMinorUnits(balanceContribution(row));
        open.set(row.person_id, { minor, at: now.minor < 0 ? now.at : row.created_at });
      }
    } catch {
      continue;
    }
    for (const debt of debts) {
      if (debt.vaultId !== vaultId || debt.currency !== currency) continue;
      const account = open.get(debt.personId);
      // Only when the history ends at the balance that is in the list.
      if (account?.minor === -debt.minor) since.set(debt, account.at);
    }
  }
  return since;
}
