import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { keepAccountStep, readAccountStep } from "./web-account-steps";
import { clearWebSession, getWebSession, WebApiError, type WebSession } from "./web-auth";
import {
  changeWebPassword,
  confirmWebAccount,
  connectWebProvider,
  createWebPassword,
  disconnectWebProvider,
  forgetWebTwoStepSetup,
  getWebSecurity,
  isUnanswered,
  neededConfirmation,
  newWebRecoveryCodes,
  parseWebSecurity,
  removeWebPassword,
  sendWebConfirmation,
  setUpWebTwoStep,
  startWebPassword,
  turnOffWebTwoStep,
  turnOnWebTwoStep,
} from "./web-security";

const originalFetch = globalThis.fetch;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const storage = new Map<string, string>();
const store = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, value),
  removeItem: (key: string) => storage.delete(key),
};
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: Object.assign(new EventTarget(), { localStorage: store, sessionStorage: store }),
});

// A token of the same sign-in that runs `days` longer, as the server renews it.
function token(days = 0, account = "account-a") {
  const exp = Math.floor(Date.now() / 1000) + 3600 + days * 86_400;
  const claims = { account_id: account, install_id: "browser-a", provider: "google", ep: 1, exp };
  return `fixture.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.fixture`;
}
function login(): WebSession {
  const session = {
    account_id: "account-a",
    install_id: "browser-a",
    default_vault_id: null,
    user: { has_password: false },
    session_jwt: token(),
  };
  storage.set("kaata_web_session_v2", JSON.stringify(session));
  return getWebSession()!;
}

type Call = [request: string, body?: unknown];
function server(answer: unknown, status = 200) {
  const calls: Call[] = [];
  globalThis.fetch = (async (url, init) => {
    const { pathname, search } = new URL(String(url));
    assert.match(new Headers(init?.headers).get("Authorization") ?? "", /^Bearer fixture\./);
    const body = init?.body ? [JSON.parse(String(init.body))] : [];
    calls.push([`${init?.method ?? "GET"} ${pathname}${search}`, ...body] as Call);
    return Response.json(answer, { status });
  }) as typeof fetch;
  return calls;
}
const refused = (code: string) => (error: unknown) =>
  error instanceof WebApiError && error.code === code;

beforeEach(() => {
  storage.clear();
  clearWebSession();
});
after(() => {
  globalThis.fetch = originalFetch;
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else Reflect.deleteProperty(globalThis, "window");
});

const me = {
  account_number: "48219073",
  username: "omid_shop",
  setup_email: "omid@example.test",
  sign_in_methods: [
    { provider: "google", email: "omid@example.test" },
    { provider: "apple" },
    { provider: "email", email: "omid@example.test" },
  ],
  session_provider: "google",
  mfa: { enabled: true, recovery_codes_left: 9 },
};
const security = {
  methods: [
    { provider: "google", email: "omid@example.test" },
    { provider: "apple", email: undefined },
    { provider: "email", email: "omid@example.test" },
  ],
  current: "google",
  setupEmail: "omid@example.test",
  username: "omid_shop",
  twoStep: true,
  recoveryCodesLeft: 9,
};

test("the ways to sign in are read whole or not at all", () => {
  assert.deepEqual(parseWebSecurity(me), security);
  assert.deepEqual(
    parseWebSecurity({ sign_in_methods: [], mfa: { enabled: false, recovery_codes_left: 0 } }),
    {
      methods: [],
      current: undefined,
      setupEmail: undefined,
      username: undefined,
      twoStep: false,
      recoveryCodesLeft: 0,
    },
  );
  // Buttons that guess could take a way in from someone who has no other.
  for (const broken of [
    null,
    {},
    { ...me, sign_in_methods: undefined },
    { ...me, sign_in_methods: [null] },
    { ...me, sign_in_methods: [{ provider: "phone" }] },
    { ...me, mfa: undefined },
    { ...me, mfa: { enabled: "yes", recovery_codes_left: 9 } },
    { ...me, mfa: { enabled: true } },
    { ...me, mfa: { enabled: true, recovery_codes_left: 1.5 } },
  ])
    assert.throws(() => parseWebSecurity(broken), refused("invalid_response"));
});

