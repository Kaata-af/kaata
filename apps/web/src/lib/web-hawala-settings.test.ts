import assert from "node:assert/strict";
import { test } from "node:test";
import { HAWALA_JOURNAL_VERSION } from "./mobile-domain";
import * as auth from "./web-auth";
import { requestHawalaSettings, saveHawalaSettings } from "./web-hawala-settings";

test("slip settings are scoped, revision checked and reloaded on conflict without retrying a write", async () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalFetch = globalThis.fetch;
  const storage = () => {
    const values = new Map<string, string>();
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    };
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: Object.assign(new EventTarget(), { sessionStorage: storage(), localStorage: storage() }),
  });
  const account_id = crypto.randomUUID(),
    vault = crypto.randomUUID();
  const { signal } = new AbortController();
  const calls: { method: string; path: string; headers: Headers; body: unknown }[] = [];
  let saved: unknown = { revision: 0 };
  let conflict = false,
    signOut = false;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (path === "/v1/auth/google") {
      const claims = {
        account_id,
        install_id: body.install_id,
        exp: Math.floor(Date.now() / 1000) + 3600,
      };
      return Response.json({
        session_jwt: "header." + btoa(JSON.stringify(claims)) + ".signature",
        account_id,
        default_vault_id: vault,
        user: { name: "Owner", has_password: true },
      });
    }
    calls.push({ method: init?.method ?? "GET", path, headers: new Headers(init?.headers), body });
    if (signOut) auth.clearWebSession();
    if (init?.method === "PUT" && conflict)
      return Response.json({ error_code: "hawala_settings_conflict" }, { status: 409 });
    return Response.json(saved);
  }) as typeof fetch;
  try {
    auth.clearWebSession();
    await assert.rejects(requestHawalaSettings(vault, "miladi", signal), { status: 401 });
    assert.equal(calls.length, 0);
    await auth.signInWithGoogle("fixture-google-token", auth.createWebAuthNonce());
    const defaults = await requestHawalaSettings(vault, "miladi", signal);
    assert.equal(defaults.format, "image");
    assert.equal(defaults.calendar, "miladi");
    assert.equal(defaults.include_contacts, true);
    assert.equal(defaults.amount_mode, "commission");
    const draft = {
      ...defaults,
      format: "text" as const,
      amount_mode: "sides" as const,
      calendar: "shamsi" as const,
      company: "Exchange",
      include_contacts: false,
    };
    saved = { ...draft, revision: 1 };
    assert.deepEqual(await saveHawalaSettings(vault, draft, signal), {
      settings: saved,
      saved: true,
    });
    assert.deepEqual(calls[1].body, draft);
    conflict = true;
    saved = { ...draft, revision: 2, company: "Updated name" };
    assert.deepEqual(await saveHawalaSettings(vault, draft, signal), {
      settings: saved,
      saved: false,
    });
    assert.deepEqual(
      calls.map((call) => call.method),
      ["GET", "PUT", "PUT", "GET"],
    );
    for (const call of calls) {
      assert.equal(call.path, "/v1/vaults/" + vault + "/hawala-settings");
      assert.equal(call.headers.get("X-Kaata-Hawala"), HAWALA_JOURNAL_VERSION);
      assert.match(call.headers.get("Authorization")!, /^Bearer /);
    }
    conflict = false;
    saved = { ...draft, revision: 1, amount_mode: "commission" };
    await assert.rejects(saveHawalaSettings(vault, draft, signal), { code: "invalid_response" });
    saved = { ...draft, revision: 1, amount_mode: "bogus" };
    await assert.rejects(requestHawalaSettings(vault, "shamsi", signal));
    saved = { ...draft, revision: 1, amount_mode: undefined };
    assert.equal((await requestHawalaSettings(vault, "shamsi", signal)).amount_mode, "commission");
    saved = draft;
    await assert.rejects(saveHawalaSettings(vault, draft, signal), { code: "invalid_response" });
    saved = { ...draft, revision: 1, logo: "https://invalid.example/logo.png" };
    await assert.rejects(requestHawalaSettings(vault, "miladi", signal));
    saved = { ...draft, revision: 1 };
    await assert.rejects(requestHawalaSettings(vault, "miladi", AbortSignal.abort()), {
      name: "AbortError",
    });
    signOut = true;
    await assert.rejects(requestHawalaSettings(vault, "miladi", signal), { name: "AbortError" });
  } finally {
    auth.clearWebSession();
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
