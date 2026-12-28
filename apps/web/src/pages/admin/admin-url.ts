// Addresses of the admin pages: /billing/<account>, /users?view=onboarding.
// Until December 2026 the page stood behind a "#", as in /#billing?account=<id>.
// Those links are in chats, notes and bookmarks, so they must keep working.

/** Pages that became part of another one. */
const MOVED: Record<string, string> = { campaigns: "links", acquisition: "links" };

/** The address of the page a link or the browser points at. */
export function adminURL(place: Pick<Location, "pathname" | "search" | "hash">): string {
  const old = /^#\/?([a-z-]+)(?:\?(.*))?$/.exec(place.hash);
  if (!old) return place.pathname + place.search;
  const query = new URLSearchParams(old[2]);
  const account = query.get("account");
  query.delete("account");
  return (
    `/${MOVED[old[1]] ?? old[1]}` +
    (account ? "/" + encodeURIComponent(account) : "") +
    (query.size ? "?" + query : "")
  );
}

/** What an address asks for. An unknown section is up to the caller. */
export function readAdminURL(url: string) {
  const [path, search] = url.split("?", 2);
  const [section = "", item = ""] = path.split("/").filter(Boolean);
  return {
    section,
    item: decoded(item),
    query: new URLSearchParams(search),
  };
}

function decoded(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
