import { onboardingJSX, onboardingMock } from "./onboarding-fixture";
import { deferred, flattenStyle, mockLoadingComponent, uiHooks, unansweredCash } from "./ui-fixture";
// Run with: npm run selftest:email-auth
// Synthetic fixtures only: never opens kaata.db, SecureStore, a device or the
// network.
//
// Kaata's own accounts, email + password (docs/kaata-accounts.md). This pins
// the phone's half against the ACTUAL lib/auth.ts, lib/account-rules.ts,
// lib/install-id.ts, lib/i18n.ts, components/EmailAuthFlow.tsx,
// components/PasswordField.tsx and app/onboarding/auth.tsx, transpiled with
// mocks in the install-retired-selftest.ts pattern; app_meta and the ledger
// tables sign-in touches are real SQL on an in-memory better-sqlite3 database:
//   - every email endpoint's request and reply, and every refusal as a typed
//     EmailAuthError whose message carries nothing the user typed;
//   - 429s: the per-address throttle (too_many_requests + limit), where only a
//     RETRIED start answered by the "minute" window counts as sent; the per-IP
//     limiter (no error_code, Retry-After in SECONDS, a timestamp ignored);
//   - "different account on this phone?" decided by the server (409
//     different_account) for email AND Google: keep resends with allow_switch,
//     wipe resends under a fresh install id without current_account_id,
//     cancel stops; and when the question is not asked at all;
//   - the retry fallback: a verify whose reply was lost, answered invalid_code
//     or account_exists, is settled by a password sign-in first;
//   - the second step: mfa_required signs nobody in, and the same request
//     goes out again with the code; connecting a provider, confirming and
//     two-step verification (lib/account-security.ts), request by request;
//   - the pending code step ({purpose, email, sent_at}, 15 minutes) and the
//     account-name hand-off an email account needs;
//   - the client mirrors of the server's rules, and copy for every error_code;
//   - EmailAuthFlow's steps, rendered with a hook-slot React stub, and the
//     sign-in screen's email mode.
// Not covered: real keyboards and focus, mail delivery, the backend itself.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import ts from "typescript";
import { standardPrimary } from "../primary-theme";

type Auth = typeof import("../auth");
type Rules = typeof import("../account-rules");
type I18n = typeof import("../i18n");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = { type: unknown; props: Record<string, any> };

const BASE = "https://backend.invalid";
const SESSION_KEY = "kaata.session.jwt";
const USER_KEY = "kaata.session.user";
const PENDING_KEY = "email_flow_pending";
const DAY_MS = 24 * 60 * 60 * 1000;

// Transpile one real module and evaluate it against `mocks`. Anything it
// requires that is not mocked fails loudly, so a new dependency is noticed.
function load<T>(path: string, mocks: Record<string, unknown>): T {
  const compiled = ts.transpileModule(readFileSync(require.resolve(path), "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const exports: Record<string, unknown> = {};
  new Function("require", "exports", compiled)((name: string) => {
    const native = mocks["react-native"] as { ActivityIndicator?: unknown } | undefined;
    const loading = mockLoadingComponent(name, native?.ActivityIndicator);
    if (loading) return loading;
    assert.ok(name in mocks, `unexpected dependency of ${path}: ${name}`);
    return mocks[name];
  }, exports);
  return exports as T;
}

const settle = () => new Promise<void>((done) => setImmediate(done));

// Fire-and-forget chains (the account-name hand-off) finish on their own time.
async function until(done: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 100 && !done(); i++) await settle();
  assert.ok(done(), `never happened: ${what}`);
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  assert.fail("expected a rejection");
}

// --- the phone: real SQL ------------------------------------------------------

const fixture = new Database(":memory:");
const sqlite = {
  execAsync: async (sql: string) => {
    fixture.exec(sql);
  },
  runAsync: async (sql: string, ...args: unknown[]) => fixture.prepare(sql).run(...args),
  getFirstAsync: async (sql: string, ...args: unknown[]) =>
    fixture.prepare(sql).get(...args) ?? null,
  getAllAsync: async (sql: string, ...args: unknown[]) => fixture.prepare(sql).all(...args),
  withTransactionAsync: async (work: () => Promise<void>) => {
    fixture.exec("BEGIN");
    try {
      await work();
      fixture.exec("COMMIT");
    } catch (err) {
      fixture.exec("ROLLBACK");
      throw err;
    }
  },
};

function metaGet(key: string): string | null {
  const row = fixture.prepare("SELECT value FROM app_meta WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? null;
}

function metaSet(key: string, value: string): void {
  fixture
    .prepare(
      "INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .run(key, value);
}

// The ledger tables a sign-in reads or writes, empty.
const LEDGER = `
  CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, display_name TEXT, phone_e164 TEXT,
    is_local_self INTEGER, account_id TEXT, google_sub TEXT, updated_at INTEGER);
  CREATE TABLE IF NOT EXISTS vaults (id TEXT PRIMARY KEY, account_id TEXT, name TEXT,
    currency TEXT, created_at INTEGER, registered_with_server_at INTEGER, updated_at INTEGER,
    vault_trust_anchor_pubkey TEXT);
  CREATE TABLE IF NOT EXISTS vault_members_mirror (vault_id TEXT, account_id TEXT, role TEXT,
    accepted_at INTEGER, revoked_at INTEGER, PRIMARY KEY (vault_id, account_id));
  CREATE TABLE IF NOT EXISTS event_log (event_id TEXT, vault_id TEXT, hlc_physical_ms INTEGER,
    hlc_logical INTEGER, hlc_device_id TEXT, event_type TEXT, payload_json TEXT);`;

// --- native and network boundaries ---------------------------------------------

const secure = new Map<string, string>();
const trace: string[] = [];
let accountCache: string | null = null;
let accountCacheReadHook: (() => string | null) | null = null;
let activeVault: string | null = null;
let localAccountIds: string[] = [];
let membershipState: {
  hasGenesis: boolean;
  members: Map<string, { role: string; removed: boolean }>;
} | null = null;

type Call = {
  url: string;
  method: string;
  body: Record<string, unknown> | undefined;
  auth: string | null;
};
const calls: Call[] = [];
// One responder per expected request, in order. An unscripted request fails the case.
let script: Array<(call: Call) => Response | Promise<Response>> = [];
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const call: Call = {
    url: String(input),
    method: init?.method ?? "GET",
    body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    auth: new Headers(init?.headers).get("Authorization"),
  };
  calls.push(call);
  const next = script.shift();
  if (!next) throw new Error(`unscripted request: ${call.method} ${call.url}`);
  return next(call);
}) as typeof fetch;

const reply = (status: number, body: unknown, headers?: Record<string, string>) => () =>
  new Response(JSON.stringify(body), { status, headers });
// A request that never got an answer: the phone cannot know whether it landed.
const lost = () => {
  throw new TypeError("Network request failed");
};

// What the server answers to a sign-in (docs/kaata-accounts.md §6). An email
// session carries no user.sub.
const session = (account: string, email: string, user: Record<string, unknown> = {}) => ({
  session_jwt: `jwt.${account}`,
  account_id: account,
  default_vault_id: null,
  user: { email, name: "Account Name", has_password: true, ...user },
});

let googleResult: unknown = { type: "success", data: { idToken: "google.id.token" } };
let googleSignIns = 0;
let googleSignOuts = 0;
let appleIdentityToken = "apple.id.token";
const reactNative = { Platform: { OS: "android" } };

// A JWT-shaped token with these claims (unsigned: the phone never verifies one).
const jwtWith = (claims: Record<string, unknown>) =>
  `${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from(
    JSON.stringify(claims),
  ).toString("base64url")}.sig`;
const freshSession =
  (account: string, email: string, user?: Record<string, unknown>) =>
  (call: { body?: Record<string, unknown> }) =>
    reply(200, {
      ...session(account, email, user),
      session_jwt: jwtWith({ account_id: account, install_id: call.body?.install_id }),
    })();
const inSeconds = (s: number) => Math.floor(Date.now() / 1000) + s;

// A fresh install: an install id, an empty ledger, nothing signed in.
function freshPhone(): string {
  fixture.exec(`DROP TABLE IF EXISTS app_meta; DROP TABLE IF EXISTS users;
    DROP TABLE IF EXISTS vaults; DROP TABLE IF EXISTS vault_members_mirror;
    DROP TABLE IF EXISTS event_log;
    CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    ${LEDGER}`);
  const id = randomUUID();
  metaSet("install_id", id);
  secure.clear();
  calls.length = 0;
  script = [];
  trace.length = 0;
  accountCache = null;
  accountCacheReadHook = null;
  activeVault = null;
  localAccountIds = [];
  membershipState = null;
  googleSignIns = 0;
  googleSignOuts = 0;
  googleResult = { type: "success", data: { idToken: "google.id.token" } };
  appleIdentityToken = "apple.id.token";
  return id;
}

// A phone whose ledger (one person: the shopkeeper) is bound to `account`,
// active `idleMs` ago.
function boundPhone(account = "acct-old", idleMs = 60_000): string {
  const id = freshPhone();
  metaSet("account_id", account);
  metaSet("account_last_seen_at", String(Date.now() - idleMs));
  metaSet("account_display_email", "old@example.com");
  fixture
    .prepare(
      "INSERT INTO users (id, display_name, is_local_self) VALUES ('self', 'Matee Saafi', 1)",
    )
    .run();
  return id;
}

function signedIn(jwt = "jwt.current"): void {
  secure.set(SESSION_KEY, jwt);
}

// --- the real modules ----------------------------------------------------------

const installId = load<typeof import("../install-id")>("../install-id", {
  "./db-health": require("../db-health"),
  "expo-crypto": { randomUUID },
  "./db": {
    getAppMeta: async (key: string) => metaGet(key),
    setAppMeta: async (key: string, value: string) => metaSet(key, value),
  },
  "./db-tx": { getDb: async () => sqlite },
});

const i18n = load<I18n>("../i18n", {
  "expo-localization": { getLocales: () => [{ languageCode: "en", languageTag: "en-US" }] },
  "./db": { getAppMeta: async () => null },
});

const digits = load<typeof import("../digits")>("../digits", {});
const phoneLabels = load<typeof import("../phone")>("../phone", {
  "./db": {},
  "./digits": digits,
  "./phone-countries": require("../phone-countries"),
  "libphonenumber-js/core": require("libphonenumber-js/core"),
  "libphonenumber-js/metadata.min.json": require("libphonenumber-js/metadata.min.json"),
});

const rules = load<Rules>("../account-rules", { "./digits": digits, "./i18n": i18n });

const authMocks = {
  expo: { isRunningInExpoGo: () => false },
  "expo-constants": { __esModule: true, default: { executionEnvironment: "standalone" } },
  "expo-secure-store": {
    getItemAsync: async (key: string) => secure.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => {
      secure.set(key, value);
    },
    deleteItemAsync: async (key: string) => {
      secure.delete(key);
    },
  },
  "react-native": reactNative,
  "../constants/env": { GOOGLE_IOS_CLIENT_ID: "", GOOGLE_WEB_CLIENT_ID: "web-client" },
  "./api": { getBackendUrl: async () => BASE },
  "./db-tx": {
    getAccountIdSync: () => (accountCacheReadHook ? accountCacheReadHook() : accountCache),
    getActiveVaultId: async () => activeVault,
    getAppMetaInTx: async (_db: unknown, key: string) => metaGet(key),
    getDb: async () => sqlite,
    refreshAccountIdCache: async () => accountCache,
    setAccountIdCache: (id: string | null) => {
      accountCache = id;
    },
    SESSION_ENDED_KEY: "session_ended",
    setSessionEndedSync: () => {},
    setAppMetaInTx: async (_db: unknown, key: string, value: string) => metaSet(key, value),
    setInstallIdCache: () => {},
    setLocalSelfUserIdCache: () => {},
  },
  "./db": {
    // What the real wipe does: every table goes, then an empty schema.
    resetAllLocalData: async (opts: { freshInstallId?: string }) => {
      trace.push("resetAllLocalData");
      fixture.exec(`DROP TABLE IF EXISTS app_meta; DROP TABLE IF EXISTS users;
        DROP TABLE IF EXISTS vaults; DROP TABLE IF EXISTS vault_members_mirror;
        DROP TABLE IF EXISTS event_log;`);
      await installId.ensureInstallId(opts.freshInstallId);
      trace.push("initDb");
      fixture.exec(LEDGER);
    },
  },
  // What a guest wrote is debts-after-me-selftest.ts.
  "./debts-after-model": require("../debts-after-model"),
  "./debts-after-store": { debtsAfterChanged() {} },
  "./sign-in-destination": require("../sign-in-destination"),
  "./effective-account": {
    resolveAccountIdCandidates: async (id: string | null) => [
      ...(id ? [id] : []),
      ...localAccountIds,
    ],
  },
  "./trust/proof": { getLocalMembershipState: async () => membershipState },
  "./trust/account-id": { buildLocalAccountId: () => "local:own-anchor" },
  "./event-log": { appendAccountBound: async () => {} },
  "./phone": { normalizePhone: () => null },
  "./install-id": installId,
  // Loaded lazily by lib/auth: the restore placeholder name check.
  "./i18n": i18n,
  // Loaded lazily by lib/auth: fitting the phone's name for an automatic send.
  "./account-rules": rules,
  "./mesh": { registerDeviceKey: async () => {} },
  "./mesh/device-key": { clearDeviceKey: () => {} },
  "./deletion-undo": { withFinalizedDeletions: (work: () => Promise<void>) => work() },
  "./tabs/db": { makeWaitingTabOpsDueNow: async () => {} },
  "./tabs/sync": { reconcileTabsFromServer: async () => {} },
  "@react-native-google-signin/google-signin": {
    GoogleSignin: {
      hasPlayServices: async () => true,
      signOut: async () => {
        googleSignOuts++;
      },
      signIn: async () => {
        googleSignIns++;
        return googleResult;
      },
    },
    isErrorWithCode: (err: unknown) => typeof err === "object" && err !== null && "code" in err,
    statusCodes: { SIGN_IN_CANCELLED: "SIGN_IN_CANCELLED" },
  },
  "expo-apple-authentication": {
    AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 },
    signInAsync: async () => ({ identityToken: appleIdentityToken, fullName: null, user: "apple" }),
  },
};
const auth = load<Auth>("../auth", authMocks);
const security = load<typeof import("../account-security")>("../account-security", {
  "./auth": auth,
});

// The screens' copy of the rules, worded by KEY, so a case can name what is shown.
const keyT = (key: string, vars?: Record<string, unknown>) =>
  vars ? `${key} ${JSON.stringify(vars)}` : key;
const keyRules = load<Rules>("../account-rules", { "./digits": digits, "./i18n": { t: keyT } });

// --- cases -----------------------------------------------------------------------

const cases: Array<[string, () => Promise<void>]> = [];
const test = (name: string, run: () => Promise<void>) => cases.push([name, run]);

