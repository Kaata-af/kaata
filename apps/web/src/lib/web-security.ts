import { dropAccountStep, keepAccountStep, readAccountStep } from "./web-account-steps";
import {
  getWebSession,
  refreshWebSession,
  WebApiError,
  webSessionRequest,
  type WebSession,
} from "./web-auth";

const providers = ["google", "apple", "email"] as const;
const confirmations = ["password", "email", "authenticator"] as const;
export type WebSignInProvider = (typeof providers)[number];
export type WebConfirmation = (typeof confirmations)[number];

/** The ways to sign in to the account, "email" being its password. */
export type WebSecurity = {
  methods: { provider: WebSignInProvider; email?: string }[];
  /** The way this browser came in. */
  current?: WebSignInProvider;
  /** Where the code for a first password goes. Without it the owner names an address. */
  setupEmail?: string;
  username?: string;
  twoStep: boolean;
  recoveryCodesLeft: number;
};

const invalid = () => new WebApiError("The account could not be read.", 502, "invalid_response");
const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);

export function parseWebSecurity(value: unknown): WebSecurity {
  const me = value as Record<string, unknown> | null;
  const mfa = me?.mfa as { enabled?: unknown; recovery_codes_left?: unknown } | undefined;
  const left = mfa?.recovery_codes_left;
  if (
    !Array.isArray(me?.sign_in_methods) ||
    typeof mfa?.enabled !== "boolean" ||
    typeof left !== "number" ||
    !Number.isSafeInteger(left)
  )
    throw invalid();
  return {
    methods: me.sign_in_methods.map((raw: { provider?: unknown; email?: unknown } | null) => {
      const provider = providers.find((name) => name === raw?.provider);
      if (!provider) throw invalid();
      return { provider, email: text(raw?.email) };
    }),
    current: providers.find((name) => name === me.session_provider),
    setupEmail: text(me.setup_email),
    username: text(me.username),
    twoStep: mfa.enabled,
    recoveryCodesLeft: left,
  };
}

function send<T>(session: WebSession, path: string, body: unknown, method = "POST"): Promise<T> {
  return webSessionRequest<T>(session, path, { method, body: JSON.stringify(body) });
}

/** No answer came, or only a gateway's, so the change may have gone through. */
export function isUnanswered(cause: unknown): boolean {
  return (
    cause instanceof WebApiError &&
    (cause.status === 0 || cause.status >= 500) &&
    !["unavailable", "busy", "email_unavailable"].includes(cause.code)
  );
}

export async function getWebSecurity(
  session: WebSession,
  signal?: AbortSignal,
): Promise<WebSecurity> {
  return parseWebSecurity(await webSessionRequest(session, "/v1/account/me", { signal }));
}

/** The Google or Apple account of this token also opens the account from now on. */
export async function connectWebProvider(
  session: WebSession,
  provider: "google" | "apple",
  proof: { token: string; nonce: string },
  lang: string,
): Promise<WebSecurity> {
  return parseWebSecurity(
    await send(session, `/v1/account/identities/${provider}`, { ...proof, platform: "web", lang }),
  );
}

export async function disconnectWebProvider(
  session: WebSession,
  provider: "google" | "apple",
  lang: string,
): Promise<WebSecurity> {
  return parseWebSecurity(
    await webSessionRequest(session, `/v1/account/identities/${provider}?lang=${lang}`, {
      method: "DELETE",
    }),
  );
}

// ---------- confirming ----------

/** What a change that needs a recent sign-in asks for first, or null for another error. */
export function neededConfirmation(
  error: unknown,
): { methods: WebConfirmation[]; email?: string } | null {
  if (!(error instanceof WebApiError) || error.code !== "confirm_required") return null;
  const { methods, email } = error.details ?? {};
  return {
    methods: confirmations.filter((name) => Array.isArray(methods) && methods.includes(name)),
    email: text(email),
  };
}

/** Mails a code to the account's own address. Answers when the next one can be sent. */
export async function sendWebConfirmation(session: WebSession, lang: string): Promise<number> {
  return nextCode(await send(session, "/v1/account/confirm/start", { lang }));
}

export async function confirmWebAccount(
  session: WebSession,
  method: WebConfirmation,
  value: string,
): Promise<void> {
  const field = { password: "password", email: "code", authenticator: "mfa_code" }[method];
  const answer = await send<{ status?: unknown } | null>(session, "/v1/account/confirm", {
    [field]: value,
  });
  if (answer?.status !== "ok") throw invalid();
}

