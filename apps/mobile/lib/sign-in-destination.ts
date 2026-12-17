import type { Href } from "expo-router";

/** Only resume a fixed profile route with a valid account identifier. */
export function parseProfileSignInAccountId(value: unknown): string | undefined {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value) ||
    value === "00000000-0000-0000-0000-000000000000"
  )
    return undefined;
  return value;
}

type ReadMeta = (key: string) => Promise<string | null>;

/** A fresh install must finish checking the account before consuming a link.
 * Invitations and pairing can precede profile creation. A shared tab needs
 * a local profile first and the tab screen consumes its own token. */
export async function pendingSignInDestination(
  read: ReadMeta,
  hasProfile: boolean,
): Promise<{ route: Href; consume?: string } | null> {
  if (hasProfile) {
    const id = await read("pending_tab_person");
    if (id)
      return {
        route: { pathname: "/person/[id]", params: { id } },
        consume: "pending_tab_person",
      };
    const token = await read("pending_tab_token");
    if (token) return { route: { pathname: "/t/[token]", params: { token } } };
  }
  const pair = await read("pending_pair_deeplink");
  if (pair) {
    try {
      const url = new URL(pair);
      const token = url.pathname.replace(/^\//, "");
      if (token)
        return {
          route: {
            pathname: "/pair/[token]",
            params: { token, p: url.searchParams.get("p") ?? "" },
          },
          consume: "pending_pair_deeplink",
        };
    } catch {
      // A malformed pairing URL cannot block setup or a valid invitation.
    }
  }
  const token = await read("pending_invite_token");
  if (token)
    return {
      route: { pathname: "/invite/[token]", params: { token } },
      consume: "pending_invite_token",
    };
  return null;
}

export async function hasPendingRestore(read: ReadMeta, accountId: string | null) {
  return (
    !!accountId &&
    ((await read("onboarding_restore_account")) === accountId ||
      (await read("account_deletion_cancelled")) === accountId)
  );
}
