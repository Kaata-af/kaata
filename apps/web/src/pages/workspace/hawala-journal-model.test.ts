import assert from "node:assert/strict";
import { test } from "node:test";
import {
  hawalaCommissionCopy,
  hawalaCopy,
  hawalaRecord,
  type HawalaRecord,
} from "../../lib/mobile-domain";
import {
  allHawalas,
  daybookHawalaCash,
  journalCSV,
  journalView,
  mergeJournalRows,
  routeForDraft,
  routeKey,
  routeTitle,
  withUnsentHawalas,
  type JournalFilters,
} from "./hawala-journal-model";
import type { OutboxItem } from "../../lib/web-outbox";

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

test("unsent hawalas join their own journal once, and only those that count are added up", () => {
  const vault = crypto.randomUUID();
  const waiting = (number: string, more: object = {}) => {
    const { revision: _, ...input } = { ...sent, id: crypto.randomUUID(), number };
    return {
      id: crypto.randomUUID(),
      vault,
      state: "waiting",
      op: { action: "hawala", input },
      ...more,
    } as unknown as OutboxItem;
  };
  const shown = (...items: OutboxItem[]) =>
    withUnsentHawalas(rows, items, vault).map((row) => row.number + (row.unsent?.state ?? ""));
  const own = waiting("11");
  assert.deepEqual(shown(own), ["11waiting", "9", "010", "001"]);
  assert.deepEqual(shown(own, waiting("12")).slice(0, 2), ["12waiting", "11waiting"]);
  assert.deepEqual(shown({ ...own, vault: crypto.randomUUID() }), ["9", "010", "001"]);
  // Sent, but the journal has not been read again: no mark, and still there.
  assert.equal(shown({ ...own, state: "sent" })[0], "11");
  // The journal can have it although its answer was lost.
  const known = { ...own, state: "uncertain", op: { action: "hawala", input: sent } };
  assert.deepEqual(shown(known as unknown as OutboxItem), ["9", "010", "001"]);

  const mixed = withUnsentHawalas(
    rows,
    [
      own,
      waiting("12", { state: "refused", reason: "hawala_conflict" }),
      waiting("13", { deferred: true }),
    ],
    vault,
  );
  const all = journalView(mixed, allHawalas, "", today);
  assert.equal(all.visible.length, 6);
  const total = all.totals.find(({ currency }) => currency === "AFN")!;
  assert.equal(total.sent, BigInt(3 * sent.amount_minor));
  const csv = journalCSV(all.visible, "en");
  assert.match(csv, /"?11"?,/);
  assert.doesNotMatch(csv, /\b1[23]\b(?=[",])/);
});

test("a hawala is also found by the words its accounts carry, and every word has to match", () => {
  const notes = new Map([[other.id, new Map([["account", "برای نادر شاه، هرات"]])]]);
  const find = (query: string, filters: Partial<JournalFilters> = {}, own = notes) =>
    journalView(rows, { ...allHawalas, query, ...filters }, "", today, own).visible;
  assert.deepEqual(find("نادر"), [other]);
  assert.deepEqual(find("نادر وثيق ۰۰۱"), [other]);
  assert.deepEqual(find("نادر سیلاب"), []);
  assert.deepEqual(find("نادر", { direction: "received" }), []);
  assert.deepEqual(find("نادر", { currency: "USD" }), []);
  assert.deepEqual(find("سیلاب"), [sent, back]);
  assert.equal(find("  ").length, rows.length);
  assert.deepEqual(find("نادر", {}, new Map()), []);
});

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
  assert.deepEqual(filtered("mixed").totals, [
    { currency: "AFN", sent: 5606000n, received: 0n, commission: 0n },
  ]);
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
    { currency: "AFN", cashIn: 2803000n, cashOut: 2803000n, commission: 0n },
  ]);

  const switched = mergeJournalRows(records, [
    { ...cash, revision: 6, sender: cashOut.sender, recipient: cashIn.recipient },
    { ...legacy, revision: 7, sender: cash.sender },
    { ...cashOut, revision: 8, cancelled: true },
  ]);
  const updated = daybookHawalaCash(switched, allHawalas, today);
  assert.deepEqual(updated.totals, [
    { currency: "AFN", cashIn: 5606000n, cashOut: 0n, commission: 0n },
  ]);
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
    { currency: "AFN", cashIn: 2803000n, cashOut: 2803000n, commission: 0n },
    { currency: "USD", cashIn: 12345n, cashOut: 12345n, commission: 0n },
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
    [{ currency: "AFN", cashIn: 2803000n, cashOut: 0n, commission: 0n }],
  );
  assert.deepEqual(daybookHawalaCash(heads, { ...allHawalas, currency: "USD" }, today).totals, [
    cash.totals[1],
  ]);
  const adjusted = mergeJournalRows(heads, [
    { ...back, revision: 6, cancelled: true },
    { ...receipt, revision: 7, amount_minor: 31 },
  ]);
  assert.deepEqual(daybookHawalaCash(adjusted, allHawalas, today).totals, [
    { currency: "AFN", cashIn: 31n, cashOut: 2803000n, commission: 0n },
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
  assert.deepEqual(result.totals, [
    { currency: "USD", sent: 0n, received: 12345n, commission: 0n },
  ]);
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
    { currency: "AFN", sent: 2803000n, received: 0n, commission: 0n },
    { currency: "USD", sent: 0n, received: 12345n, commission: 0n },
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

test("a spreadsheet keeps the zeros and the year of a hawala number", () => {
  const cells = (number: string) => journalCSV([{ ...sent, number }], "en").split("\r\n")[1];
  for (const number of ["58", "KBL-1405/0058", "کابل-0058"])
    assert.ok(cells(number).startsWith(`"${number}","2`), number);
  for (const number of ["0058", "1405/0058", "2026/05/0012", "5-12"])
    assert.ok(cells(number).startsWith(`"=""${number}""","2`), number);
});

const senderPays: HawalaRecord = { ...sent, commission_minor: 1050, commission_payer: "sender" };
const recipientPays: HawalaRecord = {
  ...back,
  commission_minor: 321,
  commission_payer: "recipient",
};
const mixed: HawalaRecord = {
  ...other,
  amount_minor: 10051,
  commission_minor: 51,
  commission_payer: "sender",
  sender: { ...other.sender, relationship_id: crypto.randomUUID() },
};
const ledger: HawalaRecord = {
  ...mixed,
  id: crypto.randomUUID(),
  number: "600",
  revision: 5,
  recipient: { ...other.recipient, relationship_id: crypto.randomUUID() },
};
const cancelled: HawalaRecord = {
  ...senderPays,
  id: crypto.randomUUID(),
  number: "9999",
  revision: 6,
  cancelled: true,
};
const withFees = [senderPays, recipientPays, mixed, ledger, cancelled];

test("commissions are separate from journal volume and cash, including ledger-paid fees", () => {
  const journal = journalView(withFees, allHawalas, "", today);
  assert.deepEqual(journal.totals, [
    { currency: "AFN", sent: 2823102n, received: 0n, commission: 1152n },
    { currency: "USD", sent: 0n, received: 12345n, commission: 321n },
  ]);
  const filtered = journalView(withFees, { ...allHawalas, period: "today" }, route, today);
  assert.deepEqual(filtered.totals, [
    { currency: "AFN", sent: 2803000n, received: 0n, commission: 1050n },
  ]);
  const daybook = daybookHawalaCash(withFees, allHawalas, today);
  assert.deepEqual(daybook.totals, [
    { currency: "AFN", cashIn: 2804050n, cashOut: 2813051n, commission: 1101n },
    { currency: "USD", cashIn: 12345n, cashOut: 12024n, commission: 321n },
  ]);
  assert.deepEqual(
    daybook.movements.map(({ row, cashIn, cashOut }) => [row.id, cashIn, cashOut]),
    [
      [sent.id, 2804050n, 2803000n],
      [back.id, 12345n, 12024n],
      [other.id, 0n, 10051n],
    ],
  );
  const updated = mergeJournalRows(withFees, [
    { ...senderPays, revision: 7, commission_payer: "recipient" },
    { ...recipientPays, revision: 8, cancelled: true },
  ]);
  assert.deepEqual(daybookHawalaCash(updated, allHawalas, today).totals, [
    { currency: "AFN", cashIn: 2803000n, cashOut: 2812001n, commission: 1101n },
  ]);
});

test("journal CSV separates principal, fees, each settlement and actual cash without private details", () => {
  for (const lang of ["en", "fa", "ps"] as const) {
    const t = hawalaCopy[lang],
      fee = hawalaCommissionCopy[lang];
    const csv = journalCSV(withFees, lang);
    const [header, ...records] = csv.split("\r\n").map((line) =>
      line
        .split('","')
        .slice(8)
        .map((cell) => cell.replace(/"$/, "")),
    );
    assert.deepEqual(header, [
      t.amount,
      t.currency,
      fee.commission,
      fee.mode,
      fee.collect,
      fee.pay,
      t.cashIn,
      t.cashOut,
    ]);
    assert.deepEqual(records, [
      ["28030", "AFN", "10.50", fee.separate, "28040.50", "28030", "28040.50", "28030"],
      ["123.45", "USD", "3.21", fee.deducted, "123.45", "120.24", "123.45", "120.24"],
      ["100.51", "AFN", "0.51", fee.separate, "101.02", "100.51", "0", "100.51"],
      ["100.51", "AFN", "0.51", fee.separate, "101.02", "100.51", "0", "0"],
    ]);
    assert.doesNotMatch(csv, /عبدالرحیم|حبیب|0700|9999/);
    assert.ok(!csv.includes(mixed.sender.relationship_id!));
    assert.match(journalCSV([sent], lang), /"AFN","0","","28030","28030","28030","28030"$/);
  }
});
