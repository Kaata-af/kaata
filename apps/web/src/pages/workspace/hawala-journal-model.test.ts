import assert from "node:assert/strict";
import { test } from "node:test";
import { hawalaRecord, type HawalaRecord } from "../../lib/mobile-domain";
import {
  allHawalas,
  daybookHawalaCash,
  journalCSV,
  journalView,
  mergeJournalRows,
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

test("the month filter follows the selected calendar and custom ranges always use local business dates", () => {
  const dated = (month: number, day: number) => ({
    ...sent,
    id: crypto.randomUUID(),
    occurred_at_ms: new Date(2026, month - 1, day).getTime(),
  });
  const before = dated(3, 20),
    newYear = dated(3, 21),
    april = dated(4, 1);
  const records = [before, newYear, april];
  const filters = { ...allHawalas, period: "month" as const };
  const end = "2026-04-01";
  assert.deepEqual(journalView(records, { ...filters, calendar: "shamsi" }, "", end).visible, [
    april,
    newYear,
  ]);
  assert.deepEqual(journalView(records, { ...filters, calendar: "miladi" }, "", end).visible, [
    april,
  ]);
  for (const calendar of ["shamsi", "miladi"] as const) {
    const custom = {
      ...filters,
      period: "custom" as const,
      from: "2026-03-21",
      to: "2026-03-31",
      calendar,
    };
    assert.deepEqual(journalView(records, custom, "", end).visible, [newYear]);
    assert.deepEqual(
      daybookHawalaCash(records, custom, end).movements.map((item) => item.row),
      [newYear],
    );
  }
});

test("filters and Daybook follow settlement on each side, independently of saved identities", () => {
  const sender = { ...sent.sender, relationship_id: crypto.randomUUID() };
  const recipient = { ...sent.recipient, relationship_id: crypto.randomUUID() };
  const cash = {
    ...sent,
    sender: { ...sender, settlement: "cash" as const },
    recipient: { ...recipient, settlement: "cash" as const },
  };
  const cashIn = {
    ...cash,
    id: crypto.randomUUID(),
    revision: 3,
    recipient: { ...recipient, settlement: "ledger" as const },
  };
  const cashOut = {
    ...cash,
    id: crypto.randomUUID(),
    revision: 4,
    sender: { ...sender, settlement: "ledger" as const },
  };
  const legacy = { ...sent, id: crypto.randomUUID(), revision: 5, sender, recipient };
  const records = [cash, cashIn, cashOut, legacy];
  const filtered = (method: JournalFilters["method"]) =>
    journalView(records, { ...allHawalas, method }, route, today);
  assert.deepEqual(filtered("ledger").visible, [legacy]);
  assert.deepEqual(filtered("cash").visible, [cash]);
  assert.deepEqual(filtered("mixed").visible, [cashOut, cashIn]);
  assert.deepEqual(filtered("mixed").totals, [{ currency: "AFN", sent: 5606000n, received: 0n }]);
  assert.equal(filtered("mixed").routes[0].count, 2);
  const daybook = daybookHawalaCash(records, allHawalas, today);
  assert.deepEqual(
    daybook.movements.map(({ row, cashIn, cashOut }) => [row.id, cashIn, cashOut]),
    [
      [cashOut.id, 0n, 2803000n],
      [cashIn.id, 2803000n, 0n],
      [cash.id, 2803000n, 2803000n],
    ],
  );
  assert.deepEqual(daybookHawalaCash(records, { ...allHawalas, method: "mixed" }, today).totals, [
    { currency: "AFN", cashIn: 2803000n, cashOut: 2803000n },
  ]);

  const switched = mergeJournalRows(records, [
    { ...cash, revision: 6, sender: cashOut.sender, recipient: cashIn.recipient },
    { ...legacy, revision: 7, sender: cash.sender },
    { ...cashOut, revision: 8, cancelled: true },
  ]);
  const updated = daybookHawalaCash(switched, allHawalas, today);
  assert.deepEqual(updated.totals, [{ currency: "AFN", cashIn: 5606000n, cashOut: 0n }]);
  assert.deepEqual(
    updated.movements.map(({ row }) => row.id),
    [legacy.id, cashIn.id],
  );
});

test("daybook derives only active cash legs and keeps results separate by date and currency", () => {
  const account = { ...sent.sender, relationship_id: crypto.randomUUID() };
  const receipt = { ...sent, recipient: account };
  const payout = { ...other, sender: account };
  const privateOnly = {
    ...sent,
    id: crypto.randomUUID(),
    sender: account,
    recipient: { ...account, relationship_id: crypto.randomUUID() },
  };
  const cancelled = { ...sent, id: crypto.randomUUID(), cancelled: true };
  const heads = [receipt, payout, privateOnly, cancelled, back];
  const cash = daybookHawalaCash(heads, allHawalas, today);
  assert.deepEqual(cash.totals, [
    { currency: "AFN", cashIn: 2803000n, cashOut: 2803000n },
    { currency: "USD", cashIn: 12345n, cashOut: 12345n },
  ]);
  assert.deepEqual(
    cash.movements.map(({ row, cashIn, cashOut }) => [row.id, cashIn, cashOut]),
    [
      [receipt.id, 2803000n, 0n],
      [back.id, 12345n, 12345n],
      [payout.id, 0n, 2803000n],
    ],
  );
  assert.deepEqual(
    daybookHawalaCash(heads, { ...allHawalas, period: "today", query: "۰۱۰" }, today).totals,
    [{ currency: "AFN", cashIn: 2803000n, cashOut: 0n }],
  );
  assert.deepEqual(daybookHawalaCash(heads, { ...allHawalas, currency: "USD" }, today).totals, [
    cash.totals[1],
  ]);
  const adjusted = mergeJournalRows(heads, [
    { ...back, revision: 6, cancelled: true },
    { ...receipt, revision: 7, amount_minor: 31 },
  ]);
  assert.deepEqual(daybookHawalaCash(adjusted, allHawalas, today).totals, [
    { currency: "AFN", cashIn: 31n, cashOut: 2803000n },
  ]);
});

test("refresh merges edited heads by ID and keeps a cancellation visible but out of totals, exports, and defaults", () => {
  const edit = { ...sent, revision: 4, number: "2121", amount_minor: 123 };
  const cancel = { ...edit, revision: 5, cancelled: true };
  const previous_numbers = [{ direction: sent.direction, number: sent.number }];
  assert.deepEqual(mergeJournalRows(rows, [edit]), [{ ...edit, previous_numbers }, back, other]);
  const heads = mergeJournalRows(rows, [edit, cancel, sent]);
  assert.deepEqual(heads, [{ ...cancel, previous_numbers }, back, other]);
  assert.deepEqual(mergeJournalRows(heads, [edit]), heads);
  const result = journalView(heads, allHawalas, route, today);
  assert.deepEqual(result.visible, [{ ...cancel, previous_numbers }, back]);
  assert.deepEqual(result.totals, [{ currency: "USD", sent: 0n, received: 12345n }]);
  assert.doesNotMatch(journalCSV(result.visible, "en"), /2121/);
  assert.equal(routeForDraft([cancel], route, "sent"), undefined);
});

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
