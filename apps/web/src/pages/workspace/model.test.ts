import assert from "node:assert/strict";
import { test } from "node:test";
import type { WebEntry, WebPerson } from "../../lib/web-ledger";
import {
  amountInput,
  balanceMap,
  defaultPersonEntryCurrency,
  endField,
  entryDate,
  entryTimestamp,
  eventTime,
  localDateValue,
  localTimeValue,
  minorUnits,
  money,
  personBalances,
  peopleInView,
  quoteRate,
  sharingBadge,
  statementCSV,
  totals,
} from "./model";

function person(id: string, extra: Partial<WebPerson> = {}): WebPerson {
  return {
    relationship_id: id,
    user_id: id,
    name: id,
    phone_e164: null,
    default_entry_currency: null,
    archived_at: null,
    read_only: false,
    read_only_reason: null,
    ...extra,
  };
}
function entry(
  id: string,
  person: string,
  amount: string,
  extra: Partial<WebEntry> = {},
): WebEntry {
  return {
    id,
    relationship_id: person,
    amount_afn: amount,
    currency: "AFN",
    type: "debt",
    note: null,
    created_at: 1700000000000,
    updated_at: 1700000000000,
    current_event_id: id,
    is_deleted: false,
    read_only: false,
    settled_at: null,
    ...extra,
  };
}

test("unused invitations appear pending before cancellation and never mask private statements", () => {
  const tab = {
    id: "unused",
    currency: "AFN",
    role: "a",
    history_order: "1",
    linked_at_ms: 5,
    closed_at_ms: null,
    recording_mode: "review",
    rev: 2,
    unjoined_invitation: true,
  } as const;
  const linked = person("Customer", {
    read_only: true,
    read_only_reason: "shared_tab",
    shared: { tabs: [tab], balances: [], pending_for_you: 0 },
  });
  const entries = [entry("one", "Customer", "29")];
  assert.equal(sharingBadge(linked), "invited");
  assert.throws(() => statementCSV(linked, entries));
  linked.shared!.tabs = [{ ...tab, unjoined_invitation: false }];
  assert.equal(sharingBadge(linked), "shared");
  linked.shared!.tabs = [{ ...tab, closed_at_ms: 7 }];
  assert.equal(sharingBadge(linked), null);
  assert.throws(() => statementCSV(linked, entries), "unjoined can still have shared entries");
  linked.shared!.unused_invitations_only = true;
  assert.match(statementCSV(linked, entries), /29/);
  linked.shared!.tabs.push({ ...tab, id: "second", unjoined_invitation: false });
  assert.equal(sharingBadge(linked), "shared");
  assert.throws(() => statementCSV(linked, entries), "a later invite can become active");
});

test("group filters preserve multi-group membership and removed people stay in their own list", () => {
  const rows = [
    person("B", { group_ids: ["first", "second"], last_entry_at: 30 }),
    person("A", { group_ids: ["first"], last_entry_at: 10 }),
    person("C", { last_entry_at: 20 }),
    person("D", { group_ids: ["second"], archived_at: 40 }),
  ];
  const list = (options: Parameters<typeof peopleInView>[5]) =>
    peopleInView(rows, new Map(), "", "all", "en", options).map((row) => row.name);
  assert.deepEqual(list({ group: "first", sort: "name_asc" }), ["A", "B"]);
  assert.deepEqual(list({ group: "second" }), ["B"]);
  assert.deepEqual(list({ group: null }), ["C"]);
  assert.deepEqual(list({ archived: true }), ["D"]);
});

