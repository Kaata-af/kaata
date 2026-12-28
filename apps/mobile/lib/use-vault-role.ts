// React hook surface for vault role + permission checks.
//
// Phase 2: every call resolves to 'owner' — either because (a) there's no
// vault_members_mirror row (local-only or pre-sign-in install), or (b) the
// single row that does exist is the signed-in self as owner. The hook
// nevertheless does the SELECT, because Phase 4 will start producing
// editor / viewer rows via incoming vault_member_* events from sync, and we
// want zero call-site churn at that point.
//
// The hook intentionally does NOT live in vault-roles.ts because that file
// must remain consumable from non-React contexts (the future pre-append
// guard inside event-log.ts is plain TS). Hooks here, pure logic there.

import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { getAccountIdSync, getDb, onAccountIdentityChanged } from "./db-tx";
import { resolveAccountIdCandidates } from "./effective-account";
import { keepSame } from "./keep-same";
import { useLedgerRefresh } from "./ledger-events";
import { invalidateRoleGateCache } from "./projection/role-gate";
import { readCurrentTallyNoteRole } from "./tally-note-policy";
import { canPerformAction, type VaultAction, type VaultRole } from "./vault-roles";
import { customRoleAllowsAction, readCachedCustomRole } from "./vault-custom-role-policy";

// Process-local cache. Account resets and applied membership/device events
// clear it and refresh any mounted role consumers.
const roleCache = new Map<string, { accountId: string | null; role: VaultRole }>();
type CustomRole = Awaited<ReturnType<typeof readCachedCustomRole>>;
const customCache = new Map<string, { accountId: string | null; custom: CustomRole }>();
/** Never use the hook's optimistic local-owner fallback for a shared write. */
function peekVaultRole(vaultId: string, accountId: string | null): VaultRole | null {
  const cached = roleCache.get(vaultId);
  return !deferredRoleNotifications && cached?.accountId === accountId ? cached.role : null;
}
const roleInvalidationListeners = new Set<(vaultId?: string) => void>();
let deferredRoleNotifications = 0;
const pendingRoleNotifications = new Set<string | undefined>();
let roleReadEpoch = 0;
let roleReadsSettled: Promise<void> | null = null;
let settleRoleReads: (() => void) | null = null;

function notifyRoleInvalidated(vaultId?: string): void {
  for (const listener of roleInvalidationListeners) {
    try {
      listener(vaultId);
    } catch (err) {
      if (__DEV__) console.warn("[vault-role] invalidation listener failed", err);
    }
  }
}

/** Cache invalidation remains immediate for the next gate in a transaction;
 * mounted consumers re-read only after the whole transaction settles. */
export async function withDeferredVaultRoleNotifications<T>(work: () => Promise<T>): Promise<T> {
  if (deferredRoleNotifications === 0) {
    roleReadEpoch++;
    roleReadsSettled = new Promise<void>((resolve) => {
      settleRoleReads = resolve;
    });
  }
  deferredRoleNotifications++;
  try {
    return await work();
  } finally {
    deferredRoleNotifications--;
    if (deferredRoleNotifications === 0) {
      roleReadEpoch++;
      const settle = settleRoleReads;
      settleRoleReads = null;
      roleReadsSettled = null;
      settle?.();
      const pending = [...pendingRoleNotifications];
      pendingRoleNotifications.clear();
      if (pending.includes(undefined)) notifyRoleInvalidated();
      else for (const vaultId of pending) notifyRoleInvalidated(vaultId);
    }
  }
}

export function invalidateVaultRoleCache(vaultId?: string): void {
  roleReadEpoch++;
  if (vaultId) customCache.delete(vaultId);
  else customCache.clear();
  if (vaultId) roleCache.delete(vaultId);
  else roleCache.clear();
  // Phase 8 D-ROLE-ENFORCEMENT-MOBILE: chain through to the projection
  // role-gate cache so an in-flight delta-sync batch can't observe a
  // stale role across the mirror update boundary.
  invalidateRoleGateCache(vaultId);
  // Clearing a Map alone does not update a screen that stays focused while a
  // remote role change applies. Notify its role reads before accepting writes.
  if (deferredRoleNotifications > 0) pendingRoleNotifications.add(vaultId);
  else notifyRoleInvalidated(vaultId);
}

