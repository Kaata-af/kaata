import { useSyncExternalStore } from "react";
import {
  creditAlertObservationPaused,
  onLedgerRestoreStarted,
  onCreditAlertObservationResumed,
} from "./credit-alert-observation";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  getAppMetaSync,
  getFirstRowSync,
  getInstallIdSync,
  isLimitedVault,
  onAccountIdentityChanged,
  onBookContextChanged,
  onLimitedAccessChanged,
} from "./db-tx";
import { onLedgerApplied } from "./ledger-events";
import { restrictedVisibility } from "./limited-access";
import { buildLocalAccountId } from "./trust/account-id";
import { onVaultRoleInvalidated } from "./use-vault-role";
import {
  customRoleCacheKey,
  parseCachedCustomRole,
  customRoleAllowsAction,
} from "./vault-custom-role-policy";
import { canPerformAction, parseVaultRole } from "./vault-roles";

export type CustomerScope = Readonly<{
  vaultId: string;
  accountId: string | null;
  installId: string;
  membership: string;
  epoch: number;
  revision: number;
  canEditPerson: boolean;
}>;

let epoch = 0;
let revision = 0;
let cached: CustomerScope | null = null;
const listeners = new Set<() => void>();
export function onCustomerScopeChanged(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function notify() {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      /* Rendering cannot interrupt a write. */
    }
  }
}
function reset() {
  epoch++;
  cached = null;
  notify();
}
onAccountIdentityChanged(reset);
onLimitedAccessChanged(reset);
onBookContextChanged(reset);
onLedgerRestoreStarted(reset);
onCreditAlertObservationResumed(reset);
onVaultRoleInvalidated((vault) => {
  if (vault && vault !== getActiveVaultIdSyncMaybe()) return;
  // A rolled-back edit also clears the role cache. Keep the original scope
  // if a new read proves this is still exactly the same active membership.
  const previous = cached;
  cached = null;
  if (previous && customerScope()?.membership === previous.membership) {
    cached = previous;
    return;
  }
  reset();
});
onLedgerApplied((vault) => {
  if (vault !== getActiveVaultIdSyncMaybe()) return;
  revision++;
  if (cached) cached = Object.freeze({ ...cached, revision });
  notify();
});

// Mirror readCurrentTallyNoteRole's precedence, including a pre-sign-in
// local owner. A revoked primary seat always beats a device-key fallback.
// Signing out never changes whose kaata this is: app_meta.account_id outlives the
// session, as in resolveAccountIdCandidates. 3.2.0 left it out, and a signed-out
// owner saw "Loading…" for ever.
function membership(vault: string, current: string | null) {
  const account = current ?? (getAppMetaSync("account_id") || null);
  const ids: string[] = account ? [account] : [];
  const retired: unknown = JSON.parse(getAppMetaSync("retired_device_pubkeys") ?? "[]");
  for (const key of [
    getAppMetaSync("mesh_device_ed25519_pubkey"),
    ...(Array.isArray(retired) ? retired : []),
  ]) {
    if (typeof key !== "string") continue;
    try {
      ids.push(buildLocalAccountId(key));
    } catch {
      /* Unusable retired key. */
    }
  }
  const row = getFirstRowSync<{
    account_id: string | null;
    registered_with_server_at: number | null;
    seats: number;
    member: string | null;
    role: string | null;
    accepted_at: number | null;
    revoked_at: number | null;
  }>(
    `SELECT v.account_id,v.registered_with_server_at,
       EXISTS(SELECT 1 FROM vault_members_mirror WHERE vault_id=v.id) AS seats,
       m.account_id AS member,m.role,m.accepted_at,m.revoked_at
     FROM vaults v LEFT JOIN vault_members_mirror m ON m.vault_id=v.id AND m.account_id=(
       SELECT c.value FROM json_each(?) c JOIN vault_members_mirror s
         ON s.account_id=c.value AND s.vault_id=v.id ORDER BY c.key LIMIT 1)
     WHERE v.id=? AND v.archived_at IS NULL`,
    JSON.stringify(ids),
    vault,
  );
  if (!row) return null;
  // Nobody's seat was saved here, and the kaata belongs to no other account. Then
  // it is this phone's own, and its customers stay readable.
  const own = !row.seats && (row.account_id == null || ids.includes(row.account_id));
  const role = own && row.registered_with_server_at == null
    ? "owner"
    : row.accepted_at != null && row.revoked_at == null
      ? parseVaultRole(row.role)
      : null;
  if (!role && !own) return null;
  const custom =
    account && role !== "owner"
      ? parseCachedCustomRole(getAppMetaSync(customRoleCacheKey(vault, account)))
      : null;
  if (custom === "unreadable" || restrictedVisibility(custom?.visibility)) return null;
  return {
    membership: JSON.stringify([row.member, row.accepted_at, role, custom]),
    canEditPerson:
      !!role && canPerformAction(role, "person.rename") && customRoleAllowsAction(custom, "person.rename"),
  };
}

/** Capture before starting a read. A removed member never falls back to a cached list. */
export function customerScope(vaultId = getActiveVaultIdSyncMaybe()): CustomerScope | null {
  if (
    !vaultId ||
    vaultId !== getActiveVaultIdSyncMaybe() ||
    creditAlertObservationPaused() ||
    isLimitedVault(vaultId)
  )
    return null;
  try {
    // The account that ledger writes are checked against, also when signed out.
    const accountId = getAccountIdSync();
    const installId = getInstallIdSync();
    if (
      cached &&
      cached.vaultId === vaultId &&
      cached.accountId === accountId &&
      cached.installId === installId
    )
      return cached;
    const seat = membership(vaultId, accountId);
    if (!seat) return null;
    return (cached = Object.freeze({ vaultId, accountId, installId, epoch, revision, ...seat }));
  } catch {
    return null;
  }
}
export function belongsToOpenKaata(
  scope: CustomerScope | null | undefined,
): scope is CustomerScope {
  if (!scope) return false;
  const active = customerScope(scope.vaultId);
  return (
    !!active &&
    active.accountId === scope.accountId &&
    active.installId === scope.installId &&
    active.membership === scope.membership &&
    active.epoch === scope.epoch
  );
}
export function currentAmounts(scope: CustomerScope | null | undefined): boolean {
  return belongsToOpenKaata(scope) && scope.revision === revision;
}
export function useCustomerScope(): CustomerScope | null {
  return useSyncExternalStore(onCustomerScopeChanged, customerScope, () => null);
}
export function canRestorePerson(
  scope: CustomerScope | null,
  caps: { resolved: boolean; canEditPerson: boolean },
) {
  return caps.resolved && caps.canEditPerson && belongsToOpenKaata(scope) && scope.canEditPerson;
}
