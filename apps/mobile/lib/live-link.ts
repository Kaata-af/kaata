import { randomUUID } from "expo-crypto";
import { getBackendUrl } from "./api";
import { currencyRequestHeaders } from "./currency-sync";
import {
  applyForCurrentSession,
  captureCurrentSession,
  sessionMatchesInstall,
  SessionChangedError,
} from "./auth";
import {
  getAppMetaSync,
  getDb,
  getInstallIdSync,
  getSessionAccountIdSync,
  isLimitedVault,
  setAppMetaInTx,
  type SQLiteTx,
} from "./db-tx";
import { restrictedVisibility } from "./limited-access";
import { applyEventMutex } from "./projection";
import { readCurrentTallyNoteRole } from "./tally-note-policy";
import { transactionUUID } from "./transaction-model";
import { readCachedCustomRole } from "./vault-custom-role-policy";

import {
  liveLinkRequest,
  validState,
  type Action,
  type LiveLinkReview,
  type LiveLinkReason,
  type LiveLinkResult,
  type LiveLinkState,
  type WireState,
} from "./live-link-model";
export type {
  LiveLinkAttempt,
  LiveLinkReview,
  LiveLinkReason,
  LiveLinkResult,
  LiveLinkState,
} from "./live-link-model";

const key = (account: string, vault: string, rel: string) => `live-link:${account}:${vault}:${rel}`;

// For the button's first render only. Never persist the bearer URL in SQLite,
// a backup or a signed event. Sharing always needs a fresh authorization.
function storedLink(
  vaultId: string,
  relationshipId: string,
): (LiveLinkState & { hidden: boolean }) | null {
  const account = getSessionAccountIdSync();
  if (!account || isLimitedVault(vaultId)) return null;
  try {
    const state = JSON.parse(getAppMetaSync(key(account, vaultId, relationshipId)) ?? "null");
    return typeof state?.active === "boolean" &&
      Number.isSafeInteger(state.generation) &&
      state.generation >= 0
      ? {
          active: state.active,
          showNotes: state.showNotes === true,
          generation: state.generation,
          hidden: state.hidden === true,
        }
      : null;
  } catch {
    return null;
  }
}

export function cachedLiveLink(vaultId: string, relationshipId: string): LiveLinkState | null {
  const state = storedLink(vaultId, relationshipId);
  if (!state || state.hidden) return null;
  const { active, showNotes, generation } = state;
  return { active, showNotes, generation };
}

// Count distinct affected tallies, not successive edits to the same one.
// The sale and hawala queues do not enter event_log until admission.
async function pending(db: SQLiteTx, vault: string, rel: string, account: string) {
  const row = await db.getFirstAsync<{ waiting: number; missing: number; localOnly: number }>(
    `WITH unsent AS (
       SELECT target_id,event_type FROM event_log
       WHERE vault_id=$vault AND relationship_id=$rel AND server_acked_at IS NULL
         AND rejected_at IS NULL AND tombstone_reason IS NULL
         AND (actor_account_id IS NULL OR actor_account_id IN ('',$account))
     ), affected AS (
       SELECT target_id FROM unsent WHERE event_type IN ('entry_created','entry_amended','entry_deleted')
       UNION SELECT coalesce(json_extract(o.payload,'$.entry_id'),o.id)
         FROM tab_outbox o JOIN tab_links t ON o.tab_id=t.tab_id AND o.vault_id=t.vault_id
         WHERE t.vault_id=$vault AND t.relationship_id=$rel AND o.op IN ('append','accept','dispute','void','proposal')
       UNION SELECT coalesce(json_extract(pending,'$.posting.entry'),json_extract(pending,'$.bill.entry_id'),id)
         FROM book_transactions WHERE vault_id=$vault AND account_id IN ('',$account) AND problem IS NULL AND pending IS NOT NULL
         AND (json_extract(pending,'$.posting.relationship')=$rel OR
           (json_extract(pending,'$.bill.relationship_id')=$rel AND json_extract(pending,'$.bill.entry_id') IS NOT NULL))
       UNION SELECT id FROM hawala_outbox WHERE vault_id=$vault AND account_id=$account AND status<>'refused'
         AND $rel IN (json_extract(input,'$.sender.relationship_id'),json_extract(input,'$.recipient.relationship_id'))
     ) SELECT (SELECT count(*) FROM affected) AS waiting,
       EXISTS(SELECT 1 FROM unsent WHERE event_type IN ('person_added','person_renamed','person_unarchived','entry_settled')) AS missing,
       EXISTS(SELECT 1 FROM vaults WHERE id=$vault AND registered_with_server_at IS NULL) AS localOnly`,
    { $vault: vault, $rel: rel, $account: account },
  );
  if (!row) throw new Error("unavailable");
  return row;
}

