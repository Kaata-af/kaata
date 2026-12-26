import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { IDBDatabase as Database } from "fake-indexeddb";
import type { HawalaDraft, HawalaRecord } from "./mobile-domain";
import type { WebLedger } from "./web-ledger";
import { fakeBrowser } from "./web-outbox.fixture";

const browser = fakeBrowser();
let auth: typeof import("./web-auth");
let client: typeof import("./web-ledger");
let outbox: typeof import("./web-outbox");
let store: typeof import("./web-store");
let copies: typeof import("./web-copies");
let domain: typeof import("./mobile-domain");
let journal: typeof import("./web-hawala-copy");
let model: typeof import("../pages/workspace/hawala-journal-model");

const owner = crypto.randomUUID();
let vault: string;
let ledger: WebLedger;
let stop = () => {};
/** The bodies the server got, in order. */
let pushes: { route: string; body: string; ids: string[]; types: string[] }[];
/** What it answers to the next pushes. The default is to accept. */
let answers: ((ids: string[]) => Response | "lost" | "saved, but lost")[];
/** The journal of the server. */
let hawalas: HawalaRecord[];
/** A kaata that was deleted on the server. */
let deleted: string | undefined;

/** How far this computer's clock is ahead. */
let ahead = 0;
const realNow = Date.now;
const HOUR = 3_600_000;

const refuse = (reason: string) => (ids: string[]) =>
  Response.json({ accepted: [], duplicates: [], rejected: [{ event_id: ids[0], reason }] });
const status = (code: number, error_code?: string) => () =>
  Response.json({ error_code }, { status: code });
const lost = () => "lost" as const;

async function server(url: string, init?: RequestInit): Promise<Response> {
  const { pathname: route, searchParams } = new URL(url);
  if (route === "/v1/sync/ledger")
    return deleted === searchParams.get("vault_id")
      ? Response.json({ error_code: "vault_archived" }, { status: 403 })
      : Response.json({ ...ledger, vault_id: searchParams.get("vault_id") });
  if (route === "/v1/auth/signout") return Response.json({});
  const id = /\/hawalas\/([^/]+)\/history$/.exec(route)?.[1];
  if (id) {
    const [found] = hawalas.filter((row) => row.id === id);
    const version = { ...found, action: "create", actor: "", recorded_at_ms: 1, reason: "" };
    return Response.json({ records: found ? [version] : [] });
  }
  if (route.endsWith("/hawalas")) {
    const after = Number(searchParams.get("after"));
    return Response.json({
      records: hawalas.filter((row) => row.revision > after),
      has_more: false,
    });
  }
  const body = JSON.parse(String(init?.body));
  const ids = body.events.map((event: { event_id: string }) => event.event_id);
  const types = body.events.map((event: { event_type: string }) => event.event_type);
  pushes.push({ route, body: String(init?.body), ids, types });
  const answer = answers.shift()?.(ids);
  if (answer && answer !== "lost" && answer !== "saved, but lost") return answer;
  if (answer === "lost") throw new TypeError("lost answer");
  let hawala: HawalaRecord | undefined;
  if (body.hawala) {
    hawala = { ...body.hawala, revision: hawalas.length + 1 } as HawalaRecord;
    hawalas.push(hawala);
  }
  if (answer) throw new TypeError("lost answer");
  return Response.json({
    accepted: ids.map((event_id: string) => ({ event_id })),
    duplicates: [],
    rejected: [],
    hawala,
  });
}

