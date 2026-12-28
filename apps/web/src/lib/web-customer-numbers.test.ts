import assert from "node:assert/strict";
import { test } from "node:test";
import { peopleInView } from "../pages/workspace/model";
import { nextWebCustomerNumber, normalizeWebCustomerNumber, webCustomerNumberMatches } from "./web-customer-numbers";
import type { SignedPushEvent, WebLedger, WebPerson } from "./web-ledger";
import { canonicalWebEvent, webBase64ToBytes } from "./web-ledger-protocol";
import { buildContext, buildOperation, emptyWebPeople, operationPermission } from "./web-operations";
import { fakeBrowser } from "./web-outbox.fixture";
import { applyLedgerChanges, type LedgerChange } from "./web-projection";
import { canActInWebBook, privateWebLedger } from "./web-visibility";

const person = (name: string, number?: string): WebPerson => ({
  relationship_id: crypto.randomUUID(), user_id: crypto.randomUUID(), name, customer_number: number,
  phone_e164: null, default_entry_currency: null, archived_at: null, read_only: false, read_only_reason: null,
});
const book = (...people: WebPerson[]): WebLedger => ({
  vault_id: crypto.randomUUID(), name: "Test", role: "owner", currency: "AFN", legacy_currency: "AFN",
  default_entry_currency: "AFN", enabled_currencies: ["AFN"], archived_at_ms: null, server_seq: 1,
  hlc_last: { pms: 1, l: 0, did: crypto.randomUUID() }, device_registered: true,
  people, entries: [], incomplete_people: 0, customer_numbers_supported: true,
});

test("exact numbers precede name and phone matches, including duplicates and Persian digits", () => {
  const a = person("A", "25"), b = person("B", "25");
  const archived = { ...person("C", "25"), archived_at: 2 };
  const ledger = book(person("Name 25"), person("125"), person("Ignore", "125"), b, archived, a);
  for (const query of ["25", "۰۲۵", "٠٢٥"]) {
    assert.deepEqual(peopleInView(ledger.people, new Map(), query, "all", "en", { sort: "name_desc" })
      .slice(0, 2).map((p) => p.name), ["B", "A"]);
  }
  assert.deepEqual(peopleInView(ledger.people, new Map(), "25", "all").map((p) => p.name),
    ["A", "B", "Name 25", "125"]);
  assert.deepEqual(webCustomerNumberMatches(ledger, "۰۲۵", a.relationship_id), [b, archived]);
  assert.equal(emptyWebPeople(ledger)(a), false);
  const phone = { ...person("Phone"), phone_e164: "+93725123456" };
  assert.deepEqual(peopleInView([phone, person("Last", "725")], new Map(), "725", "all").map(p => p.name),
    ["Last", "Phone"]);
  for (const invalid of ["0", "0000000", "1234567", "2-5", "2.5", "+25"]) assert.equal(normalizeWebCustomerNumber(invalid), null);
});

test("only verified numbers fold, with independent clear clocks, ties and archived maximum", () => {
  const ledger = book({ ...person("Archived", "24"), archived_at: 1 });
  ledger.auto_customer_numbers = true;
  const a = person("A");
  const add: LedgerChange = {
    event_id: "a", type: "person_added", target: a.user_id, relationship: a.relationship_id,
    payload: { name: a.name, user_id: a.user_id, customer_number: "25" },
    hlc: { pms: 1, l: 0, did: "a" }, customer_number_verified: true,
  };
  const setting = (value: string, id: string, pms: number): LedgerChange => ({
    event_id: id, type: "vault_setting_set", target: ledger.vault_id,
    payload: { key: "customer_number:" + a.relationship_id, value },
    hlc: { pms, l: 0, did: "a" }, customer_number_verified: true,
  });
  const added = (view: WebLedger) => view.people.find((row) => row.relationship_id === a.relationship_id)!;
  for (const flag of [undefined, false]) {
    const raw = applyLedgerChanges(ledger, [{ ...add, customer_number_verified: flag }]);
    assert.equal(added(raw).customer_number, undefined);
  }
  const view = applyLedgerChanges(ledger, [setting("99", "b", 2), add]);
  assert.equal(nextWebCustomerNumber(view), "100");
  const lower = applyLedgerChanges(view, [setting("12", "c", 2)]);
  assert.equal(nextWebCustomerNumber(lower), "25");
  const clear = setting("", "d", 3);
  const final = applyLedgerChanges(view, [clear, setting("88", "c", 3), setting("77", "f", 2),
    { ...setting("66", "z", 4), customer_number_verified: false }]);
  assert.equal(added(final).customer_number, undefined);
  assert.equal(added(final).customer_number_event_id, "d");
  assert.deepEqual(added(final).customer_number_hlc, clear.hlc);
  assert.equal(nextWebCustomerNumber(final), "25");
  assert.equal(nextWebCustomerNumber({ ...final, max_customer_number: 999999 }), null);
  assert.equal(added(view).customer_number, "99");
  const disabled = applyLedgerChanges(final, [{ ...clear, payload: { key: "auto_customer_numbers", value: "false" } },
    { ...setting("1", "c", 2), payload: { key: "auto_customer_numbers", value: "true" } }]);
  assert.equal(nextWebCustomerNumber(disabled), undefined);
});