async function run(
  vault: string,
  rel: string,
  action?: Action,
  review?: LiveLinkReview | string,
): Promise<LiveLinkResult> {
  const { requestId, attempt } = liveLinkRequest(action, review, randomUUID);
  let waiting = 0;
  let suspended = false;
  let localOnly = false;
  const fail = (reason: LiveLinkReason): LiveLinkResult => ({
    ok: false,
    requestId,
    attempt,
    reason,
    waiting,
    cached:
      reason === "needs_internet" || reason === "not_synced" ? cachedLiveLink(vault, rel) : null,
  });
  if (action && !requestId) return fail("unavailable");
  if (!transactionUUID.test(vault) || !transactionUUID.test(rel)) return fail("unavailable");
  try {
    const session = await captureCurrentSession();
    const account = session.accountId;
    if (!account || !session.jwt || !sessionMatchesInstall(session, getInstallIdSync()))
      return fail("sign_in_needed");
    const cacheKey = key(account, vault, rel);
    const db = await getDb();
    const inspect = () =>
      applyForCurrentSession(session, () =>
        applyEventMutex.runExclusive(async () => {
          if (isLimitedVault(vault)) return "not_allowed" as const;
          const archived = await db.getFirstAsync<{ owner: number }>(
            `SELECT EXISTS(SELECT 1 FROM vault_members_mirror m
               WHERE m.vault_id=v.id AND m.account_id=? AND m.role='owner'
               AND m.accepted_at IS NOT NULL AND m.revoked_at IS NULL) AS owner
             FROM vaults v WHERE v.id=? AND v.archived_at IS NOT NULL`,
            account,
            vault,
          );
          if (archived) {
            if (!archived.owner || (action && action !== "off")) return "not_allowed" as const;
            suspended = true;
            return null;
          }
          const role = await readCurrentTallyNoteRole(db, vault, account);
          const custom = role === "owner" ? null : await readCachedCustomRole(db, vault, account);
          if (!role || custom === "unreadable" || restrictedVisibility(custom?.visibility))
            return "not_allowed" as const;
          // Never require the outbox to drain in order to stop publication.
          if (action === "off") return null;
          const setting = await db.getFirstAsync<{ value: string }>(
            "SELECT value FROM vault_settings WHERE vault_id=? AND key='share_bill_links'",
            vault,
          );
          if (action && setting?.value === "false") return "not_allowed" as const;
          const person = await db.getFirstAsync<{ archived_at: number | null }>(
            "SELECT archived_at FROM relationships WHERE vault_id=? AND id=?",
            vault,
            rel,
          );
          if (!person || (action && person.archived_at != null)) return "unavailable" as const;
          suspended = setting?.value === "false" || person.archived_at != null;
          if (suspended) return null;
          const status = await pending(db, vault, rel, account).catch((error) => {
            if (action === "notes_off") return null;
            throw error;
          });
          if (!status) return "not_synced" as const;
          waiting = status.waiting;
          localOnly = !!status.localOnly;
          return localOnly || status.missing || waiting ? ("not_synced" as const) : null;
        }),
      );
    const issue = await inspect();
    // A second phone can still discover and stop a link while uploads wait.
    // Return only the active flag in that case, never an out-of-date URL.
    if (issue && (issue !== "not_synced" || (action !== "notes_off" && (action || localOnly))))
      return fail(issue);
    const base = (await getBackendUrl()).replace(/\/$/, "");
    const path = `/v1/vaults/${vault}/live-links/${rel}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    let response: Response;
    let body: (WireState & { error_code?: string }) | null;
    try {
      response = await fetch(base + path, {
        method: action ? "POST" : "GET",
        headers: {
          ...(await currencyRequestHeaders(await getDb(), vault)),
          Authorization: "Bearer " + session.jwt,
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
        body: action
          ? JSON.stringify({
              action,
              request_id: requestId,
              expected_generation: attempt?.expectedGeneration,
            })
          : undefined,
        signal: controller.signal,
      });
      body = await response.json().catch(() => null);
    } catch {
      return await applyForCurrentSession(session, async () =>
        fail(action ? "needs_internet" : (issue ?? "needs_internet")),
      );
    } finally {
      clearTimeout(timer);
    }
    const changed = await inspect();
    if (changed && changed !== "not_synced") return fail(changed);
    const stale = response.status === 409 && body?.error_code === "link_changed";
    if (action && (response.status === 404 || stale)) {
      // A superseded request may have lost its reply. Refresh without
      // repeating the mutation or discarding the last known generation.
      const refreshed = await readLiveLink(vault, rel);
      return await applyForCurrentSession(session, async () => ({
        ...fail(stale ? "link_changed" : "unavailable"),
        waiting: refreshed.waiting,
        cached: refreshed.ok ? cachedLiveLink(vault, rel) : refreshed.cached,
      }));
    }
    return await applyForCurrentSession(session, async () => {
      const previous = storedLink(vault, rel);
      if (response.status === 401 || response.status === 403) {
        if (previous)
          await setAppMetaInTx(db, cacheKey, JSON.stringify({ ...previous, hidden: true }));
        return fail(response.status === 401 ? "sign_in_needed" : "not_allowed");
      }
      if (response.status === 409) return fail("not_synced");
      if (!response.ok || !validState(body, base, action)) return fail("unavailable");
      const state = {
        active: body.active,
        showNotes: body.show_notes,
        generation: body.generation,
      };
      if ((previous?.generation ?? 0) > state.generation) return fail("unavailable");
      await setAppMetaInTx(db, cacheKey, JSON.stringify(state));
      if (changed && action !== "notes_off") return fail(changed);
      return {
        ok: true,
        ...state,
        requestId,
        attempt,
        url: suspended || changed || (action === "notes_off" && issue) ? null : body.url,
        waiting,
      };
    });
  } catch (error) {
    return fail(error instanceof SessionChangedError ? "sign_in_needed" : "unavailable");
  }
}

export function readLiveLink(vaultId: string, relationshipId: string): Promise<LiveLinkResult> {
  return run(vaultId, relationshipId);
}

// Pass the generation shown at confirmation, or the returned attempt for a lost reply.
export function createLiveLink(
  vaultId: string,
  relationshipId: string,
  review: LiveLinkReview,
): Promise<LiveLinkResult> {
  return run(vaultId, relationshipId, "create", review);
}

export function renewLiveLink(
  vaultId: string,
  relationshipId: string,
  review: LiveLinkReview,
): Promise<LiveLinkResult> {
  return run(vaultId, relationshipId, "renew", review);
}

export function turnOffLiveLink(
  vaultId: string,
  relationshipId: string,
  requestId?: string,
): Promise<LiveLinkResult> {
  return run(vaultId, relationshipId, "off", requestId);
}

export function setLiveLinkNotes(
  vaultId: string,
  relationshipId: string,
  showNotes: false,
  requestId?: string,
): Promise<LiveLinkResult>;
export function setLiveLinkNotes(
  vaultId: string,
  relationshipId: string,
  showNotes: true,
  review: LiveLinkReview,
): Promise<LiveLinkResult>;
export function setLiveLinkNotes(
  vaultId: string,
  relationshipId: string,
  showNotes: boolean,
  review?: LiveLinkReview | string,
): Promise<LiveLinkResult> {
  return run(vaultId, relationshipId, showNotes ? "notes_on" : "notes_off", review);
}
