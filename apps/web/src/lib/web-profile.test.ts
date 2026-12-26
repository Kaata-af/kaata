import assert from "node:assert/strict";
import { test } from "node:test";
import { parseWebProfile } from "./web-profile";

test("profile completeness comes from the server, not a provider name or a cached login", () => {
  const partial = {
    name: "Provider name",
    phone: "",
    shop_name: "",
    needs_setup: true,
    has_onboarded: false,
  };
  assert.deepEqual(parseWebProfile(partial), partial);
  const existing = {
    name: "احمد",
    phone: "+93700123456",
    shop_name: "My kaata",
    needs_setup: false,
    has_onboarded: true,
  };
  assert.deepEqual(parseWebProfile(existing), existing);
});

test("the account ID and the username are optional, and nothing else passes for an ID", () => {
  const profile = {
    name: "Owner",
    phone: "",
    shop_name: "",
    needs_setup: false,
    has_onboarded: true,
  };
  const known = { ...profile, account_number: "48219073", username: "" };
  assert.deepEqual(parseWebProfile(known), known);
  for (const account_number of [48219073, "4821907", "048219073", "4821 9073", null])
    assert.deepEqual(parseWebProfile({ ...profile, account_number }), profile);
});

test("missing or malformed profile flags cannot silently complete setup", () => {
  const profile = {
    name: "Owner",
    phone: "+93700123456",
    shop_name: "",
    needs_setup: false,
    has_onboarded: false,
  };
  for (const invalid of [
    null,
    [],
    {},
    { ...profile, phone: null },
    { ...profile, needs_setup: "false" },
    { ...profile, has_onboarded: undefined },
  ]) {
    assert.throws(() => parseWebProfile(invalid), /Profile could not be loaded/);
  }
});
