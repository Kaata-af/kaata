import assert from "node:assert/strict";
import { test } from "node:test";
import { WEB_PRO_OFFERS, type WebProOrder, type WebProStatus } from "../../lib/web-pro";
import { goldCopy } from "./gold-copy";
import { goldSearch, goldView } from "./gold-view";

const ORDER = "10000000-0000-4000-8000-000000000001";
const status: WebProStatus = {
  status: "trial",
  access: "trial_open",
  subscription_expires_at: null,
  checkout_ready: true,
  checkout_hosts: ["developers.hesab.com"],
  pending_order_id: null,
  plans: [...WEB_PRO_OFFERS],
};
const pending: WebProOrder = {
  order_id: ORDER,
  plan_id: "web_pro_monthly",
  status: "pending",
  amount_minor: 20_000,
  currency: "AFN",
  created_at: "2026-12-26T00:00:00Z",
  checkout_expires_at: "2026-12-26T00:15:00Z",
  can_start_new_checkout: false,
};
const paid: WebProOrder = { ...pending, status: "paid" };
const view = (more: Partial<Parameters<typeof goldView>[0]> = {}) =>
  goldView({
    status,
    failed: false,
    active: false,
    returned: null,
    missing: false,
    order: null,
    term: null,
    ...more,
  });

test("the address chooses the step, and only a paid order ends it", () => {
  assert.equal(view(), "plans");
  assert.equal(view({ term: "month" }), "pay");
  assert.equal(view({ returned: ORDER }), "confirm");
  assert.equal(view({ returned: ORDER, order: pending }), "confirm");
  assert.equal(view({ returned: ORDER, order: paid, active: true }), "paid");
  // Gold that was already active says nothing about this payment.
  assert.equal(view({ returned: ORDER, order: pending, active: true }), "confirm");
  // Paid long ago and over since: the periods are what helps now.
  assert.equal(view({ returned: ORDER, order: paid }), "plans");
  // Somebody else's order, or an invented one.
  assert.equal(view({ returned: ORDER, missing: true }), "plans");
});

test("a returning customer is never shown an error page or the prices while Kaata is still reading", () => {
  assert.equal(view({ status: null }), "loading");
  assert.equal(view({ status: null, failed: true }), "failed");
  assert.equal(view({ status: null, returned: ORDER }), "confirm");
  assert.equal(view({ status: null, failed: true, returned: ORDER }), "confirm");
});

test("Gold from a phone's store is managed there", () => {
  const active = { ...status, status: "active", active_store: "play_store" } as WebProStatus;
  assert.equal(view({ status: active, term: "month" }), "store");
  assert.equal(view({ status: { ...status, store_pending: true }, term: "year" }), "store-pending");
});

test("a link to a period that is not sold shows the ones that are", () => {
  assert.equal(view({ status: { ...status, plans: [WEB_PRO_OFFERS[0]] }, term: "year" }), "plans");
});

test("only Kaata's own part of the address stays", () => {
  assert.equal(
    goldSearch(`?order=${ORDER}&success=true&transaction_id=1&data=x`),
    `?order=${ORDER}`,
  );
  assert.equal(goldSearch(`?success=false&unpaid=1&order=${ORDER}`), `?order=${ORDER}&unpaid=1`);
  assert.equal(goldSearch("?plan=year&utm_source=ad"), "?plan=year");
  assert.equal(goldSearch(`?plan=year&order=${ORDER}`), `?order=${ORDER}`);
  assert.equal(goldSearch("?order=bad&plan=week&unpaid=1"), "");
});

test("every language has the same words, with the same places to fill in", () => {
  const shape = (value: unknown): unknown =>
    typeof value === "string"
      ? [...value.matchAll(/\{\w+\}/g)].map(String).sort()
      : Array.isArray(value)
        ? value.map(shape)
        : Object.fromEntries(
            Object.entries(value as object).map(([key, item]) => [key, shape(item)]),
          );
  assert.deepEqual(shape(goldCopy.fa), shape(goldCopy.en));
  assert.deepEqual(shape(goldCopy.ps), shape(goldCopy.en));
});
