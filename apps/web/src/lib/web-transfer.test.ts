import assert from "node:assert/strict";
import { test } from "node:test";
import type { TransferDraft } from "./mobile-domain";
import { WEB_DEFAULT_CREDIT_ID } from "./web-credit";
import type { WebLedger, WebPerson, WebSharedBinding } from "./web-ledger";
import {
  canWebBalanceExchange,
  canWebTransfer,
  checkWebTransfer,
  isTransferAccount,
  reviewWebBalanceExchange,
  reviewWebTransfer,
  transferOverLimit,
} from "./web-transfer";

function person(id: string): WebPerson {
  return {
    relationship_id: id,
    user_id: "user-" + id,
    name: id,
    phone_e164: null,
    default_entry_currency: null,
    archived_at: null,
    read_only: false,
    read_only_reason: null,
  };
}

const ledger: WebLedger = {
  vault_id: "shop",
  name: "Shop",
  role: "editor",
  currency: "AFN",
  legacy_currency: "AFN",
  default_entry_currency: "AFN",
  enabled_currencies: ["AFN", "USD"],
  archived_at_ms: null,
  server_seq: 0,
  hlc_last: { pms: 1, l: 0, did: "device" },
  device_registered: true,
  people: [person("a"), person("b")],
  incomplete_people: 0,
  entries: [
    {
      id: "credit",
      relationship_id: "a",
      type: "payment",
      amount_afn: "2.10",
      currency: "AFN",
      note: null,
      created_at: 1,
      updated_at: 1,
      current_event_id: "event",
      is_deleted: false,
      read_only: false,
      settled_at: null,
    },
  ],
};

const draft: TransferDraft = {
  fromId: "a",
  toId: "b",
  fromCurrency: "AFN",
  toCurrency: "AFN",
  fromAmount: 2.11,
  toAmount: 2.11,
  note: "",
  locale: "ps",
  occurredAtMs: 1,
};

test("same-currency review nets to zero and checks the correct side of both credit limits", () => {
  const { from, to } = reviewWebTransfer(ledger, draft);
  assert.equal(from.before, -210n);
  assert.equal(from.after, 1n);
  assert.equal(to.after, -211n);
  assert.equal(from.before + to.before, from.after + to.after);
  const policy = {
    relationship_id: WEB_DEFAULT_CREDIT_ID,
    currency: "AFN",
    updated_at_ms: 1,
    max_collect_minor: 1,
    max_pay_minor: 211,
    mode: "warn" as const,
    restrict_editors: false,
  };
  const review = reviewWebTransfer(ledger, draft);
  assert.equal(transferOverLimit(review, [policy]), false);
  assert.equal(transferOverLimit(review, [{ ...policy, max_collect_minor: 0 }]), true);
  assert.equal(
    transferOverLimit(review, [policy, { ...policy, relationship_id: "b", max_pay_minor: 210 }]),
    true,
  );
  assert.throws(() => reviewWebTransfer(ledger, { ...draft, toAmount: 2.12 }));
  assert.throws(() => reviewWebTransfer(ledger, { ...draft, toId: "a" }));
  assert.throws(() => reviewWebTransfer(ledger, { ...draft, toCurrency: "EUR" }));
});

test("transfers require full visibility, entry permission and two active private accounts", () => {
  assert.ok(canWebTransfer(ledger));
  assert.ok(!canWebTransfer({ ...ledger, role: "viewer" }));
  assert.ok(!canWebTransfer({ ...ledger, permissions: ["person.add"] }));
  assert.ok(!canWebTransfer({ ...ledger, archived_at_ms: 100 }));
  for (const restriction of ["own_entries_only", "hide_members", "hide_totals"]) {
    const visibility = {
      own_entries_only: false,
      hide_members: false,
      hide_totals: false,
      [restriction]: true,
    };
    assert.ok(
      !canWebTransfer({ ...ledger, visibility, role: "clerk", permissions: ["entry.create"] }),
    );
  }
  const review = reviewWebTransfer(ledger, draft);
  const other = ledger.people[1];
  for (const person of [
    { ...other, user_id: ledger.people[0].user_id },
    { ...other, read_only: true },
    { ...other, archived_at: 10 },
    { ...other, name: "Renamed" },
  ]) {
    assert.throws(() =>
      checkWebTransfer({ ...ledger, people: [ledger.people[0], person] }, review),
    );
  }
  assert.throws(() => checkWebTransfer({ ...ledger, vault_id: "elsewhere" }, review));
  assert.throws(() => checkWebTransfer({ ...ledger, entries: [] }, review));
  assert.doesNotThrow(() => checkWebTransfer({ ...ledger, server_seq: 20 }, review));
});

