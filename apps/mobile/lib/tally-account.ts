// What the form around a tally needs to know about its customer: the balances, the
// shared account, the currencies to choose from. The first frame comes from the row
// that was tapped; this file reads the same things from the phone and only reads.
import { getEntry, getPerson, listAllPeopleForSearch } from "./db";
import { getAccountIdSync, getDb } from "./db-tx";
import { readEntryFacts } from "./entry-facts";
import type { FirstTally } from "./first-frame";
import { toMinorUnits } from "./money";
import { personCurrencyRows } from "./multi-currency-view";
import { newTallyStart } from "./new-tally-start";
import { getPersonEnabledCurrencies } from "./person-currency";
import { NO_FACTS, type EntryFacts } from "./record-view";
import { getTabLink, listOpenTabLinksForPerson, listTabEntriesAsEntries } from "./tabs/db";
import { isNotificationOnlyMode } from "./tabs/recording-mode";
import type { TabLink } from "./tabs/types";
import type { Balances } from "./tally-form";
import type { Entry, PersonWithBalance } from "./types";

export type TallyAccount = {
  entry: Entry;
  facts: EntryFacts;
  person: PersonWithBalance;
  /** The shared account the tally stands in, also one that has ended. */
  link: TabLink | null;
  /** The open shared accounts of this customer. */
  open: readonly TabLink[];
  /** What a tally of this customer can be written in. Empty: not known yet. */
  currencies: readonly string[];
  /** The private tally still stands in the account, so Record again replaces it. */
  live: boolean;
  /** It never reached the other side and is in no account. */
  notSent: boolean;
  /** It was deleted. */
  gone: boolean;
  /** Read from this phone, not only handed over by the page before. */
  read: boolean;
};

// The last answer per customer, so the currency button looks right on the first
// frame of every later form. Before that, what the customer page read ahead.
const currencies = new Map<string, readonly string[]>();
const place = (vaultId: string, personId: string) => `${vaultId}:${personId}`;

export function rememberCurrencies(
  vaultId: string,
  personId: string,
  codes: readonly string[],
): void {
  currencies.set(place(vaultId, personId), codes);
}
export function knownCurrencies(vaultId: string | null, personId: string): readonly string[] {
  return (
    (vaultId && currencies.get(place(vaultId, personId))) ||
    newTallyStart(vaultId, personId)?.currencies ||
    []
  );
}

/** The first frame, without the database. */
export function firstAccount(vaultId: string | null, first: FirstTally): TallyAccount {
  return {
    ...first,
    link: null,
    open: [],
    currencies: knownCurrencies(vaultId, first.person.id),
    // Only a form that was begun is known to have its old tally.
    live: first.facts.draft === "open",
    notSent: false,
    gone: false,
    read: false,
  };
}

export type Target = Pick<TallyAccount, "open" | "currencies">;

/** What a tally of this customer can be written in, and where it would go. */
export async function readTarget(vaultId: string, personId: string): Promise<Target> {
  const [codes, open] = await Promise.all([
    getPersonEnabledCurrencies(vaultId, personId),
    listOpenTabLinksForPerson(personId, vaultId),
  ]);
  rememberCurrencies(vaultId, personId, codes);
  return { currencies: codes, open };
}

/** Everything the form stands on, or null when the tally isn't on this phone. */
export async function readTallyAccount(
  vaultId: string,
  id: string,
  handed: FirstTally | null,
  /** The page has stood for a while: its products and photos are read again too. */
  fresh = false,
): Promise<TallyAccount | null> {
  const found = (await readPrivate(vaultId, id)) ?? (await readInShared(vaultId, id));
  // One that never reached the other side is in no list. The row that was tapped
  // has everything that was typed.
  const entry = found?.entry ?? handed?.entry;
  const personId = found?.personId ?? handed?.person.id;
  if (!entry || !personId) return null;
  const [person, target] = await Promise.all([
    getPerson(personId, entry.currency, { allCurrencies: true }),
    readTarget(vaultId, personId),
  ]);
  if (!person) return null;
  const link =
    found?.link ?? (entry.tab?.tab_id ? await getTabLink(entry.tab.tab_id, vaultId) : null);
  const facts =
    (fresh && found ? null : handed?.facts) ??
    (
      await readEntryFacts({
        vaultId,
        personId,
        entries: [entry],
        links: link ? [link] : [],
        accountId: getAccountIdSync(),
      }).catch(() => null)
    )?.get(entry.id) ??
    NO_FACTS;
  return {
    entry,
    facts,
    person,
    link,
    ...target,
    live: !!found && !entry.tab && !entry.transfer_id,
    notSent: !found && !!link,
    gone: !found && !link,
    read: true,
  };
}

