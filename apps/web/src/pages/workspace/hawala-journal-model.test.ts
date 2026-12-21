import assert from "node:assert/strict";
import { test } from "node:test";
import { hawalaRecord, type HawalaRecord } from "../../lib/mobile-domain";
import {
  allHawalas,
  journalCSV,
  journalView,
  routeForDraft,
  routeKey,
  routeTitle,
  type JournalFilters,
} from "./hawala-journal-model";

const today = "2026-12-21";
const sent: HawalaRecord = {
  id: crypto.randomUUID(),
  number: "010",
  direction: "sent",
  revision: 2,
  origin: "کابل",
  destination: "مزار شریف",
  district: "بلخ",
  sender: { name: "سیلاب", phone: "0700 123 456", father_name: "عبدالرحیم" },
  recipient: { name: "قمرالله", phone: "", father_name: "حبیب" },
  amount_minor: 2803000,
  currency: "AFN",
  occurred_at_ms: new Date(2026, 11, 21, 9).getTime(),
};
const back: HawalaRecord = {
  ...sent,
  id: crypto.randomUUID(),
  number: "9",
  direction: "received",
  revision: 3,
  origin: "مزار  شريف",
  destination: "كابل",
  district: "",
  amount_minor: 12345,
  currency: "USD",
  occurred_at_ms: new Date(2026, 11, 20, 21).getTime(),
};
const other: HawalaRecord = {
  ...sent,
  id: crypto.randomUUID(),
  number: "001",
  revision: 1,
  destination: "خوست",
  district: "",
  occurred_at_ms: new Date(2026, 10, 30, 9).getTime(),
  sender: { name: "وثیق", phone: "" },
  recipient: { name: "علی", phone: "" },
};
const rows = [back, sent, other];
const route = routeKey(sent);
function view(filters: Partial<JournalFilters> = {}, selected = "") {
  return journalView(rows, { ...allHawalas, ...filters }, selected, today);
}

test("a route joins both directions while retaining the original trip, date order and currency totals", () => {
  const { visible, routes, totals, count } = view({}, route);
  assert.equal(count, 3);
  assert.deepEqual(
    routes.map((g) => g.count),
    [2, 1],
  );
  assert.equal(routes[0].latest.id, sent.id);
  assert.deepEqual(visible, [sent, back]);
  assert.deepEqual(totals, [
    { currency: "AFN", sent: 2803000n, received: 0n },
    { currency: "USD", sent: 0n, received: 12345n },
  ]);
  assert.equal(routeKey(sent), routeKey(back));
  assert.equal(routeTitle(sent), "کابل ↔ مزار شریف");
  assert.equal(
    routeTitle({ ...back, origin: sent.destination, destination: sent.origin }),
    routeTitle(sent),
  );
  assert.notEqual(routeKey({ ...sent, origin: "", destination: routeTitle(sent) }), route);
  assert.deepEqual(rows, [back, sent, other]);
});

test("route defaults reuse only the two cities, never the people, district or accounting choice", () => {
  assert.deepEqual(routeForDraft(rows, route, "sent"), {
    origin: sent.origin,
    destination: sent.destination,
  });
  assert.deepEqual(routeForDraft(rows, route, "received"), {
    origin: back.origin,
    destination: back.destination,
  });
  assert.deepEqual(routeForDraft([sent], route, "received"), {
    origin: sent.destination,
    destination: sent.origin,
  });
  const single = { ...sent, origin: "" };
  assert.deepEqual(routeForDraft([single], routeKey(single), "received"), {
    origin: "",
    destination: sent.destination,
  });
  assert.equal(routeForDraft(rows, "", "sent"), undefined);
});

test("father and phone search, mixed digit forms, directions and date windows compose", () => {
  assert.deepEqual(view({ query: "عبدالرحيم ۰۱۰ ۰۷۰۰۱۲۳۴۵۶" }).visible, [sent]);
  assert.deepEqual(view({ query: "حبيب ۱۲۳٫۴۵" }).visible, [back]);
  assert.deepEqual(view({ period: "today" }).visible, [sent]);
  assert.deepEqual(view({ period: "month", order: "oldest" }).visible, [back, sent]);
  assert.deepEqual(
    view({
      period: "custom",
      from: "2026-12-20",
      to: "2026-12-20",
      currency: "USD",
      direction: "received",
    }).visible,
    [back],
  );
  const empty = view({ query: "خوست" }, route);
  assert.equal(empty.visible.length, 0);
  assert.equal(empty.count, 1);
  assert.equal(empty.routes.find((group) => group.key === route)?.count, 0);
  assert.equal(view({ period: "custom", from: today, to: "2026-12-19" }).invalid, true);
  assert.deepEqual(view({ order: "number" }).visible, [sent, back, other]);
});

test("private metadata is optional, bounded and backward compatible", () => {
  assert.deepEqual(hawalaRecord(other), other);
  assert.deepEqual(hawalaRecord(sent), sent);
  assert.deepEqual(
    hawalaRecord({ ...other, sender: { ...other.sender, father_name: "  " } }),
    other,
  );
  for (const father_name of ["bad\nname", "\u202etest", "ش".repeat(101), null]) {
    assert.throws(() => hawalaRecord({ ...sent, sender: { ...sent.sender, father_name } }));
  }
});

test("spreadsheet export respects selected records and excludes private details, even beyond the first page", () => {
  const filtered = view({ currency: "USD" }, route);
  for (const lang of ["en", "fa", "ps"] as const) {
    const csv = journalCSV(filtered.visible, lang);
    assert.ok(csv.startsWith("\ufeff"));
    assert.equal(csv.split("\r\n").length, 2);
    assert.match(csv, /"123.45","USD"/);
    assert.doesNotMatch(csv, /عبدالرحیم|حبیب|0700|AFN|خوست/);
  }
  const many = Array.from({ length: 65 }, (_, i) => ({
    ...sent,
    number: String(i),
    sender: { ...sent.sender, name: '=A1,"x"' },
  }));
  const csv = journalCSV(many, "en");
  assert.equal(csv.split("\r\n").length, 66);
  assert.ok(csv.includes('"\'=A1,""x"""'));
});
