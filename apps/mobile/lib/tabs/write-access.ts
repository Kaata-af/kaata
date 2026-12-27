import { AppState } from "react-native";
import {
  captureCurrentSession,
  getSessionBindingVersion,
  onSessionBindingChanged,
  peekSessionBinding,
  sessionMatchesInstall,
} from "../auth";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  getInstallIdSync,
  isSessionEnded,
} from "../db-tx";
import { onVaultRoleInvalidated, peekVaultAction, readVaultAction } from "../use-vault-role";
import { getTabLink } from "./db";
import { onTabApplied } from "./events";
import { canWriteSharedTallies, isTabRecordingMode } from "./recording-mode";
import { syncTab } from "./sync";
import type { TabLink } from "./types";

export type SharedWriteAction = "entry.create" | "entry.amend" | "entry.delete";
export type SharedWriteAccess =
  | { can: true }
  | {
      can: false;
      reason:
        | "signed_out"
        | "session_unreadable"
        | "one_way_reader"
        | "mode_unknown"
        | "role"
        | "closed"
        | "update_needed"
        | "scope_changed";
    };

function linkRefusal(link: TabLink, action: SharedWriteAction): SharedWriteAccess | null {
  // A closed review book still allows the author to take back an unanswered row.
  if (
    link.closed_at != null &&
    !(action === "entry.delete" && (link.recording_mode ?? "review") === "review")
  )
    return { can: false, reason: "closed" };
  if (link.recording_mode != null && !isTabRecordingMode(link.recording_mode))
    return { can: false, reason: "update_needed" };
  if (link.recording_mode_known !== 0 && !canWriteSharedTallies(link))
    return { can: false, reason: "one_way_reader" };
  return null;
}

function currentLinkRefusal(
  link: TabLink,
  fresh: TabLink | null,
  action: SharedWriteAction,
): SharedWriteAccess | null {
  if (
    !fresh ||
    fresh.role !== link.role ||
    fresh.relationship_id !== link.relationship_id ||
    fresh.currency !== link.currency
  )
    return { can: false, reason: "scope_changed" };
  return (
    linkRefusal(fresh, action) ??
    (fresh.recording_mode_known === 0 ? { can: false, reason: "mode_unknown" } : null)
  );
}

function forRole(allowed: boolean): SharedWriteAccess {
  return allowed ? { can: true } : { can: false, reason: "role" };
}

// An async pull may resolve an older link while the screen still holds it.
// Keep the newer snapshot only until the next apply or session change.
let resolvedLinks = new WeakMap<TabLink, TabLink | null>();
function forgetLinks() {
  resolvedLinks = new WeakMap();
}
onTabApplied(forgetLinks);
onSessionBindingChanged(forgetLinks);

/** First render only. No SQLite, SecureStore or network access. Subscribe
 * and follow with a read even when the cached answer is affirmative. */
export function peekSharedWriteAccess(
  link: TabLink,
  action: SharedWriteAction = "entry.create",
): SharedWriteAccess | null {
  const refusal = linkRefusal(link, action);
  if (refusal) return refusal;
  const session = peekSessionBinding();
  if (!session) return isSessionEnded() ? { can: false, reason: "signed_out" } : null;
  if (typeof session === "string") return { can: false, reason: session };
  const vault = getActiveVaultIdSyncMaybe();
  if (!vault) return null;
  if (vault !== link.vault_id || !session.accountId || getAccountIdSync() !== session.accountId)
    return { can: false, reason: "scope_changed" };
  try {
    if (session.installId !== getInstallIdSync()) return { can: false, reason: "scope_changed" };
  } catch {
    return null; // install cache has not been primed yet
  }
  const fresh = resolvedLinks.get(link);
  const current = currentLinkRefusal(link, fresh === undefined ? link : fresh, action);
  if (current) return current;
  const allowed = peekVaultAction(link.vault_id, session.accountId, action);
  return allowed === null ? null : forRole(allowed);
}

/** Local preflight only. Use getTallyChangeCapabilities for the individual
 * row. Direct edits need entry.amend, removals and voids need entry.delete.
 * Only call this for a shared leg, never a private entry. */
export async function readSharedWriteAccess(
  link: TabLink,
  action: SharedWriteAction = "entry.create",
): Promise<SharedWriteAccess> {
  const refusal = linkRefusal(link, action);
  if (refusal) return refusal;
  const session = await captureCurrentSession().catch(() => null);
  if (!session) return { can: false, reason: "session_unreadable" };
  if (!session.jwt) return { can: false, reason: "signed_out" };
  if (!sessionMatchesInstall(session, getInstallIdSync()))
    return { can: false, reason: "scope_changed" };
  const changed = () =>
    getActiveVaultIdSyncMaybe() !== link.vault_id ||
    getAccountIdSync() !== session.accountId ||
    getSessionBindingVersion() !== session.bindingVersion;
  if (changed()) return { can: false, reason: "scope_changed" };

  let fresh = await getTabLink(link.tab_id, link.vault_id);
  if (fresh?.recording_mode_known === 0 && !changed()) {
    // Match knownRecordingLink: try the authoritative pull before refusing.
    await syncTab(link.tab_id, link.vault_id);
    fresh = await getTabLink(link.tab_id, link.vault_id);
  }
  if (changed()) return { can: false, reason: "scope_changed" };
  resolvedLinks.set(link, fresh);
  const current = currentLinkRefusal(link, fresh, action);
  if (current) return current;
  const allowed = await readVaultAction(link.vault_id, session.accountId, action);
  if (changed()) return { can: false, reason: "scope_changed" };
  return forRole(allowed);
}

/** Subscribe before the first read. Re-read after the binding commits, on
 * foreground unlock, and when a pull or a role change affects this link. */
export function onSharedWriteAccessChanged(link: TabLink, refresh: () => void): () => void {
  const binding = onSessionBindingChanged(refresh);
  const role = onVaultRoleInvalidated((id) => {
    if (!id || id === link.vault_id) refresh();
  });
  const tab = onTabApplied((event) => {
    if (event.tabId === link.tab_id && event.vaultId === link.vault_id) refresh();
  });
  const state = AppState.addEventListener("change", (next) => {
    if (next === "active") refresh();
  });
  return () => {
    binding();
    role();
    tab();
    state.remove();
  };
}
