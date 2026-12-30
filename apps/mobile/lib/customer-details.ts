// Read together with a customer's tallies and put on the screen with them: what I
// may do here, what hangs on each tally, who wrote it. So an opened tally has its
// buttons on the first frame, and nothing on the list appears a moment later.
//
// It only reads, and it never fails the page: what can't be read is left out.
import { getNetworkStateAsync } from "expo-network";
import { loadMemberNames, loadRelationshipAttribution, type EntryAttribution } from "./attribution";
import { getDb } from "./db-tx";
import { resolveAccountIdCandidates } from "./effective-account";
import { readCustomerFacts } from "./entry-facts";
import { recordRights, type EntryFacts, type RecordRights } from "./record-view";
import { notSentTally } from "./tabs/not-sent-sql";
import type { TabLink } from "./tabs/types";
import type { Entry } from "./types";
import { readVaultAction, readVaultRole } from "./use-vault-role";
import type { VaultRole } from "./vault-roles";

export type CustomerAccess = {
  role: VaultRole;
  canCreate: boolean;
  canAmend: boolean;
  canDelete: boolean;
  canEditPerson: boolean;
  canAddNote: boolean;
  canRemoveNote: boolean;
};

export type CustomerDetails = {
  /** The kaata, account and customer all of it belongs to. */
  scope: string;
  access: CustomerAccess;
  /** This person may open bills and hawalas. */
  books: boolean;
  /** The owner's name, for "ask …". null while this phone does not know it. */
  owner: string | null;
  facts: ReadonlyMap<string, EntryFacts>;
  attribution: ReadonlyMap<string, EntryAttribution>;
  /** Tallies that never reached the other side, with the code of the answer. Without
   *  the ones that were deleted from that list. null: it could not be read. */
  notSent: ReadonlyMap<string, string> | null;
};

export type DetailsRequest = {
  scope: string;
  vaultId: string;
  personId: string;
  accountId: string | null;
  entries: readonly Entry[];
  links: readonly TabLink[];
  /** The answer from before. Rows whose facts did not change stay the same. */
  previous?: CustomerDetails | null;
};

const NOBODY: CustomerDetails["attribution"] = new Map();
const NOTHING: CustomerDetails["facts"] = new Map();
/** Until the role was read. The data layer still says no to what is not allowed. */
const OWNER: CustomerAccess = {
  role: "owner",
  canCreate: true,
  canAmend: true,
  canDelete: true,
  canEditPerson: true,
  canAddNote: true,
  canRemoveNote: true,
};

async function readAccess(vaultId: string, accountId: string | null): Promise<CustomerAccess> {
  // The first one reads the role, the others find it already read.
  const canCreate = await readVaultAction(vaultId, accountId, "entry.create");
  const [canAmend, canDelete, canEditPerson, canAddNote, canRemoveNote, role] = await Promise.all([
    readVaultAction(vaultId, accountId, "entry.amend"),
    readVaultAction(vaultId, accountId, "entry.delete"),
    readVaultAction(vaultId, accountId, "person.rename"),
    readVaultAction(vaultId, accountId, "tally_note.add"),
    readVaultAction(vaultId, accountId, "tally_note.remove"),
    readVaultRole(vaultId, accountId),
  ]);
  return { role, canCreate, canAmend, canDelete, canEditPerson, canAddNote, canRemoveNote };
}

async function readPeople(
  { vaultId, accountId, entries }: DetailsRequest,
  selfIds: readonly string[],
): Promise<Pick<CustomerDetails, "owner" | "attribution">> {
  const members = await (
    await getDb()
  ).getAllAsync<{ account_id: string; role: string }>(
    "SELECT account_id,role FROM vault_members_mirror WHERE vault_id=? AND revoked_at IS NULL",
    vaultId,
  );
  // Alone in the kaata every tally is mine, and a name on each one is only noise.
  if (members.length < 2) return { owner: null, attribution: NOBODY };
  const owner = members.find((member) => member.role === "owner")?.account_id;
  const relationships = [
    ...new Set(entries.map((entry) => entry.relationship_id).filter(Boolean)),
  ];
  const [names, ...maps] = await Promise.all([
    loadMemberNames(vaultId),
    ...relationships.map((id) => loadRelationshipAttribution(vaultId, id, selfIds)),
  ]);
  return {
    owner: owner && !selfIds.includes(owner) ? (names.get(owner) ?? null) : null,
    attribution: new Map(maps.flatMap((map) => [...map])),
  };
}

/** By customer and not by account on the page: one that was closed before its first
 *  tally arrived isn't on it, and the line on Home counts what was refused there too. */
async function readNotSent({ vaultId, personId, accountId }: DetailsRequest) {
  const rows = await (
    await getDb()
  ).getAllAsync<{ id: string; reason: string }>(
    `SELECT f.id,f.reason FROM relationships r
       JOIN tab_links l ON l.relationship_id=r.id AND l.vault_id=r.vault_id
       JOIN tab_failed_ops f ON f.tab_id=l.tab_id AND f.vault_id=l.vault_id
      WHERE r.vault_id=? AND r.user_b_id=? AND ${notSentTally}`,
    vaultId,
    personId,
    accountId,
  );
  return new Map(rows.map((row) => [row.id, row.reason]));
}

/** A move that can't leave now says so. Not knowing counts as connected. */
async function isOffline(): Promise<boolean> {
  try {
    const state = await getNetworkStateAsync();
    return state.isConnected === false || state.isInternetReachable === false;
  } catch {
    return false;
  }
}

export async function readCustomerDetails(request: DetailsRequest): Promise<CustomerDetails> {
  const { scope, vaultId, personId, accountId, entries, links } = request;
  const previous = request.previous?.scope === scope ? request.previous : null;
  const warn = (part: string) => (error: unknown) => {
    console.warn(`[customer-details] ${part}`, error);
    return null;
  };
  const [access, notSent, people, read] = await Promise.all([
    readAccess(vaultId, accountId).catch(warn("role")),
    readNotSent(request).catch(warn("not sent")),
    resolveAccountIdCandidates(accountId)
      .then((ids) => readPeople(request, ids))
      .catch(warn("members")),
    isOffline()
      .then((offline) =>
        readCustomerFacts({
          vaultId,
          personId,
          entries,
          links,
          accountId,
          offline,
          previous: previous?.facts,
        }),
      )
      .catch(warn("facts")),
  ]);
  return {
    scope,
    access: access ?? previous?.access ?? OWNER,
    owner: people?.owner ?? previous?.owner ?? null,
    attribution: people?.attribution ?? previous?.attribution ?? NOBODY,
    books: read?.books ?? previous?.books ?? false,
    facts: read?.facts ?? previous?.facts ?? NOTHING,
    notSent: notSent ?? previous?.notSent ?? null,
  };
}

export function rightsOf({ access, books }: Pick<CustomerDetails, "access" | "books">): RecordRights {
  return recordRights({
    write: access.canCreate,
    amend: access.canAmend,
    delete: access.canDelete,
    books,
  });
}
