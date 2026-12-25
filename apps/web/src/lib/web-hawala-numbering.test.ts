import assert from "node:assert/strict";
import { test } from "node:test";
import {
  hawalaNumber,
  hawalaNumbering,
  hawalaNumberUsed,
  hawalaPrefix,
  isUsualNumbering,
  nextHawalaNumber,
  sameHawalaCount,
  usualHawalaNumbering,
  type HawalaNumbering,
  type HawalaRecord,
} from "./mobile-domain";

const herat = "22222222-2222-4222-8222-222222222222";
const kabul = "33333333-3333-4333-8333-333333333333";
const day = (text: string) => new Date(text + "T12:00:00").getTime();
let revision = 0;
// 21 March 2026 is the first day of 1405 in Afghanistan.
function record(
  number: string,
  date: string,
  { direction = "sent", partner, ...other }: Partial<HawalaRecord> & { partner?: string } = {},
): HawalaRecord {
  const account = { name: "Partner", phone: "", ...(partner ? { relationship_id: partner } : {}) };
  const guest = { name: "Guest", phone: "" };
  revision++;
  return {
    id: crypto.randomUUID(),
    revision,
    number,
    direction,
    origin: "",
    destination: "هرات",
    district: "",
    sender: direction === "sent" ? guest : account,
    recipient: direction === "sent" ? account : guest,
    amount_minor: 100,
    currency: "AFN",
    occurred_at_ms: day(date),
    ...other,
  };
}
const rule = (change: Partial<HawalaNumbering> = {}) => ({ ...usualHawalaNumbering, ...change });
const next = (
  rows: HawalaRecord[],
  change: Partial<HawalaNumbering>,
  date = "2026-12-25",
  direction: HawalaRecord["direction"] = "sent",
  partner?: string,
) => nextHawalaNumber(rows, rule(change), record("x", date, { direction, partner }));

test("without a rule both directions keep counting as before", () => {
  const rows = [
    record("0099", "2026-12-20"),
    record("7", "2026-12-24"),
    record("A-500", "2026-12-24"),
    record("12", "2026-12-24", { direction: "received" }),
  ];
  for (const direction of ["sent", "received"] as const) {
    const expected = direction === "sent" ? "0100" : "13";
    assert.equal(hawalaNumber(rows, direction), expected);
    assert.equal(next(rows, {}, "2026-12-25", direction), expected);
    // A calendar says nothing on its own.
    assert.equal(next(rows, { calendar: "miladi" }, "2026-12-25", direction), expected);
  }
  assert.equal(next([], {}), "1");
  assert.ok(isUsualNumbering(rule({ revision: 4, calendar: "miladi" })));
  assert.ok(!isUsualNumbering(rule({ count: "book" })));
  assert.ok(!isUsualNumbering(rule({ digits: 2 })));
});

test("one count for the whole journal", () => {
  const rows = [record("41", "2026-12-20"), record("42", "2026-12-21", { direction: "received" })];
  assert.equal(next(rows, { count: "book" }), "43");
  assert.equal(next(rows, { count: "book" }, "2026-12-25", "received"), "43");
  // Used numbers are passed over, and a typed number starts the count over.
  rows.push(record("40", "2026-12-22"));
  assert.equal(next(rows, { count: "book" }), "43");
  rows.push(record("5", "2026-12-23", { direction: "received" }));
  assert.equal(next(rows, { count: "book" }), "6");
  // Letters for each direction don't split the count.
  const marked = { count: "book", sent: "S-", received: "R-" } as const;
  assert.equal(next(rows, marked), "S-6");
  rows.push(record("R-6", "2026-12-24", { direction: "received" }));
  assert.equal(next(rows, marked), "S-7");
  assert.equal(next(rows, marked, "2026-12-25", "received"), "R-7");
});

test("each partner has a count of their own in both directions", () => {
  const rows = [
    record("7", "2026-12-20", { partner: herat }),
    record("3", "2026-12-21", { partner: kabul }),
    record("19", "2026-12-22", { partner: herat, direction: "received" }),
    record("2", "2026-12-23"),
  ];
  const count = { count: "partner" } as const;
  assert.equal(next(rows, count, "2026-12-25", "sent", herat), "8");
  assert.equal(next(rows, count, "2026-12-25", "sent", kabul), "4");
  assert.equal(next(rows, count, "2026-12-25", "received", herat), "20");
  assert.equal(next(rows, count, "2026-12-25", "received", kabul), "1");
  assert.equal(next(rows, count), "3");
  // Two partners share a number, one partner never repeats it.
  const used = (number: string, partner: string | undefined, change = {}) =>
    hawalaNumberUsed(rows, rule(change), record(number, "2026-12-25", { partner }));
  assert.equal(used("7", kabul, count), false);
  assert.equal(used("7", herat, count), true);
  assert.equal(used("7", kabul), true);
  assert.equal(used("19", herat), false);
});

