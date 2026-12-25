import assert from "node:assert/strict";
import { test } from "node:test";
import * as auth from "./web-auth";
import { readWebExchangeRates, saveWebExchangeRates, type RateSettings } from "./web-rates";

test("rates are asked for one kaata and saved only over what was read", async () => {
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
  const account_id = crypto.randomUUID();
  const vault = crypto.randomUUID();
  const { signal } = new AbortController();
  const calls: { method: string; path: string; body: unknown }[] = [];
  const off: RateSettings = { revision: 0, source: "off", currency: "", total: false, own: {} };
  let saved: unknown = off;
  let status = 200;
  let signOut = false;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (path === "/v1/auth/google") {
      const exp = Math.floor(Date.now() / 1000) + 3600;
      const claims = { account_id, install_id: body.install_id, exp };
      return Response.json({
        session_jwt: "header." + btoa(JSON.stringify(claims)) + ".signature",
        account_id,
        default_vault_id: vault,
        user: { name: "Owner", has_password: true },
      });
    }
    calls.push({ method: init?.method ?? "GET", path, body });
    if (signOut) auth.clearWebSession();
    if (status !== 200) return Response.json({ error_code: "exchange_rates_conflict" }, { status });
    return Response.json({ settings: saved, can_manage: true, market: null, world: null });
  }) as typeof fetch;
  try {
    auth.clearWebSession();
    await assert.rejects(readWebExchangeRates(vault, signal), { status: 401 });
    assert.equal(calls.length, 0);
    await auth.signInWithGoogle("fixture-google-token", auth.createWebAuthNonce());

    // Off, as in every kaata that never asked for them.
    const first = await readWebExchangeRates(vault, signal);
    assert.deepEqual(first, { settings: off, can_manage: true, market: null, world: null });

    const at = Date.now();
    const draft: RateSettings = {
      revision: 0,
      source: "own",
      currency: "AFN",
      total: true,
      // Only what somebody set is sent, never what a market said before.
      own: { "USD/AFN": { buy: "67.5", sell: "67.8", at, was: "66" } },
    };
    const { was: _, ...price } = draft.own["USD/AFN"];
    saved = { ...draft, own: { "USD/AFN": price }, revision: 1 };
    const answer = await saveWebExchangeRates(vault, draft, signal);
    assert.deepEqual(answer.settings, saved);
    assert.deepEqual(calls.at(-1), {
      method: "PUT",
      path: `/v1/vaults/${vault}/exchange-rates`,
      body: { ...draft, own: { "USD/AFN": price } },
    });

    // The same revision again means that nothing was saved.
    await assert.rejects(saveWebExchangeRates(vault, answer.settings, signal), {
      code: "invalid_response",
    });
    status = 409;
    await assert.rejects(saveWebExchangeRates(vault, draft, signal), { status: 409 });
    status = 200;
    signOut = true;
    await assert.rejects(readWebExchangeRates(vault, signal));
  } finally {
    auth.clearWebSession();
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
