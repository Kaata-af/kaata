import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import {
  accountDeletionDate,
  deleteWebAccount,
  isWebUsername,
  normalizeWebUsername,
  setWebUsername,
  shownAccountNumber,
} from "./web-account";
import { clearWebSession, getWebSession, type WebSession } from "./web-auth";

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

function login(): WebSession {
  const claims = {
    account_id: "account-a",
    install_id: "browser-a",
    provider: "google",
    ep: 1,
    exp: Math.floor(Date.now() / 1000) + 3600,
  };
  storage.set(
    "kaata_web_session_v2",
    JSON.stringify({
      account_id: claims.account_id,
      install_id: claims.install_id,
      default_vault_id: null,
      user: { has_password: false },
      session_jwt: `fixture.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.fixture`,
    }),
  );
  return getWebSession()!;
}

type Call = { method: string; path: string; body?: unknown; grace: string | null };
function server(answers: Record<string, () => Response>) {
  const calls: Call[] = [];
  globalThis.fetch = (async (url, init) => {
    const method = init?.method ?? "GET";
    const path = new URL(String(url)).pathname;
    calls.push({
      method,
      path,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      grace: new Headers(init?.headers).get("X-Kaata-Deletion-Grace"),
    });
    return answers[`${method} ${path}`]();
  }) as typeof fetch;
  return calls;
}

beforeEach(() => {
  clearWebSession();
  storage.clear();
});
after(() => {
  clearWebSession();
  globalThis.fetch = originalFetch;
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else Reflect.deleteProperty(globalThis, "window");
});

test("a username is typed the way it is shown and saved the way the server keeps it", () => {
  assert.equal(normalizeWebUsername("  @Ali_Shop۷ "), "ali_shop7");
  for (const name of ["ali", "ali_shop.7", "a".repeat(30)]) assert.ok(isWebUsername(name), name);
  for (const name of ["al", "7ali", "_ali", "ali shop", "ali..shop", "ali.", "علی", "a".repeat(31)])
    assert.ok(!isWebUsername(name), name);
  assert.equal(shownAccountNumber("48219073"), "4821 9073");
});

test("a username is saved or removed for the account on the page only", async () => {
  const session = login();
  let username: string | null = "ali_shop";
  const calls = server({ "PUT /v1/account/username": () => Response.json({ username }) });
  await setWebUsername(session, "ali_shop");
  username = null;
  await setWebUsername(session, "");
  assert.deepEqual(
    calls.map((call) => call.body),
    [{ username: "ali_shop" }, { username: "" }],
  );
  username = "someone_else";
  await assert.rejects(setWebUsername(session, "ali_shop"), { code: "invalid_response" });
  clearWebSession();
  await assert.rejects(setWebUsername(session, "ali_shop"), { code: "session_changed" });
  assert.equal(calls.length, 3);
});

test("an account is deleted only where it can come back for 30 days, and this browser leaves it", async () => {
  let grace_days = 0;
  const purge_at = "2027-01-25T10:00:00Z";
  const calls = server({
    "GET /v1/account/deletion-policy": () => Response.json({ grace_days }),
    "DELETE /v1/account": () => Response.json({ status: "deletion_scheduled", purge_at }),
  });
  await assert.rejects(deleteWebAccount(login()), { code: "deletion_unavailable" });
  assert.ok(getWebSession());
  assert.deepEqual(
    calls.map((call) => call.method),
    ["GET"],
  );

  grace_days = 30;
  assert.equal(await deleteWebAccount(login()), Date.parse(purge_at));
  assert.equal(calls.at(-1)?.grace, "30");
  assert.equal(getWebSession(), null);
});

test("a refused deletion keeps the browser signed in", async () => {
  server({
    "GET /v1/account/deletion-policy": () => Response.json({ grace_days: 30 }),
    "DELETE /v1/account": () => Response.json({ error: "busy" }, { status: 500 }),
  });
  await assert.rejects(deleteWebAccount(login()), { status: 500 });
  assert.ok(getWebSession());
  const now = Date.UTC(2026, 11, 26);
  assert.equal(accountDeletionDate(now), Date.UTC(2027, 0, 25));
});
