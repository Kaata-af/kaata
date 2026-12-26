import { toAsciiDigits } from "./mobile-domain";
import { webSessionRequest, WebApiError, type WebSession } from "./web-auth";
import {
  parseProfileActivityCalendar,
  type ProfileActivityCalendarData,
} from "./web-profile-activity";
import { isDirectoryID } from "./web-routes";

export type DirectoryPerson = {
  accountId: string;
  name: string;
  username?: string;
  pictureUrl?: string;
  isFriend: boolean;
  isGold: boolean;
  relationshipId?: string;
};

type DirectoryPage = { people: DirectoryPerson[]; hasMore: boolean };
type Friendship = { state: "none" } | { state: "incoming" | "outgoing" | "friends"; id: string };
export type MemberRole = "manager" | "editor" | "clerk" | "viewer";
/** What already happened between this person and the open kaata. */
export type ProfileLinks = {
  tally?: "pending" | "active" | "declined";
  invitedAs?: MemberRole;
  memberAs?: MemberRole | "owner";
};
export type DirectoryProfile = {
  person: DirectoryPerson;
  friendship: Friendship;
  links: ProfileLinks;
  canReceiveRequests: boolean;
  activityCalendar: ProfileActivityCalendarData | null;
};

export function peopleDirectoryQuery(input: string): string {
  const query = toAsciiDigits(input).trim().replace(/\s+/g, " ");
  const term = query.replace(/^@/, "");
  if (Array.from(term).length < 2 || Array.from(query).length > 80) return "";
  if (/^[+\d ().-]+$/.test(term)) {
    const digits = term.replace(/\D/g, "");
    // Leave national phone interpretation and eight-digit account ID matching to
    // the server, so the same input can match either without guessing a country.
    if (digits.length < 7 || digits.length > (term.startsWith("00") ? 17 : 15)) return "";
  }
  return query;
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function invalidReply(): never {
  throw new WebApiError("Unreadable directory response", 502, "invalid_response");
}

// Only Google sign-in brings a photo, and the page may load pictures from no
// other place (see the workspace policy in the Caddyfile). Ask for a sharp one.
function pictureUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2048) return undefined;
  return /^https:\/\/[\w-]+\.googleusercontent\.com\/[\w\-./=]+$/.test(value)
    ? value.replace(/=s96-c$/, "=s256-c")
    : undefined;
}

function directoryPerson(value: unknown, scoped: boolean): DirectoryPerson | null {
  const row = object(value);
  if (!row || !isDirectoryID(row.account_id) || typeof row.name !== "string") return null;
  return {
    accountId: row.account_id,
    name: row.name.trim(),
    username: typeof row.username === "string" ? row.username.trim() || undefined : undefined,
    pictureUrl: pictureUrl(row.picture_url),
    isFriend: row.is_friend === true,
    isGold: row.is_gold === true,
    relationshipId:
      scoped && isDirectoryID(row.existing_relationship_id)
        ? row.existing_relationship_id
        : undefined,
  };
}

export function parseDirectoryPage(value: unknown, self: string, scoped: boolean): DirectoryPage {
  const page = object(value);
  if (!Array.isArray(page?.people)) return invalidReply();
  const seen = new Set([self]);
  const people = page.people.slice(0, 20).flatMap((row: unknown) => {
    const person = directoryPerson(row, scoped);
    if (!person || !person.name || seen.has(person.accountId)) return [];
    seen.add(person.accountId);
    return [person];
  });
  return { people, hasMore: page.has_more === true };
}

function parseFriendship(value: unknown): Friendship {
  const row = object(value);
  if (row?.state === "none" && row.id === undefined) return { state: "none" };
  if (
    (row?.state === "incoming" || row?.state === "outgoing" || row?.state === "friends") &&
    isDirectoryID(row.id)
  )
    return { state: row.state, id: row.id };
  return invalidReply();
}

const MEMBER_ROLES = ["manager", "editor", "clerk", "viewer"] as const;
function memberRole(value: unknown): MemberRole | undefined {
  return MEMBER_ROLES.find((role) => role === value);
}

function profileLinks(value: unknown): ProfileLinks {
  const row = object(value);
  return {
    tally: (["pending", "active", "declined"] as const).find((each) => each === row?.shared_tally),
    invitedAs: memberRole(row?.kaata_invitation_role),
    memberAs: row?.kaata_member_role === "owner" ? "owner" : memberRole(row?.kaata_member_role),
  };
}

export function parseDirectoryProfile(
  value: unknown,
  target: string,
  scoped: boolean,
): DirectoryProfile {
  const row = object(value);
  const person = directoryPerson(row?.person, scoped);
  if (!person || person.accountId !== target || !row) return invalidReply();
  return {
    person,
    friendship: parseFriendship(row.friendship),
    links: scoped ? profileLinks(row.activity) : {},
    canReceiveRequests: row.can_receive_requests === true,
    activityCalendar: parseProfileActivityCalendar(row.activity_calendar),
  };
}

export async function searchPeopleDirectory(
  query: string,
  session: WebSession,
  vaultId: string | undefined,
  signal: AbortSignal,
): Promise<DirectoryPage> {
  const search = new URLSearchParams({ q: query, include_friends: "1" });
  if (isDirectoryID(vaultId)) search.set("vault_id", vaultId);
  const path = () => `/v1/people/search?${search}`;
  let reply: unknown;
  try {
    reply = await webSessionRequest(session, path(), { signal });
  } catch (error) {
    if (
      signal.aborted ||
      !(error instanceof WebApiError) ||
      error.status !== 404 ||
      !search.has("vault_id")
    )
      throw error;
    // A stale or unsynced Kaata should not prevent a directory lookup.
    search.delete("vault_id");
    reply = await webSessionRequest(session, path(), { signal });
  }
  return parseDirectoryPage(reply, session.account_id, search.has("vault_id"));
}

