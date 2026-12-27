// Which account each tally of a customer belongs to, what may be done there, whether
// it is settled, and the balance a question speaks about. Worked out from what the
// page has loaded. Balances are taken as they are, never worked out again.
import { entryRecordedAt } from "./entry-date";
import { toMinorUnits } from "./money";
import { reachedAccount, type BalanceNow, type RecordAccount } from "./record-view";
import { canWriteSharedTallies } from "./tabs/recording-mode";
import type { TabLink, TabSettlement } from "./tabs/types";
import { tallyChange, type TallyAccess } from "./tally-change";
import type { Entry, PersonWithBalance } from "./types";

/** One currency of the customer, as the page keeps it. */
export type AccountPeriod = {
  currency: string;
  person: PersonWithBalance;
  /** The days a private account was settled. */
  boundaries: readonly number[];
  tab: TabLink | null;
  financialTab: TabLink | null;
  sourceLinks: readonly TabLink[];
  priorPeriods: readonly { link: TabLink }[];
  sharedSettlementsByTab: ReadonlyMap<string, readonly TabSettlement[]>;
};

export type TallyStand = {
  account: RecordAccount;
  /** The shared account it stands in, also one that has ended. */
  link: TabLink | null;
  settled: number | null;
  balance: BalanceNow;
  currencyOff: boolean;
};

/** Every shared account this page has rows of. */
export function periodLinks(period: AccountPeriod): TabLink[] {
  const links = [
    period.tab,
    period.financialTab,
    ...period.sourceLinks,
    ...period.priorPeriods.map((prior) => prior.link),
  ].filter((link): link is TabLink => !!link);
  return [...new Map(links.map((link) => [link.tab_id, link])).values()];
}

export function customerAccounts({
  name,
  owner,
  access,
  periods,
  enabled,
  signedOut,
  currency,
}: {
  /** As short as shortName makes it. */
  name: string;
  owner: string | null;
  access: TallyAccess;
  periods: readonly AccountPeriod[];
  /** The currencies this customer can be written in. null: not known. */
  enabled: readonly string[] | null;
  signedOut: boolean;
  /** For old tallies that carry none. */
  currency: string;
}): (entry: Entry, before?: boolean) => TallyStand {
  const byCode = new Map(
    periods.map((period) => [
      period.currency,
      { period, links: new Map(periodLinks(period).map((link) => [link.tab_id, link])) },
    ]),
  );
  const group = periods.map(({ tab }) => tab).find((tab) => tab?.group_id && tab.closed_at == null);
  // The same object for the same account, so that a row can stay memo.
  const accounts = new Map<string, RecordAccount>();

  return (entry, before = false) => {
    const code = entry.currency ?? currency;
    const own = byCode.get(code);
    const period = own?.period;
    const link = entry.tab?.tab_id ? (own?.links.get(entry.tab.tab_id) ?? null) : null;
    const invited = !entry.tab && !before && !!period && waitsForThem(entry, period);
    const kind = entry.tab ? `tab:${entry.tab.tab_id}` : before || invited ? "before" : "private";
    const key = `${code}|${kind}`;
    let account = accounts.get(key);
    if (!account) {
      const open = period?.tab?.closed_at == null ? (period?.tab ?? group ?? null) : null;
      account = {
        name,
        owner,
        removed: false,
        writable: canWriteSharedTallies(open),
        signedOut: signedOut && !!open,
        shared:
          kind === "private"
            ? null
            : kind === "before"
              ? "before"
              : {
                  ended: link?.closed_at ?? null,
                  change: (row, facts) =>
                    link ? tallyChange(link, row, access, facts) : { edit: null, remove: null },
                },
      };
      accounts.set(key, account);
    }
    return {
      account,
      link,
      settled: period ? settledOn(entry, period) : null,
      balance:
        period && period.person.tab_unsynced !== 1
          ? { minor: toMinorUnits(period.person.balance), currency: code }
          : null,
      currencyOff: !!enabled && !enabled.includes(code),
    };
  };
}

/** A private tally from before an invitation nobody has answered yet. Its sum was
 *  sent along with the invitation, so the data layer keeps it as it is. */
function waitsForThem(entry: Entry, { tab, person }: AccountPeriod): boolean {
  if (!tab || entryRecordedAt(entry) > tab.linked_at) return false;
  return tab.closed_at == null || person.tab_close_pending === 1;
}

/** The first settlement after it: by the day it was recorded, never by the day that
 *  stands on it. In a shared account the order of the account decides. */
function settledOn(entry: Entry, period: AccountPeriod): number | null {
  const { tab } = entry;
  if (!tab) return period.boundaries.find((day) => day >= entryRecordedAt(entry)) ?? null;
  if (!reachedAccount(tab) || !tab.tab_id) return null;
  const marks = period.sharedSettlementsByTab.get(tab.tab_id) ?? [];
  return marks.find((mark) => mark.through_seq >= tab.seq!)?.settled_at_ms ?? null;
}