test("Expo Go: Android and iOS never load native Google sign-in, regardless of Constants metadata", async () => {
  for (const os of ["android", "ios"]) {
    let googleRequires = 0;
    const mocks = {
      ...authMocks,
      expo: { isRunningInExpoGo: () => true },
      "expo-constants": { __esModule: true, default: { executionEnvironment: "standalone" } },
      "react-native": { Platform: { OS: os } },
      "../constants/env": {
        GOOGLE_IOS_CLIENT_ID: "ios-client",
        GOOGLE_WEB_CLIENT_ID: "web-client",
      },
    };
    Object.defineProperty(mocks, "@react-native-google-signin/google-signin", {
      get() {
        googleRequires++;
        throw new Error("RNGoogleSignin is unavailable in Expo Go");
      },
    });
    const goAuth = load<Auth>("../auth", mocks);
    goAuth.configureGoogleSignIn();
    assert.equal(
      goAuth.isGoogleSignInAvailable(),
      false,
      `${os} Go hides the unavailable provider`,
    );
    assert.match(String(await rejection(goAuth.signInWithGoogle())), /can't run in Expo Go/);
    assert.equal(goAuth.isCancellation({ code: "SIGN_IN_CANCELLED" }), true);
    assert.equal(googleRequires, 0, `${os} Go must never evaluate the missing native module`);
  }
});

test("native builds: Android and configured iOS retain Google configuration and chooser flow", async () => {
  for (const os of ["android", "ios"]) {
    const configurations: Record<string, unknown>[] = [];
    let googleRequires = 0,
      chooserCalls = 0;
    const mocks = {
      ...authMocks,
      expo: { isRunningInExpoGo: () => false },
      "expo-constants": { __esModule: true, default: { executionEnvironment: "storeClient" } },
      "react-native": { Platform: { OS: os } },
      "../constants/env": {
        GOOGLE_IOS_CLIENT_ID: "ios-client",
        GOOGLE_WEB_CLIENT_ID: "web-client",
      },
    };
    Object.defineProperty(mocks, "@react-native-google-signin/google-signin", {
      get() {
        googleRequires++;
        return {
          GoogleSignin: {
            configure: (options: Record<string, unknown>) => configurations.push(options),
            hasPlayServices: async () => true,
            signOut: async () => {},
            signIn: async () => {
              chooserCalls++;
              return { type: "cancelled", data: null };
            },
          },
          isErrorWithCode: (error: unknown) =>
            !!error && typeof error === "object" && "code" in error,
          statusCodes: { SIGN_IN_CANCELLED: "SIGN_IN_CANCELLED" },
        };
      },
    });
    const nativeAuth = load<Auth>("../auth", mocks);
    assert.equal(nativeAuth.isGoogleSignInAvailable(), true);
    assert.equal(googleRequires, 0, "Checking provider availability keeps the module lazy");
    nativeAuth.configureGoogleSignIn();
    assert.deepEqual(configurations, [
      {
        webClientId: "web-client",
        ...(os === "ios" ? { iosClientId: "ios-client" } : {}),
        offlineAccess: false,
      },
    ]);
    const cancelled = await rejection(nativeAuth.signInWithGoogle());
    assert.ok(cancelled instanceof nativeAuth.SignInCancelledByUserError);
    assert.equal(nativeAuth.isCancellation(cancelled), true);
    assert.equal(chooserCalls, 1);
    assert.equal(googleRequires, 1, "Configuration and sign-in share the lazily loaded module");
  }
});

test("Google photos use the native fallback only for the confirmed identity", async () => {
  const native = "https://lh3.googleusercontent.com/a/native=s120";
  const server = "https://lh3.googleusercontent.com/a/server=s96";
  const sub = "google-sub";
  for (const os of ["ios", "android"]) {
    const nativeAuth = load<Auth>("../auth", {
      ...authMocks,
      "react-native": { Platform: { OS: os } },
      "../constants/env": {
        GOOGLE_IOS_CLIENT_ID: "ios-client",
        GOOGLE_WEB_CLIENT_ID: "web-client",
      },
    });
    for (const [id, photo, backend, expected] of [
      [sub, native, undefined, native],
      [sub, native, server, server],
      ["other-sub", native, undefined, undefined],
      [undefined, native, undefined, undefined],
      [sub, "http://example.invalid/photo", undefined, undefined],
      [sub, "file:///private/photo", undefined, undefined],
      [sub, "https://example.invalid/bad photo", undefined, undefined],
      [sub, native + "a".repeat(2048), undefined, undefined],
      [sub, { uri: native }, undefined, undefined],
    ] as const) {
      freshPhone();
      const data = { idToken: "google.id.token", user: { id, photo } };
      googleResult = os === "ios" ? { type: "success", data } : data;
      const response = session("acct-g", "g@example.com", { sub, picture_url: backend });
      script = [reply(200, { ...response, session_jwt: jwtWith({ account_id: "acct-g" }) })];
      const user = await nativeAuth.signInWithGoogle();
      assert.equal(user.picture_url, expected, os);
      assert.deepEqual(await nativeAuth.getSessionUser("acct-g"), user, os);
      assert.equal(calls[0].body?.id_token, data.idToken);
      assert.ok(!JSON.stringify(calls[0].body).includes(native), "Native photos stay local");
    }
  }
});

test("Google chooser failures preserve the native code and cancellations stay silent", async () => {
  freshPhone();
  const google = authMocks["@react-native-google-signin/google-signin"];
  let nativeError = Object.assign(new Error("Google configuration mismatch"), { code: "10" });
  const nativeAuth = load<Auth>("../auth", {
    ...authMocks,
    "@react-native-google-signin/google-signin": {
      ...google,
      GoogleSignin: {
        ...google.GoogleSignin,
        signIn: async () => {
          throw nativeError;
        },
      },
    },
  });
  const failure = await rejection(nativeAuth.signInWithGoogle());
  assert.ok(failure instanceof nativeAuth.SignInFailedError);
  assert.equal(failure.code, "google_native 10");
  for (const code of ["7", "NETWORK_ERROR", ""]) {
    nativeError = Object.assign(new Error("NETWORK_ERROR"), { code });
    const networkFailure = await rejection(nativeAuth.signInWithGoogle());
    assert.ok(networkFailure instanceof nativeAuth.SignInFailedError);
    assert.equal(networkFailure.code, `google_network ${code === "7" ? "7" : "NETWORK_ERROR"}`);
    for (const locale of ["en", "fa", "ps"] as const) {
      i18n.setLocale(locale);
      assert.equal(rules.accountFailureText(networkFailure), i18n.t("auth.error.googleNetwork"));
    }
    i18n.setLocale("en");
  }
  nativeError = Object.assign(new Error("INTERNAL_ERROR"), { code: "8" });
  const internalFailure = await rejection(nativeAuth.signInWithGoogle());
  assert.ok(internalFailure instanceof nativeAuth.SignInFailedError);
  assert.equal(
    internalFailure.code,
    "google_native 8",
    "an internal error does not prove a network failure",
  );
  nativeError = Object.assign(new Error("cancelled"), { code: "SIGN_IN_CANCELLED" });
  assert.equal(nativeAuth.isCancellation(await rejection(nativeAuth.signInWithGoogle())), true);
  assert.equal(calls.length, 0, "no Kaata auth request without a Google token");
});

test("Android Apple stays visible through connection failures and only hides on an explicit disabled response", async () => {
  freshPhone();
  const nativeAuth = load<Auth>("../auth", authMocks);
  assert.equal(nativeAuth.isAppleSignInAvailable(), true, "unknown is still offered");
  for (const response of [
    lost,
    reply(503, {}),
    () => {
      throw new Error("javax.net.ssl.SSLHandshakeException: trust anchor not found");
    },
    () => {
      throw Object.assign(new Error("Aborted"), { name: "AbortError" });
    },
  ]) {
    script = [response];
    assert.equal(await nativeAuth.refreshAppleSignInAvailability(), true);
  }
  for (const status of [400, 404]) {
    script = [reply(status, {})];
    assert.equal(await nativeAuth.refreshAppleSignInAvailability(), false);
    assert.equal(nativeAuth.isAppleSignInAvailable(), false);
    for (const response of [lost, reply(503, {})]) {
      script = [response];
      assert.equal(
        await nativeAuth.refreshAppleSignInAvailability(),
        false,
        "outages cannot re-enable a disabled provider",
      );
    }
    script = [reply(302, {})];
    assert.equal(
      await nativeAuth.refreshAppleSignInAvailability(),
      true,
      "a later successful probe restores the choice",
    );
  }
  script = [() => ({ status: 0, json: async () => null }) as Response];
  assert.equal(
    await nativeAuth.refreshAppleSignInAvailability(),
    true,
    "native opaque redirect is supported",
  );
  const iosAuth = load<Auth>("../auth", {
    ...authMocks,
    "react-native": { Platform: { OS: "ios" } },
  });
  const before = calls.length;
  assert.equal(await iosAuth.refreshAppleSignInAvailability(), true);
  assert.equal(calls.length, before, "native Apple needs no server availability probe");
});

test("Android Apple preflight refuses disabled or unhealthy servers before opening a browser", async () => {
  for (const status of [400, 404, 503]) {
    freshPhone();
    const nativeAuth = load<Auth>("../auth", authMocks);
    script = [reply(status, {})];
    const failure = await rejection(nativeAuth.signInWithApple());
    assert.ok(failure instanceof nativeAuth.SignInFailedError);
    assert.equal(failure.code, status === 503 ? "server 503" : "server apple_unavailable");
    assert.equal(calls.length, 1);
    assert.equal(secure.has(SESSION_KEY), false);
    // The browser module is deliberately absent from authMocks: importing it
    // would fail this case instead of returning the expected typed refusal.
  }
});

test("TLS failures in email and Apple use bounded diagnostic tags and localized recovery guidance", async () => {
  const cyclicCause = new Error("javax.net.ssl.SSLHandshakeException: handshake failed");
  cyclicCause.cause = cyclicCause;
  const failures: Array<[unknown, string]> = [
    [
      new TypeError(
        "network fetch failed: javax.net.ssl.SSLHandshakeException: java.security.cert.CertPathValidatorException: Trust anchor for certification path not found",
      ),
      "trust_anchor",
    ],
    [
      new Error(
        "javax.net.ssl.SSLPeerUnverifiedException: Hostname private.example.com not verified",
      ),
      "hostname",
    ],
    [new Error("NSURLErrorDomain Code=-1202 certificate is invalid"), "handshake"],
    [
      new Error("fetch failed", {
        cause: new Error(
          "java.security.cert.CertificateExpiredException: private@example.com expired",
        ),
      }),
      "expired",
    ],
    [
      new Error("java.security.cert.CertPathValidatorException: certificate path rejected"),
      "cert_path",
    ],
    [{ name: "CertificateNotYetValidException", message: "future certificate" }, "not_yet_valid"],
    [new Error(`SSLHandshakeException: ${"x".repeat(3000)} trust anchor`), "handshake"],
    [cyclicCause, "handshake"],
  ];
  for (const [error, reason] of failures) {
    freshPhone();
    const fail = () => {
      throw error;
    };
    script = [fail, fail];
    const failure = await rejection(auth.emailSignIn("a@example.com", "password"));
    assert.ok(failure instanceof auth.SignInFailedError);
    assert.equal(failure.code, `network tls ${reason}`);
    assert.doesNotMatch(
      `${failure.message} ${failure.code}`,
      /javax|java\.security|NSURLErrorDomain|private|example\.com/,
    );
    for (const locale of ["en", "fa", "ps"] as const) {
      i18n.setLocale(locale);
      assert.equal(rules.accountFailureText(failure), i18n.t("auth.error.secureConnection"));
    }
    i18n.setLocale("en");
    script = [fail];
    const appleFailure = await rejection(auth.signInWithApple());
    assert.ok(appleFailure instanceof auth.SignInFailedError);
    assert.equal(appleFailure.code, `network tls ${reason}`);
    assert.equal(secure.has(SESSION_KEY), false);
  }
});

test("connection diagnostics are bounded, preserve records and keep the existing two-attempt limit", async () => {
  const cyclic = new Error("UnknownHostException: private.example.com");
  cyclic.cause = cyclic;
  const cases: Array<[unknown, string, Parameters<typeof i18n.t>[0]]> = [
    [
      new Error('java.net.UnknownHostException: Unable to resolve host "private.example.com"'),
      "dns",
      "auth.error.networkConnection",
    ],
    [
      new Error("fetch failed", {
        cause: new Error("java.net.ConnectException: Failed to connect to private.example.com"),
      }),
      "connect",
      "auth.error.networkConnection",
    ],
    [
      new Error("java.net.ConnectException: ENETUNREACH private.example.com"),
      "no_network",
      "auth.error.networkConnection",
    ],
    [
      new Error("NSURLErrorDomain Code=-1009 private@example.com"),
      "no_network",
      "auth.error.networkConnection",
    ],
    [
      new Error("NSURLErrorDomain Code=-1003 private@example.com"),
      "dns",
      "auth.error.networkConnection",
    ],
    [
      new Error("fetch failed", {
        cause: new Error("KAATA_DNS_PRIVATE_DNS UnknownHostException: private.example.com"),
      }),
      "dns private_dns",
      "auth.error.privateDns",
    ],
    [
      new Error("KAATA_DNS_VPN UnknownHostException: private.example.com"),
      "dns vpn",
      "auth.error.vpnConnection",
    ],
    [
      new Error("KAATA_DNS_OFFLINE UnknownHostException: private.example.com"),
      "no_network",
      "auth.error.networkConnection",
    ],
    [
      new Error("KAATA_DNS_NETWORK_POLICY UnknownHostException: private.example.com"),
      "dns network_policy",
      "auth.error.networkAccess",
    ],
    [
      new Error("KAATA_DNS_CAPTIVE_PORTAL UnknownHostException: private.example.com"),
      "dns network_policy",
      "auth.error.networkAccess",
    ],
    [
      new Error("Network request failed: private@example.com"),
      "request_failed",
      "auth.error.networkConnection",
    ],
    [
      new Error(`${"x".repeat(3000)} KAATA_DNS_PRIVATE_DNS`),
      "request_failed",
      "auth.error.networkConnection",
    ],
    [cyclic, "dns", "auth.error.networkConnection"],
  ];
  for (const [error, detail, key] of cases) {
    boundPhone();
    const beforeMeta = fixture.prepare("SELECT key, value FROM app_meta ORDER BY key").all();
    const beforePeople = fixture.prepare("SELECT * FROM users ORDER BY id").all();
    const fail = () => {
      throw error;
    };
    script = [fail, fail];
    const failure = await rejection(auth.emailSignIn("a@example.com", "password"));
    assert.ok(failure instanceof auth.SignInFailedError);
    assert.equal(failure.code, `network ${detail}`);
    assert.doesNotMatch(
      `${failure.message} ${failure.code}`,
      /private@|example\.com|java\.|NSURLErrorDomain|KAATA_DNS/,
    );
    assert.equal(calls.length, 2, "no new auth replay or preflight requests");
    assert.deepEqual(calls[0], calls[1], "the existing single retry keeps the same request");
    assert.deepEqual(
      fixture.prepare("SELECT key, value FROM app_meta ORDER BY key").all(),
      beforeMeta,
    );
    assert.deepEqual(fixture.prepare("SELECT * FROM users ORDER BY id").all(), beforePeople);
    assert.equal(trace.includes("resetAllLocalData"), false);
    assert.equal(secure.has(SESSION_KEY), false);
    for (const locale of ["en", "fa", "ps"] as const) {
      i18n.setLocale(locale);
      assert.equal(rules.accountFailureText(failure), i18n.t(key));
      assert.notEqual(i18n.t(key), key, "each supported language has the recovery message");
    }
    i18n.setLocale("en");
  }
});

test("a transient DNS failure can recover on the existing sign-in retry", async () => {
  freshPhone();
  script = [
    () => {
      throw new Error("java.net.UnknownHostException: Unable to resolve host");
    },
    reply(200, session("acct-recovered", "a@example.com")),
  ];
  const user = await auth.emailSignIn("a@example.com", "password");
  assert.equal(user.email, "a@example.com");
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(metaGet("account_id"), "acct-recovered");
  assert.equal(trace.includes("resetAllLocalData"), false);
});

function refusal(err: unknown, reason: string, status: number) {
  assert.ok(err instanceof auth.EmailAuthError, `expected EmailAuthError ${reason}, got ${err}`);
  assert.equal(err.reason, reason);
  assert.equal(err.status, status);
  assert.equal(err.message, reason, "the message is the reason only");
  assert.ok(err instanceof auth.SignInFailedError, "still a coded server answer");
  return err;
}

test("start: the request, the answer, and the pending code step", async () => {
  freshPhone();
  script = [reply(200, { status: "sent", resend_after_s: 75 })];
  const before = Date.now();
  const sent = await auth.emailSignUpStart("  ahmad@example.com ", "fa");
  assert.deepEqual(sent, { resendAfterS: 75 });
  assert.deepEqual(calls[0], {
    url: `${BASE}/v1/auth/email/signup/start`,
    method: "POST",
    body: { email: "ahmad@example.com", lang: "fa" },
    auth: null,
  });
  const stored = JSON.parse(metaGet(PENDING_KEY) ?? "null");
  assert.deepEqual(
    Object.keys(stored).sort(),
    ["email", "first_sent_at", "purpose", "sends", "sent_at"],
    "never a password or a code",
  );
  assert.deepEqual(stored.sends, [stored.sent_at]);
  assert.equal(stored.purpose, "signup");
  assert.equal(stored.email, "ahmad@example.com");
  assert.ok(stored.sent_at >= before && stored.sent_at <= Date.now());
  const pending = await auth.readEmailFlowPending();
  assert.deepEqual(pending, {
    purpose: "signup",
    email: "ahmad@example.com",
    sentAt: stored.sent_at,
    accountId: null,
  });

  script = [reply(200, { status: "sent" })];
  assert.deepEqual(await auth.emailResetStart("ahmad@example.com", "en"), { resendAfterS: 60 });
  assert.equal(calls[1].url, `${BASE}/v1/auth/email/reset/start`);
  assert.equal((await auth.readEmailFlowPending())?.purpose, "reset");
});

test("start: refusals are typed, word nothing the user typed, and store nothing", async () => {
  freshPhone();
  script = [reply(400, { error: "bad", error_code: "invalid_email", reason: "disposable" })];
  const bad = refusal(
    await rejection(auth.emailSignUpStart("x@tempmail.test", "en")),
    "invalid_email",
    400,
  );
  assert.equal(bad.extra.reason, "disposable");
  assert.ok(!bad.message.includes("tempmail") && !bad.code.includes("tempmail"));
  assert.equal(metaGet(PENDING_KEY), null, "a refused start leaves no code step");

  script = [reply(503, { error: "mail off", error_code: "email_unavailable" })];
  refusal(await rejection(auth.emailResetStart("a@example.com", "en")), "email_unavailable", 503);
  // A proxy page without JSON stays a plain coded server failure.
  script = [() => new Response("<html>bad gateway</html>", { status: 502 })];
  const plain = await rejection(auth.emailSignUpStart("a@example.com", "en"));
  assert.ok(plain instanceof auth.SignInFailedError && !(plain instanceof auth.EmailAuthError));
  assert.equal(plain.code, "server 502");
  assert.equal(metaGet(PENDING_KEY), null);
});

test("429: only a RETRIED start refused by the minute window counts as sent", async () => {
  const minute = reply(429, {
    error: "slow down",
    error_code: "too_many_requests",
    retry_after_s: 40,
    limit: "minute",
  });
  // Sent once: the minute window is a real refusal (someone asked a moment ago).
  freshPhone();
  script = [minute];
  const once = refusal(
    await rejection(auth.emailSignUpStart("a@example.com", "en")),
    "too_many_requests",
    429,
  );
  assert.equal(once.extra.limit, "minute");
  assert.equal(once.extra.retryAfterS, 40);
  assert.equal(metaGet(PENDING_KEY), null);
  // Sent twice: the lost first attempt is what used the minute, so its code is on the way.
  freshPhone();
  script = [lost, minute];
  assert.deepEqual(await auth.emailSignUpStart("a@example.com", "en"), { resendAfterS: 40 });
  assert.equal(calls.length, 2);
  assert.equal((await auth.readEmailFlowPending())?.purpose, "signup");
  // The hour and day windows are refusals however many times it was sent.
  for (const limit of ["hour", "day"]) {
    freshPhone();
    script = [
      lost,
      reply(429, { error: "x", error_code: "too_many_requests", retry_after_s: 1800, limit }),
    ];
    const err = refusal(
      await rejection(auth.emailResetStart("a@example.com", "en")),
      "too_many_requests",
      429,
    );
    assert.equal(err.extra.limit, limit);
    assert.equal(err.extra.retryAfterS, 1800);
    assert.equal(metaGet(PENDING_KEY), null, `${limit}: nothing pending`);
  }
});

test("429 without error_code is the per-IP limiter: Retry-After in seconds", async () => {
  freshPhone();
  script = [reply(429, { error: "rate limit exceeded; retry after 30s" }, { "Retry-After": "30" })];
  const ip = refusal(
    await rejection(auth.emailSignUpStart("a@example.com", "en")),
    "rate_limited",
    429,
  );
  assert.equal(ip.extra.retryAfterS, 30);
  // Retried, it is still a refusal: it says nothing about the address.
  freshPhone();
  script = [lost, reply(429, { error: "slow" }, { "Retry-After": "12" })];
  const retried = refusal(
    await rejection(auth.emailSignUpStart("a@example.com", "en")),
    "rate_limited",
    429,
  );
  assert.equal(retried.extra.retryAfterS, 12);
  assert.equal(metaGet(PENDING_KEY), null);
  // A Unix timestamp where seconds belong is ignored, as is an HTTP date.
  for (const header of ["1760000000", "86401", "Sat, 10 Oct 2026 10:00:00 GMT"]) {
    freshPhone();
    script = [reply(429, { error: "slow" }, { "Retry-After": header })];
    const err = refusal(
      await rejection(auth.emailSignUpStart("a@example.com", "en")),
      "rate_limited",
      429,
    );
    assert.equal(err.extra.retryAfterS, undefined, `Retry-After ${header} is not a wait`);
  }
  freshPhone();
  script = [reply(429, { error: "slow" }, { "Retry-After": "86400" })];
  const day = await rejection(auth.emailSignUpStart("a@example.com", "en"));
  assert.equal((day as InstanceType<Auth["EmailAuthError"]>).extra.retryAfterS, 86_400);
  // The body's own wait wins over the header.
  freshPhone();
  script = [
    reply(429, { error_code: "too_many_attempts", retry_after_s: 300 }, { "Retry-After": "9" }),
  ];
  const body = refusal(
    await rejection(auth.emailSignIn("a@example.com", "pw")),
    "too_many_attempts",
    429,
  );
  assert.equal(body.extra.retryAfterS, 300);
});

test("sign-in: request, session installed like any provider, pending step cleared", async () => {
  const install = freshPhone();
  metaSet(
    PENDING_KEY,
    JSON.stringify({ purpose: "reset", email: "a@example.com", sent_at: Date.now() }),
  );
  metaSet("account_google_sub", "google-sub-of-an-earlier-session");
  script = [reply(200, session("acct-email", "a@example.com"))];
  const user = await auth.emailSignIn("  Ahmad.K ", " secret pass ");
  assert.equal(user.email, "a@example.com");
  assert.deepEqual(calls[0].body, {
    install_id: install,
    identifier: "Ahmad.K",
    password: " secret pass ",
  });
  assert.equal(calls[0].url, `${BASE}/v1/auth/email/signin`);
  assert.equal(secure.get(SESSION_KEY), "jwt.acct-email");
  assert.equal(JSON.parse(secure.get(USER_KEY) ?? "{}").has_password, true);
  assert.equal(metaGet("account_id"), "acct-email");
  assert.equal(metaGet("onboarding_restore_account"), "acct-email");
  assert.equal(metaGet("account_display_email"), "a@example.com");
  assert.equal(metaGet("account_google_sub"), "", "an email session has no provider subject");
  assert.ok(Number(metaGet("account_last_seen_at")) > 0);
  assert.equal(metaGet(PENDING_KEY), "", "a signed-in flow is not reopened");
  assert.equal(accountCache, "acct-email");
});

test("required restore survives a partial self and never transfers to a different account", async () => {
  freshPhone();
  script = [reply(200, session("acct-email", "a@example.com"))];
  await auth.emailSignIn("a@example.com", "secret pass");
  fixture.exec("INSERT INTO users (id, is_local_self) VALUES ('partial', 1)");
  script = [reply(200, session("acct-email", "a@example.com"))];
  await auth.emailSignIn("a@example.com", "secret pass");
  assert.equal(metaGet("onboarding_restore_account"), "acct-email");
  script = [reply(200, session("acct-other", "b@example.com"))];
  await auth.emailSignIn("b@example.com", "secret pass");
  assert.equal(metaGet("account_id"), "acct-other");
  assert.equal(metaGet("onboarding_restore_account"), "acct-email");

  boundPhone("acct-email");
  script = [reply(200, session("acct-email", "a@example.com"))];
  await auth.emailSignIn("a@example.com", "secret pass");
  assert.equal(metaGet("onboarding_restore_account"), null, "an established phone stays usable");
});

test("a fresh phone persists required restore before publishing a session", async () => {
  freshPhone();
  fixture.exec(`CREATE TRIGGER fail_gate BEFORE INSERT ON app_meta
    WHEN NEW.key = 'onboarding_restore_account'
    BEGIN SELECT RAISE(ABORT, 'cannot persist required restore'); END`);
  script = [reply(200, session("acct-email", "a@example.com"))];
  await assert.rejects(auth.emailSignIn("a@example.com", "secret pass"), /cannot persist/);
  assert.equal(secure.has(SESSION_KEY), false);
  assert.equal(metaGet("account_id"), null);
});

test("proved deletion cancellation installs an account-scoped restore marker", async () => {
  freshPhone();
  script = [reply(200, { ...session("acct-email", "a@example.com"), deletion_cancelled: true })];
  await auth.emailSignIn("a@example.com", "secret pass");
  assert.equal(metaGet("account_deletion_cancelled"), "acct-email");
  assert.equal(metaGet("onboarding_restore_account"), "acct-email");
  freshPhone();
  metaSet("account_deletion_cancelled", "other-account");
  script = [reply(200, session("acct-email", "a@example.com"))];
  await auth.emailSignIn("a@example.com", "secret pass");
  assert.equal(
    metaGet("account_deletion_cancelled"),
    "other-account",
    "ordinary sign-in cannot convert a different account's recovery marker",
  );
  // A phone that kept its ledger (its wipe was blocked, or another phone of
  // the account) is never sent to the forced restore on every launch (#27).
  boundPhone("acct-email");
  script = [reply(200, { ...session("acct-email", "a@example.com"), deletion_cancelled: true })];
  await auth.emailSignIn("a@example.com", "secret pass");
  assert.equal(metaGet("account_deletion_cancelled") ?? "", "", "its own ledger stays in charge");
});

test("sign-in, sign-up and reset refusals store no session", async () => {
  freshPhone();
  script = [reply(401, { error: "no", error_code: "invalid_credentials" })];
  const wrong = refusal(
    await rejection(auth.emailSignIn("ahmad", "hunter22")),
    "invalid_credentials",
    401,
  );
  assert.ok(!`${wrong.message} ${wrong.code}`.includes("hunter22"));
  assert.equal(secure.has(SESSION_KEY), false);

  script = [reply(400, { error: "weak", error_code: "weak_password", reason: "common" })];
  const weak = await rejection(
    auth.emailSignUpVerify({
      email: "a@example.com",
      code: "123456",
      password: "password1",
      lang: "en",
    }),
  );
  assert.equal(refusal(weak, "weak_password", 400).extra.reason, "common");
  assert.deepEqual(calls[1].body, {
    install_id: metaGet("install_id"),
    email: "a@example.com",
    code: "123456",
    password: "password1",
    lang: "en",
  });

  script = [reply(400, { error: "fmt", error_code: "invalid_code_format" })];
  refusal(
    await rejection(
      auth.emailResetVerify({ email: "a@example.com", code: "12", newPassword: "x", lang: "fa" }),
    ),
    "invalid_code_format",
    400,
  );
  assert.deepEqual(calls[2].body, {
    install_id: metaGet("install_id"),
    email: "a@example.com",
    code: "12",
    new_password: "x",
    lang: "fa",
  });
  assert.equal(calls[2].url, `${BASE}/v1/auth/email/reset/verify`);
  script = [reply(403, { error: "off", error_code: "account_disabled" })];
  refusal(await rejection(auth.emailSignIn("ahmad", "pw")), "account_disabled", 403);
  assert.equal(secure.has(SESSION_KEY), false);
});

test("a retired install is a retired install for email too", async () => {
  freshPhone();
  script = [reply(410, { error: "This installation belongs to a deleted account." })];
  const err = await rejection(auth.emailSignIn("a@example.com", "pw"));
  assert.ok(err instanceof auth.InstallRetiredError);
  assert.equal(metaGet("install_retired"), "1");
  script = [reply(200, session("acct", "a@example.com"))];
  await auth.emailSignIn("a@example.com", "pw");
  assert.equal(metaGet("install_retired"), null, "a later session clears it");
});

test("a nameless email account is given the phone's own name, once", async () => {
  // Signed in on a phone that already has its shopkeeper: the name goes at once.
  boundPhone("acct-email");
  script = [
    reply(200, session("acct-email", "a@example.com", { name: "" })),
    (call) => {
      assert.equal(call.method, "PUT");
      assert.equal(call.url, `${BASE}/v1/account/name`);
      assert.equal(call.auth, "Bearer jwt.acct-email");
      assert.deepEqual(call.body, { name: "Matee Saafi" });
      return reply(200, { name: "Matee Saafi" })();
    },
  ];
  await auth.emailSignIn("a@example.com", "pw");
  await until(() => calls.length === 2 && metaGet("account_name_pending") === "", "name sent");
  assert.equal(metaGet("account_name_pending"), "", "and is no longer owed");

  // A fresh install has no name yet: it is owed until onboarding gives one.
  freshPhone();
  script = [reply(200, session("acct-new", "n@example.com", { name: "" }))];
  await auth.emailSignIn("n@example.com", "pw");
  await settle();
  assert.equal(calls.length, 1);
  assert.equal(metaGet("account_name_pending"), "1");
  // Check-in's retry finds nothing to send yet.
  await auth.syncPendingAccountNameFromSelf();
  assert.equal(calls.length, 1);
  // The restore placeholder is never an account's name.
  fixture
    .prepare("INSERT INTO users (id, display_name, is_local_self) VALUES ('s', 'You', 1)")
    .run();
  await auth.syncPendingAccountNameFromSelf();
  assert.equal(calls.length, 1);
  // The onboarding name arrives (onboarding/profile).
  script = [reply(200, { name: "Ahmad Karimi" })];
  assert.equal(await auth.syncAccountName(" Ahmad Karimi "), true);
  assert.deepEqual(calls[1].body, { name: "Ahmad Karimi" });
  assert.equal(metaGet("account_name_pending"), "");
  // Settled: nothing more without an explicit edit.
  assert.equal(await auth.syncAccountName("Someone Else"), false);
  assert.equal(calls.length, 2);
  // An explicit edit in Account settings is always sent.
  script = [reply(200, { name: "Ahmad K." })];
  assert.equal(await auth.syncAccountName("Ahmad K.", { force: true }), true);
  assert.equal(calls.length, 3);
});

test("account name: refusals the server will repeat settle it; failures leave it owed", async () => {
  freshPhone();
  signedIn();
  metaSet("account_name_pending", "1");
  script = [lost];
  assert.equal(await auth.syncAccountName("Ahmad"), false);
  assert.equal(metaGet("account_name_pending"), "1", "offline: still owed, check-in retries");
  script = [reply(409, { error: "provider", error_code: "provider_name" })];
  assert.equal(await auth.syncAccountName("Ahmad"), false);
  assert.equal(metaGet("account_name_pending"), "", "a provider names this account");
  metaSet("account_name_pending", "1");
  script = [reply(400, { error: "bad", error_code: "invalid_name" })];
  assert.equal(await auth.syncAccountName("A"), false);
  assert.equal(
    metaGet("account_name_pending"),
    "invalid",
    "not swallowed: Account asks for a better name",
  );
  // A Google or Apple sign-in never owes a name.
  boundPhone("acct-g");
  metaSet("account_name_pending", "1");
  reactNative.Platform.OS = "android";
  script = [reply(200, { ...session("acct-g", "g@gmail.com", { sub: "g-sub", name: "" }) })];
  await auth.signInWithGoogle();
  assert.equal(metaGet("account_name_pending"), "");
  assert.equal(calls.length, 1);
});

test("Google pending registration never advertises a joined or transferred staff kaata as owned", async () => {
  for (const role of ["editor", "viewer", "clerk", "manager"] as const) {
    boundPhone("acct-old");
    activeVault = "joined-kaata";
    localAccountIds = ["local:own-anchor"];
    fixture
      .prepare(
        `INSERT INTO vaults(id,account_id,name,currency,created_at,
      registered_with_server_at,vault_trust_anchor_pubkey)
      VALUES('joined-kaata','acct-old','Household','AFN',1,NULL,'original-device-anchor')`,
      )
      .run();
    fixture
      .prepare(
        `INSERT INTO vault_members_mirror(vault_id,account_id,role,accepted_at,revoked_at)
      VALUES('joined-kaata','acct-old',?,1,NULL),
            ('joined-kaata','local:own-anchor','owner',1,NULL),
            ('joined-kaata','new-owner','owner',1,NULL)`,
      )
      .run(role);
    script = [reply(200, session("acct-old", "old@example.com", { sub: "g" }))];
    await auth.signInWithGoogle();
    assert.equal(
      calls[0].body?.pending_vault_registration,
      undefined,
      `${role}: NULL registration and the former anchor cannot claim ownership`,
    );
    const seat = fixture
      .prepare(
        "SELECT role FROM vault_members_mirror WHERE vault_id='joined-kaata' AND account_id='acct-old'",
      )
      .get() as { role: string };
    assert.equal(seat.role, role, "sign-in keeps the actual staff seat");
  }
});

test("Google pending registration retains revoked membership and verified handover history", async () => {
  for (const kind of ["revoked", "chain-demoted"] as const) {
    boundPhone("acct-old");
    activeVault = "handed-over";
    fixture
      .prepare(
        `INSERT INTO vaults(id,account_id,name,currency,created_at,
      registered_with_server_at,vault_trust_anchor_pubkey)
      VALUES('handed-over','acct-old','Store','AFN',1,NULL,'original-device-anchor')`,
      )
      .run();
    fixture
      .prepare(
        `INSERT INTO vault_members_mirror(vault_id,account_id,role,accepted_at,revoked_at)
      VALUES('handed-over','acct-old','owner',1,?),
            ('handed-over','new-owner','owner',1,NULL)`,
      )
      .run(kind === "revoked" ? 2 : null);
    membershipState = {
      hasGenesis: true,
      members: new Map([["acct-old", { role: "editor", removed: false }]]),
    };
    script = [reply(200, session("acct-old", "old@example.com", { sub: "g" }))];
    await auth.signInWithGoogle();
    assert.equal(
      calls[0].body?.pending_vault_registration,
      undefined,
      `${kind}: historical owner data cannot re-register a handed-over book`,
    );
  }
});

test("Google sign-in cannot promote a staff or revoked seat when its new owner is missing locally", async () => {
  for (const role of ["editor", "viewer", "clerk", "manager", "revoked-owner"] as const) {
    boundPhone("acct-old");
    activeVault = "partial-joined-book";
    localAccountIds = ["local:own-anchor"];
    fixture
      .prepare(
        `INSERT INTO vaults(id,account_id,name,currency,created_at,
      registered_with_server_at,vault_trust_anchor_pubkey)
      VALUES('partial-joined-book','acct-old','Household','AFN',1,NULL,'original-device-anchor')`,
      )
      .run();
    fixture
      .prepare(
        `INSERT INTO vault_members_mirror(vault_id,account_id,role,accepted_at,revoked_at)
      VALUES('partial-joined-book','acct-old',?,1,?),
            ('partial-joined-book','local:own-anchor','owner',1,NULL)`,
      )
      .run(role === "revoked-owner" ? "owner" : role, role === "revoked-owner" ? 2 : null);
    script = [reply(200, session("acct-old", "old@example.com", { sub: "g" }))];
    await auth.signInWithGoogle();
    assert.equal(calls[0].body?.pending_vault_registration, undefined);
    const seat = fixture
      .prepare(
        "SELECT role, revoked_at FROM vault_members_mirror WHERE vault_id='partial-joined-book' AND account_id='acct-old'",
      )
      .get() as { role: string; revoked_at: number | null };
    assert.deepEqual(
      seat,
      {
        role: role === "revoked-owner" ? "owner" : role,
        revoked_at: role === "revoked-owner" ? 2 : null,
      },
      `${role}: an incomplete mirror cannot fabricate owner access`,
    );
  }
});

test("Google pending registration still sends a real unregistered owner and an unadmitted local book", async () => {
  for (const kind of ["owner", "fresh"] as const) {
    boundPhone("acct-old");
    activeVault = "my-unregistered-book";
    fixture
      .prepare(
        `INSERT INTO vaults(id,account_id,name,currency,created_at,
      registered_with_server_at,vault_trust_anchor_pubkey)
      VALUES('my-unregistered-book',NULL,'My store','AFN',123,NULL,?)`,
      )
      .run(kind === "owner" ? "own-anchor" : null);
    if (kind === "owner") {
      fixture
        .prepare(
          `INSERT INTO vault_members_mirror(vault_id,account_id,role,accepted_at,revoked_at)
        VALUES('my-unregistered-book','acct-old','owner',1,NULL)`,
        )
        .run();
      membershipState = {
        hasGenesis: true,
        members: new Map([["acct-old", { role: "owner", removed: false }]]),
      };
    }
    script = [reply(200, session("acct-old", "old@example.com", { sub: "g" }))];
    await auth.signInWithGoogle();
    assert.deepEqual(calls[0].body?.pending_vault_registration, {
      id: "my-unregistered-book",
      name: "My store",
      currency: "AFN",
      created_at_ms: 123,
      ...(kind === "owner" ? { vault_trust_anchor_pubkey: "own-anchor" } : {}),
    });
  }
});

type PromptArgs = { cachedEmail: string | null; newEmail: string | null };
function prompter(answer: "keep" | "wipe" | "cancel") {
  const asked: PromptArgs[] = [];
  const prompt = async (args: PromptArgs) => {
    asked.push(args);
    return answer;
  };
  return { asked, prompt };
}

// The server's question (§6, step 4), asked before it writes anything.
const differentAccount = reply(409, {
  error: "different account",
  error_code: "different_account",
  email: "new@example.com",
});

test("shared entry recovery pins the ledger for Google and Apple after a long absence", async () => {
  try {
    for (const provider of ["google", "apple"]) {
      reactNative.Platform.OS = provider === "apple" ? "ios" : "android";
      const install = boundPhone("acct-old", 90 * 86400000);
      const resume = () => provider === "apple"
        ? auth.signInWithApple(auth.sameAccountOnly)
        : auth.signInWithGoogle(auth.sameAccountOnly);
      script = [differentAccount];
      refusal(await rejection(resume()), "different_account", 409);
      assert.equal(calls.length, 1);
      assert.equal(secure.has(SESSION_KEY), false);
      script = [freshSession("acct-old", "old@example.com", { sub: provider })];
      assert.equal((await resume()).email, "old@example.com");
      assert.ok(calls.every((call) => call.body?.current_account_id === "acct-old" && !call.body.allow_switch));
      assert.equal(metaGet("install_id"), install);
      assert.equal(trace.includes("resetAllLocalData"), false);
    }
  } finally {
    reactNative.Platform.OS = "android";
  }
});

test("different account (email): keep resends with allow_switch; the ledger stays", async () => {
  const install = boundPhone("acct-old");
  const { asked, prompt } = prompter("keep");
  script = [differentAccount, reply(200, session("acct-new", "new@example.com"))];
  await auth.emailSignIn("new@example.com", "pw", { onDifferentAccount: prompt });
  assert.deepEqual(asked, [{ cachedEmail: "old@example.com", newEmail: "new@example.com" }]);
  assert.deepEqual(calls[0].body, {
    install_id: install,
    identifier: "new@example.com",
    password: "pw",
    current_account_id: "acct-old",
  });
  assert.deepEqual({ ...calls[1].body }, { ...calls[0].body, allow_switch: true });
  assert.equal(metaGet("account_id"), "acct-new");
  assert.equal(trace.includes("resetAllLocalData"), false);
  assert.ok(fixture.prepare("SELECT 1 FROM users WHERE id = 'self'").get(), "the ledger survives");
});

test("different account (email): wipe resends under a fresh install id, unprotected", async () => {
  const install = boundPhone("acct-old");
  // Device settings, not account data: "start fresh" keeps them (audit #22).
  metaSet("calendar_pref", "qamari");
  metaSet("locale_pref", "fa");
  const { prompt } = prompter("wipe");
  script = [
    differentAccount,
    (call) => {
      assert.equal(
        metaGet("install_id"),
        install,
        "the reserved install is still only in the request",
      );
      assert.ok(fixture.prepare("SELECT 1 FROM users WHERE id = 'self'").get(), "ledger intact");
      return freshSession("acct-new", "new@example.com")(call);
    },
  ];
  await auth.emailSignUpVerify(
    { email: "new@example.com", code: "123456", password: "Kabul-tea-77", lang: "en" },
    { onDifferentAccount: prompt },
  );
  const fresh = metaGet("install_id");
  assert.ok(fresh && fresh !== install, "a fresh install id");
  assert.equal(calls[0].body?.current_account_id, "acct-old");
  assert.equal(calls[1].body?.install_id, fresh);
  assert.equal("current_account_id" in (calls[1].body ?? {}), false);
  assert.equal("allow_switch" in (calls[1].body ?? {}), false);
  assert.equal(calls[1].body?.code, "123456", "the code is still unused");
  assert.deepEqual(trace, ["resetAllLocalData", "initDb"]);
  assert.equal(fixture.prepare("SELECT 1 FROM users").get(), undefined, "the old ledger is gone");
  assert.equal(metaGet("account_id"), "acct-new");
  assert.equal(secure.get(SESSION_KEY), jwtWith({ account_id: "acct-new", install_id: fresh }));
  assert.equal(metaGet("calendar_pref"), "qamari", "the chosen date format survives");
  assert.equal(metaGet("locale_pref"), "fa", "the chosen language survives");
});

test("different account (email): cancel stops and writes nothing", async () => {
  boundPhone("acct-old");
  const { prompt } = prompter("cancel");
  script = [differentAccount];
  const err = await rejection(
    auth.emailSignIn("new@example.com", "pw", { onDifferentAccount: prompt }),
  );
  assert.ok(err instanceof auth.SignInCancelledByUserError);
  assert.equal(auth.isCancellation(err), true, "the screens swallow it");
  assert.equal(calls.length, 1);
  assert.equal(secure.has(SESSION_KEY), false);
  assert.equal(metaGet("account_id"), "acct-old");
});

test("different account (email): a reply for the wrong install cannot approve a wipe", async () => {
  const install = boundPhone("acct-old");
  signedIn("jwt.original");
  script = [
    differentAccount,
    reply(200, {
      ...session("acct-new", "new@example.com"),
      session_jwt: jwtWith({ account_id: "acct-new", install_id: install }),
    }),
  ];
  const err = await rejection(
    auth.emailSignIn("new@example.com", "pw", { onDifferentAccount: prompter("wipe").prompt }),
  );
  assert.ok(err instanceof auth.SignInFailedError && err.detail === "200-badbody");
  assert.equal(secure.get(SESSION_KEY), "jwt.original");
  assert.equal(metaGet("install_id"), install);
  assert.ok(fixture.prepare("SELECT 1 FROM users WHERE id = 'self'").get(), "ledger intact");
  assert.equal(trace.includes("resetAllLocalData"), false);
});

test("different account (email): a late success cannot wipe a newer session", async () => {
  const install = boundPhone("acct-old");
  signedIn("jwt.original");
  script = [
    differentAccount,
    (call) => {
      signedIn("jwt.replacement");
      return freshSession("acct-new", "new@example.com")(call);
    },
  ];
  const err = await rejection(
    auth.emailSignIn("new@example.com", "pw", { onDifferentAccount: prompter("wipe").prompt }),
  );
  assert.ok(err instanceof auth.SessionChangedError);
  assert.equal(secure.get(SESSION_KEY), "jwt.replacement");
  assert.equal(metaGet("install_id"), install);
  assert.ok(fixture.prepare("SELECT 1 FROM users WHERE id = 'self'").get(), "ledger intact");
  assert.equal(trace.includes("resetAllLocalData"), false);
});

test("different account (email): a lost verify reply keeps its fresh ID for password fallback", async () => {
  const install = boundPhone("acct-old");
  const { asked, prompt } = prompter("wipe");
  script = [
    differentAccount,
    lost,
    reply(409, { error_code: "account_exists" }),
    (call) => {
      assert.equal(metaGet("install_id"), install);
      assert.ok(fixture.prepare("SELECT 1 FROM users WHERE id = 'self'").get(), "ledger intact");
      return freshSession("acct-new", "new@example.com")(call);
    },
  ];
  await auth.emailSignUpVerify(
    { email: "new@example.com", code: "123456", password: "Kabul-tea-77", lang: "en" },
    { onDifferentAccount: prompt },
  );
  const fresh = metaGet("install_id");
  assert.equal(asked.length, 1);
  assert.ok(fresh && fresh !== install);
  assert.deepEqual(
    calls.map((call) => call.body?.install_id),
    [install, fresh, fresh, fresh],
  );
  assert.equal(calls.at(-1)?.url, `${BASE}/v1/auth/email/signin`);
  assert.deepEqual(trace, ["resetAllLocalData", "initDb"]);
});

test("install ID: a background mint cannot replace the ID staged for a confirmed sign-in", async () => {
  freshPhone();
  fixture.exec("DELETE FROM app_meta");
  const reserved = randomUUID();
  const run = sqlite.runAsync;
  let paused = false;
  let release!: () => void;
  const pause = new Promise<void>((resolve) => {
    release = resolve;
  });
  sqlite.runAsync = async (sql, ...args) => {
    if (!paused && sql.includes("'installed_at_unix_ms'")) {
      paused = true;
      await pause;
    }
    return run(sql, ...args);
  };
  const mint = installId.ensureInstallId();
  try {
    await until(() => paused, "a background mint reached its write");
    assert.equal(await installId.ensureInstallId(reserved), reserved);
    const installedAt = metaGet("installed_at_unix_ms");
    assert.ok(Number(installedAt) > 0);
    release();
    assert.equal(await mint, reserved);
    assert.equal(metaGet("install_id"), reserved);
    assert.equal(metaGet("installed_at_unix_ms"), installedAt);
  } finally {
    release();
    sqlite.runAsync = run;
  }

  // A background task can also win its write before the reset adopts the ID.
  fixture.exec("DELETE FROM app_meta");
  assert.notEqual(await installId.ensureInstallId(), reserved);
  metaSet("installed_at_unix_ms", "1");
  await installId.ensureInstallId();
  assert.equal(metaGet("installed_at_unix_ms"), "1", "ordinary reads preserve install time");
  assert.equal(await installId.ensureInstallId(reserved), reserved);
  assert.equal(metaGet("install_id"), reserved);
  assert.ok(
    Number(metaGet("installed_at_unix_ms")) > 1,
    "adoption replaces the provisional timestamp",
  );
});

test("different account: nothing to protect, nothing asked", async () => {
  const setups: Array<[string, () => void]> = [
    ["idle 31 days", () => void boundPhone("acct-old", 31 * DAY_MS)],
    [
      "no ledger",
      () => {
        boundPhone("acct-old");
        fixture.exec("DELETE FROM users");
      },
    ],
    ["never signed in", () => void freshPhone()],
  ];
  for (const [name, setup] of setups) {
    setup();
    const { asked, prompt } = prompter("cancel");
    script = [reply(200, session("acct-new", "new@example.com"))];
    await auth.emailSignIn("new@example.com", "pw", { onDifferentAccount: prompt });
    assert.equal("current_account_id" in (calls[0].body ?? {}), false, `${name}: unprotected`);
    assert.equal(asked.length, 0, name);
  }
  boundPhone("acct-old");
  script = [reply(200, session("acct-new", "new@example.com"))];
  await auth.emailSignIn("new@example.com", "pw");
  assert.equal("current_account_id" in (calls[0].body ?? {}), false, "no prompt, nobody to ask");
  // A kaata counts as local data as much as a person does.
  boundPhone("acct-old");
  fixture.exec("DELETE FROM users; INSERT INTO vaults (id) VALUES ('v1')");
  script = [reply(200, session("acct-old", "old@example.com"))];
  await auth.emailSignIn("old@example.com", "pw", { onDifferentAccount: prompter("keep").prompt });
  assert.equal(calls[0].body?.current_account_id, "acct-old");
});

test("different account (Google): the same three answers, the ID token reused", async () => {
  reactNative.Platform.OS = "android";
  let install = boundPhone("acct-old");
  script = [differentAccount, reply(200, session("acct-g", "g@gmail.com", { sub: "g-sub" }))];
  await auth.signInWithGoogle(prompter("keep").prompt);
  assert.equal(googleSignIns, 1, "the chooser opened once");
  assert.deepEqual(
    calls.map((c) => c.url),
    [`${BASE}/v1/auth/google`, `${BASE}/v1/auth/google`],
  );
  assert.equal(calls[0].body?.id_token, "google.id.token");
  assert.equal(calls[0].body?.current_account_id, "acct-old");
  assert.deepEqual({ ...calls[1].body }, { ...calls[0].body, allow_switch: true });
  assert.equal(calls[1].body?.install_id, install);
  assert.equal(metaGet("account_google_sub"), "g-sub");
  assert.equal(metaGet("onboarding_restore_account"), null, "Keep retains the local ledger");

  install = boundPhone("acct-old");
  activeVault = "old-unregistered-book";
  fixture.exec(
    "INSERT INTO vaults (id, name, currency, created_at) VALUES ('old-unregistered-book', 'Old book', 'AFN', 1)",
  );
  script = [differentAccount, freshSession("acct-g", "g@gmail.com", { sub: "g-sub" })];
  await auth.signInWithGoogle(prompter("wipe").prompt);
  const fresh = metaGet("install_id");
  assert.ok(fresh && fresh !== install, "a fresh install id");
  assert.equal(calls[1].body?.id_token, "google.id.token", "the unused token is sent again");
  assert.equal(metaGet("onboarding_restore_account"), "acct-g", "wipe starts a new restore");
  assert.equal(calls[1].body?.install_id, fresh);
  assert.ok(
    calls[0].body?.pending_vault_registration,
    "the original install can register its vault",
  );
  assert.equal(
    calls[1].body?.pending_vault_registration,
    undefined,
    "never send the old vault under the fresh install",
  );
  assert.equal("current_account_id" in (calls[1].body ?? {}), false);
  assert.equal("allow_switch" in (calls[1].body ?? {}), false);
  assert.ok(trace.includes("resetAllLocalData"));

  boundPhone("acct-old");
  script = [differentAccount];
  const err = await rejection(auth.signInWithGoogle(prompter("cancel").prompt));
  assert.ok(err instanceof auth.SignInCancelledByUserError);
  assert.equal(calls.length, 1);
  // One sign-out clears Google's cache before the chooser; the cancel adds the
  // second, so the next tap opens the chooser instead of reusing this account.
  assert.equal(googleSignOuts, 2);
  assert.equal(secure.has(SESSION_KEY), false);
});

test("different account (Apple): keep resends the same identity token", async () => {
  reactNative.Platform.OS = "ios";
  try {
    boundPhone("acct-old");
    script = [differentAccount, reply(200, session("acct-a", "a@icloud.com", { sub: "apple" }))];
    await auth.signInWithApple(prompter("keep").prompt);
    assert.equal(calls[0].body?.identity_token, "apple.id.token");
    assert.equal(calls[0].body?.current_account_id, "acct-old");
    assert.deepEqual({ ...calls[1].body }, { ...calls[0].body, allow_switch: true });
  } finally {
    reactNative.Platform.OS = "android";
  }
});

test("backing out of Google's chooser is a silent cancel, asked once", async () => {
  freshPhone();
  googleResult = { type: "cancelled", data: null };
  const err = await rejection(auth.signInWithGoogle());
  assert.ok(err instanceof auth.SignInCancelledByUserError);
  assert.equal(auth.isCancellation(err), true, "the screens swallow it");
  assert.equal(googleSignIns, 1, "the chooser is not reopened");
  assert.equal(calls.length, 0);
});

const SIGNUP_VERIFY = `${BASE}/v1/auth/email/signup/verify`;
const SIGNIN = `${BASE}/v1/auth/email/signin`;

test("retry fallback: a lost verify's invalid_code or account_exists → password sign-in", async () => {
  for (const [status, code] of [
    [401, "invalid_code"],
    [409, "account_exists"],
  ] as const) {
    const install = freshPhone();
    script = [
      lost,
      reply(status, { error: "x", error_code: code }),
      reply(200, session("acct-new", "a@example.com")),
    ];
    const user = await auth.emailSignUpVerify({
      email: " a@example.com ",
      code: "123456",
      password: "Kabul-tea-77",
      lang: "en",
    });
    assert.equal(user.email, "a@example.com", `${code}: our own earlier success`);
    assert.deepEqual(
      calls.map((c) => c.url),
      [SIGNUP_VERIFY, SIGNUP_VERIFY, SIGNIN],
    );
    assert.deepEqual(calls[2].body, {
      install_id: install,
      identifier: "a@example.com",
      password: "Kabul-tea-77",
    });
    assert.equal(secure.get(SESSION_KEY), "jwt.acct-new");
  }
});

test("retry fallback: only after a possible landing; its own refusal keeps the original", async () => {
  // Sent once and refused: a real refusal, no sign-in attempted.
  freshPhone();
  script = [reply(401, { error: "x", error_code: "invalid_code" })];
  const args = { email: "a@example.com", code: "123456", password: "Kabul-tea-77", lang: "en" };
  refusal(await rejection(auth.emailSignUpVerify(args)), "invalid_code", 401);
  assert.equal(calls.length, 1);
  // The screen's previous attempt timed out: the same fallback, on a single send.
  freshPhone();
  script = [
    reply(401, { error: "x", error_code: "invalid_code" }),
    reply(200, session("acct", "a@example.com")),
  ];
  await auth.emailResetVerify(
    { email: "a@example.com", code: "123456", newPassword: "New-pass-99", lang: "en" },
    { afterTimeout: true },
  );
  assert.equal(calls[0].url, `${BASE}/v1/auth/email/reset/verify`);
  assert.deepEqual(calls[1].body?.password, "New-pass-99", "the NEW password signs in");
  // The fallback refused too: the user reads the original answer.
  freshPhone();
  script = [
    lost,
    reply(401, { error: "x", error_code: "invalid_code" }),
    reply(401, { error: "x", error_code: "invalid_credentials" }),
  ];
  refusal(await rejection(auth.emailSignUpVerify(args)), "invalid_code", 401);
  assert.equal(secure.has(SESSION_KEY), false);
  // Both attempts lost: a network failure, coded.
  freshPhone();
  script = [lost, lost];
  const net = await rejection(auth.emailSignUpVerify(args));
  assert.ok(net instanceof auth.SignInFailedError && net.stage === "network");
});

test("retry fallback carries the different-account answer: asked once", async () => {
  boundPhone("acct-old");
  const { asked, prompt } = prompter("keep");
  script = [
    differentAccount,
    lost,
    reply(401, { error: "x", error_code: "invalid_code" }),
    reply(200, session("acct-new", "new@example.com")),
  ];
  await auth.emailSignUpVerify(
    { email: "new@example.com", code: "123456", password: "Kabul-tea-77", lang: "en" },
    { onDifferentAccount: prompt },
  );
  assert.equal(asked.length, 1, "never asked twice");
  assert.deepEqual(
    calls.map((c) => c.url),
    [SIGNUP_VERIFY, SIGNUP_VERIFY, SIGNUP_VERIFY, SIGNIN],
  );
  assert.equal(calls[3].body?.allow_switch, true, "the fallback keeps the user's keep");
  assert.equal(metaGet("account_id"), "acct-new");
});

// ---- the second step (§6, 16) ----

const codeWanted = reply(403, { error: "x", error_code: "mfa_required" });
const codeWrong = reply(403, { error: "x", error_code: "mfa_invalid_code" });

async function secondStep(signIn: Promise<unknown>) {
  const err = await rejection(signIn);
  assert.ok(err instanceof auth.SecondStepError, `expected the second step, got ${err}`);
  refusal(err, "mfa_required", 403);
  assert.equal(auth.isCancellation(err), false);
  assert.equal(secure.has(SESSION_KEY), false, "nobody is signed in before the code");
  assert.doesNotMatch(`${err} ${JSON.stringify(err)}`, /secret|token/, "nothing to leak");
  return err;
}

test("second step: the same sign-in goes out again with the code, for every provider", async () => {
  const signIns: Array<[string, () => Promise<unknown>]> = [
    ["email", () => auth.emailSignIn("a@example.com", "secret")],
    [
      "reset",
      () =>
        auth.emailResetVerify({
          email: "a@example.com",
          code: "123456",
          newPassword: "secret-tea-77",
          lang: "en",
        }),
    ],
    ["google", () => auth.signInWithGoogle()],
    ["apple", () => auth.signInWithApple()],
  ];
  for (const [provider, signIn] of signIns) {
    reactNative.Platform.OS = provider === "apple" ? "ios" : "android";
    try {
      freshPhone();
      script = [codeWanted, codeWrong, reply(200, session("acct", "a@example.com"))];
      const step = await secondStep(signIn());
      refusal(await rejection(step.finish("000000")), "mfa_invalid_code", 403);
      assert.equal(secure.has(SESSION_KEY), false, provider);
      const user = (await step.finish("123456")) as { email?: string };
      assert.equal(user.email, "a@example.com");
      assert.equal(secure.get(SESSION_KEY), "jwt.acct");
      assert.equal("mfa_code" in (calls[0].body ?? {}), false, "no code before one is asked for");
      assert.deepEqual(calls[1], { ...calls[0], body: { ...calls[0].body, mfa_code: "000000" } });
      assert.deepEqual(calls[2], { ...calls[0], body: { ...calls[0].body, mfa_code: "123456" } });
      assert.equal(googleSignIns, provider === "google" ? 1 : 0, "the chooser opened once");
    } finally {
      reactNative.Platform.OS = "android";
    }
  }
});

test("second step: an expired code leaves the old ledger intact after choosing Start fresh", async () => {
  for (const choice of ["keep", "wipe"] as const) {
    const install = boundPhone("acct-old");
    const { asked, prompt } = prompter(choice);
    script = [
      codeWanted,
      differentAccount,
      // Reading the question took longer than the code lives.
      codeWrong,
      freshSession("acct-new", "new@example.com"),
    ];
    const step = await secondStep(
      auth.emailSignIn("new@example.com", "secret", { onDifferentAccount: prompt }),
    );
    assert.equal(asked.length, 0, "not before the code");
    assert.equal(trace.includes("resetAllLocalData"), false);
    refusal(await rejection(step.finish("111111")), "mfa_invalid_code", 403);
    assert.ok(
      fixture.prepare("SELECT 1 FROM users WHERE id = 'self'").get(),
      "ledger survives the refusal",
    );
    assert.equal(metaGet("install_id"), install, "old install still owns the ledger");
    assert.equal(metaGet("account_id"), "acct-old");
    assert.equal(trace.includes("resetAllLocalData"), false);
    await step.finish("222222");
    assert.equal(asked.length, 1, "asked once");
    assert.deepEqual(
      calls.map((c) => c.body?.mfa_code),
      [undefined, "111111", "111111", "222222"],
      "the answer goes out with the code just typed",
    );
    const last = calls[3].body ?? {};
    assert.equal(last.allow_switch, choice === "keep" ? true : undefined);
    assert.equal(last.install_id === install, choice === "keep");
    assert.equal(
      last.install_id,
      calls[2].body?.install_id,
      "retry preserves the reserved install",
    );
    assert.equal(trace.includes("resetAllLocalData"), choice === "wipe");
    assert.equal(metaGet("account_id"), "acct-new");
  }
});

test("second step: an older server asks about the other account first, and only once", async () => {
  for (const choice of ["keep", "wipe"] as const) {
    boundPhone("acct-old");
    const { asked, prompt } = prompter(choice);
    script = [differentAccount, codeWanted, freshSession("acct-new", "new@example.com")];
    const step = await secondStep(
      auth.emailSignIn("new@example.com", "secret", { onDifferentAccount: prompt }),
    );
    assert.equal(asked.length, 1);
    await step.finish("123456");
    assert.equal(asked.length, 1, "the answer is remembered");
    const last = calls[2].body ?? {};
    assert.equal(last.mfa_code, "123456");
    assert.equal(last.allow_switch, choice === "keep" ? true : undefined);
    assert.equal("current_account_id" in last, choice === "keep");
    assert.equal(metaGet("account_id"), "acct-new");
  }
});

test("second step: a token that ran out meanwhile is refused before it goes out", async () => {
  freshPhone();
  const realNow = Date.now;
  const start = Date.now();
  googleResult = {
    type: "success",
    data: { idToken: jwtWith({ sub: "g", iat: inSeconds(0), exp: inSeconds(3600) }) },
  };
  script = [codeWanted];
  const step = await secondStep(auth.signInWithGoogle());
  Date.now = () => start + 3_590_000;
  try {
    const err = await rejection(step.finish("123456"));
    assert.ok(err instanceof auth.SignInFailedError && err.stage === "token_expired");
    assert.equal(calls.length, 1, "nothing sent");
  } finally {
    Date.now = realNow;
  }
});

test("second step: a reset whose answer was lost is settled with the new password and the code", async () => {
  freshPhone();
  const RESET = `${BASE}/v1/auth/email/reset/verify`;
  script = [
    codeWanted,
    lost,
    lost,
    reply(401, { error: "x", error_code: "invalid_code" }),
    reply(200, session("acct", "a@example.com")),
  ];
  const step = await secondStep(
    auth.emailResetVerify({
      email: "a@example.com",
      code: "123456",
      newPassword: "secret-tea-77",
      lang: "en",
    }),
  );
  const net = await rejection(step.finish("111111"));
  assert.ok(net instanceof auth.SignInFailedError && net.stage === "network");
  await step.finish("222222");
  assert.deepEqual(
    calls.map((c) => c.url),
    [RESET, RESET, RESET, RESET, SIGNIN],
  );
  assert.equal(calls[4].body?.password, "secret-tea-77");
  assert.equal(calls[4].body?.mfa_code, "222222");
  assert.equal(secure.get(SESSION_KEY), "jwt.acct");
});

test("second step: the retry fallback can ask for the code too", async () => {
  freshPhone();
  script = [
    lost,
    reply(409, { error: "x", error_code: "account_exists" }),
    codeWanted,
    reply(200, session("acct", "a@example.com")),
  ];
  const step = await secondStep(
    auth.emailSignUpVerify({
      email: "a@example.com",
      code: "123456",
      password: "secret-tea-77",
      lang: "en",
    }),
  );
  await step.finish("123456");
  assert.deepEqual([calls[3].url, calls[3].body?.mfa_code], [SIGNIN, "123456"]);
});

test("connecting: the same chooser, a token that is checked again before it goes out twice", async () => {
  freshPhone();
  const google = await auth.acquireProviderToken("google");
  assert.equal(google.token, "google.id.token");
  google.requireLive();
  assert.equal(googleSignOuts, 1, "the chooser always asks which account");
  googleResult = { type: "success", data: { idToken: jwtWith({ sub: "g", exp: inSeconds(5) }) } };
  const old = await auth.acquireProviderToken("google");
  assert.throws(
    () => old.requireLive(),
    (err) => err instanceof auth.SignInFailedError && err.stage === "token_expired",
  );
  googleResult = { type: "cancelled", data: null };
  assert.equal(auth.isCancellation(await rejection(auth.acquireProviderToken("google"))), true);
  reactNative.Platform.OS = "ios";
  try {
    assert.equal((await auth.acquireProviderToken("apple")).token, "apple.id.token");
  } finally {
    reactNative.Platform.OS = "android";
  }
  assert.equal(calls.length, 0, "a token alone changes nothing");
  assert.equal(metaGet("apple_pending_display_name"), null);
});

test("pending code step: 15 minutes, then forgotten; never a secret", async () => {
  freshPhone();
  const realNow = Date.now;
  let clock = 1_790_000_000_000;
  Date.now = () => clock;
  try {
    script = [reply(200, { status: "sent", resend_after_s: 60 })];
    await auth.emailSignUpStart("a@example.com", "en");
    clock += 14 * 60_000;
    assert.equal((await auth.readEmailFlowPending())?.email, "a@example.com", "14 min: reopened");
    clock += 61_000;
    assert.equal(await auth.readEmailFlowPending(), null, "15 min: the code is dead");
    assert.equal(metaGet(PENDING_KEY), "", "and forgotten");
    // A clock set back by more than the code's life ends it too.
    metaSet(
      PENDING_KEY,
      JSON.stringify({ purpose: "signup", email: "a@example.com", sent_at: clock + 20 * 60_000 }),
    );
    assert.equal(await auth.readEmailFlowPending(), null);
    for (const raw of [
      "{",
      "null",
      JSON.stringify({ purpose: "login", email: "a@example.com", sent_at: clock }),
      JSON.stringify({ purpose: "signup", sent_at: clock }),
      JSON.stringify({ purpose: "signup", email: "a@example.com", sent_at: String(clock) }),
    ]) {
      metaSet(PENDING_KEY, raw);
      assert.equal(await auth.readEmailFlowPending(), null, `unreadable: ${raw}`);
      assert.equal(metaGet(PENDING_KEY), "", "forgotten");
    }
    metaSet(PENDING_KEY, JSON.stringify({ purpose: "reset", email: "a@x.co", sent_at: clock }));
    await auth.clearEmailFlowPending();
    assert.equal(await auth.readEmailFlowPending(), null, "Back / Change email forget it");
  } finally {
    Date.now = realNow;
  }
});

test("discovery visibility: explicit choice, old-server refusal and session-bound replies", async () => {
  freshPhone();
  refusal(await rejection(auth.setAccountDiscovery(true)), "session_expired", 401);
  assert.equal(calls.length, 0, "signed-out accounts never publish visibility");

  boundPhone("discovery-owner");
  accountCache = "discovery-owner";
  signedIn("jwt.discovery-owner");
  script = [reply(200, { discovery_enabled: true })];
  assert.equal(await auth.setAccountDiscovery(true), true);
  assert.deepEqual(calls.at(-1), {
    url: `${BASE}/v1/account/discovery`,
    method: "PUT",
    body: { enabled: true },
    auth: "Bearer jwt.discovery-owner",
  });
  script = [reply(200, { discovery_enabled: false })];
  assert.equal(await auth.setAccountDiscovery(false), false, "opt-out is acknowledged by server");
  script = [reply(200, {})];
  assert.ok(
    (await rejection(auth.setAccountDiscovery(true))) instanceof auth.SignInFailedError,
    "an older or malformed server reply must not claim visibility was saved",
  );

  const requestedSession = await auth.captureCurrentSession();
  script = [
    (call) => {
      assert.equal(call.auth, "Bearer jwt.discovery-owner");
      accountCache = "another-account";
      secure.set(SESSION_KEY, "jwt.another-account");
      return reply(200, { discovery_enabled: true })();
    },
  ];
  assert.ok(
    (await rejection(auth.setAccountDiscovery(true, requestedSession))) instanceof
      auth.SessionChangedError,
    "late reply cannot repaint a different account's visibility",
  );
  const count = calls.length;
  assert.ok(
    (await rejection(auth.setAccountDiscovery(false, requestedSession))) instanceof
      auth.SessionChangedError,
  );
  assert.equal(calls.length, count, "stale choices are rejected before sending");
});

const thisDevice = {
  platform: "ios",
  provider: "apple",
  current: true,
  app_version: "2.4.0",
  last_seen_at_ms: 1700000001000,
  last_sign_in_at_ms: 1700000000000,
};

test("account devices: session-bound, current first, newest others first, no private IDs", async () => {
  boundPhone("device-owner");
  accountCache = "device-owner";
  const signedOut = await auth.captureCurrentSession();
  signedIn("jwt.device-owner");
  refusal(await rejection(auth.fetchAccountDevices(signedOut)), "session_expired", 401);
  assert.equal(calls.length, 0, "Never fall back to the token of a later sign-in");
  const session = await auth.captureCurrentSession();
  const other = {
    current: false,
    platform: "android",
    provider: "google",
    last_seen_at_ms: 1700000004000,
    last_sign_in_at_ms: 1700000001000,
  };
  script = [
    reply(200, {
      devices: [
        { ...other, platform: "unknown", provider: "unknown", last_seen_at_ms: 1700000002000 },
        other,
        { ...thisDevice, install_id: "private", account_id: "private" },
        { ...other, platform: "web", provider: "email", last_sign_in_at_ms: 1700000003000 },
      ],
    }),
  ];
  const devices = await auth.fetchAccountDevices(session);
  assert.deepEqual(calls, [
    {
      url: `${BASE}/v1/account/devices`,
      method: "GET",
      body: undefined,
      auth: "Bearer jwt.device-owner",
    },
  ]);
  assert.deepEqual(devices[0], {
    id: null,
    platform: "ios",
    provider: "apple",
    current: true,
    appVersion: "2.4.0",
    lastSeenAtMs: thisDevice.last_seen_at_ms,
    lastSignInAtMs: thisDevice.last_sign_in_at_ms,
    model: null,
    browser: null,
    system: null,
    sessions: 1,
  });
  assert.deepEqual(
    devices.slice(1).map((d) => [d.platform, d.provider, d.appVersion]),
    [
      ["web", "email", null],
      ["android", "google", null],
      ["unknown", "unknown", null],
    ],
  );
  script = [reply(401, {})];
  refusal(await rejection(auth.fetchAccountDevices(session)), "session_expired", 401);
  script = [lost];
  const offline = await rejection(auth.fetchAccountDevices(session));
  assert.ok(offline instanceof auth.SignInFailedError && offline.stage === "network");
  assert.equal(calls.length, 3, "Offline failure never returns a stale list or retries");
});

test("account devices: malformed or ambiguous lists are rejected in full", async () => {
  boundPhone("device-owner");
  accountCache = "device-owner";
  signedIn();
  const session = await auth.captureCurrentSession();
  for (const devices of [
    undefined,
    {},
    [],
    [null],
    [thisDevice, null],
    [thisDevice, thisDevice],
    [{ ...thisDevice, current: false }],
    [{ ...thisDevice, current: "true" }],
    [{ ...thisDevice, platform: "unexpected" }],
    [{ ...thisDevice, provider: "unexpected" }],
    [{ ...thisDevice, app_version: 1 }],
    [{ ...thisDevice, app_version: "2.4.0\nCurrent device" }],
    [{ ...thisDevice, last_seen_at_ms: "1" }],
    [{ ...thisDevice, last_seen_at_ms: Number.MAX_SAFE_INTEGER }],
    [{ ...thisDevice, last_sign_in_at_ms: 0 }],
    [{ ...thisDevice, last_sign_in_at_ms: thisDevice.last_seen_at_ms + 1 }],
  ]) {
    script = [reply(200, { devices })];
    const error = await rejection(auth.fetchAccountDevices(session));
    assert.ok(error instanceof auth.SignInFailedError && error.stage === "server");
  }
});

test("account devices: a switch discards late replies and blocks stale requests", async () => {
  for (const status of [200, 401]) {
    boundPhone("device-owner");
    accountCache = "device-owner";
    signedIn("jwt.device-owner");
    const session = await auth.captureCurrentSession();
    script = [
      () => {
        accountCache = "replacement";
        signedIn("jwt.replacement");
        return reply(status, { devices: [thisDevice] })();
      },
    ];
    await assert.rejects(auth.fetchAccountDevices(session), auth.SessionChangedError);
    await assert.rejects(auth.fetchAccountDevices(session), auth.SessionChangedError);
    assert.equal(calls.length, 1);
  }
});

test("account devices: signing one out, or all others, answers with what is left", async () => {
  boundPhone("device-owner");
  accountCache = "device-owner";
  signedIn("jwt.device-owner");
  const session = await auth.captureCurrentSession();
  const web = {
    id: "row-1",
    platform: "web",
    provider: "email",
    current: false,
    last_seen_at_ms: 1700000004000,
    last_sign_in_at_ms: 1700000001000,
    browser: "chrome",
    system: "windows",
    sessions: 3,
  };
  const phone = { ...web, id: "row-2", platform: "android", model: "Redmi Note 9" };
  for (const target of [{ id: "row-2" }, { others: true }] as const) {
    script = [reply(200, { devices: [thisDevice, web, { ...phone, sessions: undefined }] })];
    const left = await auth.signOutAccountDevices(session, target);
    assert.deepEqual(calls.at(-1), {
      url: `${BASE}/v1/account/devices/sign-out`,
      method: "POST",
      body: target,
      auth: "Bearer jwt.device-owner",
    });
    assert.deepEqual(
      left.map((d) => [d.id, d.browser, d.system, d.model, d.sessions]),
      [
        [null, null, null, null, 1],
        ["row-1", "chrome", "windows", null, 3],
        ["row-2", "chrome", "windows", "Redmi Note 9", 1],
      ],
    );
  }
  script = [reply(409, { error: "x", error_code: "current_session" })];
  refusal(
    await rejection(auth.signOutAccountDevices(session, { id: "row-1" })),
    "current_session",
    409,
  );
});

const ME = {
  account_number: "48219073",
  email: "a@gmail.com",
  has_password: true,
  login_email: "a@gmail.com",
  providers: ["google", "email"],
  sign_in_methods: [
    { provider: "google", email: "a@gmail.com" },
    { provider: "email", email: "a@gmail.com" },
  ],
  session_provider: "google",
  mfa: { enabled: true, recovery_codes_left: 9 },
};

test("account security: every request, its answer, and a confirmation that names its ways", async () => {
  boundPhone("owner");
  accountCache = "owner";
  signedIn("jwt.owner");
  const session = await auth.captureCurrentSession();
  const requests: Array<[() => Promise<unknown>, string, string, unknown, unknown?]> = [
    [() => security.fetchAccountSecurity(session), "GET", "me", undefined, ME],
    [
      () => security.connectProvider(session, "apple", "a.token", "fa"),
      "POST",
      "identities/apple",
      { token: "a.token", lang: "fa" },
      ME,
    ],
    [
      () => security.disconnectProvider(session, "google", "ps"),
      "DELETE",
      "identities/google?lang=ps",
      undefined,
      ME,
    ],
    [() => security.turnOffTwoStep(session, "en"), "DELETE", "mfa?lang=en", undefined, ME],
  ];
  for (const [run, method, path, body, answer] of requests) {
    script = [reply(200, answer)];
    const me = (await run()) as import("../auth").AccountMe;
    assert.deepEqual(calls.at(-1), {
      url: `${BASE}/v1/account/${path}`,
      method,
      body,
      auth: "Bearer jwt.owner",
    });
    assert.equal(me.accountNumber, "48219073");
    assert.deepEqual(me.signInMethods, [
      { provider: "google", email: "a@gmail.com" },
      { provider: "email", email: "a@gmail.com" },
    ]);
    assert.equal(me.sessionProvider, "google");
    assert.deepEqual(me.twoStep, { enabled: true, recoveryCodesLeft: 9 });
    script = [reply(200, {})];
    const empty = await rejection(run());
    assert.ok(empty instanceof auth.SignInFailedError, `${path}: an empty page is no account`);
  }

  const codes = ["A0X0-7M20", "B1Y1-8N31"];
  const secret = "ABCDEFGHIJKLMNOP234567ABCDEFGHIJ";
  const link = `otpauth://totp/Kaata:a@gmail.com?issuer=Kaata&secret=${secret}`;
  const plain: Array<[() => Promise<unknown>, string, unknown, unknown, unknown]> = [
    [
      () => security.sendConfirmationCode(session, "fa"),
      "confirm/start",
      { lang: "fa" },
      { status: "sent", resend_after_s: 45, email: "a•••@gmail.com" },
      45,
    ],
    [
      () => security.confirmAccount(session, "password", "secret"),
      "confirm",
      { password: "secret" },
      { status: "ok" },
      undefined,
    ],
    [
      () => security.confirmAccount(session, "email", "123456"),
      "confirm",
      { code: "123456" },
      { status: "ok" },
      undefined,
    ],
    [
      () => security.confirmAccount(session, "authenticator", "A0X0-7M20"),
      "confirm",
      { mfa_code: "A0X0-7M20" },
      { status: "ok" },
      undefined,
    ],
    [() => security.setUpTwoStep(session), "mfa/setup", {}, { secret, link }, { secret, link }],
    [
      () => security.turnOnTwoStep(session, "123456", "ps"),
      "mfa/enable",
      { code: "123456", lang: "ps" },
      { recovery_codes: codes },
      codes,
    ],
    [
      () => security.newRecoveryCodes(session),
      "mfa/recovery-codes",
      {},
      { recovery_codes: codes },
      codes,
    ],
  ];
  for (const [run, path, body, answer, expected] of plain) {
    script = [reply(200, answer)];
    assert.deepEqual(await run(), expected, path);
    assert.deepEqual(calls.at(-1), {
      url: `${BASE}/v1/account/${path}`,
      method: "POST",
      body,
      auth: "Bearer jwt.owner",
    });
  }
  for (const [run, answer] of [
    [() => security.confirmAccount(session, "password", "x"), {}],
    [() => security.setUpTwoStep(session), { secret, link: "https://example.com" }],
    [() => security.setUpTwoStep(session), { secret: "no", link }],
    [() => security.newRecoveryCodes(session), { recovery_codes: [] }],
    [() => security.newRecoveryCodes(session), { recovery_codes: ["A0X0-7M20", 1] }],
  ] as Array<[() => Promise<unknown>, unknown]>) {
    script = [reply(200, answer)];
    assert.ok((await rejection(run())) instanceof auth.SignInFailedError);
  }

  script = [
    reply(403, {
      error: "x",
      error_code: "confirm_required",
      methods: ["email", "password", "carrier-pigeon"],
      email: "a•••@gmail.com",
    }),
  ];
  const wanted = refusal(
    await rejection(security.turnOffTwoStep(session, "en")),
    "confirm_required",
    403,
  );
  assert.deepEqual(security.neededConfirmation(wanted), {
    methods: ["password", "email"],
    email: "a•••@gmail.com",
  });
  assert.deepEqual(
    security.neededConfirmation(new auth.EmailAuthError("confirm_required", 403)),
    { methods: [], email: null },
    "only a new sign-in",
  );
  assert.equal(security.neededConfirmation(new auth.EmailAuthError("mfa_on", 409)), null);
  assert.equal(security.neededConfirmation(new Error("x")), null);
});

test("account security: a switch while a change is on its way discards the answer", async () => {
  boundPhone("owner");
  accountCache = "owner";
  signedIn("jwt.owner");
  const session = await auth.captureCurrentSession();
  script = [
    () => {
      accountCache = "replacement";
      signedIn("jwt.replacement");
      return reply(200, { recovery_codes: ["A0X0-7M20"] })();
    },
  ];
  await assert.rejects(security.newRecoveryCodes(session), auth.SessionChangedError);
  await assert.rejects(security.newRecoveryCodes(session), auth.SessionChangedError);
  assert.equal(calls.length, 1, "nor is another one sent");
});

test("account endpoints: session-bound, sent once, typed refusals", async () => {
  freshPhone();
  refusal(await rejection(auth.fetchAccountMe()), "session_expired", 401);
  assert.equal(calls.length, 0, "no session, no request");
  signedIn("jwt.me");
  script = [
    reply(200, {
      email: "x@privaterelay.appleid.com",
      login_email: null,
      username: null,
      has_password: false,
      providers: ["apple"],
      name: "Ahmad",
    }),
  ];
  assert.deepEqual(await auth.fetchAccountMe(), {
    accountNumber: null,
    email: "x@privaterelay.appleid.com",
    loginEmail: null,
    username: null,
    discoveryEnabled: false,
    hasPassword: false,
    providers: ["apple"],
    name: "Ahmad",
    // An older server says nothing: treat the name as the provider's.
    nameExplicit: false,
    setupEmail: null,
    signInMethods: [],
    sessionProvider: null,
    twoStep: { enabled: false, recoveryCodesLeft: 0 },
  });
  assert.deepEqual(calls[0], {
    url: `${BASE}/v1/account/me`,
    method: "GET",
    body: undefined,
    auth: "Bearer jwt.me",
  });
  script = [
    reply(200, {
      email: "a@gmail.com",
      providers: ["google"],
      name: "Chosen In Kaata",
      name_explicit: true,
    }),
  ];
  assert.equal(
    (await auth.fetchAccountMe()).nameExplicit,
    true,
    "an explicit Kaata name is marked",
  );
  // 401 always means the session ended, whatever the body names.
  script = [reply(401, { error: "x", error_code: "wrong_password" })];
  refusal(
    await rejection(auth.changePassword("old", "Kabul-tea-77", "en")),
    "session_expired",
    401,
  );
  // A wrong current password is 403, never 401.
  script = [reply(403, { error: "wrong", error_code: "wrong_password" })];
  refusal(await rejection(auth.changePassword("old", "Kabul-tea-77", "en")), "wrong_password", 403);
  assert.equal(calls.at(-1)?.method, "PUT");
  assert.equal(calls.at(-1)?.url, `${BASE}/v1/account/password`);
  assert.deepEqual(calls.at(-1)?.body, {
    current_password: "old",
    new_password: "Kabul-tea-77",
    lang: "en",
  });
  // Sent ONCE even when lost: a second send would read as a wrong password.
  const before = calls.length;
  script = [lost];
  const lostErr = await rejection(auth.changePassword("old", "Kabul-tea-77", "en"));
  assert.ok(lostErr instanceof auth.SignInFailedError && lostErr.stage === "network");
  assert.equal(calls.length, before + 1);
  // Setup: to an address of the user's choosing, or the account's own.
  script = [reply(200, { status: "sent", resend_after_s: 60 })];
  await auth.passwordSetupStart(" me@example.com ", "fa");
  assert.equal(calls.at(-1)?.url, `${BASE}/v1/account/password/setup/start`);
  assert.deepEqual(calls.at(-1)?.body, {
    email: "me@example.com",
    lang: "fa",
    can_confirm: true,
  });
  assert.equal((await auth.readEmailFlowPending())?.purpose, "setup");
  script = [reply(400, { error: "relay", error_code: "email_required" })];
  refusal(await rejection(auth.passwordSetupStart(null, "en")), "email_required", 400);
  assert.deepEqual(calls.at(-1)?.body, { lang: "en", can_confirm: true });
  for (const code of ["password_exists", "email_in_use"]) {
    script = [reply(409, { error: "x", error_code: code })];
    refusal(await rejection(auth.passwordSetupStart("me@example.com", "en")), code, 409);
  }
  script = [reply(200, { has_password: true, login_email: "me@example.com" })];
  assert.deepEqual(await auth.passwordSetupVerify("123456", "Kabul-tea-77", "fa"), {
    loginEmail: "me@example.com",
  });
  assert.deepEqual(calls.at(-1)?.body, {
    code: "123456",
    new_password: "Kabul-tea-77",
    lang: "fa",
  });
  assert.equal(secure.get(SESSION_KEY), "jwt.me", "no new session");
  assert.equal(await auth.readEmailFlowPending(), null, "the setup step is done");
  // Username: set (the server lowercases), refused, removed.
  script = [reply(200, { username: "ahmad_k" })];
  assert.equal(await auth.setUsername("  Ahmad_K "), "ahmad_k");
  assert.equal(calls.at(-1)?.url, `${BASE}/v1/account/username`);
  assert.deepEqual(calls.at(-1)?.body, { username: "Ahmad_K" });
  script = [reply(409, { error: "taken", error_code: "username_taken" })];
  refusal(await rejection(auth.setUsername("ahmad")), "username_taken", 409);
  script = [reply(400, { error: "bad", error_code: "invalid_username", reason: "reserved" })];
  const reserved = refusal(await rejection(auth.setUsername("kaata_x")), "invalid_username", 400);
  assert.equal(reserved.extra.reason, "reserved");
  script = [reply(200, { username: null })];
  assert.equal(await auth.setUsername(""), null, "removed");
  assert.deepEqual(calls.at(-1)?.body, { username: "" });
  script = [reply(200, { name: "Ahmad" })];
  assert.equal(await auth.setAccountName(" Ahmad "), "Ahmad");
  assert.deepEqual(calls.at(-1)?.body, { name: "Ahmad" });
});

test("rules: codes, addresses, passwords and usernames mirror the server", async () => {
  assert.equal(rules.normalizeCodeInput("۱۲۳ ٤٥٦"), "123456", "Persian and Arabic-Indic digits");
  assert.equal(rules.normalizeCodeInput("12-34 56 78"), "123456");
  assert.equal(rules.normalizeCodeInput("abc"), "");
  assert.equal(rules.emailProblem("  "), "empty");
  for (const bad of [
    "ahmad",
    "ahmad@",
    "@example.com",
    "a b@example.com",
    "a@b",
    "a@[1.2.3.4]",
    "a@@b.com",
    ".a@b.com",
    "a..b@c.com",
    '"a"@b.com',
    "Ahmad <a@b.com>",
    "احمد@example.com",
  ]) {
    assert.equal(rules.emailProblem(bad), "format", bad);
  }
  assert.equal(rules.emailProblem("x@privaterelay.appleid.com"), "relay");
  for (const ok of ["ahmad@example.com", " A.Karimi+shop@Gmail.com ", "user۱@mail.kaata.af"]) {
    assert.equal(rules.emailProblem(ok), null, ok);
  }
  assert.equal(rules.normalizeEmailInput(" user۱@example.com "), "user1@example.com");
  assert.equal(rules.isGmailAddress(" A@GMAIL.COM"), true);
  assert.equal(rules.isGmailAddress("a@googlemail.com"), true);
  assert.equal(rules.isGmailAddress("a@gmail.co"), false);
  // Passwords: the structural rules only; common and personal are the server's.
  assert.equal(rules.newPasswordProblem("short1"), "too_short");
  assert.equal(rules.newPasswordProblem(`Ka-${"x1".repeat(63)}`), "too_long");
  assert.equal(rules.newPasswordProblem(" Kabul-tea-77"), "whitespace");
  assert.equal(rules.newPasswordProblem("90731526481"), "digits", "digits only, under 12");
  assert.equal(rules.newPasswordProblem("۹۰۷۳۱۵"), "digits", "the numeric minimum also applies below 8");
  assert.equal(rules.newPasswordProblem("907315264810"), null, "12 digits are allowed");
  assert.equal(rules.newPasswordProblem("abcdef-Kabul"), "pattern", "a rising run of six");
  assert.equal(rules.newPasswordProblem("Kabul-fedcba"), "pattern", "a falling run");
  assert.equal(rules.newPasswordProblem("Kabul-zzzzzz"), "pattern", "a repeated run");
  assert.equal(rules.newPasswordProblem("abcde-Kabul1"), null, "a run of five is fine");
  assert.equal(rules.newPasswordProblem("Kabul-tea-77"), null);
  assert.equal(rules.newPasswordProblem("password1"), null, "common: the server's call");
  // Canonicalized like the server: the same visible password from any keyboard.
  assert.equal(rules.canonicalPassword("\u0643\u064a\u0649\u200c\u06f1"), "\u06a9\u06cc\u06cc1");
  assert.equal(rules.newPasswordProblem("abc\u200cdefg"), "too_short", "joiners count for nothing");
  assert.equal(keyRules.newPasswordHint(""), "auth.error.password.too_short");
  assert.equal(keyRules.newPasswordHint("۹۰۷۳۱۵۲۶۴۸۱"), "auth.error.password.digits");
  assert.equal(keyRules.newPasswordHint("907315264810"), "auth.email.newPassword.helper");
  assert.equal(keyRules.newPasswordHint("Kabul-tea-77"), "auth.email.newPassword.helper");
  // Usernames.
  assert.equal(rules.usernameProblem(" Ahmad_77 "), null);
  assert.equal(rules.normalizeUsernameInput(" Ahmad_۷۷ "), "ahmad_77");
  for (const bad of ["ab", "1ahmad", "ahmad..k", "ahmad.", "ahmad k", "a".repeat(31), "احمد"]) {
    assert.equal(rules.usernameProblem(bad), "format", bad);
  }
  for (const reserved of ["kaata_shop", "theadmin", "helpdesk", "rootbeer"]) {
    assert.equal(rules.usernameProblem(reserved), "reserved", reserved);
  }
  assert.equal(rules.countdownText(42), "0:42");
  assert.equal(rules.countdownText(75), "1:15");
  assert.equal(rules.countdownText(0), "0:00");
  assert.equal(rules.waitText(42), "42 seconds");
  assert.equal(rules.waitText(60), "1 minute");
  assert.equal(rules.waitText(61), "2 minutes");
  assert.equal(rules.waitText(3600), "1 hour");
  assert.equal(rules.waitText(5400), "2 hours");
});

// Every error_code of docs/kaata-accounts.md §6, with the details it can carry.
const ERROR_CODES: Array<[string, number, Record<string, unknown>?]> = [
  ["invalid_email", 400, { reason: "format" }],
  ["invalid_email", 400, { reason: "relay" }],
  ["invalid_email", 400, { reason: "disposable" }],
  ["email_required", 400],
  ["email_in_use", 409],
  ...["too_short", "too_long", "whitespace", "common", "personal", "pattern", "new_one"].map(
    (reason): [string, number, Record<string, unknown>] => ["weak_password", 400, { reason }],
  ),
  ["invalid_code_format", 400],
  ["invalid_code", 401],
  ["account_exists", 409],
  ["invalid_credentials", 401],
  ["wrong_password", 403],
  ["no_password", 409],
  ["password_exists", 409],
  ["invalid_username", 400, { reason: "format" }],
  ["invalid_username", 400, { reason: "reserved" }],
  ["username_taken", 409],
  ["invalid_name", 400],
  ["provider_name", 409],
  ["too_many_attempts", 429, { retryAfterS: 300 }],
  ["too_many_attempts", 429],
  ["too_many_requests", 429, { retryAfterS: 3600, limit: "hour" }],
  ["too_many_requests", 429],
  ["rate_limited", 429, { retryAfterS: 30 }],
  ["rate_limited", 429],
  ["email_unavailable", 503],
  ["busy", 503],
  ["account_disabled", 403],
  ["session_expired", 401],
  ["email_fixed", 409],
  ["provider_session_required", 403],
  ["mfa_invalid_code", 403],
  ["mfa_off", 409],
  ["mfa_on", 409],
  ["mfa_required", 403],
  ["identity_in_use", 409],
  ["provider_connected", 409],
  ["invalid_token", 400],
  ["session_method", 409],
  ["confirm_required", 403],
  ["confirm_unavailable", 409],
  ["current_session", 409],
  ["unavailable", 503],
];

test("copy: every error code of §6 has its own words, in English and Dari", async () => {
  try {
    for (const [code, status, extra] of ERROR_CODES) {
      i18n.setLocale("en");
      const en = rules.accountRefusal(new auth.EmailAuthError(code, status, extra ?? {}));
      assert.ok(en && en.text && !/^(auth|security)\./.test(en.text), `${code}: English copy`);
      i18n.setLocale("fa");
      const fa = rules.accountRefusal(new auth.EmailAuthError(code, status, extra ?? {}));
      assert.ok(fa && fa.text !== en.text && /[\u0600-\u06ff]/.test(fa.text), `${code}: own Dari`);
    }
  } finally {
    i18n.setLocale("en");
  }
  const timed = rules.accountRefusal(
    new auth.EmailAuthError("too_many_attempts", 429, { retryAfterS: 300 }),
  );
  assert.match(timed?.text ?? "", /5 minutes/, "the wait is in the words");
  assert.equal(rules.accountRefusal(new auth.EmailAuthError("invalid_code", 401))?.field, "code");
  assert.equal(
    rules.accountRefusal(new auth.EmailAuthError("wrong_password", 403))?.field,
    "currentPassword",
  );
  assert.equal(rules.accountRefusal(new auth.SignInFailedError("timeout", "t")), null);
  assert.equal(rules.accountRefusal(new Error("x")), null);
  assert.equal(rules.accountRefusal(new auth.EmailAuthError("mfa_invalid_code", 403))?.field, "code");
  assert.equal(
    rules.accountRefusal(new auth.SecondStepError(async () => ({}) as never)),
    null,
    "a step of the sign-in, not a refusal",
  );
  const connecting = (stage: string, detail = "") =>
    rules.connectFailureText(new auth.SignInFailedError(stage as never, "x", detail), "Google");
  assert.equal(connecting("token_expired"), "Google didn’t confirm it. Try again.");
  assert.equal(connecting("no_id_token"), "Google didn’t confirm it. Try again.");
  assert.equal(connecting("google_network"), i18n.t("security.googleFailed"));
  assert.equal(connecting("play_services"), i18n.t("security.playServices"));
  assert.equal(connecting("server", "apple_unavailable"), i18n.t("security.unavailable"));
  assert.equal(connecting("network"), i18n.t("auth.error.networkConnection"));
  assert.match(
    rules.connectFailureText(new auth.EmailAuthError("identity_in_use", 409), "Apple"),
    /^This Apple account already opens another Kaata account\./,
  );
  assert.equal(
    rules.accountFailureText(new auth.SignInFailedError("network", "x")),
    i18n.t("auth.error.networkConnection"),
  );
  assert.equal(
    rules.accountFailureText(new auth.SignInFailedError("server", "x", "500")),
    `${i18n.t("account.signin.error")} (server 500)`,
  );
});

test("copy: every new string in English and its own Dari; provider-neutral where it must be", async () => {
  const src = readFileSync(require.resolve("../i18n"), "utf8");
  assert.ok(!src.includes("auth.username."), "the review login's strings are gone");
  const pattern =
    /^\s+"((?:auth\.(?:email|password|error|wait)|account\.(?:signin|differentAccount)|accountPassword|accountUsername|security)\.[^"]+)":/gm;
  const keys = new Set([...src.matchAll(pattern)].map((m) => m[1]));
  for (const extra of [
    "onboardingMode.email.title",
    "menu.account.signIn.email",
    "menu.account.signIn.choose",
    "inviteAccept.signin.cta",
  ]) {
    keys.add(extra);
  }
  assert.ok(keys.size > 80, `found ${keys.size} keys`);
  for (const key of keys) {
    const en = i18n.tIn("en", key as never);
    assert.ok(en && en !== key, `${key}: English`);
    for (const locale of ["fa", "ps"] as const) {
      const translated = i18n.tIn(locale, key as never);
      assert.ok(translated && translated !== en && translated !== key, `${key}: its own ${locale}`);
    }
  }
  for (const key of [
    "account.differentAccount.title",
    "account.differentAccount.body",
    "vaultPair.instructions.server",
    "vaultPair.fineprint.server",
    "vaultPairScan.error.signInRequired",
    "vaultPairScan.error.accountMismatch",
    "pairLink.signin.body",
    "pairLink.error.accountMismatch",
    "invite.gmailDotHint",
    "inviteAccept.signin.body",
    "inviteAccept.error.notVisible",
  ]) {
    for (const locale of ["en", "fa", "ps"] as const) {
      assert.doesNotMatch(i18n.tIn(locale, key as never), /Google|گوگل/, `${locale} ${key}`);
    }
  }
  // The contract's own words (docs/kaata-accounts.md §7).
  assert.equal(i18n.tIn("en", "onboardingMode.email.title"), "Continue with email");
  assert.equal(
    i18n.tIn("en", "auth.email.newPassword.helper"),
    "Use this password only for Kaata.",
  );
  for (const locale of ["en", "fa", "ps"] as const) {
    assert.doesNotMatch(i18n.tIn(locale, "auth.email.newPassword.helper"), /gmail|جیمیل/i);
    assert.match(i18n.tIn(locale, "auth.error.password.digits"), /12/);
  }
  assert.equal(i18n.tIn("en", "auth.email.gmail"), "Continue with Google: no password needed");
  assert.equal(
    i18n.tIn("en", "auth.email.providerHint"),
    "Joined with Google or Apple? Use that button.",
  );
});