export async function readDirectoryProfile(
  accountId: string,
  session: WebSession,
  vaultId: string | undefined,
  signal: AbortSignal,
): Promise<DirectoryProfile> {
  if (!isDirectoryID(accountId))
    throw new WebApiError("Profile unavailable", 404, "person_unavailable");
  const scoped = isDirectoryID(vaultId);
  const query = scoped ? `?${new URLSearchParams({ vault_id: vaultId })}` : "";
  const reply = await webSessionRequest<unknown>(
    session,
    `/v1/people/profiles/${accountId}${query}`,
    { signal },
  );
  return parseDirectoryProfile(reply, accountId, scoped);
}

export type FriendshipAction = "send" | "accept" | "dismiss" | "remove";

export async function changeDirectoryFriendship(
  action: FriendshipAction,
  profile: DirectoryProfile,
  session: WebSession,
  signal: AbortSignal,
): Promise<Friendship> {
  const { friendship } = profile;
  const path = "/v1/friends/requests";
  if (
    action === "send" &&
    friendship.state === "none" &&
    profile.canReceiveRequests &&
    isDirectoryID(profile.person.accountId)
  ) {
    const reply = await webSessionRequest<unknown>(session, path, {
      method: "POST",
      body: JSON.stringify({ account_id: profile.person.accountId }),
      signal,
    });
    return parseFriendship(object(reply)?.friendship);
  }
  if (action === "accept" && friendship.state === "incoming" && isDirectoryID(friendship.id)) {
    const reply = await webSessionRequest<unknown>(session, `${path}/${friendship.id}/accept`, {
      method: "POST",
      signal,
    });
    const result = parseFriendship(object(reply)?.friendship);
    if (result.state !== "friends" || result.id !== friendship.id) return invalidReply();
    return result;
  }
  if (
    action === "dismiss" &&
    (friendship.state === "incoming" || friendship.state === "outgoing") &&
    isDirectoryID(friendship.id)
  ) {
    await webSessionRequest(session, `${path}/${friendship.id}`, { method: "DELETE", signal });
    return { state: "none" };
  }
  if (action === "remove" && friendship.state === "friends" && isDirectoryID(friendship.id)) {
    await webSessionRequest(session, `/v1/friends/${friendship.id}`, { method: "DELETE", signal });
    return { state: "none" };
  }
  throw new WebApiError("Refresh this profile and try again", 400, "invalid_friendship_action");
}

/** Sends an invitation that is already made to one person. Safe to repeat: the
 * server answers the same group and person with the first request. */
export async function sendSharedTallyRequest(
  groupId: string,
  accountId: string,
  session: WebSession,
  signal: AbortSignal,
): Promise<void> {
  const reply = object(
    await webSessionRequest<unknown>(session, "/v1/people/requests", {
      method: "POST",
      body: JSON.stringify({ group_id: groupId, recipient_account_id: accountId }),
      signal,
    }),
  );
  if (!isDirectoryID(reply?.id) || reply.group_id !== groupId) invalidReply();
}

/** A role a kaata made for itself. These can hide totals or other people's entries. */
export type LimitedRole = {
  id: string;
  name: string;
  base: "clerk" | "viewer";
  hides: ("entries" | "totals" | "members")[];
};
export type InviteRole = { role: Exclude<MemberRole, "manager">; limited?: LimitedRole };

export function parseLimitedRoles(value: unknown): LimitedRole[] {
  const rows = object(value)?.roles;
  if (!Array.isArray(rows)) return invalidReply();
  return rows.flatMap((each: unknown) => {
    const row = object(each);
    const visibility = object(row?.visibility);
    const base = (["clerk", "viewer"] as const).find((role) => role === row?.base_role);
    if (!row || !base || !isDirectoryID(row.id) || typeof row.name !== "string") return [];
    // Hiding other people's entries hides the totals with them.
    const hides: LimitedRole["hides"] = visibility?.own_entries_only
      ? ["entries"]
      : visibility?.hide_totals
        ? ["totals"]
        : [];
    if (visibility?.hide_members) hides.push("members");
    return hides.length ? [{ id: row.id, name: row.name, base, hides }] : [];
  });
}

export async function readLimitedRoles(
  vaultId: string,
  session: WebSession,
  signal: AbortSignal,
): Promise<LimitedRole[]> {
  return parseLimitedRoles(
    await webSessionRequest<unknown>(session, `/v1/vaults/${vaultId}/custom-roles`, { signal }),
  );
}

/** Asks one person to join the kaata. Nothing opens for them before they accept.
 * A second invitation with another role takes the place of the first. */
export async function inviteKaataMember(
  vaultId: string,
  accountId: string,
  { role, limited }: InviteRole,
  session: WebSession,
  signal: AbortSignal,
): Promise<void> {
  if (!isDirectoryID(vaultId) || !isDirectoryID(accountId) || accountId === session.account_id)
    throw new WebApiError("Choose another person", 400, "invalid_account_id");
  const reply = object(
    await webSessionRequest<unknown>(
      session,
      `/v1/vaults/${vaultId}${limited ? `/custom-roles/${limited.id}` : ""}/account-invites`,
      {
        method: "POST",
        body: JSON.stringify({ target_account_id: accountId, role, readmit_removed: true }),
        signal,
      },
    ),
  );
  if (!isDirectoryID(reply?.invite_id) || reply.delivery !== "in_app") invalidReply();
}
