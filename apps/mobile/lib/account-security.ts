// What opens the signed-in account, and changing it: the Google and Apple
// accounts connected to it, proving that it's really the owner, and two-step
// verification (docs/kaata-accounts.md §6, 15 and 16). The password's own
// functions are in lib/auth.ts.
//
// Every call belongs to the session it was made for: it carries that session's
// token, and an answer that arrives after a sign-out or an account switch is
// thrown away (SessionChangedError).

import {
  accountRequest,
  applyForCurrentSession,
  EmailAuthError,
  parseAccountMe,
  SignInFailedError,
  type AccountMe,
  type SessionSnapshot,
} from "./auth";

/** The accounts of others that can open a Kaata account. */
export type Provider = "google" | "apple";

const CONFIRMATIONS = ["password", "email", "authenticator"] as const;
export type Confirmation = (typeof CONFIRMATIONS)[number];

async function send(
  session: SessionSnapshot,
  method: "GET" | "POST" | "DELETE",
  path: string,
  payload?: unknown,
): Promise<Record<string, unknown>> {
  if (!session.jwt || !session.accountId) throw new EmailAuthError("session_expired", 401);
  await applyForCurrentSession(session, async () => {});
  try {
    return await accountRequest(method, path, payload, session.jwt);
  } finally {
    // A late refusal belongs to the old account just as much as a success.
    await applyForCurrentSession(session, async () => {});
  }
}

const unreadable = () =>
  new SignInFailedError("server", "Kaata got an unreadable reply. Try again.", "200-badbody");

// Every account has a way to sign in. An answer without one is a page some
// network put in between, or an older server: nothing to act on.
function readAccount(body: Record<string, unknown>): AccountMe {
  const me = parseAccountMe(body);
  if (!me.signInMethods.length) throw unreadable();
  return me;
}

export async function fetchAccountSecurity(session: SessionSnapshot): Promise<AccountMe> {
  return readAccount(await send(session, "GET", "/v1/account/me"));
}

/** The Google or Apple account of this token opens the account too from now on. */
export async function connectProvider(
  session: SessionSnapshot,
  provider: Provider,
  token: string,
  lang: string,
): Promise<AccountMe> {
  return readAccount(
    await send(session, "POST", `/v1/account/identities/${provider}`, { token, lang }),
  );
}

export async function disconnectProvider(
  session: SessionSnapshot,
  provider: Provider,
  lang: string,
): Promise<AccountMe> {
  return readAccount(
    await send(session, "DELETE", `/v1/account/identities/${provider}?lang=${lang}`),
  );
}

// ---- confirming that it's them ----

/** What a change asks for first when the last sign-in is a while ago; null for any other error. */
export function neededConfirmation(
  err: unknown,
): { methods: Confirmation[]; email: string | null } | null {
  if (!(err instanceof EmailAuthError) || err.reason !== "confirm_required") return null;
  return {
    methods: CONFIRMATIONS.filter((method) => err.extra.methods?.includes(method)),
    email: err.extra.email ?? null,
  };
}

/** Mails a code to the account's own address. Answers how long until the next one. */
export async function sendConfirmationCode(
  session: SessionSnapshot,
  lang: string,
): Promise<number> {
  const body = await send(session, "POST", "/v1/account/confirm/start", { lang });
  const wait = body.resend_after_s;
  return typeof wait === "number" && Number.isFinite(wait) && wait >= 0 ? Math.ceil(wait) : 60;
}

export async function confirmAccount(
  session: SessionSnapshot,
  method: Confirmation,
  value: string,
): Promise<void> {
  const field = { password: "password", email: "code", authenticator: "mfa_code" }[method];
  const body = await send(session, "POST", "/v1/account/confirm", { [field]: value });
  if (body.status !== "ok") throw unreadable();
}

// ---- two-step verification ----

/** What an authenticator app needs: `link` opens it, `secret` is typed by hand. */
export type Authenticator = { secret: string; link: string };

/** A new key. It counts for an hour, and only once a code from it has been sent. */
export async function setUpTwoStep(session: SessionSnapshot): Promise<Authenticator> {
  const { secret, link } = await send(session, "POST", "/v1/account/mfa/setup", {});
  if (
    typeof secret !== "string" ||
    !/^[A-Z2-7]{16,64}$/.test(secret) ||
    typeof link !== "string" ||
    !link.startsWith("otpauth://totp/")
  ) {
    throw unreadable();
  }
  return { secret, link };
}

function recoveryCodes(body: Record<string, unknown>): string[] {
  const codes = body.recovery_codes;
  if (!Array.isArray(codes) || !codes.length || codes.some((c) => typeof c !== "string" || !c)) {
    throw unreadable();
  }
  return codes;
}

/** Answers with the recovery codes. The server never shows them again. */
export async function turnOnTwoStep(
  session: SessionSnapshot,
  code: string,
  lang: string,
): Promise<string[]> {
  return recoveryCodes(await send(session, "POST", "/v1/account/mfa/enable", { code, lang }));
}

// New codes end the ones that someone wrote down. A link can open the page for
// them too, so the page needs the answer to the question on Security as well.
let codesAskedAt = 0;
export function newCodesRoute() {
  codesAskedAt = Date.now();
  return "/account-two-step?codes=new" as const;
}
export function takeNewCodes(): boolean {
  const asked = Math.abs(Date.now() - codesAskedAt) < 60_000;
  codesAskedAt = 0;
  return asked;
}

/** Ten new codes. The old ones stop working. */
export async function newRecoveryCodes(session: SessionSnapshot): Promise<string[]> {
  return recoveryCodes(await send(session, "POST", "/v1/account/mfa/recovery-codes", {}));
}

export async function turnOffTwoStep(session: SessionSnapshot, lang: string): Promise<AccountMe> {
  return readAccount(await send(session, "DELETE", `/v1/account/mfa?lang=${lang}`));
}