test("password change: this session stays, and its re-signed token is stored", async () => {
  freshPhone();
  signedIn("jwt.before");
  script = [reply(200, { status: "ok", session_jwt: "jwt.resigned" })];
  await auth.changePassword("Old-pass-11", "New-pass-22", "en");
  assert.equal(secure.get(SESSION_KEY), "jwt.resigned", "stored where every sign-in keeps it");
  // A reply without a token leaves the current one alone.
  script = [reply(200, { status: "ok" })];
  await auth.changePassword("New-pass-22", "New-pass-33", "en");
  assert.equal(secure.get(SESSION_KEY), "jwt.resigned");
  // Signed out while the change was on its way: the late reply brings nothing back.
  script = [
    async () => {
      await auth.clearLocalSession();
      return reply(200, { status: "ok", session_jwt: "jwt.late" })();
    },
  ];
  await auth.changePassword("New-pass-33", "New-pass-44", "en");
  assert.equal(secure.has(SESSION_KEY), false, "no session resurrected");
  // Another sign-in landed while the change was on its way: its session stays.
  signedIn("jwt.a");
  script = [
    async () => {
      script.unshift(reply(200, session("acct-b", "b@example.com")));
      await auth.emailSignIn("b@example.com", "pw-of-b");
      return reply(200, { status: "ok", session_jwt: "jwt.late-for-a" })();
    },
  ];
  await auth.changePassword("Pass-of-a-1", "Pass-of-a-2", "en");
  assert.equal(secure.get(SESSION_KEY), "jwt.acct-b", "the newer session is never replaced");
});

