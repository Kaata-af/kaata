import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseDirectoryPage,
  parseDirectoryProfile,
  parseLimitedRoles,
  peopleDirectoryQuery,
} from "./web-people";

const self = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const relationship = "10000000-0000-4000-8000-000000000003";

test("directory accepts local scripts, localized IDs and complete phone numbers", () => {
  assert.equal(peopleDirectoryQuery("  @Ahmad  "), "@Ahmad");
  assert.equal(peopleDirectoryQuery("عبد   الرحمن"), "عبد الرحمن");
  assert.equal(peopleDirectoryQuery("۴۸۲۱ ۹۰۷۳"), "4821 9073");
  assert.equal(peopleDirectoryQuery("٠٠٩٣ ٧٨ ١٢٣ ٤٥٦٧"), "0093 78 123 4567");
  for (const query of ["", "a", "@a", "۷۸۰۰۱۲", "+1234567890123456", "a".repeat(81)]) {
    assert.equal(peopleDirectoryQuery(query), "", query);
  }
});

test("directory rejects invalid/self results and retains only scoped contact IDs", () => {
  const raw = {
    people: [
      { account_id: self, name: "Self" },
      {
        account_id: other,
        name: " Other user ",
        existing_relationship_id: relationship,
        email: "private",
      },
      { account_id: other, name: "Duplicate" },
      { account_id: "../unexpected", name: "Invalid path" },
    ],
    has_more: true,
  };
  const scoped = parseDirectoryPage(raw, self, true);
  assert.equal(scoped.people.length, 1);
  assert.equal(scoped.hasMore, true);
  assert.equal(scoped.people[0].name, "Other user");
  assert.equal(scoped.people[0].relationshipId, relationship);
  assert.ok(!("email" in scoped.people[0]));
  assert.equal(parseDirectoryPage(raw, self, false).people[0].relationshipId, undefined);
});

test("another person's profile verifies the requested account and friendship", () => {
  const raw = {
    person: { account_id: other, name: "Other", existing_relationship_id: relationship },
    friendship: { state: "none" },
    can_receive_requests: true,
  };
  assert.equal(parseDirectoryProfile(raw, other, true).person.relationshipId, relationship);
  assert.equal(parseDirectoryProfile(raw, other, false).person.relationshipId, undefined);
  assert.throws(() => parseDirectoryProfile(raw, self, true));
  assert.throws(() =>
    parseDirectoryProfile(
      { ...raw, friendship: { state: "incoming", id: "../path" } },
      other,
      true,
    ),
  );
});

test("a profile tells what the open kaata already has with this person", () => {
  const raw = {
    person: { account_id: other, name: "Other" },
    friendship: { state: "friends", id: relationship },
    can_receive_requests: true,
    activity: {
      shared_tally: "pending",
      kaata_invitation_role: "clerk",
      kaata_member_role: "boss",
    },
  };
  assert.deepEqual(parseDirectoryProfile(raw, other, true).links, {
    tally: "pending",
    invitedAs: "clerk",
    memberAs: undefined,
  });
  // Without a kaata there is nothing these could be about.
  assert.deepEqual(parseDirectoryProfile(raw, other, false).links, {});
  const plain = { ...raw, activity: undefined };
  assert.equal(parseDirectoryProfile(plain, other, true).links.tally, undefined);
});

test("only a Google account photo is shown, in a size that stays sharp", () => {
  const photo = (picture_url: unknown) =>
    parseDirectoryPage({ people: [{ account_id: other, name: "Other", picture_url }] }, self, false)
      .people[0].pictureUrl;
  assert.equal(
    photo("https://lh3.googleusercontent.com/a/photo=s96-c"),
    "https://lh3.googleusercontent.com/a/photo=s256-c",
  );
  for (const url of [
    undefined,
    "",
    "http://lh3.googleusercontent.com/a/photo",
    "https://googleusercontent.com.example.com/a/photo",
    "https://example.com/googleusercontent.com/photo",
    "javascript:alert(1)",
    `https://lh3.googleusercontent.com/${"a".repeat(2048)}`,
  ])
    assert.equal(photo(url), undefined, String(url).slice(0, 60));
});

test("only roles that hide something are offered as limited roles", () => {
  const role = (visibility: object, base_role = "clerk") => ({
    id: relationship,
    name: "Shop boy",
    base_role,
    permissions: [],
    visibility: { own_entries_only: false, hide_totals: false, hide_members: false, ...visibility },
  });
  const hides = (...roles: object[]) => parseLimitedRoles({ roles }).map((each) => each.hides);
  assert.deepEqual(hides(role({ own_entries_only: true, hide_totals: true })), [["entries"]]);
  assert.deepEqual(hides(role({ hide_totals: true, hide_members: true }, "viewer")), [
    ["totals", "members"],
  ]);
  assert.deepEqual(hides(role({}), role({ hide_totals: true }, "editor")), []);
  assert.throws(() => parseLimitedRoles({}));
});
