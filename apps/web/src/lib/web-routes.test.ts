import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getWebAuthReturn,
  WEB_ROUTES,
  webAuthPath,
  workspaceSection,
  preservesWorkspaceScroll,
  WORKSPACE_PATHS,
} from "./web-routes";

test("workspace paths resolve exactly and preserve scroll only across billing or the same section", () => {
  for (const [section, path] of Object.entries(WORKSPACE_PATHS)) {
    assert.equal(workspaceSection(path), section);
    assert.equal(workspaceSection(path + "/"), section);
    assert.equal(workspaceSection(path + "//"), undefined);
    assert.equal(preservesWorkspaceScroll(path, WEB_ROUTES.subscription), true);
    assert.equal(preservesWorkspaceScroll(WEB_ROUTES.subscription, path), true);
    for (const other of Object.values(WORKSPACE_PATHS))
      assert.equal(preservesWorkspaceScroll(path, other), path === other);
  }
  for (const path of [
    "/app/unknown",
    "/app/dashboard/private",
    "/app/sign-in",
    "/app/subscription",
    "/app/Inventory",
  ])
    assert.equal(workspaceSection(path), undefined);
});

test("the Gold destination survives moving between the provider and email routes", () => {
  for (const path of [WEB_ROUTES.signin, WEB_ROUTES.emailSignin] as const) {
    const signIn = new URL(webAuthPath(path, WEB_ROUTES.subscription), "https://kaata.af");
    assert.equal(signIn.pathname, path);
    assert.equal(getWebAuthReturn(signIn.search), WEB_ROUTES.subscription);
    assert.equal(webAuthPath(path), path);
  }
});

test("sign-in accepts only one canonical Gold destination", () => {
  for (const value of [
    "https://example.invalid/app/subscription",
    "//example.invalid/app/subscription",
    "https://kaata.af/app/subscription",
    "/app",
    "/app/sign-in",
    "/app/subscription?other=1",
    "/app/subscription#result",
    "/app/subscription/",
    "/app/../app/subscription",
  ]) {
    assert.equal(getWebAuthReturn(`?${new URLSearchParams({ next: value })}`), undefined, value);
  }
  assert.equal(getWebAuthReturn("?next=/app/subscription&next=/app/subscription"), undefined);
  assert.equal(getWebAuthReturn("?next=/app/subscription&next=/app"), undefined);
});