test("remove password: DELETE in the app's language; an email session is refused", async () => {
  freshPhone();
  signedIn("jwt.google");
  script = [reply(200, { has_password: false })];
  await auth.removePassword("fa");
  assert.deepEqual(calls[0], {
    url: `${BASE}/v1/account/password?lang=fa`,
    method: "DELETE",
    body: undefined,
    auth: "Bearer jwt.google",
  });
  script = [reply(403, { error: "x", error_code: "provider_session_required" })];
  const err = refusal(await rejection(auth.removePassword("en")), "provider_session_required", 403);
  const shown = rules.accountRefusal(err);
  assert.equal(shown?.field, "form");
  assert.equal(shown?.text, i18n.t("auth.error.providerSessionRequired"));
  assert.equal(secure.get(SESSION_KEY), "jwt.google", "a 403 never ends the session");
});

test("set a password: the fixed address, email_fixed, and a wrong code is 400", async () => {
  freshPhone();
  signedIn("jwt.g");
  script = [
    reply(200, {
      email: "a@gmail.com",
      login_email: null,
      username: null,
      has_password: false,
      providers: ["google"],
      name: "A",
      setup_email: "a@gmail.com",
    }),
  ];
  assert.equal((await auth.fetchAccountMe()).setupEmail, "a@gmail.com");
  script = [reply(409, { error: "x", error_code: "email_fixed" })];
  const fixed = refusal(
    await rejection(auth.passwordSetupStart("other@example.com", "en")),
    "email_fixed",
    409,
  );
  assert.equal(rules.accountRefusal(fixed)?.field, "email");
  // On a session route a wrong code is 400 invalid_code: under the code field,
  // never "you've been signed out".
  script = [reply(400, { error: "x", error_code: "invalid_code" })];
  const wrong = refusal(
    await rejection(auth.passwordSetupVerify("123456", "Kabul-tea-77", "en")),
    "invalid_code",
    400,
  );
  assert.equal(rules.accountRefusal(wrong)?.field, "code");
  assert.equal(secure.get(SESSION_KEY), "jwt.g", "the session stays");
});

test("429 rate_limited WITH an error_code: worded like the bare one, never 'code sent'", async () => {
  freshPhone();
  script = [reply(429, { error: "slow", error_code: "rate_limited", retry_after_s: 1200 })];
  const body = refusal(
    await rejection(auth.emailSignUpStart("a@example.com", "en")),
    "rate_limited",
    429,
  );
  assert.equal(body.extra.retryAfterS, 1200, "the body's wait");
  freshPhone();
  script = [reply(429, { error: "slow", error_code: "rate_limited" }, { "Retry-After": "90" })];
  const header = refusal(
    await rejection(auth.emailResetStart("a@example.com", "en")),
    "rate_limited",
    429,
  );
  assert.equal(header.extra.retryAfterS, 90, "else Retry-After");
  freshPhone();
  script = [lost, reply(429, { error: "slow", error_code: "rate_limited", retry_after_s: 60 })];
  refusal(await rejection(auth.emailSignUpStart("a@example.com", "en")), "rate_limited", 429);
  assert.equal(metaGet(PENDING_KEY), null, "a client budget is never 'the first one landed'");
  const text = rules.accountRefusal(header)?.text ?? "";
  assert.doesNotMatch(text, /network/i, "no blame on the network");
  assert.match(text, /2 minutes/);
});

test("a stale token or code is refused BEFORE 'start fresh' erases anything", async () => {
  reactNative.Platform.OS = "android";
  for (const choice of ["wipe", "keep"] as const) {
    boundPhone("acct-old");
    googleResult = {
      type: "success",
      data: { idToken: jwtWith({ sub: "g", exp: inSeconds(30) }) },
    };
    script = [differentAccount];
    const err = await rejection(auth.signInWithGoogle(prompter(choice).prompt));
    assert.ok(err instanceof auth.SignInFailedError && err.stage === "token_expired", choice);
    assert.equal(calls.length, 1, `${choice}: nothing resent`);
    assert.equal(trace.includes("resetAllLocalData"), false, `${choice}: no wipe`);
    assert.ok(fixture.prepare("SELECT 1 FROM users WHERE id = 'self'").get(), "ledger intact");
    assert.equal(metaGet("account_id"), "acct-old");
  }
  // A token with life left goes ahead.
  boundPhone("acct-old");
  googleResult = {
    type: "success",
    data: { idToken: jwtWith({ sub: "g", exp: inSeconds(3000) }) },
  };
  script = [differentAccount, freshSession("acct-g", "g@gmail.com", { sub: "g" })];
  await auth.signInWithGoogle(prompter("wipe").prompt);
  assert.ok(trace.includes("resetAllLocalData"));
  // Apple's identity token the same.
  reactNative.Platform.OS = "ios";
  try {
    boundPhone("acct-old");
    appleIdentityToken = jwtWith({ sub: "apple", exp: inSeconds(-5) });
    script = [differentAccount];
    const apple = await rejection(auth.signInWithApple(prompter("wipe").prompt));
    assert.ok(apple instanceof auth.SignInFailedError && apple.stage === "token_expired");
    assert.equal(trace.includes("resetAllLocalData"), false);
  } finally {
    reactNative.Platform.OS = "android";
  }
  // An emailed code past 14 minutes: "start fresh" is refused before the wipe.
  const args = { email: "new@example.com", code: "123456", password: "Kabul-tea-77", lang: "en" };
  const oldCode = JSON.stringify({
    purpose: "signup",
    email: "new@example.com",
    sent_at: Date.now() - 14.5 * 60_000,
  });
  boundPhone("acct-old");
  metaSet(PENDING_KEY, oldCode);
  script = [differentAccount];
  const code = await rejection(
    auth.emailSignUpVerify(args, { onDifferentAccount: prompter("wipe").prompt }),
  );
  assert.ok(code instanceof auth.SignInFailedError && code.stage === "token_expired");
  assert.equal(trace.includes("resetAllLocalData"), false);
  assert.equal(calls.length, 1);
  // "Keep" erases nothing: the code goes to the server, which judges it.
  boundPhone("acct-old");
  metaSet(PENDING_KEY, oldCode);
  script = [differentAccount, reply(401, { error: "x", error_code: "invalid_code" })];
  refusal(
    await rejection(auth.emailSignUpVerify(args, { onDifferentAccount: prompter("keep").prompt })),
    "invalid_code",
    401,
  );
  assert.equal(calls.length, 2);
});

test("a pending code step ends with every sign-in and sign-out, and is one account's", async () => {
  boundPhone("acct-a");
  signedIn("jwt.a");
  script = [reply(200, { status: "sent", resend_after_s: 60 })];
  await auth.passwordSetupStart(null, "en");
  assert.equal(JSON.parse(metaGet(PENDING_KEY) ?? "{}").account_id, "acct-a", "its account");
  assert.equal((await auth.readSetupFlowPending())?.accountId, "acct-a");
  // A Google sign-in after a set-password start: nothing left to resume.
  reactNative.Platform.OS = "android";
  script = [reply(200, session("acct-a", "a@gmail.com", { sub: "g" }))];
  await auth.signInWithGoogle();
  assert.equal(await auth.readEmailFlowPending(), null, "a sign-in ends it");
  // The next launch must know whether the phone is signed out: account-scoped
  // reminders stay hidden after a sign-out, relaunch or not (audit #25).
  assert.equal(metaGet("session_ended"), "", "a sign-in clears the signed-out marker");
  // Sign-out after a set-password start: nothing either.
  script = [reply(200, { status: "sent" })];
  await auth.passwordSetupStart(null, "en");
  assert.ok(await auth.readEmailFlowPending());
  script = [reply(200, {})];
  await auth.signOut();
  assert.equal(await auth.readEmailFlowPending(), null, "a sign-out ends it");
  assert.equal(metaGet("session_ended"), "1", "a sign-out leaves the marker for the next launch");
  // A setup step another account left behind is never offered here.
  metaSet("account_id", "acct-a");
  metaSet(
    PENDING_KEY,
    JSON.stringify({
      purpose: "setup",
      email: "x@y.co",
      sent_at: Date.now(),
      account_id: "acct-b",
    }),
  );
  assert.equal(await auth.readSetupFlowPending(), null);
  assert.equal(metaGet(PENDING_KEY), "", "and is forgotten");
  // Nor one an older build stored without its account.
  metaSet(PENDING_KEY, JSON.stringify({ purpose: "setup", email: "x@y.co", sent_at: Date.now() }));
  assert.equal(await auth.readSetupFlowPending(), null);
  // A sign-up step is the sign-in screen's, not Account settings'.
  metaSet(PENDING_KEY, JSON.stringify({ purpose: "signup", email: "x@y.co", sent_at: Date.now() }));
  assert.equal(await auth.readSetupFlowPending(), null);
  assert.equal((await auth.readEmailFlowPending())?.purpose, "signup", "left for its screen");
});

test("only the newest session token counts: stale refreshes and stale 401s change nothing", async () => {
  const claims = { account_id: "acct", install_id: "i", provider: "email", provider_sub: "acct" };
  const current = jwtWith({ ...claims, ep: "e2", iat: 1 });
  freshPhone();
  secure.set(SESSION_KEY, current);
  secure.set(USER_KEY, "{}");
  // A check-in refresh of the SAME session (its claims, epoch included) renews it.
  const renewed = jwtWith({ ...claims, ep: "e2", iat: 2 });
  await auth.rotateSessionJWT(renewed);
  assert.equal(secure.get(SESSION_KEY), renewed);
  // A refresh of an older epoch (that check-in left before a sign-in) is not stored…
  await auth.rotateSessionJWT(jwtWith({ ...claims, ep: "e1", iat: 3 }));
  assert.equal(secure.get(SESSION_KEY), renewed);
  // …nor one of another account.
  await auth.rotateSessionJWT(jwtWith({ ...claims, account_id: "other", ep: "e2" }));
  assert.equal(secure.get(SESSION_KEY), renewed);
  // Signed out meanwhile: never resurrected.
  secure.delete(SESSION_KEY);
  await auth.rotateSessionJWT(renewed);
  assert.equal(secure.has(SESSION_KEY), false);
  // A 401 for a token that has since been replaced does not sign the phone out.
  secure.set(SESSION_KEY, renewed);
  await auth.clearLocalSession({ onlyIfJwt: current });
  assert.equal(secure.get(SESSION_KEY), renewed, "the newer session stays");
  assert.notEqual(metaGet("session_ended"), "1", "a stale 401 marks nothing");
  await auth.clearLocalSession({ onlyIfJwt: renewed });
  assert.equal(secure.has(SESSION_KEY), false, "the refused session ends");
  assert.equal(metaGet("session_ended"), "1", "an ended session counts as signed out");
  // The sync layer's 401 names the token it carried.
  const errors = load<typeof import("../sync/errors")>("../sync/errors", {});
  assert.equal(new errors.SessionExpiredError(undefined, "jwt.sent").refusedJwt, "jwt.sent");
  assert.equal(new errors.SessionExpiredError().refusedJwt, null);
});

test("a session token must match the current account and installation", async () => {
  const jwt = jwtWith({ account_id: "first", install_id: "phone" });
  const session = { jwt, accountId: "first", bindingVersion: 1 };
  assert.ok(auth.sessionMatchesInstall(session, "phone"));
  assert.ok(!auth.sessionMatchesInstall(session, "other"));
  assert.ok(!auth.sessionMatchesInstall({ ...session, accountId: "second" }, "phone"));
  assert.ok(!auth.sessionMatchesInstall({ ...session, jwt: null }, "phone"));
  assert.ok(!auth.sessionMatchesInstall({ ...session, jwt: "unreadable" }, "phone"));
});

test("a check-in refresh of the same session keeps earlier snapshots current", async () => {
  // Audit #8: the onboarding restore captured a snapshot, a check-in refreshed
  // the token, and every guarded step after that silently did nothing.
  const claims = { account_id: "acct", install_id: "i", provider: "email", provider_sub: "acct" };
  freshPhone();
  secure.set(SESSION_KEY, jwtWith({ ...claims, ep: "e2", iat: 1 }));
  secure.set(USER_KEY, "{}");
  const before = await auth.captureCurrentSession();
  await auth.rotateSessionJWT(jwtWith({ ...claims, ep: "e2", iat: 2 }));
  assert.equal(
    await auth.applyForCurrentSession(before, async () => "ran"),
    "ran",
    "a refresh is not a session change",
  );
  assert.equal(await auth.applyForUnchangedLocalSession(before, async () => "ran"), "ran");
  // A new sign-in (a new epoch) still is.
  secure.set(SESSION_KEY, jwtWith({ ...claims, ep: "e3", iat: 3 }));
  await assert.rejects(
    auth.applyForCurrentSession(before, async () => "ran"),
    auth.SessionChangedError,
  );
  // Tokens whose claims cannot be read only match themselves.
  secure.set(SESSION_KEY, "opaque-a");
  const opaque = await auth.captureCurrentSession();
  secure.set(SESSION_KEY, "opaque-b");
  await assert.rejects(
    auth.applyForCurrentSession(opaque, async () => "ran"),
    auth.SessionChangedError,
  );
});

test("session photo refresh preserves concurrent profile edits and survives JWT renewal", async () => {
  boundPhone("account-a");
  accountCache = "account-a";
  const claims = { account_id: accountCache, provider: "email", ep: 1 };
  signedIn(jwtWith({ ...claims, iat: 1 }));
  const user = { name: "Original", email: "a@example.com", has_password: true };
  secure.set(USER_KEY, JSON.stringify(user));
  const before = await auth.captureCurrentSession();
  const picture = "https://lh3.googleusercontent.com/a/refreshed";
  const pending = deferred<string>();
  const refresh = pending.promise.then((url) => auth.cacheSessionPicture(before, url));
  script = [reply(200, { name: "New Name" })];
  assert.equal(await auth.saveAccountDisplayName("New Name"), null);
  await auth.rotateSessionJWT(jwtWith({ ...claims, iat: 2 }));
  pending.resolve(picture);
  const update = await refresh;
  assert.equal(update?.picture_url, picture);
  assert.ok(update && update.picture_checked_at > 0);
  const edited = { ...user, name: "New Name", picture_url: picture };
  assert.deepEqual(await auth.getSessionUser(accountCache), {
    ...edited,
    picture_checked_at: update.picture_checked_at,
  });

  const empty = await auth.cacheSessionPicture(before);
  assert.equal(empty?.picture_url, picture, "An empty lookup keeps the last available photo");
  assert.deepEqual(await auth.getSessionUser(accountCache), {
    ...edited,
    picture_checked_at: empty?.picture_checked_at,
  });
  secure.delete(USER_KEY);
  assert.equal(await auth.cacheSessionPicture(before, picture), null);
  assert.equal(secure.has(USER_KEY), false, "A photo cannot recreate a missing profile");
});

test("the account's address is cached for its own session only, and nothing else changes", async () => {
  boundPhone("account-a");
  accountCache = "account-a";
  signedIn(jwtWith({ account_id: "account-a", ep: 1 }));
  const user = { name: "A", email: "old@example.com", has_password: true };
  secure.set(USER_KEY, JSON.stringify(user));
  const before = await auth.captureCurrentSession();
  await auth.cacheSessionEmail(before, "new@example.com");
  assert.deepEqual(await auth.getSessionUser("account-a"), { ...user, email: "new@example.com" });
  assert.equal(metaGet("account_display_email"), "new@example.com");
  signedIn(jwtWith({ account_id: "account-a", ep: 2 }));
  await assert.rejects(
    auth.cacheSessionEmail(before, "late@example.com"),
    auth.SessionChangedError,
  );
  assert.equal(metaGet("account_display_email"), "new@example.com");
  secure.delete(USER_KEY);
  await auth.cacheSessionEmail(await auth.captureCurrentSession(), "new@example.com");
  assert.equal(secure.has(USER_KEY), false, "an address cannot recreate a missing profile");
});

test("session photo writes reject a switched account, stale epoch or mismatched JWT", async () => {
  boundPhone("account-a");
  accountCache = "account-a";
  signedIn(jwtWith({ account_id: "account-a", ep: 1 }));
  const before = await auth.captureCurrentSession();
  const picture = "https://lh3.googleusercontent.com/a/stale";
  const nextUser = JSON.stringify({
    name: "Current",
    picture_url: "https://example.invalid/current",
  });
  secure.set(USER_KEY, nextUser);
  signedIn(jwtWith({ account_id: "account-a", ep: 2 }));
  await assert.rejects(auth.cacheSessionPicture(before, picture), auth.SessionChangedError);
  const refreshed = await auth.captureCurrentSession();
  accountCache = "account-b";
  await assert.rejects(auth.cacheSessionPicture(refreshed, picture), auth.SessionChangedError);
  const mismatched = await auth.captureCurrentSession();
  await assert.rejects(auth.cacheSessionPicture(mismatched, picture), auth.SessionChangedError);
  signedIn(jwtWith({ account_id: "account-b", ep: 1 }));
  await assert.rejects(auth.cacheSessionPicture(before, picture), auth.SessionChangedError);
  assert.equal(secure.get(USER_KEY), nextUser);
  const closing = await auth.captureCurrentSession();
  await auth.clearLocalSession();
  await assert.rejects(auth.cacheSessionPicture(closing, picture), auth.SessionChangedError);
  assert.equal(secure.has(USER_KEY), false);
});

test("session kind: Google or Apple named a subject, an email session did not", async () => {
  freshPhone();
  assert.equal(await auth.currentSessionKind(), null, "signed out");
  secure.set(SESSION_KEY, "jwt");
  secure.set(USER_KEY, JSON.stringify({ email: "a@gmail.com", sub: "google-sub" }));
  assert.equal(await auth.currentSessionKind(), "provider");
  secure.set(USER_KEY, JSON.stringify({ email: "a@example.com", has_password: true }));
  assert.equal(await auth.currentSessionKind(), "email");
});

test("names: an explicit edit reports a refusal; one that cannot be sent stays owed", async () => {
  freshPhone();
  signedIn();
  script = [reply(400, { error: "x", error_code: "invalid_name" })];
  const refused = await auth.saveAccountName("A");
  assert.equal(refused?.reason, "invalid_name");
  assert.equal(rules.accountRefusal(refused)?.field, "name");
  script = [lost];
  assert.equal(await auth.saveAccountName("Ahmad Karimi"), null, "offline is not a refusal");
  assert.equal(metaGet("account_name_pending"), "1", "check-in sends it later");
  script = [reply(200, { name: "Ahmad Karimi" })];
  assert.equal(await auth.saveAccountName("Ahmad Karimi"), null);
  assert.equal(metaGet("account_name_pending"), "");
  script = [lost];
  assert.equal(await auth.syncAccountName("Ahmad", { force: true }), false);
  assert.equal(metaGet("account_name_pending"), "1", "a forced send that never arrived stays owed");
});

test("display names: explicit provider edit updates the cached name and settles old name state", async () => {
  boundPhone("account-a");
  accountCache = "account-a";
  signedIn("jwt.a");
  secure.set(USER_KEY, JSON.stringify({ name: "Provider Name", sub: "provider-sub" }));
  metaSet("account_name_pending", "invalid");
  script = [reply(200, { name: "احمد‌ ولی" })];
  assert.equal(await auth.saveAccountDisplayName("  احمد‌ ولی  "), null);
  assert.equal(calls[0].url, BASE + "/v1/account/display-name");
  assert.deepEqual(calls[0].body, { name: "احمد‌ ولی" });
  assert.equal(calls[0].auth, "Bearer jwt.a");
  assert.deepEqual(JSON.parse(secure.get(USER_KEY)!), { name: "احمد‌ ولی", sub: "provider-sub" });
  assert.equal(await auth.accountNameState(), "settled");
});

test("display names: offline/5xx queue the exact edit for the same account; unsupported servers refuse", async () => {
  boundPhone("account-a");
  accountCache = "account-a";
  signedIn("jwt.a");
  for (const unavailable of [lost, reply(503, { error_code: "unavailable" })]) {
    script = [unavailable];
    assert.equal(await auth.saveAccountDisplayName("Chosen Name"), null);
    assert.deepEqual(JSON.parse(metaGet("account_display_name_pending")!), {
      account_id: "account-a",
      name: "Chosen Name",
    });
  }
  assert.equal(await auth.accountNameState(), "owed");
  fixture.prepare("UPDATE users SET display_name = 'Other phone name'").run();
  accountCache = "account-b";
  secure.set(SESSION_KEY, "jwt.b");
  const before = calls.length;
  await auth.syncPendingAccountNameFromSelf();
  assert.equal(calls.length, before, "another account never receives a queued rename");
  accountCache = "account-a";
  secure.set(SESSION_KEY, "jwt.renewed-a");
  script = [reply(200, { name: "Chosen Name" })];
  await auth.syncPendingAccountNameFromSelf();
  assert.deepEqual(calls.at(-1)?.body, { name: "Chosen Name" }, "retry keeps the explicit edit");
  assert.equal(calls.at(-1)?.auth, "Bearer jwt.renewed-a");
  assert.equal(metaGet("account_display_name_pending"), "");
  for (const oldServer of [reply(404, {}), reply(405, { error_code: "unavailable" })]) {
    script = [oldServer];
    const refusal = await auth.saveAccountDisplayName("Another Name");
    assert.ok(refusal && [404, 405].includes(refusal.status), "unsupported is a visible failure");
    assert.equal(metaGet("account_display_name_pending"), "");
  }
  script = [reply(400, { error_code: "invalid_name" })];
  assert.equal((await auth.saveAccountDisplayName("A"))?.reason, "invalid_name");
  assert.equal(await auth.accountNameState(), "invalid");
});

test("display names: session changes reject late cosmetics and stale retries cannot replace newer saves", async () => {
  boundPhone("account-a");
  accountCache = "account-a";
  signedIn("jwt.a");
  secure.set(USER_KEY, JSON.stringify({ name: "Old" }));
  let finish!: (response: Response) => void;
  let entered!: () => void;
  const inFlight = new Promise<void>((done) => {
    entered = done;
  });
  script = [
    () => {
      entered();
      return new Promise<Response>((done) => {
        finish = done;
      });
    },
  ];
  const old = auth.saveAccountDisplayName("Old Intent");
  await inFlight;
  // A check-in captures the old intent while the new save waits for this send.
  const newer = auth.saveAccountDisplayName("New Intent");
  const retry = auth.syncPendingAccountNameFromSelf();
  script = [reply(200, { name: "Canonical New Intent" })];
  finish(new Response(JSON.stringify({ name: "Old Intent" }), { status: 200 }));
  await Promise.all([old, newer, retry]);
  assert.equal(calls.length, 2, "the queued old retry is superseded");
  assert.deepEqual(calls[1].body, { name: "New Intent" });
  assert.equal(JSON.parse(secure.get(USER_KEY)!).name, "Canonical New Intent");

  const waiting = new Promise<void>((done) => {
    entered = done;
  });
  script = [
    () => {
      entered();
      return new Promise<Response>((done) => {
        finish = done;
      });
    },
  ];
  const stale = auth.saveAccountDisplayName("For A");
  await waiting;
  accountCache = "account-b";
  secure.set(SESSION_KEY, "jwt.b");
  secure.set(USER_KEY, JSON.stringify({ name: "B Name" }));
  finish(new Response(JSON.stringify({ name: "For A" }), { status: 200 }));
  assert.equal((await stale)?.reason, "session_expired");
  assert.equal(JSON.parse(secure.get(USER_KEY)!).name, "B Name");

  for (const failure of ["network", "503"] as const) {
    accountCache = "account-a";
    signedIn("jwt.a");
    let refuse!: (err: Error) => void;
    const started = new Promise<void>((done) => {
      entered = done;
    });
    script = [
      () => {
        entered();
        return new Promise<Response>((done, reject) => {
          finish = done;
          refuse = reject;
        });
      },
    ];
    const offlineStale = auth.saveAccountDisplayName("Still Only For A");
    await started;
    accountCache = "account-b";
    signedIn("jwt.b");
    if (failure === "network") refuse(new TypeError("Network request failed"));
    else finish(new Response(JSON.stringify({ error_code: "unavailable" }), { status: 503 }));
    assert.equal(
      (await offlineStale)?.reason,
      "session_expired",
      `late ${failure} cannot claim a current save`,
    );
  }

  // Pin the gap between reading A's pending intent and capturing the retry's
  // session: a raw queue match must not let that intent become a B rename.
  accountCache = "account-a";
  signedIn("jwt.a");
  metaSet(
    "account_display_name_pending",
    JSON.stringify({ account_id: "account-a", name: "Only For A" }),
  );
  accountCacheReadHook = () => {
    accountCacheReadHook = null;
    accountCache = "account-b";
    secure.set(SESSION_KEY, "jwt.b");
    return "account-a";
  };
  const before = calls.length;
  await auth.syncPendingAccountNameFromSelf();
  assert.equal(calls.length, before, "the queued account remains authoritative across capture gap");
});

test("rules: a handle's @, and account names", async () => {
  assert.equal(rules.normalizeIdentifierInput(" @ali_shop "), "ali_shop");
  assert.equal(rules.normalizeIdentifierInput("@ali@shop.af"), "@ali@shop.af", "two @: as typed");
  assert.equal(rules.normalizeIdentifierInput("ali@shop.af"), "ali@shop.af");
  assert.equal(rules.normalizeIdentifierInput("@۱۲۳abc"), "123abc");
  assert.equal(rules.normalizeAccountName("  Ahmad \n  Karimi "), "Ahmad Karimi");
  assert.equal(rules.accountNameProblem("A"), "invalid");
  assert.equal(rules.accountNameProblem(" A\u200c "), "invalid", "invisible marks do not count");
  assert.equal(rules.accountNameProblem("Al"), null);
  assert.equal(rules.accountNameProblem("x".repeat(60)), null);
  assert.equal(rules.accountNameProblem("x".repeat(61)), "invalid");
  assert.equal(rules.accountNameProblem("احمد"), null);
});

test("a provider token's life is its own: a phone clock hours off does not refuse it", async () => {
  const realNow = Date.now;
  let clock = realNow.call(Date);
  Date.now = () => clock;
  try {
    reactNative.Platform.OS = "android";
    // Issued by the provider's clock, valid an hour; the phone runs 3 h ahead.
    const issued = Math.floor(clock / 1000);
    clock += 3 * 3600_000;
    boundPhone("acct-old");
    googleResult = {
      type: "success",
      data: { idToken: jwtWith({ sub: "g", iat: issued, exp: issued + 3600 }) },
    };
    script = [differentAccount, reply(200, session("acct-g", "g@gmail.com", { sub: "g" }))];
    await auth.signInWithGoogle(prompter("keep").prompt);
    assert.equal(calls.length, 2, "Keep goes ahead");
    assert.equal(metaGet("account_id"), "acct-g");
    // The same hour-long token, but the question stayed up 59.5 minutes.
    boundPhone("acct-old");
    googleResult = {
      type: "success",
      data: { idToken: jwtWith({ sub: "g", iat: 1_000_000, exp: 1_003_600 }) },
    };
    script = [differentAccount];
    const slow = async () => {
      clock += 59.5 * 60_000;
      return "wipe" as const;
    };
    const err = await rejection(auth.signInWithGoogle(slow));
    assert.ok(err instanceof auth.SignInFailedError && err.stage === "token_expired");
    assert.equal(calls.length, 1, "nothing resent");
    assert.equal(trace.includes("resetAllLocalData"), false, "refused before any wipe");
    assert.equal(metaGet("account_id"), "acct-old");
  } finally {
    Date.now = realNow;
  }
});

test("Start fresh judges the OLDEST code still in play, not the newest", async () => {
  const realNow = Date.now;
  let clock = realNow.call(Date);
  Date.now = () => clock;
  const send = async (email: string) => {
    script = [reply(200, { status: "sent", resend_after_s: 60 })];
    await auth.emailSignUpStart(email, "en");
    return JSON.parse(metaGet(PENDING_KEY) ?? "{}");
  };
  try {
    boundPhone("acct-old");
    const t0 = clock;
    await send("new@example.com");
    clock = t0 + 9 * 60_000;
    const stored = await send("new@example.com");
    assert.equal(stored.sent_at, t0 + 9 * 60_000, "the newest send: countdown and reopen");
    assert.equal(stored.first_sent_at, t0, "the oldest code still in play");
    assert.equal((await auth.readEmailFlowPending())?.sentAt, t0 + 9 * 60_000);
    clock = t0 + 15 * 60_000 + 10_000;
    script = [differentAccount];
    const err = await rejection(
      auth.emailSignUpVerify(
        { email: "new@example.com", code: "123456", password: "Kabul-tea-77", lang: "en" },
        { onDifferentAccount: prompter("wipe").prompt },
      ),
    );
    assert.ok(err instanceof auth.SignInFailedError && err.stage === "token_expired");
    assert.equal(trace.includes("resetAllLocalData"), false, "nothing wiped");
    // Another address starts over; a send past its 15 minutes drops out; only
    // the newest three count (the server accepts no more).
    clock = t0 + 16 * 60_000;
    assert.deepEqual((await send("other@example.com")).sends, [clock]);
    clock = t0 + 25 * 60_000;
    assert.equal((await send("other@example.com")).first_sent_at, t0 + 16 * 60_000);
    clock = t0 + 32 * 60_000;
    assert.equal((await send("other@example.com")).first_sent_at, t0 + 25 * 60_000, "expired");
    clock = t0 + 33 * 60_000;
    await send("other@example.com");
    clock = t0 + 34 * 60_000;
    const four = await send("other@example.com");
    assert.equal(four.sends.length, 3);
    assert.equal(four.first_sent_at, t0 + 32 * 60_000, "the newest three");
  } finally {
    Date.now = realNow;
  }
});

test("automatic name sends fit the server's rule; an unusable name waits for the user", async () => {
  const long = "Haji Mohammad Abdul Rahman Karimi, owner of the Mandawi wholesale market stall 45";
  assert.equal(long.length, 81);
  boundPhone("acct-email");
  signedIn("jwt.e");
  const selfName = (name: string) =>
    fixture.prepare("UPDATE users SET display_name = ? WHERE id = 'self'").run(name);
  selfName(long);
  metaSet("account_name_pending", "1");
  script = [
    (call) => {
      assert.deepEqual(call.body, {
        name: "Haji Mohammad Abdul Rahman Karimi, owner of the Mandawi",
      });
      return reply(200, { name: "cut" })();
    },
  ];
  await auth.syncPendingAccountNameFromSelf();
  assert.equal(calls.length, 1, "cut at the last word boundary within 60, and sent");
  assert.equal(await auth.accountNameState(), "settled");
  // "M" cannot be an account's name: nothing is sent, and Account asks for one.
  selfName("M");
  metaSet("account_name_pending", "1");
  await auth.syncPendingAccountNameFromSelf();
  assert.equal(calls.length, 1, "nothing sent");
  assert.equal(metaGet("account_name_pending"), "invalid");
  assert.equal(await auth.accountNameState(), "invalid", "Account shows the name error");
  await auth.syncPendingAccountNameFromSelf();
  assert.equal(calls.length, 1, "check-in does not retry it: it is the user's to fix");
  // A refused automatic send is not swallowed either.
  selfName("Ahmad");
  metaSet("account_name_pending", "1");
  script = [reply(400, { error: "x", error_code: "invalid_name" })];
  await auth.syncPendingAccountNameFromSelf();
  assert.equal(await auth.accountNameState(), "invalid");
  // A valid save settles it.
  script = [reply(200, { name: "Ahmad Karimi" })];
  assert.equal(await auth.saveAccountName("Ahmad Karimi"), null);
  assert.equal(await auth.accountNameState(), "settled");
  // provider_name answering an explicit save is no failure: settled, no refusal.
  metaSet("account_name_pending", "1");
  script = [reply(409, { error: "x", error_code: "provider_name" })];
  assert.equal(await auth.saveAccountName("Ahmad K"), null);
  assert.equal(await auth.accountNameState(), "settled");
});

test("rules: whose name it is, and a name fitted for an automatic send", async () => {
  assert.equal(rules.accountNameIsOurs(["email"], "email"), true);
  assert.equal(rules.accountNameIsOurs(["google", "email"], "email"), false, "a Google account");
  assert.equal(rules.accountNameIsOurs(["apple"], "provider"), false);
  assert.equal(rules.accountNameIsOurs(null, "email"), true, "unknown account: the session");
  assert.equal(rules.accountNameIsOurs(null, "provider"), false);
  assert.equal(rules.accountNameIsOurs(null, null), false);
  assert.equal(rules.fitAccountName("  Ahmad   Karimi "), "Ahmad Karimi");
  assert.equal(rules.fitAccountName("M"), null);
  assert.equal(rules.fitAccountName("x".repeat(70)), "x".repeat(60), "no boundary: a hard cut");
  const exact = `${"a".repeat(30)} ${"b".repeat(29)} tail`;
  assert.equal(rules.fitAccountName(exact), `${"a".repeat(30)} ${"b".repeat(29)}`, "whole words");
});

// --- components, rendered with a hook-slot React stub ------------------------------
// One store per component under test: useState and useRef by call order,
// useEffect run after each render when its deps changed (the previous cleanup
// first), forwardRef as a plain call. A render repeats until no effect changed
// state, like a commit followed by its effects.

function nodes(tree: unknown): Node[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  const node = tree as Node | null;
  return node?.props ? [node, ...nodes(node.props.children)] : [];
}

const sameDeps = (a?: unknown[], b?: unknown[]) =>
  !!a && !!b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));

function hookStore() {
  let slots: unknown[] = [];
  let cursor = 0;
  let effects: Array<() => void> = [];
  let dirty = false;
  const react = {
    useState: (initial: unknown) => {
      const i = cursor++;
      const own = slots;
      if (!(i in slots)) slots[i] = initial;
      return [
        slots[i],
        (next: unknown) => {
          if (slots !== own) return; // unmounted
          const value =
            typeof next === "function" ? (next as (v: unknown) => unknown)(slots[i]) : next;
          if (Object.is(value, slots[i])) return;
          slots[i] = value;
          dirty = true;
        },
      ];
    },
    useRef: (initial: unknown) => {
      const i = cursor++;
      return (slots[i] ??= { current: initial });
    },
    useEffect: (run: () => void | (() => void), deps?: unknown[]) => {
      const i = cursor++;
      const previous = slots[i] as { deps?: unknown[]; cleanup?: () => void } | undefined;
      if (previous && sameDeps(previous.deps, deps)) return;
      const slot: { deps?: unknown[]; cleanup?: () => void } = { deps };
      slots[i] = slot;
      effects.push(() => {
        previous?.cleanup?.();
        const cleanup = run();
        if (typeof cleanup === "function") slot.cleanup = cleanup;
      });
    },
    useCallback: (fn: unknown, deps?: unknown[]) => {
      const i = cursor++;
      const previous = slots[i] as { fn: unknown; deps?: unknown[] } | undefined;
      if (previous && sameDeps(previous.deps, deps)) return previous.fn;
      slots[i] = { fn, deps };
      return fn;
    },
    forwardRef:
      (render: (props: Record<string, unknown>, ref: unknown) => unknown) =>
      (props: Record<string, unknown>) =>
        render(props, props.ref ?? null),
  };
  function render(component: () => unknown): Node[] {
    for (let pass = 0; pass < 20; pass++) {
      cursor = 0;
      dirty = false;
      const tree = component();
      const due = effects;
      effects = [];
      for (const effect of due) effect();
      if (!dirty) return nodes(tree);
    }
    assert.fail("the component never settled");
  }
  return {
    react,
    render,
    reset: () => {
      for (const slot of slots) (slot as { cleanup?: () => void } | null)?.cleanup?.();
      slots = [];
      effects = [];
    },
  };
}

