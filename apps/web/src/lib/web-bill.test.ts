import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { parseSharedLedger } from "./shared-ledger";
import { buildWebBill, createWebBillLink, reviewBillMedia } from "./web-bill";
import { resolveBillLanguage, validBillMessage, webBillSettings } from "./web-bill-settings";
import { clearWebSession, type WebSession } from "./web-auth";
import type { WebEntry, WebLedger, WebPerson } from "./web-ledger";

const customer: WebPerson = {
  relationship_id: "customer",
  user_id: "private-customer-id",
  name: "Customer",
  phone_e164: "+93700123456",
  note: "Private staff note",
  default_entry_currency: null,
  archived_at: null,
  read_only: false,
  read_only_reason: null,
  settled_through: { AFN: 10 },
};

function entry(id: string, overrides: Partial<WebEntry> = {}): WebEntry {
  return {
    id,
    relationship_id: customer.relationship_id,
    type: "debt",
    amount_afn: "12.34",
    currency: "AFN",
    note: "Invoice note",
    created_at: 7,
    recorded_at_ms: 9,
    updated_at: 9,
    current_event_id: "private-event-id",
    is_deleted: false,
    read_only: false,
    settled_at: 10,
    ...overrides,
  };
}

function ledger(entries: WebEntry[] = []): WebLedger {
  return {
    vault_id: "private-vault-id",
    name: "Corner Shop",
    role: "owner",
    currency: "AFN",
    legacy_currency: "AFN",
    default_entry_currency: "AFN",
    bill_links_enabled: true,
    enabled_currencies: ["AFN", "USD"],
    archived_at_ms: null,
    server_seq: 0,
    hlc_last: { pms: 0, l: 0, did: "private-device-id" },
    device_registered: false,
    people: [customer],
    entries,
    incomplete_people: 0,
  };
}

test("private bills preserve independent currencies, both dates, and customer-facing entry notes", () => {
  const bill = buildWebBill(
    ledger([
      Object.assign(entry("afn"), { bill: { items: [{ unit_cost_minor: 987654321 }] } }),
      entry("usd", { currency: "USD", type: "payment", amount_afn: "0.21", settled_at: null }),
      entry("deleted", { is_deleted: true, note: "Deleted note" }),
      entry("disputed", { disputed_at: 30, note: "Disputed note" }),
      entry("other", { relationship_id: "other-customer", note: "Other customer's note" }),
    ]),
    customer.relationship_id,
    "ps",
    50,
  );
  assert.equal(bill.v, 2);
  assert.equal(bill.shop, "Corner Shop");
  assert.equal(bill.calendar, "jalali");
  assert.deepEqual(
    bill.currencies.map(({ currency, balance }) => [currency, balance]),
    [
      ["AFN", 12.34],
      ["USD", -0.21],
    ],
  );
  assert.deepEqual(bill.currencies[0].settled_boundaries, [10]);
  assert.deepEqual(bill.currencies[0].entries, [
    {
      currency: "AFN",
      type: "debt",
      amount: 12.34,
      note: "Invoice note",
      date: 7,
      recorded_at_ms: 9,
    },
  ]);
  assert.equal(bill.currencies[1].entries.length, 1);
  const body = JSON.stringify(bill);
  assert.doesNotMatch(
    body,
    /unit_cost_minor|987654321|private-|Private staff note|Deleted note|Disputed note|Other customer|93700123456/,
  );
  assert.deepEqual(parseSharedLedger(JSON.parse(body)), bill);
});

test("cancelled invitations keep the same customer's private entries without exposing shared history", () => {
  const binding = {
    id: "unused",
    currency: "AFN",
    role: "a",
    history_order: "1",
    linked_at_ms: 11,
    closed_at_ms: 20,
    recording_mode: "review",
    rev: 2,
    unjoined_invitation: true,
  } as const;
  const unused = {
    unused_invitations_only: true,
    tabs: [binding],
    balances: [],
    pending_for_you: 0,
    private_writable: true,
  };
  const book: WebLedger = {
    ...ledger([entry("unrelated", { relationship_id: "other" })]),
    shared_private_entries: [
      entry("before"),
      entry("after", {
        type: "payment",
        amount_afn: "2.34",
        created_at: 21,
        recorded_at_ms: 21,
        settled_at: null,
      }),
      entry("other", { relationship_id: "other" }),
    ],
    people: [{ ...customer, read_only: true, read_only_reason: "shared_tab", shared: unused }],
  };
  const preview = () => buildWebBill(book, customer.relationship_id, "en", 50);
  const bill = preview();
  assert.equal(bill.currencies[0].balance, 10);
  assert.equal(bill.currencies[0].entries.length, 2);
  for (const change of [
    { unused_invitations_only: undefined },
    { unused_invitations_only: false },
    { tabs: [{ ...binding, closed_at_ms: null }] },
    { tabs: [{ ...binding, unjoined_invitation: false }] },
    { tabs: [{ ...binding, role: "b" as const }] },
  ]) {
    book.people[0].shared = { ...unused, ...change };
    assert.throws(preview);
  }
});