/** Calls back whenever a role on this phone may have changed. */
export function onVaultRoleInvalidated(listener: (vaultId?: string) => void): () => void {
  roleInvalidationListeners.add(listener);
  return () => {
    roleInvalidationListeners.delete(listener);
  };
}

function useLiveRoleRefresh(
  vaultId: string | null,
  reread: (invalidate?: boolean, routineRecheck?: boolean) => () => void,
): void {
  const latestCancel = useRef<(() => void) | null>(null);
  const refresh = useCallback(
    (invalidate = true, routineRecheck = false) => {
      latestCancel.current?.();
      const cancel = reread(invalidate, routineRecheck);
      latestCancel.current = cancel;
      return cancel;
    },
    [reread],
  );
  useEffect(() => {
    // Opening a page is a routine look, like coming back to it.
    refresh(true, true);
    const invalidated = (changedVaultId?: string) => {
      if (!changedVaultId || changedVaultId === vaultId) refresh();
    };
    roleInvalidationListeners.add(invalidated);
    // Signing out, or a sign-in that ended, with the page open: the last answer was
    // for that account, and nothing else asks again.
    const stopAccount = onAccountIdentityChanged(() => refresh());
    let previous = AppState.currentState;
    const sub = AppState.addEventListener("change", (next) => {
      const resumed = previous !== "active" && next === "active";
      previous = next;
      if (resumed) refresh(true, true);
    });
    return () => {
      latestCancel.current?.();
      roleInvalidationListeners.delete(invalidated);
      stopAccount();
      sub.remove();
    };
  }, [vaultId, refresh]);
  useFocusEffect(useCallback(() => refresh(true, true), [refresh]));
  // The projection invalidates inside its transaction; re-read after the
  // committed notification as well. Burst applies share one coalesced read.
  useLedgerRefresh(vaultId, () => {
    refresh(false);
  });
}

// Empty-mirror fallback. Returns 'owner' so single-user installs (every
// Phase 2 install) and never-signed-in installs get unrestricted access.
// Phase 4's sync engine is the only thing that will ever produce a non-owner
// row, so until then the fallback path is what every caller actually hits.
const LOCAL_OWNER_DEFAULT: VaultRole = "owner";

async function readRoleFromDb(vaultId: string, accountId: string | null): Promise<VaultRole> {
  return readStableRole(
    () => readRoleSnapshotFromDb(vaultId, accountId),
    (role) => roleCache.set(vaultId, { accountId, role }),
  );
}

async function readStableRole<T>(read: () => Promise<T>, publish?: (role: T) => void): Promise<T> {
  // A read already awaiting SQLite can overlap an atomic handover on Expo's
  // shared connection. Never publish that intermediate snapshot. Retry after
  // the batch commits or rolls back; no projection mutex nesting is needed.
  for (;;) {
    if (roleReadsSettled) await roleReadsSettled;
    const epoch = roleReadEpoch;
    const role = await read();
    if (deferredRoleNotifications === 0 && epoch === roleReadEpoch) {
      publish?.(role);
      return role;
    }
  }
}

