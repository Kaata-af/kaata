import assert from "node:assert/strict";
import { test } from "node:test";
import { adminURL, readAdminURL } from "./admin-url.ts";
import { billingAccount, billingURL } from "./billing-directory.ts";
import { customerURL } from "./customers.ts";

const A = "00000000-0000-4000-8000-000000000001";
const at = (href: string) => adminURL(new URL(href, "https://admin.kaata.af"));

test("links from before still open the page they were made for", () => {
  for (const [old, now] of [
    ["/#billing?account=" + A, "/billing/" + A],
    ["/#/billing?account=" + A, "/billing/" + A],
    ["/#users?account=" + A + "&from=kaatas", "/users/" + A + "?from=kaatas"],
    ["/#users?install=" + A, "/users?install=" + A],
    ["/#users?view=onboarding", "/users?view=onboarding"],
    ["/#overview?report=features", "/overview?report=features"],
    ["/#billing", "/billing"],
    // Pasted while another page is open.
    ["/users/" + A + "#billing", "/billing"],
  ]) {
    assert.equal(at(old), now, old);
    assert.equal(at(now), now, now);
  }
  assert.equal(at("/"), "/");
  assert.equal(at("/#campaigns"), "/links");
});

test("an address names its section, its customer and its view", () => {
  const page = readAdminURL("/users/" + A + "?from=accounts");
  assert.equal(page.section, "users");
  assert.equal(page.item, A);
  assert.equal(page.query.get("from"), "accounts");
  assert.deepEqual(
    ["/", "", "//", "/billing/", "/billing/%", "/billing/a%2Fb/c"].map((url) => {
      const { section, item } = readAdminURL(url);
      return [section, item];
    }),
    [
      ["", ""],
      ["", ""],
      ["", ""],
      ["billing", ""],
      ["billing", "%"],
      ["billing", "a/b"],
    ],
  );
});

test("links to a customer lead back to that customer", () => {
  assert.equal(billingURL(A), "/billing/" + A);
  assert.equal(billingAccount(billingURL("a/b?c")), "a/b?c");
  assert.equal(customerURL(A), "/users/" + A);
});