test("bill language defaults to the app, supports fixed languages and defers ask to the sender", () => {
  assert.equal(resolveBillLanguage(undefined, "fa"), "fa");
  assert.equal(resolveBillLanguage("auto", "ps"), "ps");
  assert.equal(resolveBillLanguage("ask", "fa"), null);
  for (const lang of ["en", "ps", "fa"] as const) {
    assert.equal(resolveBillLanguage(lang, "en"), lang);
  }
});

test("a customer's language follows the recipient across bill preview and publication", () => {
  const book = ledger([entry("one")]);
  book.bill_language = "fa";
  book.bill_messages = { ps: "مننه {name}", fa: "تشکر {name}" };
  const pashto = { ...customer, bill_language: "ps" as const };
  book.people = [pashto];
  const settings = webBillSettings(book, pashto);
  const locale = resolveBillLanguage(settings.language, "en");
  assert.equal(locale, "ps");
  assert.equal(settings.messages[locale], "مننه {name}");
  const bill = buildWebBill(book, pashto.relationship_id, locale);
  assert.equal(parseSharedLedger(JSON.parse(JSON.stringify(bill)))?.locale, "ps");
  assert.equal(webBillSettings(book, customer).language, "fa");
  const ask = webBillSettings(book, { ...customer, bill_language: "ask" });
  assert.equal(resolveBillLanguage(ask.language, "en"), null);
  assert.equal(book.bill_language, "fa");
});

test("the editor requires a nonblank template and counts Unicode characters", () => {
  for (const value of ["", " \n\t ", "\u0000", "bad\udc00", "🙂".repeat(1001)]) {
    assert.equal(validBillMessage(value), false);
  }
  assert.equal(validBillMessage("🙂".repeat(1000)), true);
  assert.equal(validBillMessage("سلام {name}"), true);
});

test("partial shared histories and amounts the bill format cannot represent are refused", () => {
  const book = ledger();
  book.people = [{ ...customer, read_only_reason: "shared_tab" }];
  assert.throws(() => buildWebBill(book, customer.relationship_id, "en"), {
    message: "unavailable",
  });
  const large = ledger([entry("large", { amount_afn: "90071992547409.91" })]);
  assert.throws(() => buildWebBill(large, customer.relationship_id, "en"), { message: "invalid" });
});

function signedIn(t: TestContext) {
  const session: WebSession = {
    account_id: "fixture-account",
    install_id: "fixture-install",
    default_vault_id: null,
    session_jwt: "",
    user: { has_password: false },
  };
  session.session_jwt = `header.${Buffer.from(
    JSON.stringify({
      account_id: session.account_id,
      install_id: session.install_id,
      exp: Math.floor(Date.now() / 1000) + 60,
    }),
  ).toString("base64url")}.signature`;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalFetch = globalThis.fetch;
  const storage = new Map([["kaata_web_session_v2", JSON.stringify(session)]]);
  const fakeStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: Object.assign(new EventTarget(), {
      localStorage: fakeStorage,
      sessionStorage: fakeStorage,
    }),
  });
  t.after(() => {
    clearWebSession();
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  });

  const token = "abcDEF_012-34567";
  const link = `https://kaata.af/v2/${token}`;
  return { session, token, link, signal: new AbortController().signal };
}