async function readRoleSnapshotFromDb(
  vaultId: string,
  accountId: string | null,
): Promise<VaultRole> {
  // Resolve EVERY id that represents me — the Google account_id AND the
  // deterministic device-key id. A kaata you were paired into keys your
  // vault_members_mirror row by the DEVICE-KEY id, but once you sign in the
  // passed accountId is the GOOGLE id. Looking up by the Google id alone missed
  // the device-keyed row, fell through to the owner default, and showed/gated a
  // paired EDITOR (or VIEWER) as OWNER. Matching against all of my ids reads my
  // TRUE role. A solo install with no mirror row still falls through to
  // LOCAL_OWNER_DEFAULT (local-only-must-keep-working invariant).
  // (Matee: "kaata settings always say owner ... even when I'm an editor".)
  const candidates = await resolveAccountIdCandidates(accountId);
  if (candidates.length === 0) return LOCAL_OWNER_DEFAULT;
  const db = await getDb();
  const placeholders = candidates.map(() => "?").join(",");
  // Revoked rows are SELECTED (no revoked_at filter) so "removed from this
  // vault" is distinguishable from "no row ever existed" — only the latter may
  // fall through to the owner default (local-only-must-keep-working invariant).
  // Filtering revoked rows out made a member whose vault_member_removed had
  // applied locally (leaveVaultRouted; pull inside the removal window) resolve
  // to zero rows → 'owner', rendering owner affordances for a vault they left.
  const rows = await db.getAllAsync<MemberRow>(
    `SELECT account_id, role, revoked_at FROM vault_members_mirror
     WHERE vault_id = ? AND account_id IN (${placeholders})`,
    vaultId,
    ...candidates,
  );
  return roleOf(rows, candidates);
}

type MemberRow = { account_id: string; role: VaultRole; revoked_at: number | null };

/** My role, from every membership row of one kaata that stands for me. */
function roleOf(rows: MemberRow[], candidates: string[]): VaultRole {
  if (rows.length === 0) return LOCAL_OWNER_DEFAULT;
  const active = rows.filter((r) => r.revoked_at == null);
  if (active.length === 0) {
    // Every row for me is revoked: I was removed. VaultRole has no 'revoked'
    // value (adding one would ripple through every role switch in app/vault/*),
    // so return the most-restricted role instead. This only shapes UI — the
    // pre-append role-gate and the server both refuse a revoked member's
    // writes regardless.
    return "viewer";
  }
  // Usually exactly one row. If a corrupted dual-id state has several, prefer
  // the one for my primary (passed) id, else the first — deterministic, and it
  // reflects my actual granted role rather than over-assuming owner.
  const primary = candidates[0];
  const chosen = active.find((r) => r.account_id === primary) ?? active[0];
  return chosen.role;
}

/**
 * Imperative (non-hook) read of the active user's role on `vaultId` — the
 * same resolution useVaultRole / useActiveVaultWriteCaps render from, for
 * data-layer guards that run inside an async flow rather than a component
 * (lib/tabs/link.ts checks entry.create / entry.amend before touching the
 * tab outbox). Same local-owner default, same full-candidate-set matching.
 */
export async function readVaultRole(vaultId: string, accountId: string | null): Promise<VaultRole> {
  return readRoleFromDb(vaultId, accountId);
}

/** The same answer for many kaatas at once, in one query instead of one each. */
export async function readVaultRoles(
  vaultIds: readonly string[],
  accountId: string | null,
): Promise<Map<string, VaultRole>> {
  return readStableRole(async () => {
    const candidates = await resolveAccountIdCandidates(accountId);
    const rows =
      vaultIds.length === 0 || candidates.length === 0
        ? []
        : await (await getDb()).getAllAsync<MemberRow & { vault_id: string }>(
            `SELECT vault_id, account_id, role, revoked_at FROM vault_members_mirror
              WHERE vault_id IN (${vaultIds.map(() => "?").join(",")})
                AND account_id IN (${candidates.map(() => "?").join(",")})`,
            ...vaultIds,
            ...candidates,
          );
    return new Map(
      vaultIds.map((id) => [
        id,
        roleOf(
          rows.filter((row) => row.vault_id === id),
          candidates,
        ),
      ]),
    );
  }, (roles) => {
    for (const [id, role] of roles) roleCache.set(id, { accountId, role });
  });
}

// Primer for the cache. auth.ts calls this after seeding vault_members_mirror
// so the first render of useVaultRole after sign-in returns 'owner' without
// a SELECT.
export function primeVaultRoleCache(vaultId: string, role: VaultRole): void {
  roleCache.set(vaultId, { accountId: getAccountIdSync(), role });
}