test("released private accounts use full recorded balances after shared history closes", () => {
  const tab: WebSharedBinding = {
    id: "earlier",
    role: "a",
    currency: "AFN",
    history_order: "1",
    linked_at_ms: 10,
    closed_at_ms: 25,
    recording_mode: "review",
    rev: 1,
    unjoined_invitation: false,
  };
  const released: WebPerson = {
    ...ledger.people[0],
    read_only: true,
    read_only_reason: "shared_tab",
    shared: {
      private_writable: true,
      tabs: [tab],
      pending_for_you: 0,
      balances: [{ currency: "AFN", recorded: "-25", confirmed: "-25", pending: "0" }],
    },
  };
  assert.equal(isTransferAccount(released), true);
  const review = reviewWebTransfer({ ...ledger, people: [released, ledger.people[1]] }, draft);
  assert.equal(review.from.before, -2500n);
  assert.equal(review.from.after, -2289n);
  assert.equal(review.from.boundary, 25);
  assert.equal(
    isTransferAccount({ ...released, shared: { ...released.shared!, private_writable: false } }),
    false,
  );
  tab.closed_at_ms = null;
  assert.equal(isTransferAccount(released), false);
});

test("balance conversion reduces the outstanding source and posts the replacement to the same customer", () => {
  const input = {
    fromId: "a",
    fromCurrency: "USD",
    toCurrency: "AFN",
    fromAmount: 200,
    toAmount: 6500,
    note: "",
    locale: "en" as const,
    occurredAtMs: 1,
  };
  const row = { ...ledger.entries[0], amount_afn: "250", currency: "USD", type: "debt" as const };
  const receivable = { ...ledger, people: [ledger.people[0]], entries: [row] };
  assert.ok(canWebBalanceExchange(receivable, receivable.people[0]));
  const review = reviewWebBalanceExchange(receivable, input);
  assert.equal(review.draft.exchangeSource, "to");
  assert.deepEqual(
    [review.to.before, review.to.after, review.from.before, review.from.after],
    [25000n, 5000n, 0n, 650000n],
  );
  assert.equal(review.from.person.relationship_id, review.to.person.relationship_id);

  const payable = {
    ...receivable,
    entries: [{ ...row, type: "payment" as const, amount_afn: "200" }],
  };
  const full = reviewWebBalanceExchange(payable, input);
  assert.equal(full.draft.exchangeSource, "from");
  assert.deepEqual(
    [full.from.before, full.from.after, full.to.before, full.to.after],
    [-20000n, 0n, 0n, -650000n],
  );

  assert.throws(() => reviewWebBalanceExchange(payable, { ...input, fromAmount: 200.01 }), {
    code: "invalid_balance_exchange",
  });
  assert.throws(() => reviewWebBalanceExchange({ ...payable, entries: [] }, input), {
    code: "invalid_balance_exchange",
  });
  assert.throws(() => reviewWebBalanceExchange(payable, { ...input, toCurrency: "USD" }), {
    code: "invalid_transfer",
  });
  assert.throws(
    () =>
      reviewWebBalanceExchange(
        {
          ...payable,
          enabled_currencies: ["AFN", "USD", "AUM"],
        },
        { ...input, toCurrency: "AUM" },
      ),
    { code: "invalid_transfer" },
  );
  assert.throws(() => reviewWebBalanceExchange({ ...payable, role: "viewer" }, input), {
    code: "permission_denied",
  });
  assert.throws(
    () =>
      reviewWebBalanceExchange(
        {
          ...payable,
          people: [{ ...payable.people[0], read_only: true }],
        },
        input,
      ),
    { code: "transfer_requires_private_accounts" },
  );
  assert.throws(
    () =>
      checkWebTransfer(
        {
          ...receivable,
          entries: [{ ...row, amount_afn: "240" }],
        },
        review,
      ),
    { code: "stale_transfer" },
  );
  assert.throws(
    () =>
      checkWebTransfer(
        {
          ...receivable,
          enabled_currencies: ["USD"],
        },
        review,
      ),
    { code: "invalid_transfer" },
  );
});
