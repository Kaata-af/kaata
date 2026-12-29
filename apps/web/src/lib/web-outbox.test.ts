import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { IDBDatabase as Database } from "fake-indexeddb";
import type { HawalaDraft, HawalaRecord, InventoryInput } from "./mobile-domain";
import type { FeedRow } from "./web-feeds";
import type { InventoryChange } from "./web-inventory";
import type { RecordFeed } from "./web-records";
import type { Transaction } from "./web-transactions";
import type { WebLedger } from "./web-ledger";
import { withoutBillCosts } from "../../../mobile/lib/transaction-model";
import { localDateValue } from "../pages/workspace/model";
import { fakeBrowser } from "./web-outbox.fixture";

type TransactionInput = NonNullable<
  Parameters<typeof import("./web-transactions").transactionChange>[1]
>;

const browser = fakeBrowser();
let auth: typeof import("./web-auth");
let client: typeof import("./web-ledger");
let outbox: typeof import("./web-outbox");
let corrections: typeof import("./web-entry-corrections");
let store: typeof import("./web-store");
let copies: typeof import("./web-copies");
let domain: typeof import("./mobile-domain");
let feeds: typeof import("./web-feeds");
let records: typeof import("./web-records");
let saves: typeof import("./web-record-saves");
let sales: typeof import("./web-transactions");
let stock: typeof import("./web-inventory");
let cash: typeof import("./web-cashbook");
let sources: typeof import("./web-cash-sources");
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
/** Its sales, stock and cash records, and the last revision it gave. */
let kept: Record<RecordFeed, Map<string, ServerRow>>;
let lastRevision: number;
/** The signature that each credit sale came with. */
let signed: Map<string, string>;
/** A kaata that was deleted on the server. */
let deleted: string | undefined;
let lostSeat: string | undefined;

/** How far this computer's clock is ahead. */
let ahead = 0;
const realNow = Date.now;
const HOUR = 3_600_000;

type ServerRow = { id: string; mutation_id: string; revision: number; kind: string };
type Change = Omit<ServerRow, "revision"> & { base_revision: number };

/** The rules of the server: a repeat gets the saved record, and a newer one stays. */
function saveRecords(
  feed: RecordFeed,
  changes: Change[],
  resigned = false,
): Response | ServerRow[] {
  const key = ({ kind, id }: Change) => (feed === "sales" ? id : `${kind}:${id}`);
  const before = changes.map((change) => kept[feed].get(key(change)));
  const saved_revision = before[0]?.revision;
  if (before.every((row, index) => row?.mutation_id === changes[index].mutation_id))
    // A repeat with another signature gets no more than the word that it is there.
    return resigned
      ? Response.json({ error_code: "transaction_conflict", saved_revision }, { status: 409 })
      : (before as ServerRow[]);
  if (before.some((row, index) => (row?.revision ?? 0) !== changes[index].base_revision))
    return Response.json({ error_code: `${CONFLICT[feed]}_conflict` }, { status: 409 });
  return changes.map((change) => {
    const { base_revision: _, ...values } = change;
    const row = { ...values, revision: ++lastRevision };
    kept[feed].set(key(change), row);
    return row;
  });
}
const CONFLICT = { sales: "transaction", stock: "inventory", cash: "cashbook" };

/** The tallies that the server's own ledger has. */
const cashSources = () =>
  ledger.entries
    .filter((row) => !row.is_deleted)
    .map((row) => ({
      source: "private",
      id: row.id,
      name: "",
      direction: row.type === "debt" ? "out" : "in",
      currency: row.currency,
      amount_minor: Number(row.amount_afn) * 100,
      occurred_at_ms: row.created_at,
      method: null,
      pending: 0,
    }));