async function signIn(accountID: string) {
  const claims = {
    account_id: accountID,
    install_id: crypto.randomUUID(),
    exp: Math.floor(realNow() / 1000) + 1_000_000,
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
  copies = await import("./web-copies");
  domain = await import("./mobile-domain");
  journal = await import("./web-hawala-copy");
  model = await import("../pages/workspace/hawala-journal-model");
  Date.now = () => realNow() + ahead;
});
after(() => {
  stop();
  Date.now = realNow;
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
  hawalas = [];
  deleted = undefined;
  ahead = 0;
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
const input = (amount: string) => ({
  type: "debt" as const,
  amount,
  currency: "AFN",
  note: null,
  occurred_at_ms: Date.now(),
});
const tally = (person = 0, amount = "100") =>
  client.createWebEntry(shown(), shown().people[person], input(amount));
/** A tally of the first customer that the server already has. */
const saved = (amount: string): WebLedger["entries"][number] => ({
  id: crypto.randomUUID(),
  relationship_id: ledger.people[0].relationship_id,
  type: "debt",
  amount_afn: amount,
  currency: "AFN",
  note: null,
  created_at: realNow() - HOUR,
  recorded_at_ms: realNow() - HOUR,
  updated_at: 1,
  current_event_id: crypto.randomUUID(),
  is_deleted: false,
  read_only: false,
  settled_at: null,
});
const amounts = () =>
  shown()
    .entries.filter((row) => !row.is_deleted)
    .map((row) => Number(row.amount_afn));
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
  await client.updateWebEntry(view.ledger, view.ledger.entries[0], input("150"));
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
  const kept = await client.createWebEntry(shown(), other, input("7"));
  answers = [refuse("insufficient_role")];
  await online();
  assert.deepEqual(states(), ["insufficient_role", "needs_earlier", "sent"]);
  assert.deepEqual(
    shown().entries.map((row) => row.id),
    [kept],
  );

  // Done again it is new work: the server keeps a refused id refused for good.
  // What was refused only because of it comes along.
  const refused = outbox.outboxItems()[0];
  await outbox.redoRefusedItem(auth.getWebSession()!, shown(), refused.id);
  await outbox.sendOutbox();
  assert.ok(!pushes.slice(1).some((push) => push.ids.includes(pushes[0].ids[0])));
  assert.deepEqual(states(), ["sent", "sent", "sent"]);
  assert.deepEqual(amounts().sort(), [100, 7]);
  const people = new Set(shown().people.map((row) => row.relationship_id));
  assert.equal(people.has(id), false);
  assert.ok(shown().entries.every((row) => people.has(row.relationship_id)));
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

  // It had arrived after all. Recording it again would count it twice.
  const { events } = outbox.outboxItems()[1];
  const late = { ...saved("100"), id: events![0].target_id };
  ledger = { ...ledger, entries: [...ledger.entries, late] };
  assert.equal(outbox.canRedoItem(ledger, outbox.outboxItems()[1]), false);
  await outbox.dropOutboxItems(auth.getWebSession()!, outbox.sentOutboxItems(vault), ledger);
  assert.deepEqual(outbox.outboxItems(), []);
  assert.deepEqual(amounts(), [100, 100]);
});

test("a late repeat does not undo what happened since", async () => {
  ledger.entries = [saved("500")];
  answers = [lost];
  await client.deleteWebEntry(shown(), shown().entries[0]);
  assert.deepEqual(amounts(), []);
  // Somebody corrected the tally before the delete could go again.
  const { id } = ledger.entries[0];
  ledger = { ...ledger, entries: [{ ...saved("800"), id }] };
  assert.deepEqual(amounts(), [800]);
  await outbox.sendOutbox();
  assert.equal(pushes.length, 1);
  assert.deepEqual(
    outbox.outboxItems().map((item) => item.state),
    ["refused"],
  );
  assert.deepEqual(amounts(), [800]);
});

test("a tally whose answer got lost does not land in a settled period", async () => {
  answers = [lost];
  await tally();
  const [person, other] = ledger.people;
  const settled = Date.now() + HOUR;
  ledger = {
    ...ledger,
    people: [{ ...person, settled_through: { AFN: settled } }, other],
  };
  await outbox.sendOutbox();
  assert.equal(pushes.length, 1);
  assert.deepEqual(states(), ["settlement_changed"]);
  await outbox.redoRefusedItem(auth.getWebSession()!, shown(), outbox.outboxItems()[0].id);
  assert.deepEqual(states(), ["sent"]);
  assert.ok(JSON.parse(pushes[1].body).events[0].payload.recorded_at_ms > settled);
});

test("a wrong clock that was corrected loses nothing", async () => {
  offline();
  ahead = 30 * HOUR;
  await tally();
  await tally(1);
  await outbox.sendOutbox();
  ahead = 0;
  await online();
  assert.deepEqual(states(), ["sent", "sent"]);
  for (const { body } of pushes) {
    const { payload } = JSON.parse(body).events[0];
    assert.ok(payload.occurred_at_ms <= Date.now());
    assert.ok(payload.recorded_at_ms <= Date.now());
  }
});