test("a number finds the customer who carries it, then longer numbers, then phones", () => {
  const rows = [
    person("Karim", { phone_e164: "+93702512345", created_at: 9 }),
    person("Ahmad 125", { created_at: 5 }),
    person("احمد ۲۵", { created_at: 1 }),
    person("Safi 7", { phone_e164: "+93799999999" }),
    person("Shop 12 45"),
    person("Wali 10-25"),
  ];
  const find = (query: string) =>
    peopleInView(rows, new Map(), query, "all").map((row) => row.name);
  assert.deepEqual(find("25"), ["احمد ۲۵", "Wali 10-25", "Ahmad 125"]);
  assert.deepEqual(find("۲۵"), ["احمد ۲۵", "Wali 10-25", "Ahmad 125"]);
  assert.deepEqual(find("251"), ["Karim"]);
  assert.deepEqual(find("0702 512 345"), ["Karim"]);
  assert.deepEqual(find("+93 702512345"), ["Karim"]);
  assert.deepEqual(find("ahmad 1"), ["Ahmad 125"]);
  // Shops also write a number with a gap or a dash into the name.
  assert.deepEqual(find("12 45"), ["Shop 12 45"]);
  assert.deepEqual(find("۱۰-۲۵"), ["Wali 10-25"]);
  assert.equal(find("07").length, 6);
  assert.deepEqual(find("0701"), []);
});

test("disputed tallies stay in history but never inflate balances or credit exposure", () => {
  const rows = [
    entry("normal", "A", "12.34"),
    entry("disputed", "A", "999", { disputed_at: 10 }),
    entry("payment", "A", "2.34", { type: "payment" }),
  ];
  assert.equal(balanceMap(rows).get("A")?.get("AFN"), 1000n);
  assert.equal(rows.length, 3);
});

test("an event's day and time use the words and calendar of every other date", () => {
  const at = new Date(2026, 11, 26, 9, 5).getTime();
  assert.equal(eventTime(at, "en"), "26 Dec 2026, 09:05");
  assert.equal(eventTime(at, "fa"), "۲۶ دسمبر ۲۰۲۶، ۰۹:۰۵");
  assert.equal(eventTime(at, "ps"), "۲۶ دسمبر ۲۰۲۶، ۰۹:۰۵");
});

test("explicit tally times preserve untouched milliseconds and reject impossible or future times", () => {
  const original = new Date(2025, 2, 15, 10, 42, 33, 123).getTime();
  const opened = Date.now();
  assert.equal(
    entryTimestamp(localDateValue(original), opened, original, localTimeValue(original)),
    original,
  );
  assert.equal(
    entryTimestamp("2025-03-15", opened, original, "09:30"),
    new Date(2025, 2, 15, 9, 30).getTime(),
  );
  assert.equal(entryTimestamp("2025-03-15", opened, original, "25:00"), null);
  assert.equal(entryTimestamp("2025-03-15", opened, original, "10:60"), null);
  const now = new Date();
  if (now.getHours() < 23) {
    assert.equal(entryTimestamp(localDateValue(), opened, undefined, "23:59"), null);
  }
});

test("two amounts say their rate like a board in Kabul, and mark a rounded one", () => {
  assert.equal(quoteRate("USD", 100, "AFN", 6755), "1 USD = 67.55 AFN");
  assert.equal(quoteRate("AFN", 6755, "USD", 100), "1 USD = 67.55 AFN");
  // Rupees and toman are counted by the thousand, whichever way they go.
  assert.equal(quoteRate("AFN", 11_800, "PKR", 50_000), "1,000 PKR = 236 AFN");
  assert.equal(quoteRate("PKR", 50_000, "AFN", 11_800), "1,000 PKR = 236 AFN");
  assert.equal(quoteRate("IRT", 1_000_000, "AFN", 235), "1,000 IRT = 0.235 AFN");
  // Without afghanis, the dearer money of the two is the one.
  assert.equal(quoteRate("USD", 100, "PKR", 28_450), "1 USD = 284.5 PKR");
  assert.equal(quoteRate("EUR", 100, "USD", 107.03), "1 EUR = 1.0703 USD");
  assert.equal(quoteRate("AFN", 1000, "USD", 15), "1 USD ≈ 66.6667 AFN");
  assert.equal(quoteRate("AFN", 0, "USD", 15), "");
});

