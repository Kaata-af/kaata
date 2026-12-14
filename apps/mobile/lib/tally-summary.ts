import { fromMinorUnits, toMinorUnits } from "./money";
import type { Entry } from "./types";
import { countsTowardBalance } from "./export/shared-record";
import { assertSingleCurrency } from "./currency-totals";

export type TallyFlowSummary = {
  gave: { count: number; amount: number };
  received: { count: number; amount: number };
  /** Signed portion of the opening balance without individual tallies. */
  carryover?: number;
};

function addMinor(a: number, b: number): number {
  const total = a + b;
  if (!Number.isSafeInteger(total)) throw new RangeError("Total exceeds safe cents range");
  return total;
}

function collectFlows(entries: readonly Entry[], seen: Set<string>, includeOpening: boolean) {
  const totals = {
    debt: { count: 0, minor: 0 },
    payment: { count: 0, minor: 0 },
    opening: 0,
  };
  for (const entry of entries) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    if (entry.deleted_at != null || entry.disputed_at != null || !countsTowardBalance(entry))
      continue;
    if (entry.tab?.kind === "opening") {
      if (includeOpening) {
        const minor = toMinorUnits(entry.amount_afn);
        totals.opening = addMinor(totals.opening, entry.type === "debt" ? minor : -minor);
      }
      continue;
    }
    const bucket = totals[entry.type];
    bucket.count++;
    bucket.minor = addMinor(bucket.minor, toMinorUnits(entry.amount_afn));
  }
  return totals;
}

/** Use earlier handovers when their net explains the opening. A join can use a
 * contact with its own private history, so a different net is not necessarily
 * a partial copy. In that case use the signed opening with no extra count. */
export function summarizeTallyFlows(
  entries: readonly Entry[],
  earlierEntries: readonly Entry[] = [],
): TallyFlowSummary {
  assertSingleCurrency(earlierEntries, assertSingleCurrency(entries));
  const seen = new Set<string>();
  const current = collectFlows(entries, seen, true);
  const earlier = collectFlows(earlierEntries, seen, false);
  const earlierNet = earlier.debt.minor - earlier.payment.minor;
  const includeEarlier = earlierNet === current.opening;
  const carryover = includeEarlier ? 0 : current.opening;
  const amount = (type: Entry["type"], carried: number) => ({
    count: current[type].count + (includeEarlier ? earlier[type].count : 0),
    amount: fromMinorUnits(
      addMinor(addMinor(current[type].minor, includeEarlier ? earlier[type].minor : 0), carried),
    ),
  });
  return {
    gave: amount("debt", Math.max(0, carryover)),
    received: amount("payment", Math.max(0, -carryover)),
    ...(carryover !== 0 && { carryover: fromMinorUnits(carryover) }),
  };
}
