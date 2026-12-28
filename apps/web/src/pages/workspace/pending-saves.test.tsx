import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../../lib/i18n";
import { WebApiError } from "../../lib/web-auth";
import {
  hasPendingWebWrite,
  retryPendingWebWrite,
  WebPendingUnitChange,
  type WebLedger,
} from "../../lib/web-ledger";
import { WebLedgerError } from "../../lib/web-ledger-protocol";
import { fakeBrowser } from "../../lib/web-outbox.fixture";
import { transactionChange } from "../../lib/web-transactions";
import { workspaceCopy } from "./copy";
import { inventoryCopy } from "./inventory-copy";
import {
  keepPendingSale,
  neverSent,
  pendingPOSKey,
  pendingSaleKey,
  pendingSaleLeaves,
  readPendingPOSCheckout,
} from "./inventory-pos-model";
import { PendingUnitNotice } from "./PendingUnitNotice";
import { saleRefusal } from "./sale-refusal";
import { book, customer, privateRow } from "./tally-fixture";
import { unsentCopy } from "./unsent-copy";

test("only a definitive refusal unlocks the cart on a repeat sale", () => {
  for (const [status, code] of [
    [422, "credit_limit_exceeded"], [422, "bill_requires_private_customer"],
    [404, "customer_missing"], [404, "product_missing"],
    [422, "bill_entry_rejected"], [403, "pro_required"],
  ] as const) {
    for (const lang of ["en", "fa", "ps"] as const) {
      const result = saleRefusal(new WebApiError("", status, code), true, lang);
      assert.equal(result?.clear, true, code);
      assert.ok(result.message && result.message !== workspaceCopy[lang].saveError);
    }
    assert.equal(saleRefusal(new WebApiError("", 503, code), true, "en"), undefined);
  }
});

test("a repeat that the server has nothing of unlocks the cart, and only that one", () => {
  const conflict = (details: Record<string, unknown>) =>
    new WebApiError("", 409, "transaction_conflict", undefined, undefined, details);
  for (const lang of ["en", "fa", "ps"] as const) {
    const refused = saleRefusal(conflict({ not_saved: true }), true, lang);
    assert.deepEqual(refused, { message: inventoryCopy[lang].conflict, clear: true });
  }
  for (const details of [{}, { not_saved: false }, { not_saved: true, saved_revision: 8 }])
    assert.equal(saleRefusal(conflict(details), true, "en")?.clear, false);
});

test("ambiguous refusals explain why the original sale must stay pending", () => {
  const conflict = new WebApiError("", 409, "transaction_conflict");
  assert.equal(saleRefusal(conflict, false, "en")?.clear, true);
  for (const error of [
    conflict, new WebApiError("", 401, "session_expired"), new WebApiError("", 403, "inventory_forbidden"),
    new WebApiError("", 403, "transaction_forbidden"), new WebApiError("", 426, "upgrade_required"),
    new WebApiError("", 422, "unknown"), new WebLedgerError("", "stale_person"),
    new WebApiError("", 404, "product_missing", undefined, undefined, { saved_revision: 8 }),
  ]) {
    const result = saleRefusal(error, true, "en");
    assert.equal(result?.clear, false);
    assert.ok(result.message);
  }
  assert.equal(saleRefusal(new TypeError("network offline"), true, "en"), undefined);
});

test("a sale that never left this browser is free again after any refusal here", () => {
  for (const code of ["stale_person", "person_read_only", "permission_denied"]) {
    const cause = new WebLedgerError("", code);
    assert.equal(saleRefusal(cause, true, "en")?.clear, false, code);
    assert.equal(saleRefusal(cause, true, "en", true)?.clear, true, code);
  }
  // No answer is still no answer.
  assert.equal(saleRefusal(new TypeError("network offline"), true, "en", true), undefined);

  const values = new Map<string, string>();
  const tab = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
  const sale = transactionChange(null, {
    kind: "sale", payment_method: "cash", category: "", amount_minor: 6500, currency: "AFN",
    note: "", date: "2026-12-28",
    bill: {
      number: "7", customer: "", paid_minor: 6500, discount_minor: 0,
      items: [{ name: "Rice", qty_milli: 1000, unit_minor: 6500 }],
    },
  });
  keepPendingSale(tab, "sale", [sale]);
  assert.equal(readPendingPOSCheckout(tab, "sale")?.[0].id, sale.id);
  assert.equal(neverSent(tab, "sale", [sale]), true);
  pendingSaleLeaves(tab, "sale");
  assert.equal(neverSent(tab, "sale", [sale]), false);
  assert.equal(readPendingPOSCheckout(tab, "sale")?.[0].id, sale.id);
  // The mark of another sale says nothing about this one.
  keepPendingSale(tab, "sale", [{ ...sale, mutation_id: crypto.randomUUID() }]);
  assert.equal(neverSent(tab, "sale", [sale]), false);
  // Each of the two Sell pages keeps its own.
  assert.notEqual(pendingSaleKey("a", "b"), pendingPOSKey("a", "b"));
});