test("recording again is one step, also when the page closes during it", async () => {
  offline();
  await tally();
  answers = [refuse("insufficient_role")];
  await online();
  let go = () => {};
  const gate = new Promise<void>((resolve) => (go = resolve));
  browser.network.fetch = (async (url: string, init?: RequestInit) => {
    if (url.includes("/push")) await gate;
    return server(url, init);
  }) as typeof fetch;
  const session = auth.getWebSession()!;
  const redone = outbox
    .redoRefusedItem(session, shown(), outbox.outboxItems()[0].id)
    .catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 50));
  const rows = await store.inWebStore(session, "outbox", "readonly", (open) =>
    store.stored<{ state: string }[]>(open("outbox").getAll()),
  );
  assert.deepEqual(
    rows.map((row) => row.state),
    ["uncertain"],
  );
  go();
  await redone;
  assert.deepEqual(amounts(), [100]);
});

test("a strict credit limit keeps an amount out of the balance until the answer", async () => {
  ledger.role = "clerk";
  const session = auth.getWebSession()!;
  const policy = {
    relationship_id: ledger.people[0].relationship_id,
    currency: "AFN",
    mode: "clerk_block",
    max_collect_minor: "1000",
    max_pay_minor: null,
  };
  await store.inWebStore(session, "copies", "readwrite", (open) => {
    open("copies").put({ key: store.limitsKey(vault), policies: [policy] });
  });
  offline();
  const id = await tally();
  await tally(1, "7");
  assert.ok(outbox.waitsForLimit(id));
  assert.deepEqual(amounts(), [7]);
  const { unsent } = outbox.projectOutbox(ledger, outbox.outboxItems());
  assert.ok(unsent.has(ledger.people[0].relationship_id));
  await online();
  assert.deepEqual(amounts().sort(), [100, 7]);
});

test("a deleted kaata does not hold up another one, nor its answers", async () => {
  offline();
  await tally();
  const other = { ...ledger, vault_id: crypto.randomUUID(), people: ledger.people.slice(1) };
  deleted = vault;
  await online();
  assert.equal(outbox.outboxProblem(), undefined);
  assert.equal(outbox.heldReason(outbox.outboxItems()[0]), "vault_archived");
  answers = [refuse("credit_limit_exceeded")];
  await assert.rejects(client.createWebEntry(other, other.people[0], input("9")), {
    code: "credit_limit_exceeded",
  });
  assert.deepEqual(states(), ["waiting"]);
  // Only the person can decide that it is not needed any more.
  await outbox.removeOutboxItem(auth.getWebSession()!, outbox.outboxItems()[0].id);
  assert.deepEqual(outbox.outboxItems(), []);
});

test("an earlier save without an answer comes first", async () => {
  outbox.enableOutbox(false);
  answers = [lost];
  await assert.rejects(tally());
  outbox.enableOutbox(true);
  await assert.rejects(tally(), { code: "pending_write" });
  assert.deepEqual(outbox.outboxItems(), []);
  await client.retryPendingWebWrite();
  await tally();
  assert.equal(new Set(pushes.map((push) => push.ids[0])).size, 2);
});

test("signing out counts first, and erases only what the person agreed to", async () => {
  offline();
  await tally();
  await tally(1);
  await assert.rejects(store.leaveWeb(1), { count: 2 });
  assert.equal(auth.getWebSession()?.account_id, owner);
  assert.equal(outbox.unsentWork(), 2);
  await store.leaveWeb(2);
  assert.equal(auth.getWebSession(), null);
  // The server hears of it as soon as there is internet.
  browser.network.online = true;
  browser.window.dispatchEvent(new Event("online"));
  stop();
  stop = outbox.startOutbox(await signIn(owner));
  await outbox.sendOutbox();
  assert.deepEqual(outbox.outboxItems(), []);
});

test("a slow download does not replace a newer copy", async () => {
  const session = auth.getWebSession()!;
  const book = { vault_id: vault, role: "owner" } as Parameters<typeof copies.readLedgerCopy>[1];
  await copies.keepLedgerCopy(session, { ...ledger, server_seq: 2, entries: [saved("5")] });
  await copies.keepLedgerCopy(session, ledger);
  assert.equal((await copies.readLedgerCopy(session, book))?.ledger.entries.length, 1);
  // A minute later it can only be a server that was put back.
  ahead = HOUR;
  await copies.keepLedgerCopy(session, ledger);
  assert.equal((await copies.readLedgerCopy(session, book))?.ledger.entries.length, 0);
});

