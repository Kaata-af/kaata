import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import type { Lang } from "../../lib/language";
import { AdminProDocument } from "./AdminProDocument";
import { AdminProInvoices } from "./AdminProInvoices";
import { adminProKey, type AdminProPayment } from "./admin-pro";
import {
  BillingWriteError,
  billingDate,
  documentPaidThrough,
  listBillingPayments,
  listInvoices,
  matchesInvoice,
  runBillingOperation,
  type AdminInvoice,
  type AdminReceipt,
  type BillingDocument,
  type BillingOperation,
} from "./admin-pro-invoices";
import { AdminTokenContext, AuthError } from "./api";
import { billingDateLabel, goldSlip, SLIP_TONES } from "./gold-slip";
import { messageAmount, messageDay, messageLang } from "./messages";

const ACCOUNT = "00000000-0000-4000-8000-000000000001";
const REQUEST = "00000000-0000-4000-8000-000000000002";
const INVOICE = "00000000-0000-4000-8000-000000000003";
const PAYMENT = "00000000-0000-4000-8000-000000000004";
const RECEIPT = "00000000-0000-4000-8000-000000000005";
const INVOICE_CODE = "KPRO-I-91A2B3C4D5E6F702A8B9";
const RECEIPT_CODE = "KPRO-R-FE0DB1AC2B3E4D5A6789";
const KEY = "test-operator-key";
const ISSUED = "2026-11-07T21:00:00Z";
const PAID = "2026-11-10T12:00:00Z";
const THROUGH = "2026-12-10T19:30:00Z"; // Dec 11 in Kabul.
const DUE = "2026-11-14";
const recipient = { name: "Sample Recipient", phone: "+93700000001" };
const plan = {
  id: "web_pro_monthly",
  amount_minor: 20000,
  currency: "AFN",
  duration_months: 1,
} as const;
const open: AdminInvoice = {
  invoice_id: INVOICE,
  invoice_number: INVOICE_CODE,
  plan_id: plan.id,
  amount_minor: plan.amount_minor,
  currency: plan.currency,
  status: "unpaid",
  bill_to_name: "Fixture <b>Customer</b>",
  bill_to_email: "fixture@example.test",
  issued_at: ISSUED,
  due_on: DUE,
  payment_id: null,
  payment_source: null,
  paid_at: null,
  voided_at: null,
  void_reason: null,
};
const paid: AdminInvoice = {
  ...open,
  status: "paid",
  payment_id: PAYMENT,
  payment_source: "manual",
  paid_at: PAID,
  subscription_expires_at: THROUGH,
};
const voided: AdminInvoice = {
  ...open,
  status: "void",
  voided_at: PAID,
  void_reason: "Duplicate billing request",
};
const manualPayment: AdminProPayment = {
  payment_id: PAYMENT,
  plan_id: plan.id,
  amount_minor: plan.amount_minor,
  currency: plan.currency,
  method: "cash",
  reference: "CASH-1042",
  recorded_at: PAID,
  subscription_expires_at: THROUGH,
};
const providerPayment: AdminProPayment = {
  payment_id: PAYMENT,
  plan_id: plan.id,
  amount_minor: plan.amount_minor,
  currency: plan.currency,
  method: "hesabpay",
  recorded_at: PAID,
};
const receipt: AdminReceipt = {
  receipt_id: RECEIPT,
  receipt_number: RECEIPT_CODE,
  bill_to_name: open.bill_to_name,
  bill_to_email: open.bill_to_email,
  issued_at: PAID,
  payment: manualPayment,
};
const issue: BillingOperation = { kind: "issue", requestID: REQUEST, plan, dueOn: DUE };
const transfer = { plan_id: plan.id, method: "hesabpay_transfer", reference: "HP-1042" } as const;
const pay = { kind: "pay", invoice: open, payment: transfer } as const;
const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("invoice issuance retries with the original request ID and reuses the returned invoice", async () => {
  const writes: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, `/v1/admin/users/${ACCOUNT}/pro/invoices`);
    assert.equal(url.search, "");
    assert.equal(new Headers(init?.headers).get("Authorization"), `Bearer ${KEY}`);
    assert.equal(init?.method, "POST");
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.cache, "no-store");
    assert.equal(init?.redirect, "error");
    writes.push(String(init?.body));
    if (writes.length === 1) throw new TypeError("Connection lost after save");
    return Response.json(open);
  };
  await assert.rejects(
    () => runBillingOperation(KEY, ACCOUNT, issue),
    (error: unknown) => error instanceof BillingWriteError && error.unconfirmed,
  );
  assert.deepEqual(await runBillingOperation(KEY, ACCOUNT, issue), {
    kind: "invoice",
    invoice: open,
  });
  assert.equal(writes.length, 2);
  assert.equal(writes[0], writes[1]);
  assert.deepEqual(JSON.parse(writes[0]), { request_id: REQUEST, plan_id: plan.id, due_on: DUE });
});

