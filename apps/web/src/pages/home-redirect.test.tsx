import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const account = "11111111-1111-4111-8111-111111111111";
const otherAccount = "33333333-3333-4333-8333-333333333333";
type Subscription = (changed: () => void) => () => void;

function evaluateModule(path: string, browser: object, imports: Record<string, unknown>) {
  const exports: Record<string, unknown> = {};
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  new Function("require", "exports", "window", code)(
    (name: string) => {
      if (name in imports) return imports[name];
      if (name === "react/jsx-runtime") return require(name);
      throw new Error(`Unexpected module: ${name}`);
    },
    exports,
    browser,
  );
  return exports;
}

function savedSession(expires = Date.now() + 86_400_000): string {
  const install = "22222222-2222-4222-8222-222222222222";
  const claims = { account_id: account, install_id: install, exp: Math.floor(expires / 1000) };
  return JSON.stringify({
    session_jwt: `fixture.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.fixture`,
    account_id: account,
    install_id: install,
    default_vault_id: null,
    user: { has_password: false },
  });
}

function fixture(raw: string | null, base = "") {
  const values = new Map<string, string>();
  if (raw !== null) values.set("kaata_web_session_v2", raw);
  const storage = (map: Map<string, string>) => ({
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => map.set(key, value),
    removeItem: (key: string) => map.delete(key),
  });
  const destinations: string[] = [];
  const browser = Object.assign(new EventTarget(), {
    localStorage: storage(values),
    sessionStorage: storage(new Map()),
    location: {
      pathname: "/",
      search: "?next=https://untrusted.example/path&s=campaign",
      hash: "#product",
      replace: (destination: string) => destinations.push(destination),
    },
  });
  const store = evaluateModule("../lib/web-browser-storage.ts", browser, {});
  const offline = evaluateModule("../lib/web-offline.ts", browser, {
    "./web-browser-storage": store,
  });
  const routes = evaluateModule("../lib/web-routes.ts", browser, {});
  const auth = evaluateModule("../lib/web-auth.ts", browser, {
    "../env": { BACKEND_URL: "https://api.example.test" },
    "./web-account-steps": evaluateModule("../lib/web-account-steps.ts", browser, {}),
    "./web-offline": offline,
    "./web-saved-activity": evaluateModule("../lib/web-saved-activity.ts", browser, {
      "./web-browser-storage": store,
    }),
    "./web-browser-storage": store,
    "./web-routes": routes,
    "./web-sync-headers": evaluateModule("../lib/web-sync-headers.ts", browser, {}),
    "./web-shared-invite": evaluateModule("../lib/web-shared-invite.ts", browser, {}),
  });
  const workspaceReturn = evaluateModule("../lib/web-workspace-return.ts", browser, {
    "./web-browser-storage": store,
    "./web-routes": routes,
  });
  const redirected = { current: false };
  let effects: (() => void)[] = [];
  let observation!: {
    subscribe: Subscription;
    getSnapshot: () => boolean;
    getServerSnapshot: () => boolean;
  };
  const block = ({ children }: { children?: React.ReactNode }) =>
    React.createElement("div", null, children);
  const home = evaluateModule("./Home.tsx", browser, {
    "react-router-dom": { useLocation: () => browser.location },
    "../components/AppOpening": evaluateModule("../components/AppOpening.tsx", browser, {
      "../lib/i18n": { useI18n: () => ({ lang: "en" }) },
      "./BrandLogo": { BrandLogo: block },
    }),
    react: {
      ...React,
      useRef: () => redirected,
      useEffect: (effect: () => void) => effects.push(effect),
      useSyncExternalStore: (
        subscribe: Subscription,
        getSnapshot: () => boolean,
        getServerSnapshot: () => boolean,
      ) => {
        observation = { subscribe, getSnapshot, getServerSnapshot };
        return getSnapshot();
      },
    },
    "./HomeLanding": {
      HomeLanding: () =>
        React.createElement(
          React.Fragment,
          null,
          React.createElement("h1", null, "Marketing landing hero"),
          React.createElement("section", { id: "pricing" }),
        ),
    },
    "../lib/i18n": { useI18n: () => ({ lang: "en", base, t: (key: string) => key }) },
    "../lib/language": evaluateModule("../lib/language.ts", browser, {}),
    "../lib/web-auth": auth,
    "../lib/web-workspace-return": workspaceReturn,
  });
  return {
    destinations,
    browser,
    values,
    rememberPage: workspaceReturn.rememberWorkspaceReturn as (
      accountID: string,
      pathname: string,
    ) => void,
    render: () => {
      effects = [];
      return renderToStaticMarkup(React.createElement(home.Home as React.FunctionComponent));
    },
    effects: () => effects.forEach((effect) => effect()),
    observation: () => observation,
  };
}

