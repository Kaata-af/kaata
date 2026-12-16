import { applyForCurrentSession, captureCurrentSession, SessionChangedError } from "../auth";
import { getDb, getSessionAccountIdSync } from "../db-tx";
import type { Entry } from "../types";
import { tabDueReminder, type SharedDueChange } from "./api";
import { canWriteSharedTallies } from "./recording-mode";
import type { TabLink } from "./types";

export function joinedForReminders(link: TabLink): boolean {
  return link.closed_at == null && link.other_joined_at != null && link.unjoined_invitation !== 1;
}

// The save handoff is local. A pull, a review, an opening balance, and the
// first entry in another currency must never start a fresh conversation.
export function firstSharedTally(
  savedId: string,
  entries: readonly Entry[],
  periods: readonly { tab: TabLink | null; priorPeriods: readonly { entries: Entry[] }[] }[],
): TabLink | null {
  const entry = entries.find((row) => row.id === savedId);
  if (!entry) return null;
  const tab = entry.tab;
  if (
    !tab?.tab_id ||
    tab.by !== "me" ||
    tab.kind !== "entry" ||
    tab.voided ||
    tab.status === "disputed" ||
    tab.removal_state === "pending" ||
    entry.settled_at != null ||
    entry.deleted_at != null
  )
    return null;
  const otherTally = (row: Entry) => row.id !== savedId && row.tab?.kind === "entry";
  if (
    entries.some(otherTally) ||
    periods.some((period) => period.priorPeriods.some((prior) => prior.entries.some(otherTally)))
  )
    return null;
  const link = periods.find((period) => period.tab?.tab_id === tab.tab_id)?.tab;
  return link && joinedForReminders(link) && canWriteSharedTallies(link) ? link : null;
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
  if (!state.can_set || state.reminder || state.suggested_entry_id !== entryId) return false;
  const db = await getDb();
  if (owner !== getSessionAccountIdSync() || !current()) return false;
  // Claim both keys atomically, even with two customer screens on the stack.
  // No tally data goes into preferences. Dismissal requires no further write.
  const cooldown = `shared_due_offer:${owner}`;
  const relationship = `${cooldown}:${link.vault_id}:${link.relationship_id}`;
  const now = Date.now();
  const result = await db.runAsync(
    `WITH keys(k) AS (VALUES (?), (?))
     INSERT OR REPLACE INTO app_meta(key, value)
     SELECT k, ? FROM keys WHERE NOT EXISTS (
       SELECT 1 FROM app_meta WHERE key = ? OR (key = ? AND CAST(value AS INTEGER) > ?)
     )`,
    cooldown,
    relationship,
    String(now),
    relationship,
    cooldown,
    now - OFFER_INTERVAL,
  );
  return result.changes === 2 && current() && owner === getSessionAccountIdSync();
}
