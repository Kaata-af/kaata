import { CURRENCIES, compareBalances, parseBalanceInput } from "../../lib/mobile-domain";
import type { WebLedger, WebPerson } from "../../lib/web-ledger";
import type { WebTabResponse } from "../../lib/web-tabs";
import { limitedWebBook } from "../../lib/web-visibility";
import { balanceMap, minorUnits } from "./model";

export type ReportedDirection = "theyOwe" | "weOwe";

export function compareReport(
  ours: bigint,
  text: string,
  direction: ReportedDirection | null,
  ready: boolean,
) {
  if (!ready) return { state: "unavailable" } as const;
  if (!text.trim()) return { state: "empty" } as const;
  const amount = parseBalanceInput(text);
  if (amount === null) return { state: "invalid" } as const;
  if (amount !== 0n && !direction) return { state: "direction" } as const;
  const difference = compareBalances(ours, direction === "weOwe" ? -amount : amount);
  return { state: difference === 0n ? "matches" : "difference", difference } as const;
}

const knownCurrencies = new Set(CURRENCIES.map(({ code }) => code));
const isZero = (value: string) => typeof value === "string" && /^-?0(?:\.0{1,2})?$/.test(value);
type BalanceRow = { currency: string; balance: bigint | null };

/** Only use the full book projection. The history view can be filtered, and the
 * person's normal display can include a synthetic zero in the default currency. */
export function balanceCheckRows(
  ledger: WebLedger,
  person: WebPerson,
  periods?: readonly WebTabResponse[],
): BalanceRow[] {
  if (
    limitedWebBook(ledger) ||
    ledger.archived_at_ms != null ||
    person.archived_at != null ||
    ledger.credit_balances_complete !== true ||
    ledger.incomplete_people !== 0 ||
    !ledger.people.includes(person)
  )
    return [];

  if (person.read_only_reason !== "shared_tab") {
    if (person.shared || person.read_only || person.read_only_reason !== null) return [];
    const entries = ledger.entries.filter(
      (row) =>
        row.relationship_id === person.relationship_id &&
        !row.is_deleted &&
        row.disputed_at == null,
    );
    if (
      new Set(entries.map((row) => row.id)).size !== entries.length ||
      entries.some(
        (row) =>
          !knownCurrencies.has(row.currency) ||
          (row.type !== "debt" && row.type !== "payment") ||
          typeof row.amount_afn !== "string" ||
          !/^\d+(?:\.\d{1,2})?$/.test(row.amount_afn),
      )
    )
      return [];
    const values = balanceMap(entries).get(person.relationship_id);
    return Array.from(values ?? [], ([currency, balance]) => ({ currency, balance }));
  }

  const shared = person.shared;
  if (!shared?.tabs?.length || !shared.balances?.length || periods?.length !== shared.tabs.length)
    return [];
  const currencies = new Set(shared.balances.map((row) => row.currency));
  const byId = new Map(periods.map((period) => [period.tab.id, period]));
  // A tab read can be newer than the ledger. Never pair different revisions.
  if (
    currencies.size !== shared.balances.length ||
    byId.size !== periods.length ||
    new Set(shared.tabs.map((tab) => tab.id)).size !== shared.tabs.length ||
    !Number.isSafeInteger(shared.pending_for_you) ||
    shared.pending_for_you < 0 ||
    (shared.pending_for_you > 0 && !shared.balances.some((row) => (row.pending_count ?? 0) > 0)) ||
    shared.tabs.some((binding) => {
      const period = byId.get(binding.id);
      return (
        !period?.full ||
        !currencies.has(binding.currency) ||
        !Number.isSafeInteger(binding.rev) ||
        period.tab.rev !== binding.rev ||
        period.tab.closed_at_ms !== binding.closed_at_ms ||
        period.tab.unjoined_invitation !== binding.unjoined_invitation ||
        period.tab.you !== binding.role ||
        period.tab.currency !== binding.currency
      );
    })
  )
    return [];

  // An empty shared period also gets a zero summary. Without any activity
  // that is just a placeholder, not a statement the user can compare.
  const active = new Set(
    ledger.shared_private_entries
      ?.filter(
        (entry) =>
          entry.relationship_id === person.relationship_id &&
          !entry.is_deleted &&
          entry.disputed_at == null,
      )
      .map((entry) => entry.currency),
  );
  for (const { tab, entries } of periods)
    if (
      entries.some(
        (entry) =>
          entry.kind !== "void" &&
          entry.voided_by_entry_id == null &&
          (entry.status === "accepted" || entry.status === "recorded"),
      )
    )
      active.add(tab.currency);

  return shared.balances.map((row) => {
    const currency = row.currency;
    // The recorded balance already includes carried periods and active private
    // entries. Zero net pending alone cannot rule out offsetting proposals.
    const known =
      knownCurrencies.has(currency) &&
      row.pending_count === 0 &&
      isZero(row.pending) &&
      typeof row.recorded === "string" &&
      /^-?\d+(?:\.\d{1,2})?$/.test(row.recorded) &&
      (!isZero(row.recorded) || active.has(currency)) &&
      periods.every(
        ({ tab, entries }) =>
          tab.currency !== currency ||
          ((tab.unjoined_invitation === false || tab.closed_at_ms != null) &&
            tab.pending_for_you === 0 &&
            (tab.pending_balance == null || isZero(tab.pending_balance[tab.you])) &&
            !entries.some(
              (entry) =>
                entry.kind !== "void" &&
                (entry.status === "pending" || entry.removal_state === "pending" || entry.proposal != null) &&
                entry.voided_by_entry_id == null,
            )),
      );
    return { currency, balance: known ? minorUnits(row.recorded) : null };
  });
}