const jsx = onboardingJSX;
const jsxRuntime = { jsx, jsxs: jsx, Fragment: "Fragment" };
const LTR = { writingDirection: "ltr", textAlign: "left" };
function assertLTR(style: unknown, message = "Input content stays left-to-right") {
  const value = flattenStyle(style);
  assert.deepEqual(
    { writingDirection: value.writingDirection, textAlign: value.textAlign },
    LTR,
    message,
  );
}

// --- cold-start routing: the mounted gate, with the real stored-flow readers ---

const startupHooks = hookStore();
let startupPath = "/";
let startupNavigationReady = true;
let startupForceUpdate = false;
let startupURL: string | null = null;
let startupURLWait: Promise<string | null> | null = null;
let startupRoutes: unknown[] = [];
const startupRouter = { push: (route: unknown) => startupRoutes.push(route) };
const startup = load<typeof import("../../components/PendingEmailFlowResume")>(
  "../../components/PendingEmailFlowResume",
  {
    react: startupHooks.react,
    "expo-router": {
      usePathname: () => startupPath,
      useRootNavigationState: () => (startupNavigationReady ? { key: "root" } : undefined),
      useRouter: () => startupRouter,
    },
    "react-native": {
      Linking: { getInitialURL: () => startupURLWait ?? Promise.resolve(startupURL) },
    },
    "../lib/app-meta-context": { useAppMeta: () => ({ forceUpdate: startupForceUpdate }) },
    "../lib/auth": auth,
    "../lib/db": { getAppMeta: async (key: string) => metaGet(key), setAppMeta: async (key: string, value: string) => metaSet(key, value) },
    "../lib/db-tx": { getAccountIdSync: () => metaGet("account_id") },
    "../lib/sign-in-destination": require("../sign-in-destination"),
  },
);
type StartupProps = Parameters<typeof startup.PendingEmailFlowResume>[0];

function resetStartup() {
  startupHooks.reset();
  startupPath = "/";
  startupNavigationReady = true;
  startupForceUpdate = false;
  startupURL = null;
  startupURLWait = null;
  startupRoutes = [];
}

function renderStartup(over: Partial<StartupProps> = {}) {
  startupHooks.render(() =>
    startup.PendingEmailFlowResume({
      hasOnboarded: true,
      launchNotificationsReady: true,
      launchNotificationOpened: false,
      ...over,
    }),
  );
}

function pendingStartup(purpose: "signup" | "reset" | "setup", over = {}) {
  metaSet(
    PENDING_KEY,
    JSON.stringify({ purpose, email: "code@example.com", sent_at: Date.now(), ...over }),
  );
}

test("cold start: onboarded offline reset navigates from / once, after launch routing", async () => {
  const install = boundPhone();
  resetStartup();
  pendingStartup("reset");
  startupNavigationReady = false;
  renderStartup({ launchNotificationsReady: false });
  await settle();
  assert.deepEqual(startupRoutes, [], "never navigate before the Stack is ready");
  startupNavigationReady = true;
  renderStartup({ launchNotificationsReady: false });
  await settle();
  assert.deepEqual(startupRoutes, [], "launch notification inspection has priority");
  renderStartup();
  await settle();
  assert.deepEqual(startupRoutes, [{ pathname: "/sign-in", params: { mode: "email" } }]);
  startupPath = "/sign-in";
  renderStartup();
  startupPath = "/";
  renderStartup();
  await settle();
  assert.equal(startupRoutes.length, 1, "Back and rerenders do not reopen the flow");
  assert.equal(metaGet("install_id"), install, "resuming never replaces the install");
  const people = fixture.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number };
  assert.equal(people.n, 1);
});

test("cold start: fresh signup/reset survives language or calendar onboarding redirect", async () => {
  for (const [purpose, entryPath] of [
    ["signup", "/onboarding/language"],
    ["reset", "/onboarding/language"],
    ["signup", "/onboarding/calendar"],
    ["reset", "/onboarding/calendar"],
  ] as const) {
    freshPhone();
    resetStartup();
    pendingStartup(purpose);
    let release!: (url: string | null) => void;
    startupURLWait = new Promise((resolve) => {
      release = resolve;
    });
    renderStartup({ hasOnboarded: false });
    startupPath = entryPath;
    renderStartup({ hasOnboarded: false });
    release(null);
    await settle();
    assert.deepEqual(startupRoutes, ["/onboarding/auth"], purpose);
  }
});

test("cold start: the email code remembers only a valid Gold return destination", async () => {
  for (const returnTo of ["/pro", "https://outside.example", ["/pro"]]) {
    freshPhone();
    resetStartup();
    pendingStartup("signup", { return_to: returnTo });
    renderStartup({ hasOnboarded: false });
    await settle();
    assert.deepEqual(
      startupRoutes,
      returnTo === "/pro" ? [{ pathname: "/sign-in", params: { mode: "email", returnTo } }] : ["/onboarding/auth"],
    );
  }
});

test("cold start: completed setup restores Gold for the same account only", async () => {
  const { rememberGoldSignInReturn, hasGoldSignInReturn } = require("../sign-in-destination");
  for (const state of ["matching", "different", "external-link", "restore-required"] as const) {
    boundPhone();
    resetStartup();
    signedIn();
    if (state === "external-link") startupURL = "kaata://invite/example";
    const accountId = metaGet("account_id")!;
    accountCache = accountId;
    const intendedAccount = state === "different" ? "another-account" : accountId;
    await rememberGoldSignInReturn(async (key: string, value: string) => metaSet(key, value), intendedAccount);
    renderStartup({ allowGoldResume: state !== "restore-required" });
    await settle();
    assert.deepEqual(startupRoutes, state === "matching" ? ["/pro"] : []);
    assert.equal(await hasGoldSignInReturn(async (key: string) => metaGet(key), intendedAccount), state !== "matching");
  }
});

test("cold start: cleared/expired steps and existing signed-in flows do not route", async () => {
  for (const state of ["expired", "cancelled", "finished", "signed-in"] as const) {
    boundPhone();
    resetStartup();
    pendingStartup("reset", {
      sent_at: state === "expired" ? Date.now() - auth.EMAIL_CODE_TTL_MS : Date.now(),
    });
    if (state === "cancelled" || state === "finished") await auth.clearEmailFlowPending();
    if (state === "finished" || state === "signed-in") signedIn();
    renderStartup();
    await settle();
    assert.deepEqual(startupRoutes, [], state);
    if (state !== "signed-in") assert.equal(await auth.readEmailFlowPending(), null, state);
  }
});

test("cold start: setup resumes only the current signed-in account's password screen", async () => {
  for (const state of ["matching", "different", "no-account", "no-session", "legacy"] as const) {
    freshPhone();
    resetStartup();
    if (state !== "no-account") metaSet("account_id", "acct-current");
    if (state !== "no-session") signedIn();
    pendingStartup("setup", {
      account_id: state === "legacy" ? null : state === "different" ? "acct-other" : "acct-current",
    });
    renderStartup();
    await settle();
    assert.deepEqual(startupRoutes, state === "matching" ? ["/account-password"] : [], state);
    if (state === "different" || state === "no-account" || state === "legacy")
      assert.equal(await auth.readEmailFlowPending(), null, `${state}: forgotten`);
  }
});

test("cold start: links, notifications, update gates and active screens keep their route", async () => {
  for (const intent of [
    "deep-link",
    "onboarding-link",
    "notification",
    "update",
    "screen",
  ] as const) {
    boundPhone();
    resetStartup();
    pendingStartup("reset");
    if (intent === "deep-link") startupPath = "/person/a";
    if (intent === "onboarding-link") {
      startupPath = "/onboarding/auth";
      startupURL = "kaata://onboarding/auth";
    }
    if (intent === "update") startupForceUpdate = true;
    if (intent === "screen") startupPath = "/account";
    renderStartup({ launchNotificationOpened: intent === "notification" });
    await settle();
    assert.deepEqual(startupRoutes, [], intent);
    startupPath = "/";
    startupURL = null;
    startupForceUpdate = false;
    renderStartup();
    await settle();
    assert.deepEqual(startupRoutes, [], `${intent}: no later takeover`);
  }
});

test("cold start: new launch routing or an update while storage is read cancels resume", async () => {
  for (const change of ["route", "update", "notification"] as const) {
    boundPhone();
    resetStartup();
    pendingStartup("reset");
    let release!: (url: string | null) => void;
    startupURLWait = new Promise((resolve) => {
      release = resolve;
    });
    renderStartup();
    if (change === "route") startupPath = "/person/a";
    if (change === "update") startupForceUpdate = true;
    renderStartup({ launchNotificationOpened: change === "notification" });
    release(null);
    await settle();
    assert.deepEqual(startupRoutes, [], change);
  }
});

