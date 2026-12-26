import assert from "node:assert/strict";
import { test } from "node:test";
import {
  billingAccount,
  billingRows,
  billingURL,
  filterRows,
  getBillingIndex,
  parseBillingIndex,
  type BillingRow,
} from "./billing-directory.ts";

type Summary = Parameters<typeof parseBillingIndex>[0]["accounts"][number];
type Customer = Parameters<typeof billingRows>[0][number];
const A = "a1111111-1111-4111-8111-111111111111";
const B = "b2222222-2222-4222-8222-222222222222";
const C = "c3333333-3333-4333-8333-333333333333";
const D = "d4444444-4444-4444-8444-444444444444";
const MIDNIGHT = Date.parse("2026-12-20T19:30:00Z"); // December 21 in Kabul.

function customer(account_id: string, overrides: Partial<Customer> = {}): Customer {
  return {
    account_id,
    name: "Sara",
    ledger_name: "",
    shop_name: "",
    ledger_phone: "",
    email: "sara@example.test",
    created_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

function summary(account_id: string, overrides: Partial<Summary> = {}): Summary {
  return {
    account_id,
    paid_expires_at: null,
    grant_expires_at: null,
    open_invoices: 0,
    outstanding_minor: 0,
    next_due_on: null,
    last_payment_at: null,
    last_activity_at: null,
    ...overrides,
  };
}

const ids = (rows: BillingRow[]) => rows.map((row) => row.id);

test("billing index reads privately and distinguishes an unavailable endpoint from an empty report", async () => {
  const original = globalThis.fetch;
  const signal = new AbortController().signal;
  try {
    globalThis.fetch = async (input, init) => {
      assert.ok(String(input).endsWith("/v1/admin/pro/billing-index"));
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-key");
      assert.equal(init?.cache, "no-store");
      return Response.json({ accounts: [] });
    };
    assert.equal((await getBillingIndex("test-key", signal))?.size, 0);
    globalThis.fetch = async () => new Response(null, { status: 404 });
    assert.equal(await getBillingIndex("test-key", signal), null);
    globalThis.fetch = async () => new Response(null, { status: 503 });
    await assert.rejects(getBillingIndex("test-key", signal), /503/);
  } finally {
    globalThis.fetch = original;
  }
});

test("duplicate accounts and invalid billing values reject the entire report", () => {
  const invoice = { open_invoices: 1, outstanding_minor: 20_000 };
  for (const invalid of [
    summary(A),
    summary("install-id"),
    summary(B, { paid_expires_at: "yesterday" }),
    summary(B, { grant_expires_at: "2026-12-20" }),
    summary(B, { last_payment_at: "bad" }),
    summary(B, { open_invoices: -1 }),
    summary(B, { open_invoices: 1, outstanding_minor: 0 }),
    summary(B, { ...invoice, open_invoices: 1.5 }),
    summary(B, { ...invoice, outstanding_minor: Number.MAX_SAFE_INTEGER + 1 }),
    summary(B, { ...invoice, outstanding_minor: -100 }),
    summary(B, { outstanding_minor: 100 }),
    summary(B, { next_due_on: "2026-12-20" }),
    summary(B, { ...invoice, next_due_on: "2026-02-30" }),
  ]) {
    assert.throws(
      () => parseBillingIndex({ accounts: [summary(A), invalid] }),
      /Invalid billing summary/,
    );
  }
});

test("directory joins by account, keeps new customers and sorts by billing activity before signup", () => {
  const users = [
    customer(A),
    customer(B, { created_at: "2026-12-15T00:00:00Z" }),
    customer(C, { ledger_name: "Sara Market" }),
    customer("device-only"),
    customer(D, { billing_unavailable: true }),
  ];
  const index = parseBillingIndex({
    accounts: [summary(D), summary(C, { last_activity_at: "2026-12-03T12:00:00Z" })],
  });
  const rows = billingRows(users, index, MIDNIGHT);
  assert.deepEqual(ids(rows), [C, B, A]);
  assert.equal(rows[0].name, "Sara Market");
  assert.equal(rows[1].summary, undefined);
  assert.deepEqual(ids(billingRows(users, null, MIDNIGHT)), [B, A, C]);
});

test("paid and complimentary access expire independently at the exact cutoff", () => {
  const cutoff = "2026-12-21T00:00:00+04:30";
  const later = "2027-01-20T19:30:00Z";
  const index = parseBillingIndex({
    accounts: [
      summary(A, { paid_expires_at: cutoff, grant_expires_at: later }),
      summary(B, { paid_expires_at: later, grant_expires_at: cutoff }),
      summary(C, { paid_expires_at: cutoff }),
    ],
  });
  const rows = billingRows([customer(A), customer(B), customer(C)], index, MIDNIGHT);
  assert.deepEqual(ids(filterRows(rows, "", "active")), [A, B]);
  assert.deepEqual(ids(filterRows(rows, "", "complimentary")), [A]);
  assert.equal(rows[0].paid, false);
  assert.equal(rows[1].paid, true);
  assert.equal(rows[0].expires, Date.parse(later));
  assert.equal(rows[1].expires, Date.parse(later));
});

test("unpaid invoices retain AFN minor units and become overdue at Kabul midnight after the due date", () => {
  const users = [customer(A), customer(B), customer(C), customer(D)];
  const open = { open_invoices: 2, outstanding_minor: 40_000 };
  const index = parseBillingIndex({
    accounts: [
      summary(A, open),
      summary(B, { ...open, next_due_on: "2026-12-21" }),
      summary(C, { ...open, next_due_on: "2026-12-20" }),
      summary(D, { ...open, next_due_on: "2026-12-18" }),
    ],
  });
  const before = billingRows(users, index, MIDNIGHT - 1);
  assert.deepEqual(ids(filterRows(before, "", "overdue")), [D]);
  const rows = billingRows(users, index, MIDNIGHT);
  assert.equal(rows[0].summary?.outstanding_minor, 40_000);
  assert.deepEqual(ids(filterRows(rows, "", "overdue")), [D, C]);
  assert.deepEqual(ids(filterRows(rows, "", "unpaid")), [D, C, B, A]);
  assert.deepEqual(ids(rows), [A, B, C, D]);
});

test("search matches Afghan phone formats, Arabic and Persian spelling, email and account IDs", () => {
  const users = [
    customer(A, {
      account_number: "48219073",
      shop_name: "حکیم",
      ledger_phone: "+93 700 123 456",
    }),
    customer(B, { name: "Farid", email: "farid@example.test", ledger_phone: "۰۷۹۹ ۹۹۹ ۹۹۹" }),
  ];
  const rows = billingRows(
    users,
    parseBillingIndex({
      accounts: [
        summary(A, {
          open_invoices: 1,
          outstanding_minor: 20_000,
        }),
      ],
    }),
    MIDNIGHT,
  );
  for (const query of [
    "۰۷۰۰ ۱۲۳ ۴۵۶",
    "٠٠٩٣٧٠٠١٢٣٤٥٦",
    "+93 (700) 123-456",
    "حكيم",
    " SARA@ ",
    A,
    // What a support message carries: the account ID, or earlier a part of A.
    "4821 9073",
    "۴۸۲۱۹۰۷۳",
    A.slice(0, 8),
  ]) {
    assert.deepEqual(ids(filterRows(rows, query, "all")), [A], query);
  }
  assert.deepEqual(ids(filterRows(rows, "93799999999", "all")), [B]);
  assert.deepEqual(ids(filterRows(rows, "Farid", "unpaid")), []);
  assert.deepEqual(ids(filterRows(rows, "4821907", "all")), []);
});

test("pasted numbers match phone and customer fields regardless of digit grouping", () => {
  const rows = billingRows(
    [
      customer(A, { ledger_phone: "79279273927" }),
      customer(B, { email: "customer.293828393898@example.test" }),
      customer(C, { shop_name: "Store 2938‑2839 3898" }),
      customer(D, { name: "7927", shop_name: "9273 927" }),
    ],
    null,
    MIDNIGHT,
  );
  for (const query of [
    "79279273927",
    "7927 9273 927",
    "7927\u00a09273\u202f927",
    "\u200f۷۹۲۷ ۹۲۷۳ ۹۲۷",
  ]) {
    assert.deepEqual(ids(filterRows(rows, query, "all")), [A], query);
  }
  for (const query of ["293828393898", "2938 2839 3898 ", "2938–2839\t3898"]) {
    assert.deepEqual(ids(filterRows(rows, query, "all")), [B, C], query);
  }
  assert.deepEqual(ids(filterRows(rows, "unknown 927", "all")), []);
});

test("billing account links round-trip and ignore account parameters from other sections", () => {
  assert.equal(billingAccount(billingURL(A)), A);
  assert.equal(billingAccount(`#/billing?account=${B}`), B);
  assert.equal(billingAccount("#billing"), null);
  assert.equal(billingAccount(`#users?account=${A}`), null);
});