test("a partner's letters are typed once and then kept", () => {
  const rows = [
    record("7", "2026-12-20", { partner: herat }),
    record("HRT-12", "2026-12-21", { partner: herat }),
    record("3", "2026-12-22", { partner: kabul }),
    record("2026/0058", "2026-12-22", { partner: herat, direction: "received" }),
  ];
  const count = { count: "partner" } as const;
  assert.equal(next(rows, count, "2026-12-25", "sent", herat), "HRT-13");
  assert.equal(next(rows, count, "2026-12-25", "sent", kabul), "4");
  assert.equal(next(rows, count, "2026-12-25", "received", herat), "2026/0059");
  // Letters meant for a direction have no say here.
  assert.equal(next(rows, { ...count, sent: "KBL-" }, "2026-12-25", "sent", herat), "HRT-13");

  const yearly = { ...count, restart: "year" } as const;
  assert.equal(next(rows, yearly, "2026-12-25", "sent", herat), "HRT-1405/1");
  rows.push(record("HRT-1405/0008", "2026-12-23", { partner: herat }));
  assert.equal(next(rows, yearly, "2026-12-25", "sent", herat), "HRT-1405/0009");
  assert.equal(next(rows, yearly, "2027-03-22", "sent", herat), "HRT-1406/1");
  assert.equal(next(rows, { ...yearly, digits: 4 }, "2027-03-22", "sent", herat), "HRT-1406/0001");
  // A hawala entered late goes on with the count of its own year.
  rows.push(record("HRT-1406/1", "2027-03-22", { partner: herat }));
  assert.equal(next(rows, yearly, "2026-12-26", "sent", herat), "HRT-1405/0009");
  assert.equal(
    next(rows, { ...count, restart: "month" }, "2027-03-25", "sent", herat),
    "HRT-1406/01/1",
  );
});

test("a year or a month stands in front and starts again at 1", () => {
  const rows = [
    record("1404/0310", "2026-03-20"),
    record("1405/0001", "2026-03-21"),
    record("1405/0002", "2026-12-24"),
    record("1099", "2026-12-24"),
  ];
  const yearly = { restart: "year", digits: 4 } as const;
  assert.equal(next(rows, yearly), "1405/0003");
  assert.equal(next(rows, yearly, "2026-03-20"), "1404/0311");
  assert.equal(next(rows, yearly, "2027-03-22"), "1406/0001");
  assert.equal(next(rows, { ...yearly, calendar: "miladi" }), "2026/0001");
  assert.equal(next(rows, { ...yearly, restart: "month" }), "1405/10/0001");
  assert.equal(next(rows, { ...yearly, restart: "month", calendar: "miladi" }), "2026/12/0001");
  assert.equal(next(rows, { ...yearly, digits: 0 }, "2027-03-22"), "1406/1");
  assert.equal(next(rows, { ...yearly, sent: "KBL-", received: "IN" }), "KBL-1405/0001");
  assert.equal(next(rows, { ...yearly, received: "IN" }, "2026-12-25", "received"), "IN1405/0001");
  // Without the year the count goes on.
  assert.equal(next(rows.slice(0, 3), { count: "book" }), "0003");
});

test("letters in front continue the count that was there", () => {
  const rows = [record("1057", "2026-12-20"), record("1056", "2026-12-19")];
  assert.equal(next(rows, { sent: "KBL-" }), "KBL-1058");
  assert.equal(next(rows, { sent: "KBL-", digits: 6 }), "KBL-001058");
  assert.equal(next(rows, { digits: 6 }), "001058");
  // The newest hawala isn't always the highest number.
  assert.equal(next([...rows, record("1055", "2026-12-24")], { sent: "KBL-" }), "KBL-1058");
  rows.push(record("KBL-1058", "2026-12-21"));
  // A phone that doesn't know the letters yet doesn't disturb the count, and
  // its number is passed over.
  rows.push(record("1059", "2026-12-24"));
  assert.equal(next(rows, { sent: "KBL-" }), "KBL-1060");
  assert.equal(next(rows, { sent: "K" }), "K1060");
  assert.equal(next([...rows, record("K51", "2026-12-24")], { sent: "K5" }), "K52");
  assert.equal(next(rows, { received: "R" }, "2026-12-25", "received"), "R1");
});