type Found = { entry: Entry; personId: string; link: TabLink | null };

async function readPrivate(vaultId: string, id: string): Promise<Found | null> {
  const entry = await getEntry(id);
  if (!entry) return null;
  const row = await (
    await getDb()
  ).getFirstAsync<{ person_id: string }>(
    "SELECT user_b_id AS person_id FROM relationships WHERE id=? AND vault_id=? AND archived_at IS NULL",
    entry.relationship_id,
    vaultId,
  );
  return row ? { entry, personId: row.person_id, link: null } : null;
}

async function readInShared(vaultId: string, id: string): Promise<Found | null> {
  const row = await (
    await getDb()
  ).getFirstAsync<{ tab_id: string; person_id: string }>(
    `SELECT l.tab_id, r.user_b_id AS person_id FROM tab_entries e
       JOIN tab_links l ON l.tab_id=e.tab_id
       JOIN relationships r ON r.id=l.relationship_id AND r.vault_id=l.vault_id
      WHERE e.id=? AND l.vault_id=? AND r.archived_at IS NULL LIMIT 1`,
    id,
    vaultId,
  );
  if (!row) return null;
  const link = await getTabLink(row.tab_id, vaultId);
  const entry = link && (await listTabEntriesAsEntries(link)).find((item) => item.id === id);
  return entry ? { entry, personId: row.person_id, link } : null;
}

// ─── Read from the customer ─────────────────────────────────────────────────

/** The balances as the pages show them. One that isn't downloaded yet is not a
 *  number, and then no sentence about it is written. */
export function balancesOf(person: PersonWithBalance): Balances {
  return Object.fromEntries(
    personCurrencyRows(person).map((row) => [
      row.currency ?? "",
      row.tab_unsynced === 1 ? Number.NaN : toMinorUnits(row.balance),
    ]),
  );
}

/** The open shared account a new tally in this currency goes to. */
export function openLink(open: readonly TabLink[], currency: string): TabLink | null {
  return (
    open.find((link) => link.currency === currency) ?? open.find((link) => link.group_id) ?? null
  );
}

/** A new tally counts on this phone right away, unless the other side has to say yes. */
export function countsRightAway(
  account: Pick<TallyAccount, "read" | "entry" | "person" | "open">,
  currency: string,
  shared: boolean,
): boolean {
  if (!account.read) {
    // The first frame. The tally itself knows how its account works.
    if (account.entry.tab) return isNotificationOnlyMode(account.entry.tab.recording_mode);
    return !shared || !isShared(account.person);
  }
  const link = openLink(account.open, currency);
  return !shared || !link || isNotificationOnlyMode(link.recording_mode);
}

/** The customer shares an open account with me, in any currency. */
export function isShared(person: Pick<PersonWithBalance, "tab_id" | "tab_closed_at">): boolean {
  return !!person.tab_id && person.tab_closed_at == null;
}

/** Everybody the tally could belong to, the last ones first, each with the balance
 *  in every currency. */
export function readCustomers(vaultId: string, currency: string): Promise<PersonWithBalance[]> {
  return listAllPeopleForSearch(vaultId, currency, { allCurrencies: true });
}

/** The balance in the tally's currency, null while it isn't downloaded. */
export function balanceIn(person: PersonWithBalance, currency: string): number | null {
  const row = personCurrencyRows(person).find((item) => item.currency === currency);
  if (row?.tab_unsynced === 1) return null;
  return row ? toMinorUnits(row.balance) : 0;
}
