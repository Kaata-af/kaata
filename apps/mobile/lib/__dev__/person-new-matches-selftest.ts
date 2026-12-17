// Run with: npx tsx lib/__dev__/person-new-matches-selftest.ts
import assert from "node:assert/strict";
import { indexPersonMatches } from "../person-new-matches";
import { normalizeContactPhone } from "../phone-match";

const shop = [
  { id: "a", name: "Ahmad Karimi", phone: "+93700123456", balance: 700 },
  { id: "b", name: "Ahmad Karimi", phone: null, balance: 0 },
  { id: "c", name: "Ahmad", phone: "+92700123456", balance: -200 },
  { id: "d", name: "کریم یوسفی", phone: null, balance: 100 },
];
const lookup = indexPersonMatches(shop);
assert.equal(lookup("", null), null);
assert.equal(lookup("Ahma", null), null);
assert.equal(lookup("Karimi", null), null);
assert.deepEqual(lookup(" Ahmad   KARIMI ", null), { kind: "name", people: shop.slice(0, 2) });
assert.deepEqual(lookup("كريم يوسفي", null), { kind: "name", people: [shop[3]] });
assert.deepEqual(lookup("Ahmad Karimi", "+93700999999"), {
  kind: "name",
  people: shop.slice(0, 2),
});

// The phone wins over a different name, even if that name exactly matches
// another customer. A matching national suffix abroad is a separate account.
for (const raw of ["۰۷۰۰۱۲۳۴۵۶", "0093 700 123 456", "+93 700 123 456"]) {
  assert.deepEqual(lookup("Ahmad", normalizeContactPhone(raw, "AF")), {
    kind: "phone",
    people: [shop[0]],
  });
}
assert.deepEqual(lookup("", "+92700123456"), { kind: "phone", people: [shop[2]] });
assert.equal(lookup("", "+91700123456"), null);

// Never collapse pre-existing duplicates or consult a different kaata.
const duplicate = { ...shop[0], id: "legacy-duplicate", balance: 200 };
const other = indexPersonMatches([duplicate, shop[0]]);
assert.deepEqual(other("", shop[0].phone)?.people, [duplicate, shop[0]]);
assert.equal(other("کریم یوسفی", null), null);
assert.deepEqual(lookup("", shop[0].phone)?.people, [shop[0]]);
console.log("PASS: exact phone, normalized name reminders, distinct customers and kaata scope");