function nextCode(answer: { status?: unknown; resend_after_s?: unknown } | null): number {
  if (answer?.status !== "sent") throw invalid();
  const wait = Number(answer.resend_after_s);
  return Date.now() + (Number.isFinite(wait) && wait >= 0 ? wait : 60) * 1000;
}

// ---------- the password ----------

/** Mails the code for a first password, to `email` when the account has no address. */
export async function startWebPassword(
  session: WebSession,
  lang: string,
  email?: string,
): Promise<number> {
  return nextCode(
    await send(session, "/v1/account/password/setup/start", { email, lang, can_confirm: true }),
  );
}

/** Answers with the address that signs in with it. */
export async function createWebPassword(
  session: WebSession,
  value: { code: string; password: string; lang: string },
): Promise<string> {
  const answer = await send<{ has_password?: unknown; login_email?: unknown } | null>(
    session,
    "/v1/account/password/setup/verify",
    { code: value.code, new_password: value.password, lang: value.lang },
  );
  const email = text(answer?.login_email);
  if (answer?.has_password !== true || !email) throw invalid();
  return email;
}

/** Every other browser and phone is signed out. This one goes on. */
export async function changeWebPassword(
  session: WebSession,
  value: { current: string; password: string; lang: string },
): Promise<void> {
  const answer = await send<{ session_jwt?: unknown } | null>(
    session,
    "/v1/account/password",
    { current_password: value.current, new_password: value.password, lang: value.lang },
    "PUT",
  );
  if (typeof answer?.session_jwt !== "string") throw invalid();
  // `session` can hold an older token of this same sign-in.
  refreshWebSession(getWebSession() ?? session, answer.session_jwt);
}

export async function removeWebPassword(session: WebSession, lang: string): Promise<void> {
  const answer = await webSessionRequest<{ has_password?: unknown } | null>(
    session,
    `/v1/account/password?lang=${lang}`,
    { method: "DELETE" },
  );
  if (answer?.has_password !== false) throw invalid();
}

// ---------- two-step verification ----------

/** What an authenticator app needs: the QR code holds `link`, `secret` is typed. */
export type WebAuthenticator = { secret: string; link: string };
/** How long the server takes the first code of a new key. */
const SETUP_LASTS = 60 * 60_000;

/** A new key, or the one that is waiting in this tab: someone who set it up on
 * this phone has it in the authenticator app already, and every new key ends
 * the one before. */
export async function setUpWebTwoStep(session: WebSession): Promise<WebAuthenticator> {
  const waiting = readAccountStep<WebAuthenticator>("authenticator", session.account_id);
  if (waiting) return waiting.value;
  const asked = Date.now();
  const answer = await send<Partial<Record<keyof WebAuthenticator, unknown>> | null>(
    session,
    "/v1/account/mfa/setup",
    {},
  );
  const secret = text(answer?.secret);
  const link = text(answer?.link);
  if (!secret || !/^[A-Z2-7]{16,64}$/.test(secret) || !link?.startsWith("otpauth://totp/"))
    throw invalid();
  const made = { secret, link };
  keepAccountStep("authenticator", session.account_id, asked + SETUP_LASTS, made);
  return made;
}

export const forgetWebTwoStepSetup = () => dropAccountStep("authenticator");

function recoveryCodes(answer: { recovery_codes?: unknown } | null): string[] {
  const codes = answer?.recovery_codes;
  if (!Array.isArray(codes) || !codes.length || !codes.every(text)) throw invalid();
  return codes;
}

/** Answers with the recovery codes, which are never shown again. */
export async function turnOnWebTwoStep(
  session: WebSession,
  code: string,
  lang: string,
): Promise<string[]> {
  return recoveryCodes(await send(session, "/v1/account/mfa/enable", { code, lang }));
}

/** Ten new ones. The old ones stop working. */
export async function newWebRecoveryCodes(session: WebSession): Promise<string[]> {
  return recoveryCodes(await send(session, "/v1/account/mfa/recovery-codes", {}));
}

export async function turnOffWebTwoStep(session: WebSession, lang: string): Promise<WebSecurity> {
  return parseWebSecurity(
    await webSessionRequest(session, `/v1/account/mfa?lang=${lang}`, { method: "DELETE" }),
  );
}