test("a deleted kaata stays readable for its owner only", async () => {
  const session = auth.getWebSession()!;
  for (const role of ["owner", "editor"] as const) {
    const book = { vault_id: vault, role, archived_at_ms: 5 };
    await copies.keepLedgerCopy(session, { ...ledger, role });
    await copies.keepBooksCopy(session, { vaults: [book] } as unknown as Parameters<
      typeof copies.keepBooksCopy
    >[1]);
    const copy = await copies.readLedgerCopy(
      session,
      book as unknown as Parameters<typeof copies.readLedgerCopy>[1],
    );
    assert.equal(!!copy, role === "owner");
  }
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
  // The old signature carried the wrong clock. The server kept nothing of it.
  assert.equal(pushes[0].ids[0], pushes[2].ids[0]);
  assert.notEqual(pushes[0].body, pushes[2].body);
});

test("work built again keeps the edits that followed it", async () => {
  offline();
  await tally();
  const entry = shown().entries[0];
  await client.updateWebEntry(shown(), entry, input("150"));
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

test("a browser that cannot keep work still saves online", async () => {
  const { transaction } = Database.prototype;
  Database.prototype.transaction = () => {
    throw new DOMException("broken", "UnknownError");
  };
  try {
    await tally();
  } finally {
    Database.prototype.transaction = transaction;
  }
  assert.equal(pushes.length, 1);
  assert.deepEqual(outbox.outboxItems(), []);
});

/** From a customer's account to a walk-in who gets cash, unless told otherwise. */
const slip = (changes: Partial<HawalaDraft> = {}) =>
  domain.makeHawala(
    {
      id: crypto.randomUUID(),
      calendar: "shamsi",
      direction: "sent",
      number: "101",
      currency: "AFN",
      occurred_at_ms: Date.now(),
      origin: "Kabul",
      destination: "Herat",
      district: "",
      amount: "1000",
      commission: "50",
      sender: {
        name: ledger.people[0].name,
        phone: "",
        relationship_id: ledger.people[0].relationship_id,
        settlement: "ledger",
      },
      recipient: { name: "Karim", phone: "", settlement: "cash" },
      ...changes,
    } as HawalaDraft,
    ["AFN"],
  );
const walkIn = { name: "Omid", phone: "", settlement: "cash" as const };
const rows = () => model.withUnsentHawalas(hawalas, outbox.outboxItems(), vault);
const bodies = () => pushes.map((push) => JSON.parse(push.body));

test("a hawala recorded offline is in the account, the journal and the cash at once", async () => {
  offline();
  const input = slip();
  assert.equal(await client.createWebHawala(shown(), input), input.id);
  const [entry] = shown().entries;
  assert.equal(entry.hawala_id, input.id);
  assert.equal(entry.hawala_description?.number, "101");
  assert.equal(Number(entry.amount_afn), 1000);
  const [row] = rows();
  assert.equal(row.unsent?.state, "waiting");
  assert.ok(model.hawalaCounts(row));
  assert.equal(model.journalView(rows(), model.allHawalas, "", "2026-01-01").totals.length, 1);
  await online();
  assert.equal(pushes[0].route, "/v1/sync/hawala");
  // The slip may be in the customer's hand, so the number stays as it is.
  assert.equal(bodies()[0].offline, true);
  assert.deepEqual(bodies()[0].hawala, JSON.parse(JSON.stringify(input)));
  assert.deepEqual(states(), ["sent"]);
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].unsent, undefined);
  assert.equal(rows()[0].revision, 1);
});

test("while the form is open, a number that is taken shows there", async () => {
  answers = [status(409, "hawala_number_taken")];
  await assert.rejects(client.createWebHawala(shown(), slip()), { code: "hawala_number_taken" });
  assert.equal(bodies()[0].offline, undefined);
  assert.deepEqual(outbox.outboxItems(), []);
  // Nobody waits any more, so it goes with the number on the slip.
  offline();
  await client.createWebHawala(shown(), slip());
  await online();
  assert.equal(bodies()[1].offline, true);
  assert.deepEqual(states(), ["sent"]);
});

test("a hawala whose answer got lost is found in the journal", async () => {
  answers = [() => "saved, but lost", status(409, "hawala_conflict")];
  const input = slip({ sender: walkIn });
  await client.createWebHawala(shown(), input);
  assert.deepEqual(states(), ["uncertain"]);
  // It may be there already, so nobody can take it back here.
  const { id } = outbox.outboxItems()[0];
  await outbox.removeOutboxItem(auth.getWebSession()!, id);
  await assert.rejects(client.createWebHawala(shown(), input, undefined, undefined, id), {
    code: "stale_hawala",
  });
  await outbox.sendOutbox();
  assert.deepEqual(states(), ["sent"]);
  assert.equal(new Set(pushes.map((push) => JSON.stringify(JSON.parse(push.body).events))).size, 1);
  assert.equal(hawalas.length, 1);
  assert.equal(rows()[0].revision, 1);
});