test("publication requires a fresh authorized read of the exact preview and honors book settings", async (t) => {
  const { session, token, link, signal } = signedIn(t);
  const book = ledger([entry("one")]);
  const reviewed = buildWebBill(book, customer.relationship_id, "en", 50);
  const requests: string[] = [];
  const preferenceReads: { method: string; authorization: string | null }[] = [];
  let responseURL = link;
  let denyRead = false;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    if (path === `/v1/vaults/${book.vault_id}/shared-customer-list-preferences`) {
      preferenceReads.push({
        method: init?.method ?? "GET",
        authorization: new Headers(init?.headers).get("Authorization"),
      });
      return Response.json({ preferences: [] });
    }
    requests.push(path);
    if (path === "/v1/sync/ledger") {
      assert.equal(
        new Headers(init?.headers).get("Authorization"),
        `Bearer ${session.session_jwt}`,
      );
      return denyRead
        ? Response.json({ error: "forbidden" }, { status: 403 })
        : Response.json(book);
    }
    assert.equal(new Headers(init?.headers).has("Authorization"), false);
    assert.equal(init?.credentials, "omit");
    if (path === "/v1/shared/capabilities") return Response.json({ bill_versions: [1, 2, 3] });
    assert.equal(path, "/v1/shared");
    assert.deepEqual(JSON.parse(String(init?.body)), reviewed);
    return Response.json({ token, url: responseURL, bill_version: 2 });
  }) as typeof fetch;
  const settings = webBillSettings(book);
  const publish = () =>
    createWebBillLink(
      session,
      book.vault_id,
      customer.relationship_id,
      "en",
      reviewed,
      signal,
      undefined,
      settings,
    );

  assert.equal(await publish(), link);
  assert.deepEqual(preferenceReads, [{ method: "GET", authorization: `Bearer ${session.session_jwt}` }]);
  assert.deepEqual(requests.splice(0), [
    "/v1/shared/capabilities",
    "/v1/sync/ledger",
    "/v1/shared",
  ]);

  const previousPhone = book.people[0].phone_e164;
  book.people[0] = { ...book.people[0], phone_e164: "+93700000009" };
  await assert.rejects(
    createWebBillLink(
      session,
      book.vault_id,
      customer.relationship_id,
      "en",
      reviewed,
      signal,
      previousPhone,
    ),
    { message: "stale" },
  );
  assert.deepEqual(requests.splice(0), ["/v1/shared/capabilities", "/v1/sync/ledger"]);
  book.people[0] = { ...book.people[0], phone_e164: previousPhone };

  book.people[0] = { ...book.people[0], bill_language: "fa" };
  await assert.rejects(publish(), { message: "stale" });
  assert.deepEqual(requests.splice(0), ["/v1/shared/capabilities", "/v1/sync/ledger"]);
  delete book.people[0].bill_language;

  book.bill_messages = { en: "Updated while reviewing" };
  await assert.rejects(publish(), { message: "stale" });
  assert.deepEqual(requests.splice(0), ["/v1/shared/capabilities", "/v1/sync/ledger"]);
  delete book.bill_messages;

  responseURL = `https://kaata.af.evil.example/v2/${token}`;
  await assert.rejects(publish(), { message: "publish_failed" });
  assert.equal(requests.splice(0).at(-1), "/v1/shared");

  book.entries[0].note = "Changed during preview";
  await assert.rejects(publish(), { message: "stale" });
  assert.deepEqual(requests.splice(0), ["/v1/shared/capabilities", "/v1/sync/ledger"]);

  book.bill_links_enabled = false;
  await assert.rejects(publish(), { message: "unavailable" });
  assert.deepEqual(requests.splice(0), ["/v1/shared/capabilities", "/v1/sync/ledger"]);

  delete book.bill_links_enabled;
  await assert.rejects(publish(), { message: "unavailable" });
  assert.deepEqual(requests.splice(0), ["/v1/shared/capabilities", "/v1/sync/ledger"]);

  denyRead = true;
  await assert.rejects(publish(), { status: 403 });
  assert.deepEqual(requests, ["/v1/shared/capabilities", "/v1/sync/ledger"]);
});

test("reviewed hawala descriptions travel with the bill and require access at publication", async (t) => {
  const { session, token, link, signal } = signedIn(t);
  const linked = entry("hawala-row", {
    note: "حواله #35",
    hawala_id: "private-hawala-id",
    hawala_description: {
      sender: "احمد",
      recipient: "محمود",
      sender_account: true,
      recipient_account: true,
      destination: "هرات",
    },
  });
  const book = ledger([linked]);
  const reviewed = buildWebBill(book, customer.relationship_id, "fa", 50, false, true);
  assert.equal(reviewed.currencies[0].entries[0].description, "از حساب احمد به حساب محمود · هرات");
  assert.equal(reviewed.currencies[0].entries[0].note, "حواله #35");
  assert.equal(
    buildWebBill(book, customer.relationship_id, "fa").currencies[0].entries[0].description,
    undefined,
  );
  let published = 0;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    if (path === "/v1/shared/capabilities") return Response.json({ bill_versions: [2] });
    if (path === "/v1/sync/ledger") return Response.json(book);
    assert.equal(path, "/v1/shared");
    const body = String(init?.body);
    assert.doesNotMatch(body, /private-hawala-id|sender_account|recipient_account/);
    assert.deepEqual(JSON.parse(body), reviewed);
    published++;
    return Response.json({ token, url: link, bill_version: 2 });
  }) as typeof fetch;
  const publish = () =>
    createWebBillLink(session, book.vault_id, customer.relationship_id, "fa", reviewed, signal);
  assert.equal(await publish(), link);
  // A note that already names both people is not said twice.
  const note = "حواله #35 · از حساب احمد به حساب محمود · هرات";
  const whole = ledger([{ ...linked, note }]);
  const [row] = buildWebBill(whole, customer.relationship_id, "en", 50, false, true).currencies[0]
    .entries;
  assert.equal(row.note, note);
  assert.equal(row.description, undefined);
  delete linked.hawala_description;
  await assert.rejects(publish(), { message: "stale" });
  assert.equal(published, 1);
});

