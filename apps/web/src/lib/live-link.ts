import {
  liveLinkRequest,
  validState,
  type Action,
  type LiveLinkReview,
  type LiveLinkReason,
  type LiveLinkResult,
  type LiveLinkState,
  type WireState,
} from "../../../mobile/lib/live-link-model";
import { BACKEND_URL } from "../env";
import { getWebSession, isSameWebSession, webRequest, WebApiError } from "./web-auth";
import { operationPeople } from "./web-operations";
import { outboxItems, outboxReady } from "./web-outbox";

export type {
  LiveLinkAttempt,
  LiveLinkReview,
  LiveLinkReason,
  LiveLinkResult,
  LiveLinkState,
} from "../../../mobile/lib/live-link-model";

function pending(vault: string, rel: string) {
  const entries = new Set<string>();
  let missing = false;
  for (const item of outboxItems()) {
    if (item.vault !== vault || (item.state !== "waiting" && item.state !== "uncertain")) continue;
    const op = item.op;
    if (op.action === "person-create" || op.action === "person-discovered") {
      if (item.provides.includes(rel)) missing = true;
      continue;
    }
    if (op.action === "records" && op.feed === "sales") {
      for (const { record } of op.changes) {
        if (record.bill?.relationship_id === rel && record.bill.entry_id)
          entries.add(record.bill.entry_id);
      }
      continue;
    }
    if (!operationPeople(op).includes(rel)) continue;
    switch (op.action) {
      case "entries-delete":
        for (const entry of op.entries) if (entry.relationship_id === rel) entries.add(entry.id);
        break;
      case "entry-move":
        entries.add(op.entry.relationship_id === rel ? op.entry.id : item.result || op.moveId);
        break;
      case "entry-edit":
        entries.add(op.entry.id);
        break;
      case "entry-create":
      case "shared":
      case "transfer":
      case "hawala":
        entries.add(item.result || item.id);
        break;
      case "people-archive":
      case "people-restore":
      case "person-settle":
      case "person-edit":
        missing = true;
    }
  }
  return { missing, waiting: entries.size };
}

// Do not retain URLs. An older completion must never undo a newer read or
// mutation, including when a superseded request has returned a 404.
const latest = new Map<string, LiveLinkState>();

async function run(
  vault: string,
  rel: string,
  action?: Action,
  review?: LiveLinkReview | string,
): Promise<LiveLinkResult> {
  const { requestId, attempt } = liveLinkRequest(action, review, () => crypto.randomUUID());
  const fail = (reason: LiveLinkReason, waiting = 0): Extract<LiveLinkResult, { ok: false }> => ({
    ok: false,
    requestId,
    attempt,
    reason,
    waiting,
    cached: null,
  });
  if (action && !requestId) return fail("unavailable");
  const session = getWebSession();
  if (!session) return fail("sign_in_needed");
  const key = `${session.account_id}:${vault}:${rel}`;
  const current = () => isSameWebSession(getWebSession(), session);
  const blocked = () => {
    if (action === "off") return null;
    const { missing, waiting } = pending(vault, rel);
    return missing || waiting ? fail("not_synced", waiting) : null;
  };
  try {
    if (action !== "off" && action !== "notes_off" && !(await outboxReady(session)))
      return fail("unavailable");
    if (!current()) return fail("sign_in_needed");
    const issue = blocked();
    if (issue && action && action !== "notes_off") return issue;
    const data = await webRequest<WireState>(
      `/v1/vaults/${encodeURIComponent(vault)}/live-links/${encodeURIComponent(rel)}`,
      action
        ? {
            method: "POST",
            body: JSON.stringify({
              action,
              request_id: requestId,
              expected_generation: attempt?.expectedGeneration,
            }),
          }
        : {},
    );
    // Hiding is already effective even if the persisted queue failed to load.
    const unknown = action === "notes_off" && !(await outboxReady(session).catch(() => false));
    if (!current()) return fail("sign_in_needed");
    if (!validState(data, BACKEND_URL, action)) return fail("unavailable");
    if ((latest.get(key)?.generation ?? 0) > data.generation) return fail("unavailable");
    const state = { active: data.active, showNotes: data.show_notes, generation: data.generation };
    latest.set(key, state);
    const changed = blocked();
    if (changed && action !== "notes_off") return { ...changed, cached: state };
    return {
      ok: true,
      ...state,
      requestId,
      attempt,
      url: unknown || changed || (action === "notes_off" && issue) ? null : data.url,
      waiting: changed?.waiting ?? 0,
    };
  } catch (error) {
    if (!current()) return fail("sign_in_needed");
    if (error instanceof WebApiError) {
      if (error.status === 0)
        return action ? fail("needs_internet") : (blocked() ?? fail("needs_internet"));
      if (error.status === 401) return fail("sign_in_needed");
      if (error.status === 403) return fail("not_allowed");
      const stale = error.status === 409 && error.code === "link_changed";
      if (action && (error.status === 404 || stale)) {
        const refreshed = await readLiveLink(vault, rel);
        if (!current()) return fail("sign_in_needed");
        return {
          ...fail(stale ? "link_changed" : "unavailable", refreshed.waiting),
          cached: refreshed.ok ? (latest.get(key) ?? null) : refreshed.cached,
        };
      }
      if (error.status === 409) return blocked() ?? fail("not_synced");
    }
    return fail("unavailable");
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
