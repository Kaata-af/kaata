// Everybody in the open kaata, for the Members pages. One snapshot in memory,
// shared by the list, a person's page and Kaata settings (which warms it), so a
// page has its people on its first frame.
//
// Who belongs here is decided by vault_members_mirror and by the server. What
// the server lists beside it (pictures, access, own roles, who said yes) is
// display evidence only and is never written into that table.
import {
  applyForCurrentSession,
  captureCurrentSession,
  type SessionSnapshot,
} from "./auth";
import { getAppMeta, getLocalSelf, setAppMeta } from "./db";
import {
  getActiveVaultId,
  getActiveVaultIdSyncMaybe,
  getDb,
  getSessionAccountIdSync,
  onAccountIdentityChanged,
} from "./db-tx";
import { t } from "./i18n";
import type { InventoryAccess } from "./inventory-access";
import { onLedgerApplied } from "./ledger-events";
import {
  isMemberCreditPermission,
  refreshMemberCreditPermissions,
  type MemberCreditPermission,
} from "./member-credit-permissions";
import {
  memberIdentityName,
  refreshMemberProfiles,
  type MemberRosterSnapshot,
} from "./member-profiles";
import { listMemberReadmissions, type MemberReadmission } from "./member-readmission";
import { openInvitations, readSentInvitations, type SentInvitation } from "./sent-invitations";
import { readVaultRole } from "./use-vault-role";
import {
  readCachedCustomRole,
  type CustomRolePermission,
  type CustomVaultRole,
} from "./vault-custom-role-policy";
import { readCustomRoles } from "./vault-custom-roles";
import type { VaultRole } from "./events";
import type { VaultVisibility } from "./vault-api";

export type OwnRole = {
  id: string | null;
  name: string;
  permissions?: CustomRolePermission[];
  visibility?: VaultVisibility;
};
export type MemberAccess = { daybook?: boolean; inventory?: InventoryAccess };

export type Person = {
  /** A UUID, or local:… for somebody without an account. */
  id: string;
  /** arriving: said yes on the server, not on this phone yet. */
  state: "member" | "arriving";
  self: boolean;
  role: VaultRole;
  name: string;
  email: string | null;
  picture: string | null;
  gold: boolean;
  online: boolean;
  /** The account a profile can be opened with. */
  profileId: string | null;
  /** Known to have no Kaata account yet. */
  noAccount: boolean;
  accepted: boolean;
  /** Since when a role change of this person has not left this phone. */
  unsentSince: number | null;
  /** Only the owner is told about other people's own roles. */
  ownRole: OwnRole | null;
  /** The server lists the same role as this phone. */
  roleArrived: boolean;
};

export type MembersSnapshot = {
  vaultId: string;
  accountId: string | null;
  identity: string;
  myRole: VaultRole;
  myOwnRole: CustomVaultRole | "unreadable" | null;
  people: Person[];
  returning: MemberReadmission[];
  returningSession: SessionSnapshot | null;
  returningFailed: boolean;
  invited: SentInvitation[];
  leaving: { id: string; name: string }[];
  access: Record<string, MemberAccess>;
  /** What the server last said about me. Empty when it hasn't. */
  myAccess: MemberAccess;
  credit: Record<string, MemberCreditPermission>;
  ownRoles: CustomVaultRole[] | null;
  ownRolesFailed: boolean;
  /** When the server last confirmed what people see. */
  checkedAt: number | null;
};

type MemberRow = {
  account_id: string;
  role: VaultRole;
  accepted_at: number | null;
  revoked_at: number | null;
  display_name: string | null;
  profile_name: string | null;
  has_profile: number;
  email: string | null;
};
type UnsentRow = { event_type: string; target_id: string; name: string | null; since: number };

