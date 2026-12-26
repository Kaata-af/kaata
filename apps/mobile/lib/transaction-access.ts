import type { SessionSnapshot } from "./auth";
import type { VaultListing } from "./vault-api";

// A membership role is not a grant. Never infer one from pre-upgrade
// transaction rows, old write permissions, or a previous login's response.
// Without internet after a restart there is no answer yet. Only then does a
// grant count that the server gave this same sign-in in the last two weeks.
type Decision = {
  binding: number;
  account: string;
  request: number;
  allowed: boolean;
  owner: boolean;
};
const decisions = new Map<string, Decision>();
const listeners = new Set<(vault: string) => void>();
let serial = 0;

export const beginTransactionCheck = () => ++serial;
export function onTransactionAccessChanged(listener: (vault: string) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const GRANT_LASTS_MS = 14 * 24 * 60 * 60_000;
export const grantKey = (vault: string, account: string) =>
  "book_transactions_grant:" + vault + ":" + account;
export const grantLasts = (given: string | null) =>
  given !== null && Math.abs(Date.now() - Number(given)) < GRANT_LASTS_MS;

export function canAccessTransactions(
  session: SessionSnapshot,
  vault: string,
  owner: boolean,
  remembered = false,
) {
  const decision = decisions.get(vault);
  if (
    !decision ||
    decision.account !== session.accountId ||
    decision.binding !== session.bindingVersion
  )
    return owner || (remembered && !!session.jwt);
  return decision.allowed && (owner || (!decision.owner && !!session.jwt));
}

export function setTransactionAccess(
  session: SessionSnapshot,
  vault: string,
  request: number,
  allowed: boolean,
  owner: boolean,
) {
  if (!session.accountId || !session.jwt) return;
  const previous = decisions.get(vault);
  if (previous && previous.request > request) return;
  const next = {
    binding: session.bindingVersion,
    account: session.accountId,
    request,
    allowed,
    owner,
  };
  decisions.set(vault, next);
  if (
    previous?.binding !== next.binding ||
    previous.account !== next.account ||
    previous.allowed !== allowed ||
    previous.owner !== owner
  )
    for (const listener of listeners) listener(vault);
}

export function applyTransactionListings(
  session: SessionSnapshot,
  request: number,
  listings: VaultListing[],
) {
  const listed = new Set<string>();
  for (const row of listings) {
    listed.add(row.vault_id);
    const owner = row.role === "owner";
    const visible =
      row.archived_at_ms == null &&
      (row.can_access_transactions === true || (owner && row.can_access_transactions == null));
    setTransactionAccess(session, row.vault_id, request, visible, owner);
  }
  for (const [id, previous] of decisions) {
    if (previous.account === session.accountId && !listed.has(id))
      setTransactionAccess(session, id, request, false, false);
  }
}