test("ledger totals preserve cents, direction, and currency without adding shared or archived balances", () => {
  const rows = [
    entry("a", "Ahmad", "0.10"),
    entry("b", "Ahmad", "0.20"),
    entry("c", "Wahid", "12.34", { type: "payment" }),
    entry("d", "Ahmad", "100", { currency: "USD" }),
    entry("e", "Ahmad", "999", { is_deleted: true }),
    entry("f", "Shared", "900"),
    entry("g", "Archived", "100"),
  ];
  const people = [
    person("Ahmad"),
    person("Wahid"),
    person("Shared", { read_only: true, read_only_reason: "shared_tab" }),
    person("Archived", { archived_at: 1 }),
  ];
  const balances = balanceMap(rows);
  assert.equal(balances.get("Ahmad")?.get("AFN"), 30n);
  assert.deepEqual(totals(people, balances, "AFN"), [
    { currency: "AFN", collect: 30n, pay: 1234n },
    { currency: "USD", collect: 10000n, pay: 0n },
  ]);
  assert.equal(balances.get("Ahmad")?.get("USD"), 10000n);
  assert.equal(money(100_000_000_000_031n), "1,000,000,000,000.31");
  assert.equal(minorUnits("-12.34"), -1234n);
});

test("mixed directions remain separate in totals and qualify for either balance filter", () => {
  const people = [person("Mixed"), person("Other"), person("Zero"), person("Empty")];
  const balances = balanceMap([
    entry("1", "Mixed", "100"),
    entry("2", "Mixed", "100", { currency: "USD", type: "payment" }),
    entry("3", "Other", "100", { type: "payment" }),
    entry("4", "Zero", "20", { currency: "EUR" }),
    entry("5", "Zero", "20", { currency: "EUR", type: "payment" }),
  ]);
  assert.deepEqual(totals(people, balances, "AFN"), [
    { currency: "AFN", collect: 10000n, pay: 10000n },
    { currency: "USD", collect: 0n, pay: 10000n },
  ]);
  const names = (filter: "collect" | "pay" | "settled") =>
    peopleInView(people, balances, "", filter).map((row) => row.name);
  assert.deepEqual(names("collect"), ["Mixed"]);
  assert.deepEqual(names("pay"), ["Mixed", "Other"]);
  assert.deepEqual(names("settled"), ["Empty", "Zero"]);
  assert.deepEqual(personBalances(balances, "Mixed", "USD"), [
    { currency: "USD", balance: -10000n },
    { currency: "AFN", balance: 10000n },
  ]);
});

test("authoritative shared balances enter totals and filters once without proposed amounts", () => {
  const shared = person("Shared", {
    read_only: true,
    read_only_reason: "shared_tab",
    shared: {
      tabs: [],
      balances: [
        { currency: "AFN", recorded: "12.34", confirmed: "10", pending: "99" },
        { currency: "USD", recorded: "-3", confirmed: "-3", pending: "0" },
      ],
      pending_for_you: 1,
    },
  });
  const unknown = person("Unknown", { read_only: true, read_only_reason: "shared_tab" });
  const people = [shared, unknown];
  const balances = balanceMap([entry("old", "Shared", "500")], people);
  assert.deepEqual(totals(people, balances, "AFN"), [
    { currency: "AFN", collect: 1234n, pay: 0n },
    { currency: "USD", collect: 0n, pay: 300n },
  ]);
  assert.deepEqual(peopleInView(people, balances, "", "collect"), [shared]);
  assert.deepEqual(peopleInView(people, balances, "", "pay"), [shared]);
  assert.deepEqual(peopleInView(people, balances, "", "settled"), []);
});