function recordServer(route: string, after: number, init?: RequestInit): Response | undefined {
  const [, name, kind, id] =
    /^\/v1\/vaults\/[^/]+\/(transactions|inventory|cashbook)(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(
      route,
    ) ?? [];
  if (!name) return;
  const feed = ({ transactions: "sales", inventory: "stock", cashbook: "cash" } as const)[name]!;
  if (init?.method !== "PUT" && init?.method !== "POST")
    return Response.json({
      [name === "transactions" ? name : "records"]: [...kept[feed].values()]
        .filter((row) => row.revision > after)
        .sort((a, b) => a.revision - b.revision),
      permissions: ["entry.create", "entry.amend", "entry.delete"],
      can_access_transactions: true,
      has_more: false,
      ...(feed === "cash"
        ? { stock_tallies: [], sources: cashSources(), supports_exchanges: true }
        : {}),
    });
  const body = JSON.parse(String(init.body));
  const changes: Change[] =
    kind === "checkouts"
      ? body.changes
      : [
          id === "bill"
            ? { ...body.transaction, id: kind }
            : feed === "sales"
              ? { ...body, id: kind }
              : { ...body, kind, id },
        ];
  const ids = changes.map((change) => change.mutation_id);
  pushes.push({ route, body: String(init.body), ids, types: [feed] });
  const answer = answers.shift()?.(ids);
  if (answer && answer !== "lost" && answer !== "saved, but lost") return answer;
  if (answer === "lost") throw new TypeError("lost answer");
  const { event } = body;
  if (event && event.hlc.device_id !== auth.getWebSession()!.install_id)
    return Response.json({ error_code: "invalid_transaction" }, { status: 400 });
  const resigned = !!event && !!signed.has(ids[0]) && signed.get(ids[0]) !== event.event_sig_b64;
  if (event && !signed.has(ids[0])) signed.set(ids[0], event.event_sig_b64);
  const saved = saveRecords(feed, changes, resigned);
  if (answer) throw new TypeError("lost answer");
  if (saved instanceof Response) return saved;
  return Response.json(kind === "checkouts" ? { transactions: saved } : saved[0]);
}

const refuse = (reason: string) => (ids: string[]) =>
  Response.json({ accepted: [], duplicates: [], rejected: [{ event_id: ids[0], reason }] });
const status = (code: number, error_code?: string) => () =>
  Response.json({ error_code }, { status: code });
const lost = () => "lost" as const;

async function server(url: string, init?: RequestInit): Promise<Response> {
  const { pathname: route, searchParams } = new URL(url);
  if (route === "/v1/sync/ledger" && lostSeat === searchParams.get("vault_id"))
    return status(403, "not_member")();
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
  const record = recordServer(route, Number(searchParams.get("after")), init);
  if (record) return record;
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
  corrections = await import("./web-entry-corrections");
  store = await import("./web-store");
  copies = await import("./web-copies");
  domain = await import("./mobile-domain");
  feeds = await import("./web-feeds");
  records = await import("./web-records");
  saves = await import("./web-record-saves");
  sales = await import("./web-transactions");
  stock = await import("./web-inventory");
  cash = await import("./web-cashbook");
  sources = await import("./web-cash-sources");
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
  kept = { sales: new Map(), stock: new Map(), cash: new Map() };
  lastRevision = 0;
  signed = new Map();
  deleted = undefined;
  lostSeat = undefined;
  ahead = 0;
  vault = crypto.randomUUID();
  const person = (id: string) => ({
    relationship_id: id,
    user_id: crypto.randomUUID(),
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

test("a held deletion hides the tally, then Undo restores the original without a push", async () => {
  const entry = saved("12.37");
  ledger.entries.push(entry);
  const rejected = await corrections.deleteEntryWithUndo(ledger, entry.id, { ...entry, updated_at: 0 });
  assert.deepEqual(rejected, { ok: false, reason: "changed" });
  const deleted = await corrections.deleteEntryWithUndo(ledger, entry.id, entry);
  assert.ok(deleted.ok);
  assert.deepEqual(amounts(), []);
  await outbox.sendOutbox();
  assert.equal(pushes.length, 0);
  assert.deepEqual(await corrections.read(deleted.token), { status: "open", until: deleted.undoUntil });
  assert.ok((await corrections.undo(deleted.token)).ok);
  assert.deepEqual(amounts(), [12.37]);
  assert.deepEqual(await corrections.read(deleted.token), { status: "undone" });
  assert.deepEqual(await corrections.undo(deleted.token), { ok: false, reason: "already_undone" });
});

test("expiry sends an ordinary deletion and a move sends both halves to the atomic route", async () => {
  const entry = saved("16.23");
  const other = saved("3.04");
  ledger.entries.push(entry, other);
  const deleted = await corrections.deleteEntryWithUndo(ledger, entry.id, entry);
  assert.ok(deleted.ok);
  ahead = deleted.undoUntil - realNow() + 1;
  await outbox.sendOutbox();
  assert.deepEqual(pushes[0].types, ["entry_deleted"]);
  assert.deepEqual(await corrections.undo(deleted.token), { ok: false, reason: "too_late" });
  const moved = await corrections.moveEntryToPerson(shown(), other.id, ledger.people[1].user_id,
    { amountAfn: 4.56, type: "payment", receiptMethod: "cash" }, other);
  assert.ok(moved.ok);
  await outbox.sendOutbox();
  assert.equal(pushes[1].route, "/v1/sync/entry-move");
  assert.deepEqual(pushes[1].types, ["entry_deleted", "entry_created"]);
  assert.deepEqual(amounts(), [4.56]);
});

test("one Undo withdraws every deletion in a selection, including a held payment", async () => {
  const debt = saved("100"), payment = { ...saved("100"), type: "payment" as const };
  ledger.entries.push(debt, payment);
  ledger.role = "editor";
  await store.inWebStore(auth.getWebSession()!, "copies", "readwrite", (open) => {
    open("copies").put({ key: store.limitsKey(vault), policies: [{
      relationship_id: debt.relationship_id, currency: "AFN", mode: "clerk_block",
      max_collect_minor: "1000", max_pay_minor: null, restrict_editors: true,
    }] });
  });
  const group = await corrections.begin(ledger, [payment.id, debt.id]);
  assert.ok(group.ok && group.credit_pending);
  await outbox.sendOutbox();
  assert.deepEqual(outbox.outboxItems().map((row) => [row.result, !!row.deferred, row.undo_until]), [
    [payment.id, true, group.undoUntil], [debt.id, false, group.undoUntil],
  ]);
  assert.deepEqual(amounts(), [100]);
  assert.ok((await corrections.undo(group.token)).ok);
  assert.deepEqual(amounts(), [100, 100]);
  assert.deepEqual(states(), []);
  assert.deepEqual(pushes, []);
  assert.deepEqual(await corrections.read(group.token), { status: "undone" });
});

for (const lostReply of [false, true]) {
  test(`mixed deletion replies preserve individual outcomes, lost reply = ${lostReply}`, async () => {
    const debt = saved("100"), payment = { ...saved("100"), type: "payment" as const };
    ledger.entries.push(payment, debt);
    const group = await corrections.begin(ledger, [payment.id, debt.id]);
    assert.ok(group.ok);
    await outbox.sendOutbox();
    ahead = group.undoUntil - realNow() + 1;
    if (lostReply) {
      answers = [lost];
      await outbox.sendOutbox();
      assert.deepEqual(states(), ["uncertain", "uncertain"]);
    }
    answers = [(ids) => Response.json({
      accepted: lostReply ? [] : [{ event_id: ids[1] }],
      duplicates: lostReply ? [ids[1]] : [],
      rejected: [{ event_id: ids[0], reason: "credit_limit_exceeded" }],
    })];
    await outbox.sendOutbox();
    assert.deepEqual(states(), ["credit_limit_exceeded", "sent"]);
    assert.deepEqual(shown().entries.filter((row) => !row.is_deleted).map((row) => row.id), [payment.id]);
    assert.equal(pushes[0].ids.length, 2);
    if (lostReply) assert.equal(pushes[0].body, pushes[1].body);
    const results = [
      { entryId: payment.id, status: "refused", reason: "credit_limit" },
      { entryId: debt.id, status: "recorded" },
    ];
    assert.deepEqual(await corrections.read(group.token), { status: "results", results });
    const session = auth.getWebSession()!;
    await outbox.dropOutboxItems(session, outbox.sentOutboxItems(vault));
    await outbox.removeOutboxItem(session, outbox.outboxItems()[0].id);
    assert.deepEqual(await corrections.readDeletionResults(group.token), { ok: true, results });
    assert.deepEqual(await corrections.undo(group.token), { ok: false, reason: "too_late" });
  });
}

test("the existing multi-select sender keeps the accepted sibling after a refusal", async () => {
  const first = saved("1"), second = saved("2");
  ledger.entries.push(first, second);
  answers = [(ids) => Response.json({
    accepted: [{ event_id: ids[0] }], duplicates: [],
    rejected: [{ event_id: ids[1], reason: "insufficient_role" }],
  })];
  await assert.rejects(client.deleteWebEntries(ledger, [first, second]), client.WebDeletionRejection);
  assert.deepEqual(states(), ["sent", "insufficient_role"]);
  assert.deepEqual(amounts(), [2]);
});

function privateTransfer() {
  const transfer = crypto.randomUUID();
  const gave = { ...saved("3.57"), read_only: true, transfer_id: transfer, transfer_side: "from" as const };
  const got = { ...saved("3.57"), read_only: true, transfer_id: transfer, transfer_side: "to" as const,
    type: "payment" as const, relationship_id: ledger.people[1].relationship_id };
  ledger.entries.push(gave, got);
  return { transfer, gave, got };
}

test("both sides must still permit a new reversal, including the opposite side", async () => {
  const { transfer, gave, got } = privateTransfer();
  const reason = () => corrections.readTransferUndo(ledger, gave.id);
  assert.equal(reason().status, "available");
  assert.equal(corrections.readTransferUndo(ledger, got.id).status, "available");
  got.settled_at = Date.now();
  assert.deepEqual(reason(), { status: "unavailable", reason: "settled" });
  got.settled_at = null;
  ledger.people[1].settled_through = { AFN: got.created_at };
  assert.deepEqual(reason(), { status: "unavailable", reason: "settled" });
  ledger.people[1].settled_through = {};
  got.disputed_at = 100;
  assert.deepEqual(reason(), { status: "unavailable", reason: "changed" });
  got.disputed_at = null;
  ledger.people[1].archived_at = 1;
  assert.deepEqual(reason(), { status: "unavailable", reason: "archived" });
  ledger.people[1].archived_at = null;
  ledger.people[1].read_only_reason = "shared_tab";
  assert.deepEqual(reason(), { status: "unavailable", reason: "shared" });
  ledger.people[1].read_only_reason = null;
  ledger.permissions = [];
  assert.deepEqual(reason(), { status: "unavailable", reason: "role" });
  ledger.permissions = ["entry.create"];
  offline();
  assert.ok((await corrections.undoTransfer(ledger, transfer)).ok);
  got.settled_at = Date.now();
  await online();
  assert.deepEqual(states(), ["settled"]);
  assert.equal(pushes.length, 0);
});

async function queueTransferPair() {
  offline();
  const { reviewWebTransfer } = await import("./web-transfer");
  const transferId = await client.createWebTransfer(ledger, reviewWebTransfer(ledger, {
    fromId: ledger.people[0].relationship_id, toId: ledger.people[1].relationship_id,
    fromAmount: 3.57, toAmount: 3.57, fromCurrency: "AFN", toCurrency: "AFN",
    note: "", locale: "en", occurredAtMs: Date.now(),
  }));
  const undo = await corrections.undoTransfer(shown(), transferId);
  assert.ok(undo.ok);
  assert.deepEqual(outbox.outboxItems()[1].needs, [outbox.outboxItems()[0].id]);
  return transferId;
}

test("a refused original withdraws the dependent transfer Undo", async () => {
  await queueTransferPair();
  answers = [refuse("transfer_conflict")];
  await online();
  assert.deepEqual(states(), ["transfer_conflict", "needs_earlier"]);
  assert.deepEqual(amounts(), []);
  assert.equal(pushes.length, 1);
});

test("a delayed original is confirmed on both legs before a reversal is signed", async () => {
  const transferId = await queueTransferPair();
  answers = [lost];
  await online();
  assert.deepEqual(states(), ["uncertain", "waiting"]);
  assert.equal(pushes.length, 1);
  const original = shown().entries.filter((row) => row.transfer_id === transferId);
  assert.equal(original.length, 2);
  answers = [(ids) => {
    ledger.entries.push(...original);
    return Response.json({ accepted: [], duplicates: ids, rejected: [] });
  }, refuse("transfer_original_settled")];
  await outbox.sendOutbox();
  assert.equal(pushes[0].body, pushes[1].body);
  assert.deepEqual(states(), ["sent", "transfer_original_settled"]);
  assert.equal(pushes.length, 3);
  for (const event of JSON.parse(pushes[2].body).events) assert.equal(event.payload.transfer_undo_of, transferId);
  assert.equal(shown().entries.length, 2);
});

test("transfer Undo posts one stable opposite pair and allows no Undo of Undo", async () => {
  const { transfer, gave } = privateTransfer();
  const undo = await corrections.undoTransfer(ledger, transfer);
  assert.ok(undo.ok);
  await outbox.sendOutbox();
  assert.equal(pushes[0].route, "/v1/sync/transfer");
  assert.deepEqual(pushes[0].types, ["entry_created", "entry_created"]);
  const reverse = shown().entries.find((row) => row.transfer_id === undo.transferId)!;
  assert.equal(corrections.readTransferUndo(shown(), reverse.id).status, "is_undo");
  assert.equal(corrections.readTransferUndo(shown(), gave.id).status, "already_undone");
});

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

test("losing membership in one kaata still sends the next kaata's offline tally", async () => {
  offline();
  await tally();
  const other = { ...ledger, vault_id: crypto.randomUUID(), people: ledger.people.slice(1) };
  await client.createWebEntry(other, other.people[0], input("9"));
  lostSeat = vault;
  await online();
  assert.equal(outbox.outboxProblem(), undefined);
  assert.deepEqual(states(), ["not_member", "sent"]);
  assert.equal(pushes.length, 1);
  assert.equal(JSON.parse(pushes[0].body).vault_id, other.vault_id);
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
  // Identical input in the same millisecond is a retry of the first save.
  const nextTally = () => tally(0, "101");
  await assert.rejects(nextTally(), { code: "pending_write" });
  assert.deepEqual(outbox.outboxItems(), []);
  await client.retryPendingWebWrite();
  await nextTally();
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

test("a version 1 tab cannot claim a held deletion, move or unsigned reversal after upgrade", async () => {
  const session = auth.getWebSession()!;
  await outbox.outboxReady(session);
  offline();
  await tally();
  const [oldWaiting] = outbox.outboxItems();
  const first = saved("1"), second = saved("2");
  ledger.entries.push(first, second);
  const { transfer } = privateTransfer();
  const legacyEntries = [saved("5"), saved("6")];
  ledger.entries.push(...legacyEntries);
  const oldEvents = legacyEntries.map((entry) => ({
    event_id: crypto.randomUUID(), event_type: "entry_deleted", target_id: entry.id,
    relationship_id: entry.relationship_id, hlc: { physical_ms: 1, logical: 0, device_id: session.install_id },
    payload: {}, event_sig_b64: "old-signature",
  }));
  await outbox.sendOutbox();
  stop();
  store.closeWebStore();
  browser.forgetDatabases();
  const name = `kaata-${owner}`;
  const oldOpen = indexedDB.open(name, 1);
  oldOpen.onupgradeneeded = () => {
    oldOpen.result.createObjectStore("copies", { keyPath: "key" });
    oldOpen.result.createObjectStore("rows", { keyPath: ["vault", "feed", "key"] });
    const queue = oldOpen.result.createObjectStore("outbox", { keyPath: "n", autoIncrement: true });
    queue.add(oldWaiting);
    queue.add({
      ...oldWaiting, n: 2, id: crypto.randomUUID(), state: "uncertain",
      op: { action: "entries-delete", entries: legacyEntries },
      provides: oldEvents.map((event) => event.event_id), events: oldEvents,
    });
  };
  const oldTab = await store.stored(oldOpen);
  // A stalled tab ignores versionchange until its owner closes it.
  stop = outbox.startOutbox(session);
  try {
    await assert.rejects(outbox.outboxReady(session), { code: "close_other_tab" });
    await outbox.sendOutbox();
    assert.equal(outbox.outboxProblem(), "close_other_tab");
    await assert.rejects(store.leaveWeb(), { code: "close_other_tab" });
    assert.ok(auth.getWebSession());
    assert.equal((await corrections.begin(ledger, first.id)).ok, false);
    assert.equal(await store.stored(oldTab.transaction("outbox").objectStore("outbox").count()), 2);
  } finally {
    oldTab.close();
  }
  const resumed = new Promise<void>((resolve) => {
    const unsubscribe = store.onWebStoreUpgrade(() => { unsubscribe(); resolve(); });
  });
  await resumed;
  assert.ok(await outbox.outboxReady(session));
  assert.equal(outbox.outboxItems()[0].id, oldWaiting.id);
  assert.deepEqual(outbox.outboxItems().slice(1).map((row) => row.events), oldEvents.map((event) => [event]));
  assert.ok((await corrections.begin(ledger, first.id)).ok);
  assert.ok((await corrections.moveEntryToPerson(ledger, second.id, ledger.people[1].user_id)).ok);
  assert.ok((await corrections.undoTransfer(ledger, transfer)).ok);
  await outbox.sendOutbox();
  const queue = await outbox.readEntryCorrectionItems(session);
  assert.ok(queue.some((row) => row.undo_until && row.undo_until > Date.now()));
  assert.ok(queue.some((row) => row.op.action === "transfer" && row.op.undo === transfer && !row.events));
  assert.ok(queue.some((row) => row.op.action === "entry-move"));
  assert.throws(() => oldTab.transaction("outbox"), { name: "InvalidStateError" });
  await assert.rejects(store.stored(indexedDB.open(name, 1)));
  assert.deepEqual(pushes, []);
  await assert.rejects(store.leaveWeb(), { count: queue.length });
  stop();
  await store.leaveWeb(queue.length);
  assert.equal(auth.getWebSession(), null);
  browser.network.online = true;
  browser.window.dispatchEvent(new Event("online"));
  const clean = await store.stored(indexedDB.open(name, 1));
  assert.equal(clean.objectStoreNames.length, 0);
  clean.close();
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

test("the copy of a list keeps every row up to its cursor", async () => {
  const session = auth.getWebSession()!;
  const row = (number: string, revision: number): HawalaRecord => ({
    ...slip({ number }),
    revision,
  });
  hawalas = [row("1", 1), row("2", 2)];
  // Nobody opened the page, and this list is not needed for anything else.
  await feeds.refreshFeedCopy(session, vault, "hawalas", true);
  assert.equal(await feeds.readFeedCopy(session, vault, "hawalas"), undefined);
  feeds.forgetFeedTimes();
  await feeds.refreshFeedCopy(session, vault, "hawalas", true, { evenNew: true });
  assert.equal((await feeds.readFeedCopy(session, vault, "hawalas"))?.after, 2);
  // An answer to a save says nothing about the revisions before it.
  const later = row("4", 4);
  await store.inWebStore(session, ["copies", "rows"], "readwrite", (stores) =>
    feeds.addToFeedCopy(stores, vault, "hawalas", [later]),
  );
  const copy = await feeds.readFeedCopy(session, vault, "hawalas");
  assert.deepEqual([copy?.after, copy?.rows.size], [2, 3]);
  await copies.forgetLedgerCopy(session, vault);
  assert.equal(await feeds.readFeedCopy(session, vault, "hawalas"), undefined);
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

// ---- Sales, stock and the cash book -----------------------------------------

const place = () => ({
  session: auth.getWebSession()!,
  ledger: shown(),
  signal: new AbortController().signal,
});
const list = <Feed extends RecordFeed>(feed: Feed) =>
  records.withUnsentRecords(
    feed,
    new Map(kept[feed]) as never as ReadonlyMap<string, never>,
    outbox.outboxItems(),
    vault,
  ) as ReadonlyMap<string, FeedRow<Feed>>;
const sale = (changes: Partial<TransactionInput> = {}, original: Transaction | null = null) =>
  sales.transactionChange(original, {
    kind: "sale",
    amount_minor: 50000,
    currency: "AFN",
    date: "2026-12-26",
    category: "",
    note: "",
    payment_method: "cash",
    ...changes,
  });
const sell = async (change = sale(), original?: Transaction) =>
  (await saves.saveSales(place(), [change], original))[0];
/** A sale of 500 with 200 paid. The rest is on the account of a customer. */
const onCredit = (person = shown().people[0]) =>
  sale({
    bill: {
      number: "7",
      customer: person.name,
      customer_id: person.user_id,
      relationship_id: person.relationship_id,
      entry_id: crypto.randomUUID(),
      paid_minor: 20000,
      discount_minor: 0,
      items: [{ name: "Rice", qty_milli: 1000, unit_minor: 50000 }],
    } as TransactionInput["bill"],
  });
const product = (name: string, changes: Partial<InventoryInput> = {}): InventoryChange =>
  stock.inventoryChange(
    {
      kind: "product",
      name,
      sku: "",
      unit: "kg",
      category: "",
      currency: "AFN",
      price_minor: 5000,
      cost_minor: 4000,
      opening_milli: 10000,
      low_milli: 0,
      archived: false,
      ...changes,
    } as InventoryInput,
    crypto.randomUUID(),
    0,
  );
const lines = (productID: string) => [{ product_id: productID, qty_milli: 2000, unit_minor: 5000 }];
const bases = () =>
  bodies().map((body) => (body.transaction ?? body.changes?.[0] ?? body).base_revision);

test("a sale recorded, corrected and deleted offline goes in order", async () => {
  offline();
  const first = await sell();
  assert.equal(first.revision, 0);
  assert.equal(list("sales").get(first.id)?.amount_minor, 50000);
  assert.ok(outbox.projectOutbox(ledger, outbox.outboxItems()).unsent.has(first.id));
  const row = () => list("sales").get(first.id)!;
  await sell(sale({ amount_minor: 60000 }, row()), row());
  assert.equal(row().amount_minor, 60000);
  await sell(sales.transactionChange(row(), null), row());
  assert.equal(row().deleted, true);
  await online();
  assert.deepEqual(states(), ["sent", "sent", "sent"]);
  // Each one replaces the revision that the one before it got.
  assert.deepEqual(bases(), [0, 1, 2]);
  assert.equal(row().revision, 3);
});

test("while there is internet, a saved sale comes back with its revision", async () => {
  const row = await sell();
  assert.equal(row.revision, 1);
  assert.deepEqual(states(), ["sent"]);
});

test("a sale whose answer got lost is saved once", async () => {
  answers = [() => "saved, but lost", status(503)];
  const row = await sell();
  assert.equal(row.revision, 0);
  assert.deepEqual(states(), ["uncertain"]);
  await outbox.sendOutbox();
  await outbox.sendOutbox();
  assert.deepEqual(states(), ["sent"]);
  assert.equal(new Set(pushes.map((push) => push.body)).size, 1);
  assert.equal(kept.sales.size, 1);
  assert.equal(list("sales").get(row.id)?.revision, 1);
});

test("a sale that somebody changed since then was still saved", async () => {
  answers = [
    lost,
    () => Response.json({ error_code: "transaction_conflict", saved_revision: 1 }, { status: 409 }),
  ];
  const row = await sell();
  kept.sales.set(row.id, { ...row, mutation_id: crypto.randomUUID(), revision: 2 });
  await outbox.sendOutbox();
  assert.deepEqual(states(), ["sent"]);
  // The newer version is the one that shows.
  assert.equal(list("sales").get(row.id)?.revision, 2);
});

test("a correction of something that changed on another device is refused", async () => {
  const row = await sell();
  offline();
  await sell(sale({ amount_minor: 60000 }, row), row);
  await sell(sale({ amount_minor: 70000 }, list("sales").get(row.id)!), list("sales").get(row.id));
  kept.sales.set(row.id, { ...row, mutation_id: crypto.randomUUID(), revision: 9 });
  await online();
  assert.deepEqual(states(), ["sent", "transaction_conflict", "needs_earlier"]);
  assert.equal(list("sales").get(row.id)?.revision, 9);
  // It was made for a version that is gone.
  assert.equal(outbox.canRedoItem(ledger, outbox.outboxItems()[1]), false);
});

const trays = (productID: string) => [
  { ...lines(productID)[0], size_id: crypto.randomUUID(), size: "tray", size_factor: 30 },
];

test("a purchase in trays stays in trays through every save, also without internet", async () => {
  const eggs = await saves.saveStock(place(), product("Eggs"));
  const stock = trays(eggs.id);
  const row = await sell(sale({ kind: "purchase", stock }));
  offline();
  await sell(sale({ kind: "purchase", stock: row.stock, note: "Market" }, row), row);
  const waiting = list("sales").get(row.id)!;
  assert.deepEqual(waiting.stock, stock);
  await sell(sales.transactionChange(waiting, null), waiting);
  await online();
  assert.deepEqual(states(), ["sent", "sent", "sent", "sent"]);
  assert.deepEqual(
    bodies()
      .slice(1)
      .map((body) => body.stock),
    [stock, stock, stock],
  );
});

test("work of an old page that lost a size is refused, and says so", async () => {
  const eggs = await saves.saveStock(place(), product("Eggs"));
  const row = await sell(sale({ kind: "purchase", stock: trays(eggs.id) }));
  offline();
  await sell(sale({ kind: "purchase", stock: lines(eggs.id), note: "Market" }, row), row);
  answers = [
    () =>
      Response.json(
        { error_code: "transaction_conflict", reason: "size_conflict" },
        { status: 409 },
      ),
  ];
  await online();
  assert.deepEqual(states(), ["sent", "sent", "size_conflict"]);
  assert.deepEqual(list("sales").get(row.id)?.stock, row.stock);
  // The same lines would lose the size again.
  assert.equal(outbox.canRedoItem(ledger, outbox.outboxItems()[2]), false);
});

test("a page that is too old for sizes keeps its work and asks to reload", async () => {
  offline();
  const row = await sell();
  answers = [status(426, "inventory_upgrade_required")];
  await online();
  assert.equal(outbox.outboxProblem(), "reload");
  assert.equal(list("sales").has(row.id), true);
  await outbox.sendOutbox();
  assert.deepEqual(states(), ["sent"]);
});

test("a refused new sale can be recorded again", async () => {
  offline();
  await sell();
  answers = [status(422, "invalid_transaction")];
  await online();
  assert.deepEqual(states(), ["invalid_transaction"]);
  assert.equal(list("sales").size, 0);
  await outbox.redoRefusedItem(auth.getWebSession()!, ledger, outbox.outboxItems()[0].id);
  assert.deepEqual(states(), ["sent"]);
  assert.notDeepEqual(pushes[0].ids, pushes[1].ids);
});

test("a sale waits for a server that knows what is in it", async () => {
  const items = [{ name: "Rice", qty_milli: 1000, unit_minor: 50000, unit_cost_minor: 40000 }];
  for (const change of [onCredit(), sale({ bill: { customer: "", items, discount_minor: 0, paid_minor: 50000 } })]) {
    offline();
    change.bill!.items = items;
    await sell(change);
    answers = [status(400, "invalid_transaction")];
    await online();
    assert.deepEqual(states(), ["waiting"]);
    assert.equal(outbox.heldReason(outbox.outboxItems()[0]), "server_older");
    // An answer that got lost may have saved it. Then the older server is no verdict either.
    answers = [lost];
    await outbox.sendOutbox();
    answers = [status(400, "invalid_transaction")];
    await outbox.sendOutbox();
    assert.deepEqual(states(), ["uncertain"]);
    answers = [() => Response.json({ error_code: "invalid_transaction", supports_bill_costs: true }, { status: 400 })];
    await outbox.sendOutbox();
    assert.deepEqual(states(), ["invalid_transaction"]);
    await outbox.redoRefusedItem(auth.getWebSession()!, ledger, outbox.outboxItems()[0].id);
    assert.deepEqual(states(), ["sent"]);
    await outbox.dropOutboxItems(auth.getWebSession()!, outbox.sentOutboxItems(vault));
  }
});

test("a sale on credit is in the daybook and on the account at once", async () => {
  offline();
  const id = await client.createWebPerson(shown(), { name: "New" });
  const person = shown().people.find((row) => row.relationship_id === id)!;
  const withCost = onCredit(person);
  withCost.bill!.items[0].unit_cost_minor = 12345;
  const row = await sell(withCost);
  assert.doesNotMatch(JSON.stringify(shown().entries), /unit_cost_minor/);
  assert.deepEqual(amounts(), [300]);
  assert.equal(shown().entries[0].note, "#7");
  assert.equal(list("sales").size, 1);
  await online();
  assert.deepEqual(states(), ["sent", "sent"]);
  const { route, ids } = pushes[1];
  assert.ok(route.endsWith(`/transactions/${row.id}/bill`));
  const { event, transaction } = bodies()[1];
  assert.equal(event.event_id, ids[0]);
  assert.equal(event.payload.amount_afn, 300);
  assert.equal(transaction.bill.relationship_id, id);
  assert.equal(transaction.bill.items[0].unit_cost_minor, 12345);
  assert.doesNotMatch(JSON.stringify(event), /unit_cost_minor|:12345[,}]/);

  // Deleting the sale takes the amount off again.
  ledger = shown();
  await outbox.dropOutboxItems(auth.getWebSession()!, outbox.sentOutboxItems(vault));
  offline();
  const now = list("sales").get(row.id)!;
  await sell(sales.transactionChange(now, null), now);
  assert.deepEqual(amounts(), []);
  await online();
  assert.equal(bodies()[2].event.event_type, "entry_deleted");
  assert.deepEqual(states(), ["sent"]);
});

test("editing a saved credit bill keeps the same balance entry across a lost reply and can clear it", async () => {
  const { editWebBill } = await import("./web-bill-edit");
  const { id } = await sell(onCredit());
  ledger = shown();
  const session = auth.getWebSession()!;
  await outbox.dropOutboxItems(session, outbox.sentOutboxItems(vault));
  const original = list("sales").get(id)!;
  const { items, discount_minor, entry_id } = original.bill!;
  const input = { items, date: "2026-12-16", discountMinor: discount_minor, paidMinor: 100 };
  const place = { ledger, session, signal: new AbortController().signal };
  offline();
  const edited = await editWebBill(place, original, input);
  assert.ok(edited.ok && edited.state === "pending");
  assert.deepEqual(amounts(), [(original.amount_minor - 100) / 100]);
  answers = [() => "saved, but lost"];
  await online();
  assert.deepEqual(states(), ["uncertain"]);
  await outbox.sendOutbox();
  assert.deepEqual(states(), ["sent"]);
  assert.equal(pushes[1].body, pushes[2].body);
  const amended = bodies()[2].event;
  assert.equal(amended.event_type, "entry_amended");
  assert.equal(amended.event_id, bodies()[2].transaction.mutation_id);
  assert.equal(amended.target_id, entry_id);

  ledger = shown();
  await outbox.dropOutboxItems(session, outbox.sentOutboxItems(vault));
  const current = list("sales").get(id)!;
  const paid = await editWebBill({ ...place, ledger }, current, { ...input, paidMinor: current.amount_minor });
  assert.ok(paid.ok && paid.state === "saved");
  assert.deepEqual(amounts(), []);
  assert.equal(bodies()[3].event.event_type, "entry_deleted");
  assert.equal(bodies()[3].event.target_id, entry_id);
  assert.equal(bodies()[3].transaction.bill.entry_id, undefined);
});

test("a sale on credit that is refused leaves both", async () => {
  answers = [status(422, "credit_limit_exceeded")];
  await assert.rejects(sell(onCredit()), { code: "credit_limit_exceeded" });
  assert.deepEqual([amounts(), list("sales").size, states()], [[], 0, []]);
});

test("a sale on credit waits for the right clock and is signed again", async () => {
  answers = [status(503, "bill_pending")];
  await sell(onCredit());
  assert.deepEqual(states(), ["waiting"]);
  assert.equal(outbox.outboxProblem(), "clock");
  await outbox.sendOutbox();
  assert.deepEqual(states(), ["sent"]);
  assert.deepEqual(pushes[0].ids, pushes[1].ids);
});

test("a sale counts as sent right before the server is asked, and not while it is signed", async () => {
  // This seat keeps nothing offline, so every sale asks the server.
  const limited = { ...shown(), visibility: { hide_members: true } } as WebLedger;
  const asked: number[] = [];
  const at = { ...place(), ledger: limited, onSend: () => void asked.push(pushes.length) };
  const [person] = shown().people;
  const unknown = { ...person, user_id: crypto.randomUUID() };
  Object.assign(globalThis, { sessionStorage: browser.window.sessionStorage });
  try {
    await assert.rejects(saves.saveSales(at, [onCredit(unknown)]), { name: "WebLedgerError" });
    assert.deepEqual([asked, pushes.length], [[], 0]);
    await saves.saveSales(at, [onCredit()]);
    assert.deepEqual([asked, pushes.length], [[0], 1]);
  } finally {
    Reflect.deleteProperty(globalThis, "sessionStorage");
  }
  answers.push(() => "lost");
  await assert.rejects(saves.saveSales(at, [sale()]), { code: "network" });
  assert.deepEqual([asked, pushes.length], [[0, 1], 2]);
});

test("the currencies of one checkout stay together", async () => {
  offline();
  const checkout = crypto.randomUUID();
  const part = (currency: string) =>
    sale({
      currency,
      bill: {
        number: "8",
        customer: "",
        checkout_id: checkout,
        checkout_size: 2,
        paid_minor: 50000,
        discount_minor: 0,
        items: [{ name: "Rice", qty_milli: 1000, unit_minor: 50000 }],
      } as TransactionInput["bill"],
    });
  await saves.saveSales(place(), [part("AFN"), part("USD")]);
  assert.equal(list("sales").size, 2);
  await online();
  assert.equal(pushes.length, 1);
  assert.ok(pushes[0].route.endsWith(`/checkouts/${checkout}`));
  assert.deepEqual(states(), ["sent"]);
});

test("work with a new product waits for the product", async () => {
  offline();
  const rice = await saves.saveStock(place(), product("Rice"));
  await saves.saveStock(
    place(),
    stock.inventoryChange(
      {
        kind: "adjustment",
        product_id: rice.id,
        delta_milli: -1000,
        date: "2026-12-26",
        note: "Lost",
      } as InventoryInput,
      crypto.randomUUID(),
      0,
    ),
    null,
    "Rice",
  );
  await sell(sale({ stock: lines(rice.id) }));
  const left = () =>
    domain.inventoryView(
      [...list("stock").values()].map((row) => ({ ...row, status: "saved" as const })),
      [...list("sales").values()],
    ).products[0]?.on_hand_milli;
  assert.equal(left(), 7000);
  answers = [status(409, "sku_in_use")];
  await online();
  assert.deepEqual(states(), ["sku_in_use", "needs_earlier", "needs_earlier"]);
  assert.equal(left(), undefined);
  await outbox.redoRefusedItem(auth.getWebSession()!, ledger, outbox.outboxItems()[0].id);
  await outbox.sendOutbox();
  assert.deepEqual(states(), ["sent", "sent", "sent"]);
  assert.equal(left(), 7000);
});

const withProducts = (productID: string) => ({
  ...input("100"),
  inventory: {
    kind: "private" as const,
    stock: lines(productID),
    direction: "out" as const,
    date: "2026-12-26",
    base_revision: 0,
    voided: false,
  },
});

test("a tally with products takes them from the stock at once", async () => {
  const rice = await saves.saveStock(place(), product("Rice"));
  offline();
  const id = await client.createWebEntry(shown(), shown().people[0], withProducts(rice.id));
  const link = () => list("stock").get(`private:${id}`) as { voided: boolean; revision: number };
  assert.equal(link().voided, false);
  await online();
  assert.deepEqual(
    pushes.slice(1).map((push) => push.types),
    [["entry_created"], ["stock"]],
  );
  assert.deepEqual(states(), ["sent", "sent", "sent"]);
  assert.equal(link().revision, 2);
  // The server puts them back together with the tally.
  offline();
  await client.deleteWebEntry(shown(), shown().entries[0]);
  assert.equal(link().voided, true);
});

test("a tally stays saved when only its products are refused", async () => {
  answers = [() => undefined as never, status(404, "product_missing")];
  await assert.rejects(
    client.createWebEntry(shown(), shown().people[0], withProducts(crypto.randomUUID())),
    client.WebStockError,
  );
  assert.deepEqual(amounts(), [100]);
  assert.deepEqual(states(), ["sent"]);
});

test("the cash book counts a tally that is not sent yet", async () => {
  offline();
  const id = await tally();
  const listed = () => sources.withUnsentTallies([], shown(), outbox.outboxItems());
  const [source] = listed();
  assert.deepEqual([source.id, source.direction, source.amount_minor], [id, "out", 10000]);
  const mark = (isCash: boolean) => {
    const { direction, currency, amount_minor, occurred_at_ms } = listed()[0];
    const before = list("cash").get(`private:${id}`);
    const values = { direction, currency, amount_minor, occurred_at_ms, cash: isCash };
    return saves.saveCash(
      place(),
      cash.cashChange({ kind: "private", ...values }, id, before?.revision),
      before,
    );
  };
  await mark(true);
  await mark(false);
  const view = () =>
    cash.webCashbookView({
      currency: "AFN",
      date: localDateValue(source.occurred_at_ms),
      enabled: ["AFN"],
      caps: { create: true, amend: true, delete: true },
      records: [...list("cash").values()],
      snapshot: { sources: listed(), sourcesIncomplete: false, supportsExchanges: true },
      transactions: [],
      hawalas: [],
    });
  assert.equal(view().rows[0].cash, false);
  await online();
  assert.deepEqual(states(), ["sent", "sent", "sent"]);
  assert.deepEqual(
    pushes.map((push) => push.types),
    [["entry_created"], ["cash"], ["cash"]],
  );
  // A deleted tally moved nothing.
  offline();
  await client.deleteWebEntry(shown(), shown().entries[0]);
  assert.deepEqual(listed(), []);
});

/** What the page does with a new ledger: it keeps it, and forgets the work that is in it. */
async function download() {
  const session = auth.getWebSession()!;
  const sent = outbox.sentOutboxItems(vault);
  ledger = shown();
  await copies.keepLedgerCopy(session, ledger);
  await outbox.dropOutboxItems(session, sent, ledger);
}

test("products wait for the correction of their tally", async () => {
  const session = auth.getWebSession()!;
  const rice = await saves.saveStock(place(), product("Rice"));
  const id = await client.createWebEntry(shown(), shown().people[0], withProducts(rice.id));
  await download();
  const link = kept.stock.get(`private:${id}`) as unknown as { mutation_id: string };
  const more = withProducts(rice.id);
  offline();
  await client.updateWebEntry(shown(), shown().entries[0], {
    ...more,
    ...input("250"),
    inventory: {
      ...more.inventory,
      stock: [{ ...more.inventory.stock[0], qty_milli: 5000 }],
      base_revision: lastRevision,
      base_mutation: link.mutation_id,
    },
  });
  answers = [refuse("credit_limit_exceeded")];
  await online();
  assert.deepEqual(states(), ["credit_limit_exceeded", "needs_earlier"]);
  assert.deepEqual(amounts(), [100]);
  assert.equal(kept.stock.get(`private:${id}`), link);
  await outbox.removeOutboxItem(session, outbox.outboxItems()[0].id);
});

test("the copies of cash and stock know a tally before the outbox forgets it", async () => {
  const session = auth.getWebSession()!;
  for (const feed of ["cash", "stock"] as const)
    await feeds.refreshFeedCopy(session, vault, feed, true, { evenNew: true });
  const cashNow = async () => {
    const copy = (await feeds.readFeedCopy(session, vault, "cash"))!;
    return sources
      .withUnsentTallies(copy.about.sources, shown(), outbox.outboxItems())
      .map((row) => row.amount_minor);
  };
  await tally();
  assert.deepEqual(await cashNow(), [10000]);
  // The cash book does not answer, so the tally stays here until it does.
  const { fetch } = browser.network;
  browser.network.fetch = async (url, init) =>
    String(url).includes("/cashbook") ? Response.json({}, { status: 503 }) : fetch(url, init);
  await download();
  assert.deepEqual(states(), ["sent"]);
  assert.deepEqual([await cashNow(), amounts()], [[10000], [100]]);
  browser.network.fetch = fetch;
  await download();
  assert.deepEqual(states(), []);
  offline();
  assert.deepEqual(await cashNow(), [10000]);
});

test("a sale on credit whose answer got lost survives a new sign-in", async () => {
  for (const arrived of [true, false]) {
    offline();
    const row = await sell(onCredit());
    const now = list("sales").get(row.id)!;
    // Taken back later, and that waits for the first answer.
    await sell(sales.transactionChange(now, null), now);
    answers = [() => (arrived ? "saved, but lost" : "lost"), status(401)];
    await online();
    await outbox.sendOutbox();
    assert.deepEqual(states().slice(-2), ["uncertain", "waiting"]);
    assert.equal(outbox.outboxProblem(), "session_expired");
    stop();
    stop = outbox.startOutbox(await signIn(owner));
    while (!outbox.outboxItems().length) await new Promise((resolve) => setTimeout(resolve, 5));
    await outbox.sendOutbox();
    assert.deepEqual(states().slice(-2), ["sent", "sent"]);
    assert.equal((kept.sales.get(row.id) as unknown as Transaction).deleted, true);
  }
  assert.equal(kept.sales.size, 2);
});

test("a sale that was tried before says why it waits, and can be removed", async () => {
  offline();
  await sell(onCredit());
  answers = [lost, status(403, "pro_required")];
  await online();
  await outbox.sendOutbox();
  // The server looks for a repeat first, so this one was never saved.
  assert.deepEqual(states(), ["waiting"]);
  assert.equal(outbox.heldReason(outbox.outboxItems()[0]), "pro_required");
  answers = [lost];
  await outbox.sendOutbox();
  deleted = vault;
  answers = [status(403, "vault_archived")];
  await outbox.sendOutbox();
  // A deleted kaata says nothing about the earlier request.
  assert.deepEqual(states(), ["uncertain"]);
  const [item] = outbox.outboxItems();
  assert.equal(outbox.heldReason(item), "vault_archived");
  await outbox.removeOutboxItem(auth.getWebSession()!, item.id);
  assert.deepEqual(states(), []);
});

test("without Gold a form says so, and later work waits for it", async () => {
  answers = [status(403, "pro_required")];
  await assert.rejects(saves.saveStock(place(), product("Rice")), { code: "pro_required" });
  assert.deepEqual(states(), []);
  offline();
  await saves.saveStock(place(), product("Rice"));
  answers = [status(403, "pro_required")];
  await online();
  const [item] = outbox.outboxItems();
  assert.equal(item.state, "waiting");
  assert.equal(outbox.heldReason(item), "pro_required");
});

test("a list is read from where its copy ended", async () => {
  const session = auth.getWebSession()!;
  const reader = { session, vaultID: vault, signal: place().signal, owner: true };
  await sell();
  const first = await feeds.readFeed("sales", reader, 0);
  await feeds.keepFeedCopy(session, vault, "sales", 0, first, new Map());
  assert.equal(first.after, 1);
  await sell();
  // The outbox adds what it saved, and the cursor stays.
  const copy = await feeds.readFeedCopy(session, vault, "sales");
  assert.equal(copy?.after, 1);
  const next = await feeds.readFeed("sales", reader, 1, first.about);
  assert.deepEqual([next.rows.length, next.after, next.whole], [1, 2, false]);
});

test("the copy of an older page is read again for the costs it left out", async () => {
  const session = auth.getWebSession()!;
  const reader = { session, vaultID: vault, signal: place().signal, owner: true };
  const items = [{ name: "Rice", qty_milli: 1000, unit_minor: 50000, unit_cost_minor: 40000 }];
  const { id } = await sell(sale({ bill: { customer: "", items, discount_minor: 0, paid_minor: 50000 } }));
  const { rows: [row], about } = await feeds.readFeed("sales", reader, 0);
  const plain = withoutBillCosts(row.bill!);
  const cost = async () => {
    const copy = (await feeds.readFeedCopy(session, vault, "sales"))!;
    return [copy.after, copy.rows.get(id)?.bill?.items[0].unit_cost_minor];
  };
  const olderPage = (all: boolean) =>
    store.inWebStore(session, ["copies", "rows"], "readwrite", (stores) => {
      const key = feeds.feedCopyKey("sales", vault);
      if (all) stores("copies").put({ key, feed: "sales", vault, after: row.revision, about });
      stores("rows").put({ vault, feed: "sales", key: id, row: { ...row, bill: plain } });
    });
  await olderPage(true);
  assert.deepEqual(await cost(), [0, undefined], "it is still shown until it was read");
  await feeds.refreshFeedCopy(session, vault, "sales", true, { atOnce: true });
  assert.deepEqual(await cost(), [row.revision, 40000]);
  // Another tab still runs the older page. What it saved comes again with the next answer.
  await olderPage(false);
  assert.deepEqual(await cost(), [row.revision, undefined]);
  const next = await feeds.readFeed("sales", reader, row.revision - 1, about);
  await feeds.keepFeedCopy(session, vault, "sales", row.revision - 1, next);
  assert.deepEqual(await cost(), [row.revision, 40000]);
  // Its own answers never complete a copy that this page has only half read.
  await olderPage(true);
  const nothing = { rows: [], about, after: row.revision, whole: false };
  await feeds.keepFeedCopy(session, vault, "sales", row.revision, nothing);
  assert.deepEqual(await cost(), [0, undefined]);
});

test("offline handwritten sale survives reconnect, appears once in cash, and moves no stock", async () => {
  const pos = await import("../pages/workspace/inventory-pos-model");
  offline();
  const line = { name: "Tea", size: "box", quantity: "3", price: "11", cost: "10", currency: "AFN" };
  const result = pos.addUnlistedLine(pos.newPOSDraft("AFN"), line, ["AFN"]);
  assert.ok("draft" in result);
  const prepared = pos.preparePOS(result.draft, new Map(), ["AFN"], []);
  assert.ok("input" in prepared);
  const pending = await sell(pos.posSaleChange(prepared.input));
  for (const revision of [0, 1]) {
    if (revision) await online();
    const row = domain.transactionRecord(list("sales").get(pending.id)!, !revision);
    assert.equal(row.revision, revision);
    assert.equal(row.stock, undefined);
    assert.equal(list("stock").size, 0);
    assert.deepEqual(row.bill?.items, [{ name: "Tea (box)", qty_milli: 3000, unit_minor: 1100, unit_cost_minor: 1000 }]);
    assert.equal(domain.profitOf([row]).profit, 300n);
    const book = domain.deriveCashBook("AFN", row.date, ["AFN"], ["AFN"],
      { canCreate: true, canEdit: true, owner: "owner" }, [], [],
      [{ ...row, status: revision ? "saved" : "pending" }], false, [], false, new Map());
    assert.equal(book.day.soldCost, 3000n);
    assert.equal(book.day.income, 3300n);
    assert.equal(book.day.sales, 3300n);
  }
  assert.deepEqual(states(), ["sent"]);
});