test("limited seats, old pages, old servers and stale corrections", () => {
  const a = { ...person("A", "25"), customer_number_event_id: "a" };
  const ledger = { ...book(a), auto_customer_numbers: true, max_customer_number: 25 };
  const limited = privateWebLedger({ ...ledger, visibility: { hide_members: true, hide_totals: false, own_entries_only: false } });
  assert.equal(limited.people[0].customer_number_event_id, undefined);
  assert.equal(limited.people[0].customer_number, undefined);
  assert.equal(limited.max_customer_number, undefined);
  assert.equal(nextWebCustomerNumber(limited), undefined);
  const ctx = buildContext(crypto.randomUUID());
  const add = { action: "person-create" as const, name: "A" };
  const old = { ...ledger, customer_numbers_supported: undefined };
  for (const target of [limited, old]) {
    assert.equal("customer_number" in (buildOperation(target, add, ctx).drafts[0].payload as object), false);
    assert.throws(() => buildOperation(target, { ...add, customer_number: "25" }, ctx));
  }
  assert.equal("customer_number" in (buildOperation(ledger, add, { ...ctx, saved: true }).drafts[0].payload as object), false);
  const change = { action: "person-number" as const, person: a, previous: "a", value: "55" };
  assert.throws(() => buildOperation(ledger, { ...change, previous: "stale" }, ctx), { code: "stale_person" });
  assert.throws(() => buildOperation(ledger, { ...change, value: "0" }, ctx), { code: "invalid_customer_number" });
  assert.equal(canActInWebBook({ ...ledger, role: "clerk" }, operationPermission(add)), true);
  assert.equal(canActInWebBook({ ...ledger, role: "editor" }, operationPermission(change)), false);
  assert.equal(canActInWebBook({ ...ledger, role: "manager", permissions: [] }, operationPermission(change)), false);
  assert.equal(canActInWebBook({ ...ledger, role: "viewer" }, operationPermission(add)), false);
});