test("person currencies retain zero history but omit unused or wholly deleted denominations", () => {
  const balances = balanceMap([
    entry("1", "A", "12.34", { currency: "USD" }),
    entry("2", "A", "12.34", { currency: "USD", type: "payment" }),
    entry("3", "A", "0.01", { currency: "EUR" }),
    entry("4", "A", "999", { currency: "PKR", is_deleted: true }),
    entry("5", "Deleted", "1", { currency: "USD", is_deleted: true }),
  ]);
  assert.deepEqual(personBalances(balances, "A", "AFN"), [
    { currency: "EUR", balance: 1n },
    { currency: "USD", balance: 0n },
  ]);
  assert.deepEqual(personBalances(balances, "Deleted", "AFN"), [{ currency: "AFN", balance: 0n }]);
  assert.deepEqual(totals([person("A")], balances, "AFN"), [
    { currency: "EUR", collect: 1n, pay: 0n },
  ]);
  assert.deepEqual(totals([person("Deleted")], balances, "AFN"), [
    { currency: "AFN", collect: 0n, pay: 0n },
  ]);
  assert.deepEqual(totals([], new Map(), "USD"), [{ currency: "USD", collect: 0n, pay: 0n }]);
});

test("recent ordering uses current business dates, new-contact creation, and explicit settlement", () => {
  const rows = [
    person("older", { created_at: 10, last_entry_at: 100 }),
    person("latest", { created_at: 1, last_entry_at: 400 }),
    person("new-contact", { created_at: 500, last_entry_at: null }),
    person("settled", { created_at: 5, last_entry_at: 900, is_settled: true }),
    person("unknown"),
  ];
  const ordered = (people: WebPerson[]) =>
    peopleInView(people, new Map(), "", "all").map((row) => row.relationship_id);
  assert.deepEqual(ordered(rows), ["new-contact", "latest", "older", "unknown", "settled"]);
  // The live projection changes latest activity on deletion or a business-date
  // correction. The browser sorts that fresh metadata, never a cached write time.
  const removedLatest = rows.map((row) =>
    row.relationship_id === "latest" ? { ...row, last_entry_at: null } : row,
  );
  assert.deepEqual(ordered(removedLatest), [
    "new-contact",
    "older",
    "latest",
    "unknown",
    "settled",
  ]);
  const backdated = rows.map((row) =>
    row.relationship_id === "latest" ? { ...row, last_entry_at: 50 } : row,
  );
  assert.deepEqual(ordered(backdated), ["new-contact", "older", "latest", "unknown", "settled"]);
  assert.equal(rows[0].relationship_id, "older", "sorting must not mutate its source");
});

test("hidden settled customers remain searchable and reappear when the account reopens", () => {
  const hidden = person("hidden", { name: "Ahmad", phone_e164: "+93700000000", is_settled: true });
  const shown = person("shown", { is_settled: true });
  const options = { hiddenSettledIds: new Set(["hidden"]) };
  assert.deepEqual(peopleInView([hidden, shown], new Map(), "", "all", "en", options), [shown]);
  const kept = { ...options, keepSettledIds: new Set(["hidden"]) };
  assert.deepEqual(peopleInView([hidden], new Map(), "", "all", "en", kept), [hidden]);
  assert.deepEqual(peopleInView([hidden], new Map(), "", "settled", "en", kept), [hidden]);
  assert.deepEqual(peopleInView([hidden], new Map(), "Ahmad", "all", "en", options), [hidden]);
  assert.deepEqual(peopleInView([hidden], new Map(), "۷۰۰", "all", "fa", options), [hidden]);
  const reopened = { ...hidden, is_settled: false };
  assert.deepEqual(peopleInView([reopened], new Map(), "", "all", "en", options), [reopened]);
});

test("equal activity uses localized numeric names and stable user identity", () => {
  const rows = [
    person("ten", { name: "دکان ۱۰", created_at: 100 }),
    person("two-b", { user_id: "b", name: "دکان ۲", created_at: 100 }),
    person("two-a", { user_id: "a", name: "دکان ۲", created_at: 100 }),
  ];
  assert.deepEqual(
    peopleInView(rows, new Map(), "", "all", "fa").map((row) => row.relationship_id),
    ["two-a", "two-b", "ten"],
  );
  assert.equal(peopleInView(rows, new Map(), "10", "all", "fa")[0].relationship_id, "ten");
});

