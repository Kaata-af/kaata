import type { Href } from "expo-router";

export type SignInReturnTarget = "/pro";

/** Accept a fixed app destination, never a URL or arbitrary route. */
export function parseSignInReturnTarget(value: unknown): SignInReturnTarget | undefined {
  return value === "/pro" ? value : undefined;
}

export function redirectedSignInRoute(
  profileAccountId: string | undefined,
  returnTo: SignInReturnTarget | undefined,
): Href {
  if (profileAccountId) return { pathname: "/sign-in", params: { profileAccountId } };
  return returnTo ? { pathname: "/sign-in", params: { returnTo } } : "/sign-in";
}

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
type WriteMeta = (key: string, value: string) => Promise<void>;

const GOLD_RETURN_KEY = "pending_gold_sign_in_return";
const GOLD_RETURN_TTL_MS = 60 * 60_000;

/** Hold the Gold destination while this signed-in account finishes recovery or setup. */
export function rememberGoldSignInReturn(write: WriteMeta, accountId: string): Promise<void> {
  return write(GOLD_RETURN_KEY, JSON.stringify({ accountId, startedAt: Date.now() }));
}

export async function hasGoldSignInReturn(read: ReadMeta, accountId: string | null): Promise<boolean> {
  if (!accountId) return false;
  try {
    const raw = await read(GOLD_RETURN_KEY);
    if (!raw) return false;
    const intent = JSON.parse(raw) as { accountId?: unknown; startedAt?: unknown } | null;
    return (
      intent?.accountId === accountId &&
      typeof intent.startedAt === "number" &&
      Math.abs(Date.now() - intent.startedAt) < GOLD_RETURN_TTL_MS
    );
  } catch {
    return false;
  }
}

/** Call this under the session's local-write guard. */
export async function takeGoldSignInReturn(
  read: ReadMeta,
  write: WriteMeta,
  accountId: string | null,
): Promise<SignInReturnTarget | undefined> {
  if (!(await hasGoldSignInReturn(read, accountId))) return undefined;
  await write(GOLD_RETURN_KEY, "");
  return "/pro";
}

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
