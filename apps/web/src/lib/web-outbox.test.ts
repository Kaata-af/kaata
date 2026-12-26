import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { IDBDatabase as Database } from "fake-indexeddb";
import type { WebLedger } from "./web-ledger";
import { fakeBrowser } from "./web-outbox.fixture";

const browser = fakeBrowser();
let auth: typeof import("./web-auth");
let client: typeof import("./web-ledger");
let outbox: typeof import("./web-outbox");
let store: typeof import("./web-store");

const owner = crypto.randomUUID();
let vault: string;
let ledger: WebLedger;
let stop = () => {};
/** The bodies the server got, in order. */
let pushes: { route: string; body: string; ids: string[]; types: string[] }[];
/** What it answers to the next pushes. The default is to accept. */
let answers: ((ids: string[]) => Response | "lost")[];

const refuse = (reason: string) => (ids: string[]) =>
  Response.json({ accepted: [], duplicates: [], rejected: [{ event_id: ids[0], reason }] });
const status = (code: number, error_code?: string) => () =>
  Response.json({ error_code }, { status: code });
const lost = () => "lost" as const;

async function server(url: string, init?: RequestInit): Promise<Response> {
  const route = new URL(url).pathname;
  if (route === "/v1/sync/ledger") return Response.json(ledger);
  const body = JSON.parse(String(init?.body));
  const ids = body.events.map((event: { event_id: string }) => event.event_id);
  const types = body.events.map((event: { event_type: string }) => event.event_type);
  pushes.push({ route, body: String(init?.body), ids, types });
  const answer = answers.shift()?.(ids);
  if (answer === "lost") throw new TypeError("lost answer");
  return (
    answer ??
    Response.json({
      accepted: ids.map((event_id: string) => ({ event_id })),
      duplicates: [],
      rejected: [],
    })
  );
}

async function signIn(accountID: string) {
  const claims = {
    account_id: accountID,
    install_id: crypto.randomUUID(),
    exp: Math.floor(Date.now() / 1000) + 3600,
  };
  browser.memory.set(
    "kaata_web_session_v2",
    JSON.stringify({
      session_jwt: `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`,
      account_id: accountID,
      default_vault_id: null,
      install_id: claims.install_id,
      user: { name: "Test", has_password: true },
    }),
  );
  const session = auth.getWebSession()!;
  // The key is made on the first save, before the device is known to the kaata.
  await client.prepareWebSigning(session, { ...ledger, device_registered: false });
  return session;
}

before(async () => {
  browser.install();
  auth = await import("./web-auth");
  client = await import("./web-ledger");
  outbox = await import("./web-outbox");
  store = await import("./web-store");
});
after(() => {
  stop();
  store.closeWebStore();
  auth.clearWebSession();
  browser.restore();
});

beforeEach(async () => {
  stop();
  store.closeWebStore();
  browser.memory.clear();
  browser.forgetDatabases();
  Object.assign(browser.network, { online: true, fetch: server });
  pushes = [];
  answers = [];
  vault = crypto.randomUUID();
  const person = (id: string) => ({
    relationship_id: id,
    user_id: `user-${id}`,
    name: id,
    phone_e164: null,
    default_entry_currency: null,
    archived_at: null,
    read_only: false,
    read_only_reason: null,
    created_at: 1,
  });
  ledger = {
    vault_id: vault,
    name: "Test",
    role: "owner",
    currency: "AFN",
    legacy_currency: "AFN",
    default_entry_currency: "AFN",
    enabled_currencies: ["AFN"],
    archived_at_ms: null,
    server_seq: 1,
    hlc_last: { pms: 1, l: 0, did: crypto.randomUUID() },
    device_registered: true,
    device_pubkey: null,
    // In the order of the server.
    people: [crypto.randomUUID(), crypto.randomUUID()].sort().map(person),
    entries: [],
    incomplete_people: 0,
    observed_lifecycle: true,
  } as unknown as WebLedger;
  const session = await signIn(owner);
  outbox.enableOutbox(true);
  stop = outbox.startOutbox(session);
});