/** What the server said last, kept for the next cold start (members_seen:…). */
type Seen = {
  /** Absent from the owner's last listing, only for this particular admission. */
  missing: Record<string, number>;
  access: Record<string, MemberAccess>;
  pictures: Record<string, string>;
  roleNames: Record<string, string>;
  owner: string | null;
  roles: CustomVaultRole[] | null;
  assigned: Record<string, string>;
  invited: SentInvitation[];
  checkedAt: number | null;
};
type Raw = {
  vaultId: string;
  accountId: string | null;
  identity: string;
  myRole: VaultRole;
  myOwnRole: MembersSnapshot["myOwnRole"];
  selfIds: string[];
  selfName: string | null;
  rows: MemberRow[];
  excluded: string[];
  unsent: UnsentRow[];
  credit: Record<string, MemberCreditPermission>;
  roster: MemberRosterSnapshot | null;
  seen: Seen;
  online: ReadonlySet<string>;
  returning: { session: SessionSnapshot; rows: MemberReadmission[] } | null;
  returningFailed: boolean;
  ownRolesFailed: boolean;
};

const nothingSeen = (): Seen => ({
  missing: {},
  access: {},
  pictures: {},
  roleNames: {},
  owner: null,
  roles: null,
  assigned: {},
  invited: [],
  checkedAt: null,
});
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const isLocal = (id: string) => id.startsWith("local:");

let revision = 0;
let raw: Raw | null = null;
let snapshot: MembersSnapshot | null = null;
let watchers = 0;
// The newest of each kind wins. A ledger change outdates everything read before it.
let loads = 0;
let authority = 0;
let rosters = 0;
let returns = 0;
let checkedServerAt = 0;
const listeners = new Set<() => void>();

/** Changes on every sign-in, sign-out and account change, also A → out → A. */
export function membersIdentity(): string {
  return `${revision}:${getSessionAccountIdSync() ?? ""}`;
}