test("receipt confirmation checks the payment source as well as its ID", async () => {
  let result = receipt;
  globalThis.fetch = async (input, init) => {
    assert.equal(new URL(String(input)).pathname, `/v1/admin/users/${ACCOUNT}/pro/receipts`);
    assert.deepEqual(JSON.parse(String(init?.body)), {
      payment_id: PAYMENT,
      payment_source: "hesabpay",
    });
    return Response.json(result);
  };
  const operation = { kind: "receipt", payment: providerPayment } as const;
  await assert.rejects(
    () => runBillingOperation(KEY, ACCOUNT, operation),
    (error: unknown) => error instanceof BillingWriteError && error.unconfirmed,
  );
  result = { ...receipt, payment: providerPayment };
  assert.deepEqual(await runBillingOperation(KEY, ACCOUNT, operation), {
    kind: "receipt",
    receipt: result,
  });
});

test("linking an offline payment targets the invoice action and verifies the linked source", async () => {
  let result = paid;
  globalThis.fetch = async (input, init) => {
    assert.equal(
      new URL(String(input)).pathname,
      `/v1/admin/users/${ACCOUNT}/pro/invoices/${INVOICE}/apply-payment`,
    );
    assert.deepEqual(JSON.parse(String(init?.body)), {
      payment_id: PAYMENT,
      payment_source: "manual",
    });
    return Response.json(result);
  };
  const apply = { kind: "apply", invoice: open, payment: manualPayment } as const;
  assert.deepEqual(await runBillingOperation(KEY, ACCOUNT, apply), {
    kind: "invoice",
    invoice: paid,
  });
  result = { ...paid, payment_source: "hesabpay" };
  await assert.rejects(
    () => runBillingOperation(KEY, ACCOUNT, apply),
    (error: unknown) => error instanceof BillingWriteError && error.unconfirmed,
  );
});

test("marking an invoice paid retries the same transfer and activation in one invoice request", async () => {
  const writes: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, `/v1/admin/users/${ACCOUNT}/pro/invoices/${INVOICE}/pay`);
    assert.equal(url.search, "");
    assert.equal(init?.method, "POST");
    assert.equal(new Headers(init?.headers).get("Authorization"), `Bearer ${KEY}`);
    writes.push(String(init?.body));
    if (writes.length === 1) throw new TypeError("Response lost after recording");
    return Response.json(paid);
  };
  const operation = {
    ...pay,
    payment: { ...transfer, reference: " HP-1042 ", activation_grant_id: REQUEST },
  };
  await assert.rejects(
    () => runBillingOperation(KEY, ACCOUNT, operation),
    (error: unknown) => error instanceof BillingWriteError && error.unconfirmed,
  );
  assert.deepEqual(await runBillingOperation(KEY, ACCOUNT, operation), {
    kind: "invoice",
    invoice: paid,
  });
  assert.equal(writes.length, 2);
  assert.equal(writes[0], writes[1]);
  assert.deepEqual(JSON.parse(writes[0]), {
    method: transfer.method,
    reference: transfer.reference,
    activation_grant_id: REQUEST,
  });
  await runBillingOperation(KEY, ACCOUNT, pay);
  assert.deepEqual(JSON.parse(writes[2]), {
    method: transfer.method,
    reference: transfer.reference,
  });
});

test("mark as paid leaves the reference to the invoice on the first attempt and retry", async () => {
  const writes: unknown[] = [];
  globalThis.fetch = async (_input, init) => {
    writes.push(JSON.parse(String(init?.body)));
    if (writes.length === 1) throw new TypeError("Lost response");
    return Response.json(paid);
  };
  const operation = {
    ...pay,
    payment: { plan_id: plan.id, method: "atoma_pay", activation_grant_id: REQUEST },
  } as const;
  await assert.rejects(
    () => runBillingOperation(KEY, ACCOUNT, operation),
    (error: unknown) => error instanceof BillingWriteError && error.unconfirmed,
  );
  assert.deepEqual(await runBillingOperation(KEY, ACCOUNT, operation), {
    kind: "invoice",
    invoice: paid,
  });
  const expected = { method: "atoma_pay", activation_grant_id: REQUEST };
  assert.deepEqual(writes, [expected, expected]);
});

test("mark as paid rejects invalid input before writing and distinguishes conflicts", async () => {
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    return Response.json({}, { status: 409 });
  };
  await assert.rejects(
    () => runBillingOperation(KEY, "../invalid", pay),
    (error: unknown) => error instanceof BillingWriteError && error.kind === "rejected",
  );
  for (const change of [
    { invoice: paid },
    { invoice: voided },
    { invoice: { ...open, invoice_id: "../invalid" } },
    { payment: { ...transfer, plan_id: "web_pro_yearly" } },
    { payment: { ...transfer, reference: "bad ref" } },
    { payment: { ...transfer, activation_grant_id: "bad-id" } },
  ] as const) {
    await assert.rejects(
      () => runBillingOperation(KEY, ACCOUNT, { ...pay, ...change }),
      (error: unknown) => error instanceof BillingWriteError && error.kind === "rejected",
    );
  }
  assert.equal(requests, 0);
  await assert.rejects(
    () => runBillingOperation(KEY, ACCOUNT, pay),
    (error: unknown) => error instanceof BillingWriteError && error.kind === "conflict",
  );
  assert.equal(requests, 1);
});

