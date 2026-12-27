import assert from "node:assert/strict";
import { test } from "node:test";
import type { WebTab, WebTabEntry, WebTabResponse, WebTabSettlement } from "../../lib/web-tabs";
import {
  claimSharedDueOffer,
  sharedDueOfferEntry,
  sharedDueTimestamp,
  sharedDirectionFor,
  sharedAccountCanStart,
  sharedContactActive,
  sharedHistoryCSV,
  sharedPeriodHistory,
  sharedPeriodCanSettle,
} from "./shared-tallies-model";
import { sharedTalliesCopy } from "./shared-tallies-copy";
import { NO_FACTS, recordView } from "../../lib/mobile-domain";
import { settledOn, sharedRecord, tallyPlaces } from "./tally-entry";
import { book, customer, sharedRow, sharedTab } from "./tally-fixture";
import type { WebEntry, WebPerson, WebSharedBinding } from "../../lib/web-ledger";

const tab = {
  you: "b",
  access: { append: true, review: true, void: true, settle: true, manage: true },
} as WebTab;
const entry = {
  id: "entry",
  seq: 3,
  kind: "entry",
  status: "pending",
  created_by: "a",
  voided_by_entry_id: null,
} as WebTabEntry;

test("archived books and contacts cannot mutate shared tallies", () => {
  assert.equal(sharedContactActive({ archived_at_ms: null }, { archived_at: null }), true);
  assert.equal(sharedContactActive({ archived_at_ms: 1 }, { archived_at: null }), false);
  assert.equal(sharedContactActive({ archived_at_ms: null }, { archived_at: 1 }), false);
});

test("sharing can restart after closed periods while unknown and active links stay guarded", () => {
  const contact = {
    read_only_reason: "shared_tab" as const,
    shared: { tabs: [{ closed_at_ms: 1 } as WebSharedBinding], balances: [], pending_for_you: 0 },
  };
  assert.equal(sharedAccountCanStart(contact), true);
  assert.equal(
    sharedAccountCanStart({
      ...contact,
      shared: { ...contact.shared, tabs: [{ closed_at_ms: null } as WebSharedBinding] },
    }),
    false,
  );
  assert.equal(sharedAccountCanStart({ ...contact, shared: null }), false);
  assert.equal(sharedAccountCanStart({ read_only_reason: null, shared: null }), true);
});

test("settlement requires both unified and selected-period zero balances without proposals", () => {
  const period = {
    tab: { ...tab, recorded_balance: { a: "0", b: "0" } },
    entries: [{ ...entry, status: "accepted" }],
    settlements: [],
    full: true,
  } as WebTabResponse;
  assert.equal(sharedPeriodCanSettle(period, "0", "0"), true);
  assert.equal(
    sharedPeriodCanSettle(
      { ...period, tab: { ...period.tab, recorded_balance: { a: "100", b: "-100" } } },
      "0",
      "0",
    ),
    false,
  );
  assert.equal(sharedPeriodCanSettle(period, "100", "0"), false);
  assert.equal(sharedPeriodCanSettle({ ...period, entries: [entry] }, "0", "0"), false);
});

test("shared transfers reverse correctly for party B", () => {
  assert.equal(sharedDirectionFor("a", "debt"), "a_to_b");
  assert.equal(sharedDirectionFor("a", "payment"), "b_to_a");
  assert.equal(sharedDirectionFor("b", "debt"), "b_to_a");
  assert.equal(sharedDirectionFor("b", "payment"), "a_to_b");
});

test("only a freshly saved first tally earns an offer across all shared periods and currencies", () => {
  const opening = { ...entry, id: "opening", kind: "opening" } as WebTabEntry;
  const current = { tab, entries: [opening, { ...entry, created_by: tab.you }], full: true };
  assert.equal(sharedDueOfferEntry([current], current, entry.id, 0), entry.id);
  assert.equal(sharedDueOfferEntry([current], { ...current, entries: [entry] }, entry.id, 0), "");
  assert.equal(sharedDueOfferEntry([current], current, "", 0), "");
  assert.equal(sharedDueOfferEntry([current], current, opening.id, 0), "");
  assert.equal(sharedDueOfferEntry([current], { ...current, full: false }, entry.id, 0), "");
  const prior = {
    tab: { ...tab, closed_at_ms: 1, currency: "USD" },
    entries: [{ ...entry, id: "old", voided_by_entry_id: "void" }],
    full: true,
  };
  assert.equal(sharedDueOfferEntry([current, prior], current, entry.id, 0), "");
});