const shown = () => outbox.projectOutbox(ledger, outbox.outboxItems()).ledger;
const tally = (person = 0, amount = "100") =>
  client.createWebEntry(shown(), shown().people[person], {
    type: "debt",
    amount,
    currency: "AFN",
    note: null,
    occurred_at_ms: Date.now(),
  });
const states = () => outbox.outboxItems().map(({ state, reason }) => reason ?? state);
const offline = () => void (browser.network.online = false);
const online = async () => {
  // Let the last try without internet end first.
  await outbox.sendOutbox();
  browser.network.online = true;
  return outbox.sendOutbox();
};

test("work done offline shows at once, waits, and goes in order", async () => {
  offline();
  const id = await tally();
  assert.deepEqual(states(), ["waiting"]);
  const view = outbox.projectOutbox(ledger, outbox.outboxItems());
  assert.deepEqual(
    view.ledger.entries.map((row) => row.id),
    [id],
  );
  assert.ok(view.unsent.has(id));
  await client.updateWebEntry(view.ledger, view.ledger.entries[0], {
    type: "debt",
    amount: "150",
    currency: "AFN",
    note: null,
    occurred_at_ms: Date.now(),
  });
  assert.equal(Number(shown().entries[0].amount_afn), 150);
  await online();
  assert.deepEqual(
    pushes.map((push) => push.types),
    [["entry_created"], ["entry_amended"]],
  );
  assert.deepEqual(states(), ["sent", "sent"]);
  // Sent work still counts until the ledger that has it is on the screen.
  assert.equal(Number(shown().entries[0].amount_afn), 150);
  await outbox.dropOutboxItems(auth.getWebSession()!, outbox.sentOutboxItems(vault));
  assert.deepEqual(outbox.outboxItems(), []);
});

test("a request whose answer got lost goes again unchanged", async () => {
  answers = [lost, status(503), status(429), status(400)];
  await tally();
  assert.deepEqual(states(), ["uncertain"]);
  for (let i = 0; i < 4; i++) await outbox.sendOutbox();
  assert.equal(new Set(pushes.map((push) => push.body)).size, 1);
  assert.equal(pushes.length, 5);
  assert.deepEqual(states(), ["sent"]);
});

test("while there is internet, a refusal shows in the form and nothing is kept", async () => {
  answers = [refuse("credit_limit_exceeded")];
  await assert.rejects(tally(), { code: "credit_limit_exceeded" });
  assert.deepEqual(outbox.outboxItems(), []);
  assert.equal(shown().entries.length, 0);
});

test("a later refusal takes only the work that needs it along", async () => {
  offline();
  const id = await client.createWebPerson(shown(), { name: "New" });
  const index = shown().people.findIndex((row) => row.relationship_id === id);
  await tally(index);
  const other = shown().people.find((row) => row.relationship_id !== id)!;
  const kept = await client.createWebEntry(shown(), other, {
    type: "debt",
    amount: "7",
    currency: "AFN",
    note: null,
    occurred_at_ms: Date.now(),
  });
  answers = [refuse("insufficient_role")];
  await online();
  assert.deepEqual(states(), ["insufficient_role", "needs_earlier", "sent"]);
  assert.deepEqual(
    shown().entries.map((row) => row.id),
    [kept],
  );

  // Done again it is new work: the server keeps a refused id refused for good.
  const refused = outbox.outboxItems()[0];
  await outbox.redoRefusedItem(auth.getWebSession()!, shown(), refused.id);
  assert.ok(!pushes.at(-1)!.ids.includes(pushes[0].ids[0]));
  assert.deepEqual(states(), ["needs_earlier", "sent", "sent"]);
});

test("a repeat that is refused is looked up before the amount goes away", async () => {
  answers = [lost, refuse("credit_limit_exceeded")];
  const id = await tally();
  ledger = { ...ledger, entries: shown().entries.filter((row) => row.id === id) };
  await outbox.sendOutbox();
  assert.deepEqual(states(), ["sent"]);
  assert.equal(shown().entries.length, 1);

  answers = [lost, status(403, "not_member")];
  await tally(1);
  await outbox.sendOutbox();
  assert.deepEqual(states(), ["sent", "maybe_saved"]);
});

