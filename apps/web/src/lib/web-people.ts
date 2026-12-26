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
  isFriend: boolean;
  isGold: boolean;
  relationshipId?: string;
};

type DirectoryPage = { people: DirectoryPerson[]; hasMore: boolean };
type Friendship = { state: "none" } | { state: "incoming" | "outgoing" | "friends"; id: string };
export type DirectoryProfile = {
  person: DirectoryPerson;
  friendship: Friendship;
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

function directoryPerson(value: unknown, scoped: boolean): DirectoryPerson | null {
  const row = object(value);
  if (!row || !isDirectoryID(row.account_id) || typeof row.name !== "string") return null;
  return {
    accountId: row.account_id,
    name: row.name.trim(),
    username: typeof row.username === "string" ? row.username.trim() || undefined : undefined,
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

export type FriendshipAction = "send" | "accept" | "dismiss";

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
  throw new WebApiError("Refresh this profile and try again", 400, "invalid_friendship_action");
}
