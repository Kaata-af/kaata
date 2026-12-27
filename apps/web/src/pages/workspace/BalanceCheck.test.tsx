import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../../lib/i18n";
import type { WebEntry, WebLedger, WebPerson, WebSharedBinding } from "../../lib/web-ledger";
import type { WebTabEntry, WebTabResponse } from "../../lib/web-tabs";
import { BalanceCheck } from "./BalanceCheck";
import { balanceCheckRows, compareReport } from "./balance-check-model";

const person: WebPerson = {
  relationship_id: "A",
  user_id: "A",
  name: "Customer",
  phone_e164: null,
  default_entry_currency: null,
  archived_at: null,
  read_only: false,
  read_only_reason: null,
};
const entry: WebEntry = {
  id: "1",
  relationship_id: "A",
  type: "debt",
  amount_afn: "50.10",
  currency: "AFN",
  note: null,
  created_at: 1,
  updated_at: 1,
  current_event_id: "event",
  is_deleted: false,
  read_only: false,
  settled_at: null,
};
const book: WebLedger = {
  vault_id: "shop",
  name: "Shop",
  role: "viewer",
  currency: "AFN",
  legacy_currency: "AFN",
  default_entry_currency: "AFN",
  enabled_currencies: ["AFN", "USD"],
  archived_at_ms: null,
  server_seq: 10,
  hlc_last: { pms: 1, l: 0, did: "device" },
  device_registered: true,
  people: [person],
  entries: [
    entry,
    { ...entry, id: "2", amount_afn: "50", type: "payment" },
    { ...entry, id: "3", currency: "USD", type: "payment" },
    { ...entry, id: "4", currency: "AUM", amount_afn: "500.01" },
    { ...entry, id: "5", is_deleted: true },
    { ...entry, id: "6", disputed_at: 1 },
    { ...entry, id: "7", relationship_id: "B" },
  ],
  incomplete_people: 0,
  credit_balances_complete: true,
};

test("checks are opt-in and use the full account, retaining each currency separately", () => {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <BalanceCheck ledger={book} person={person} ready />
    </I18nProvider>,
  );
  assert.match(html, /Check balances/);
  assert.doesNotMatch(html, /<input|Balances match/);
  assert.deepEqual(balanceCheckRows(book, person), [
    { currency: "AFN", balance: 10n },
    { currency: "USD", balance: -5010n },
    { currency: "AUM", balance: 50001n },
  ]);
  assert.deepEqual(balanceCheckRows({ ...book, entries: [] }, person), []);
  assert.deepEqual(balanceCheckRows({ ...book, entries: [entry, entry] }, person), []);
});

test("the sign is explicit, zero must be entered, and amounts remain exact", () => {
  assert.equal(compareReport(0n, "", null, true).state, "empty");
  assert.equal(compareReport(0n, "۰", null, true).state, "matches");
  assert.equal(compareReport(10n, ".10", null, true).state, "direction");
  assert.equal(compareReport(-5010n, "۵۰٫۱۰", "weOwe", true).state, "matches");
  assert.deepEqual(compareReport(-5010n, "50.1", "theyOwe", true), {
    state: "difference",
    difference: 10020n,
  });
  assert.equal(
    compareReport(9007199254740993n, "90071992547409.92", "theyOwe", true).difference,
    1n,
  );
  for (const value of ["50.", "۵۰٫۱۰۰", "-50", "1e2", "0,000", "50foo"])
    assert.equal(compareReport(5000n, value, "theyOwe", true).state, "invalid");
  assert.equal(compareReport(10n, ".10", "theyOwe", false).state, "unavailable");
});

test("incomplete or restricted projections never yield a matchable balance", () => {
  const full = { own_entries_only: false, hide_totals: false, hide_members: false };
  for (const patch of [
    { visibility: { ...full, hide_totals: true } },
    { visibility: { ...full, own_entries_only: true } },
    { visibility: { ...full, hide_members: true } },
    { incomplete_people: 1 },
    { credit_balances_complete: undefined },
    { credit_balances_complete: false },
    { archived_at_ms: 1 },
    { people: [] },
  ])
    assert.deepEqual(balanceCheckRows({ ...book, ...patch }, person), []);
});

