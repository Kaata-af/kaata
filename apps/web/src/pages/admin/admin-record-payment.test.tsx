import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { AdminRecordPayment } from "./AdminRecordPayment";
import { activationChanged, initialActivation, paymentForPlan } from "./AdminPaymentFields";
import { AdminProGrants } from "./AdminProGrants";
import {
  isKaataPaymentReference,
  MANUAL_PAYMENT_METHODS,
  manualProReference,
  newPaymentReference,
  type AdminProStatus,
} from "./admin-pro";
import { AdminTokenContext } from "./api";
import { activationEnd, defaultActivation, eligibleActivation } from "./gold-activation";

const status: AdminProStatus = {
  account_id: "00000000-0000-4000-8000-000000000001",
  status: "trial",
  subscription_expires_at: null,
  paid_expires_at: null,
  manual_grant: null,
  grant_history: [],
  grants_available: true,
  pending_checkout: true,
  payments: [],
  plans: [
    { id: "web_pro_monthly", amount_minor: 22550, duration_months: 1, currency: "AFN" },
    { id: "web_pro_yearly", amount_minor: 200000, duration_months: 12, currency: "AFN" },
  ],
};

function render(
  Editor: typeof AdminRecordPayment,
  data = status,
  openEditor = true,
  disabled = false,
) {
  const client = new QueryClient();
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <AdminTokenContext.Provider value="test-only">
        <Editor
          accountID={data.account_id}
          accountName="Customer"
          status={data}
          openEditor={openEditor}
          disabled={disabled}
        />
      </AdminTokenContext.Provider>
    </QueryClientProvider>,
  );
  client.clear();
  return html;
}

test("every payment method supports no typing, with a separate optional transaction ID", () => {
  const plan = status.plans[0];
  for (const method of MANUAL_PAYMENT_METHODS) {
    const draft = { method, reference: "" };
    const automatic = paymentForPlan(plan, draft);
    assert.ok(automatic);
    assert.equal(automatic.reference, undefined);
    assert.equal(
      paymentForPlan(plan, { ...draft, reference: " Bank/099 " })?.reference,
      "Bank/099",
    );
    for (const bad of ["bad ref", "KPRO-I-0123456789ABCDEF0123", newPaymentReference()]) {
      assert.equal(paymentForPlan(plan, { ...draft, reference: bad }), null);
    }
  }
});

test("standalone references are unique, valid and recognizable as internal Kaata numbers", () => {
  const generated = newPaymentReference();
  assert.ok(isKaataPaymentReference(generated));
  assert.equal(manualProReference(generated), generated);
  assert.notEqual(newPaymentReference(), generated);
  assert.ok(!isKaataPaymentReference("Bank/099"));
});

test("payment shortcut shows server prices, verified method choices and any pending checkout", () => {
  const html = render(AdminRecordPayment);
  assert.match(html, /225\.5 AFN/);
  assert.match(html, /2,000 AFN/);
  assert.match(html, /Cash/);
  assert.match(html, /Bank transfer/);
  assert.match(html, /HesabPay transfer/);
  assert.match(html, /Atoma Pay/);
  assert.match(html, /Other/);
  // An older server refuses Me2U, so it is offered only once the server lists it.
  assert.doesNotMatch(html, /Me2U/);
  assert.match(render(AdminRecordPayment, { ...status, me2u_available: true }), /value="me2u"[^>]*\/>Me2U/);
  assert.match(html, /A HesabPay payment is still unconfirmed/);
  assert.match(html, /Review payment/);
  assert.match(html, /Add transaction ID \(optional\)/);
  assert.doesNotMatch(html, /Receipt reference|id="[^"]+-reference"/);
  assert.doesNotMatch(html, /checked=""/);
  assert.doesNotMatch(render(AdminRecordPayment, status, false), /Review payment/);
});

test("activation month and year use Kabul dates and clamp to the end of shorter months", () => {
  // Already January 31 in Kabul. Keep 00:15 Kabul time on February 28.
  assert.equal(activationEnd("2027-01-30T19:45:00Z", 1), "2027-02-27T19:45:00.000Z");
  assert.equal(activationEnd("2028-02-29T12:30:00+04:30", 12), "2029-02-28T08:00:00.000Z");
  assert.equal(activationEnd("2026-12-31T20:02:03.500Z", 1), "2027-01-31T20:02:03.500Z");
});

