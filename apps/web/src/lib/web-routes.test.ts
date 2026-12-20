import assert from "node:assert/strict";
import { test } from "node:test";
import { getWebAuthReturn, WEB_ROUTES, webAuthPath } from "./web-routes";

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