test("mark as paid needs a matching paid manual invoice and confirmed subscription end", async () => {
  for (const result of [
    open,
    voided,
    { ...paid, payment_source: "hesabpay" },
    { ...paid, invoice_id: RECEIPT },
    { ...paid, invoice_number: "KPRO-I-2D2A060B34567890FEAB" },
    { ...paid, plan_id: "web_pro_yearly" },
    { ...paid, amount_minor: paid.amount_minor + 1 },
    { ...paid, subscription_expires_at: null },
  ]) {
    globalThis.fetch = async () => Response.json(result);
    await assert.rejects(
      () => runBillingOperation(KEY, ACCOUNT, pay),
      (error: unknown) => error instanceof BillingWriteError && error.unconfirmed,
    );
  }
});

test("invoice lists preserve pagination and reject inconsistent status or dates", async () => {
  const signal = new AbortController().signal;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, `/v1/admin/users/${ACCOUNT}/pro/invoices`);
    assert.equal(url.search, "?offset=20");
    return Response.json({ invoices: [open, paid, voided], next_offset: 23 });
  };
  assert.deepEqual(await listInvoices(KEY, ACCOUNT, 20, signal), {
    items: [open, paid, voided],
    next: 23,
  });
  globalThis.fetch = async () =>
    Response.json({ invoices: [{ ...paid, payment_id: null }], next_offset: null });
  await assert.rejects(() => listInvoices(KEY, ACCOUNT, 20, signal), /Invalid invoice status/);
  for (const invoice of [
    { ...paid, subscription_expires_at: "not a timestamp" },
    { ...open, subscription_expires_at: THROUGH },
  ]) {
    globalThis.fetch = async () => Response.json({ invoices: [invoice], next_offset: null });
    await assert.rejects(() => listInvoices(KEY, ACCOUNT, 20, signal), /Invalid invoice details/);
  }
  globalThis.fetch = async () => Response.json({ invoices: [open], next_offset: 20 });
  await assert.rejects(() => listInvoices(KEY, ACCOUNT, 20, signal), /Invalid billing list/);
  assert.equal(billingDate("2027-02-29"), false);
  assert.equal(billingDate("2028-02-29"), true);
});

test("payment listing identifies records already applied to an invoice", async () => {
  const linked = { ...manualPayment, linked_invoice_number: paid.invoice_number };
  globalThis.fetch = async (input) => {
    assert.equal(new URL(String(input)).pathname, `/v1/admin/users/${ACCOUNT}/pro/payments`);
    return Response.json({ payments: [linked, providerPayment], next_offset: null });
  };
  const signal = new AbortController().signal;
  assert.deepEqual(await listBillingPayments(KEY, ACCOUNT, 0, signal), {
    items: [linked, providerPayment],
    next: null,
  });
  globalThis.fetch = async () =>
    Response.json({ payments: [{ ...linked, linked_invoice_number: "bad" }], next_offset: null });
  await assert.rejects(
    () => listBillingPayments(KEY, ACCOUNT, 0, signal),
    /Invalid linked invoice/,
  );
});

test("only unapplied payments for the same plan and amount match an unpaid invoice", () => {
  assert.ok(matchesInvoice(open, manualPayment));
  assert.ok(matchesInvoice(open, providerPayment));
  assert.ok(!matchesInvoice(paid, providerPayment));
  assert.ok(!matchesInvoice(voided, manualPayment));
  assert.ok(!matchesInvoice(open, { ...manualPayment, linked_invoice_number: INVOICE_CODE }));
  assert.ok(!matchesInvoice(open, { ...manualPayment, plan_id: "web_pro_yearly" }));
  assert.ok(!matchesInvoice(open, { ...manualPayment, amount_minor: plan.amount_minor + 1 }));
});

test("voiding an unpaid invoice sends the reason and checks that the invoice was voided", async () => {
  const operation = { kind: "void", invoice: open, reason: "Duplicate billing request" } as const;
  let result = open;
  globalThis.fetch = async (input, init) => {
    assert.equal(
      new URL(String(input)).pathname,
      `/v1/admin/users/${ACCOUNT}/pro/invoices/${INVOICE}/void`,
    );
    assert.deepEqual(JSON.parse(String(init?.body)), { reason: operation.reason });
    return Response.json(result);
  };
  await assert.rejects(
    () => runBillingOperation(KEY, ACCOUNT, operation),
    (error: unknown) => error instanceof BillingWriteError && error.unconfirmed,
  );
  result = voided;
  assert.deepEqual(await runBillingOperation(KEY, ACCOUNT, operation), {
    kind: "invoice",
    invoice: voided,
  });
});

test("billing documents reject legacy sequential numbers", async () => {
  globalThis.fetch = async () =>
    Response.json({ invoices: [{ ...open, invoice_number: "KPRO-I-000103" }], next_offset: null });
  const signal = new AbortController().signal;
  await assert.rejects(() => listInvoices(KEY, ACCOUNT, 0, signal), /Invalid invoice details/);

  globalThis.fetch = async () => Response.json({ ...receipt, receipt_number: "KPRO-R-000017" });
  await assert.rejects(
    () => runBillingOperation(KEY, ACCOUNT, { kind: "receipt", payment: manualPayment }),
    (error: unknown) => error instanceof BillingWriteError && error.unconfirmed,
  );
});

