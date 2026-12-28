import { captureCurrentSession, SessionChangedError, type SessionSnapshot } from "./auth";
import { splitSearchQuery } from "./contacts-merge";
import { listActiveVaults } from "./db";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  getSessionAccountIdSync,
  isLimitedVault,
} from "./db-tx";
import { restrictedVisibility } from "./limited-access";
import { normalize, searchCustomerMatches } from "./search";
import { customerNumberSql } from "./customer-numbers";
import { reportBookAccess, TransactionAccessError, withBookStore } from "./transaction-store";
import { ApiError, listVaults } from "./vault-api";
import { parseVaultRole } from "./vault-roles";

export type AllKaataSearchResult = {
  key: string;
  vaultId: string;
  vaultName: string;
  personId: string;
  name: string;
  phone: string | null;
  customer_number?: string | null;
};

export type AllKaataScope = { accountId: string | null; activeVaultId: string | null };

export function currentSearchScope({ accountId, activeVaultId }: AllKaataScope): boolean {
  return (
    !!activeVaultId &&
    getAccountIdSync() === accountId &&
    getSessionAccountIdSync() === accountId &&
    getActiveVaultIdSyncMaybe() === activeVaultId &&
    !isLimitedVault(activeVaultId)
  );
}

// A short number without a match leaves the matcher's list as it is. Never
// interpret that or a name made entirely of formatting marks as "show all".
export function allKaataQuery(text: string) {
  const query = splitSearchQuery(text);
  return query.number || normalize(query.first + " " + query.last) ? query : null;
}

// A customer can have an independent relationship in several Kaatas. Use the
// pair as the matcher's relevance key as well as the list's navigation key.
type Candidate = AllKaataSearchResult & { id: string };
type Customer = Pick<AllKaataSearchResult, "personId" | "name" | "phone" | "customer_number">;
type Snapshot = { scope: AllKaataScope; binding: number; customers: Candidate[] };

export function matchAllKaataCustomers(
  snapshot: Snapshot,
  query: ReturnType<typeof allKaataQuery>,
): AllKaataSearchResult[] {
  if (!query || !currentSearchScope(snapshot.scope)) return [];
  const { people, relevanceById } = searchCustomerMatches(query, snapshot.customers);
  if (query.number && !relevanceById.size) return [];
  return people
    .filter((row) => !isLimitedVault(row.vaultId))
    .sort(
      (a, b) =>
        (relevanceById.get(b.key) ?? 0) - (relevanceById.get(a.key) ?? 0) ||
        a.name.localeCompare(b.name) ||
        a.vaultName.localeCompare(b.vaultName) ||
        a.key.localeCompare(b.key),
    );
}

// Only membership metadata crosses the network. Keep successful exclusions
// through a loss of connectivity, including an authoritative empty listing.
type Listing = Map<string, boolean> | null;
type Coverage = {
  account: string;
  binding: number;
  listing: Listing;
  pending?: Promise<Listing>;
};
let coverage: Coverage | undefined;

function allowedBooks(session: SessionSnapshot, refresh: boolean) {
  const account = session.accountId;
  const binding = session.bindingVersion;
  if (!account || !session.jwt) throw new SessionChangedError();
  if (coverage?.account !== account || coverage.binding !== binding)
    coverage = { account, binding, listing: null };
  const current = coverage;
  // A ledger event during the initial lookup must wait for its exclusions.
  // A late response must never overwrite a newer revocation.
  if (!refresh) return current.pending ?? current.listing;
  const request: Promise<Listing> = listVaults(session)
    .then(
      (listings) => {
        if (current.pending !== request) throw new SessionChangedError();
        current.listing = new Map(
          listings.map((v) => [
            v.vault_id,
            v.archived_at_ms == null &&
              !!parseVaultRole(v.role) &&
              !restrictedVisibility(v.visibility),
          ]),
        );
        return current.listing;
      },
      (error) => {
        if (current.pending !== request) throw new SessionChangedError();
        if (error instanceof SessionChangedError) throw error;
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          current.listing = new Map();
          throw error;
        }
        // Offline, use the same strict local seat checks as a single-book read.
        return current.listing;
      },
    )
    .finally(() => {
      if (current.pending === request) current.pending = undefined;
    });
  current.pending = request;
  return request;
}

/** A focus-scoped snapshot. Search text changes only filter these local rows. */
export async function readAllKaataCustomers(
  scope: AllKaataScope,
  refreshMembership = true,
  target?: { binding: number; result: AllKaataSearchResult },
): Promise<Snapshot> {
  const active = scope.activeVaultId;
  if (!active || !currentSearchScope(scope)) throw new TransactionAccessError();
  const session = await captureCurrentSession();
  const guest = session.accountId === null;
  if (
    session.accountId !== scope.accountId ||
    (guest && session.jwt !== null) ||
    !currentSearchScope(scope) ||
    (target && target.binding !== session.bindingVersion)
  )
    throw new SessionChangedError();
  const allowed = guest ? null : await allowedBooks(session, refreshMembership);
  // The session guard and projection mutex cover local reads only. In
  // particular, never hold either during the membership request above.
  return withBookStore(session, active, "read", async (db, activeCaps) => {
    // Signing out can clear both in-memory IDs while the database still
    // belongs to an account. reportBookAccess reads that persisted binding.
    if (!currentSearchScope(scope) || (guest && (activeCaps.owner || !activeCaps.isOwner)))
      throw new TransactionAccessError();
    const vaults = await listActiveVaults();
    const local = new Set(
      (
        await db.getAllAsync<{ id: string }>(
          `SELECT id FROM vaults WHERE archived_at IS NULL AND registered_with_server_at IS NULL${guest ? " AND account_id IS NULL" : ""}`,
        )
      ).map((v) => v.id),
    );
    const permitted = (id: string) =>
      !isLimitedVault(id) &&
      (guest ? local.has(id) : !allowed || (allowed.get(id) ?? local.has(id)));
    if (!vaults.some((v) => v.id === active) || !permitted(active))
      throw new TransactionAccessError();
    const customers: Candidate[] = [];
    for (const vault of vaults) {
      if ((target && target.result.vaultId !== vault.id) || !permitted(vault.id)) continue;
      try {
        // Checks accepted membership, revocation, account binding, custom
        // visibility and prior server denial without requiring cashbook access.
        const caps =
          vault.id === active ? activeCaps : await reportBookAccess(db, vault.id, session);
        if (guest && (caps.owner || !caps.isOwner)) continue;
      } catch (error) {
        if (error instanceof TransactionAccessError) continue;
        throw error;
      }
      // Read one private label per relationship without joining currency ledgers.
      const rows = await db.getAllAsync<Customer>(
        `SELECT DISTINCT u.id AS personId, u.display_name AS name, u.phone_e164 AS phone,
                ${customerNumberSql("r")} AS customer_number
           FROM relationships r JOIN users u ON u.id=r.user_b_id
          WHERE r.vault_id=? AND r.archived_at IS NULL AND u.archived_at IS NULL
            AND u.is_local_self=0${target ? " AND u.id=?" : ""}`,
        vault.id,
        ...(target ? [target.result.personId] : []),
      );
      for (const row of rows) {
        const key = JSON.stringify([vault.id, row.personId]);
        customers.push({ ...row, vaultId: vault.id, vaultName: vault.name, key, id: key });
      }
    }
    if (!currentSearchScope(scope)) throw new TransactionAccessError();
    return {
      scope,
      binding: session.bindingVersion,
      customers: customers.filter((row) => !isLimitedVault(row.vaultId)),
    };
  });
}