export function subscribeMembers(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The people of the open kaata, only while kaata and account still match. */
export function peekMembers(): MembersSnapshot | null {
  return snapshot &&
    snapshot.vaultId === getActiveVaultIdSyncMaybe() &&
    snapshot.identity === membersIdentity()
    ? snapshot
    : null;
}

/** The same people as Members, while its confirmed list still belongs here. */
export function listedMemberCount(vaultId: string): number | null {
  const page = peekMembers();
  return page?.vaultId === vaultId && page.checkedAt != null && page.myRole === "owner"
    ? Math.max(1, page.people.length) : null;
}

/** Only these specific admissions were missing from the owner's server list. */
export async function confirmedGone(vaultId: string): Promise<Readonly<Record<string, number>>> {
  const viewer = getSessionAccountIdSync();
  if (!viewer || getActiveVaultIdSyncMaybe() !== vaultId) return {};
  const identity = membersIdentity();
  // Profile can open before Members has ever loaded in this process. Read
  // just its saved list, without starting a roster refresh or loading profiles.
  const cached = () => {
    const page = peekMembers();
    if (page?.vaultId !== vaultId || !raw) return null;
    return page.myRole === "owner" && raw.accountId === viewer ? raw.seen.missing : {};
  };
  const known = cached();
  if (known) return known;
  const seen = parseSeen(await getAppMeta(seenKey(viewer, vaultId)));
  if (!seen.missing || !Object.keys(seen.missing).length) return {};
  const [account, role] = await Promise.all([getAppMeta("account_id"), readVaultRole(vaultId, viewer)]);
  if (account !== viewer || role !== "owner" || membersIdentity() !== identity ||
      getActiveVaultIdSyncMaybe() !== vaultId) return {};
  return cached() ?? seen.missing;
}

export function clearMembers(): void {
  raw = snapshot = null;
  checkedServerAt = 0;
  loads++;
  authority++;
  rosters++;
  returns++;
}

onAccountIdentityChanged(() => {
  revision++;
  clearMembers();
  for (const listener of [...listeners]) listener();
});

/** Something changed what the server would say: ask again on the next focus. */
export function membersChanged(): void {
  checkedServerAt = 0;
}

function put(next: Raw): void {
  raw = next;
  snapshot = build(next);
  for (const listener of [...listeners]) listener();
}

function patch(vaultId: string, identity: string, change: (now: Raw) => Partial<Raw>): boolean {
  if (
    !raw ||
    raw.vaultId !== vaultId ||
    raw.identity !== identity ||
    membersIdentity() !== identity ||
    getActiveVaultIdSyncMaybe() !== vaultId
  )
    return false;
  put({ ...raw, ...change(raw) });
  return true;
}

// Apple's "Hide My Email" address identifies nobody a shopkeeper knows.
function visibleEmail(email: string | null): string | null {
  if (!email) return null;
  return /@privaterelay\.appleid\.com$/i.test(email) ? t("members.appleHiddenEmail") : email;
}

function build(now: Raw): MembersSnapshot {
  const { selfIds, seen } = now;
  // A manager's removal may not have reached the signed mirror here.
  // This is presentation only. Membership and authorization stay untouched.
  const rows = now.myRole === "owner" && getSessionAccountIdSync() === now.accountId
    ? now.rows.filter((row) => row.accepted_at !== seen.missing[row.account_id])
    : now.rows;
  const excluded = new Set(now.excluded);
  const viewer = getSessionAccountIdSync();
  const removedMyself =
    selfIds.some((id) => excluded.has(id)) &&
    !rows.some(
      (row) =>
        selfIds.includes(row.account_id) &&
        row.accepted_at != null &&
        !excluded.has(row.account_id),
    );
  const roster =
    viewer && now.roster?.viewerAccountId === viewer && !excluded.has(viewer) && !removedMyself
      ? now.roster.members
      : [];
  const localOwners = rows.filter((row) => row.role === "owner" && isLocal(row.account_id));
  const listedOwners = roster.filter((row) => row.role === "owner");
  // One local owner and one listed owner are the same person before and after
  // signing in. This only removes a second row; it never rewrites an id, moves
  // a role or changes who an action is about. Two owners are never merged.
  const alias =
    localOwners.length !== 1
      ? null
      : listedOwners.length === 1
        ? listedOwners[0].account_id
        : roster.length
          ? null
          : seen.owner;
  const listed = new Map(roster.map((row) => [row.account_id, row]));
  const known = new Set(rows.map((row) => row.account_id));
  const unsentRoles = new Map(
    now.unsent
      .filter((row) => row.event_type === "vault_member_role_changed")
      .map((row) => [row.target_id, row.since]),
  );
  const owner = now.myRole === "owner";

  // A new ordinary role clears the own role on the server, so one that starts
  // from another role than this person has now is over.
  const ownRole = (id: string, base: VaultRole): OwnRole | null => {
    // One that hasn't left this phone clears it as soon as it arrives.
    if (!owner || unsentRoles.has(id)) return null;
    const role = seen.roles?.find((candidate) => candidate.id === seen.assigned[id]);
    if (role) return role.base_role === base ? role : null;
    // The listing knows the name even when the roles themselves didn't load.
    return !seen.roles && seen.roleNames[id] ? { id: null, name: seen.roleNames[id] } : null;
  };
  const myOwn = typeof now.myOwnRole === "object" ? now.myOwnRole : null;
  const people = rows.map((row): Person => {
    const self = row.account_id === now.accountId || selfIds.includes(row.account_id);
    const local = isLocal(row.account_id);
    const profileId = local ? (row.role === "owner" ? alias : null) : row.account_id;
    const server = listed.get(row.account_id);
    return {
      id: row.account_id,
      state: "member",
      self,
      role: row.role,
      name: memberIdentityName(row, self, now.selfName),
      email: visibleEmail(row.email),
      // Whoever may no longer see this person's profile doesn't see the picture.
      picture: row.has_profile && profileId ? (seen.pictures[profileId] ?? null) : null,
      gold: !!profileId && listed.get(profileId)?.is_gold === true,
      online: !self && now.online.has(row.account_id),
      profileId: profileId && UUID.test(profileId) ? profileId : null,
      // An owner's account may just not be known here yet.
      noAccount:
        local &&
        !profileId &&
        !self &&
        (row.role !== "owner" || roster.length > 0 || seen.checkedAt != null),
      accepted: row.accepted_at != null,
      unsentSince: local ? null : (unsentRoles.get(row.account_id) ?? null),
      ownRole:
        row.role === "owner"
          ? null
          : self
            ? myOwn && myOwn.base_role === row.role
              ? myOwn
              : null
            : ownRole(row.account_id, row.role),
      roleArrived: server?.role === row.role && !unsentRoles.has(row.account_id),
    };
  });
  // Accepted on the server, its signed admission not here yet: shown, no action.
  for (const row of roster) {
    if (known.has(row.account_id) || excluded.has(row.account_id) || row.account_id === alias)
      continue;
    const self = row.account_id === now.accountId;
    people.push({
      id: row.account_id,
      state: "arriving",
      self,
      role: row.role,
      name: memberIdentityName(
        { ...row, has_profile: 1, profile_name: row.display_name },
        self,
        now.selfName,
      ),
      email: null,
      picture: row.picture_url ?? null,
      gold: row.is_gold === true,
      online: false,
      profileId: UUID.test(row.account_id) ? row.account_id : null,
      noAccount: false,
      accepted: true,
      unsentSince: null,
      ownRole: null,
      roleArrived: false,
    });
  }

  const staff = owner || now.myRole === "manager";
  const returning = owner ? (now.returning?.rows.filter((r) => !known.has(r.account_id)) ?? []) : [];
  const taken = new Set([
    ...people.map((person) => person.id),
    ...returning.map((request) => request.account_id),
  ]);
  return {
    vaultId: now.vaultId,
    accountId: now.accountId,
    identity: now.identity,
    myRole: now.myRole,
    myOwnRole: now.myOwnRole,
    people,
    returning,
    returningSession: now.returning?.session ?? null,
    returningFailed: owner && now.returningFailed,
    invited: staff && viewer ? openInvitations(seen.invited, taken, Date.now()) : [],
    leaving: owner
      ? now.unsent
          .filter(
            (row) =>
              row.event_type === "vault_member_removed" &&
              UUID.test(row.target_id) &&
              row.target_id !== now.accountId &&
              !taken.has(row.target_id),
          )
          .map((row) => ({
            id: row.target_id,
            name: row.name?.trim() || t("members.nameUnavailable"),
          }))
      : [],
    access: owner ? seen.access : {},
    myAccess: (now.accountId && seen.access[now.accountId]) || {},
    credit: now.credit,
    ownRoles: owner ? seen.roles : null,
    ownRolesFailed: owner && now.ownRolesFailed,
    checkedAt: seen.checkedAt,
  };
}

const seenKey = (viewer: string, vaultId: string) => `members_seen:${viewer}:${vaultId}`;

function parseSeen(value: string | null): Seen {
  try {
    const seen = JSON.parse(value ?? "null") as Partial<Seen> | null;
    return seen && typeof seen === "object" ? { ...nothingSeen(), ...seen } : nothingSeen();
  } catch {
    return nothingSeen();
  }
}

/** Keep it for the next start. It belongs to this sign-in (lib/auth.ts drops it). */
async function saveSeen(vaultId: string, session: SessionSnapshot): Promise<void> {
  const now = raw;
  if (!now || now.vaultId !== vaultId || !session.accountId) return;
  await applyForCurrentSession(session, async () => {
    if (raw?.vaultId === vaultId && raw.identity === now.identity)
      await setAppMeta(seenKey(session.accountId!, vaultId), JSON.stringify(raw.seen));
  }).catch(() => undefined);
}

async function whoAmI(): Promise<{ name: string | null; ids: string[] }> {
  try {
    const keys = await import("./mesh/device-key");
    // Best effort: readOwnDevicePubkeys answers from storage even when the key
    // can't be made ready, so a keychain hiccup must not lose my own row.
    await keys.ensureDeviceKey().catch(() => undefined);
    const [self, { buildLocalAccountId }] = await Promise.all([
      getLocalSelf(),
      import("./trust/account-id"),
    ]);
    const { current, retired } = await keys.readOwnDevicePubkeys();
    const ids = [current, ...retired].flatMap((key) => {
      try {
        return key ? [buildLocalAccountId(key)] : [];
      } catch {
        return []; // an unusable entry
      }
    });
    return { name: self?.name ?? null, ids };
  } catch {
    return { name: null, ids: [] };
  }
}

/** Reads this phone. "none" means that no kaata is open; "old" that something
 *  newer has started or the account or kaata has changed meanwhile. */
export async function loadMembers(): Promise<"loaded" | "none" | "old"> {
  const request = ++loads;
  const identity = membersIdentity();
  const vaultId = await getActiveVaultId();
  if (!vaultId) return request === loads ? "none" : "old";
  const accountId = await getAppMeta("account_id");
  const me = await whoAmI();
  const db = await getDb();
  const viewer = getSessionAccountIdSync();
  // My account plus the ids this phone had before signing in, as a JSON array.
  const callerIds = [accountId, ...me.ids].filter((id): id is string => !!id);
  const rows = await db.getAllAsync<MemberRow>(
    // Current authorized profiles override admission-time identity, including
    // an explicit empty name. Local-only peers keep their signed fallback.
    // Recheck both memberships before exposing any cached profile email.
    `SELECT vmm.account_id   AS account_id,
            vmm.role         AS role,
            vmm.accepted_at  AS accepted_at,
            vmm.revoked_at   AS revoked_at,
            CASE WHEN p.account_id IS NOT NULL THEN p.display_name
                 ELSE COALESCE(vmm.display_name, u.display_name) END AS display_name,
            p.display_name   AS profile_name,
            CASE WHEN p.account_id IS NULL THEN 0 ELSE 1 END AS has_profile,
            p.email          AS email
       FROM vault_members_mirror vmm
       LEFT JOIN users u ON u.account_id = vmm.account_id
       LEFT JOIN vault_member_profiles p
         ON p.vault_id = vmm.vault_id AND p.account_id = vmm.account_id
        AND p.viewer_account_id = ?
        AND vmm.accepted_at IS NOT NULL
        -- The caller's own row may still carry a pre-sign-in local: id.
        AND EXISTS (
          SELECT 1 FROM vault_members_mirror caller
           WHERE caller.vault_id = vmm.vault_id
             AND caller.account_id IN (SELECT value FROM json_each(?))
             AND caller.accepted_at IS NOT NULL AND caller.revoked_at IS NULL
        )
      WHERE vmm.vault_id = ?
        AND vmm.revoked_at IS NULL
      ORDER BY
        CASE vmm.role
          WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 WHEN 'editor' THEN 2
          WHEN 'clerk' THEN 3 ELSE 4 END,
        vmm.accepted_at ASC`,
    accountId,
    JSON.stringify(callerIds),
    vaultId,
  );
  const revoked = await db.getAllAsync<{ account_id: string }>(
    "SELECT account_id FROM vault_members_mirror WHERE vault_id = ? AND revoked_at IS NOT NULL",
    vaultId,
  );
  const unsent = await db.getAllAsync<UnsentRow>(
    `SELECT e.event_type AS event_type, e.target_id AS target_id,
            COALESCE(p.display_name, m.display_name) AS name, MIN(e.appended_at) AS since
       FROM event_log e
       LEFT JOIN vault_members_mirror m ON m.vault_id = e.vault_id AND m.account_id = e.target_id
       LEFT JOIN vault_member_profiles p
         ON p.vault_id = e.vault_id AND p.account_id = e.target_id AND p.viewer_account_id = ?
      WHERE e.vault_id = ?
        AND e.server_acked_at IS NULL AND e.rejected_at IS NULL AND e.tombstone_reason IS NULL
        AND e.event_type IN ('vault_member_removed', 'vault_member_role_changed')
      GROUP BY e.event_type, e.target_id`,
    accountId,
    vaultId,
  );
  const creditRows = await db.getAllAsync<{ account_id: string; credit_limit_override: string }>(
    "SELECT account_id, credit_limit_override FROM vault_member_credit_permissions WHERE vault_id = ?",
    vaultId,
  );
  const myRole = await readVaultRole(vaultId, accountId);
  const myOwnRole = await readCachedCustomRole(db, vaultId, accountId);
  const same = raw?.vaultId === vaultId && raw.identity === identity ? raw : null;
  const seen = same?.seen ?? (viewer ? parseSeen(await getAppMeta(seenKey(viewer, vaultId))) : nothingSeen());
  // An old load must not repaint a new account or kaata.
  const [vaultNow, accountNow] = await Promise.all([getActiveVaultId(), getAppMeta("account_id")]);
  if (
    request !== loads ||
    vaultNow !== vaultId ||
    accountNow !== accountId ||
    membersIdentity() !== identity
  )
    return "old";
  const before = raw?.vaultId === vaultId && raw.identity === identity ? raw : null;
  authority++;
  put({
    vaultId,
    accountId,
    identity,
    myRole,
    myOwnRole,
    selfIds: me.ids,
    selfName: me.name,
    rows,
    excluded: revoked.map((row) => row.account_id),
    unsent,
    credit: Object.fromEntries(
      creditRows.map((row) => [
        row.account_id,
        // A broken cached exception must never read as permission to go over.
        isMemberCreditPermission(row.credit_limit_override) ? row.credit_limit_override : "enforce",
      ]),
    ),
    roster: before?.roster ?? null,
    seen: before?.seen ?? seen,
    online: before?.online ?? new Set(),
    returning: before?.returning ?? null,
    returningFailed: before?.returningFailed ?? false,
    ownRolesFailed: before?.ownRolesFailed ?? false,
  });
  return "loaded";
}

/** Names, emails, pictures, access and open invitations: one answer of the server. */
async function refreshRoster(vaultId: string, session: SessionSnapshot): Promise<void> {
  const identity = membersIdentity();
  const request = ++rosters;
  try {
    await refreshMemberProfiles(vaultId, (roster) => {
      if (
        request !== rosters ||
        !roster.viewerAccountId ||
        roster.viewerAccountId !== getSessionAccountIdSync()
      )
        return;
      patch(vaultId, identity, (now) => ({ roster, seen: seenFrom(roster, now) }));
    });
  } catch (error) {
    // Refused is different from offline: what was allowed before goes at once.
    const status = (error as { status?: unknown } | null)?.status;
    if ((status === 401 || status === 403) && request === rosters)
      patch(vaultId, identity, () => ({ roster: null, seen: nothingSeen() }));
    else throw error;
  }
  if (request === rosters) await saveSeen(vaultId, session);
}

function seenFrom(roster: MemberRosterSnapshot, now: Raw): Seen {
  const next = nothingSeen();
  for (const row of roster.members) {
    next.access[row.account_id] = {
      daybook: row.can_access_transactions,
      inventory: row.inventory_access,
    };
    if (row.picture_url) next.pictures[row.account_id] = row.picture_url;
    if (row.custom_role_name) next.roleNames[row.account_id] = row.custom_role_name;
  }
  if (now.myRole === "owner" && roster.members.some(
    (member) => member.account_id === roster.viewerAccountId && member.role === "owner",
  )) {
    for (const row of now.rows) {
      const id = row.account_id;
      if (row.role !== "owner" && !isLocal(id) && row.accepted_at != null &&
          !now.selfIds.includes(id) && !next.access[id])
        next.missing[id] = row.accepted_at;
    }
  }
  if (roster.viewerAccess) next.access[roster.viewerAccountId] = roster.viewerAccess;
  const owners = roster.members.filter((row) => row.role === "owner");
  next.owner = owners.length === 1 ? owners[0].account_id : null;
  next.roles = now.seen.roles;
  next.assigned = now.seen.assigned;
  // An older server says nothing about invitations: keep the remembered ones.
  next.invited = readSentInvitations(roster.sentInvitations) ?? now.seen.invited;
  next.checkedAt = Date.now();
  return next;
}

/** People who left or were removed and accepted a new invitation. Owner only. */
export async function refreshReturning(vaultId: string, session: SessionSnapshot): Promise<void> {
  const identity = membersIdentity();
  if (raw?.vaultId !== vaultId || raw.myRole !== "owner" || !session.jwt) return;
  const request = ++returns;
  try {
    const rows = await listMemberReadmissions(vaultId, session);
    await applyForCurrentSession(session, async () => {
      if (request === returns)
        patch(vaultId, identity, () => ({ returning: { session, rows }, returningFailed: false }));
    });
  } catch {
    await applyForCurrentSession(session, async () => {
      if (request === returns)
        patch(vaultId, identity, () => ({ returning: null, returningFailed: true }));
    }).catch(() => undefined);
  }
}

/** After an uncertain answer nobody is offered again before a fresh list. */
export function forgetReturning(vaultId: string): void {
  returns++;
  patch(vaultId, membersIdentity(), () => ({ returning: null, returningFailed: false }));
}

export async function refreshOwnRoles(vaultId: string, session: SessionSnapshot): Promise<void> {
  const identity = membersIdentity();
  if (raw?.vaultId !== vaultId || raw.myRole !== "owner" || !session.jwt) return;
  try {
    const { roles, assignments } = await readCustomRoles(vaultId, session);
    const assigned = Object.fromEntries(assignments.map((row) => [row.account_id, row.role_id]));
    if (
      patch(vaultId, identity, (now) => ({
        seen: { ...now.seen, roles, assigned },
        ownRolesFailed: false,
      }))
    )
      await saveSeen(vaultId, session);
  } catch {
    patch(vaultId, identity, () => ({ ownRolesFailed: true }));
  }
}

/** The network part. Each request fails by itself; the last thing is a fresh
 *  read of this phone, also after a refusal, which clears cached emails. */
export async function refreshMembers(vaultId: string, ownRoles: boolean): Promise<void> {
  const session = await captureCurrentSession();
  if (session.jwt && session.accountId && getActiveVaultIdSyncMaybe() === vaultId) {
    const results = await Promise.allSettled([
      refreshRoster(vaultId, session),
      refreshMemberCreditPermissions(vaultId, session),
      refreshReturning(vaultId, session),
      ownRoles && (raw?.rows.length ?? 0) > 1 ? refreshOwnRoles(vaultId, session) : null,
    ]);
    if (results[0].status === "fulfilled") checkedServerAt = Date.now();
    else if (__DEV__) console.warn("[members] profile refresh failed", results[0].reason);
  }
  await loadMembers();
}

/** True when the server was asked a moment ago, by the page before this one. */
export function membersFresh(within: number): boolean {
  return !!peekMembers() && Date.now() - checkedServerAt < within;
}

/** Kaata settings reads the people before the Members page is opened. */
export async function warmMembers(vaultId: string): Promise<number | undefined> {
  if (getActiveVaultIdSyncMaybe() !== vaultId || watchers > 0) return;
  try {
    // A sync that lands in the middle outdates the first read.
    if ((await loadMembers()) === "old") await loadMembers();
    const mine = peekMembers()?.myRole;
    if ((mine === "owner" || mine === "manager") && !membersFresh(60_000) && !watchers)
      await refreshMembers(vaultId, true);
    return listedMemberCount(vaultId) ?? undefined;
  } catch (error) {
    if (__DEV__) console.warn("[members] warm-up failed", error);
  }
}

// ---------------------------------------------------------------------------
// While a page is open: who may still be shown, right after a ledger change.

let checking = false;
let checkAgain = false;

async function checkAuthorization(): Promise<void> {
  if (checking) {
    checkAgain = true;
    return;
  }
  checking = true;
  const request = authority;
  const scope = raw;
  try {
    const session = await captureCurrentSession();
    if (!scope || !session.jwt || session.accountId !== scope.accountId) return;
    await applyForCurrentSession(session, async () => {
      const db = await getDb();
      const seats = await db.getAllAsync<{
        account_id: string;
        accepted_at: number | null;
        revoked_at: number | null;
      }>(
        `SELECT account_id, accepted_at, revoked_at FROM vault_members_mirror WHERE vault_id = ?`,
        scope.vaultId,
      );
      // An older check must not undo a newer one.
      if (request !== authority) return;
      const accepted = new Set(
        seats
          .filter((seat) => seat.accepted_at != null && seat.revoked_at == null)
          .map((seat) => seat.account_id),
      );
      // My own seat may still carry the id from before signing in.
      const callerAccepted = [session.accountId!, ...scope.selfIds].some((id) => accepted.has(id));
      patch(scope.vaultId, scope.identity, (now) => ({
        excluded: seats.filter((seat) => seat.revoked_at != null).map((seat) => seat.account_id),
        rows: now.rows.map((row) =>
          (callerAccepted && accepted.has(row.account_id)) || (!row.email && !row.has_profile)
            ? row
            : { ...row, email: null, has_profile: 0, profile_name: null },
        ),
      }));
    });
  } catch (error) {
    if (__DEV__) console.warn("[members] authorization refresh failed", error);
  } finally {
    checking = false;
    if (checkAgain) {
      checkAgain = false;
      if (watchers > 0) void checkAuthorization();
    }
  }
}

// Outdates pending reads synchronously at commit, before an older query can
// repaint an email that is gone.
onLedgerApplied((vaultId) => {
  if (vaultId !== getActiveVaultIdSyncMaybe()) return;
  loads++;
  authority++;
  if (watchers > 0) void checkAuthorization();
});

/** While a Members page has the focus. */
export function watchMembers(): () => void {
  watchers++;
  return () => {
    watchers--;
  };
}

/** Whose phone was seen nearby a moment ago (lib/mesh/presence.ts). */
export async function refreshNearby(seenNow: (deviceId: string, now: number) => boolean) {
  const vaultId = getActiveVaultIdSyncMaybe();
  const identity = membersIdentity();
  if (!vaultId || !raw) return;
  try {
    const db = await getDb();
    const devices = await db.getAllAsync<{ account_id: string; device_id: string }>(
      `SELECT account_id, device_id FROM vault_device_registry
        WHERE vault_id = ? AND removed_at_ms IS NULL`,
      vaultId,
    );
    const now = Date.now();
    const online = new Set(
      devices
        .filter((row) => row.account_id && row.device_id && seenNow(row.device_id, now))
        .map((row) => row.account_id),
    );
    if (raw && (online.size || raw.online.size)) patch(vaultId, identity, () => ({ online }));
  } catch (error) {
    if (__DEV__) console.warn("[members] presence refresh failed", error);
  }
}

// ---------------------------------------------------------------------------
// What a change that the server has confirmed does to the picture on screen.

export async function noteAccess(
  vaultId: string,
  accountId: string,
  change: MemberAccess,
  session: SessionSnapshot,
): Promise<void> {
  rosters++; // a listing asked for before the change must not turn it back
  patch(vaultId, membersIdentity(), ({ seen }) => ({
    seen: { ...seen, access: { ...seen.access, [accountId]: { ...seen.access[accountId], ...change } } },
  }));
  await saveSeen(vaultId, session);
}

export async function noteOwnRole(
  vaultId: string,
  accountId: string,
  role: CustomVaultRole | null,
  session: SessionSnapshot,
): Promise<void> {
  patch(vaultId, membersIdentity(), ({ seen }) => {
    const assigned = { ...seen.assigned };
    if (role) assigned[accountId] = role.id;
    else delete assigned[accountId];
    const known = !role || seen.roles?.some((item) => item.id === role.id);
    return { seen: { ...seen, assigned, roles: known ? seen.roles : [...(seen.roles ?? []), role] } };
  });
  await saveSeen(vaultId, session);
}

export function noteCredit(vaultId: string, accountId: string, value: MemberCreditPermission) {
  loads++;
  patch(vaultId, membersIdentity(), ({ credit }) => ({ credit: { ...credit, [accountId]: value } }));
}

/** Does nothing when the session has changed. Not to be called from inside
 *  another session guard: they wait for each other. */
export async function noteInvitations(
  vaultId: string,
  session: SessionSnapshot,
  change: (invited: SentInvitation[]) => SentInvitation[],
): Promise<void> {
  const { accountId } = session;
  if (!accountId) return;
  await applyForCurrentSession(session, async () => {
    rosters++;
    const shown = patch(vaultId, membersIdentity(), ({ seen }) => ({
      seen: { ...seen, invited: change(seen.invited) },
    }));
    const key = seenKey(accountId, vaultId);
    if (shown && raw) return setAppMeta(key, JSON.stringify(raw.seen));
    // The add page can be opened without the list behind it.
    const seen = parseSeen(await getAppMeta(key));
    await setAppMeta(key, JSON.stringify({ ...seen, invited: change(seen.invited) }));
  }).catch(() => undefined);
}
