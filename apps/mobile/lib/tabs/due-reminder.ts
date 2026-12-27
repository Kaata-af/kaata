import { applyForCurrentSession, captureCurrentSession, SessionChangedError } from "../auth";
import { getDb, getSessionAccountIdSync } from "../db-tx";
import type { Entry } from "../types";
import { tabDueReminder, type SharedDueChange } from "./api";
import { canWriteSharedTallies } from "./recording-mode";
import type { TabLink, TabSettlement } from "./types";

export function joinedForReminders(link: TabLink): boolean {
  return link.closed_at == null && link.other_joined_at != null && link.unjoined_invitation !== 1;
}

type SharedDuePeriod = {
  tab: TabLink | null;
  financialTab?: TabLink | null;
  priorPeriods: readonly { entries: readonly Entry[] }[];
  sharedSettlements?: readonly TabSettlement[];
  sharedSettlementsByTab?: ReadonlyMap<string, readonly TabSettlement[]>;
};

function countsAsTally(entry: Entry): boolean {
  return (
    entry.tab?.kind === "entry" &&
    !entry.tab.voided &&
    entry.tab.status !== "disputed" &&
    entry.deleted_at == null
  );
}

function savedTallyInPeriod(
  savedId: string,
  entries: readonly Entry[],
  periods: readonly SharedDuePeriod[],
) {
  const entry = entries.find((row) => row.id === savedId);
  if (!entry) return null;
  const tab = entry.tab;
  if (
    !tab?.tab_id ||
    tab.by !== "me" ||
    !countsAsTally(entry) ||
    tab.removal_state === "pending" ||
    tab.proposal != null ||
    entry.settled_at != null ||
    entry.transfer_id != null ||
    entry.hawala_id != null ||
    entry.bill_balance
  )
    return null;

  const period = periods.find((period) => period.tab?.tab_id === tab.tab_id);
  const link = period?.tab;
  if (!period || !link || !joinedForReminders(link) || !canWriteSharedTallies(link)) return null;
  return { tab, period, link };
}

// Remember the local save while syncing the entry and any remote clearing.
export function savedSharedTally(
  savedId: string,
  entries: readonly Entry[],
  periods: readonly SharedDuePeriod[],
): TabLink | null {
  return savedTallyInPeriod(savedId, entries, periods)?.link ?? null;
}

// A confirmed Clear starts a new chapter on its own tab. Server sequence
// selects the chapter even if the customer backdated the new tally.
export function firstSharedTally(
  savedId: string,
  entries: readonly Entry[],
  periods: readonly SharedDuePeriod[],
): TabLink | null {
  const saved = savedTallyInPeriod(savedId, entries, periods);
  if (!saved) return null;
  const { tab, period, link } = saved;

  const markers =
    period.sharedSettlementsByTab?.get(link.tab_id) ??
    ((period.financialTab ?? link).tab_id === link.tab_id ? period.sharedSettlements : undefined);
  const throughSeq = Math.max(0, ...(markers ?? []).map((marker) => marker.through_seq));
  const savedSeq = tab.seq ?? 0;
  if (savedSeq > 0 && savedSeq <= throughSeq) return null;

  const earlierTally = (row: Entry) => {
    if (row.id === savedId || !countsAsTally(row) || row.tab?.local_pending) return false;
    if (row.tab?.tab_id !== link.tab_id) return throughSeq === 0;
    const seq = row.tab.seq ?? 0;
    return (throughSeq === 0 || seq > throughSeq) && (savedSeq <= 0 || seq <= savedSeq);
  };
  if (
    entries.some(earlierTally) ||
    (throughSeq === 0 &&
      periods.some((period) => period.priorPeriods.some((prior) => prior.entries.some(earlierTally))))
  )
    return null;
  return link;
}

export async function sharedDueRequest(
  link: TabLink,
  current: () => boolean,
  change?: SharedDueChange,
) {
  const session = await captureCurrentSession();
  if (
    !session.jwt ||
    !session.accountId ||
    session.accountId !== getSessionAccountIdSync() ||
    !current()
  )
    throw new SessionChangedError();
  const state = await tabDueReminder(session.jwt, link, change);
  return applyForCurrentSession(session, async () => {
    if (!current()) throw new SessionChangedError();
    return state;
  });
}

const OFFER_INTERVAL = 24 * 60 * 60 * 1000;

export async function claimSharedDueOffer(link: TabLink, entryId: string, current: () => boolean) {
  const owner = getSessionAccountIdSync();
  if (!owner || !current()) return false;
  const state = await sharedDueRequest(link, current);
  const offeredEntry =
    state.offer_entry_id === undefined ? state.suggested_entry_id : state.offer_entry_id;
  if (!state.can_set || state.reminder || offeredEntry !== entryId) return false;
  const db = await getDb();
  if (owner !== getSessionAccountIdSync() || !current()) return false;
  // Remember the latest offered chapter per tab. Claim it atomically across
  // screens, keeping the account cooldown for first-ever offers.
  const cooldown = `shared_due_offer:${owner}`;
  const relationship = `${cooldown}:${link.vault_id}:${link.relationship_id}`;
  const throughSeq = state.offer_chapter_seq ?? 0;
  const offer = throughSeq > 0 ? `${relationship}:${link.tab_id}` : relationship;
  const now = Date.now();
  const result = await db.runAsync(
    `WITH keys(k, v) AS (VALUES (?, ?), (?, ?))
     INSERT OR REPLACE INTO app_meta(key, value)
     SELECT k, v FROM keys WHERE NOT EXISTS (
       SELECT 1 FROM app_meta
       WHERE (key = ? AND CAST(value AS INTEGER) >= ?)
         OR (? = 0 AND key = ? AND CAST(value AS INTEGER) > ?)
     )`,
    cooldown,
    String(now),
    offer,
    String(throughSeq > 0 ? throughSeq : now),
    offer,
    throughSeq,
    throughSeq,
    cooldown,
    now - OFFER_INTERVAL,
  );
  return result.changes === 2 && current() && owner === getSessionAccountIdSync();
}