test("bill files require the reviewed authenticated customer, rows, media, and complete response", async (t) => {
  const { session, token, link, signal } = signedIn(t);
  const row = crypto.randomUUID();
  const bookWithFiles = ledger([
    entry(row),
    entry(crypto.randomUUID(), { relationship_id: "another person" }),
    entry(crypto.randomUUID(), { is_deleted: true }),
    entry(crypto.randomUUID(), { disputed_at: 1 }),
  ]);
  bookWithFiles.vault_id = crypto.randomUUID();
  const { vault_id: vault } = bookWithFiles;
  const base = `/v1/vaults/${vault}`;
  const photo = {
    id: crypto.randomUUID(),
    scope: "private",
    entry_id: row,
    kind: "image",
    content_type: "image/jpeg",
    byte_size: 100,
    can_delete: false,
  };
  const voice = { ...photo, id: crypto.randomUUID(), kind: "voice", content_type: "audio/webm" };
  const preview = buildWebBill(bookWithFiles, customer.relationship_id, "en", 50);
  const inspect = () => reviewBillMedia(session, bookWithFiles, customer.relationship_id, signal);
  let media = [photo, voice];
  let supported = true;
  let attachment_count = 2;
  let publicPosts = 0;
  let mediaPosts = 0;
  let conflict = false;
  globalThis.fetch = (async (input, init) => {
    const path = new URL(String(input)).pathname;
    const bearer = new Headers(init?.headers).get("authorization");
    if (path === "/v1/shared/capabilities") {
      assert.equal(bearer, null);
      return Response.json({ bill_versions: [2], bill_attachments: supported });
    }
    if (path === "/v1/shared") {
      assert.equal(bearer, null);
      publicPosts++;
      assert.deepEqual(JSON.parse(String(init?.body)), preview);
      assert.ok(!String(init?.body).includes(row));
      return Response.json({ token, url: link, bill_version: 2 });
    }
    assert.equal(bearer, `Bearer ${session.session_jwt}`);
    if (path === "/v1/sync/ledger") return Response.json(bookWithFiles);
    if (path === base + "/tally-attachments/query") {
      assert.deepEqual(JSON.parse(String(init?.body)), { private_ids: [row], shared_ids: [] });
      return Response.json({
        attachments: media,
        writable_private_ids: [],
        writable_shared_ids: [],
      });
    }
    assert.equal(path, base + "/shared");
    assert.equal(init?.method, "POST");
    mediaPosts++;
    const payload = JSON.parse(String(init?.body));
    assert.equal(payload.customer_id, customer.user_id);
    assert.equal(payload.bill.currencies[0].entries[0].id, row);
    assert.deepEqual(
      payload.attachments,
      [photo, voice].map(({ id, entry_id, scope }) => ({ id, entry_id, scope })),
    );
    assert.doesNotMatch(String(init?.body), /can_delete|byte_size|staff note|93700123456/);
    return conflict
      ? Response.json({ error_code: "bill_changed" }, { status: 409 })
      : Response.json({ token, url: link, bill_version: 2, attachment_count });
  }) as typeof fetch;
  const approved = await inspect();
  const createLink = (include = true) =>
    createWebBillLink(
      session,
      vault,
      customer.relationship_id,
      "en",
      preview,
      signal,
      customer.phone_e164,
      webBillSettings(bookWithFiles),
      include ? approved : undefined,
    );
  assert.equal(approved.files.length, 2);
  assert.equal(mediaPosts, 0, "review alone never publishes");
  assert.equal(await createLink(), link);
  assert.equal(mediaPosts, 1);
  media = [voice];
  await assert.rejects(createLink(), { message: "stale" });
  media = [photo, { ...voice, entry_id: crypto.randomUUID() }];
  await assert.rejects(inspect(), /Incomplete attachment/);
  media = [photo, photo];
  await assert.rejects(inspect(), { message: "invalid" });
  media = [photo, voice];
  supported = false;
  await assert.rejects(createLink(), { message: "publish_failed" });
  assert.equal(mediaPosts, 1);
  supported = true;
  conflict = true;
  await assert.rejects(createLink(), { message: "stale" });
  conflict = false;
  attachment_count = 1;
  await assert.rejects(createLink(), { message: "publish_failed" });
  assert.equal(
    publicPosts,
    0,
    "a failed media publication never falls back to an unauthenticated bill",
  );
  assert.equal(await createLink(false), link);
  assert.equal(publicPosts, 1);
  bookWithFiles.bill_links_enabled = false;
  await assert.rejects(inspect(), { message: "unavailable" });
});