test("a confirmed clearing starts a new offer window in that tab even for backdated tallies", () => {
  const past = {
    ...entry,
    id: "old",
    seq: 4,
    occurred_at_ms: 5000,
    status: "accepted",
  } as WebTabEntry;
  const voided = { ...entry, id: "voided", seq: 5, voided_by_entry_id: "void" };
  const disputed = { ...entry, id: "disputed", seq: 6, status: "disputed" } as WebTabEntry;
  const fresh = { ...entry, seq: 8, created_by: tab.you, occurred_at_ms: 1000 };
  const later = { ...fresh, id: "second", seq: 9 };
  const current = {
    tab,
    entries: [later, past, fresh, voided, disputed],
    settlements: [{ id: "line", through_seq: 4 } as WebTabSettlement],
    full: true,
  };
  const other = { tab: { ...tab, currency: "USD" }, entries: [past], full: true };
  assert.equal(sharedDueOfferEntry([current, other], current, fresh.id, 4), fresh.id);
  assert.equal(sharedDueOfferEntry([current, other], current, later.id, 4), "");
  assert.equal(sharedDueOfferEntry([current, other], current, past.id, 4), "");
  assert.equal(sharedDueOfferEntry([current, other], other, fresh.id, 4), "");
  assert.equal(sharedDueOfferEntry([current, other], current, fresh.id, 8), "");
  assert.equal(
    sharedDueOfferEntry([current], { ...current, tab: { ...tab, closed_at_ms: 1 } }, fresh.id, 4),
    "",
  );
});