test("an unsent hawala changes in one step, and never leaves while it is open", async () => {
  offline();
  const input = slip();
  await client.createWebHawala(shown(), input);
  const first = outbox.outboxItems()[0].id;
  const release = outbox.holdOutboxItem(first);
  await tally(1, "5");
  await online();
  assert.deepEqual(states(), ["waiting", "sent"]);
  assert.deepEqual(
    pushes.map((push) => push.types),
    [["entry_created"]],
  );
  const smaller = { ...input, amount_minor: 90000 };
  await client.createWebHawala(shown(), smaller, undefined, undefined, first);
  release();
  await outbox.sendOutbox();
  assert.deepEqual(states(), ["sent", "sent"]);
  assert.equal(hawalas.length, 1);
  assert.equal(hawalas[0].amount_minor, 90000);
  assert.deepEqual(amounts().sort(), [5, 900]);
});

test("a refused hawala stays on the list until it is recorded again", async () => {
  offline();
  const input = slip();
  await client.createWebHawala(shown(), input);
  answers = [refuse("credit_limit_exceeded"), refuse("credit_limit_exceeded")];
  await online();
  assert.deepEqual(states(), ["credit_limit_exceeded"]);
  assert.equal(shown().entries.length, 0);
  assert.equal(model.hawalaCounts(rows()[0]), false);
  const again = (amount: number) =>
    client.createWebHawala(
      shown(),
      { ...input, amount_minor: amount },
      undefined,
      undefined,
      outbox.outboxItems()[0].id,
    );
  await assert.rejects(again(80000), { code: "credit_limit_exceeded" });
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].amount_minor, 80000);
  await again(50000);
  assert.deepEqual(states(), ["sent"]);
  assert.deepEqual(amounts(), [500]);
  // Every attempt had ids of its own.
  assert.equal(new Set(pushes.flatMap((push) => push.ids)).size, 3);
});

test("a hawala is signed again after its account was settled", async () => {
  answers = [lost];
  await client.createWebHawala(shown(), slip());
  assert.deepEqual(states(), ["uncertain"]);
  const settled = { settled_through: { AFN: Date.now() + 5 } };
  ledger = { ...ledger, people: [{ ...ledger.people[0], ...settled }, ledger.people[1]] };
  await outbox.sendOutbox();
  assert.deepEqual(states(), ["sent"]);
  assert.equal(hawalas.length, 1);
  assert.notDeepEqual(pushes[0].ids, pushes[1].ids);
  assert.ok(bodies()[1].events[0].payload.recorded_at_ms > settled.settled_through.AFN);
});

test("the copy of the journal keeps every row up to its cursor", async () => {
  const session = auth.getWebSession()!;
  const row = (number: string, revision: number): HawalaRecord => ({
    ...slip({ number }),
    revision,
  });
  hawalas = [row("1", 1), row("2", 2)];
  await copies.refreshJournalCopy(session, vault);
  assert.equal((await journal.readJournalCopy(session, vault))?.after, 2);
  // An answer to a save says nothing about the revisions before it.
  const later = row("4", 4);
  await journal.addToJournalCopy(session, vault, later);
  const kept = await journal.readJournalCopy(session, vault);
  assert.deepEqual([kept?.after, kept?.rows.length], [2, 3]);
  await copies.forgetLedgerCopy(session, vault);
  assert.equal(await journal.readJournalCopy(session, vault), undefined);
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
  // A hawala without a tally has no event to reject, so the reason comes as an error.
  assert.equal(judge(api(409, "transfer_customer_pending"), true).do, "hold");
  assert.equal(judge(api(409, "transfer_requires_private_accounts"), true).do, "refuse");
  const rejected = (reason: string) => judge(new client.WebLedgerRejection("", reason), true).do;
  assert.equal(rejected("credit_limit_exceeded"), "refuse");
  assert.equal(rejected("person_changed"), "again");
  for (const reason of ["future_hlc", "membership_unverified", "something_new"])
    assert.equal(rejected(reason), "hold", reason);
});