test("new entries choose the enabled person override or sole live historical currency", () => {
  const contact = person("A");
  const ledger = {
    default_entry_currency: "AFN",
    enabled_currencies: ["AFN", "USD"],
    entries: [
      entry("1", "A", "10", { currency: "USD", read_only: true, settled_at: 1 }),
      entry("2", "A", "10", {
        currency: "USD",
        type: "payment",
        read_only: true,
        settled_at: 1,
      }),
      entry("3", "A", "10", { currency: "AFN", is_deleted: true }),
      entry("4", "Other", "10", { currency: "AFN" }),
    ],
  };
  assert.equal(defaultPersonEntryCurrency(ledger, contact), "USD", "zero settled history counts");
  assert.equal(
    defaultPersonEntryCurrency(ledger, { ...contact, default_entry_currency: "AFN" }),
    "AFN",
    "explicit enabled override wins over history",
  );
  for (const override of ["EUR", "usd"])
    assert.equal(
      defaultPersonEntryCurrency(ledger, { ...contact, default_entry_currency: override }),
      "AFN",
      "disabled or invalid explicit preference falls back instead of inferring",
    );
  assert.equal(
    defaultPersonEntryCurrency(
      { ...ledger, entries: [...ledger.entries, entry("5", "A", "1")] },
      contact,
    ),
    "AFN",
    "several recorded currencies use the book default",
  );
  assert.equal(defaultPersonEntryCurrency(ledger, person("Empty")), "AFN");
  assert.equal(
    defaultPersonEntryCurrency({ ...ledger, enabled_currencies: ["AFN"] }, contact),
    "AFN",
    "disabled history does not return to the new-entry picker",
  );
});

test("Dari and Arabic amounts accept cents and reject ambiguous grouping or rounding", () => {
  assert.equal(amountInput("۱۲٫۳۴"), "12.34");
  assert.equal(amountInput("١٢,٥"), "12.50");
  assert.equal(amountInput(".29"), "0.29");
  for (const invalid of ["0", "-1", "1,234", "1.234", "1e3", "Infinity", "10000000000"])
    assert.equal(amountInput(invalid), null);
});

test("unknown shared balances cannot appear settled and contact search normalizes local digits", () => {
  const people = [
    person("Ahmad", { phone_e164: "+93700123456" }),
    person("Shared", { read_only: true, read_only_reason: "shared_tab" }),
  ];
  assert.deepEqual(
    peopleInView(people, new Map(), "", "settled").map((p) => p.name),
    ["Ahmad"],
  );
  assert.equal(peopleInView(people, new Map(), "۷۰۰", "all")[0].name, "Ahmad");
});

test("statement CSV uses business dates even when a tally was entered later", () => {
  const csv = statementCSV(person("a"), [
    entry("1", "a", "12", { created_at: 200, recorded_at_ms: 200, note: "second" }),
    entry("2", "a", "10", { created_at: 100, recorded_at_ms: 300, note: "first" }),
  ]);
  assert.ok(csv.indexOf("first") >= 0 && csv.indexOf("first") < csv.indexOf("second"));
});