/**
 * Resolves the active user's role within the given vault.
 *
 * Returns 'owner' synchronously on first render if the cache is hot OR if
 * the vault has no mirror row (local-only default). Otherwise returns
 * 'owner' as a safe initial value and re-renders once the SELECT completes.
 *
 * Phase 2 callers should treat the return value as informational only —
 * write affordances are unconditional. Phase 4 will flip UI gates onto
 * useVaultPermission(...).
 */
export function useVaultRole(vaultId: string, accountId: string | null): VaultRole {
  const initial = peekVaultRole(vaultId, accountId) ?? LOCAL_OWNER_DEFAULT;
  const [role, setRole] = useState<VaultRole>(initial);
  const generation = useRef(0);

  // Re-read on focus, not only when args change: an ownership transfer
  // completed on the members screen changes THIS user's role without
  // changing (vaultId, accountId), and the mount-only read left settings
  // screens showing stale owner-only affordances until remount.
  const reread = useCallback(() => {
    let cancelled = false;
    const run = ++generation.current;
    readRoleFromDb(vaultId, accountId)
      .then((r) => {
        if (cancelled || run !== generation.current) return;
        setRole(r);
      })
      .catch(() => {
        // Read failure → leave the safe 'owner' default in place. A transient
        // DB hiccup must never silently lock the user out of their own data
        // (local-only-must-keep-working invariant).
      });
    return () => {
      cancelled = true;
      if (run === generation.current) generation.current++;
    };
  }, [vaultId, accountId]);

  useLiveRoleRefresh(vaultId, reread);

  return role;
}

/**
 * Sugar for the common UI-gate pattern. Phase 2: always returns true
 * (because role resolves to 'owner' and the PERMISSIONS table grants
 * everything to owners). Phase 4: returns false for editor/viewer on
 * restricted actions, and screens can render a "View only" chip instead
 * of a Save button.
 */
export function useVaultPermission(
  vaultId: string,
  accountId: string | null,
  action: VaultAction,
): boolean {
  const role = useVaultRole(vaultId, accountId);
  const [allowed, setAllowed] = useState<{ vaultId: string; accountId: string; action: VaultAction; value: boolean } | null>(null);
  const reread = useCallback(() => {
    let cancelled = false;
    if (accountId) {
      void readStableRole(
        async () => readCachedCustomRole(await getDb(), vaultId, accountId),
        (custom) => customCache.set(vaultId, { accountId, custom }),
      )
        .then((custom) => {
          if (!cancelled && getAccountIdSync() === accountId) {
            setAllowed({ vaultId, accountId, action, value: customRoleAllowsAction(custom, action) });
          }
        })
        .catch(() => {});
    }
    return () => { cancelled = true; };
  }, [vaultId, accountId, action]);
  useLiveRoleRefresh(vaultId, reread);
  const current = allowed?.vaultId === vaultId && allowed.accountId === accountId && allowed.action === action;
  return canPerformAction(role, action) && (role === "owner" || !current || allowed.value);
}

function readPermissions(vaultId: string, accountId: string | null) {
  return readStableRole(
    async () => ({
      role: await readRoleSnapshotFromDb(vaultId, accountId),
      custom: await readCachedCustomRole(await getDb(), vaultId, accountId),
    }),
    ({ role, custom }) => {
      roleCache.set(vaultId, { accountId, role });
      customCache.set(vaultId, { accountId, custom });
    },
  );
}

function allowsAction(role: VaultRole, custom: CustomRole, action: VaultAction): boolean {
  return canPerformAction(role, action) && (role === "owner" || customRoleAllowsAction(custom, action));
}

export async function readVaultAction(
  vaultId: string, accountId: string | null, action: VaultAction,
): Promise<boolean> {
  const { role, custom } = await readPermissions(vaultId, accountId);
  return allowsAction(role, custom, action);
}