test("work that must wait holds back only the same customer", async () => {
  offline();
  await tally(0);
  await tally(0, "200");
  await tally(1);
  answers = [refuse("future_hlc")];
  await online();
  assert.deepEqual(states(), ["waiting", "waiting", "sent"]);
  assert.equal(outbox.outboxProblem(), "clock");
  await outbox.sendOutbox();
  assert.deepEqual(states(), ["sent", "sent", "sent"]);
  // The old signature carried the wrong clock.
  assert.notEqual(pushes[0].ids[0], pushes[2].ids[0]);
});

test("work built again keeps the edits that followed it", async () => {
  offline();
  await tally();
  const entry = shown().entries[0];
  await client.updateWebEntry(shown(), entry, {
    type: "debt",
    amount: "150",
    currency: "AFN",
    note: null,
    occurred_at_ms: Date.now(),
  });
  answers = [refuse("person_changed")];
  await online();
  assert.deepEqual(states(), ["sent", "sent"]);
  assert.equal(Number(shown().entries[0].amount_afn), 150);
});

test("another account neither sees nor sends this work", async () => {
  offline();
  await tally();
  const mine = auth.getWebSession()!;
  await store.inWebStore(mine, "copies", "readwrite", (open) => {
    open("copies").put({ key: "ledger" });
  });
  stop();
  stop = outbox.startOutbox(await signIn(crypto.randomUUID()));
  await store.dropOtherWebStores(auth.getWebSession()!.account_id);
  await online();
  assert.deepEqual(outbox.outboxItems(), []);
  assert.equal(pushes.length, 0);

  stop();
  const back = await signIn(owner);
  stop = outbox.startOutbox(back);
  const copies = await store.inWebStore(back, "copies", "readonly", (open) =>
    store.stored(open("copies").count()),
  );
  assert.equal(copies, 0);
  while (!outbox.outboxItems().length) await new Promise((resolve) => setTimeout(resolve, 5));
  await outbox.sendOutbox();
  assert.deepEqual(states(), ["sent"]);
  assert.equal(pushes.length, 1);
});

test("two tabs send one item once, and each shows it until it has the ledger", async () => {
  const other: typeof outbox = await import(`./web-outbox.ts?tab=${crypto.randomUUID()}`);
  const session = auth.getWebSession()!;
  const stopOther = other.startOutbox(session);
  const heard = () => new Promise((resolve) => setTimeout(resolve, 60));
  offline();
  await tally();
  await heard();
  assert.equal(other.outboxItems().length, 1);
  browser.network.online = true;
  await Promise.all([outbox.sendOutbox(), other.sendOutbox()]);
  await heard();
  assert.equal(pushes.length, 1);
  await outbox.dropOutboxItems(session, outbox.sentOutboxItems(vault));
  await heard();
  assert.deepEqual(outbox.outboxItems(), []);
  assert.deepEqual(
    other.outboxItems().map((item) => item.state),
    ["sent"],
  );
  await other.dropOutboxItems(session, other.sentOutboxItems(vault));
  assert.deepEqual(other.outboxItems(), []);
  stopOther();
});

test("nothing is called saved when the browser could not keep it", async () => {
  offline();
  const { transaction } = Database.prototype;
  Database.prototype.transaction = () => {
    throw new DOMException("full", "QuotaExceededError");
  };
  try {
    await assert.rejects(tally(), { code: "secure_storage" });
  } finally {
    Database.prototype.transaction = transaction;
  }
  assert.deepEqual(outbox.outboxItems(), []);
  assert.equal(shown().entries.length, 0);
});

test("only a clear answer refuses work", () => {
  const { judge } = outbox;
  const api = (code: number, error_code?: string) =>
    new auth.WebApiError("", code, error_code ?? "server_error");
  for (const code of [408, 409, 429, 500, 502, 503])
    assert.equal(judge(api(code), false).do, "stop", String(code));
  assert.deepEqual(judge(api(426), false), { do: "stop", problem: "reload" });
  assert.deepEqual(judge(api(401), true), { do: "stop", problem: "session_expired" });
  assert.equal(judge(new TypeError("Failed to fetch"), true).do, "stop");
  assert.equal(judge(api(400), true).do, "stop");
  assert.equal(judge(api(400), false).do, "refuse");
});
