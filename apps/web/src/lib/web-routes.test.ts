import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ACCOUNT_SETTINGS_PATHS,
  BOOK_SETTINGS_PATHS,
  getWebAuthReturn,
  isGoldReturn,
  movedSettingsPath,
  normalizeWebAuthReturn,
  WEB_ROUTES,
  webAuthPath,
  workspacePath,
  workspacePlace,
  workspaceProducts,
  workspaceSection,
  workspaceSettings,
  isWorkspacePath,
  PRODUCT_SETTINGS_PATHS,
  WORKSPACE_PATHS,
} from "./web-routes";

test("book and personal settings have distinct, exact routes and survive the billing overlay", () => {
  for (const [scope, paths] of [
    ["book", BOOK_SETTINGS_PATHS],
    ["account", ACCOUNT_SETTINGS_PATHS],
  ] as const) {
    for (const [section, path] of Object.entries(paths)) {
      assert.deepEqual(workspaceSettings(path), { scope, section });
      assert.deepEqual(workspaceSettings(path + "/"), { scope, section });
      assert.equal(workspaceSettings(path + "/unknown"), undefined);
      assert.equal(workspaceSection(path), undefined);
      assert.equal(isWorkspacePath(path), true);
    }
  }
});

test("a settings page that moved leads to its new place", () => {
  for (const path of ["/app/account/privacy", "/app/account/privacy/"])
    assert.ok(workspaceSettings(movedSettingsPath(path)!));
  for (const path of [
    ...Object.values(ACCOUNT_SETTINGS_PATHS),
    ...Object.values(BOOK_SETTINGS_PATHS),
    "/app/account/privacy/unknown",
  ])
    assert.equal(movedSettingsPath(path), undefined);
});

test("workspace paths resolve exactly", () => {
  for (const [section, path] of Object.entries(WORKSPACE_PATHS)) {
    assert.equal(workspaceSection(path), section);
    assert.equal(workspaceSection(path + "/"), section);
    assert.equal(workspaceSection(path + "//"), undefined);
    assert.equal(isWorkspacePath(path), true);
  }
  for (const product of workspaceProducts)
    for (const section of ["ledger", "transactions", "cashbook", "dashboard", "rates"] as const) {
      const path = workspacePath(section, product);
      assert.deepEqual(workspacePlace(path), { section, product });
      assert.equal(isWorkspacePath(path), true);
    }
  assert.equal(workspacePath("cashbook", "hawala"), "/app/hawala/cashbook");
  assert.equal(workspacePath("ledger", "inventory"), "/app/inventory/ledger");
  assert.deepEqual(workspaceSettings(PRODUCT_SETTINGS_PATHS.hawala), {
    scope: "book",
    section: "hawala",
    product: "hawala",
  });
  assert.equal(isWorkspacePath(PRODUCT_SETTINGS_PATHS.hawala), true);
  for (const path of [
    "/app/unknown",
    "/app/ledger",
    "/app/hawala/pos",
    "/app/hawala/inventory",
    "/app/inventory/settings",
    "/app/dashboard/private",
    "/app/sign-in",
    "/app/subscription",
    "/app/Inventory",
  ])
    assert.equal(workspaceSection(path), undefined);
});

test("Gold, Hawala and Inventory deep links survive provider and email sign-in", () => {
  for (const destination of [
    WEB_ROUTES.subscription,
    `${WEB_ROUTES.subscription}?plan=month`,
    `${WEB_ROUTES.subscription}?plan=year`,
    WORKSPACE_PATHS.hawala,
    WORKSPACE_PATHS.inventory,
  ]) {
    let next = normalizeWebAuthReturn(destination);
    for (const path of [WEB_ROUTES.signin, WEB_ROUTES.emailSignin, WEB_ROUTES.signin] as const) {
      const signIn = new URL(webAuthPath(path, next), "https://kaata.af");
      assert.equal(signIn.pathname, path);
      next = getWebAuthReturn(signIn.search);
      assert.equal(next, destination);
      assert.equal(webAuthPath(path), path);
    }
  }
});

test("sign-in accepts only one canonical Gold, Hawala or Inventory destination", () => {
  for (const value of [
    "https://example.invalid/app/subscription",
    "//example.invalid/app/subscription",
    "https://kaata.af/app/subscription",
    "/app",
    "/app/sign-in",
    "/app/dashboard",
    "/app/transactions",
    "https://kaata.af/app/inventory",
    "//example.invalid/app/inventory",
    "/app/inventory?other=1",
    "/app/inventory#result",
    "/app/inventory/",
    "/app/../app/inventory",
    "/app/settings/hawala",
    "https://kaata.af/app/hawala",
    "//example.invalid/app/hawala",
    "/app/hawala?other=1",
    "/app/hawala#result",
    "/app/hawala/",
    "/app/../app/hawala",
    "/app/subscription?other=1",
    "/app/subscription?plan=week",
    "/app/subscription?plan=month&order=1",
    "/app/subscription?order=10000000-0000-4000-8000-000000000001",
    "/app/subscription#result",
    "/app/subscription/",
    "/app/../app/subscription",
  ]) {
    assert.equal(getWebAuthReturn(`?${new URLSearchParams({ next: value })}`), undefined, value);
  }
  assert.equal(getWebAuthReturn("?next=/app/subscription&next=/app/subscription"), undefined);
  assert.equal(getWebAuthReturn("?next=/app/subscription&next=/app"), undefined);
  assert.equal(getWebAuthReturn("?next=/app/hawala&next=/app/subscription"), undefined);
  assert.equal(getWebAuthReturn("?next=/app/inventory&next=/app/hawala"), undefined);
});

test("signing in for Gold is recognised with and without a chosen period", () => {
  assert.equal(isGoldReturn(WEB_ROUTES.subscription), true);
  assert.equal(isGoldReturn(`${WEB_ROUTES.subscription}?plan=year`), true);
  assert.equal(isGoldReturn(WORKSPACE_PATHS.hawala), false);
  assert.equal(isGoldReturn(undefined), false);
});