test("cold start: the real root layout mounts the resume gate beside its Stack", async () => {
  const layout = ts.createSourceFile(
    "_layout.tsx",
    readFileSync(require.resolve("../../app/_layout"), "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  let mounted = false;
  const visit = (node: ts.Node) => {
    if (
      ts.isJsxElement(node) &&
      node.openingElement.tagName.getText(layout) === "AppMetaProvider"
    ) {
      // The profile-sheet provider wraps the motion-aware navigator; the resume
      // gate must still mount after it within the same app-meta scope.
      let stack: ts.JsxElement | undefined;
      const findStack = (child: ts.Node) => {
        if (
          ts.isJsxElement(child) &&
          child.openingElement.tagName.getText(layout) === "MotionStack"
        ) {
          stack = child;
          return;
        }
        ts.forEachChild(child, findStack);
      };
      ts.forEachChild(node, findStack);
      const gate = node.children.find(
        (child) =>
          ts.isJsxSelfClosingElement(child) &&
          child.tagName.getText(layout) === "PendingEmailFlowResume",
      );
      mounted = Boolean(stack && gate && gate.pos > stack.end);
    }
    ts.forEachChild(node, visit);
  };
  visit(layout);
  assert.ok(mounted, "a functional gate must be mounted after the actual root Stack");
});

// Timers the components schedule run by hand, so a focus or a countdown is a
// step of the case rather than a race with it.
type Timer = { fn: () => void; ms: number; repeat: boolean; cleared: boolean };
let timers: Timer[] = [];

function componentTest(name: string, run: () => Promise<void>) {
  test(name, async () => {
    const real = {
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
      setInterval: globalThis.setInterval,
      clearInterval: globalThis.clearInterval,
    };
    timers = [];
    const add = (repeat: boolean) => (fn: () => void, ms?: number) => {
      const timer: Timer = { fn, ms: ms ?? 0, repeat, cleared: false };
      timers.push(timer);
      return timer;
    };
    const clear = (timer?: Timer) => {
      if (timer) timer.cleared = true;
    };
    Object.assign(globalThis, {
      setTimeout: add(false),
      clearTimeout: clear,
      setInterval: add(true),
      clearInterval: clear,
    });
    try {
      await run();
    } finally {
      Object.assign(globalThis, real);
    }
  });
}

componentTest("email sign-up retries when the response body stalls after headers", async () => {
  freshPhone();
  script = [() => new Response(new ReadableStream()), reply(200, { resend_after_s: 75 })];
  const sent = auth.emailSignUpStart("ahmad@example.com", "fa");
  await until(() => calls.length === 1, "first request received headers");
  assert.equal(timers[0]?.ms, 45_000);
  assert.equal(timers[0]?.cleared, false, "the deadline still covers the body");
  timers[0].fn();
  assert.deepEqual(await sent, { resendAfterS: 75 });
  assert.equal(calls.length, 2);
  assert.ok(timers.every((timer) => timer.cleared));
});

componentTest(
  "a stalled account phone upload does not keep a local ledger stuck at sign-in",
  async () => {
    freshPhone();
    fixture.exec(`INSERT INTO users (id, display_name, phone_e164, is_local_self)
    VALUES ('self', 'Ahmad', '+93700000000', 1), ('contact', 'Customer', NULL, 0)`);
    script = [
      reply(200, session("acct-new", "ahmad@example.com")),
      () => new Response(new ReadableStream()),
    ];
    const signIn = auth.emailSignIn("ahmad@example.com", "correct password");
    await until(() => calls.length === 2, "account phone upload");
    assert.equal(calls[1].url, `${BASE}/v1/account/phone`);
    assert.equal(calls[1].auth, "Bearer jwt.acct-new");
    assert.equal(timers[1]?.ms, 30_000);
    assert.equal(timers[1]?.cleared, false);
    timers[1].fn();
    await signIn;
    assert.equal((await auth.captureCurrentSession()).accountId, "acct-new");
    assert.deepEqual(await sqlite.getFirstAsync("SELECT count(*) AS count FROM users"), {
      count: 2,
    });
    assert.deepEqual(await sqlite.getFirstAsync("SELECT phone_e164 FROM users WHERE id = 'self'"), {
      phone_e164: "+93700000000",
    });
  },
);

const textOf = (node: Node) => ([] as unknown[]).concat(node.props.children ?? []).join("");
const texts = (tree: Node[]) => tree.filter((n) => n.type === "Text").map(textOf);
const control = (tree: Node[], label: string) =>
  tree.find((n) => n.props.accessibilityLabel === label);

componentTest("PasswordField: hidden at first, a labelled show/hide toggle, LTR", async () => {
  const hooks = hookStore();
  const mod = load<{ PasswordField: (props: Record<string, unknown>) => unknown }>(
    "../../components/PasswordField",
    {
      "react/jsx-runtime": jsxRuntime,
      "@expo/vector-icons": { Ionicons: "Icon" },
      react: hooks.react,
      "react-native": { Pressable: "Pressable", StyleSheet: { create: (x: unknown) => x } },
      "../lib/colors": { colors: {} },
      "../lib/i18n": { t: keyT },
      "../lib/tokens": { TOUCH_MIN: 44 },
      "./FormField": { FormField: "FormField", LTR_INPUT: LTR },
    },
  );
  const render = () =>
    hooks.render(() =>
      mod.PasswordField({ label: "auth.email.password", value: "x", style: { marginTop: 1 } }),
    );
  let [field] = render();
  assert.equal(field.type, "FormField");
  assert.equal(field.props.secureTextEntry, true, "hidden at first");
  assert.deepEqual(field.props.style, [LTR, { marginTop: 1 }], "LTR, the caller's style last");
  assert.equal(field.props.autoCorrect, false);
  assert.equal(field.props.autoCapitalize, "none");
  assert.equal(field.props.accessory.props.accessibilityLabel, "auth.password.show");
  field.props.accessory.props.onPress();
  [field] = render();
  assert.equal(field.props.secureTextEntry, false, "shown");
  assert.equal(field.props.accessory.props.accessibilityLabel, "auth.password.hide");
});

componentTest("Sign-in keeps a native parent around the password accessory while busy", async () => {
  const hooks = hookStore();
  const { FormField } = load<{ FormField: (props: Record<string, unknown>) => unknown }>(
    "../../components/FormField",
    {
      "react/jsx-runtime": jsxRuntime,
      react: hooks.react,
      "react-native": {
        Animated: { View: "AnimatedView", Value: class { setValue() {} } },
        StyleSheet: { create: (style: unknown) => style },
        Text: "Text",
        TextInput: "TextInput",
        View: "View",
      },
      "../lib/colors": { colors: {} },
      "../lib/design-tokens": { SETTINGS_DISABLED_OPACITY: 0.5 },
      "../lib/direction": { useIsRTL: () => false, rowDir: () => ({}), textDir: () => ({}) },
      "../lib/fonts": { fonts: {} },
      "../lib/tokens": { space: {}, TOUCH_MIN: 44 },
      "./CalculatorTextInput": { CalculatorTextInput: "CalculatorTextInput" },
      "./SheetBackdrop": { useSheetMotionPreference: () => true },
    },
  );
  for (const editable of [true, false, true]) {
    const tree = hooks.render(() =>
      FormField({ editable, secureTextEntry: true, accessory: jsx("PasswordToggle", {}) }),
    );
    const wrapper = tree.find((node) => nodes(node.props.children)[0]?.type === "PasswordToggle");
    assert.equal(wrapper?.props.collapsable, false);
    assert.equal(wrapper?.props.pointerEvents, editable ? "auto" : "none");
    assert.equal(wrapper?.props.accessibilityElementsHidden, !editable);
  }
});

// The password page. NotConfirmed is what closing "Confirm it's you" throws.
class NotConfirmed extends Error {}
function passwordPage(mocks: {
  react: unknown;
  auth: unknown;
  back?: () => void;
  confirmed?: (change: () => Promise<unknown>) => Promise<unknown>;
}): () => unknown {
  return load<{ default: () => unknown }>("../../app/account-password", {
    "react/jsx-runtime": jsxRuntime,
    react: mocks.react,
    "expo-router": {
      useRouter: () => ({ back: mocks.back }),
      useNavigation: () => ({ isFocused: () => true }),
    },
    "react-native": {
      Platform: { OS: "ios" },
      ActivityIndicator: "Spinner",
      KeyboardAvoidingView: "KAV",
      ScrollView: "Scroll",
      Pressable: "Pressable",
      Text: "Text",
      View: "View",
      StyleSheet: { create: (x: unknown) => x },
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeArea" },
    "../components/AccountConfirm": {
      NotConfirmed,
      useAccountConfirmation: () => ({
        confirmed: mocks.confirmed,
        question: { type: "Question", props: {} },
      }),
    },
    "../components/Button": { Button: "Button" },
    "../components/FormField": { FormField: "FormField", LTR_INPUT: LTR },
    "../components/PasswordField": { PasswordField: "PasswordField" },
    "../components/SettingsScreen": { ScreenHeader: "ScreenHeader" },
    "../components/Toast": { useToast: () => ({ push: () => {} }) },
    "../lib/account-rules": keyRules,
    "../lib/auth": { accountChangeMayHaveSucceeded: auth.accountChangeMayHaveSucceeded, ...(mocks.auth as object) },
    "../lib/colors": { colors: {} },
    "../lib/direction": { ltrIsolate: String, textDir: () => ({}), useIsRTL: () => true },
    "../lib/fonts": { fonts: {}, sansLineHeight: Number },
    "../lib/i18n": { t: keyT, getLocale: () => "fa" },
    "../lib/tokens": { gutter: {}, TOUCH_MIN: 44, typography: {} },
    "../lib/use-onboarding-keyboard-scroll": { useOnboardingKeyboardScroll: () => ({}) },
  }).default;
}

componentTest(
  "account password setup: a single hint, server feedback and retry with the same code",
  async () => {
    const hooks = hookStore();
    let verified = 0;
    let closed = false;
    const setupEmail = "customer@example.com";
    const Screen = passwordPage({
      react: hooks.react,
      back: () => {
        closed = true;
      },
      auth: {
        fetchAccountMe: async () => ({ hasPassword: false, setupEmail }),
        readSetupFlowPending: async () => ({ email: setupEmail, sentAt: Date.now() }),
        passwordSetupVerify: async (code: string) => {
          assert.equal(code, "421836");
          if (++verified === 1)
            throw new auth.EmailAuthError("weak_password", 400, { reason: "personal" });
          return { loginEmail: setupEmail };
        },
      },
    });
    const render = () => hooks.render(Screen);
    const password = () => field(render(), "auth.email.newPassword").props;
    const code = () => field(render(), "auth.email.code.label").props;
    const save = () =>
      render()
        .find((n) => n.type === "Button")!
        .props.onPress();
    render();
    await settle();
    assert.equal(password().hint, "auth.error.password.too_short");
    code().onChangeText("۴۲۱۸۳۶");
    password().onChangeText("Customer-oak-92");
    assert.equal(password().hint, "auth.email.newPassword.helper");
    assert.equal(password().error, null);
    assert.ok(!texts(render()).some((s) => s.startsWith("auth.password.rule.")));
    await save();
    assert.equal(password().error, "auth.error.password.personal");
    assert.equal(code().value, "421836");
    password().onChangeText("Oak-saffron-92");
    assert.equal(password().error, null);
    await save();
    assert.equal(verified, 2);
    assert.equal(closed, true);
  },
);

componentTest(
  "a first password at an address the user names: confirmed first, then one code, then the pending step",
  async () => {
    freshPhone();
    metaSet("account_id", "acct-apple");
    signedIn("jwt.apple");
    const hooks = hookStore();
    const START = `${BASE}/v1/account/password/setup/start`;
    const refused = reply(403, {
      error: "x",
      error_code: "confirm_required",
      methods: ["authenticator"],
    });
    const answers = [false, true, true];
    const Screen = passwordPage({
      react: hooks.react,
      auth,
      async confirmed(change) {
        for (;;) {
          try {
            return await change();
          } catch (err) {
            if (!security.neededConfirmation(err)) throw err;
            assert.equal(await auth.readEmailFlowPending(), null, "nothing was sent yet");
            if (!answers.shift()) throw new NotConfirmed();
          }
        }
      },
    });
    const render = () => hooks.render(Screen);
    const idle = () => !render().find((n) => n.type === "Button")?.props.disabled;
    script = [
      reply(200, {
        email: "x1@privaterelay.appleid.com",
        has_password: false,
        providers: ["apple"],
      }),
    ];
    render();
    await until(() => render().some((n) => n.type === "FormField"), "the page loaded");
    assert.ok(
      render().some((n) => n.type === "Question"),
      "the question has its place on the page",
    );
    field(render(), "auth.email.email").props.onChangeText("me@example.com");
    const sendCode = async () => {
      void render()
        .find((n) => n.type === "Button")!
        .props.onPress();
      await settle();
      await until(idle, "answered");
    };

    // Closing the question changes nothing and says nothing.
    script = [refused];
    const before = texts(render());
    await sendCode();
    assert.deepEqual(texts(render()), before);
    assert.equal(field(render(), "auth.email.email").props.error, null);
    assert.equal(field(render(), "auth.email.email").props.value, "me@example.com");

    script = [refused, reply(200, { status: "sent", resend_after_s: 0 })];
    await sendCode();
    field(render(), "auth.email.code.label");
    assert.equal((await auth.readSetupFlowPending())?.email, "me@example.com");

    // Another one asks in the same way.
    script = [refused, reply(200, { status: "sent", resend_after_s: 60 })];
    await auth.clearEmailFlowPending();
    control(render(), "auth.email.code.resend")!.props.onPress();
    await settle();
    await until(idle, "sent again");
    assert.ok(texts(render()).includes("auth.email.code.resent"));
    assert.equal((await auth.readSetupFlowPending())?.email, "me@example.com");

    const starts = calls.filter((call) => call.url === START);
    assert.equal(starts.length, 5, "one for each press and one more for each answer");
    for (const { body } of starts) {
      assert.deepEqual(body, { email: "me@example.com", lang: "fa", can_confirm: true });
    }
    assert.deepEqual([answers.length, script.length], [0, 0]);
    hooks.reset();
  },
);

// --- EmailAuthFlow --------------------------------------------------------------

type AuthCall = { fn: string; args: unknown[] };
let authCalls: AuthCall[] = [];
// One answer per lib/auth call the flow makes, in order.
let authAnswers: Array<() => Promise<unknown>> = [];
const answer = (value: unknown) => async () => value;
const fail = (err: unknown) => async () => {
  throw err;
};
function spy(fn: string) {
  return (...args: unknown[]) => {
    authCalls.push({ fn, args });
    const next = authAnswers.shift();
    if (!next) throw new Error(`unscripted ${fn}`);
    return next();
  };
}

const flowHooks = hookStore();
let flowKeyboardDismissals = 0;
const flowModule = load<{ EmailAuthFlow: (props: Record<string, unknown>) => unknown }>(
  "../../components/EmailAuthFlow",
  {
    "react/jsx-runtime": jsxRuntime,
    react: flowHooks.react,
    "react-native": {
      ActivityIndicator: "Spinner",
      Keyboard: {
        dismiss: () => {
          flowKeyboardDismissals++;
        },
      },
      Pressable: "Pressable",
      StyleSheet: { create: (x: unknown) => x },
      Text: "Text",
      View: "View",
    },
    // The REAL rules, worded by key.
    "../lib/account-rules": keyRules,
    "../lib/auth": {
      clearEmailFlowPending: async () => {
        authCalls.push({ fn: "clearEmailFlowPending", args: [] });
      },
      emailResetStart: spy("emailResetStart"),
      emailResetVerify: spy("emailResetVerify"),
      emailSignIn: spy("emailSignIn"),
      emailSignUpStart: spy("emailSignUpStart"),
      emailSignUpVerify: spy("emailSignUpVerify"),
      // The REAL ones, so a cancel and a timeout are the shipped ones.
      isCancellation: auth.isCancellation,
      SignInFailedError: auth.SignInFailedError,
    },
    "../lib/colors": { colors: {} },
    "../lib/direction": {
      // Visible isolation, so a case can see an address was isolated.
      ltrIsolate: (value: string) => `<${value}>`,
      rowDir: () => ({}),
      textDir: () => ({}),
      trackingSafe: () => ({}),
    },
    "../lib/fonts": { fonts: {}, sansLineHeight: (_size: number, tight: number) => tight },
    "../lib/i18n": { t: keyT, getLocale: () => "en" },
    "../lib/tokens": { TOUCH_MIN: 44, typography: {} },
    "./Button": { Button: "Button" },
    "./Onboarding": onboardingMock,
    "./FormField": { FormField: "FormField", LTR_INPUT: LTR },
    "./GoogleGIcon": { GoogleGIcon: "Google" },
    "./PasswordField": { PasswordField: "PasswordField" },
  },
);

const PROMPT = async () => "keep" as const;
const backRef: { current: (() => boolean) | null } = { current: null };
let flowProps: Record<string, unknown> = {};
let flowEvents: string[] = [];
let signedInUsers: unknown[] = [];
let failures: unknown[] = [];

const renderFlow = () => flowHooks.render(() => flowModule.EmailAuthFlow(flowProps));

function mountFlow(over: Record<string, unknown> = {}): Node[] {
  flowHooks.reset();
  flowKeyboardDismissals = 0;
  authCalls = [];
  authAnswers = [];
  flowEvents = [];
  signedInUsers = [];
  failures = [];
  backRef.current = null;
  flowProps = {
    entry: "signup",
    resume: null,
    isRTL: false,
    busy: false,
    googleAvailable: true,
    focusInput: () => {},
    blurInput: () => {},
    run: async (task: () => Promise<void>) => {
      flowEvents.push("run");
      await task();
    },
    onSignedIn: async (user: unknown) => {
      signedInUsers.push(user);
    },
    onFailure: (err: unknown) => {
      failures.push(err);
    },
    onGoogle: () => flowEvents.push("google"),
    onExit: () => flowEvents.push("exit"),
    promptDifferentAccount: PROMPT,
    // AuthScreen's failure text and reset: placed on the form.
    notice: { type: "Notice", props: {} },
    backRef,
    ...over,
  };
  return renderFlow();
}

function field(tree: Node[], label: string): Node {
  const found = tree.find(
    (n) => (n.type === "FormField" || n.type === "PasswordField") && n.props.label === label,
  );
  assert.ok(found, `no field labelled ${label}`);
  return found;
}

function type(label: string, value: string): Node[] {
  field(renderFlow(), label).props.onChangeText(value);
  return renderFlow();
}

async function press(label: string): Promise<Node[]> {
  const found = control(renderFlow(), label);
  assert.ok(found, `no control labelled ${label}`);
  await found.props.onPress();
  await settle();
  return renderFlow();
}

async function submit(): Promise<Node[]> {
  const button = renderFlow().find((n) => n.type === "Button");
  assert.ok(button, "every step has its button");
  await button.props.onPress();
  await settle();
  return renderFlow();
}

// Sign-up with a valid address and password, landing on the code step.
async function toCodeStep(): Promise<Node[]> {
  mountFlow({ entry: "signup" });
  type("auth.email.email", "a@example.com");
  type("auth.email.newPassword", "Kabul-tea-77");
  authAnswers = [answer({ resendAfterS: 60 })];
  await submit();
  const tree = type("auth.email.code.label", "123456");
  authCalls = [];
  return tree;
}

componentTest("flow, sign-up step: email and a NEW Kaata password with one hint", async () => {
  const tree = mountFlow({ entry: "signup" });
  const email = field(tree, "auth.email.email");
  assertLTR(email.props.style, "an address is LTR in both languages");
  assert.equal(email.props.keyboardType, "email-address");
  assert.equal(email.props.autoCapitalize, "none");
  const password = field(tree, "auth.email.newPassword");
  assert.equal(password.type, "PasswordField", "a show/hide toggle");
  assert.equal(password.props.autoComplete, "new-password");
  assert.equal(password.props.hint, "auth.error.password.too_short");
  assert.equal(tree.find((n) => n.type === "Button")?.props.label, "auth.email.sendCode");
  assert.ok(control(tree, "auth.email.toSignIn"), "sign-up offers sign-in");
  assert.ok(
    tree.some((n) => n.type === "Notice"),
    "AuthScreen's notice sits on the form",
  );
  assert.equal(
    tree.some((n) => n.type === "ScrollView"),
    false,
    "no ScrollView of its own",
  );
  assert.equal(
    tree.some((n) => "autoFocus" in n.props),
    false,
    "never autoFocus",
  );
  // "Already have an account? Sign in" sits under the title, ABOVE the fields,
  // and only once.
  const signIn = tree.findIndex((n) => n.props.accessibilityLabel === "auth.email.toSignIn");
  assert.ok(signIn >= 0 && signIn < tree.indexOf(email), "the way in comes before the fields");
  assert.equal(
    tree.filter((n) => n.props.accessibilityLabel === "auth.email.toSignIn").length,
    1,
    "offered once",
  );
  // The FIRST step never opens the keyboard by itself (it would hide the step).
  assert.equal(
    timers.some((t) => !t.repeat && t.ms === 280),
    false,
    "nothing focused on the first step",
  );
  mountFlow({ entry: "signin" });
  assert.equal(
    timers.some((t) => !t.repeat && t.ms === 280),
    false,
    "on either entry",
  );
});

componentTest(
  "flow: on SIGN-UP only, a Gmail address offers Google instead of a password",
  async () => {
    mountFlow({ entry: "signup" });
    let tree = type("auth.email.email", " Ahmad@Gmail.com");
    const google = control(tree, "auth.email.gmail");
    assert.ok(google, "offered under a Gmail address");
    google.props.onPress();
    assert.deepEqual(flowEvents, ["google"]);
    tree = type("auth.email.email", "a@googlemail.com");
    assert.ok(control(tree, "auth.email.gmail"), "googlemail.com too");
    tree = type("auth.email.email", "ahmad@yahoo.com");
    assert.equal(control(tree, "auth.email.gmail"), undefined);
    mountFlow({ entry: "signup", googleAvailable: false });
    tree = type("auth.email.email", "a@gmail.com");
    assert.equal(control(tree, "auth.email.gmail"), undefined, "not where Google cannot sign in");
    // Never on SIGN-IN: a Gmail review account would be steered to Android's
    // device-bound Google sign-in, the path Play rejected (build 49).
    mountFlow({ entry: "signin" });
    tree = type("auth.email.identifier", "kaata.review@gmail.com");
    assert.equal(control(tree, "auth.email.gmail"), undefined, "not under a sign-in");
    // The sign-in step's way to Google and Apple is the invalid_credentials hint.
    type("auth.email.password", "wrong-one");
    authAnswers = [fail(new auth.EmailAuthError("invalid_credentials", 401))];
    tree = await submit();
    assert.ok(control(tree, "auth.email.providerHint"));
    assert.equal(control(tree, "auth.email.gmail"), undefined);
  },
);

componentTest("flow, sign-up: the cheap checks refuse before any request", async () => {
  mountFlow({ entry: "signup" });
  let tree = await submit();
  assert.equal(field(tree, "auth.email.email").props.error, "auth.email.required");
  assert.equal(field(tree, "auth.email.newPassword").props.error, "auth.error.password.too_short");
  type("auth.email.email", "x@privaterelay.appleid.com");
  tree = type("auth.email.newPassword", "۹۰۷۳۱۵۲۶");
  assert.equal(field(tree, "auth.email.newPassword").props.hint, "auth.error.password.digits");
  assert.equal(field(tree, "auth.email.newPassword").props.error, null);
  tree = await submit();
  assert.equal(field(tree, "auth.email.email").props.error, "auth.error.email.relay");
  assert.equal(field(tree, "auth.email.newPassword").props.error, "auth.error.password.digits");
  assert.equal(authCalls.length, 0, "nothing was sent");
  tree = type("auth.email.email", "a@example.com");
  assert.equal(field(tree, "auth.email.email").props.error, null, "typing clears its own error");
  assert.equal(field(tree, "auth.email.newPassword").props.error, "auth.error.password.digits");
  tree = type("auth.email.newPassword", "spring-abcdef");
  assert.equal(field(tree, "auth.email.newPassword").props.error, null);
  tree = await submit();
  assert.equal(field(tree, "auth.email.newPassword").props.error, "auth.error.password.pattern");
  assert.equal(authCalls.length, 0);
});

componentTest("flow, sign-up → code: the request, the code step, then the account", async () => {
  mountFlow({ entry: "signup" });
  type("auth.email.email", " A@Example.com ");
  type("auth.email.newPassword", "Kabul-tea-77");
  authAnswers = [answer({ resendAfterS: 75 })];
  let tree = await submit();
  assert.deepEqual(authCalls[0], { fn: "emailSignUpStart", args: ["A@Example.com", "en", undefined] });
  const code = field(tree, "auth.email.code.label");
  // A step the user moved to is focused: ref + setTimeout(280), never autoFocus.
  const focus = timers.find((t) => !t.repeat && t.ms === 280 && !t.cleared);
  assert.ok(focus, "the code field is focused 280 ms out");
  let focused = 0;
  code.props.ref.current = { focus: () => focused++ };
  focus.fn();
  assert.equal(focused, 1);
  // A returning user whose address already has an account gets a notice
  // instead of a code: the way in is offered right on this step.
  assert.ok(control(tree, "auth.email.toSignIn"), "the sign-up code step offers sign-in");
  assert.equal(code.props.keyboardType, "number-pad");
  assertLTR(code.props.style, "the code is LTR");
  assert.equal(code.props.textContentType, "oneTimeCode");
  assert.ok(
    texts(tree).some((s) => s.startsWith("auth.email.code.sent") && s.includes("<A@Example.com>")),
    "the address, isolated",
  );
  assert.ok(texts(tree).includes(`auth.email.code.resendIn {"time":"<1:15>"}`), "resend_after_s");
  assert.ok(texts(tree).includes("auth.email.code.spam"), "check Spam");
  assert.ok(control(tree, "auth.email.code.changeEmail"));
  assert.equal(tree.find((n) => n.type === "Button")?.props.label, "auth.email.code.submit");
  assert.equal(
    tree.some((n) => n.props.label === "auth.email.newPassword"),
    false,
    "the password typed a moment ago is still in memory",
  );
  assert.ok(
    timers.some((t) => t.repeat && t.ms === 1000 && !t.cleared),
    "the countdown ticks",
  );
  tree = type("auth.email.code.label", "۱۲۳-٤٥٦ 7");
  assert.equal(field(tree, "auth.email.code.label").props.value, "123456", "digits folded");
  authAnswers = [answer({ email: "a@example.com" })];
  await submit();
  assert.equal(authCalls[1].fn, "emailSignUpVerify");
  assert.deepEqual(authCalls[1].args, [
    { email: "A@Example.com", code: "123456", password: "Kabul-tea-77", lang: "en" },
    { onDifferentAccount: PROMPT, afterTimeout: false },
  ]);
  assert.deepEqual(signedInUsers, [{ email: "a@example.com" }], "AuthScreen completes it");
  assert.deepEqual(failures, []);
});

componentTest("flow, code step: each refusal lands where it belongs", async () => {
  let tree = await toCodeStep();
  authAnswers = [fail(new auth.EmailAuthError("invalid_code", 401))];
  tree = await submit();
  assert.equal(field(tree, "auth.email.code.label").props.error, "auth.error.code.invalid");
  assert.deepEqual(failures, [], "a refusal is worded here, not reported");
  // A password only the server can refuse (common, personal): asked again here.
  authAnswers = [fail(new auth.EmailAuthError("weak_password", 400, { reason: "common" }))];
  tree = await submit();
  const again = field(tree, "auth.email.newPassword");
  assert.equal(again.type, "PasswordField");
  assert.equal(again.props.error, "auth.error.password.common");
  // A lost reply goes to AuthScreen, and the next verify says it may have landed.
  tree = type("auth.email.newPassword", "Kabul-tea-78");
  assert.equal(field(tree, "auth.email.newPassword").props.error, null);
  assert.equal(field(tree, "auth.email.code.label").props.value, "123456");
  authAnswers = [fail(new auth.SignInFailedError("timeout", "slow"))];
  await submit();
  assert.equal(failures.length, 1, "AuthScreen words a timeout");
  authAnswers = [answer({ email: "a@example.com" })];
  await submit();
  const verify = authCalls.filter((c) => c.fn === "emailSignUpVerify").at(-1);
  assert.deepEqual(verify?.args[1], { onDifferentAccount: PROMPT, afterTimeout: true });
  assert.equal((verify?.args[0] as { password: string }).password, "Kabul-tea-78");
  // A cancelled "different account?" is the user's answer: nothing to show.
  tree = await toCodeStep();
  authAnswers = [fail(new auth.SignInCancelledByUserError())];
  tree = await submit();
  assert.deepEqual(failures, []);
  assert.equal(
    tree.some((n) => n.props.accessibilityLiveRegion === "polite"),
    false,
  );
  // The address has an account: say so, and offer the way in.
  authAnswers = [fail(new auth.EmailAuthError("account_exists", 409))];
  tree = await submit();
  assert.ok(texts(tree).includes("auth.error.accountExists"));
  tree = await press("auth.email.toSignIn");
  assert.equal(field(tree, "auth.email.identifier").props.value, "a@example.com");
  assert.ok(
    authCalls.some((c) => c.fn === "clearEmailFlowPending"),
    "the code step is forgotten",
  );
});

componentTest(
  "flow, sign-in: identifier and password; invalid_credentials points back",
  async () => {
    let tree = mountFlow({ entry: "signin" });
    assertLTR(field(tree, "auth.email.identifier").props.style);
    assert.equal(field(tree, "auth.email.password").type, "PasswordField");
    assert.ok(control(tree, "auth.email.forgot") && control(tree, "auth.email.toSignUp"));
    tree = await submit();
    assert.equal(field(tree, "auth.email.identifier").props.error, "auth.email.identifierRequired");
    assert.equal(field(tree, "auth.email.password").props.error, "auth.email.passwordRequired");
    assert.equal(authCalls.length, 0);
    type("auth.email.identifier", " ahmad_k ");
    type("auth.email.password", " pw secret ");
    authAnswers = [fail(new auth.EmailAuthError("invalid_credentials", 401))];
    tree = await submit();
    assert.deepEqual(authCalls[0].args, ["ahmad_k", " pw secret ", { onDifferentAccount: PROMPT }]);
    assert.ok(texts(tree).includes("auth.error.invalidCredentials"));
    const hint = control(tree, "auth.email.providerHint");
    assert.ok(hint, "Joined with Google or Apple? Use that button.");
    hint.props.onPress();
    assert.ok(flowEvents.includes("exit"), "back to the provider buttons");
    authAnswers = [fail(new auth.EmailAuthError("too_many_attempts", 429, { retryAfterS: 600 }))];
    tree = await submit();
    assert.ok(
      texts(tree).some((s) => s.startsWith("auth.error.tooManyAttempts.wait")),
      "the wait is shown",
    );
    authAnswers = [answer({ email: "a@example.com" })];
    await submit();
    assert.equal(signedInUsers.length, 1);
  },
);

componentTest("flow, forgot → reset: a code and a new password, then signed in", async () => {
  mountFlow({ entry: "signin" });
  type("auth.email.identifier", "a@example.com");
  let tree = await press("auth.email.forgot");
  assert.equal(field(tree, "auth.email.email").props.value, "a@example.com", "carried over");
  authAnswers = [answer({ resendAfterS: 60 })];
  tree = await submit();
  assert.deepEqual(authCalls[0], { fn: "emailResetStart", args: ["a@example.com", "en", undefined] });
  assert.ok(texts(tree).some((s) => s.startsWith("auth.email.reset.sent")));
  assert.equal(field(tree, "auth.email.reset.newPassword").type, "PasswordField");
  assert.equal(
    field(tree, "auth.email.reset.newPassword").props.hint,
    "auth.error.password.too_short",
  );
  type("auth.email.code.label", "654321");
  type("auth.email.reset.newPassword", "New-pass-99");
  authAnswers = [answer({ email: "a@example.com" })];
  await submit();
  assert.deepEqual(authCalls[1].args, [
    { email: "a@example.com", code: "654321", newPassword: "New-pass-99", lang: "en" },
    { onDifferentAccount: PROMPT, afterTimeout: false },
  ]);
  assert.equal(signedInUsers.length, 1);
  // Change email from the reset step: back to forgot, the code step forgotten.
  mountFlow({ entry: "signin" });
  type("auth.email.identifier", "a@example.com");
  await press("auth.email.forgot");
  authAnswers = [answer({ resendAfterS: 60 })];
  await submit();
  tree = await press("auth.email.code.changeEmail");
  assert.ok(field(tree, "auth.email.email"), "the forgot step");
  assert.ok(authCalls.some((c) => c.fn === "clearEmailFlowPending"));
});

componentTest(
  "flow: recovery provider shortcuts appear before the inputs without requesting a code",
  async () => {
    const labels = ["onboardingMode.google.title", "onboardingMode.apple.title"];
    const recoveryProviders = labels.map((label) =>
      jsx("Pressable", {
        accessibilityLabel: label,
        onPress: () => flowEvents.push(label),
      }),
    );
    let tree = mountFlow({ entry: "signin", recoveryProviders });
    for (const label of labels) assert.equal(control(tree, label), undefined);
    type("auth.email.identifier", "a@example.com");
    tree = await press("auth.email.forgot");
    const emailInput = field(tree, "auth.email.email");
    for (const label of labels) {
      const button = control(tree, label);
      assert.ok(button && tree.indexOf(button) < tree.indexOf(emailInput));
    }
    assert.ok(texts(tree).includes("auth.email.recovery.providerHint"));
    assert.equal(flowKeyboardDismissals, 1);
    await press(labels[0]);
    assert.deepEqual(authCalls, [], "using a provider does not ask for any email code");
    assert.deepEqual(flowEvents, [labels[0]]);

    authAnswers = [answer({ resendAfterS: 60 })];
    tree = await submit();
    const codeInput = field(tree, "auth.email.code.label");
    for (const label of labels) {
      const button = control(tree, label);
      assert.ok(button && tree.indexOf(button) < tree.indexOf(codeInput));
    }
    assert.equal(flowKeyboardDismissals, 2);
    assert.ok(!timers.some((timer) => !timer.repeat && timer.ms === 280 && !timer.cleared));
    await press(labels[1]);
    assert.deepEqual(
      authCalls.map(({ fn }) => fn),
      ["emailResetStart"],
      "the separate password reset stays available after trying a provider",
    );
    assert.deepEqual(flowEvents, [labels[0], "run", labels[1]]);
  },
);

componentTest("flow: Back retraces the steps; leaving a code step forgets it", async () => {
  await toCodeStep();
  renderFlow();
  assert.equal(backRef.current?.(), true, "one step back");
  let tree = renderFlow();
  assert.equal(field(tree, "auth.email.email").props.value, "a@example.com", "kept");
  assert.ok(
    authCalls.some((c) => c.fn === "clearEmailFlowPending"),
    "the code step is forgotten",
  );
  assert.equal(backRef.current?.(), false, "the first step: AuthScreen leaves the flow");
  // Sign-in and sign-up are siblings: switching back and forth does not stack.
  mountFlow({ entry: "signin" });
  await press("auth.email.toSignUp");
  tree = await press("auth.email.toSignIn");
  assert.ok(field(tree, "auth.email.identifier"));
  assert.equal(backRef.current?.(), false);
  // Forgot sits on top of sign-in.
  mountFlow({ entry: "signin" });
  await press("auth.email.forgot");
  assert.equal(backRef.current?.(), true);
  tree = renderFlow();
  assert.ok(field(tree, "auth.email.identifier"), "back on sign-in");
});

componentTest(
  "flow: a code step the app was killed on reopens, and asks for the password",
  async () => {
    const sentAt = Date.now() - 10_000;
    let tree = mountFlow({
      entry: "signin",
      resume: { purpose: "signup", email: "a@example.com", sentAt },
    });
    assert.ok(field(tree, "auth.email.code.label"), "on the code step");
    assert.ok(texts(tree).some((s) => s.includes("<a@example.com>")));
    assert.equal(
      field(tree, "auth.email.newPassword").type,
      "PasswordField",
      "never stored, so asked again",
    );
    assert.equal(field(tree, "auth.email.newPassword").props.hint, "auth.email.code.passwordAgain");
    assert.ok(
      texts(tree).some((s) => /^auth\.email\.code\.resendIn \{"time":"<0:(4|5)\d>"\}$/.test(s)),
      "the countdown carries on from sent_at",
    );
    type("auth.email.code.label", "111111");
    type("auth.email.newPassword", "Kabul-tea-77");
    authAnswers = [answer({ email: "a@example.com" })];
    await submit();
    assert.deepEqual(authCalls[0].args[0], {
      email: "a@example.com",
      code: "111111",
      password: "Kabul-tea-77",
      lang: "en",
    });
    // A reset reopens on the reset step, above forgot.
    tree = mountFlow({
      entry: "signup",
      resume: { purpose: "reset", email: "a@example.com", sentAt },
    });
    assert.ok(field(tree, "auth.email.reset.newPassword"));
    assert.equal(backRef.current?.(), true);
    tree = renderFlow();
    assert.equal(field(tree, "auth.email.email").props.value, "a@example.com", "forgot, filled");
  },
);

componentTest("flow: resend waits for the countdown, then sends a new code", async () => {
  const sentAt = Date.now() - 120_000;
  let tree = mountFlow({ resume: { purpose: "signup", email: "a@example.com", sentAt } });
  assert.ok(control(tree, "auth.email.code.resend"), "the wait is over");
  authAnswers = [answer({ resendAfterS: 60 })];
  tree = await press("auth.email.code.resend");
  assert.deepEqual(authCalls.at(-1), { fn: "emailSignUpStart", args: ["a@example.com", "en", undefined] });
  assert.ok(texts(tree).includes("auth.email.code.resent"));
  assert.equal(control(tree, "auth.email.code.resend"), undefined, "counting down again");
  assert.ok(texts(tree).includes(`auth.email.code.resendIn {"time":"<1:00>"}`));
  // A resend refused by the hourly window says so.
  const later = mountFlow({ resume: { purpose: "reset", email: "a@example.com", sentAt } });
  assert.ok(control(later, "auth.email.code.resend"));
  authAnswers = [
    fail(new auth.EmailAuthError("too_many_requests", 429, { retryAfterS: 1800, limit: "hour" })),
  ];
  tree = await press("auth.email.code.resend");
  assert.equal(authCalls.at(-1)?.fn, "emailResetStart");
  assert.ok(texts(tree).some((s) => s.startsWith("auth.error.tooManyEmails.wait")));
});

componentTest("flow: while any sign-in runs, nothing starts", async () => {
  let tree = mountFlow({ entry: "signin", busy: true });
  assert.equal(field(tree, "auth.email.identifier").props.editable, false);
  assert.equal(tree.find((n) => n.type === "Button")?.props.disabled, true);
  type("auth.email.identifier", "a@example.com");
  type("auth.email.password", "pw");
  tree = await submit();
  assert.equal(authCalls.length, 0);
  assert.equal(control(tree, "auth.email.forgot")?.props.disabled, true);
});

componentTest("flow: a username typed as @handle is a username, never an address", async () => {
  mountFlow({ entry: "signin" });
  type("auth.email.identifier", "@ali_shop");
  let tree = await press("auth.email.forgot");
  assert.equal(field(tree, "auth.email.email").props.value, "", "Forgot starts empty");
  mountFlow({ entry: "signin" });
  type("auth.email.identifier", "@ali_shop");
  tree = await press("auth.email.toSignUp");
  assert.equal(field(tree, "auth.email.email").props.value, "", "so does sign-up");
  mountFlow({ entry: "signin" });
  type("auth.email.identifier", " @ali_shop ");
  type("auth.email.password", "pw-secret");
  authAnswers = [answer({})];
  await submit();
  assert.equal(authCalls[0].args[0], "ali_shop", "sent as the username");
});

componentTest(
  "flow: a reopened sign-up code step offers sign-in and opens no keyboard",
  async () => {
    const sentAt = Date.now() - 10_000;
    let tree = mountFlow({
      entry: "signin",
      resume: { purpose: "signup", email: "a@example.com", sentAt, accountId: null },
    });
    assert.ok(control(tree, "auth.email.toSignIn"), "the email may say the account exists");
    assert.equal(
      timers.some((t) => !t.repeat && t.ms === 280),
      false,
      "nothing focused on the step the flow opened on",
    );
    tree = await press("auth.email.toSignIn");
    assert.equal(field(tree, "auth.email.identifier").props.value, "a@example.com");
    assert.ok(
      authCalls.some((c) => c.fn === "clearEmailFlowPending"),
      "the code step is forgotten",
    );
    // A reset is for an account that exists already: no such offer there.
    tree = mountFlow({
      entry: "signin",
      resume: { purpose: "reset", email: "a@example.com", sentAt, accountId: null },
    });
    assert.equal(control(tree, "auth.email.toSignIn"), undefined);
  },
);

// --- the onboarding name step (app/onboarding/profile.tsx) ----------------------------

const profileHooks = hookStore();
let profileMeta = new Map<string, string>();
let profileRoutes: unknown[] = [];
let nameSyncs: Array<[string, unknown]> = [];
let profileSessionKind: "provider" | "email" | null = "email";
// The account's sign-in identities, as GET /v1/account/me names them.
let profileProviders: string[] = ["email"];
let profileReadGate: { key: string; wait: Promise<void> } | null = null;
let profileWriteGate: { key: string; wait: Promise<void> } | null = null;
let profileWriteFailure: string | null = null;
const profileBackHandlers = new Set<() => boolean>();
const profileModule = load<{ default: () => unknown }>("../../app/onboarding/profile", {
  "react/jsx-runtime": jsxRuntime,
  react: profileHooks.react,
  "@expo/vector-icons": { Ionicons: "Icon" },
  "expo-router": {
    useRouter: () => ({
      replace: (r: unknown) => profileRoutes.push(r),
      push: (r: unknown) => profileRoutes.push(r),
    }),
    useFocusEffect: (effect: () => void) => profileHooks.react.useEffect(effect, [effect]),
  },
  "react-native": {
    Keyboard: { dismiss: () => {} },
    BackHandler: {
      addEventListener: (_event: string, handler: () => boolean) => {
        profileBackHandlers.add(handler);
        return { remove: () => profileBackHandlers.delete(handler) };
      },
    },
    KeyboardAvoidingView: "KeyboardAvoidingView",
    Platform: { OS: "android" },
    Pressable: "Pressable",
    ScrollView: "ScrollView",
    StyleSheet: { create: (x: unknown) => x },
    Text: "Text",
    TextInput: "TextInput",
    View: "View",
  },
  "../../components/Onboarding": onboardingMock,
  "react-native-safe-area-context": { SafeAreaView: "Safe" },
  "../../components/CountryPickerSheet": { CountryPickerSheet: "CountryPicker" },
  "../../components/FormField": { FormField: "FormField" },
  // The REAL rule, worded by key.
  "../../lib/account-rules": keyRules,
  "../../lib/auth": {
    currentSessionKind: async () => profileSessionKind,
    fetchAccountMe: async () => ({ providers: profileProviders }),
    syncAccountName: async (name: string, opts: unknown) => {
      nameSyncs.push([name, opts]);
      return true;
    },
  },
  "../../lib/colors": { colors: {} },
  "../../lib/db": {
    getAppMeta: async (key: string) => {
      if (profileReadGate?.key === key) await profileReadGate.wait;
      return profileMeta.get(key) ?? null;
    },
    setAppMeta: async (key: string, value: string) => {
      if (profileWriteGate?.key === key) await profileWriteGate.wait;
      if (profileWriteFailure === key) throw new Error("Synthetic profile storage failure");
      profileMeta.set(key, value);
    },
  },
  "../../lib/digits": require("../digits"),
  "../../lib/direction": {
    ltrIsolate: (value: string) => value,
    rowDir: () => ({}),
    textDir: () => ({}),
    trackingSafe: () => ({}),
    useIsRTL: () => false,
  },
  "../../lib/fonts": { fonts: {}, sansLineHeight: (_size: number, tight: number) => tight },
  "../../lib/i18n": { t: keyT },
  "../../lib/phone": {
    ...phoneLabels,
    getCurrentDefaultCountryCode: () => "AF",
  },
  "../../lib/tokens": { icon: {}, radius: {}, TOUCH_MIN: 44, typography: {} },
  "../../lib/use-onboarding-keyboard-scroll": {
    useOnboardingKeyboardScroll: () => ({
      scrollProps: {},
      focusInput: () => {},
      blurInput: () => {},
    }),
  },
});

componentTest(
  "profile: an email session's name follows the rule, and every Continue sends it",
  async () => {
    const render = () => profileHooks.render(() => profileModule.default());
    const nameField = (tree: Node[]) =>
      tree.find((n) => n.type === "FormField" && n.props.label === "onboarding.name.label")!;
    const lastField = (tree: Node[]) =>
      tree.find((n) => n.type === "FormField" && n.props.label === "onboarding.lastName.label")!;
    const phoneInput = (tree: Node[]) => tree.find((n) => n.type === "TextInput")!;
    async function mount(): Promise<Node[]> {
      profileHooks.reset();
      render();
      await settle();
      await settle();
      return render();
    }
    async function next(): Promise<Node[]> {
      const button = render().find(
        (n) => n.type === "Button" && n.props.label === "onboardingProfile.continue",
      );
      assert.ok(button, "Continue");
      await button.props.onPress();
      await settle();
      return render();
    }
    profileSessionKind = "email";
    profileMeta = new Map();
    profileRoutes = [];
    nameSyncs = [];
    let tree = await mount();
    nameField(tree).props.onChangeText("A");
    phoneInput(render()).props.onChangeText("700000001");
    tree = await next();
    assert.equal(
      nameField(tree).props.error,
      "auth.error.name.invalid",
      "one letter is not a name",
    );
    assert.deepEqual(nameSyncs, [], "nothing sent");
    assert.deepEqual(profileRoutes, []);
    nameField(tree).props.onChangeText("  Ahmad  ");
    lastField(render()).props.onChangeText(" Karimi ");
    await next();
    assert.deepEqual(nameSyncs, [["Ahmad Karimi", { force: true }]]);
    assert.deepEqual(profileRoutes, ["/onboarding/kaata"]);
    // Back from the kaata step: the screen comes back with what was typed. The
    // name is fixed, and the CURRENT one is what reaches the server.
    tree = await mount();
    assert.equal(nameField(tree).props.value, "Ahmad");
    nameField(tree).props.onChangeText("Ahmad   Jan");
    await next();
    assert.deepEqual(nameSyncs.at(-1), ["Ahmad Jan Karimi", { force: true }]);
    assert.equal(profileMeta.get("onboarding_self_name"), "Ahmad Jan Karimi");
    // Google or Apple: their own local rule, and only an owed name is ever sent.
    profileSessionKind = "provider";
    nameSyncs = [];
    tree = await mount();
    nameField(tree).props.onChangeText("A");
    await next();
    assert.deepEqual(nameSyncs, [["A Jan Karimi", {}]]);
    // An EMAIL session on a Google account (it added a password): the
    // account's name is Google's, so the same local rule and nothing forced.
    profileSessionKind = "email";
    profileProviders = ["google", "email"];
    nameSyncs = [];
    tree = await mount();
    nameField(tree).props.onChangeText("B");
    tree = await next();
    assert.equal(nameField(tree).props.error, null, "no name error");
    assert.deepEqual(nameSyncs, [["B Jan Karimi", {}]]);
    profileProviders = ["email"];
  },
);

componentTest(
  "profile: real phone validation blocks invalid input and keeps valid national/international identity",
  async () => {
    const render = () => profileHooks.render(() => profileModule.default());
    const phoneInput = () =>
      render().find((node) => node.type === "TextInput")!;
    const next = () =>
      render().find(
        (node) => node.props.label === "onboardingProfile.continue",
      )!;
    const country = () =>
      render().find((node) => node.type === "CountryPicker")!;
    async function mount(
      meta: Array<[string, string]> = [],
      offline = false,
      prefillWait?: Promise<void>,
    ) {
      profileHooks.reset();
      profileBackHandlers.clear();
      profileWriteGate = null;
      profileWriteFailure = null;
      profileReadGate = prefillWait
        ? { key: "onboarding_pending_phone", wait: prefillWait }
        : null;
      profileRoutes = [];
      nameSyncs = [];
      profileSessionKind = offline ? null : "email";
      profileProviders = ["email"];
      profileMeta = new Map([["onboarding_pending_name", "Ahmad"], ...meta]);
      render();
      await settle();
      await settle();
      return render();
    }
    for (const raw of [
      "",
      "12345",
      "+9991234567",
      "call 0700123456",
      "0700123456 ext 123",
      "++93700123456",
      "0700+123456",
      "0000000000",
    ]) {
      await mount();
      phoneInput().props.onChangeText(raw);
      const before = [...profileMeta];
      await next().props.onPress();
      assert.ok(
        texts(render()).includes(
          raw ? "personAdd.phone.invalid" : "onboarding.phone.required",
        ),
        `inline feedback for ${raw || "blank"}`,
      );
      assert.deepEqual(
        [...profileMeta],
        before,
        "invalid phone cannot persist the name or advance the step",
      );
      assert.deepEqual(profileRoutes, []);
      assert.deepEqual(
        nameSyncs,
        [],
        "invalid identity is never sent to the account",
      );
    }
    for (const [selected, raw, expected] of [
      ["AF", "0700 123 456", "+93700123456"],
      ["AF", "٠٧٠٠١٢٣٤٥٦", "+93700123456"],
      ["AF", "۰۷۰۰۱۲۳۴۵۶", "+93700123456"],
      ["AF", "020 123 4567", "+93201234567"],
      ["AU", "0412 345 678", "+61412345678"],
      ["AF", "+61 (0)412 345 678", "+61412345678"],
      ["AF", "0061 412345678", "+61412345678"],
      ["IT", "02 3660 1832", "+390236601832"],
    ]) {
      await mount();
      country().props.onSelect(selected);
      phoneInput().props.onChangeText(raw);
      assert.doesNotMatch(phoneInput().props.value, /[۰-۹٠-٩]/, "the field shows 123");
      await next().props.onPress();
      assert.deepEqual(
        profileRoutes,
        ["/onboarding/kaata"],
        `${selected} ${raw} can continue`,
      );
      assert.equal(profileMeta.get("onboarding_self_phone"), expected);
      assert.equal(profileMeta.get("onboarding_step"), "kaata");
    }
    for (const key of ["onboarding_self_phone", "onboarding_pending_phone"]) {
      await mount([[key, "+9312345"]], true);
      assert.ok(
        texts(render()).includes("personAdd.phone.invalid"),
        "invalid saved/provider prefill asks for correction",
      );
      assert.ok(
        phoneInput().props.value.includes("12345"),
        "the old input remains available to correct",
      );
      await next().props.onPress();
      assert.deepEqual(
        profileRoutes,
        [],
        "offline onboarding cannot reuse an invalid saved value",
      );
      phoneInput().props.onChangeText("0700123456");
      await next().props.onPress();
      assert.deepEqual(profileRoutes, ["/onboarding/kaata"]);
      assert.equal(profileMeta.get("onboarding_self_phone"), "+93700123456");
      assert.ok(!texts(render()).includes("personAdd.phone.invalid"));
    }
    const latePrefill = deferred<void>();
    await mount(
      [["onboarding_pending_phone", "+9312345"]],
      false,
      latePrefill.promise,
    );
    phoneInput().props.onChangeText("0700123456");
    latePrefill.resolve();
    await settle();
    assert.equal(
      phoneInput().props.value,
      "0700123456",
      "a late invalid prefill cannot replace a fresh edit",
    );
    assert.ok(
      !texts(render()).includes("personAdd.phone.invalid"),
      "old input cannot flag the new number as invalid",
    );
    await next().props.onPress();
    assert.deepEqual(profileRoutes, ["/onboarding/kaata"]);
    assert.equal(profileMeta.get("onboarding_self_phone"), "+93700123456");
    profileReadGate = null;
    profileSessionKind = "email";
  },
);

componentTest(
  "profile: screen and Android Back cannot race Continue, and storage failure is retryable",
  async () => {
    const render = () => profileHooks.render(() => profileModule.default());
    const back = () => control(render(), "common.back")!;
    const next = () => render().find((node) => node.props.label === "onboardingProfile.continue")!;
    async function mount() {
      profileHooks.reset();
      profileBackHandlers.clear();
      profileWriteGate = null;
      profileWriteFailure = null;
      profileRoutes = [];
      profileSessionKind = "provider";
      profileMeta = new Map([
        ["onboarding_self_name", "Ahmad"],
        ["onboarding_self_phone", "+93700000001"],
        ["pending_tab_token", "keep-invitation"],
      ]);
      render();
      await settle();
      return render();
    }
    await mount();
    const save = deferred<void>();
    profileWriteGate = { key: "onboarding_self_name", wait: save.promise };
    const staleBack = back();
    const pendingSave = next().props.onPress();
    await staleBack.props.onPress();
    assert.equal([...profileBackHandlers][0](), true);
    assert.equal(back().props.disabled, true);
    assert.deepEqual(profileRoutes, []);
    assert.equal(
      profileMeta.has("onboarding_step"),
      false,
      "Back cannot rewrite a pending save's step",
    );
    save.resolve();
    await pendingSave;
    assert.deepEqual(profileRoutes, ["/onboarding/kaata"]);
    assert.equal(profileMeta.get("pending_tab_token"), "keep-invitation");

    await mount();
    profileWriteFailure = "onboarding_pending_name";
    await back().props.onPress();
    assert.equal(back().props.disabled, false, "Failed Back releases its controls");
    assert.ok(texts(render()).includes("entry.saveFailed"));
    assert.deepEqual(profileRoutes, []);
    profileWriteFailure = null;
    assert.equal([...profileBackHandlers][0](), true);
    await settle();
    assert.deepEqual(profileRoutes, ["/onboarding/auth"]);
    assert.equal(profileMeta.get("pending_tab_token"), "keep-invitation");

    await mount();
    const controls = render();
    const restore = controls.find(
      (node) =>
        node.type === "Pressable" && node.props.accessibilityLabel === "backups.restorePersonal",
    )!;
    const continueIndex = controls.findIndex(
      (node) => node.props.label === "onboardingProfile.continue",
    );
    assert.ok(continueIndex >= 0 && controls.indexOf(restore) > continueIndex);
    restore.props.onPress();
    restore.props.onPress();
    await next().props.onPress();
    await back().props.onPress();
    assert.deepEqual(profileRoutes, [{ pathname: "/backups", params: { restore: "1" } }]);
    assert.equal(profileMeta.has("onboarding_step"), false);
    profileSessionKind = "email";
  },
);

// --- Account settings (app/account.tsx) ------------------------------------------------

const accountHooks = hookStore();
// What GET /v1/account/me answers (null: unreachable), the session, the name state.
let accountMe: Record<string, unknown> | null = null;
let accountSignedIn = true;
let accountNameStateNow: "settled" | "owed" | "invalid" = "settled";
let accountCalls: string[] = [];
let accountToasts: Array<[string, unknown]> = [];
let accountRoutes: unknown[] = [];
let saveNameAnswer: unknown = null;
let accountBinding: import("../auth").SessionSnapshot = {
  bindingVersion: 0,
  accountId: "account-a",
  jwt: "jwt.a",
};
let accountWriteHook: (() => void) | null = null;
let accountReadHook: (() => Promise<Record<string, unknown>>) | null = null;
let accountCaptureHook: (() => Promise<void>) | null = null;
let accountDiscoveryHook: (() => Promise<boolean>) | null = null;
let accountReads = 0;
let accountVisit = 0;
let accountCopied: string[] = [];
let accountCopyWorks = true;
let accountGuardCompletionHook: (() => void) | null = null;
let accountSuccessBindings: import("../auth").SessionSnapshot[] = [];
let savedNameBinding: import("../auth").SessionSnapshot | undefined;
let accountDeleteHook: (() => Promise<void>) | null = null;
let accountLocale: import("../i18n").LocaleCode = "en";
let accountDefaultCountry = "AF";
let accountRemovalPrevented = false;
let accountDisablePreventionCalls = 0;
const accountBackHandlers = new Set<() => boolean>();
// Renders what the two pages share along with the page.
const accountJSX = (type: any, props: Record<string, any>): any =>
  typeof type === "function" ? type(props) : jsx(type, props);
const accountMocks: Record<string, unknown> = {
  "react/jsx-runtime": { ...jsxRuntime, jsx: accountJSX, jsxs: accountJSX },
  react: accountHooks.react,
  "expo-clipboard": {
    setStringAsync: async (text: string) => {
      if (accountCopyWorks) accountCopied.push(text);
      return accountCopyWorks;
    },
  },
  "@expo/vector-icons": { Ionicons: "Icon" },
  "expo-router": {
    Stack: { Screen: "StackScreen" },
    usePreventRemove: (prevent: boolean) => {
      accountRemovalPrevented = prevent;
      return () => {
        accountRemovalPrevented = false;
        accountDisablePreventionCalls++;
      };
    },
    useRouter: () => ({
      canGoBack: () => true,
      back: () => accountRoutes.push("back"),
      push: (r: unknown) => accountRoutes.push(r),
      replace: (r: unknown) => {
        assert.equal(accountRemovalPrevented, false, "replacement releases the SDK 58 guard");
        accountRoutes.push(r);
      },
    }),
    useFocusEffect: (effect: () => void) =>
      accountHooks.react.useEffect(effect, [effect, accountVisit]),
  },
  "react-native": {
    BackHandler: {
      addEventListener: (_: string, handler: () => boolean) => {
        accountBackHandlers.add(handler);
        return { remove: () => accountBackHandlers.delete(handler) };
      },
    },
    KeyboardAvoidingView: "KeyboardAvoidingView",
    Linking: { openURL: async () => {} },
    Platform: { OS: "android" },
    Pressable: "Pressable",
    ScrollView: "ScrollView",
    StyleSheet: { create: (x: unknown) => x, hairlineWidth: 1 },
    Switch: "Switch",
    Text: "Text",
    TextInput: "TextInput",
    View: "View",
  },
  "react-native-safe-area-context": {
    SafeAreaView: "Safe",
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  },
  // The REAL rules, worded by key.
  "../lib/account-rules": keyRules,
  "../lib/auth": {
    SessionChangedError: auth.SessionChangedError,
    captureCurrentSession: async () => {
      await accountCaptureHook?.();
      return { ...accountBinding };
    },
    applyForCurrentSession: async (
      before: import("../auth").SessionSnapshot,
      work: () => Promise<unknown>,
    ) => {
      if (JSON.stringify(before) !== JSON.stringify(accountBinding))
        throw new auth.SessionChangedError();
      const value = await work();
      accountGuardCompletionHook?.();
      return value;
    },
    accountNameState: async () => accountNameStateNow,
    deleteAccount: async () => {
      if (accountDeleteHook) await accountDeleteHook();
    },
    fetchAccountMe: async () => {
      accountReads++;
      if (accountReadHook) return accountReadHook();
      if (!accountMe) throw new auth.SignInFailedError("network", "offline");
      return accountMe;
    },
    getSessionJWT: async () => (accountSignedIn ? "jwt" : null),
    hasPendingAccountDeletion: async () => false,
    resetRetiredInstall: async () => {},
    setAccountDiscovery: async (enabled: boolean) => {
      accountCalls.push(`setAccountDiscovery:${enabled}`);
      return accountDiscoveryHook ? accountDiscoveryHook() : enabled;
    },
    saveAccountDisplayName: async (name: string, before?: import("../auth").SessionSnapshot) => {
      savedNameBinding = before;
      if (before && JSON.stringify(before) !== JSON.stringify(accountBinding))
        return new auth.EmailAuthError("session_expired", 401);
      accountCalls.push(`saveAccountDisplayName:${name}`);
      return saveNameAnswer;
    },
    updateAccountPhone: async (phone: string | null) => {
      accountCalls.push(`updateAccountPhone:${phone}`);
    },
  },
  "../components/Button": { Button: "Button" },
  "../lib/db-tx": { getAccountIdSync: () => accountBinding.accountId },
  "../components/ConfirmDialog": { ConfirmDialog: "Dialog" },
  "../components/CountryPickerSheet": { CountryPickerSheet: "CountryPicker" },
  "../components/EntryActionLabelSetting": { EntryActionLabelSetting: "EntryActionLabelSetting" },
  "../components/OptionSheet": { OptionSheet: "OptionSheet" },
  "../components/AppLockSetting": { AppLockSetting: "AppLockSetting" },
  "../components/ScreenLoading": { ScreenLoading: "ScreenLoading" },
  "../components/SettingsScreen": {
    NavRow: "NavRow",
    ScreenHeader: "ScreenHeader",
    SectionGap: "SectionGap",
    SectionHeader: "SectionHeader",
    SettingRow: "SettingRow",
  },
  "../components/Toast": {
    useToast: () => ({
      push: (m: string, kind: unknown) => {
        accountToasts.push([m, kind]);
        if (kind === "success") accountSuccessBindings.push({ ...accountBinding });
      },
    }),
  },
  "../lib/colors": { colors: {} },
  "../lib/primary-theme": { usePrimary: () => standardPrimary },
  "../lib/contacts-sync": {
    joinName: (first: string, last: string | null) => `${first} ${last ?? ""}`.trim(),
    splitName: (name: string) => {
      const space = name.indexOf(" ");
      return space < 0
        ? { firstName: name, lastName: null }
        : { firstName: name.slice(0, space), lastName: name.slice(space + 1) };
    },
  },
  "../lib/db": {
    getAppMeta: async () => null,
    getLocalSelf: async () => ({ name: "Ahmad Karimi", phone: "+93700000001" }),
    setAppMeta: async () => {},
    updateSelfProfile: async (name: string, _shop: unknown, phone: string | null) => {
      accountCalls.push(`updateSelfProfile:${name}:${phone}`);
      accountWriteHook?.();
    },
  },
  "../lib/digits": require("../digits"),
  "../lib/direction": {
    ltrIsolate: (value: string) => value,
    rowDir: () => ({}),
    textDir: () => ({}),
    useIsRTL: () => accountLocale !== "en",
  },
  "../lib/event-log": {
    EventSigningUnavailableError: class extends Error {},
    RoleGateRejectionError: class extends Error {},
  },
  "../lib/fonts": { fonts: {} },
  "../lib/i18n": {
    getLocale: () => accountLocale,
    setLocale: () => {},
    t: keyT,
  },
  "../lib/calendar": {
    CALENDAR_PREF_KEY: "calendar_pref",
    QAMARI_OFFSET_KEY: "qamari_offset",
    getQamariOffset: () => 0,
    parseCalendarPref: () => "auto",
    setCalendarPref: () => {},
    setQamariOffset: () => {},
  },
  "../lib/install-id": {
    isInstallRetired: async () => false,
    getInstallRetiredRecoverableUntil: async () => null,
  },
  "../lib/format": { formatDate: (ms: number) => `date:${ms}` },
  "../lib/jalali": { formatCalendarDate: () => "date" },
  "../lib/phone": {
    getCountry: phoneLabels.getCountry,
    getCountryName: phoneLabels.getCountryName,
    getCurrentDefaultCountryCode: () => accountDefaultCountry,
    inferCountryFromE164: () => "AF",
    normalizePhone: phoneLabels.normalizePhone,
    setCurrentDefaultCountryCode: () => {},
  },
  "../lib/tokens": {
    gutter: { settings: 20 },
    icon: { row: 22, trailing: 16 },
    radius: {},
    ROW_MIN: 52,
    TOUCH_MIN: 44,
    typography: {},
  },
};

for (const [name, path] of [
  ["./account-rules", "../lib/account-rules"],
  ["./auth", "../lib/auth"],
  ["./db-tx", "../lib/db-tx"],
  ["./SettingsScreen", "../components/SettingsScreen"],
])
  accountMocks[name] = accountMocks[path];
accountMocks["../lib/use-account-me"] = load("../use-account-me", accountMocks);
accountMocks["../components/DiscoverySetting"] = load(
  "../../components/DiscoverySetting",
  accountMocks,
);
const accountModule = load<{ default: () => unknown }>("../../app/account", accountMocks);
const editProfileModule = load<{ default: () => unknown }>("../../app/profile-edit", accountMocks);
let activeAccountScreen = accountModule;
const renderAccount = () => accountHooks.render(() => activeAccountScreen.default());
/** Back on the page from one above it. */
const returnToPage = () => {
  accountVisit++;
  renderAccount();
};

type AccountOptions = {
  me?: Record<string, unknown> | null;
  nameState?: "settled" | "owed" | "invalid";
  locale?: import("../i18n").LocaleCode;
  country?: string;
  signedIn?: boolean;
};

const openProfile = (over: AccountOptions) => openAccount(over, editProfileModule);

async function openAccount(over: AccountOptions, screen = accountModule): Promise<Node[]> {
  activeAccountScreen = screen;
  accountHooks.reset();
  accountLocale = over.locale ?? "en";
  accountDefaultCountry = over.country ?? "AF";
  accountMe = over.me === undefined ? null : over.me;
  accountSignedIn = over.signedIn ?? true;
  accountNameStateNow = over.nameState ?? "settled";
  accountCalls = [];
  accountToasts = [];
  accountRoutes = [];
  saveNameAnswer = null;
  accountBinding = accountSignedIn
    ? { bindingVersion: 0, accountId: "account-a", jwt: "jwt.a" }
    : { bindingVersion: 0, accountId: null, jwt: null };
  accountWriteHook = null;
  accountReadHook = null;
  accountReads = 0;
  accountDiscoveryHook = null;
  accountCopied = [];
  accountCopyWorks = true;
  accountCaptureHook = null;
  accountGuardCompletionHook = null;
  accountSuccessBindings = [];
  savedNameBinding = undefined;
  accountDeleteHook = null;
  accountRemovalPrevented = false;
  accountDisablePreventionCalls = 0;
  accountBackHandlers.clear();
  renderAccount();
  for (let i = 0; i < 6; i++) {
    await settle();
    renderAccount();
  }
  return renderAccount();
}

const accountInput = (tree: Node[], label: string) => {
  const input = tree.find((n) => n.type === "TextInput" && n.props.accessibilityLabel === label);
  assert.ok(input, `no input ${label}`);
  return input;
};

async function saveAccount(): Promise<Node[]> {
  const button = renderAccount().find(
    (n) => n.type === "Button" && n.props.label === "account.save",
  );
  assert.ok(button, "Save");
  await button.props.onPress();
  await settle();
  return renderAccount();
}

const discoverySwitch = (tree: Node[]) =>
  tree.find((n) => n.type === "Switch" && n.props.accessibilityLabel === "account.discovery.label");
const discoveryRetry = (tree: Node[]) =>
  tree.find((n) => n.type === "NavRow" && n.props.label === "account.discovery.label");
const nameErrorShown = (tree: Node[]) => texts(tree).includes("auth.error.name.invalid");

test("account deletion: navigation/edit locks release into actionable sign-in for late edits", async () => {
  await openAccount({ me: accountMeOf(["google"]) });
  let finish!: () => void;
  const wait = new Promise<void>((resolve) => {
    finish = resolve;
  });
  accountDeleteHook = async () => {
    await wait;
    throw new Error("account_delete_late_edits");
  };
  const confirmation = renderAccount().find(
    (node) => node.type === "Dialog" && node.props.title === "account.deleteAccount.confirm.title",
  )!;
  const warning = console.warn;
  console.warn = () => {};
  try {
    const deleting = confirmation.props.onConfirm();
    let tree = renderAccount();
    assert.equal(
      tree.find((node) => node.type === "KeyboardAvoidingView")?.props.pointerEvents,
      "none",
    );
    assert.equal(
      tree.find((node) => node.type === "StackScreen")?.props.options.gestureEnabled,
      false,
    );
    tree.find((node) => node.type === "ScreenHeader")?.props.onBack();
    assert.deepEqual(accountRoutes, []);
    const toggle = discoverySwitch(tree)!;
    assert.equal(toggle.props.disabled, true);
    toggle.props.onValueChange(true);
    await settle();
    assert.deepEqual(accountCalls, [], "no setting changes beside a deletion");
    assert.ok(accountRemovalPrevented && [...accountBackHandlers].some((back) => back()));
    finish();
    await deleting;
    tree = renderAccount();
    assert.equal(
      tree.find((node) => node.type === "KeyboardAvoidingView")?.props.pointerEvents,
      "auto",
    );
    assert.ok(texts(tree).includes("account.deleteAccount.lateEdits"));
    tree
      .find((node) => node.type === "Button" && node.props.label === "menu.account.signIn.choose")!
      .props.onPress();
    assert.deepEqual(
      accountRoutes,
      ["/sign-in"],
      "recovery is available even while the revoked JWT remains stored",
    );
  } finally {
    console.warn = warning;
  }
});

test("account deletion: successful cleanup disables the SDK 58 guard before replacement", async () => {
  await openAccount({ me: accountMeOf(["google"]) });
  const confirmation = renderAccount().find(
    (node) => node.type === "Dialog" && node.props.title === "account.deleteAccount.confirm.title",
  )!;
  await confirmation.props.onConfirm();
  assert.deepEqual(accountRoutes, ["/onboarding"]);
  assert.equal(accountDisablePreventionCalls, 1);
  renderAccount();
  assert.equal(accountRemovalPrevented, false);
});

const accountMeOf = (providers: string[]) => ({
  accountNumber: "48219073",
  email: "a@gmail.com",
  loginEmail: "a@gmail.com",
  username: null,
  discoveryEnabled: false,
  hasPassword: true,
  providers,
  name: "Ahmad Karimi",
  setupEmail: null,
});

componentTest("profile: a Google account can open Username before setting a password", async () => {
  const options = {
    me: { ...accountMeOf(["google"]), hasPassword: false, loginEmail: null },
  };
  const tree = await openProfile(options);
  const usernameRow = tree.find(
    (node) => node.type === "NavRow" && node.props.label === "account.signin.username",
  );
  assert.ok(usernameRow, "Username is available on a passwordless account");
  assert.equal(usernameRow.props.hint, "account.signin.username.hint");
  usernameRow.props.onPress();
  assert.deepEqual(accountRoutes, ["/account-username"]);
});

const idRow = (tree: Node[]) =>
  tree.find((node) => node.type === "SettingRow" && node.props.label === "accountId.label");

componentTest("profile: the account ID is written in two halves and copied in one", async () => {
  let tree = await openProfile({ me: accountMeOf(["email"]) });
  assert.equal(accountReads, 1, "one read of the account serves the whole page");
  assert.equal(idRow(tree)?.props.value, "4821 9073");
  assert.equal(idRow(tree)?.props.hint, "accountId.help");
  const copy = () =>
    renderAccount().find((node) => node.type === "Button" && node.props.label === "security.copy")!;
  copy().props.onPress();
  await settle();
  assert.deepEqual(accountCopied, ["48219073"]);
  accountCopyWorks = false;
  copy().props.onPress();
  await settle();
  assert.deepEqual(accountToasts, [
    ["security.copied", "success"],
    ["account.signin.error", "error"],
  ]);
  // An older server has none, and a phone without an account neither.
  tree = await openProfile({ me: { ...accountMeOf(["email"]), accountNumber: null } });
  assert.equal(idRow(tree), undefined);
  assert.ok(discoverySwitch(tree));
  tree = await openProfile({ signedIn: false });
  assert.equal(idRow(tree) ?? discoverySwitch(tree) ?? discoveryRetry(tree), undefined);
  assert.equal(accountReads, 0);
});

componentTest(
  "account username: a Google session saves directly without email verification",
  async () => {
    freshPhone();
    accountCache = "account-google";
    signedIn("jwt.google");
    const accountReply = reply(200, {
      email: "a@gmail.com",
      username: null,
      has_password: false,
      providers: ["google"],
    });
    script = [
      accountReply,
      reply(409, { error_code: "username_taken" }),
      reply(200, { username: "ahmad_shop" }),
    ];
    const hooks = hookStore();
    const routes: string[] = [];
    const toasts: Array<[string, string]> = [];
    let focused = true;
    const screen = load<{ default: () => unknown }>("../../app/account-username", {
      "react/jsx-runtime": jsxRuntime,
      react: hooks.react,
      "expo-router": {
        useNavigation: () => ({ isFocused: () => focused }),
        useRouter: () => ({
          back: () => routes.push("back"),
          replace: (route: string) => routes.push(route),
        }),
      },
      "react-native": {
        ActivityIndicator: "ActivityIndicator",
        KeyboardAvoidingView: "KeyboardAvoidingView",
        Platform: { OS: "android" },
        ScrollView: "ScrollView",
        StyleSheet: { create: (value: unknown) => value },
        Text: "Text",
        View: "View",
      },
      "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
      "../components/Button": { Button: "Button" },
      "../components/FormField": { FormField: "FormField", LTR_INPUT: LTR },
      "../components/SettingsScreen": { ScreenHeader: "ScreenHeader" },
      "../components/Toast": {
        useToast: () => ({ push: (message: string, kind: string) => toasts.push([message, kind]) }),
      },
      "../lib/account-rules": keyRules,
      "../lib/auth": auth,
      "../lib/colors": { colors: {} },
      "../lib/direction": { textDir: () => ({}), useIsRTL: () => false },
      "../lib/fonts": { fonts: {}, sansLineHeight: () => 19 },
      "../lib/i18n": { t: keyT },
      "../lib/tokens": { gutter: { settings: 20 }, typography: {} },
      "../lib/use-onboarding-keyboard-scroll": {
        useOnboardingKeyboardScroll: () => ({
          scrollProps: {},
          focusInput: () => {},
          blurInput: () => {},
        }),
      },
    });
    const render = () => hooks.render(() => screen.default());
    const field = () => render().find((node) => node.type === "FormField")!;
    const save = () =>
      render().find(
        (node) => node.type === "Button" && node.props.label === "accountUsername.save",
      )!;
    render();
    await until(() => !!field(), "username input to open");
    field().props.onChangeText("Taken");
    await save().props.onPress();
    assert.equal(field().props.error, "auth.error.username.taken");
    assert.deepEqual(routes, []);
    field().props.onChangeText("Ahmad_Shop");
    await save().props.onPress();
    assert.deepEqual(calls, [
      { url: `${BASE}/v1/account/me`, method: "GET", body: undefined, auth: "Bearer jwt.google" },
      {
        url: `${BASE}/v1/account/username`,
        method: "PUT",
        body: { username: "taken" },
        auth: "Bearer jwt.google",
      },
      {
        url: `${BASE}/v1/account/username`,
        method: "PUT",
        body: { username: "ahmad_shop" },
        auth: "Bearer jwt.google",
      },
    ]);
    assert.equal(await auth.readEmailFlowPending(), null);
    assert.deepEqual(toasts, [["accountUsername.saved", "success"]]);
    assert.deepEqual(routes, ["back"]);

    // Android's own Back leaves while the name is still on its way: it is saved, and the
    // page behind this one stays open.
    hooks.reset();
    script = [accountReply, reply(200, { username: "third_name" })];
    render();
    await until(() => !!field(), "username input to open again");
    field().props.onChangeText("Third_Name");
    const leaving = save().props.onPress();
    focused = false;
    await leaving;
    assert.equal(calls.length, 5);
    assert.deepEqual(toasts[1], ["accountUsername.saved", "success"]);
    assert.deepEqual(routes, ["back"]);
    focused = true;

    hooks.reset();
    script = [accountReply];
    render();
    await until(() => !!field(), "username input to reopen");
    field().props.onChangeText("Other_Handle");
    accountCache = "another-account";
    signedIn("jwt.another");
    await save().props.onPress();
    assert.equal(
      calls.length,
      6,
      "an editor opened by the old account cannot send another request",
    );
    assert.ok(texts(render()).includes("auth.error.sessionExpired"));
    assert.deepEqual(routes, ["back"]);
  },
);

const settingPages: Array<[string, (over: AccountOptions) => Promise<Node[]>]> = [
  ["account", openAccount],
  ["profile", openProfile],
];
for (const [page, open] of settingPages) {
  const loadSwitch = async () => {
    const toggle = discoverySwitch(await open({ me: accountMeOf(["email"]) }));
    assert.ok(toggle);
    assert.equal(toggle.props.value, false);
    assert.equal(accountCalls.length, 0, "loading the page cannot opt in");
    return toggle;
  };

  componentTest(
    `${page}: discovery changes only the account displayed when the switch was touched`,
    async () => {
      let toggle = await loadSwitch();
      toggle.props.onValueChange(true);
      await settle();
      assert.deepEqual(accountCalls, ["setAccountDiscovery:true"]);
      assert.equal(discoverySwitch(renderAccount())?.props.value, true);

      toggle = await loadSwitch();
      accountBinding = { accountId: "account-b", jwt: "jwt.b", bindingVersion: 1 };
      toggle.props.onValueChange(true);
      await settle();
      assert.equal(
        accountCalls.length,
        0,
        "a stale rendered choice cannot publish the next account",
      );

      toggle = await loadSwitch();
      const capture = deferred<void>();
      accountCaptureHook = () => capture.promise;
      toggle.props.onValueChange(true);
      accountBinding = { accountId: "account-b", jwt: "jwt.b", bindingVersion: 1 };
      capture.resolve();
      await settle();
      assert.equal(
        accountCalls.length,
        0,
        "a switch while session capture is queued never targets the new account",
      );
    },
  );

  componentTest(`${page}: discovery survives a slow save, a late read and a refusal`, async () => {
    let toggle = await loadSwitch();
    assert.equal(accountReads, 1);
    // A read that began before the change must not undo what the change showed.
    const late = deferred<Record<string, unknown>>();
    accountReadHook = () => late.promise;
    returnToPage();
    await settle();
    assert.equal(accountReads, 2, "one read per visit");
    const save = deferred<boolean>();
    accountDiscoveryHook = () => save.promise;
    toggle.props.onValueChange(true);
    toggle.props.onValueChange(true);
    await settle();
    toggle = discoverySwitch(renderAccount())!;
    assert.deepEqual(toggle.props.accessibilityState, {
      checked: false,
      disabled: true,
      busy: true,
    });
    assert.deepEqual(accountCalls, ["setAccountDiscovery:true"], "two taps, one request");
    save.resolve(true);
    await settle();
    late.resolve(accountMeOf(["email"]));
    await settle();
    toggle = discoverySwitch(renderAccount())!;
    assert.equal(toggle.props.value, true);
    // Refused: it stays what the server last said, with words.
    accountDiscoveryHook = async () => {
      throw new auth.SignInFailedError("server", "down", "500");
    };
    toggle.props.onValueChange(false);
    await settle();
    const refused = renderAccount();
    assert.equal(discoverySwitch(refused)?.props.value, true);
    assert.ok(texts(refused).includes("account.discovery.failed"));
  });

  componentTest(`${page}: discovery is offered again when it could not be read`, async () => {
    const warn = console.warn;
    console.warn = () => {};
    let tree: Node[];
    try {
      tree = await open({ me: null });
    } finally {
      console.warn = warn;
    }
    assert.equal(discoverySwitch(tree), undefined, "never a switch that guesses");
    const retry = discoveryRetry(tree)!;
    assert.equal(retry.props.hint, "auth.error.networkConnection");
    accountMe = accountMeOf(["email"]);
    retry.props.onPress();
    renderAccount();
    await settle();
    tree = renderAccount();
    assert.ok(discoverySwitch(tree));
    assert.equal(discoveryRetry(tree), undefined);
  });
}

componentTest("discovery: a page opened while the other still saves reads after it", async () => {
  const save = deferred<boolean>();
  const toggle = discoverySwitch(await openAccount({ me: accountMeOf(["email"]) }))!;
  accountDiscoveryHook = () => save.promise;
  toggle.props.onValueChange(true);
  await settle();
  const waiting = await openProfile({ me: { ...accountMeOf(["email"]), discoveryEnabled: true } });
  assert.equal(accountReads, 0);
  assert.equal(discoverySwitch(waiting), undefined);
  save.resolve(true);
  await settle();
  assert.equal(discoverySwitch(renderAccount())?.props.value, true);
  assert.equal(accountReads, 1);
});

componentTest("account: Security is one row, for as long as the phone is signed in", async () => {
  const security = (tree: Node[]) =>
    tree.filter((node) => node.type === "NavRow" && node.props.label === "security.title");
  for (const locale of ["en", "fa", "ps"] as const) {
    assert.equal(security(await openAccount({ locale, signedIn: false })).length, 0);
    const [row, ...more] = security(await openAccount({ locale, me: accountMeOf(["email"]) }));
    assert.equal(more.length, 0);
    assert.equal(row.props.hint, "security.hint");
    row.props.onPress();
    assert.deepEqual(accountRoutes, ["/account-security"]);
  }
  // Signed out on the Security page, then Back.
  accountSignedIn = false;
  accountBinding = { ...accountBinding, jwt: null };
  returnToPage();
  await settle();
  const tree = renderAccount();
  assert.equal(security(tree).length, 0);
  assert.equal(discoverySwitch(tree), undefined);
  assert.equal(accountReads, 1, "nothing is asked without a session");
});

componentTest("account: global notifications have one home in Profile settings", async () => {
  for (const locale of ["en", "fa", "ps"] as const)
    for (const signedIn of [false, true]) {
      const tree = await openAccount({ locale, signedIn, me: accountMeOf(["email"]) });
      const rows = tree.filter((node) => node.type === "NavRow");
      assert.ok(
        !rows.some((node) => node.props.label === "notificationSettings.title"),
        "Account settings must not duplicate the global Notifications entry",
      );
      assert.ok(rows.some((node) => node.props.label === "settings.language.label"));
      assert.ok(
        !tree.some((node) => node.type === "MotionPreferenceSetting"),
        "The removed animation preference is not offered in either session state",
      );
      assert.ok(tree.some((node) => node.type === "AppLockSetting"));
      assert.ok(tree.some((node) => node.type === "EntryActionLabelSetting"));
      assert.deepEqual(accountRoutes, [], "Reading account preferences does not redirect");
    }
});

componentTest(
  "account: app language includes Pashto and bill preferences stay in Kaata settings",
  async () => {
    for (const locale of ["en", "fa", "ps"] as const) {
      const tree = await openAccount({ locale, country: "DE", me: accountMeOf(["email"]) });
      const language = tree.find(
        (node) => node.type === "OptionSheet" && node.props.title === "settings.language.label",
      )!;
      assert.deepEqual(
        language.props.options.map((option: any) => option.key),
        ["system", "en", "fa", "ps"],
      );
      assert.equal(language.props.isRTL, locale !== "en");
      assert.equal(
        tree.some((node) =>
          [node.props.title, node.props.label].includes("settings.messageLang.label"),
        ),
        false,
        "Bill preferences belong to the Kaata",
      );
      const country = tree.find(
        (node) => node.type === "NavRow" && node.props.label === "preferences.country.label",
      )!;
      assert.ok(country.props.trailing.includes(phoneLabels.getCountryName("DE", locale)));
    }
  },
);

componentTest(
  "profile: identity editing and account settings are separate in every locale",
  async () => {
    for (const locale of ["en", "fa", "ps"] as const) {
      for (const signedIn of [false, true]) {
        const options = { locale, signedIn, me: { ...accountMeOf(["google"]), username: "ahmad" } };
        const settings = await openAccount(options);
        assert.ok(
          settings.some(
            (n) => n.type === "ScreenHeader" && n.props.title === "menu.account.settings",
          ),
        );
        assert.ok(settings.some((n) => n.type === "AppLockSetting"));
        assert.ok(settings.some((n) => n.props.label === "settings.language.label"));
        assert.equal(
          settings.some((n) => n.props.label === "security.title"),
          signedIn,
        );
        assert.ok(
          !settings.some(
            (n) =>
              n.type === "TextInput" ||
              n.props.label === "account.save" ||
              n.props.label === "account.signin.username",
          ),
        );
        const profile = await openProfile(options);
        assert.ok(
          profile.some(
            (n) =>
              n.type === "ScreenHeader" &&
              n.props.title === "account.profile.edit" &&
              n.props.isRTL === (locale !== "en"),
          ),
        );
        assert.deepEqual(
          profile.filter((n) => n.type === "TextInput").map((n) => n.props.value),
          ["Ahmad", "Karimi", "700000001"],
        );
        assert.equal(
          profile.some(
            (n) => n.props.label === "account.signin.username" && n.props.hint === "@ahmad",
          ),
          signedIn,
        );
        assert.ok(
          !profile.some(
            (n) =>
              n.type === "AppLockSetting" ||
              n.type === "Dialog" ||
              n.type === "OptionSheet" ||
              n.props.label === "security.title",
          ),
        );
        assert.deepEqual(accountRoutes, []);
      }
    }
  },
);

componentTest("profile: a local name and phone save without any account writes", async () => {
  const tree = await openProfile({ signedIn: false });
  accountInput(tree, "personEdit.firstName.label").props.onChangeText("  ");
  assert.ok(texts(await saveAccount()).includes("onboarding.nameRequired"));
  assert.deepEqual(accountCalls, []);
  accountInput(renderAccount(), "personEdit.firstName.label").props.onChangeText("  Mina ");
  accountInput(renderAccount(), "personEdit.phone.label").props.onChangeText("12");
  assert.ok(texts(await saveAccount()).includes("personAdd.phone.invalid"));
  assert.deepEqual(accountCalls, []);
  accountInput(renderAccount(), "personEdit.phone.label").props.onChangeText("700000006");
  await saveAccount();
  assert.deepEqual(accountCalls, ["updateSelfProfile:Mina Karimi:+93700000006"]);
  assert.deepEqual(accountToasts, [["settings.saved", "success"]]);
  assert.deepEqual(accountRoutes, ["back"]);
});

componentTest(
  "profile: returning from Username refreshes the handle and preserves unsaved details",
  async () => {
    const tree = await openProfile({ me: accountMeOf(["email"]) });
    accountInput(tree, "personEdit.firstName.label").props.onChangeText("Amina");
    accountInput(renderAccount(), "personEdit.phone.label").props.onChangeText("700000009");
    renderAccount()
      .find((node) => node.props.label === "account.signin.username")!
      .props.onPress();
    accountMe = { ...accountMeOf(["email"]), nameExplicit: true, username: "amina" };
    returnToPage();
    await settle();
    const returned = renderAccount();
    assert.equal(accountInput(returned, "personEdit.firstName.label").props.value, "Amina");
    assert.equal(accountInput(returned, "personEdit.phone.label").props.value, "700000009");
    assert.equal(
      returned.find((node) => node.props.label === "account.signin.username")?.props.hint,
      "@amina",
    );
    assert.deepEqual(accountCalls, [], "Opening Username must not save the rest of the form");
  },
);

componentTest("profile: only the last visit's read counts, and only for this account", async () => {
  await openProfile({ me: accountMeOf(["email"]) });
  const slow = deferred<Record<string, unknown>>();
  accountReadHook = () => slow.promise;
  returnToPage();
  await settle();
  accountReadHook = null;
  accountMe = { ...accountMeOf(["email"]), username: "new_handle" };
  returnToPage();
  await settle();
  slow.resolve({ ...accountMeOf(["email"]), username: "old_handle" });
  await settle();
  let tree = renderAccount();
  assert.ok(tree.some((node) => node.props.hint === "@new_handle"));

  // Another account signed in above this form. Its details don't belong here.
  accountBinding = { accountId: "account-b", jwt: "jwt.b", bindingVersion: 1 };
  accountMe = { ...accountMeOf(["email"]), name: "Other Person", nameExplicit: true };
  returnToPage();
  await settle();
  tree = renderAccount();
  assert.equal(accountInput(tree, "personEdit.firstName.label").props.value, "Ahmad");
  assert.equal(idRow(tree) ?? discoverySwitch(tree), undefined);
  assert.equal(accountReads, 3, "the other account is not even asked for");
});

componentTest("profile: an email session on a Google account saves a phone change", async () => {
  let tree = await openProfile({ me: accountMeOf(["google", "email"]) });
  accountInput(tree, "personEdit.phone.label").props.onChangeText("700000002");
  tree = await saveAccount();
  assert.equal(nameErrorShown(tree), false, "no name error");
  assert.deepEqual(accountCalls, [
    "updateSelfProfile:Ahmad Karimi:+93700000002",
    "updateAccountPhone:+93700000002",
  ]);
  assert.deepEqual(accountToasts, [["settings.saved", "success"]]);
  assert.deepEqual(accountRoutes, ["back"], "and back");
  // The Kaata name can change independently of the linked Google identity.
  tree = await openProfile({ me: accountMeOf(["google", "email"]) });
  accountInput(tree, "personEdit.firstName.label").props.onChangeText("A");
  tree = await saveAccount();
  assert.equal(nameErrorShown(tree), false);
  assert.ok(accountCalls.includes("saveAccountDisplayName:A Karimi"), "explicit provider rename");
  assert.deepEqual(accountRoutes, ["back"]);
});

componentTest(
  "profile: an email account's name follows the rule and is sent when it changed",
  async () => {
    // Unchanged: nothing is sent.
    let tree = await openProfile({ me: accountMeOf(["email"]) });
    accountInput(tree, "personEdit.phone.label").props.onChangeText("700000003");
    await saveAccount();
    assert.ok(!accountCalls.some((c) => c.includes("DisplayName")), "the name did not change");
    // Too short: the rule, nothing saved.
    tree = await openProfile({ me: accountMeOf(["email"]) });
    accountInput(tree, "personEdit.firstName.label").props.onChangeText("A");
    accountInput(renderAccount(), "personEdit.lastName.label").props.onChangeText("");
    tree = await saveAccount();
    assert.ok(nameErrorShown(tree));
    assert.equal(accountCalls.length, 0, "nothing saved");
    // Changed and valid, refused by the server: the refusal instead of "Saved".
    tree = await openProfile({ me: accountMeOf(["email"]) });
    accountInput(tree, "personEdit.firstName.label").props.onChangeText("Mahmood");
    saveNameAnswer = new auth.EmailAuthError("invalid_name", 400);
    tree = await saveAccount();
    assert.ok(accountCalls.includes("saveAccountDisplayName:Mahmood Karimi"));
    assert.ok(nameErrorShown(tree));
    assert.equal(accountToasts.length, 0, 'no "Saved"');
    assert.equal(accountRoutes.length, 0, "stays");
    // Account unknown (offline): the email session decides.
    const warn = console.warn;
    console.warn = () => {};
    try {
      tree = await openProfile({ me: null });
    } finally {
      console.warn = warn;
    }
    accountInput(tree, "personEdit.firstName.label").props.onChangeText("Z");
    accountInput(renderAccount(), "personEdit.lastName.label").props.onChangeText("");
    tree = await saveAccount();
    assert.ok(nameErrorShown(tree));
  },
);

componentTest("profile: opens with the name error when the phone's name was unusable", async () => {
  let tree = await openProfile({ me: accountMeOf(["email"]), nameState: "invalid" });
  assert.ok(nameErrorShown(tree), "shown on open");
  accountInput(tree, "personEdit.firstName.label").props.onChangeText("Mo");
  tree = renderAccount();
  assert.equal(nameErrorShown(tree), false, "typing clears it");
  await saveAccount();
  assert.ok(accountCalls.includes("saveAccountDisplayName:Mo Karimi"), "the fix is sent");
  assert.deepEqual(accountRoutes, ["back"]);
  // Still owed and unchanged: sent anyway, to settle it.
  tree = await openProfile({ me: accountMeOf(["email"]), nameState: "owed" });
  await saveAccount();
  assert.ok(accountCalls.includes("saveAccountDisplayName:Ahmad Karimi"));
});

componentTest(
  "profile: fresh cloud names prefill, provider rename rules apply, unchanged long names permit phone edits",
  async () => {
    let tree = await openProfile({
      me: { ...accountMeOf(["google"]), name: "Current Cloud Name", nameExplicit: true },
    });
    assert.equal(accountInput(tree, "personEdit.firstName.label").props.value, "Current");
    assert.equal(accountInput(tree, "personEdit.lastName.label").props.value, "Cloud Name");
    accountInput(tree, "personEdit.firstName.label").props.onChangeText("A");
    accountInput(renderAccount(), "personEdit.lastName.label").props.onChangeText("");
    tree = await saveAccount();
    assert.ok(nameErrorShown(tree));
    assert.equal(accountCalls.length, 0, "invalid provider rename never writes locally");
    const longName = "Provider " + "Surname".repeat(9);
    tree = await openProfile({
      me: { ...accountMeOf(["google"]), name: longName },
    });
    accountInput(tree, "personEdit.phone.label").props.onChangeText("700000004");
    await saveAccount();
    assert.ok(!accountCalls.some((call) => call.startsWith("saveAccountDisplayName")));
    assert.deepEqual(accountToasts, [["settings.saved", "success"]]);
    tree = await openProfile({
      me: { ...accountMeOf(["google"]), name: "Old Cloud" },
      nameState: "owed",
    });
    assert.equal(
      accountInput(tree, "personEdit.firstName.label").props.value,
      "Ahmad",
      "queued local edit survives fresh cloud read",
    );
  },
);

componentTest(
  "profile: a Google/Apple profile name never replaces the name chosen in Kaata",
  async () => {
    // The server's name for a provider account without a Kaata display name is
    // the Google/Apple profile name. It used to fill the form, and a phone-only
    // save then wrote it over the name the user picked in Kaata.
    const tree = await openProfile({
      me: { ...accountMeOf(["google"]), name: "Google Profile Name", nameExplicit: false },
    });
    assert.equal(accountInput(tree, "personEdit.firstName.label").props.value, "Ahmad");
    assert.equal(accountInput(tree, "personEdit.lastName.label").props.value, "Karimi");
    accountInput(tree, "personEdit.phone.label").props.onChangeText("700000005");
    await saveAccount();
    assert.ok(accountCalls.includes("updateSelfProfile:Ahmad Karimi:+93700000005"));
    assert.ok(
      !accountCalls.some((call) => call.includes("Google Profile Name")),
      "the provider name is never written locally or sent",
    );
  },
);

componentTest(
  "profile: save retains its starting account and late cloud reads cannot repaint a different session",
  async () => {
    let tree = await openProfile({ me: accountMeOf(["google"]) });
    const intended = { ...accountBinding };
    accountInput(tree, "personEdit.firstName.label").props.onChangeText("Chosen");
    accountWriteHook = () => {
      accountBinding = { bindingVersion: 1, accountId: "account-b", jwt: "jwt.b" };
    };
    await saveAccount();
    assert.deepEqual(savedNameBinding, intended, "capture precedes the async local save");
    assert.equal(accountToasts.length, 0, "a session change does not claim Saved");
    assert.equal(accountRoutes.length, 0);

    tree = await openProfile({ me: accountMeOf(["google"]) });
    const starting = { ...accountBinding };
    let guardCompletions = 0;
    accountGuardCompletionHook = () => {
      if (++guardCompletions === 2)
        accountBinding = { bindingVersion: 1, accountId: "account-b", jwt: "jwt.b" };
    };
    accountInput(tree, "personEdit.phone.label").props.onChangeText("700000008");
    await saveAccount();
    assert.deepEqual(
      accountSuccessBindings,
      [starting],
      "success executes while the starting session is guarded",
    );

    tree = await openProfile({ me: accountMeOf(["google"]) });
    accountInput(tree, "personEdit.phone.label").props.onChangeText("700000009");
    accountWriteHook = () => {
      accountBinding = { bindingVersion: 1, accountId: "account-b", jwt: "jwt.b" };
    };
    const warn = console.warn;
    console.warn = () => {};
    try {
      await saveAccount();
    } finally {
      console.warn = warn;
    }
    assert.equal(accountToasts.length, 0, "phone-only save also checks before claiming Saved");
    assert.equal(accountRoutes.length, 0);

    // Re-focus begins a fresh server read, and an account switch happens while
    // that read waits. The old name must never be applied to the current form.
    await openProfile({ me: accountMeOf(["google"]) });
    let resolve!: (account: Record<string, unknown>) => void;
    accountReadHook = () =>
      new Promise((done) => {
        resolve = done;
      });
    returnToPage();
    await settle();
    accountBinding = { bindingVersion: 2, accountId: "account-b", jwt: "jwt.b" };
    resolve({ ...accountMeOf(["google"]), name: "Wrong Account Name" });
    await settle();
    tree = renderAccount();
    assert.equal(
      accountInput(tree, "personEdit.firstName.label").props.value,
      "Ahmad",
      "late read cannot overwrite the current form",
    );
    accountReadHook = null;
  },
);

// --- the sign-in screen (app/onboarding/auth.tsx) ------------------------------------

const screenHooks = hookStore();
let backHandlers: Array<() => boolean> = [];
let screenPending: unknown = null;
let screenRoutes: unknown[] = [];
const screenMeta = new Map<string, string>();
let screenWrites: [string, string][] = [];
let platform = "android";
let screenFocused = true;
let screenGoogleAvailable = true;
let screenAppleAvailable = true;
let screenProviderCalls: string[] = [];
let screenReports: unknown[] = [];
// What Google or Apple's sign-in answers instead of asking about the account.
let screenFailure: unknown = null;
// This check runs after sign-out. Only the database, no session or account, is available.
const switchPhone = new Database(":memory:");
let delaySwitchRead: Promise<void> | undefined;
const localWork = load<typeof import("../account-deletion-backup")>("../account-deletion-backup", {
  "./events": require("../events"),
  "./cash-book-store": { unansweredCash },
  "./db-tx": {
    getDb: async () => ({
      getAllAsync: async (sql: string) => {
        await delaySwitchRead;
        return switchPhone.prepare(sql).all();
      },
    }),
  },
});
const screen = load<{
  AuthScreen: (props: {
    redirected?: boolean;
    initialMode?: "providers" | "email";
    emailRoute?: boolean;
    providerReady?: boolean;
  }) => unknown;
}>("../../app/onboarding/auth", {
  "react/jsx-runtime": jsxRuntime,
  react: screenHooks.react,
  "react-native": {
    View: "View",
    Text: "Text",
    Pressable: "Pressable",
    ActivityIndicator: "Spinner",
    BackHandler: {
      addEventListener: (_event: string, handler: () => boolean) => {
        backHandlers.push(handler);
        return { remove: () => (backHandlers = backHandlers.filter((h) => h !== handler)) };
      },
    },
    Keyboard: { dismiss: () => {} },
    KeyboardAvoidingView: "KeyboardAvoidingView",
    ScrollView: "ScrollView",
    get Platform() {
      return { OS: platform, select: (x: Record<string, unknown>) => x[platform] };
    },
    StyleSheet: { create: (x: unknown) => x, hairlineWidth: 1 },
  },
  "../../components/Onboarding": onboardingMock,
  "react-native-safe-area-context": { SafeAreaView: "Safe" },
  "@expo/vector-icons": { Ionicons: "Icon" },
  "expo-constants": { __esModule: true, default: { executionEnvironment: "standalone" } },
  "expo-router": {
    Stack: { Screen: "StackScreen" },
    useIsFocused: () => screenFocused,
    useFocusEffect: (effect: () => void) =>
      screenHooks.react.useEffect(
        () => (screenFocused ? effect() : undefined),
        [effect, screenFocused],
      ),
    useRouter: () => ({
      push: (r: unknown) => screenRoutes.push({ push: r }),
      replace: (r: unknown) => screenRoutes.push(r),
      dismissTo: (r: unknown) => screenRoutes.push({ dismissTo: r }),
      back: () => screenRoutes.push("back"),
      canGoBack: () => true,
    }),
  },
  "../../components/EmailAuthFlow": { EmailAuthFlow: "EmailAuthFlow" },
  "../../components/SecondStep": { SecondStep: "SecondStep" },
  "../../components/RestoreProgress": {
    RestoreProgress: "RestoreProgress",
    restoreProgressLabel: () => "progress",
  },
  "../../components/Toast": { useToast: () => ({ push: () => {} }) },
  "../../lib/use-onboarding-keyboard-scroll": {
    useOnboardingKeyboardScroll: () => ({
      scrollProps: {},
      focusInput: () => {},
      blurInput: () => {},
    }),
  },
  "../../components/GoogleGIcon": { GoogleGIcon: "Google" },
  "../../components/NinjaIcon": { NinjaIcon: "Ninja" },
  "../../components/ConfirmDialog": { ConfirmDialog: "Dialog" },
  "../../lib/account-deletion-backup": localWork,
  "../../lib/sign-in-destination": require("../sign-in-destination"),
  "../../lib/recovery": { recoverAllVaults: async () => ({ recovered: [], failed: [] }) },
  "../../lib/account-rules": keyRules,
  "../../lib/sync/reconcile": { reconcileVaultRegistrations: async () => {} },
  "../../lib/auth": {
    isGoogleSignInAvailable: () => screenGoogleAvailable,
    isAppleSignInAvailable: () => screenAppleAvailable,
    refreshAppleSignInAvailability: async () => screenAppleAvailable,
    isCancellation: auth.isCancellation,
    SignInFailedError: auth.SignInFailedError,
    InstallRetiredError: auth.InstallRetiredError,
    SecondStepError: auth.SecondStepError,
    readEmailFlowPending: async () => screenPending,
    // The server asks "different account?"; the screen's dialog answers.
    signInWithGoogle: async (prompt: (args: PromptArgs) => Promise<string>) => {
      screenProviderCalls.push("google");
      if (screenFailure) throw screenFailure;
      const choice = await prompt({ cachedEmail: "old@example.com", newEmail: "new@example.com" });
      if (choice === "cancel") throw new auth.SignInCancelledByUserError();
      return { email: "new@example.com" };
    },
    signInWithApple: async () => {
      screenProviderCalls.push("apple");
      if (screenFailure) throw screenFailure;
      return {};
    },
    resetRetiredInstall: async () => {},
  },
  "../../lib/crash-report": {
    queueCrashReport: async (report: unknown) => {
      screenReports.push(report);
    },
  },
  "../../lib/colors": { colors: {} },
  "../../lib/primary-theme": { usePrimary: () => standardPrimary },
  "../../lib/db": {
    getAppMeta: async (key: string) => screenMeta.get(key) ?? null,
    setAppMeta: async (key: string, value: string) => {
      screenWrites.push([key, value]);
      screenMeta.set(key, value);
    },
    getLocalSelf: async () => null,
  },
  "../../lib/db-tx": { getActiveVaultIdSyncMaybe: () => null, setActiveVaultId: async () => {} },
  "../../lib/currency": { applyVaultCurrency: async () => {} },
  "../../lib/direction": {
    ltrIsolate: (value: string) => `<${value}>`,
    bidiIsolate: (value: string) => `[${value}]`,
    rowDir: () => ({}),
    textDir: () => ({}),
    trackingSafe: () => ({}),
    useIsRTL: () => false,
  },
  "../../lib/fonts": { fonts: {}, sansLineHeight: (_size: number, tight: number) => tight },
  "../../lib/i18n": { t: keyT },
  "../../lib/tokens": { icon: {}, radius: {}, TOUCH_MIN: 44, typography: {} },
});

let screenProps: {
  redirected?: boolean;
  initialMode?: "providers" | "email";
  emailRoute?: boolean;
  providerReady?: boolean;
} = {};
const renderScreen = () => screenHooks.render(() => screen.AuthScreen(screenProps));

function mountScreen(props: typeof screenProps = {}, pending: unknown = null): Node[] {
  screenHooks.reset();
  backHandlers = [];
  screenRoutes = [];
  screenProviderCalls = [];
  screenReports = [];
  screenMeta.clear();
  screenWrites = [];
  screenPending = pending;
  screenProps = props;
  return renderScreen();
}

const flowIn = (tree: Node[]) => tree.find((n) => n.type === "EmailAuthFlow");
const mountEmailScreen = async (props: typeof screenProps = {}, pending: unknown = null) => {
  mountScreen({ ...props, emailRoute: true }, pending);
  await settle();
  return renderScreen();
};

componentTest("screen: Continue with email under the two cards, on both platforms", async () => {
  for (const os of ["android", "ios"]) {
    platform = os;
    let tree = mountScreen();
    const pressables = tree
      .filter((n) => n.type === "Pressable")
      .map((n) => n.props.accessibilityLabel);
    const email = pressables.indexOf("onboardingMode.email.title");
    assert.ok(email >= 0, `${os}: offered`);
    assert.ok(email > pressables.indexOf("onboardingMode.google.title"), `${os}: under Google`);
    assert.ok(email > pressables.indexOf("onboardingMode.apple.title"), `${os}: under Apple`);
    await control(tree, "onboardingMode.email.title")?.props.onPress();
    assert.deepEqual(
      screenRoutes,
      [{ push: { pathname: "/auth/email", params: { redirected: "0" } } }],
      "the provider choices stay beneath a native email screen",
    );
    tree = await mountEmailScreen();
    tree = renderScreen();
    const flow = flowIn(tree);
    assert.ok(flow, `${os}: the email flow`);
    assert.equal(flow.props.entry, "signup", "onboarding opens on sign-up");
    const scroll = tree.find((n) => n.type === "ScrollView");
    assert.ok(
      nodes(scroll?.props.children).some((n) => n.type === "EmailAuthFlow"),
      "inside the ScrollView",
    );
    assert.equal(control(tree, "onboardingMode.google.title"), undefined, "the cards make way");
  }
  platform = "android";
  // Legacy /sign-in?mode=email preserves the selector before opening the form.
  mountScreen({ redirected: true, initialMode: "email" });
  assert.deepEqual(screenRoutes, [
    { push: { pathname: "/auth/email", params: { redirected: "1" } } },
  ]);
  const tree = await mountEmailScreen({ redirected: true });
  assert.equal(flowIn(tree)?.props.entry, "signin");
  assert.equal(tree.find((n) => n.type === "StackScreen")?.props.options.gestureEnabled, true);
});

componentTest("screen: email loads when the pending-code read finishes before focus", async () => {
  const pending = { purpose: "signup", email: "ahmad@example.com", sentAt: 1, accountId: null };
  screenFocused = false;
  try {
    const loading = mountScreen({ redirected: true, emailRoute: true }, pending);
    assert.ok(loading.some((node) => node.type === "Spinner"));
    await settle();
    screenFocused = true;
    const tree = renderScreen();
    assert.deepEqual(flowIn(tree)?.props.resume, pending);
    assert.ok(!tree.some((node) => node.type === "Spinner"));
  } finally {
    screenFocused = true;
  }
});

componentTest(
  "screen: reset shortcuts share provider availability, busy guards, and sign-in outcome",
  async () => {
    const googleLabel = "onboardingMode.google.title";
    const appleLabel = "onboardingMode.apple.title";
    const pending = { purpose: "reset", email: "a@example.com", sentAt: Date.now() };
    const shortcuts = (tree: Node[]) => nodes(flowIn(tree)?.props.recoveryProviders);
    try {
      screenGoogleAvailable = false;
      screenAppleAvailable = false;
      assert.deepEqual(shortcuts(await mountEmailScreen({}, pending)), []);
      screenAppleAvailable = true;
      let tree = await mountEmailScreen({}, pending);
      assert.equal(control(shortcuts(tree), googleLabel), undefined);
      assert.ok(control(shortcuts(tree), appleLabel));

      screenGoogleAvailable = true;
      tree = await mountEmailScreen({}, pending);
      const signingIn = control(shortcuts(tree), googleLabel)!.props.onPress();
      tree = renderScreen();
      const appleWhileBusy = control(shortcuts(tree), appleLabel)!;
      assert.equal(appleWhileBusy.props.disabled, true);
      assert.equal(control(shortcuts(tree), googleLabel)?.props.accessibilityState.busy, true);
      await appleWhileBusy.props.onPress();
      assert.deepEqual(screenProviderCalls, ["google"], "a second provider cannot start");
      tree.find((node) => node.type === "Dialog" && node.props.visible)!.props.onCancel();
      await signingIn;
      assert.deepEqual(screenRoutes, [], "cancelling returns to the same reset screen");

      const apple = control(shortcuts(renderScreen()), appleLabel)!;
      screenFocused = false;
      renderScreen();
      await apple.props.onPress();
      assert.deepEqual(screenProviderCalls, ["google"], "a departed screen cannot start sign-in");
      screenFocused = true;
      tree = renderScreen();
      await control(shortcuts(tree), appleLabel)!.props.onPress();
      assert.deepEqual(screenProviderCalls, ["google", "apple"]);
      assert.deepEqual(screenRoutes, [{ dismissTo: "/onboarding/auth" }, "/onboarding/restore"]);
    } finally {
      screenGoogleAvailable = true;
      screenAppleAvailable = true;
      screenFocused = true;
    }
  },
);

componentTest("screen: Back, hardware or on-screen, walks the flow, then out of it", async () => {
  let tree = await mountEmailScreen({ redirected: true });
  let steps = 1;
  flowIn(tree)!.props.backRef.current = () => steps-- > 0;
  flowIn(tree)!.props.onCanStepBackChange(true);
  tree = renderScreen();
  assert.equal(
    tree.find((n) => n.type === "StackScreen")?.props.options.gestureEnabled,
    false,
    "a native swipe cannot bypass code cancellation or the form's intermediate steps",
  );
  assert.equal(backHandlers.length, 1, "hardware back is taken in email mode");
  assert.equal(backHandlers[0](), true);
  flowIn(tree)!.props.onCanStepBackChange(false);
  tree = renderScreen();
  assert.ok(flowIn(tree), "one step back inside the flow");
  assert.equal(
    tree.find((n) => n.type === "StackScreen")?.props.options.gestureEnabled,
    true,
    "the first form can swipe back to its selector again",
  );
  await control(tree, "common.back")?.props.onPress();
  assert.deepEqual(screenRoutes, [{ dismissTo: "/sign-in" }], "return to the selector route");
  tree = mountScreen({ redirected: true });
  assert.equal(flowIn(tree), undefined, "the selector shows its cards");
  assert.ok(control(tree, "onboardingMode.google.title"));
  assert.equal(backHandlers.length, 0, "and Back belongs to the router again");
  assert.deepEqual(screenRoutes, []);
});

componentTest(
  "screen: onboarding provider Back returns to calendar without losing account or invitation context",
  async () => {
    for (const hardware of [false, true]) {
      const tree = mountScreen();
      for (const [key, value] of [
        ["account_id", "existing-account"],
        ["pending_tab_token", "tab-intent"],
        ["pending_invite_token", "invite-intent"],
        ["onboarding_pending_name", "Kept Name"],
      ])
        screenMeta.set(key, value);
      const before = new Map(screenMeta);
      assert.equal(backHandlers.length, 1);
      if (hardware) {
        assert.equal(backHandlers[0](), true);
        assert.equal(backHandlers[0](), true);
      } else {
        control(tree, "common.back")!.props.onPress();
        control(tree, "common.back")!.props.onPress();
      }
      await settle();
      assert.deepEqual(
        screenRoutes,
        ["/onboarding/calendar"],
        "a repeated Back cannot queue a second navigation",
      );
      assert.deepEqual(screenWrites, [["onboarding_step", "calendar"]]);
      for (const [key, value] of before) assert.equal(screenMeta.get(key), value);
    }
    const settings = mountScreen({ redirected: true });
    control(settings, "common.back")!.props.onPress();
    assert.deepEqual(
      screenRoutes,
      ["back"],
      "settings sign-in Back keeps its original destination",
    );
    assert.deepEqual(screenWrites, []);

    const busy = mountScreen();
    const request = control(busy, "onboardingMode.google.title")!.props.onPress();
    assert.equal(backHandlers[0](), true);
    await settle();
    assert.deepEqual(screenWrites, [], "provider handshake blocks calendar Back");
    assert.deepEqual(screenRoutes, []);
    renderScreen()
      .find((node) => node.type === "Dialog" && node.props.visible)!
      .props.onCancel();
    await request;
  },
);

componentTest(
  "screen: a pending sign-up or reset code reopens the flow; a setup code does not",
  async () => {
    const pending = { purpose: "signup", email: "a@example.com", sentAt: Date.now() };
    mountScreen({}, pending);
    await settle();
    assert.deepEqual(
      screenRoutes,
      [{ push: { pathname: "/auth/email", params: { redirected: "0" } } }],
      "cold resume keeps the selector beneath the code form",
    );
    let loading = mountScreen({ emailRoute: true }, pending);
    assert.equal(flowIn(loading), undefined, "read the pending step before mounting fresh fields");
    assert.equal(
      loading.find((n) => n.type === "StackScreen")?.props.options.gestureEnabled,
      false,
      "a cold code resume never permits a first-frame native pop",
    );
    await settle();
    let tree = renderScreen();
    assert.deepEqual(flowIn(tree)?.props.resume, pending);
    mountScreen({}, { purpose: "setup", email: "a@example.com", sentAt: Date.now() });
    await settle();
    tree = renderScreen();
    assert.equal(flowIn(tree), undefined, "Account settings' code is not this screen's");
  },
);

componentTest("screen: the flow runs through the screen's gate and outcome", async () => {
  let tree = await mountEmailScreen();
  let flow = flowIn(tree)!;
  let release!: () => void;
  const running = flow.props.run(() => new Promise<void>((done) => (release = done)));
  tree = renderScreen();
  assert.equal(flowIn(tree)?.props.busy, true, "one sign-in at a time");
  assert.equal(
    tree.find((n) => n.type === "StackScreen")?.props.options.gestureEnabled,
    false,
    "native swipe cannot leave during authentication",
  );
  release();
  await running;
  tree = renderScreen();
  flow = flowIn(tree)!;
  assert.equal(flow.props.busy, false);
  // A failure the flow cannot word is the screen's coded copy, on the form
  // (and reported, as every sign-in failure is; quiet here).
  const warn = console.warn;
  console.warn = () => {};
  try {
    flow.props.onFailure(new auth.SignInFailedError("server", "down", "503"));
  } finally {
    console.warn = warn;
  }
  tree = renderScreen();
  const notice = nodes(flowIn(tree)?.props.notice);
  assert.ok(notice.some((n) => textOf(n) === "onboardingMode.signInFailed (server 503)"));
  console.warn = () => {};
  try {
    for (const detail of ["tls", "tls trust_anchor", "tls expired", "tls hostname"]) {
      flowIn(tree)?.props.onFailure(new auth.SignInFailedError("network", "TLS failed", detail));
      tree = renderScreen();
      assert.ok(
        nodes(flowIn(tree)?.props.notice).some((n) => textOf(n) === "auth.error.secureConnection"),
      );
    }
  } finally {
    console.warn = warn;
  }
  tree = renderScreen();
  assert.ok(
    nodes(flowIn(tree)?.props.notice).some((n) => textOf(n) === "auth.error.secureConnection"),
  );
  console.warn = () => {};
  try {
    for (const [failure, expected] of [
      [new auth.SignInFailedError("network", "failed", "dns"), "auth.error.networkConnection"],
      [new auth.SignInFailedError("network", "failed", "dns private_dns"), "auth.error.privateDns"],
      [new auth.SignInFailedError("network", "failed", "dns vpn"), "auth.error.vpnConnection"],
      [
        new auth.SignInFailedError("network", "failed", "dns network_policy"),
        "auth.error.networkAccess",
      ],
      [
        new auth.SignInFailedError("google_network", "Google failed", "7"),
        "auth.error.googleNetwork",
      ],
    ] as const) {
      flowIn(tree)?.props.onFailure(failure);
      tree = renderScreen();
      assert.ok(nodes(flowIn(tree)?.props.notice).some((n) => textOf(n) === expected));
    }
  } finally {
    console.warn = warn;
  }
  flowIn(tree)?.props.onFailure(
    new auth.SignInFailedError("server", "disabled", "apple_unavailable"),
  );
  tree = renderScreen();
  assert.ok(
    nodes(flowIn(tree)?.props.notice).some((n) => textOf(n) === "auth.error.appleUnavailable"),
  );
  // A retired install offers its reset there too.
  flowIn(tree)?.props.onFailure(new auth.InstallRetiredError());
  tree = renderScreen();
  assert.ok(
    nodes(flowIn(tree)?.props.notice).some(
      (n) => n.props.accessibilityLabel === "account.retired.reset",
    ),
  );
  // Success goes where every sign-in goes.
  await flowIn(tree)?.props.onSignedIn({ email: "a@example.com" });
  assert.deepEqual(
    screenRoutes,
    [{ dismissTo: "/onboarding/auth" }, "/onboarding/restore"],
    "success replaces the provider selector too, preserving the original history",
  );
});

componentTest("screen: the different-account question names both accounts, isolated", async () => {
  let tree = mountScreen({}, null);
  const signingIn = control(tree, "onboardingMode.google.title")?.props.onPress();
  await settle();
  tree = renderScreen();
  const dialog = tree.find(
    (n) => n.type === "Dialog" && n.props.title === "account.differentAccount.title",
  );
  assert.equal(dialog?.props.visible, true);
  assert.equal(
    dialog?.props.description,
    `account.differentAccount.body {"oldEmail":"<old@example.com>","newEmail":"<new@example.com>"}`,
  );
  dialog?.props.onCancel();
  await signingIn;
  tree = renderScreen();
  assert.equal(screenRoutes.length, 0, "cancelled: nowhere");
  await control(tree, "onboardingMode.email.title")?.props.onPress();
  tree = await mountEmailScreen();
  assert.equal(
    typeof flowIn(tree)?.props.promptDifferentAccount,
    "function",
    "email asks the same",
  );
});

componentTest("screen: starting fresh protects unsent work even after sign-out", async () => {
  switchPhone.exec(`
    CREATE TABLE vaults(id, name, registered_with_server_at);
    INSERT INTO vaults VALUES ('a','Shop',1), ('b','دوکان',1), ('c','Store',NULL);
    CREATE TABLE event_log(vault_id,target_id,event_type,server_acked_at,rejected_at);
    CREATE TABLE book_transactions(vault_id,account_id,id,pending,problem);
    CREATE TABLE book_inventory(vault_id,account_id,id,kind,pending,problem);
    CREATE TABLE book_cashbook(vault_id,account_id,id,kind,pending,problem);
    CREATE TABLE hawala_outbox(vault_id,account_id,id,input,status);
    CREATE TABLE tab_links(tab_id,vault_id);
    CREATE TABLE tab_entries(tab_id,id,status,local_pending,local_action_pending);
    CREATE TABLE tab_outbox(id,tab_id);
    CREATE TABLE tab_failed_ops(id,tab_id);
    CREATE TABLE customer_credit_limits(vault_id,relationship_id,sync_pending);
    CREATE TABLE credit_alert_policies(vault_id,relationship_id,sync_pending);
    CREATE TABLE customer_credit_limit_notifications(vault_id,relationship_id,sync_pending);
  `);
  const ask = async () => {
    const flow = flowIn(await mountEmailScreen())!;
    const answer: Promise<string> = flow.props.promptDifferentAccount({
      cachedEmail: null, newEmail: null,
    });
    const dialog = () => renderScreen().find((n) => n.type === "Dialog" && n.props.visible)?.props;
    const first = dialog()!;
    assert.equal(first.confirmLabel, "account.differentAccount.keep");
    assert.equal(first.tertiaryDestructive, true);
    return { answer, dialog, first };
  };
  const warn = async () => {
    const request = await ask();
    await request.first.onTertiary();
    await settle();
    const warning = request.dialog();
    assert.ok(warning, "The switch must still be waiting for a second answer");
    assert.equal(warning.confirmLabel, "account.differentAccount.back");
    assert.equal(warning.tertiaryDestructive, true);
    assert.ok(warning.scrollable && request.first.scrollable, "New text rearms the guard");
    return { ...request, warning };
  };
  // Neither a technical event nor a confirmed sale needs a second question.
  switchPhone.exec(`
    INSERT INTO event_log VALUES ('a','device','account_bound',NULL,NULL), ('a','old','entry_created',1,NULL);
    INSERT INTO book_transactions VALUES ('a','signed-out','old',NULL,NULL);
  `);
  const clean = await ask();
  await clean.first.onTertiary();
  assert.equal(await clean.answer, "wipe");
  switchPhone.exec("INSERT INTO book_transactions VALUES ('a','signed-out','cash-sale','{}',NULL)");
  const sale = await warn();
  assert.match(sale.warning.description, /<1>/);
  assert.match(sale.warning.description, /\[Shop\]/);
  sale.warning.onConfirm();
  const again = sale.dialog()!;
  assert.equal(again.title, sale.first.title);
  sale.warning.onTertiary(); // a stale tap after going back cannot erase the sale
  again.onConfirm();
  assert.equal(await sale.answer, "keep");
  const cancelled = await warn();
  cancelled.warning.onCancel();
  assert.equal(await cancelled.answer, "cancel");
  assert.deepEqual(switchPhone.prepare("SELECT pending FROM book_transactions WHERE id='cash-sale'").get(),
    { pending: "{}" });
  switchPhone.exec(`
    DELETE FROM book_transactions;
    INSERT INTO event_log VALUES ('b','one','entry_created',NULL,1);
  `);
  const refused = await warn();
  assert.match(refused.warning.description, /<1>/);
  assert.match(refused.warning.description, /\[دوکان\]/);
  refused.warning.onCancel();
  assert.equal(await refused.answer, "cancel");
  switchPhone.exec(`
    INSERT INTO book_transactions VALUES ('a','signed-out','cash-sale','{}','blocked');
    INSERT INTO event_log VALUES ('b','one','entry_amended',NULL,NULL);
  `);
  const pair = await warn();
  assert.match(pair.warning.description, /<2>/);
  assert.match(pair.warning.description, /\[Shop\].*\[دوکان\]/);
  pair.warning.onCancel();
  assert.equal(await pair.answer, "cancel");
  switchPhone.exec(`
    INSERT INTO event_log VALUES ('c','two','entry_created',1,NULL);
    INSERT INTO book_inventory VALUES ('c','','p','product','{}','conflict');
    INSERT INTO book_cashbook VALUES ('a','','m','private','{}',NULL);
    INSERT INTO hawala_outbox VALUES ('a','','h','{}','refused');
    INSERT INTO tab_links VALUES ('t','b');
    INSERT INTO tab_outbox VALUES ('out','t');
    INSERT INTO tab_failed_ops VALUES ('failed','t');
    INSERT INTO customer_credit_limits VALUES ('a','one',1);
    INSERT INTO credit_alert_policies VALUES ('b','two',1);
    INSERT INTO customer_credit_limit_notifications VALUES ('c','three',1);
  `);
  const all = await warn();
  assert.match(all.warning.description, /<11>/);
  assert.match(all.warning.description, /\[Shop\].*<2>/);
  all.warning.onTertiary();
  assert.equal(await all.answer, "wipe");

  const slow = deferred<void>();
  delaySwitchRead = slow.promise;
  const pending = await ask();
  const read = pending.first.onTertiary();
  pending.first.onCancel();
  slow.resolve();
  await read;
  delaySwitchRead = undefined;
  assert.equal(await pending.answer, "cancel");
  assert.equal(pending.dialog(), undefined, "A late read cannot reopen the question");

  switchPhone.exec("DROP TABLE book_cashbook");
  const unknown = await warn();
  assert.match(unknown.warning.description, /account.differentAccount.unchecked/);
  assert.doesNotMatch(unknown.warning.description, /<[0-9]+>/);
  unknown.warning.onCancel();
  assert.equal(await unknown.answer, "cancel");
  switchPhone.close();
});

// --- the code after signing in (components/SecondStep.tsx), on that screen -----------

const stepHooks = hookStore();
const stepModule = load<typeof import("../../components/SecondStep")>(
  "../../components/SecondStep",
  {
    "react/jsx-runtime": jsxRuntime,
    react: stepHooks.react,
    "react-native": { StyleSheet: { create: (x: unknown) => x }, Text: "Text" },
    "../lib/account-rules": keyRules,
    "../lib/auth": auth,
    "../lib/colors": { colors: {} },
    "../lib/direction": { textDir: () => ({}), useIsRTL: () => false },
    "../lib/fonts": { fonts: {} },
    "../lib/i18n": { t: keyT },
    "../lib/tokens": { typography: {} },
    "./AuthenticatorCodeField": {
      ...load<Record<string, unknown>>("../../components/AuthenticatorCodeField", {
        "react/jsx-runtime": jsxRuntime,
        react: stepHooks.react,
        "react-native": { StyleSheet: { create: (x: unknown) => x } },
        "../lib/account-rules": keyRules,
        "../lib/colors": { colors: {} },
        "../lib/direction": {},
        "../lib/digits": digits,
        "../lib/fonts": { fonts: {} },
        "../lib/i18n": { t: keyT },
        "../lib/tokens": { typography: {} },
        "./FormField": {},
      }),
      AuthenticatorCodeField: "AuthenticatorCodeField",
    },
    "./Onboarding": onboardingMock,
  },
);

const stepIn = (tree: Node[]) => tree.find((n) => n.type === "SecondStep");
const renderStep = () => {
  const step = stepIn(renderScreen());
  assert.ok(step, "the second step is open");
  return stepHooks.render(() => stepModule.SecondStep(step.props as never));
};
const stepField = () => renderStep().find((n) => n.type === "AuthenticatorCodeField")!.props;
// The newest handler answers first, as on a phone.
const hardwareBack = () => [...backHandlers].reverse().some((handler) => handler());

type StepProvider = "google" | "apple" | "email";
async function openStep(
  provider: StepProvider,
  finish: (code: string) => Promise<unknown>,
  props: typeof screenProps = {},
  pending: unknown = null,
) {
  stepHooks.reset();
  const step = new auth.SecondStepError(finish as never);
  if (provider === "email") {
    const flow = flowIn(await mountEmailScreen(props, pending))!;
    await flow.props.run(async () => flow.props.onFailure(step));
    return;
  }
  screenFailure = step;
  try {
    await control(mountScreen(props), `onboardingMode.${provider}.title`)!.props.onPress();
  } finally {
    screenFailure = null;
  }
}

async function sendCode(value: string) {
  stepField().onChange({ value, recovery: false });
  stepField().onSubmit();
  await settle();
}

async function quietly(run: () => Promise<void>): Promise<unknown[][]> {
  const { warn } = console;
  const warnings: unknown[][] = [];
  console.warn = (...args: unknown[]) => void warnings.push(args);
  try {
    await run();
  } finally {
    console.warn = warn;
  }
  return warnings;
}

componentTest(
  "second step: it covers the choices or the email form, and Back uncovers them",
  async () => {
    const pending = { purpose: "reset", email: "a@example.com", sentAt: Date.now() };
    const warnings = await quietly(async () => {
      for (const redirected of [true, false]) {
        for (const provider of ["google", "apple", "email"] as const) {
          for (const hardware of [true, false]) {
            const where = `${provider}, ${redirected ? "/sign-in" : "onboarding"}`;
            const email = provider === "email";
            await openStep(provider, async () => ({}), { redirected }, email ? pending : null);
            let tree = renderScreen();
            // The same element in the same place: what was typed in it stays.
            const under = () =>
              tree.find((n) => n.type === "ScrollView")!.props.children.at(-1) as Node;
            assert.ok(stepIn(tree), where);
            assert.deepEqual(under().props.style, { display: "none" }, where);
            const form = flowIn(nodes(under()));
            assert.equal(!!form, email, where);
            const swipe = () => tree.find((n) => n.type === "StackScreen")?.props.options;
            // Onboarding's selector has no swipe to begin with (app/_layout.tsx).
            const swipes = email || redirected;
            if (swipes) assert.equal(swipe().gestureEnabled, false, where);
            let formBacks = 0;
            if (form) form.props.backRef.current = () => !!++formBacks;

            if (hardware) assert.equal(hardwareBack(), true);
            else control(tree, "common.back")!.props.onPress();
            await settle();
            tree = renderScreen();
            assert.equal(stepIn(tree), undefined, where);
            assert.equal(under().props.style, null, where);
            assert.equal(formBacks, 0, "the hidden form does not step back as well");
            if (email) {
              const back = flowIn(nodes(under()))!;
              assert.deepEqual(back.props.resume, pending, "the mailed code can be sent again");
            }
            // The reset form is a deeper step, which a swipe never leaves.
            if (swipes) assert.equal(swipe().gestureEnabled, !email, where);
            if (redirected && !email) assert.equal(backHandlers.length, 0, "Back is the router's");
            assert.ok(!tree.some((n) => n.props.accessibilityLiveRegion), "nothing went wrong");
            assert.deepEqual([screenWrites, screenRoutes, screenReports], [[], [], []], where);
          }
        }
      }
    });
    assert.deepEqual(warnings, [], "wanting a code is no failure");
  },
);

componentTest("second step: it stays open only while another try can help", async () => {
  let answer: unknown = null;
  const sent: string[] = [];
  const finish = async (code: string) => {
    sent.push(code);
    throw answer;
  };
  const refused = (reason: string, status: number, extra = {}) =>
    new auth.EmailAuthError(reason, status, extra);
  const failed = (...args: ConstructorParameters<typeof auth.SignInFailedError>) =>
    new auth.SignInFailedError(...args);
  const formError = () =>
    renderStep()
      .filter((n) => n.props.accessibilityLiveRegion)
      .map(textOf);

  const warnings = await quietly(async () => {
    await openStep("email", finish, { redirected: true });
    assert.equal(
      renderScreen().find((n) => n.type === "StackScreen")!.props.options.gestureEnabled,
      false,
      "a swipe would close the page, not the step",
    );
    await sendCode("123");
    assert.deepEqual(sent, [], "six digits, or nothing goes out");
    assert.equal(stepField().error, "security.firstCode");

    answer = refused("mfa_invalid_code", 403);
    await sendCode("111111");
    assert.deepEqual(sent, ["111111"]);
    assert.equal(stepField().error, "security.wrongCode");
    assert.equal(stepField().code.value, "", "the next code starts in an empty field");

    for (const [err, words] of [
      [
        refused("too_many_attempts", 429, { retryAfterS: 120 }),
        'auth.error.tooManyAttempts.wait {"time":"auth.wait.minutes {\\"n\\":2}"}',
      ],
      [refused("busy", 503), "auth.error.busy"],
      [failed("timeout", "slow"), "account.signin.network"],
      [failed("network", "gone"), "auth.error.networkConnection"],
      [failed("server", "down", "502"), "account.signin.error (server 502)"],
      [failed("server", "portal", "200-badbody"), "account.signin.error (server 200-badbody)"],
    ] as const) {
      answer = err;
      await sendCode("222222");
      assert.deepEqual(formError(), [words]);
      assert.equal(stepField().error, null);
      assert.equal(stepField().code.value, "222222", "the same code can go out again");
    }

    answer = new auth.SecondStepError(finish as never);
    await sendCode("333333");
    assert.equal(stepIn(renderScreen())!.props.step, answer, "the new step takes over");
    assert.deepEqual([stepField().code.value, stepField().error], ["", null]);
  });
  assert.deepEqual([warnings, screenReports], [[], []], "none of it is a fault");

  for (const [err, words] of [
    [failed("token_expired", "old"), "security.startAgain"],
    [refused("invalid_credentials", 401), "security.startAgain"],
    [failed("server", "bad token", "401"), "security.startAgain"],
    [refused("account_disabled", 403), "auth.error.accountDisabled"],
    [refused("account_deletion_expired", 403), "auth.error.accountDeletionExpired"],
    [new auth.InstallRetiredError(), "account.retired.body"],
    [new auth.SignInCancelledByUserError(), null],
  ] as const) {
    for (const provider of ["google", "apple", "email"] as const) {
      const logged = await quietly(async () => {
        await openStep(provider, finish);
        answer = err;
        await sendCode("444444");
      });
      const tree = renderScreen();
      assert.equal(stepIn(tree), undefined, `${provider}: ${words}`);
      const shown = provider === "email" ? nodes(flowIn(tree)!.props.notice) : tree;
      assert.deepEqual(
        shown.filter((n) => n.props.accessibilityLiveRegion).map(textOf),
        words ? [words] : [],
      );
      assert.equal(
        !!control(shown, "account.retired.reset"),
        words === "account.retired.body",
        "only a retired phone is offered the reset",
      );
      assert.deepEqual([logged, screenReports, screenRoutes], [[], [], []], `${words}`);
    }
  }
});

componentTest("second step: Back waits for the answer, which then signs in", async () => {
  for (const provider of ["google", "apple", "email"] as const) {
    for (const covered of [false, true]) {
      const answer = deferred<unknown>();
      let requests = 0;
      await openStep(
        provider,
        () => {
          requests++;
          return answer.promise;
        },
        { redirected: true },
      );
      await sendCode("123456");
      stepField().onSubmit();
      await settle();
      assert.equal(requests, 1, "one request at a time");
      assert.equal(stepField().disabled, true);
      const back = control(renderScreen(), "common.back")!;
      assert.equal(back.props.disabled, true);
      back.props.onPress();
      assert.equal(hardwareBack(), true);
      const open = renderScreen();
      assert.ok(stepIn(open), "no way out while the code is on its way");
      assert.equal(
        open.find((n) => n.type === "StackScreen")!.props.options.gestureEnabled,
        false,
      );
      try {
        screenFocused = !covered;
        renderScreen();
        answer.resolve({ email: "a@example.com" });
        await settle();
        assert.equal(screenMeta.get("onboarding_auth_method"), provider);
        assert.deepEqual(
          screenRoutes,
          covered
            ? []
            : [
                ...(provider === "email" ? [{ dismissTo: "/sign-in" }] : []),
                "/onboarding/restore",
              ],
        );
        // It closes with its page. A page that stays shows the choices again.
        assert.equal(!!stepIn(renderScreen()), !covered);
      } finally {
        screenFocused = true;
      }
    }
  }
});

// --- the check-in heartbeat (lib/app-meta-context.tsx) --------------------------------

function checkInFixture(currentVersion: string) {
  const meta = new Map<string, string>();
  let nameSyncs = 0;
  const hooks = uiHooks();
  const contextModule = load<{
    AppMetaProvider: (props: { currentVersion: string; children: unknown }) => Node;
  }>("../app-meta-context", {
    "react/jsx-runtime": jsxRuntime,
    "react-native": { AppState: {} },
    react: {
      ...hooks.react,
      createContext: () => ({ Provider: "Provider" }),
    },
    "./auth": {
      rotateSessionJWT: async () => {},
      syncPendingAccountNameFromSelf: async () => {
        nameSyncs++;
      },
    },
    "./db": {
      getAppMeta: async (key: string) => meta.get(key) ?? null,
      setAppMeta: async (key: string, value: string) => {
        meta.set(key, value);
      },
    },
  });
  const render = () =>
    hooks.render(() => contextModule.AppMetaProvider({ currentVersion, children: null })).props
      .value;
  const checkIn = (update: import("../types").AppMetaUpdate | null = null, force = false) =>
    render().applyCheckIn({
      server_time: new Date().toISOString(),
      latest_version: update?.version ?? currentVersion,
      update,
      announcement: null,
      force_update: force,
    });
  return { meta, render, checkIn, nameSyncs: () => nameSyncs };
}

test("check-in: an upgrade cannot advertise an older release, even offline", async () => {
  const { meta, render, checkIn } = checkInFixture("3.1.1");
  meta.set("latest_known_version", "1.0.2");
  meta.set("latest_known_release_notes", "Old notes");
  render();
  await settle();
  assert.equal(render().update, null, "first launch after an upgrade, before check-in");
  for (const version of ["3.1.1", "3.1.1.0", "3.1", "2.99.99", "invalid"]) {
    meta.set("latest_known_version", version);
    await render().refresh();
    assert.equal(render().update, null, version);
  }
  const newer = { version: "3.10.0", release_notes: null, apk_url: null, play_store_url: null };
  const previousMinor = checkInFixture("3.9.9");
  await previousMinor.checkIn(newer);
  assert.equal(
    previousMinor.render().update.version,
    "3.10.0",
    "compare minor versions numerically",
  );
  await checkIn(newer);
  assert.deepEqual(render().update, newer, "a newer release never inherits old notes");
  meta.set("dismissed_update_version", newer.version);
  await render().refresh();
  assert.equal(render().update, null, "dismissal survives a refresh");
  meta.delete("dismissed_update_version");
  await checkIn(null);
  assert.equal(render().update, null, "a withdrawn release stays gone");
  await checkIn({ ...newer, version: "4.0.0", release_notes: "New notes" }, true);
  assert.equal(render().forceUpdate, true);
  assert.equal(render().update.release_notes, "New notes");
});

test("check-in: a cached ad cannot duplicate the guest image or donate its button", async () => {
  const { meta, render, checkIn } = checkInFixture("3.2.0");
  meta.set("latest_announcement_id", "-2");
  meta.set("latest_announcement_title", "Ad");
  meta.set("latest_announcement_body", "Old text alternative");
  meta.set("latest_announcement_cta_label", "WhatsApp");
  meta.set("latest_announcement_cta_url", "https://wa.me/123");
  render();
  await settle();
  assert.equal(render().announcement, null, "no duplicate, even offline after upgrade");
  const hint = { id: -1, title: "Sync paused", body: "Sign in", cta_label: null, cta_url: null };
  const apply = (announcement: typeof hint) =>
    render().applyCheckIn({ update: null, force_update: false, announcement });
  await apply(hint);
  assert.equal(render().announcement, null, "Ninja has no account to recover");
  meta.set("account_id", "account");
  await apply(hint);
  assert.deepEqual(render().announcement, hint, "the previous ad button is gone");
  await apply({ ...hint, id: 7, title: "News" });
  assert.equal(render().announcement.id, 7);
  await checkIn();
  assert.equal(render().announcement, null, "a withdrawn notice stays gone");
});

test("check-in: the binding's heartbeat keys on account_id, and retries a name owed", async () => {
  const { meta, checkIn, nameSyncs } = checkInFixture("2.1.0");
  // An email-only binding: no provider subject, still a binding to protect.
  meta.set("account_id", "acct-email");
  meta.set("account_google_sub", "");
  const before = Date.now();
  await checkIn();
  assert.ok(Number(meta.get("account_last_seen_at")) >= before, "refreshed for an email account");
  assert.equal(nameSyncs(), 1, "a name still owed is retried at check-in");
  // No binding at all: nothing to keep alive, whatever a stale sub says.
  meta.clear();
  meta.set("account_google_sub", "stale-sub");
  await checkIn();
  assert.equal(meta.get("account_last_seen_at"), undefined);
});

async function main() {
  // Fail closed: a case stuck on a promise that never settles empties the event
  // loop, and Node would exit with whatever code is set at that moment.
  process.exitCode = 1;
  let finished = false;
  process.on("exit", () => {
    if (!finished) console.error("email-auth: a case never finished; treating as failure");
  });
  let failed = 0;
  for (const [name, run] of cases) {
    try {
      await run();
      console.log(`PASS ${name}`);
    } catch (err) {
      failed++;
      console.error(`FAIL ${name}\n`, err);
    }
  }
  finished = true;
  console.log(`${cases.length - failed} email-auth regressions passed; ${failed} failed.`);
  process.exitCode = failed > 0 ? 1 : 0;
}

void main();