test("a blocked retry is distinct from a confirmed conflict or authentication failure", async () => {
  globalThis.fetch = async () => Response.json({}, { status: 429 });
  await assert.rejects(
    () => runBillingOperation(KEY, ACCOUNT, issue),
    (error: unknown) => error instanceof BillingWriteError && error.kind === "rejected",
  );
  globalThis.fetch = async () => Response.json({}, { status: 409 });
  await assert.rejects(
    () => runBillingOperation(KEY, ACCOUNT, issue),
    (error: unknown) => error instanceof BillingWriteError && error.kind === "conflict",
  );
  globalThis.fetch = async () => Response.json({}, { status: 401 });
  await assert.rejects(() => runBillingOperation(KEY, ACCOUNT, issue), AuthError);
});

function preview(data: BillingDocument, language: Lang | null = "en") {
  return renderToStaticMarkup(
    <AdminProDocument data={data} language={language ?? undefined} onClose={() => {}} />,
  );
}

test("documents start in the customer's language, and in Dari when it is unknown", () => {
  const data = { kind: "invoice", invoice: open } as const;
  for (const [locale, lang] of [
    ["ps-AF", "ps"],
    ["en", "en"],
    ["fa", "fa"],
    ["", "fa"],
    ["de-DE", "fa"],
  ]) {
    const html = preview(data, messageLang(locale));
    assert.match(html, new RegExp(`<button[^>]*lang="${lang}"[^>]*aria-pressed="true"`));
    assert.match(html, new RegExp(`<article[^>]*lang="${lang}"`));
  }
  assert.match(preview(data, null), /<article[^>]*lang="fa" dir="rtl"/);
});

function history(
  view: "invoices" | "payments",
  options: { openEditor?: boolean; disabled?: boolean } = {},
) {
  const client = new QueryClient();
  const key = [...adminProKey(KEY, ACCOUNT), "documents"];
  client.setQueryData([...key, "invoices"], {
    pages: [
      {
        items: [
          open,
          { ...paid, invoice_id: RECEIPT, invoice_number: "KPRO-I-2D2A060B34567890FEAB" },
        ],
        next: 2,
      },
    ],
    pageParams: [0],
  });
  client.setQueryData([...key, "payments"], {
    pages: [
      {
        items: [{ ...manualPayment, linked_invoice_number: INVOICE_CODE }, providerPayment],
        next: null,
      },
    ],
    pageParams: [0],
  });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <AdminTokenContext.Provider value={KEY}>
        <AdminProInvoices
          accountID={ACCOUNT}
          accountName={open.bill_to_name}
          billingStatus={{
            account_id: ACCOUNT,
            plans: [plan],
            status: "trial",
            subscription_expires_at: null,
            paid_expires_at: null,
            manual_grant: null,
            grant_history: [],
            grants_available: true,
            billing_documents_available: true,
            pending_checkout: false,
            payments: [manualPayment, providerPayment],
          }}
          view={view}
          {...options}
        />
      </AdminTokenContext.Provider>
    </QueryClientProvider>,
  );
}

test("invoice history shows outstanding actions only for unpaid invoices", () => {
  const html = history("invoices");
  assert.match(html, /Create invoice/);
  assert.match(html, /Filter invoices by status/);
  assert.match(html, /Due Nov 14, 2026/);
  assert.equal(html.match(/Mark as paid/g)?.length, 1);
  assert.equal(html.match(/View &amp; share invoice KPRO-I-/g)?.length, 2);
  assert.match(html, /Load older invoices/);
  assert.doesNotMatch(html, /<details|CASH-1042|share receipt for|Link payment/);
  assert.match(
    history("invoices", { disabled: true }),
    /<button[^>]+disabled=""[^>]*>Mark as paid/,
  );
});

test("the create shortcut opens a blank invoice editor with price, recipient and no default plan", () => {
  const html = history("invoices", { openEditor: true });
  assert.match(html, /Fixture &lt;b&gt;Customer&lt;\/b&gt;/);
  assert.match(html, /200 AFN/);
  assert.match(html, /type="date"[^>]*min="\d{4}-\d\d-\d\d"/);
  assert.match(html, /Tomorrow/);
  assert.match(html, /In 2 days/);
  assert.match(html, /In 3 days/);
  assert.match(html, /In 7 days/);
  assert.match(html, /type="submit"[^>]*disabled=""[^>]*>Issue invoice/);
  assert.doesNotMatch(html, /checked=""|share invoice|Link payment|Mark as paid/);
});

test("payment history distinguishes providers with the same ID and shows their receipt actions", () => {
  const html = history("payments");
  assert.match(html, /Payment history/);
  assert.match(html, /HesabPay/);
  assert.match(html, /CASH-1042/);
  assert.match(html, /Linked to KPRO-I-/);
  assert.equal(html.match(/View &amp; share receipt for/g)?.length, 2);
  assert.doesNotMatch(html, /Create invoice|Link payment|Mark as paid|Record payment/);
});

test("only an open invoice offers Mark as paid in the operator toolbar, outside the slip", () => {
  for (const invoice of [open, paid, voided]) {
    const html = renderToStaticMarkup(
      <AdminProDocument
        data={{ kind: "invoice", invoice }}
        language="en"
        onMarkPaid={() => {}}
        onClose={() => {}}
      />,
    );
    const [toolbar, contents] = html.split('class="kaata-document-layout"');
    assert.equal(toolbar.includes("Mark as paid"), invoice.status === "unpaid");
    assert.doesNotMatch(contents, /Mark as paid/);
  }
});