test("CSV identifies current, settled and disputed history across currencies and safely localizes exports", () => {
  const contact = person("a", { name: '=HYPERLINK("bad")' });
  const rows = [
    entry("1", "a", "10.50", { note: '+danger,\nquoted"' }),
    entry("2", "a", "5", { currency: "USD", type: "payment", settled_at: 10 }),
    entry("3", "a", "99", { is_deleted: true }),
    entry("4", "other", "999"),
    entry("5", "a", "7.25", { currency: "EUR", disputed_at: 12 }),
    entry("6", "a", "3.75", { currency: "GBP", type: "payment", settled_at: 10, disputed_at: 12 }),
  ];
  const csv = statementCSV(contact, rows);
  assert.ok(csv.startsWith('\ufeff"Person","Date","Type","Amount","Currency","Note","Status"\r\n'));
  assert.ok(csv.includes("'" + '=HYPERLINK(""bad"")'));
  assert.ok(csv.includes("'+danger,"));
  assert.ok(csv.includes('"10.50","AFN"'));
  assert.ok(csv.includes('"5","USD"'));
  assert.ok(csv.includes('"7.25","EUR","","Disputed"'));
  assert.ok(
    csv.includes('"3.75","GBP","","Disputed"'),
    "a disputed settled row must still be flagged as disputed",
  );
  assert.equal(csv.match(/,"Current"(?:\r\n|$)/g)?.length, 1);
  assert.equal(csv.match(/,"Settled"(?:\r\n|$)/g)?.length, 1);
  assert.equal(csv.match(/,"Disputed"(?:\r\n|$)/g)?.length, 2);
  assert.ok(!csv.includes('"99"') && !csv.includes('"999"'));
  for (const [locale, statusHeader, current, settled, disputed, gave, received] of [
    ["fa", "وضعیت", "جاری", "تصفیه‌شده", "مورد اختلاف", "دادم", "گرفتم"],
    ["ps", "حالت", "اوسنی", "تصفیه شوی", "لانجمن", "ورکړل", "واخیستل"],
  ] as const) {
    const localized = statementCSV(contact, rows, locale);
    assert.ok(localized.includes(`,"${statusHeader}"\r\n`));
    for (const label of [current, settled, disputed, gave, received])
      assert.ok(localized.includes(`"${label}"`));
    assert.ok(localized.includes('"7.25","EUR","",' + `"${disputed}"`));
    assert.ok(localized.includes("'" + '=HYPERLINK(""bad"")'));
    assert.ok(localized.includes("'+danger,"));
    assert.ok(!localized.includes('"99"') && !localized.includes('"999"'));
  }
  assert.throws(() => statementCSV(person("shared", { read_only_reason: "shared_tab" }), []));
});

test("authorized CSV shows the hawala description on the line above its reference", () => {
  const contact = person("ahmad");
  const rows = [
    entry("linked", "ahmad", "3500", {
      note: "حواله #35",
      hawala_id: "hawala",
      hawala_description: {
        sender: "احمد",
        recipient: "محمود",
        sender_account: true,
        recipient_account: true,
        destination: "هرات",
      },
    }),
    entry("older", "ahmad", "120", { note: "حواله #16", hawala_id: "older-hawala" }),
  ];
  const full = statementCSV(contact, rows, "fa", true);
  assert.match(full, /"از حساب احمد به حساب محمود · هرات\nحواله #35"/);
  assert.match(full, /"حواله #16"/);
  const withoutDetails = statementCSV(contact, rows, "fa");
  assert.match(withoutDetails, /"حواله #35"/);
  assert.doesNotMatch(withoutDetails, /محمود|هرات/);
});

test("entry dates reject rollover and future dates while preserving local calendar days", () => {
  assert.equal(entryDate("2026-02-30"), null);
  assert.equal(entryDate("9999-01-01"), null);
  assert.equal(entryDate("garbage"), null);
  const value = entryDate("2020-02-29");
  assert.notEqual(value, null);
  assert.equal(localDateValue(value!), "2020-02-29");
});

test("new entries after a same-day settlement retain their time and stable retry identity", () => {
  const openedAt = new Date(2020, 1, 29, 17, 30).getTime();
  const settledAt = new Date(2020, 1, 29, 14, 0).getTime();
  const first = entryTimestamp("2020-02-29", openedAt);
  assert.equal(first, openedAt);
  assert.ok(first! > settledAt);
  assert.equal(entryTimestamp("2020-02-29", openedAt), first);
  const original = new Date(2020, 1, 29, 16, 15).getTime();
  assert.equal(entryTimestamp("2020-02-29", openedAt, original), original);
  assert.equal(entryTimestamp("2020-02-28", openedAt), entryDate("2020-02-28"));
});

test("Enter in the fields of a list never sends the form around them", () => {
  const press = (key: string, tagName: string) => {
    let stopped = false;
    endField({ key, target: { tagName } as Element, preventDefault: () => void (stopped = true) });
    return stopped;
  };
  assert.equal(press("Enter", "INPUT"), true);
  assert.equal(press("5", "INPUT"), false);
  // A button still does what it says.
  assert.equal(press("Enter", "BUTTON"), false);
});