test("a mistyped number doesn't push the count up for good", () => {
  const rows = [
    record("1057", "2026-12-20"),
    // Typed one digit too many, then corrected.
    record("1058", "2026-12-21", { previous_numbers: [{ number: "10588", direction: "sent" }] }),
  ];
  assert.equal(next(rows, { count: "book" }), "1059");
  // An older hawala entered late leaves the count alone.
  rows.push(record("900", "2026-11-01"));
  assert.equal(next(rows, { count: "book" }), "1059");
  // Old printed numbers stay reserved for their hawala.
  rows.push(record("10587", "2026-12-23"));
  assert.equal(next(rows, { count: "book" }), "10589");
  assert.equal(hawalaNumberUsed(rows, rule(), record("10588", "2026-12-25")), true);
  // Two hawalas of the same moment: the one saved last leads.
  assert.equal(
    next([record("4", "2026-12-20"), record("9", "2026-12-20")], { count: "book" }),
    "10",
  );
});

test("a correction keeps its number, also after the rule changed", () => {
  const first = record("7", "2026-12-20", { partner: herat });
  const second = record("7", "2026-12-21", { partner: kabul });
  const rows = [first, second];
  assert.equal(
    hawalaNumberUsed(rows, rule(), { ...first, destination: "x" } as HawalaRecord),
    false,
  );
  assert.equal(hawalaNumberUsed(rows, rule(), { ...first, number: "8" }), false);
  const moved = { ...first, recipient: second.recipient };
  assert.equal(hawalaNumberUsed(rows, rule(), moved), false);
  assert.equal(hawalaNumberUsed(rows, rule({ count: "partner" }), moved), true);
});

test("a suggestion changes only when the count does", () => {
  const at = (date: string, partner?: string, direction: HawalaRecord["direction"] = "sent") =>
    record("x", date, { partner, direction });
  const same = (change: Partial<HawalaNumbering>, a: HawalaRecord, b: HawalaRecord) =>
    sameHawalaCount(rule(change), a, b);
  assert.ok(same({}, at("2026-12-25"), at("2025-01-01", herat)));
  assert.ok(!same({}, at("2026-12-25"), at("2026-12-25", undefined, "received")));
  assert.ok(same({ count: "book" }, at("2026-12-25"), at("2026-12-25", undefined, "received")));
  assert.ok(
    !same(
      { count: "book", received: "R" },
      at("2026-12-25"),
      at("2026-12-25", undefined, "received"),
    ),
  );
  assert.ok(!same({ count: "partner" }, at("2026-12-25"), at("2026-12-25", herat)));
  assert.ok(same({ restart: "year" }, at("2026-12-25"), at("2026-03-21")));
  assert.ok(!same({ restart: "year" }, at("2026-12-25"), at("2026-03-20")));
  assert.ok(!same({ restart: "month" }, at("2026-12-25"), at("2026-12-20")));
});

test("letters are kept to what a number can contain", () => {
  assert.equal(hawalaPrefix(" KBL- "), "KBL-");
  assert.equal(hawalaPrefix("هرات"), "هرات");
  assert.equal(hawalaPrefix("ش۱۲"), "ش12");
  assert.equal(hawalaPrefix("A.b/c_1"), "A.b/c_1");
  assert.equal(hawalaPrefix(""), "");
  for (const bad of ["K B", "#1", "-K", "-", "a\u202eb", "x".repeat(13)])
    assert.equal(hawalaPrefix(bad), null, bad);
  assert.equal(next([], { sent: "x".repeat(12), restart: "month", digits: 8 }).length, 28);
  // A partner's number can grow past what fits.
  const long = record("x".repeat(31) + "9", "2026-12-24", { partner: herat });
  assert.equal(next([long], { count: "partner" }, "2026-12-25", "sent", herat), "");
});

test("a rule from a newer version leaves the usual numbers", () => {
  const saved = rule({ revision: 3, count: "partner", restart: "month", digits: 8, sent: "هرات" });
  assert.deepEqual(hawalaNumbering({ ...saved, later: true }), saved);
  for (const change of [
    { revision: -1 },
    { revision: 1.5 },
    { count: "currency" },
    { restart: "week" },
    { calendar: "qamari" },
    { digits: 9 },
    { digits: "4" },
    { sent: "K B" },
    { received: null },
  ])
    assert.equal(hawalaNumbering({ ...saved, ...change }), null, JSON.stringify(change));
  assert.equal(hawalaNumbering(null), null);
  assert.equal(hawalaNumbering(undefined), null);
});