test("invoice previews distinguish an unpaid amount, a paid amount, and a void invoice", () => {
  const unpaidHTML = preview({ kind: "invoice", invoice: open });
  assert.match(unpaidHTML, /<dialog[^>]*aria-labelledby=/);
  assert.match(unpaidHTML, /Invoice preview/);
  assert.match(unpaidHTML, /Kaata Gold invoice/);
  assert.match(unpaidHTML, /<header dir="ltr"><strong lang="en">/);
  assert.doesNotMatch(unpaidHTML, /Access through|Gold active until|Set after payment/);
  assert.ok(unpaidHTML.includes(`aria-label="Invoice ${INVOICE_CODE}"`));
  assert.match(unpaidHTML, /Not paid yet/);
  assert.ok(unpaidHTML.includes("--slip-mark:" + SLIP_TONES.unpaid.mark));
  assert.match(unpaidHTML, /Amount due\s*<strong>200 AFN/);
  assert.doesNotMatch(unpaidHTML, /<dt>(Issued|Activated on)<\/dt>/);
  assert.match(unpaidHTML, /<dt>Due date<\/dt><dd>Nov 14, 2026/);
  assert.match(unpaidHTML, /Fixture &lt;b&gt;Customer&lt;\/b&gt;/);
  assert.match(unpaidHTML, /Print \/ save PDF/);
  assert.doesNotMatch(unpaidHTML, /Payment date|kaata-pro-print/);

  const paidHTML = preview({ kind: "invoice", invoice: paid });
  assert.match(paidHTML, /Amount paid\s*<strong>200 AFN/);
  assert.match(paidHTML, /<dt>Access through<\/dt><dd>Dec 11, 2026<\/dd>/);
  assert.match(paidHTML, /<dt>Payment date<\/dt><dd>Nov 10, 2026/);
  assert.doesNotMatch(paidHTML, /Amount due|Due date|Nov 14, 2026/);
  assert.ok(paidHTML.includes("--slip-mark:" + SLIP_TONES.paid.mark));

  const voidHTML = preview({ kind: "invoice", invoice: voided });
  assert.match(voidHTML, />Cancelled</);
  assert.ok(voidHTML.includes("--slip-mark:" + SLIP_TONES.void.mark));
  assert.match(voidHTML, /Amount due\s*<strong>0 AFN/);
  assert.match(voidHTML, /<dt>Cancelled on<\/dt><dd>Nov 10, 2026/);
  assert.doesNotMatch(voidHTML, /Amount paid|Access through|Due date/);
});

test("receipt previews show evidence of money received without an amount due", () => {
  const html = preview({ kind: "receipt", receipt });
  assert.match(html, /Receipt preview/);
  assert.match(html, /Kaata Gold payment receipt/);
  assert.ok(html.includes(`aria-label="Receipt ${RECEIPT_CODE}"`));
  assert.match(html, /<dt>Payment method<\/dt><dd>Cash/);
  assert.match(html, /<dt>Payment reference<\/dt><dd><bdi dir="ltr">CASH-1042/);
  assert.match(html, /Amount paid\s*<strong>200 AFN/);
  assert.match(html, /<dt>Access through<\/dt><dd>Dec 11, 2026<\/dd>/);
  assert.doesNotMatch(html, /Amount due|Due date/);
});

test("a receipt shows its linked invoice once in all languages and keeps the Kaata receipt number", async () => {
  const linked = {
    ...receipt,
    linked_invoice_number: INVOICE_CODE,
    payment: { ...manualPayment, reference: INVOICE_CODE },
  };
  globalThis.fetch = async () => Response.json(linked);
  const data = await runBillingOperation(KEY, ACCOUNT, {
    kind: "receipt",
    payment: linked.payment,
  });
  for (const [lang, label] of [
    ["en", "Invoice number"],
    ["fa", "شمارهٔ بل"],
    ["ps", "د بېل شمېره"],
  ] as const) {
    const slip = goldSlip(data, lang);
    assert.equal(slip.number, RECEIPT_CODE);
    assert.deepEqual(
      slip.details.filter((d) => d.value === INVOICE_CODE),
      [{ label, value: INVOICE_CODE, code: true }],
    );
  }
  const transaction = goldSlip(
    { kind: "receipt", receipt: { ...linked, payment: manualPayment } },
    "en",
  );
  assert.ok(transaction.details.some((d) => d.value === manualPayment.reference));
  assert.ok(transaction.details.some((d) => d.value === INVOICE_CODE));
  const internal = "KPRO-P-1234567890ABCDEF1234";
  const standalone = goldSlip(
    {
      kind: "receipt",
      receipt: { ...receipt, payment: { ...manualPayment, reference: internal } },
    },
    "en",
  );
  assert.equal(standalone.number, RECEIPT_CODE);
  assert.ok(!JSON.stringify(standalone).includes(internal));
  globalThis.fetch = async () => Response.json({ ...linked, linked_invoice_number: "bad" });
  await assert.rejects(
    () => runBillingOperation(KEY, ACCOUNT, { kind: "receipt", payment: linked.payment }),
    (error: unknown) => error instanceof BillingWriteError && error.unconfirmed,
  );
});