test("the outbox freezes simultaneous adds, signs corrections and recognizes a lost clear reply", async () => {
  const browser = fakeBrowser();
  browser.install();
  const auth = await import("./web-auth");
  const client = await import("./web-ledger");
  const box = await import("./web-outbox");
  const store = await import("./web-store");
  let stop = () => {};
  try {
    const claims = { account_id: crypto.randomUUID(), install_id: crypto.randomUUID(), exp: Math.floor(Date.now() / 1000) + 3600 };
    browser.memory.set("kaata_web_session_v2", JSON.stringify({
      session_jwt: `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`,
      ...claims, default_vault_id: null, user: { name: "Test", has_password: true },
    }));
    const session = auth.getWebSession()!;
    const base = book();
    let server = base;
    const pushes: SignedPushEvent[] = [];
    let old = true, lose = true;
    browser.network.fetch = async (url, init) => {
      if (new URL(String(url)).pathname === "/v1/sync/ledger")
        return Response.json(old ? { ...server, customer_numbers_supported: undefined } : server);
      const [e]: SignedPushEvent[] = JSON.parse(String(init?.body)).events;
      pushes.push(e);
      if (lose && e.event_type === "person_added") {
        lose = false;
        throw new TypeError("No reply");
      }
      const hlc = { pms: e.hlc.physical_ms, l: e.hlc.logical, did: e.hlc.device_id };
      server = applyLedgerChanges({ ...server, hlc_last: hlc }, [{
        event_id: e.event_id, type: e.event_type, target: e.target_id, relationship: e.relationship_id,
        payload: e.payload, hlc, customer_number_verified: true,
      }]);
      if ((e.payload as { value?: string }).value === "") throw new TypeError("Lost the clear reply");
      return Response.json({ accepted: [{ event_id: e.event_id }], duplicates: [], rejected: [] });
    };
    await client.prepareWebSigning(session, { ...base, device_registered: false });
    box.enableOutbox(true);
    stop = box.startOutbox(session);
    browser.network.online = false;
    const shown = () => box.projectOutbox(base, box.outboxItems()).ledger;
    await client.setWebAutoCustomerNumbers(base, true);
    await client.createWebPerson(shown(), { name: "First", customer_number: "٠۲۵" });
    const samePage = shown();
    await Promise.all(["Second", "Third"].map((name) => client.createWebPerson(samePage, { name })));
    const numbers = () => shown().people.map((row) => row.customer_number).sort();
    assert.deepEqual(numbers(), ["25", "26", "27"]);
    const high = () => shown().people.find((row) => row.relationship_id === id)!;
    const id = shown().people.find((row) => row.customer_number === "27")!.relationship_id;
    await client.setWebCustomerNumber(shown(), high(), "۰۴۲");
    assert.equal(nextWebCustomerNumber(shown()), "43");
    await client.setWebCustomerNumber(shown(), high(), null);
    assert.ok(high().customer_number_event_id);
    assert.equal(nextWebCustomerNumber(shown()), "27");
    await box.sendOutbox();
    browser.network.online = true;
    await box.sendOutbox();
    assert.equal(pushes.length, 0, "a rolling downgrade must not swallow the queued number");
    old = false;
    for (let i = 0; i < 4; i++) await box.sendOutbox();
    assert.deepEqual(box.outboxItems().map((row) => row.state), Array(6).fill("sent"));
    assert.equal(pushes.length, 7);
    assert.deepEqual(pushes[1], pushes[2]);
    assert.deepEqual(pushes.slice(2, 5).map((e) => (e.payload as {customer_number:string}).customer_number),
      ["25", "26", "27"]);
    for (const e of pushes) {
      const key = await crypto.subtle.importKey("raw", webBase64ToBytes(e.signer_device_pubkey), "Ed25519", false, ["verify"]);
      const bytes = canonicalWebEvent({
        event_id: e.event_id, event_type: e.event_type, vault_id: base.vault_id, target_id: e.target_id,
        relationship_id: e.relationship_id, device_id: e.hlc.device_id, actor_account_id: e.actor_account_id,
        hlc: { pms: e.hlc.physical_ms, l: e.hlc.logical, did: e.hlc.device_id }, payload_schema: e.schema_version, payload: e.payload,
      });
      assert.equal(await crypto.subtle.verify("Ed25519", key, webBase64ToBytes(e.event_sig_b64), bytes as Uint8Array<ArrayBuffer>), true);
    }
    const cleared = server.people.find((row) => row.relationship_id === id)!;
    assert.equal(cleared.customer_number_event_id, pushes.at(-1)!.event_id);
    assert.equal(cleared.customer_number, undefined);
    assert.equal(nextWebCustomerNumber(server), "27");
  } finally {
    stop();
    store.closeWebStore();
    auth.clearWebSession();
    browser.restore();
  }
});

test("the number of a removed customer does not empty the list", () => {
  const people = [person("Ahmad"), person("Karim"), { ...person("Gone", "25"), archived_at: 2 }];
  const names = (query: string, archived?: boolean) =>
    peopleInView(people, new Map(), query, "all", "en", { sort: "name_asc", archived }).map((p) => p.name);
  assert.deepEqual(names("25"), ["Ahmad", "Karim"]);
  assert.deepEqual(names("025"), []);
  assert.deepEqual(names("25", true), ["Gone"]);
});