const binding: WebSharedBinding = {
  id: "shared",
  currency: "USD",
  rev: 3,
  role: "a",
  recording_mode: "notify",
  history_order: "1",
  linked_at_ms: 1,
  closed_at_ms: null,
  unjoined_invitation: false,
};
const period: WebTabResponse = {
  full: true,
  entries: [],
  tab: {
    ...binding,
    you: "a",
    created_at_ms: 1,
    closed_by: null,
    pending_for_you: 0,
    parties: {
      a: { label: "Me", bound: true, joined_at_ms: 1 },
      b: { label: "Peer", bound: true, joined_at_ms: 1 },
    },
    balance: { a: "10", b: "-10" },
    recorded_balance: { a: "10", b: "-10" },
    confirmed_balance: { a: "0", b: "0" },
  },
};
const row = {
  currency: "USD",
  recorded: "30.01",
  confirmed: "5",
  private: "4",
  pending: "0.00",
  pending_count: 0,
};
const accepted: WebTabEntry = {
  id: "sample",
  seq: 1,
  rev: 1,
  created_by: "a",
  direction: "a_to_b",
  amount: "10",
  kind: "entry",
  note: null,
  occurred_at_ms: 1,
  created_at_ms: 1,
  status: "accepted",
  status_at_ms: 2,
  dispute_reason: null,
  voids_entry_id: null,
  voided_by_entry_id: null,
};
type Summary = NonNullable<WebPerson["shared"]>["balances"][number];
function checkShared(balances: Summary[], periods = [period], link = binding) {
  const shared: WebPerson = {
    ...person,
    read_only_reason: "shared_tab",
    read_only: true,
    shared: { tabs: [link], balances, pending_for_you: 0 },
  };
  return balanceCheckRows({ ...book, people: [shared] }, shared, periods);
}

test("shared checks use recorded balances once, reject uncertain history and offsetting proposals", () => {
  assert.deepEqual(checkShared([row]), [{ currency: "USD", balance: 3001n }]);
  assert.deepEqual(checkShared([row, row]), []);
  assert.deepEqual(checkShared([row], []), []);
  assert.deepEqual(checkShared([row], [{ ...period, full: false }]), []);
  assert.deepEqual(checkShared([row], [{ ...period, tab: { ...period.tab, rev: 4 } }]), []);
  for (const patch of [
    { pending: "-1" },
    { pending_count: 2 },
    { pending_count: undefined },
    { recorded: "" },
  ])
    assert.deepEqual(checkShared([{ ...row, ...patch }]), [{ currency: "USD", balance: null }]);
});

test("an open invitation blocks comparisons until joined or closed", () => {
  for (const closed_at_ms of [null, 10]) {
    const state = { unjoined_invitation: true, closed_at_ms };
    const periods = [{ ...period, tab: { ...period.tab, ...state } }];
    assert.deepEqual(checkShared([row], periods, { ...binding, ...state }), [
      { currency: "USD", balance: closed_at_ms == null ? null : 3001n },
    ]);
  }
});

test("a pending removal or a synthetic zero must never look like agreement", () => {
  const unavailable = [{ currency: "USD", balance: null }];
  for (const change of [
    { removal_state: "pending" },
    { status: "pending" },
    { proposal: {
      kind: "correction", request_id: "request", requested_by: "b", requester_account_id: "peer",
      waiting_for: "a", replacement: { amount: "20", direction: "a_to_b", occurred_at_ms: 1, note: null },
    } },
  ] as const)
    assert.deepEqual(
      checkShared([row], [{ ...period, entries: [{ ...accepted, ...change }] }]),
      unavailable,
    );
  const zero = { ...row, recorded: "0", private: "0", confirmed: "0" };
  assert.deepEqual(checkShared([zero]), unavailable);
  assert.deepEqual(
    checkShared(
      [zero],
      [
        {
          ...period,
          entries: [accepted, { ...accepted, id: "second", seq: 2, direction: "b_to_a" }],
        },
      ],
    ),
    [{ currency: "USD", balance: 0n }],
  );
});