test("an open invoice shows existing Gold access separately from the money still due", () => {
  const html = renderToStaticMarkup(
    <AdminProDocument
      data={{ kind: "invoice", invoice: open }}
      language="en"
      currentAccessUntil="2099-01-01T19:29:59Z"
      recipient={recipient}
      onClose={() => {}}
    />,
  );
  assert.match(html, />Not paid yet</);
  assert.match(html, /Amount due\s*<strong>200 AFN/);
  assert.match(html, /<dt>Gold active until<\/dt><dd>Jan 1, 2099<\/dd>/);
  assert.match(html, /<dt>Due date<\/dt><dd>Nov 14, 2026<\/dd>/);
  assert.match(html, /Gold active until: 1 Jan 2099 ✅/);
  const paper = html.match(/<article\b[\s\S]*?<\/article>/)?.[0];
  assert.ok(paper);
  // The picture is forwarded without its message, so it says how to pay too.
  assert.match(paper, /How to pay/);
  assert.match(paper, /HesabPay, Atoma Pay, Etisalat M-Hawala or a hawala to Sarai Shahzada/);
  assert.match(paper, /<dt>Send to<\/dt><dd><bdi dir="ltr">\+93700000001/);
  assert.match(paper, /<dt>Recipient<\/dt><dd>Sample Recipient/);
  assert.match(html, /Send to: \+93700000001\nRecipient: Sample Recipient/);
  assert.doesNotMatch(html, /Set after payment|Amount paid|Payment received/);
});

test("unpaid WhatsApp drafts include the plan, amount, deadline and how to pay without claiming payment", () => {
  const now = Date.parse(ISSUED);
  const currentAccessUntil = THROUGH;
  for (const [lang, method, otherMethod, hawala, market, receiptWord] of [
    ["en", "HesabPay", "Atoma Pay", "M-Hawala", "Sarai Shahzada", "receipt"],
    ["fa", "حساب‌پی", "اتوما پی", "ام‌حواله", "سرای شهزاده", "رسید"],
    ["ps", "حساب‌پي", "اټوما پي", "ام‌حوال", "سرای شهزاده", "رسید"],
  ] as const) {
    const invoice = { ...open, plan_id: "web_pro_yearly", amount_minor: 200000 } as const;
    const data = { kind: "invoice", invoice } as const;
    const slip = goldSlip(data, lang, { currentAccessUntil, recipient, now });
    const until = billingDateLabel(THROUGH, lang);
    assert.equal(slip.details[1].value, until);
    assert.equal(slip.messageExpiresAt, Date.parse(THROUGH));
    const lines = slip.message.split("\n");
    const activeDate = { en: "11 Dec 2026", fa: "۲۰ قوس ۱۴۰۵", ps: "۲۰ لیندۍ ۱۴۰۵" }[lang];
    const dueDate = { en: "14 Nov 2026", fa: "۲۳ عقرب ۱۴۰۵", ps: "۲۳ لړم ۱۴۰۵" }[lang];
    assert.ok(lines[2].endsWith(": " + activeDate + " ✅"));
    assert.ok(lines[3].endsWith(": " + dueDate));
    assert.ok(slip.message.includes(slip.details[0].value));
    assert.ok(lines[1].endsWith(": " + messageAmount(invoice.amount_minor, lang)));
    assert.ok(slip.message.includes(method));
    assert.ok(slip.message.includes(otherMethod));
    assert.ok(slip.message.includes(hawala));
    assert.ok(slip.message.includes(market));
    assert.match(slip.total, /^2,000 /);
    // Phone credit has its own price, for a year and for a month.
    const annualCredit = {
      en: "2,200\u00a0AFN",
      fa: "\u20662,200\u2069\u00a0افغانی",
      ps: "\u20662,200\u2069\u00a0افغانۍ",
    }[lang];
    assert.ok(lines.some((line) => line.endsWith(": " + annualCredit)));
    const monthly = goldSlip({ kind: "invoice", invoice: open }, lang, { recipient, now });
    assert.ok(monthly.message.includes(messageAmount(22000, lang)));
    assert.ok(!monthly.message.includes(annualCredit));
    assert.ok(slip.message.includes(receiptWord));
    const phone = lang === "en" ? recipient.phone : "\u2066" + recipient.phone + "\u2069";
    const numberAt = lines.findIndex((line) => line.endsWith(": " + phone));
    assert.ok(numberAt > 0);
    assert.ok(lines[numberAt + 1].endsWith(": " + recipient.name));
    // Without a wallet the sheet leaves "how to pay" out and the message asks for a reply.
    const withoutRecipient = goldSlip(data, lang, { currentAccessUntil, now });
    const { pay, ...sheet } = slip;
    assert.deepEqual(pay?.rows.map((row) => row.value), [recipient.phone, recipient.name]);
    assert.deepEqual({ ...sheet, message: withoutRecipient.message }, withoutRecipient);
    // The sheet has the ordinary price only. Phone credit costs more.
    assert.ok(!JSON.stringify(pay).includes("2,200"));
    assert.ok(!withoutRecipient.message.includes(annualCredit));
    assert.ok(!withoutRecipient.message.includes(recipient.phone));
    assert.doesNotMatch(slip.message, /https?:/);
    assert.ok(!slip.message.includes(open.bill_to_email));
    assert.ok(!slip.message.includes(invoice.invoice_number));
    const expired = goldSlip(data, lang, { currentAccessUntil, now: Date.parse(THROUGH) });
    assert.equal(expired.messageExpiresAt, undefined);
    assert.ok(!JSON.stringify(expired).includes(until));
    assert.ok(!expired.message.includes(activeDate));
    assert.doesNotMatch(expired.message, /✅|فعال|is active/);
    const withoutDue = goldSlip({ kind: "invoice", invoice: { ...invoice, due_on: null } }, lang, {
      now,
    });
    assert.doesNotMatch(withoutDue.message, /undefined|null|مهلت پرداخت|Due date|وروستۍ نېټه|✅/);
  }
});