test("every change is asked for as the server expects it", async () => {
  const session = login();
  const proof = { token: "google-token", nonce: "n".repeat(64) };
  const codes = { recovery_codes: ["ABCD-EFGH"] };
  const authenticator = { secret: "JBSWY3DPEHPK3PXP", link: "otpauth://totp/Kaata:Omid?secret=J" };
  const mailed = { status: "sent", resend_after_s: 60 };
  const changes: [() => Promise<unknown>, answer: unknown, Call, result?: unknown][] = [
    [() => getWebSecurity(session), me, ["GET /v1/account/me"], security],
    [
      () => connectWebProvider(session, "google", proof, "fa"),
      me,
      ["POST /v1/account/identities/google", { ...proof, platform: "web", lang: "fa" }],
      security,
    ],
    [
      () => disconnectWebProvider(session, "apple", "ps"),
      me,
      ["DELETE /v1/account/identities/apple?lang=ps"],
      security,
    ],
    [
      () => createWebPassword(session, { code: "123456", password: "blue lamp 77", lang: "en" }),
      { has_password: true, login_email: "omid@example.test" },
      [
        "POST /v1/account/password/setup/verify",
        { code: "123456", new_password: "blue lamp 77", lang: "en" },
      ],
      "omid@example.test",
    ],
    [
      () => removeWebPassword(session, "en"),
      { has_password: false },
      ["DELETE /v1/account/password?lang=en"],
    ],
    [
      () => confirmWebAccount(session, "password", "blue lamp 77"),
      { status: "ok" },
      ["POST /v1/account/confirm", { password: "blue lamp 77" }],
    ],
    [
      () => confirmWebAccount(session, "email", "123456"),
      { status: "ok" },
      ["POST /v1/account/confirm", { code: "123456" }],
    ],
    [
      () => confirmWebAccount(session, "authenticator", "ABCD-EFGH"),
      { status: "ok" },
      ["POST /v1/account/confirm", { mfa_code: "ABCD-EFGH" }],
    ],
    [
      () => setUpWebTwoStep(session),
      authenticator,
      ["POST /v1/account/mfa/setup", {}],
      authenticator,
    ],
    [
      () => turnOnWebTwoStep(session, "123456", "en"),
      codes,
      ["POST /v1/account/mfa/enable", { code: "123456", lang: "en" }],
      codes.recovery_codes,
    ],
    [
      () => newWebRecoveryCodes(session),
      codes,
      ["POST /v1/account/mfa/recovery-codes", {}],
      codes.recovery_codes,
    ],
    [() => turnOffWebTwoStep(session, "en"), me, ["DELETE /v1/account/mfa?lang=en"], security],
  ];
  for (const [change, answer, call, result] of changes) {
    const calls = server(answer);
    assert.deepEqual(await change(), result);
    assert.deepEqual(calls, [call]);
    // An answer that says something else is not taken for a success.
    forgetWebTwoStepSetup();
    server({ status: "maybe" });
    await assert.rejects(change, refused("invalid_response"), call[0]);
  }

  const mails: [() => Promise<number>, Call][] = [
    [() => sendWebConfirmation(session, "fa"), ["POST /v1/account/confirm/start", { lang: "fa" }]],
    [
      () => startWebPassword(session, "en"),
      ["POST /v1/account/password/setup/start", { lang: "en", can_confirm: true }],
    ],
    [
      () => startWebPassword(session, "en", "new@example.test"),
      [
        "POST /v1/account/password/setup/start",
        { email: "new@example.test", lang: "en", can_confirm: true },
      ],
    ],
  ];
  for (const [mail, call] of mails) {
    const calls = server(mailed);
    const wait = (await mail()) - Date.now();
    assert.ok(wait > 59_000 && wait <= 60_000, String(wait));
    assert.deepEqual(calls, [call]);
    server({});
    await assert.rejects(mail, refused("invalid_response"));
  }
});

