// The one place that asks what may be done with a shared tally. The rules belong
// to the data layer (getTallyChangeCapabilities), and nobody repeats them. It also
// answers for my own tally that has not left this phone.
import { NO_FACTS, type EntryFacts, type TallyChange } from "./record-view";
import { getTallyChangeCapabilities, type TallyChangeAccess } from "./tabs/change-capabilities";
import type { TabLink } from "./tabs/types";
import type { Entry } from "./types";

/** The result of useActiveVaultWriteCaps fits as it is. Its `resolved` is left out
 *  on purpose: a short second look at the role must not take the bar away, and
 *  every write asks for the role itself. */
export type TallyAccess = Pick<TallyChangeAccess, "role" | "canAmend" | "canDelete"> & {
  canCreate?: boolean;
};

export function tallyChange(
  link: TabLink,
  entry: Entry,
  { role, canAmend, canDelete }: TallyAccess,
  facts: Pick<EntryFacts, "stock" | "cash"> = NO_FACTS,
): TallyChange {
  return getTallyChangeCapabilities(link, entry, {
    role,
    canAmend,
    canDelete,
    hasStock: facts.stock.length > 0,
    cash: facts.cash,
  });
}