test("after conversion, retry checks the original events without sending old amounts", async () => {
  const browser = fakeBrowser();
  browser.install();
  try {
    const accountID = crypto.randomUUID();
    const installID = crypto.randomUUID();
    const claims = { account_id: accountID, install_id: installID, exp: Math.floor(Date.now() / 1000) + 3600 };
    browser.memory.set("kaata_web_session_v2", JSON.stringify({
      ...claims, session_jwt: "h." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".s",
      default_vault_id: null, user: { name: "Test", has_password: true },
    }));
    const person = customer();
    const vaultID = crypto.randomUUID();
    const converted: WebLedger = book({
      vault_id: vaultID, rial_version: 5, people: [person], enabled_currencies: ["IRT"],
      currency: "IRT", default_entry_currency: "IRT", legacy_currency: "IRT",
    });
    const key = "kaata_web_pending_v1";
    const event = {
      event_id: "original", event_type: "entry_created", relationship_id: person.relationship_id,
      target_id: "entry", payload: { amount_afn: 12340, currency: "IRR" },
    };
    const pending = { accountID, installID, vaultID, result: "entry", events: [event], rial_version: 0 };
    const stored = JSON.stringify(pending);
    browser.memory.set(key, stored);
    const requests: string[] = [];
    browser.network.fetch = async (url, init) => {
      requests.push((init?.method ?? "GET") + " " + new URL(String(url)).pathname);
      return Response.json(converted);
    };

    let review: WebPendingUnitChange | undefined;
    try {
      await retryPendingWebWrite();
    } catch (error) {
      assert.ok(error instanceof WebPendingUnitChange);
      review = error;
    }
    assert.ok(review);
    assert.equal(review.code, "book_changed");
    assert.equal(browser.memory.get(key), stored);
    for (const lang of ["en", "fa", "ps"] as const) {
      const html = renderToStaticMarkup(
        <I18nProvider initial={lang}>
          <PendingUnitNotice change={review} busy={false} onRemove={() => {}} />
        </I18nProvider>,
      );
      assert.ok(html.includes(person.name) && html.includes("12340"));
      assert.ok(html.includes(lang === "en" ? "Iranian Rial" : "ریال"));
      assert.ok(html.includes(workspaceCopy[lang].bookChanged) && html.includes(unsentCopy[lang].remove));
    }

    // A stale Remove button cannot discard another tab's later save.
    const other = JSON.stringify({ ...pending, result: "another" });
    browser.memory.set(key, other);
    await assert.rejects(review.remove(), { code: "pending_write" });
    assert.equal(browser.memory.get(key), other);
    browser.memory.set(key, stored);
    await review.remove();
    assert.equal(hasPendingWebWrite(), false);

    // The tally exists under the original id with the converted amount.
    converted.entries = [privateRow({ id: "entry", currency: "IRT", amount_afn: "1234" })];
    browser.memory.set(key, stored);
    assert.equal(await retryPendingWebWrite(), vaultID);
    assert.equal(hasPendingWebWrite(), false);
    browser.memory.set(key, JSON.stringify({ ...pending, inventory: { id: "entry" } }));
    await assert.rejects(retryPendingWebWrite(), { code: "book_changed", stockOnly: true });
    assert.equal(hasPendingWebWrite(), true);
    // Ledger reads can also refresh this user's list preferences.
    assert.equal(requests.filter((request) => request === "GET /v1/sync/ledger").length, 3);
    assert.ok(requests.every((request) => request.startsWith("GET ")));
  } finally {
    browser.restore();
  }
});
