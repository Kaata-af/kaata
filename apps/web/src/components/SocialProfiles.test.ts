import assert from "node:assert/strict";
import { test } from "node:test";
import { profileHandle, SOCIAL_PROFILES } from "./SocialProfiles";

test("a profile shows its name only where the address has one", () => {
  assert.deepEqual(
    SOCIAL_PROFILES.map(({ name, href }) => [name, profileHandle(href)]),
    [
      ["Facebook", undefined],
      ["Instagram", "@kaata.af"],
      ["TikTok", "@kaata.af"],
      ["YouTube", "@kaataapp"],
      ["LinkedIn", undefined],
    ],
  );
});