test("a deliberate Gold banner visit keeps the pricing comparison open even when signed in", () => {
  for (const lang of ["fa", "ps", "en"]) {
    const f = fixture(savedSession());
    f.rememberPage(account, "/app/inventory/pos");
    f.browser.location.search = `?lang=${lang}`;
    f.browser.location.hash = "#pricing";
    assert.match(f.render(), /<section id="pricing"/);
    f.effects();
    f.browser.dispatchEvent(new Event("focus"));
    assert.match(f.render(), /<section id="pricing"/);
    f.effects();
    assert.deepEqual(f.destinations, []);
    f.browser.location.search = "";
    f.browser.location.hash = "";
    assert.match(f.render(), /Opening Kaata/);
    f.effects();
    assert.deepEqual(f.destinations, ["/app/inventory/pos"]);
  }
});

test("an address with a language shows its page to someone who is signed in", () => {
  for (const base of ["/af", "/ps", "/en"]) {
    const f = fixture(savedSession(), base);
    assert.match(f.render(), /Marketing landing hero/);
    f.effects();
    assert.deepEqual(f.destinations, []);
  }
});

test("a valid saved sign-in replaces the whole document once without rendering marketing", () => {
  const f = fixture(savedSession());
  const html = f.render();
  assert.match(html, /role="status"/);
  assert.match(html, /Opening Kaata/);
  assert.doesNotMatch(html, /Marketing landing hero/);
  f.effects();
  f.effects(); // StrictMode's repeated effect must not replace history twice.
  assert.deepEqual(f.destinations, ["/app"]);
  assert.equal(f.observation().getSnapshot(), true);
  assert.equal(f.observation().getServerSnapshot(), false);
});

test("a signed-in homepage visit opens the exact workspace page last used", () => {
  for (const path of [
    "/app/hawala",
    "/app/hawala/cash",
    "/app/inventory",
    "/app/inventory/pos",
    "/app/hawala/transactions",
    "/app/inventory/cashbook",
  ]) {
    const f = fixture(savedSession());
    f.rememberPage(account, path);
    assert.match(f.render(), /Opening Kaata/);
    f.effects();
    assert.deepEqual(f.destinations, [path]);
  }
});

test("sign-in and subscription overlays do not replace the last workspace page", () => {
  const f = fixture(savedSession());
  f.rememberPage(account, "/app/transactions");
  f.rememberPage(account, "/app/hawala/cash");
  f.rememberPage(account, "/app/subscription");
  f.rememberPage(account, "/app/sign-in");
  f.render();
  f.effects();
  assert.deepEqual(f.destinations, ["/app/hawala/cash"]);
});

test("homepage redirects ignore another account's page and invalid saved destinations", () => {
  for (const path of [
    null,
    "/app/sign-in",
    "/app/subscription",
    "/app/inventory/unknown",
    "//untrusted.example/app",
    "https://untrusted.example/app",
    "/app/hawala/cash?token=private",
  ]) {
    const f = fixture(savedSession());
    f.rememberPage(otherAccount, "/app/inventory/pos");
    if (path !== null) f.values.set(`kaata_web_last_page:${account}`, path);
    f.render();
    f.effects();
    assert.deepEqual(f.destinations, ["/app"]);
  }
});

test("missing, expired, corrupt or mismatched saved sessions keep the public landing page", () => {
  for (const raw of [
    null,
    "null",
    savedSession(Date.now() - 1000),
    "not-json",
    JSON.stringify({ ...JSON.parse(savedSession()), account_id: "another-account" }),
  ]) {
    const f = fixture(raw);
    assert.match(f.render(), /Marketing landing hero/);
    f.effects();
    assert.deepEqual(f.destinations, []);
    assert.equal(f.observation().getSnapshot(), false);
  }
});

test("an open landing page notices another tab's sign-in and unsubscribes cleanly", () => {
  const f = fixture(null);
  assert.match(f.render(), /Marketing landing hero/);
  let changes = 0;
  const unsubscribe = f.observation().subscribe(() => changes++);
  f.values.set("kaata_web_session_v2", savedSession());
  const event = new Event("storage");
  Object.defineProperty(event, "key", { value: "kaata_web_session_v2" });
  f.browser.dispatchEvent(event);
  assert.equal(changes, 1);
  assert.equal(f.observation().getSnapshot(), true);
  f.browser.dispatchEvent(new Event("focus"));
  f.browser.dispatchEvent(new Event("pageshow"));
  assert.equal(changes, 3);
  assert.doesNotMatch(f.render(), /Marketing landing hero/);
  f.effects();
  assert.deepEqual(f.destinations, ["/app"]);
  unsubscribe();
  for (const type of ["kaata:web-session-changed", "focus", "pageshow"])
    f.browser.dispatchEvent(new Event(type));
  assert.equal(changes, 3);
});