export function peekVaultAction(
  vaultId: string, accountId: string | null, action: VaultAction,
): boolean | null {
  const role = peekVaultRole(vaultId, accountId);
  if (!role) return null;
  if (role === "owner" || !canPerformAction(role, action)) return canPerformAction(role, action);
  const cached = customCache.get(vaultId);
  return cached?.accountId === accountId ? allowsAction(role, cached.custom, action) : null;
}

// Shared tallies have additional server checks, including the same custom
// role restrictions as private tallies.
function writeCaps(role: VaultRole, custom: CustomRole) {
  const allows = (action: VaultAction) => allowsAction(role, custom, action);
  return {
    canCreate: allows("entry.create"),
    canAmend: allows("entry.amend"),
    canDelete: allows("entry.delete"),
    canAddPerson: allows("person.add"),
    canEditPerson: allows("person.rename"),
    canManageGroups: allows("group.manage"),
    canConfigureCredit: allows("credit.configure"),
    /** Settings of the kaata, and with them the numbers of customers who are there already. */
    canChangeSettings: allows("vault.rename"),
    canAmendShared: allows("entry.amend"),
    canCreateShared: allows("entry.create"),
    role,
  };
}

const unresolvedCaps = {
  ...writeCaps("owner", null),
  canConfigureCredit: false,
  canChangeSettings: false,
};

// What was read last for this kaata and account. Every change of a role clears it
// before anybody is told, so an answer from here is never an older right.
function peekWriteCaps(
  vaultId: string | null,
  accountId: string | null,
): ReturnType<typeof writeCaps> | null {
  const role = vaultId ? peekVaultRole(vaultId, accountId) : null;
  if (!vaultId || !role) return null;
  if (role === "owner") return writeCaps(role, null);
  const cached = customCache.get(vaultId);
  return cached?.accountId === accountId ? writeCaps(role, cached.custom) : null;
}

export function useActiveVaultWriteCaps(vaultId: string | null): ReturnType<typeof writeCaps> & {
  /** True only after the role for this exact vault was read successfully.
   * Consumers offering optional write/phone-book flows can wait for it. */
  resolved: boolean;
  /** Presentation only: Home's Find/Add launcher always opens Search, even
   * while optional write controls fail closed during a routine recheck. */
  recheckingCanAddPerson: boolean;
} {
  const [caps, setCaps] = useState<ReturnType<typeof writeCaps> & {
    resolvedVaultId: string | null | undefined;
    resolvedAccountId?: string | null;
    presentationVaultId?: string | null;
  }>(() => {
    const accountId = getAccountIdSync();
    const known = peekWriteCaps(vaultId, accountId);
    return known
      ? { ...known, resolvedVaultId: vaultId, resolvedAccountId: accountId }
      : { ...unresolvedCaps, resolvedVaultId: undefined };
  });
  const generation = useRef(0);
  const reread = useCallback(
    (invalidate = true, routineRecheck = false) => {
      let cancelled = false;
      const run = ++generation.current;
      const accountId = getAccountIdSync();
      // Coming back to a page or to the app is no reason to doubt what is known:
      // the buttons, the badge and the offers on it stay where they are while the
      // role is read again. A changed role has cleared it, then everything waits.
      const known = peekWriteCaps(vaultId, accountId);
      if (known && routineRecheck) {
        invalidate = false;
        setCaps((previous) =>
          previous.resolvedVaultId === vaultId && previous.resolvedAccountId === accountId
            ? previous
            : { ...known, resolvedVaultId: vaultId, resolvedAccountId: accountId },
        );
      }
      // Fail closed for optional write/phone-book flows throughout the new read,
      // including an in-place downgrade while this screen is continuously open.
      if (invalidate)
        setCaps((previous) => ({
          ...previous,
          resolvedVaultId: undefined,
          presentationVaultId:
            routineRecheck && previous.resolvedAccountId === accountId
              ? previous.resolvedVaultId ?? previous.presentationVaultId
              : undefined,
        }));
      const current = () =>
        !cancelled && run === generation.current && getAccountIdSync() === accountId;
      const cancel = () => {
        cancelled = true;
        if (run === generation.current) generation.current++;
      };
      if (!vaultId) {
        setCaps({
          ...unresolvedCaps,
          resolvedVaultId: null,
          resolvedAccountId: accountId,
        });
        return cancel;
      }
      // A background role event still invalidates permission immediately. The
      // resume listener pays the database read before restoring those controls.
      if (AppState.currentState !== "active") return cancel;
      readPermissions(vaultId, accountId)
        .then(({ role, custom }) => {
          if (current()) {
            // The same answer again draws nothing again.
            setCaps((previous) =>
              keepSame(previous, {
                ...writeCaps(role, custom),
                resolvedVaultId: vaultId,
                resolvedAccountId: accountId,
              }),
            );
          }
        })
        .catch(() => {
          // Never lock the user out on a transient DB error (local-only invariant).
          if (current())
            setCaps({
              ...unresolvedCaps,
              resolvedVaultId: undefined,
            });
        });
      return cancel;
    },
    [vaultId],
  );
  useLiveRoleRefresh(vaultId, reread);
  const { resolvedVaultId, resolvedAccountId, presentationVaultId, ...permissions } = caps;
  const sameAccount = resolvedAccountId === getAccountIdSync();
  return {
    ...permissions,
    resolved: resolvedVaultId === vaultId && sameAccount,
    recheckingCanAddPerson:
      vaultId != null && presentationVaultId === vaultId && sameAccount && permissions.canAddPerson,
  };
}

