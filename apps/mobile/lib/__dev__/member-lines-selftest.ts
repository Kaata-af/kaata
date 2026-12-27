// The words of the Members part and the own roles behind its switches.
import assert from "node:assert/strict";
import { membersFixture } from "./members-fixture";
import type { CustomVaultRole } from "../vault-custom-role-policy";

const { load } = membersFixture("list");
const i18n: typeof import("../i18n") = load("lib/i18n");
const copy: typeof import("../members-copy") = load("lib/members-copy");
const lines: typeof import("../member-lines") = load("lib/member-lines");
const { customRolePermissionsForPreset }: typeof import("../vault-custom-role-policy") = load(
  "lib/vault-custom-role-policy",
);

const { en, fa, ps } = copy.membersCopy;
const keys = Object.keys(en) as (keyof typeof en)[];
const places = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
for (const language of [fa, ps]) assert.deepEqual(Object.keys(language).sort(), [...keys].sort());
for (const key of keys)
  for (const [name, language] of Object.entries({ en, fa, ps })) {
    const text = language[key];
    assert.ok(text.trim(), `${name}.${key} is filled`);
    assert.equal(/[\u2013\u2014]/.test(text), false, `${name}.${key} has no long dash`);
    // Dari and Pashto say the name here, and the page passes it.
    const extra = name !== "en" && key === "makeOwnerHint" ? ["{name}"] : [];
    assert.deepEqual(
      places(text),
      [...places(en[key]), ...extra].sort(),
      `${name}.${key} names the same things`,
    );
    if (name === "fa") assert.equal(/کاټه|کاټې/.test(text), false, `${key}: کاتا in Dari`);
    if (name === "ps") assert.equal(/کاتا/.test(text), false, `${key}: کاټه in Pashto`);
    if (name !== "en")
      assert.equal(/[A-Za-z]{2}/.test(text.replace(/\{\w+\}/g, "")), false, `${name}.${key}`);
  }

const all = { own_entries_only: false, hide_totals: false, hide_members: false };
const ownOnly = { own_entries_only: true, hide_totals: false, hide_members: false };
const everything = { own_entries_only: true, hide_totals: true, hide_members: true };
for (const locale of ["en", "fa", "ps"] as const) {
  i18n.setLocale(locale);
  const seen = new Set<string>();
  for (const role of ["owner", "manager", "editor", "clerk", "viewer"] as const) {
    const line = lines.personLine({ role });
    assert.ok(line.role && line.text);
    seen.add(line.text);
  }
  assert.equal(seen.size, 5, "every role says something of its own");
  const words = copy.membersCopy[locale];
  assert.deepEqual(lines.personLine({ role: "clerk", state: "arriving" }), {
    role: null,
    text: words.lineArriving,
  });
  assert.deepEqual(
    lines.personLine({ role: "clerk", ownRole: { name: "Cashier", visibility: ownOnly } }),
    { role: "Cashier", text: words.lineOwnOnly },
  );
  assert.equal(lines.limitLine({ ...all, hide_totals: true }), words.lineNoTotals);
  assert.equal(lines.limitLine({ ...all, hide_members: true }), words.lineNoMembers);
  assert.equal(lines.limitLine(all), null);
  assert.ok(
    lines.personLine({ role: "editor", ownRole: { name: "Night shift", visibility: all } }).text,
  );
  assert.equal(
    lines.personLine({ role: "editor", waitingToSend: true }).text,
    words.lineNotSent,
  );
  // The owner's own role is never somebody's custom role.
  assert.equal(lines.personLine({ role: "owner", ownRole: { name: "x" } }).text, words.lineOwner);

  // Names the server takes: at most 40 characters, no reading-direction marks.
  const taken: string[] = [];
  for (const base of ["clerk", "viewer"] as const)
    for (const wanted of [ownOnly, { ...all, hide_totals: true }, { ...all, hide_members: true }, everything])
      for (let again = 0; again < 12; again++) {
        const name = lines.limitedRoleName(base, wanted, taken);
        assert.ok(Array.from(name).length <= 40, name);
        assert.equal(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(name), false);
        assert.equal(taken.includes(name), false);
        taken.push(name);
      }
}

// Nothing is said about a change that is on its way.
assert.equal(lines.stillUnsent(null, false, 10_000), false);
assert.equal(lines.stillUnsent(9_000, true, 10_000), false);
assert.equal(lines.stillUnsent(9_000, false, 10_000), true);
assert.equal(lines.stillUnsent(1_000, true, 10_000), true);

// A role is used again only when it hides and allows exactly this.
const role = (change: Partial<CustomVaultRole>): CustomVaultRole => ({
  id: "r",
  name: "Any",
  base_role: "clerk",
  permissions: lines.limitedPermissions("clerk"),
  visibility: { ...ownOnly, hide_totals: true },
  ...change,
});
assert.deepEqual([...lines.limitedPermissions("clerk")].sort(), ["entry.create", "person.add"]);
assert.deepEqual(lines.limitedPermissions("viewer"), []);
assert.equal(lines.findLimitedRole([role({})], "clerk", ownOnly)?.id, "r");
for (const other of [
  role({ base_role: "viewer" }),
  role({ permissions: ["entry.create"] }),
  role({ visibility: everything }),
  role({ visibility: undefined }),
])
  assert.equal(lines.findLimitedRole([other], "clerk", ownOnly), undefined);
assert.equal(lines.switchesFit(null), true);
assert.equal(lines.switchesFit(role({})), true);
assert.equal(lines.switchesFit(role({ permissions: ["entry.create"] })), false);
assert.equal(
  lines.switchesFit(
    role({ visibility: all, permissions: customRolePermissionsForPreset("clerk") }),
  ),
  true,
);

console.log(`PASS members words: ${keys.length} in three languages, lines, own roles, names`);
