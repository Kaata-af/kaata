import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDirectoryPage, parseDirectoryProfile, peopleDirectoryQuery } from "./web-people";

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