test("a WhatsApp sale quotes the term from activation, even when payment is due later", () => {
  const activatedAt = "2027-01-30T19:35:00Z"; // January 31 in Kabul
  const currentAccessUntil = "2027-02-02T19:29:59Z";
  for (const lang of ["en", "fa", "ps"] as const) {
    for (const [plan_id, end] of [
      ["web_pro_monthly", "2027-02-28"],
      ["web_pro_yearly", "2028-01-31"],
    ] as const) {
      const invoice = { ...open, issued_at: activatedAt, plan_id, due_on: "2027-02-01" };
      const data = { kind: "invoice", invoice } as const;
      const context = { recipient, activatedAt, currentAccessUntil, now: Date.parse(activatedAt) };
      const slip = goldSlip(data, lang, context);
      const later = goldSlip(data, lang, { ...context, now: context.now + 86400000 });
      assert.equal(later.message, slip.message);
      assert.ok(
        slip.message.startsWith(
          lang === "fa" ? "کاتا گولد" : lang === "ps" ? "کاټه ګولډ" : "We’ve activated",
        ),
      );
      for (const day of ["2027-01-31", end, "2027-02-01"]) {
        const value = billingDateLabel(day, lang);
        // The document leaves the activation day to the message.
        assert.equal(
          slip.details.some((row) => row.value === value),
          day !== "2027-01-31",
        );
        const at = day === "2027-01-31" ? 4 : day === end ? 5 : 6;
        assert.ok(slip.message.split("\n")[at].endsWith(": " + messageDay(Date.parse(day), lang)));
      }
      const expired = goldSlip(data, lang, { ...context, now: Date.parse(currentAccessUntil) });
      assert.doesNotMatch(expired.message, /✅|فعال|is active/);
    }
  }
});

test("Gold WhatsApp drafts use named lines and never join facts with dots", () => {
  const context = {
    recipient, activatedAt: ISSUED, currentAccessUntil: THROUGH, now: Date.parse(PAID),
  };
  for (const lang of ["en", "fa", "ps"] as const) {
    for (const data of [
      { kind: "invoice", invoice: open },
      { kind: "invoice", invoice: { ...open, plan_id: "web_pro_yearly" } },
      { kind: "invoice", invoice: paid },
      { kind: "invoice", invoice: voided },
      { kind: "receipt", receipt },
      { kind: "grant", name: "Fixture", grantedAt: ISSUED, expiresAt: THROUGH },
    ] as const) {
      const { message } = goldSlip(data, lang, context);
      assert.doesNotMatch(message, /·|<[^>]*>|\n{3,}/);
      for (const line of message.split("\n").filter((line) => /[0-9۰-۹]/.test(line))) {
        assert.match(line, /^[^:\n]+: [^:.]+$/);
      }
    }
  }
});

test("only an unpaid invoice can request a transfer", () => {
  const context = {
    recipient,
    currentAccessUntil: THROUGH,
    activatedAt: ISSUED,
    now: Date.parse(PAID),
  };
  for (const data of [
    { kind: "invoice", invoice: paid },
    { kind: "invoice", invoice: voided },
    { kind: "receipt", receipt },
    { kind: "grant", name: "Fixture", grantedAt: ISSUED, expiresAt: THROUGH },
  ] as const) {
    const slip = goldSlip(data, "en", context);
    assert.ok(!JSON.stringify(slip).includes(recipient.phone));
    assert.ok(!slip.message.includes(recipient.name));
  }
  for (const method of ["atoma_pay", "hesabpay_transfer"] as const) {
    const manual = { ...manualPayment, method };
    const data = { kind: "receipt", receipt: { ...receipt, payment: manual } } as const;
    assert.equal(documentPaidThrough(data, { payments: [providerPayment] }), null);
    assert.equal(documentPaidThrough(data, { payments: [manual] }), THROUGH);
    assert.ok(
      goldSlip(data, "en", context).details.some(
        (row) => row.value === (method === "atoma_pay" ? "Atoma Pay" : "HesabPay transfer"),
      ),
    );
  }
});

test("a new Gold term cannot make an older invoice or another provider's receipt look newly activated", () => {
  const current = { payments: [manualPayment], paid_expires_at: "2028-12-10T12:00:00Z" };
  assert.equal(documentPaidThrough({ kind: "invoice", invoice: paid }, current), THROUGH);
  assert.equal(
    documentPaidThrough({ kind: "invoice", invoice: { ...paid, payment_id: REQUEST } }, current),
    null,
  );
  assert.equal(
    documentPaidThrough(
      { kind: "receipt", receipt: { ...receipt, payment: providerPayment } },
      current,
    ),
    null,
  );
});

