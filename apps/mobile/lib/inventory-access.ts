import type { SessionSnapshot } from "./auth";
import type { InventoryAccess, VaultListing } from "./vault-api";
import { grantLasts } from "./transaction-access";
import { parseVaultRole, VAULT_ROLE_RANK, type VaultRole } from "./vault-roles";

export type { InventoryAccess } from "./vault-api";

type Decision = {
  binding: number;
  account: string;
  request: number;
  mode: InventoryAccess;
  owner: boolean;
};
const decisions = new Map<string, Decision>();
// `confirmed`: the first answer after a start allows what is already on the
// screen because of the last grant. Read again, but keep an open form.
type Listener = (vault: string, confirmed: boolean) => void;
const listeners = new Set<Listener>();
let serial = 0;

export const beginInventoryCheck = () => ++serial;

// The last answer that the server gave this same sign-in. Like the one for the
// daybook it counts for two weeks, and only until this start has its own.
export const stockGrantKey = (vault: string, account: string) =>
  "book_inventory_grant:" + vault + ":" + account;
export const stockGrant = (mode: InventoryAccess, now = Date.now()) => mode + ":" + now;
export function lastStockGrant(value: string | null): InventoryAccess | undefined {
  const [mode, given = ""] = value?.split(":") ?? [];
  return given && grantLasts(given) ? parseInventoryAccess(mode) : undefined;
}

export function onInventoryAccessChanged(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getInventoryAccess(
  session: SessionSnapshot,
  vault: string,
  owner: boolean,
  remembered: InventoryAccess = "hidden",
): InventoryAccess {
  const decision = decisions.get(vault);
  if (
    !decision ||
    decision.account !== session.accountId ||
    decision.binding !== session.bindingVersion
  )
    return owner ? "manage" : session.jwt ? remembered : "hidden";
  if (owner) return decision.mode;
  return !decision.owner && session.jwt ? decision.mode : "hidden";
}

export function setInventoryAccess(
  session: SessionSnapshot,
  vault: string,
  request: number,
  mode: InventoryAccess,
  owner: boolean,
) {
  if (!session.accountId || !session.jwt) return;
  const previous = decisions.get(vault);
  if (previous && previous.request > request) return;
  const next = {
    account: session.accountId,
    binding: session.bindingVersion,
    request,
    mode,
    owner,
  };
  decisions.set(vault, next);
  const first = previous?.account !== next.account || previous.binding !== next.binding;
  if (first || previous?.mode !== next.mode || previous.owner !== next.owner)
    for (const listener of listeners) listener(vault, first && mode !== "hidden");
}

export function parseInventoryAccess(value: unknown): InventoryAccess | undefined {
  switch (value) {
    case "hidden":
    case "view":
    case "use":
    case "manage":
    case "legacy":
      return value;
  }
}

export function inventoryAccessChoices(
  role: VaultRole,
): readonly Exclude<InventoryAccess, "legacy">[] {
  const rank = VAULT_ROLE_RANK[role];
  if (rank >= VAULT_ROLE_RANK.editor) return ["hidden", "view", "use", "manage"];
  if (rank >= VAULT_ROLE_RANK.clerk) return ["hidden", "view", "use"];
  return ["hidden", "view"];
}

export function applyInventoryListings(
  session: SessionSnapshot,
  request: number,
  listings: VaultListing[],
) {
  const listed = new Set<string>();
  for (const row of listings) {
    listed.add(row.vault_id);
    const role = parseVaultRole(row.role);
    const owner = role === "owner";
    const visibility = row.visibility;
    const limited =
      visibility &&
      (visibility.own_entries_only || visibility.hide_totals || visibility.hide_members);
    const mode = parseInventoryAccess(row.inventory_access);
    // A cloud listing must confirm a staff grant. A rollback to an earlier
    // server's payload, a limited role and a removed member all deny access.
    const effective =
      row.archived_at_ms != null || limited || !role
        ? "hidden"
        : owner
          ? "manage"
          : mode === "legacy" || (mode && inventoryAccessChoices(role).includes(mode))
            ? mode
            : "hidden";
    setInventoryAccess(session, row.vault_id, request, effective, owner);
  }
  for (const [id, previous] of decisions) {
    if (previous.account === session.accountId && !listed.has(id))
      setInventoryAccess(session, id, request, "hidden", false);
  }
}
