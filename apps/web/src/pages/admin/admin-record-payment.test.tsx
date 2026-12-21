import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { AdminRecordPayment, paymentReference } from "./AdminRecordPayment";
import { AdminProGrants } from "./AdminProGrants";
import { manualProReference, type AdminProStatus } from "./admin-pro";
import { AdminTokenContext } from "./api";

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

test("only cash can generate a missing receipt and editing preserves an existing code", () => {
  const generated = paymentReference("cash", " ");
  assert.ok(generated);
  assert.equal(manualProReference(generated), generated);
  assert.notEqual(paymentReference("cash", ""), generated);
  assert.equal(paymentReference("cash", generated), generated);
  assert.equal(paymentReference("cash", "bad ref"), null);
  assert.equal(paymentReference("bank_transfer", ""), null);
  assert.equal(paymentReference("other", " "), null);
  assert.equal(paymentReference("bank_transfer", " Bank/099 "), "Bank/099");
});

test("payment shortcut shows server prices, verified method choices and any pending checkout", () => {
  const html = render(AdminRecordPayment);
  assert.match(html, /225\.5 AFN/);
  assert.match(html, /2,000 AFN/);
  assert.match(html, /Cash/);
  assert.match(html, /Bank transfer/);
  assert.match(html, /Other/);
  assert.match(html, /A HesabPay payment is still unconfirmed/);
  assert.match(html, /Review payment/);
  assert.doesNotMatch(html, /checked=""/);
  assert.doesNotMatch(render(AdminRecordPayment, status, false), /Review payment/);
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

test("grant shortcut requires an end date and reason, revoke only requires a reason", () => {
  const grant = render(AdminProGrants);
  assert.match(grant, /23:59 Kabul time/);
  assert.match(grant, /type="date"/);
  assert.match(grant, /Grant reason/);
  assert.match(grant, /Review grant/);
  const revoke = render(AdminProGrants, {
    ...status,
    manual_grant: {
      id: "00000000-0000-4000-8000-000000000002",
      expires_at: "2028-12-31T19:29:59Z",
      granted_at: "2026-10-10T00:00:00Z",
      reason: "Support trial",
    },
  });
  assert.match(revoke, /Reason for revoking/);
  assert.match(revoke, /Review revocation/);
  assert.doesNotMatch(revoke, /type="date"/);
});
