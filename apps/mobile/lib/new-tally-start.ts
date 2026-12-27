// What the form for a new tally shows on its first frame: the name, the currency and
// what else it can be written in. The page that opens the form reads it ahead, and
// the form keeps it for the next time. It still reads everything again by itself.
import { getPerson } from "./db";
import { getAccountIdSync, getInstallIdSync } from "./db-tx";
import { getPersonEnabledCurrencies, getPersonEntryCurrency } from "./person-currency";
import { listOpenTabLinksForPerson } from "./tabs/db";
import { canWriteSharedTallies } from "./tabs/recording-mode";
import type { TabLink } from "./tabs/types";
import type { PersonWithBalance } from "./types";

export type TallyChoices = {
  currencies: readonly string[];
  /** The shared account a tally of each currency goes to, null for the own book. */
  links: Record<string, TabLink | null>;
};
export type NewTallyStart = TallyChoices & { person: PersonWithBalance; currency: string };

const MOST = 50;
const starts = new Map<string, NewTallyStart>();
const place = (vaultId: string, personId: string) =>
  JSON.stringify([vaultId, getAccountIdSync(), getInstallIdSync(), personId]);

export function newTallyStart(vaultId: string | null, personId: string): NewTallyStart | null {
  return (vaultId && personId && starts.get(place(vaultId, personId))) || null;
}

export function rememberNewTally(vaultId: string, start: NewTallyStart): void {
  const key = place(vaultId, start.person.id);
  starts.delete(key);
  starts.set(key, start);
  if (starts.size > MOST) starts.delete(starts.keys().next().value!);
}

export async function readTallyChoices(vaultId: string, personId: string): Promise<TallyChoices> {
  const currencies = await getPersonEnabledCurrencies(vaultId, personId);
  const open = await listOpenTabLinksForPerson(personId);
  const byCurrency = new Map<string, TabLink>();
  for (const link of open) if (!byCurrency.has(link.currency)) byCurrency.set(link.currency, link);
  // A currency without its own account yet only takes over whether the shared account
  // may be written to. Saving still finds or opens the account of that currency.
  const group = open.find((link) => link.group_id) ?? null;
  return {
    currencies,
    links: Object.fromEntries(currencies.map((code) => [code, byCurrency.get(code) ?? group])),
  };
}

/** The usual currency, or the first one that can be written in when that one can't. */
export function currencyToBegin(usual: string, { currencies, links }: TallyChoices): string {
  if (canWriteSharedTallies(links[usual])) return usual;
  return currencies.find((code) => canWriteSharedTallies(links[code])) ?? usual;
}

/** For the page that opens the form: call it when the customer is on the screen. */
export async function readNewTallyStart(
  vaultId: string,
  personId: string,
): Promise<NewTallyStart | null> {
  const key = place(vaultId, personId);
  const [usual, choices, person] = await Promise.all([
    getPersonEntryCurrency(vaultId, personId),
    readTallyChoices(vaultId, personId),
    getPerson(personId),
  ]);
  if (!person || key !== place(vaultId, personId)) return null;
  const start = { ...choices, person, currency: currencyToBegin(usual, choices) };
  rememberNewTally(vaultId, start);
  return start;
}