/** Back-compat sugar: the append capability (hides creation for viewers). */
export function useActiveVaultCanWrite(vaultId: string | null): boolean {
  return useActiveVaultWriteCaps(vaultId).canCreate;
}

/** Notes use active membership, including viewers. Keep both actions hidden
 * during a scope change, revocation refresh or database read failure. */
export function useTallyNoteAccess(vaultId: string | null): {
  canAddTallyNote: boolean;
  canRemoveTallyNote: boolean;
} {
  const [snapshot, setSnapshot] = useState<{
    vaultId: string;
    accountId: string | null;
    role: VaultRole | null;
    custom: Awaited<ReturnType<typeof readCachedCustomRole>>;
  } | null>(null);
  const generation = useRef(0);
  const reread = useCallback(
    (invalidate = true) => {
      const run = ++generation.current;
      if (invalidate) setSnapshot(null);
      if (!vaultId || AppState.currentState !== "active") return () => {};
      const accountId = getAccountIdSync();
      void readStableRole(async () => {
        const db = await getDb();
        return {
          role: await readCurrentTallyNoteRole(db, vaultId, accountId),
          custom: await readCachedCustomRole(db, vaultId, accountId),
        };
      })
        .then(({ role, custom }) => {
          if (run === generation.current && getAccountIdSync() === accountId)
            setSnapshot({ vaultId, accountId, role, custom });
        })
        .catch(() => {});
      return () => {
        if (run === generation.current) generation.current++;
      };
    },
    [vaultId],
  );
  useLiveRoleRefresh(vaultId, reread);
  const current =
    snapshot && snapshot.vaultId === vaultId && snapshot.accountId === getAccountIdSync()
      ? snapshot
      : null;
  const role = current?.role;
  return {
    canAddTallyNote: role != null && canPerformAction(role, "tally_note.add") && (role === "owner" || customRoleAllowsAction(current?.custom ?? null, "tally_note.add")),
    canRemoveTallyNote: role != null && canPerformAction(role, "tally_note.remove") && (role === "owner" || customRoleAllowsAction(current?.custom ?? null, "tally_note.remove")),
  };
}

// Re-exported for callers that want the pure function without pulling in
// the hook surface (e.g. inside imperative handlers).
export { canPerformAction } from "./vault-roles";