test("default to a recent activation, keeping long gifts and late payments opt-in only", () => {
  const [monthly, yearly] = status.plans;
  const grant = {
    id: "00000000-0000-4000-8000-000000000002",
    granted_at: "2027-01-31T08:00:00Z",
    expires_at: "2027-03-02T19:29:59Z",
  };
  const active: AdminProStatus = {
    ...status,
    status: "active",
    subscription_expires_at: grant.expires_at,
    manual_grant: grant,
    grant_history: [grant],
  };
  const now = Date.parse("2027-02-04T11:00:00Z");
  assert.equal(defaultActivation(active, monthly, now), grant);
  assert.equal(
    eligibleActivation(active, monthly, Date.parse(activationEnd(grant.granted_at, 1))),
    null,
  );
  const gift = { ...grant, expires_at: "2028-01-31T19:29:59Z" };
  const withGift = { ...active, manual_grant: gift, grant_history: [gift] };
  assert.equal(defaultActivation(withGift, monthly, now), null);
  assert.equal(defaultActivation(withGift, yearly, now), gift);
  assert.equal(defaultActivation(withGift, yearly, Date.parse("2027-03-10T00:00:00Z")), null);
  const expired = { ...grant, expires_at: "2027-02-02T19:29:59Z" };
  const revoked = { ...grant, revoked_at: "2027-02-01T12:00:00Z" };
  for (const past of [expired, revoked]) {
    const ended = { ...status, grant_history: [past] };
    assert.equal(defaultActivation(ended, monthly, now), null);
    assert.equal(eligibleActivation(ended, monthly, now), past);
  }
  assert.equal(
    eligibleActivation({ ...active, paid_expires_at: grant.granted_at }, monthly, now),
    grant,
  );
  assert.equal(
    eligibleActivation({ ...active, paid_expires_at: "2027-02-01T00:00:00Z" }, monthly, now),
    null,
  );
  const used = {
    payment_id: "00000000-0000-4000-8000-000000000003",
    amount_minor: monthly.amount_minor,
    currency: monthly.currency,
    plan_id: monthly.id,
    method: "atoma_pay",
    reference: "ATM-203",
    recorded_at: "2027-02-01T00:00:00Z",
    activation_grant_id: grant.id,
  } as const;
  assert.equal(eligibleActivation({ ...active, payments: [used] }, monthly, now), null);
});

test("a current activation is visible on the recording form and can be kept separate", () => {
  const grant = {
    id: "00000000-0000-4000-8000-000000000002",
    granted_at: new Date(Date.now() - 86_400_000).toISOString(),
    expires_at: new Date(Date.now() + 86_400_000).toISOString(),
  };
  const html = render(AdminRecordPayment, {
    ...status,
    plans: [status.plans[0]],
    status: "active",
    manual_grant: grant,
    grant_history: [grant],
    subscription_expires_at: grant.expires_at,
  });
  assert.match(html, /Paid period/);
  assert.match(html, /name="[^"]+-period" checked=""[^>]*>.*From activation/);
  assert.match(html, /Keep the grant separate/);
});

test("invoice and standalone payments keep the chosen grant and reject a stale activation", () => {
  const grant = {
    id: "00000000-0000-4000-8000-000000000002",
    granted_at: new Date(Date.now() - 86_400_000).toISOString(),
    expires_at: new Date(Date.now() + 86_400_000).toISOString(),
  };
  const current: AdminProStatus = {
    ...status,
    status: "active",
    manual_grant: grant,
    grant_history: [grant],
    subscription_expires_at: grant.expires_at,
  };
  const plan = current.plans[0];
  const activation = initialActivation(current, plan);
  const draft = { method: "atoma_pay", reference: " AT-983 ", activation } as const;
  assert.deepEqual(paymentForPlan(plan, draft), {
    plan_id: plan.id,
    method: "atoma_pay",
    reference: "AT-983",
    activation_grant_id: grant.id,
  });
  const automatic = paymentForPlan(plan, { ...draft, reference: " " });
  assert.equal(automatic?.activation_grant_id, grant.id);
  assert.equal(automatic?.reference, undefined);
  assert.equal(paymentForPlan(plan, { ...draft, method: "" }), null);
  assert.equal(activationChanged(current, plan, activation), false);
  assert.equal(activationChanged(current, plan, activation, Date.parse(grant.expires_at)), true);
  assert.equal(activationChanged(status, plan, activation), true);
  assert.equal(activationChanged(current, plan, undefined), false);
});

test("stale data, no plans or an unavailable grants API cannot start new actions", () => {
  const unavailable = render(AdminRecordPayment, { ...status, plans: [] });
  assert.match(unavailable, /No Gold plans/);
  assert.match(unavailable, /disabled=""/);
  assert.doesNotMatch(unavailable, /<form/);
  assert.doesNotMatch(render(AdminRecordPayment, status, true, true), /<form/);
  assert.doesNotMatch(render(AdminProGrants, status, true, true), /<form/);
  assert.doesNotMatch(render(AdminProGrants, { ...status, grants_available: false }), /<form/);
});

test("grant asks only for an end date and revoke opens confirmation directly", () => {
  const grant = render(AdminProGrants);
  assert.match(grant, /23:59 Kabul time/);
  assert.match(grant, /type="date"/);
  for (const label of ["+7 days", "+30 days", "+90 days", "+1 year", "+2 years", "+5 years"]) {
    assert.ok(grant.includes(`>${label}</button>`), `Missing ${label} shortcut`);
  }
  assert.doesNotMatch(grant, /reason/i);
  assert.match(grant, /Review grant/);
  const revoke = render(AdminProGrants, {
    ...status,
    manual_grant: {
      id: "00000000-0000-4000-8000-000000000002",
      expires_at: "2028-12-31T19:29:59Z",
      granted_at: "2026-10-10T00:00:00Z",
    },
  });
  assert.match(revoke, /Review revocation/);
  assert.match(revoke, /Original end date/);
  assert.match(revoke, /returns to the free plan/);
  assert.match(revoke, /Revoke manual grant/);
  assert.match(revoke, /Cancel/);
  assert.doesNotMatch(revoke, /<input|reason|Back to edit/i);
});