test("only the server's question who it is asks anything", () => {
  const refusal = (code: string, details?: Record<string, unknown>) =>
    new WebApiError("", 403, code, undefined, undefined, details);
  assert.equal(neededConfirmation(new Error("confirm_required")), null);
  assert.equal(neededConfirmation(refusal("wrong_password")), null);
  assert.deepEqual(
    neededConfirmation(
      refusal("confirm_required", { methods: ["email", "password", "face"], email: "o***@x.test" }),
    ),
    // The password first: it is quicker than a mail.
    { methods: ["password", "email"], email: "o***@x.test" },
  );
  assert.deepEqual(
    neededConfirmation(refusal("confirm_required", { methods: ["authenticator"] })),
    {
      methods: ["authenticator"],
      email: undefined,
    },
  );
  // Nothing works but signing in again.
  for (const details of [undefined, {}, { methods: [] }, { methods: "password" }])
    assert.deepEqual(neededConfirmation(refusal("confirm_required", details))?.methods, []);
});

test("a changed password keeps this browser signed in with its new session", async () => {
  const session = login();
  const change = () =>
    changeWebPassword(session, { current: "old one 11", password: "blue lamp 77", lang: "en" });
  const calls = server({ status: "ok", session_jwt: token(20) });
  await change();
  assert.deepEqual(calls, [
    [
      "PUT /v1/account/password",
      { current_password: "old one 11", new_password: "blue lamp 77", lang: "en" },
    ],
  ]);
  assert.notEqual(getWebSession()!.session_jwt, session.session_jwt);
  // The page still holds the first token, and the next change still counts.
  const second = token(25);
  server({ status: "ok", session_jwt: second });
  await change();
  assert.equal(getWebSession()!.session_jwt, second);
  // Never the session of somebody else.
  server({ status: "ok", session_jwt: token(30, "account-b") });
  await change();
  assert.equal(getWebSession()!.session_jwt, second);
  server({ status: "ok" });
  await assert.rejects(change, refused("invalid_response"));
});

test("a secret that no app could use is not shown", async () => {
  const session = login();
  const secret = "JBSWY3DPEHPK3PXP";
  const link = `otpauth://totp/Kaata:Omid?secret=${secret}`;
  for (const broken of [
    { secret, link: "https://example.test" },
    { secret: "not base32!", link },
    { secret: "", link },
    { link },
  ]) {
    server(broken);
    await assert.rejects(() => setUpWebTwoStep(session), refused("invalid_response"));
  }
  for (const recovery_codes of [[], [""], "ABCD-EFGH", undefined]) {
    server({ recovery_codes });
    await assert.rejects(() => newWebRecoveryCodes(session), refused("invalid_response"));
  }
});

test("a key that is already in the authenticator app is shown again, and only to its account", async () => {
  const session = login();
  const key = (secret: string) => ({ secret, link: `otpauth://totp/Kaata:Omid?secret=${secret}` });
  const [first, second] = [key("JBSWY3DPEHPK3PXP"), key("KRSXG5CTMVRXEZLU")];
  server(first);
  assert.deepEqual(await setUpWebTwoStep(session), first);
  // Every new key would end the one before.
  const calls = server(second);
  assert.deepEqual(await setUpWebTwoStep(session), first);
  assert.deepEqual(calls, []);
  assert.equal(readAccountStep("authenticator", "account-b"), null);

  // The server takes a key for an hour.
  const now = Date.now;
  try {
    Date.now = () => now() + 61 * 60_000;
    assert.equal(readAccountStep("authenticator", "account-a"), null);
  } finally {
    Date.now = now;
  }
  forgetWebTwoStepSetup();
  assert.deepEqual(await setUpWebTwoStep(session), second);
});

test("nothing of a half-finished step is left after a sign-out", () => {
  login();
  for (const step of ["confirm-code", "password-code", "authenticator"] as const)
    keepAccountStep(step, "account-a", Date.now() + 60_000, { email: "omid@example.test" });
  assert.deepEqual(readAccountStep("confirm-code", "account-a")?.value, {
    email: "omid@example.test",
  });
  clearWebSession();
  assert.deepEqual(
    [...storage.keys()].filter((name) => name.includes("step")),
    [],
  );
});

test("only an answer from Kaata says that a change did not go through", () => {
  const failed = (status: number, code = "request_failed") => new WebApiError("", status, code);
  for (const cause of [failed(0), failed(500), failed(502), failed(504)])
    assert.equal(isUnanswered(cause), true, String(cause.status));
  for (const cause of [
    failed(400),
    failed(409),
    failed(429),
    failed(503, "unavailable"),
    failed(503, "email_unavailable"),
    failed(503, "busy"),
    new TypeError("Failed to fetch"),
  ])
    assert.equal(isUnanswered(cause), false);
});