test("the browser limits first-use offers per account and separately tracks each settled chapter", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  const values = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
  Object.defineProperty(globalThis, "window", { configurable: true, value: { localStorage } });
  try {
    assert.equal(claimSharedDueOffer("me", "tab", 0, 1), true);
    assert.equal(claimSharedDueOffer("me", "tab", 0, 86_400_000), false);
    assert.equal(claimSharedDueOffer("other", "tab", 0, 2), true);
    assert.equal(claimSharedDueOffer("me", "tab", 0, 86_400_001), true);
    assert.equal(claimSharedDueOffer("me", "tab", 4, 2), true);
    assert.equal(claimSharedDueOffer("me", "tab", 4, 3), false);
    assert.equal(claimSharedDueOffer("me", "tab", 8, 3), true);
    assert.equal(claimSharedDueOffer("me", "tab", 4, 4), false);
    assert.equal(claimSharedDueOffer("other", "tab", 4, 4), true);
  } finally {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("local reminder times must be real, future times", () => {
  const stamp = new Date(2050, 0, 15, 13, 30).getTime();
  assert.equal(sharedDueTimestamp("2050-01-15T13:30", stamp - 1), stamp);
  assert.equal(sharedDueTimestamp("2050-01-15T13:30", stamp), null);
  assert.equal(sharedDueTimestamp("2050-02-31T13:30", stamp), null);
  assert.equal(sharedDueTimestamp("", stamp), null);
});

// What the row offers. The rules are the phone's, and the account itself says what
// may be done (`getTallyChangeCapabilities`).
const offers = (
  period: Partial<WebTab>,
  row: Partial<WebTabEntry>,
  throughSeq = 0,
): { answer: boolean; remove: string | null } => {
  const shared = sharedTab(period.recording_mode ?? "review", { you: "b", ...period });
  const entry = sharedRow({ seq: 3, status: "pending", created_by: "a", ...row });
  const place = tallyPlaces({ ledger: book(), person: customer(), writable: true, books: true });
  const { account, rights } = place.shared(shared);
  const settled = throughSeq
    ? settledOn([{ id: "line", through_seq: throughSeq, settled_at_ms: 5 }] as WebTabSettlement[], entry)
    : null;
  const { start, end } = recordView(sharedRecord(shared, entry, false), NO_FACTS, rights, settled, account);
  return {
    answer: start?.action === "reject" && end?.action === "accept",
    remove: end?.action === "delete" || end?.action === "askDelete" ? end.action : null,
  };
};

test("only peer proposals can be answered, and an answer stays until both agree", () => {
  assert.deepEqual(offers({}, {}), { answer: true, remove: null });
  assert.deepEqual(offers({}, { created_by: "b" }), { answer: false, remove: "delete" });
  // Accepted: it can only be asked for. Rejected: it does not count any more.
  assert.deepEqual(offers({}, { created_by: "b", status: "accepted" }), {
    answer: false,
    remove: "askDelete",
  });
  assert.deepEqual(offers({}, { created_by: "b", status: "disputed" }), {
    answer: false,
    remove: null,
  });
  for (const created_by of ["a", "b"] as const) {
    assert.deepEqual(offers({ access: undefined }, { created_by }), { answer: false, remove: null });
    assert.deepEqual(offers({}, { created_by, voided_by_entry_id: "void" }), {
      answer: false,
      remove: null,
    });
  }
});

test("deleting at once respects who wrote it, the settled chapter and the invitation", () => {
  const recorded = { created_by: "b", status: "recorded" } as const;
  assert.equal(offers({ recording_mode: "notify" }, recorded, 2).remove, "delete");
  assert.equal(offers({ recording_mode: "notify" }, recorded, 3).remove, null);
  assert.equal(offers({ recording_mode: "notify" }, { ...recorded, created_by: "a" }).remove, null);
  assert.equal(offers({ recording_mode: "notify_one_way" }, recorded).remove, null);
  const opening = { ...recorded, kind: "opening" } as const;
  assert.equal(offers({ recording_mode: "notify" }, opening).remove, "delete");
  // The balance from before belongs to the invitation as long as nobody accepted it.
  for (const status of ["pending", "recorded"] as const)
    assert.equal(
      offers(
        { recording_mode: status === "pending" ? "review" : "notify", unjoined_invitation: true },
        { ...opening, status },
      ).remove,
      null,
    );
});

test("settlement lines use server sequence even when dates move backwards", () => {
  const entries = [
    { ...entry, id: "older", seq: 1, occurred_at_ms: 5000 },
    { ...entry, id: "newer-backdated", seq: 3, occurred_at_ms: 1000 },
  ];
  const settlement = { id: "line", through_seq: 2 } as WebTabSettlement;
  const history = sharedPeriodHistory({
    tab,
    entries,
    settlements: [settlement],
    full: true,
  } as WebTabResponse);
  assert.deepEqual(
    history.map((item) => (item.kind === "entry" ? item.entry.id : item.settlement.id)),
    ["newer-backdated", "line", "older"],
  );
});

test("shared history export retains exact amounts, currencies, cancellation evidence and safe text", () => {
  const person = { name: "=HYPERLINK(unsafe)", relationship_id: "person" } as WebPerson;
  const makePeriod = (currency: string) =>
    ({
      tab: {
        ...tab,
        id: `period-${currency}`,
        currency,
        parties: {
          a: { label: "Peer", bound: true, joined_at_ms: 1 },
          b: { label: "Owner", bound: true, joined_at_ms: 1 },
        },
      },
      entries: [
        {
          ...entry,
          amount: "9999999999.99",
          direction: "a_to_b",
          note: "+SUM(A1)",
          occurred_at_ms: 1000,
          voids_entry_id: null,
          voided_by_entry_id: "cancel-id",
        },
      ],
      settlements: [],
      full: true,
    }) as WebTabResponse;
  const privateEntry = {
    id: "private-id",
    relationship_id: "person",
    type: "debt",
    currency: "EUR",
    amount_afn: "0.01",
    created_at: 2000,
    is_deleted: false,
    note: "private",
    disputed_at: 1,
    settled_at: null,
  } as WebEntry;
  const csv = sharedHistoryCSV(
    person,
    [makePeriod("AFN"), makePeriod("USD")],
    [privateEntry],
    sharedTalliesCopy.en,
  );
  assert.ok(csv.startsWith('\ufeff"Person"'));
  assert.ok(csv.includes('"\'=HYPERLINK(unsafe)"'));
  assert.ok(csv.includes('"\'+SUM(A1)"'));
  assert.equal(csv.match(/9999999999\.99/g)?.length, 2);
  for (const expected of ["AFN", "USD", "EUR", "cancel-id", "private-id", "Rejected", "0.01"])
    assert.ok(csv.includes(`\"${expected}\"`));
});
