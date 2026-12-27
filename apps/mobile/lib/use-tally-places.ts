// Every tally of the page with what its buttons need, worked out once for each load
// and not once for each row and frame.
import { useMemo } from "react";
import { customerAccounts, type AccountPeriod, type TallyStand } from "./customer-accounts";
import type { CustomerDetails } from "./customer-details";
import { shortName } from "./edit-text";
import { withPhotos } from "./entry-facts";
import {
  NO_FACTS,
  notSentView,
  recordView,
  type EntryFacts,
  type RecordButton,
  type RecordRights,
  type RecordView,
} from "./record-view";
import type { TallyAccess } from "./tally-change";
import type { Entry } from "./types";

export type PlacedTally = TallyStand & {
  entry: Entry;
  facts: EntryFacts;
  notSent?: boolean;
};

const NOTHING: ReadonlyMap<string, EntryFacts> = new Map();

export function useTallyPlaces({
  name,
  entries,
  before,
  failed,
  periods,
  details,
  access,
  rights,
  enabled,
  signedOut,
  currency,
  photoCount,
}: {
  /** The customer's whole name. */
  name: string;
  entries: readonly Entry[];
  /** From before the account was shared. */
  before: readonly Entry[];
  /** Never reached the other side. */
  failed: readonly Entry[];
  periods: readonly AccountPeriod[];
  details: Pick<CustomerDetails, "facts" | "owner" | "notSent"> | null;
  access: TallyAccess;
  rights: RecordRights;
  enabled: readonly string[] | null;
  signedOut: boolean;
  currency: string;
  /** What the network has just said. null: what the phone knew. */
  photoCount: (entry: Entry) => number | null;
}) {
  const { role, canCreate, canAmend, canDelete } = access;
  const facts = details?.facts ?? NOTHING;
  const owner = details?.owner ?? null;
  const notSent = details?.notSent ?? null;
  const stand = useMemo(
    () =>
      customerAccounts({
        name: shortName(name),
        owner,
        access: { role, canCreate, canAmend, canDelete },
        periods,
        enabled,
        signedOut,
        currency,
      }),
    [name, owner, role, canCreate, canAmend, canDelete, periods, enabled, signedOut, currency],
  );
  const places = useMemo(() => {
    const all = new Map<string, PlacedTally>();
    const add = (list: readonly Entry[], where?: "before" | "notSent") => {
      for (const entry of list)
        all.set(entry.id, {
          entry,
          facts:
            where === "notSent"
              ? NO_FACTS
              : withPhotos(facts.get(entry.id) ?? NO_FACTS, photoCount(entry)),
          ...stand(entry, where === "before"),
          ...(where === "notSent" ? { notSent: true } : null),
        });
    };
    add(failed, "notSent");
    add(before, "before");
    add(entries);
    return all;
  }, [entries, before, failed, facts, photoCount, stand]);
  // Which of them can be deleted or asked for is the answer of recordView, as for an
  // opened row. A selection never decides it a second time.
  const deletable = useMemo(() => {
    const found = new Map<string, "delete" | "askDelete">();
    for (const { id } of entries) {
      const at = places.get(id);
      const action = at && viewOf(at, rights).end?.action;
      if (action === "delete" || action === "askDelete") found.set(id, action);
    }
    return found;
  }, [entries, places, rights]);
  return { places, stand, deletable, notSent };
}

/** What an opened row of this tally shows. */
export function viewOf(
  at: PlacedTally,
  rights: RecordRights,
  refusalCode: string | null = null,
): RecordView {
  return at.notSent
    ? notSentView(refusalCode, rights, at.account)
    : recordView(at.entry, at.facts, rights, at.settled, at.account);
}

/** Whether that button still stands there. A press can arrive after the tally, the role
 *  or the account has changed. */
export function offers(view: RecordView, { action, target }: RecordButton): boolean {
  if (view.pills && (action === "accept" || action === "reject")) return true;
  return [view.start, view.end, view.link, view.close].some(
    (button) => button?.action === action && (target === undefined || button.target === target),
  );
}