test("Gold slips show the original payment's end date in every language, even on reprints", () => {
  const now = Date.parse(PAID);
  for (const [lang, label] of [
    ["en", "Access through"],
    ["fa", "اعتبار تا"],
    ["ps", "د لاسرسي وروستۍ نېټه"],
  ] as const) {
    const currentAccessUntil = "2028-01-01T19:29:59Z";
    const cancelled = goldSlip({ kind: "invoice", invoice: voided }, lang, {
      currentAccessUntil,
      now,
    });
    assert.ok(!cancelled.details.some((row) => row.label === label));
    for (const data of [
      { kind: "invoice", invoice: paid },
      { kind: "receipt", receipt },
    ] as const) {
      const reprint = goldSlip(data, lang, { paidExpiresAt: null, currentAccessUntil, now });
      assert.deepEqual(reprint.details[1], { label, value: billingDateLabel(THROUGH, lang) });
      assert.equal(reprint.messageExpiresAt, undefined);
      assert.doesNotMatch(JSON.stringify(reprint), /app\/subscription|2028|۲۰۲۸/);
    }
  }
});

test("older HesabPay receipts without a saved term never use an unrelated account expiry", () => {
  const data = { kind: "receipt", receipt: { ...receipt, payment: providerPayment } } as const;
  const account = { payments: [providerPayment], paid_expires_at: THROUGH };
  const term = documentPaidThrough(data, account);
  assert.equal(term, null);
  assert.ok(
    !goldSlip(data, "en", { paidExpiresAt: term }).details.some(
      ({ label }) => label === "Access through",
    ),
  );
});

test("Gold dates use Kabul days and full local Gregorian month names", () => {
  const instant = "2026-03-31T19:30:00Z";
  assert.equal(billingDateLabel(instant, "ps"), "۱ اپرېل ۲۰۲۶");
  assert.equal(billingDateLabel(instant, "fa"), "۱ اپریل ۲۰۲۶");
  assert.equal(billingDateLabel("2026-12-25", "ps"), "۲۵ دسمبر ۲۰۲۶");
});

test("slips and WhatsApp messages use the chosen language, actual plan and payment state", () => {
  const now = Date.parse(PAID);
  const expires = THROUGH;
  for (const [lang, monthly, yearly] of [
    ["en", "monthly", "yearly"],
    ["fa", "ماهانه", "سالانه"],
    ["ps", "میاشتنی", "کلنی"],
  ] as const) {
    const bill = goldSlip({ kind: "invoice", invoice: paid }, lang, {
      paidExpiresAt: expires,
      now,
    });
    assert.equal(bill.dir, lang === "en" ? "ltr" : "rtl");
    assert.equal(bill.number, INVOICE_CODE);
    assert.equal(bill.messageExpiresAt, Date.parse(expires));
    assert.ok(bill.message.includes(messageDay(Date.parse(expires), lang)));
    assert.ok(bill.message.includes(messageDay(Date.parse(PAID), lang)));
    assert.ok(bill.message.includes(messageAmount(paid.amount_minor, lang)));
    assert.ok(bill.message.toLowerCase().includes(monthly));
    assert.match(bill.message, /✅[\s\S]*💛🙏/);
    assert.ok(!bill.message.includes(open.bill_to_email));
    const payment = { ...manualPayment, plan_id: "web_pro_yearly" } as const;
    const proof = goldSlip({ kind: "receipt", receipt: { ...receipt, payment } }, lang, {
      paidExpiresAt: expires,
      now,
    });
    assert.ok(proof.message.toLowerCase().includes(yearly));
    assert.ok(proof.message.includes(messageAmount(payment.amount_minor, lang)));
    assert.equal(proof.details.at(-1)?.value, "CASH-1042");
    assert.doesNotMatch(proof.message, /CASH-1042/);
    const unpaid = goldSlip({ kind: "invoice", invoice: open }, lang, {
      paidExpiresAt: expires,
      now,
    });
    const cancelled = goldSlip({ kind: "invoice", invoice: voided }, lang, {
      currentAccessUntil: expires,
      now,
    });
    assert.notEqual(cancelled.message, unpaid.message);
    assert.doesNotMatch(JSON.stringify(cancelled), /Duplicate billing request|✅/);
    assert.doesNotMatch(unpaid.message, /✅/);
    assert.equal(unpaid.messageExpiresAt, undefined);
    const expired = goldSlip({ kind: "invoice", invoice: paid }, lang, {
      paidExpiresAt: expires,
      now: Date.parse(expires),
    });
    assert.doesNotMatch(expired.message, /is active|فعال/);
    assert.equal(expired.messageExpiresAt, undefined);
  }
});

test("a complimentary slip shows the Kabul expiry without a price or invoice number", () => {
  const slip = goldSlip(
    { kind: "grant", name: "Customer", grantedAt: ISSUED, expiresAt: "2028-01-01T19:29:59Z" },
    "en",
  );
  assert.equal(slip.number, "");
  assert.equal(slip.total, "Jan 1, 2028");
  assert.match(slip.message, /complimentary Kaata Gold access is active/);
  assert.match(slip.message, /From: 8 Nov 2026\nUntil: 1 Jan 2028/);
  assert.doesNotMatch(JSON.stringify(slip), /AFN|Amount paid/);
});
