import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import type { InventoryRecord } from "./mobile-domain";
import type { TallyStock } from "./web-inventory";
import type { WebLedger } from "./web-ledger";
import { fakeBrowser } from "./web-outbox.fixture";
import type {
  WebTab,
  WebTabChange,
  WebTabEntry,
  WebTabRecordingMode,
  WebTabResponse,
} from "./web-tabs";

const browser = fakeBrowser();
let auth: typeof import("./web-auth");
let outbox: typeof import("./web-outbox");
let store: typeof import("./web-store");
let copies: typeof import("./web-copies");
let shared: typeof import("./web-shared-work");
let records: typeof import("./web-records");
let sources: typeof import("./web-cash-sources");
let tabs: typeof import("./web-tabs");

type SharedStock = Extract<InventoryRecord, { kind: "private" | "shared" }>;
const HOUR = 3_600_000;
const owner = crypto.randomUUID();
let vault: string;
let ledger: WebLedger;
/** The account as the server has it, with one customer on the other side. */
let period: WebTabResponse;
let calls: { path: string; body: Record<string, unknown> }[];
/** What the server answers to the next changes. The default is to accept. */
let answers: ("lost" | "saved, but lost" | (() => Response))[];
let reads: number;
let stop = () => {};

const status = (code: number, error_code: string) => () =>
  Response.json({ error_code }, { status: code });

function change(path: string, body: Record<string, unknown>): Response {
  const { tab, entries } = period;
  const next = (row: WebTabEntry) => {
    tab.rev = row.rev;
    period.entries = [...period.entries.filter(({ id }) => id !== row.id), row];
    return row;
  };
  const [, entryID, verb] = /entries(?:\/([^/]+)\/(\w+))?$/.exec(path)!;
  if (!entryID) {
    const same = entries.find(({ id }) => id === body.id);
    const row = {
      ...(body as Pick<WebTabEntry, "id" | "direction" | "amount" | "note" | "occurred_at_ms">),
      seq: entries.length + 1,
      rev: tab.rev + 1,
      created_by: "a",
      kind: "entry",
      created_at_ms: Date.now(),
      status: tab.recording_mode === "review" ? "pending" : "recorded",
      status_at_ms: null,
      dispute_reason: null,
      voids_entry_id: null,
      voided_by_entry_id: null,
    } as WebTabEntry;
    return Response.json({ tab, entry: same ?? next(row) });
  }
  const row = entries.find(({ id }) => id === entryID)!;
  if (verb === "correction") {
    if (row.voided_by_entry_id) return Response.json({ tab, entry: row, entries });
    if (body.expected_rev !== row.rev) return status(409, "stale_review")();
    const rev = tab.rev + 1;
    const replacement = body.action === "replace" ? next({
      ...row, ...(body.replacement as object), rev, seq: entries.length + 2,
      id: crypto.randomUUID(), replaces_entry_id: row.id,
    }) : null;
    const cancellation = next({ ...row, id: crypto.randomUUID(), kind: "void", rev, seq: entries.length + 1,
      status: "accepted", direction: row.direction === "a_to_b" ? "b_to_a" : "a_to_b", voids_entry_id: row.id });
    const original = next({ ...row, rev, voided_by_entry_id: cancellation.id, replaced_by_entry_id: replacement?.id });
    return Response.json({ tab, entry: original, entries: period.entries });
  }
  if (verb === "void") {
    if (row.voided_by_entry_id) return status(409, "already_voided")();
    if (row.status === "accepted") return status(409, "review_final")();
    const id = crypto.randomUUID();
    const voided = next({ ...row, rev: tab.rev + 1, voided_by_entry_id: id });
    const cancellation = next({ ...row, id, kind: "void", rev: tab.rev, voids_entry_id: row.id });
    return Response.json({ voided, void: cancellation });
  }
  const wanted = verb === "accept" ? "accepted" : "disputed";
  if (row.status !== "pending" && row.status !== wanted) return status(409, "review_final")();
  if (row.status === wanted) return Response.json({ tab, entry: row });
  return Response.json({ tab, entry: next({ ...row, status: wanted, rev: tab.rev + 1 }) });
}

async function server(url: string, init?: RequestInit): Promise<Response> {
  const path = new URL(url).pathname;
  if (path === "/v1/sync/ledger") {
    assert.equal(new URL(url).searchParams.get("vault_id"), vault);
    return Response.json(ledger);
  }
  if (path === `/v1/vaults/${vault}/shared-customer-list-preferences`)
    return Response.json({ preferences: [] });
  if (path === "/v1/sync/capabilities")
    return Response.json({
      multi_currency: true,
      multi_currency_tabs: true,
      notification_only_tallies: true,
      one_way_tallies: true,
    });
  if (init?.method !== "POST" && init?.method !== "PUT") {
    reads++;
    const answer = path.includes(period.tab.id) ? period : { ...period, tab: other };
    return Response.json({ ...answer, full: true });
  }
  const body = JSON.parse(String(init.body));
  calls.push({ path, body });
  const answer = answers.shift();
  if (answer === "lost") throw new TypeError("lost answer");
  if (typeof answer === "function") return answer();
  const { base_revision: _, ...product } = body;
  const saved = path.includes("/inventory/")
    ? Response.json({ ...product, kind: "shared", id: path.split("/").at(-1), revision: 1 })
    : change(path, body);
  if (answer) throw new TypeError("lost answer");
  return saved;
}

let other: WebTab;
const zero = { a: "0.00", b: "0.00" };
const makeTab = (values: Partial<WebTab> = {}): WebTab => ({
  id: crypto.randomUUID(),
  group_id: null,
  recording_mode: "review",
  currency: "AFN",
  rev: 0,
  created_at_ms: 1,
  closed_at_ms: null,
  closed_by: null,
  you: "a",
  parties: {
    a: { label: "Shop", bound: true, joined_at_ms: 1, history_order: "1" },
    b: { label: "Karim", bound: true, joined_at_ms: 1, history_order: "1" },
  },
  balance: zero,
  recorded_balance: zero,
  confirmed_balance: zero,
  pending_for_you: 0,
  unjoined_invitation: false,
  access: { append: true, review: true, void: true, settle: true, manage: true },
  ...values,
});

/** The ledger as the server would give it now: the same sums as `tabstate`. */
function download(role: WebLedger["role"] = "owner") {
  const { tab, entries } = period;
  const sum = (rows: WebTabEntry[]) =>
    tabs.webSharedAmount(
      rows.reduce(
        (all, { amount, direction }) =>
          all + tabs.webSharedMinor(amount) * (direction === "a_to_b" ? 1n : -1n),
        0n,
      ),
    );
  const rows = entries.filter((row) => row.kind !== "void" && !row.voided_by_entry_id);
  const pending = rows.filter((row) => row.status === "pending");
  const accepted = rows.filter((row) => row.status === "accepted");
  ledger = {
    vault_id: vault,
    name: "Test",
    role,
    default_entry_currency: "AFN",
    enabled_currencies: ["AFN"],
    legacy_currency: "AFN",
    archived_at_ms: null,
    server_seq: 1,
    device_registered: true,
    entries: [],
    people: [
      {
        relationship_id: customer,
        user_id: customer,
        name: "Karim",
        phone_e164: null,
        default_entry_currency: null,
        archived_at: null,
        read_only: true,
        read_only_reason: "shared_tab",
        last_entry_at: Math.max(0, ...rows.map((row) => row.occurred_at_ms)) || null,
        is_settled: false,
        shared: {
          tabs: [
            {
              id: tab.id,
              role: "a",
              currency: "AFN",
              history_order: "1",
              linked_at_ms: 1,
              closed_at_ms: tab.closed_at_ms,
              recording_mode: tab.recording_mode,
              rev: tab.rev,
              unjoined_invitation: false,
            },
          ],
          balances: [
            {
              currency: "AFN",
              recorded: sum([...accepted, ...rows.filter((row) => row.status === "recorded")]),
              confirmed: sum(accepted),
              pending: sum(pending),
              pending_count: pending.length,
              private: "0.00",
            },
          ],
          pending_for_you: pending.filter((row) => row.created_by === "b").length,
        },
      },
    ],
  } as unknown as WebLedger;
}
const customer = crypto.randomUUID();

function serverTally(amount: string, values: Partial<WebTabEntry> = {}): string {
  const { tab, entries } = period;
  const row = {
    id: crypto.randomUUID(),
    seq: entries.length + 1,
    rev: ++tab.rev,
    created_by: "b",
    direction: "b_to_a",
    amount,
    kind: "entry",
    note: null,
    occurred_at_ms: Date.now() - HOUR,
    created_at_ms: Date.now() - HOUR,
    status: tab.recording_mode === "review" ? "pending" : "recorded",
    status_at_ms: null,
    dispute_reason: null,
    voids_entry_id: null,
    voided_by_entry_id: null,
    ...values,
  } as WebTabEntry;
  period.entries = [...entries, row];
  return row.id;
}

/** What the page downloaded the last time. */
let known: WebTabResponse[];
const open = () => {
  download();
  known = [structuredClone(period)];
};
const use = (recording_mode: WebTabRecordingMode) => {
  period = { tab: makeTab({ recording_mode }), entries: [], settlements: [], full: true };
};

before(async () => {
  browser.install();
  auth = await import("./web-auth");
  outbox = await import("./web-outbox");
  store = await import("./web-store");
  copies = await import("./web-copies");
  shared = await import("./web-shared-work");
  records = await import("./web-records");
  sources = await import("./web-cash-sources");
  tabs = await import("./web-tabs");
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
  calls = [];
  answers = [];
  reads = 0;
  vault = crypto.randomUUID();
  other = makeTab();
  use("review");
  open();
  const claims = {
    account_id: owner,
    install_id: crypto.randomUUID(),
    exp: Math.floor(Date.now() / 1000) + 1_000_000,
  };
  browser.memory.set(
    "kaata_web_session_v2",
    JSON.stringify({
      session_jwt: `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`,
      account_id: owner,
      default_vault_id: null,
      install_id: claims.install_id,
      user: { name: "Matin", has_password: true },
    }),
  );
  outbox.enableOutbox(true);
  stop = outbox.startOutbox(auth.getWebSession()!);
});

const shown = () => outbox.projectOutbox(ledger, outbox.outboxItems()).ledger;
const history = () => shared.withUnsentShared(known, outbox.outboxItems(), "Matin")[0].entries;
const row = (id: string) => history().find((entry) => entry.id === id)!;
const balance = () => {
  const { balances, pending_for_you } = shown().people[0].shared!;
  const { recorded, confirmed, pending, pending_count } = balances[0];
  return [recorded, confirmed, pending, pending_count, pending_for_you];
};
const states = () => outbox.outboxItems().map(({ state, reason }) => reason ?? state);
const offline = () => void (browser.network.online = false);
const online = async () => {
  await outbox.sendOutbox();
  browser.network.online = true;
  return outbox.sendOutbox();
};
const save = (...[work, stock]: [WebTabChange, Parameters<typeof shared.saveShared>[2]?]) =>
  shared.saveShared(
    {
      ledger: shown(),
      person: shown().people[0],
      tab: known[0].tab,
      keep: true,
      signal: new AbortController().signal,
    },
    work,
    stock,
  );
async function give(amount: string, stock?: Parameters<typeof save>[1]) {
  const id = crypto.randomUUID();
  const entry = { id, direction: "a_to_b", amount, note: null, occurred_at_ms: Date.now() };
  await save({ kind: "append", entry } as WebTabChange, stock);
  return id;
}
const answer = (id: string, kind: "accept" | "dispute" | "void") => {
  const { rev, direction, amount, status } = row(id);
  const entry = { id, rev, direction, amount, status };
  return save(kind === "dispute" ? { kind, entry, reason: "Not mine" } : { kind, entry });
};

test("a change of book version holds an offline shared tally before sending", async () => {
  offline();
  await give("1.25");
  ledger = { ...ledger, rial_version: 2 };
  await online();
  assert.deepEqual(states(), ["waiting"]);
  assert.equal(outbox.heldReason(outbox.outboxItems()[0]), "book_changed");
  assert.equal(calls.length, 0);
});

test("one-way creator can add offline, then receive the recorded row", async () => {
  use("notify_one_way");
  open();
  offline();
  const id = await give("1.25");
  assert.deepEqual(states(), ["waiting"]);
  assert.equal(row(id).amount, "1.25");
  await online();
  assert.deepEqual(states(), ["sent"]);
  assert.equal(row(id).status, "recorded");
  assert.deepEqual(balance(), ["1.25", "0.00", "0.00", 0, 0]);
});

test("the outbox admits a fresh opening after cancellation and withdrawal of an unanswered carry", async () => {
  use("review");
  period.tab.access!.amend = true;
  const id = serverTally("100", { kind: "opening", created_by: "a", direction: "a_to_b" });
  open();
  offline();
  const context = { ledger: shown(), person: shown().people[0], tab: known[0].tab,
    keep: true, signal: new AbortController().signal };
  const tabs = context.ledger.people[0].shared!.tabs;
  const prior = { ...tabs[0], id: crypto.randomUUID(), closed_at_ms: 1, unjoined_invitation: true };
  tabs.push(prior);
  const request = crypto.randomUUID();
  await shared.replaceTallyDirect(context, row(id),
    { amount: "8", direction: "b_to_a", occurred_at_ms: 555, note: null }, request);
  assert.deepEqual(await shared.withdrawDirectChange(context, id, request), { ok: true });
  prior.unjoined_invitation = false;
  await shared.removeTallyDirect(context, { ...row(id), change_blocked: "recorded_history_final" });
  assert.deepEqual(states(), ["waiting"]);
  assert.deepEqual(calls, []);
});

for (const mode of ["notify_one_way", "notify", "review"] as const) {
  for (const kind of ["opening", "entry"] as const) {
    test(`${mode} ${kind} direct changes survive a lost answer and preserve balances until acknowledgement`, async () => {
      use(mode);
      period.tab.access!.amend = true;
      const id = serverTally("100", { kind, created_by: "a", direction: "a_to_b" });
      open();
      const context = () => ({ ledger: shown(), person: shown().people[0], tab: known[0].tab,
        keep: true, signal: new AbortController().signal });
      const replacement = { amount: "12.34", direction: "b_to_a" as const, note: "changed", occurred_at_ms: 100 };
      const requestId = crypto.randomUUID();
      const before = balance();
      offline();
      const undo = crypto.randomUUID();
      await shared.replaceTallyDirect(context(), row(id), replacement, undo);
      assert.deepEqual(await shared.withdrawDirectChange(context(), id, undo), { ok: true });
      assert.deepEqual(states(), []);
      await shared.replaceTallyDirect(context(), row(id), replacement, requestId);
      assert.deepEqual(states(), ["waiting"]);
      assert.equal(row(id).direct_change?.action, "replace");
      assert.equal(row(id).amount, "100");
      assert.deepEqual(balance(), before);
      answers = ["saved, but lost"];
      await online();
      assert.deepEqual(states(), ["uncertain"]);
      assert.deepEqual(await shared.withdrawDirectChange(context(), id, requestId), { ok: false, reason: "too_late" });
      assert.deepEqual(balance(), before);
      await outbox.sendOutbox();
      assert.deepEqual(states(), ["sent"]);
      assert.equal(calls[0].path, `/v1/tabs/${period.tab.id}/entries/${id}/correction`);
      assert.deepEqual(calls[0].body, { action: "replace", request_id: requestId, expected_rev: 1, replacement });
      assert.deepEqual(calls[0], calls[1]);
      const next = row(id).replaced_by_entry_id!;
      assert.equal(row(next).kind, kind);
      assert.equal(row(next).replaces_entry_id, id);
      const expected = mode === "review" ? ["0.00", "0.00", "-12.34", 1, 0] : ["-12.34", "0.00", "0.00", 0, 0];
      assert.deepEqual(balance(), expected);
      // Exercise both sequences. An immediate second change can be made
      // before the ledger has downloaded the first answer.
      if (kind === "entry") open();
      assert.deepEqual(balance(), expected);
      offline();
      const takeBack = crypto.randomUUID();
      await shared.removeTallyDirect(context(), row(next), takeBack);
      assert.deepEqual(await shared.withdrawDirectChange(context(), next, takeBack), { ok: true });
      assert.equal(row(next).direct_change, undefined);
      await shared.removeTallyDirect(context(), row(next));
      assert.equal(row(next).direct_change?.action, "remove");
      assert.deepEqual(balance(), expected);
      await online();
      assert.equal(calls.at(-1)?.body.action, "remove");
      assert.equal(calls.at(-1)?.body.expected_rev, 2);
      assert.ok(row(next).voided_by_entry_id);
      assert.deepEqual(balance(), ["0.00", "0.00", "0.00", 0, 0]);
      open();
      assert.deepEqual(balance(), ["0.00", "0.00", "0.00", 0, 0]);
    });
  }
}

for (const kind of ["entry", "opening"] as const) {
  for (const status of ["accepted", "disputed"] as const) {
    test(`offline ${kind} edit after ${status} keeps the refusal without a POST`, async () => {
      use("review");
      period.tab.access!.amend = true;
      const id = serverTally("7", { kind, created_by: "a", direction: "a_to_b" });
      open();
      offline();
      const context = { ledger: shown(), person: shown().people[0], tab: known[0].tab,
        keep: true, signal: new AbortController().signal };
      const replacement = { amount: "8", direction: "b_to_a" as const, occurred_at_ms: 555, note: null };
      await shared.replaceTallyDirect(context, row(id), replacement);
      period.entries = period.entries.map((entry) => ({ ...entry, status, rev: 2 }));
      period.tab.rev = 2;
      await online();
      assert.deepEqual(states(), ["stale_review"]);
      assert.deepEqual(calls, []);
      await assert.rejects(shared.replaceTallyDirect({ ...context, keep: false }, row(id), replacement),
        { code: "stale_review" });
      assert.deepEqual(calls, []);
    });
  }
}

test("a never-sent append is edited or erased in place and only the final terms leave this browser", async () => {
  use("review");
  period.tab.access!.amend = true;
  open();
  offline();
  const context = () => ({ ledger: shown(), person: shown().people[0], tab: known[0].tab,
    keep: true, signal: new AbortController().signal });
  const replacement = { amount: "8.25", direction: "b_to_a" as const, occurred_at_ms: 555, note: "final" };
  const id = await give("7");
  const discarded = await give("4");
  const order = outbox.outboxItems()[0].n;
  const caps = tabs.getTallyChangeCapabilities(context().tab, row(id));
  assert.equal(caps.edit, "direct");
  assert.equal(caps.remove, "direct");
  await shared.removeTallyDirect(context(), row(discarded));
  assert.equal(row(discarded), undefined);
  const undo = crypto.randomUUID();
  await shared.replaceTallyDirect(context(), row(id), replacement, undo);
  assert.equal(row(id).direct_change?.request_id, undo);
  assert.equal(row(id).amount, "8.25");
  assert.deepEqual(await shared.withdrawDirectChange(context(), id, undo), { ok: true });
  assert.equal(row(id).amount, "7");
  const request = crypto.randomUUID();
  await shared.replaceTallyDirect(context(), row(id), replacement, request);
  assert.equal(outbox.outboxItems()[0].n, order);
  assert.deepEqual(states(), ["waiting"]);
  await online();
  assert.deepEqual(calls, [{ path: `/v1/tabs/${period.tab.id}/entries`, body: { id, ...replacement } }]);
  assert.deepEqual(await shared.withdrawDirectChange(context(), id, request), { ok: false, reason: "too_late" });
});

test("a tally of a shared account is kept, counts, and is sent once", async () => {
  offline();
  const id = await give("100");
  assert.deepEqual(states(), ["waiting"]);
  assert.equal(row(id).status, "pending");
  assert.equal(row(id).author_name, "Matin");
  // It is a proposal until the other side agrees.
  assert.deepEqual(balance(), ["0.00", "0.00", "100.00", 1, 0]);
  const { unsent } = outbox.projectOutbox(ledger, outbox.outboxItems());
  assert.deepEqual([...unsent].sort(), [customer, id].sort());

  answers = ["saved, but lost"];
  await online();
  assert.deepEqual(states(), ["uncertain"]);
  await outbox.sendOutbox();
  assert.deepEqual(states(), ["sent"]);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(period.entries.length, 1);
  // The answer replaces the row of the page, and the old download still counts it.
  assert.equal(row(id).rev, 1);
  assert.equal(history().length, 1);
  assert.deepEqual(balance(), ["0.00", "0.00", "100.00", 1, 0]);
  // The next download has it, and it counts once.
  const before = balance();
  open();
  assert.deepEqual(balance(), before);
  assert.equal(history().length, 1);
});

test("without a review a tally moves the balance at once", async () => {
  use("notify");
  serverTally("30");
  open();
  offline();
  const id = await give("100");
  assert.equal(row(id).status, "recorded");
  assert.deepEqual(balance(), ["70.00", "0.00", "0.00", 0, 0]);
  await answer(id, "void");
  assert.ok(row(id).voided_by_entry_id);
  assert.deepEqual(balance(), ["-30.00", "0.00", "0.00", 0, 0]);
  await online();
  assert.deepEqual(states(), ["sent", "sent"]);
  open();
  assert.deepEqual(balance(), ["-30.00", "0.00", "0.00", 0, 0]);
});

test("answers to the other side count at once, as the server counts them", async () => {
  const [yes, no] = [serverTally("50"), serverTally("20")];
  const own = serverTally("7", { created_by: "a", direction: "a_to_b" });
  open();
  assert.deepEqual(balance(), ["0.00", "0.00", "-63.00", 3, 2]);
  offline();
  await answer(yes, "accept");
  assert.deepEqual(balance(), ["-50.00", "-50.00", "-13.00", 2, 1]);
  await answer(no, "dispute");
  assert.equal(row(no).dispute_reason, "Not mine");
  await answer(own, "void");
  const expected = ["-50.00", "-50.00", "0.00", 0, 0];
  assert.deepEqual(balance(), expected);
  await online();
  assert.deepEqual(states(), ["sent", "sent", "sent"]);
  assert.deepEqual(
    calls.map(({ body }) => body),
    [{ expected_rev: 1 }, { expected_rev: 2, reason: "Not mine" }, {}],
  );
  assert.deepEqual(balance(), expected);
  open();
  assert.deepEqual(balance(), expected);
});

test("the server's word is final, and an older download does not hide an answer", async () => {
  const id = serverTally("50");
  open();
  offline();
  await answer(id, "accept");
  // Somebody else of this shop was first.
  answers = [status(409, "review_final")];
  await online();
  assert.deepEqual(states(), ["review_final"]);
  assert.equal(row(id).status, "pending");
  assert.deepEqual(balance(), ["0.00", "0.00", "-50.00", 1, 1]);
  assert.equal(outbox.canRedoItem(shown(), outbox.outboxItems()[0]), false);

  const old = structuredClone(period);
  await answer(id, "accept");
  const answered = shared.withSharedAnswers(known, outbox.outboxItems());
  assert.equal(answered[0].entries[0].status, "accepted");
  // This download started before the answer.
  const [merged] = shared.mergeWebTabs(answered, [old]);
  assert.equal(merged.entries[0].status, "accepted");
  // Only a download says up to where nothing is missing.
  assert.equal(merged.tab.rev, 1);
});

test("a tally that was cancelled before counts as cancelled", async () => {
  const id = serverTally("7", { created_by: "a" });
  open();
  answers = ["saved, but lost"];
  await answer(id, "void");
  assert.deepEqual(states(), ["uncertain"]);
  await outbox.sendOutbox();
  assert.deepEqual(states(), ["sent"]);
  assert.ok(row(id).voided_by_entry_id);
  assert.equal(history().length, 2);
});

test("a refusal shows in the form, and the same tally gets a new id", async () => {
  answers = [status(409, "credit_limit_exceeded")];
  await assert.rejects(give("100"), { code: "credit_limit_exceeded" });
  assert.deepEqual(states(), []);
  offline();
  await give("100");
  answers = [status(409, "credit_limit_exceeded")];
  await online();
  assert.deepEqual(states(), ["credit_limit_exceeded"]);
  assert.deepEqual(balance(), ["0.00", "0.00", "0.00", 0, 0]);
  const [item] = outbox.outboxItems();
  await outbox.redoRefusedItem(auth.getWebSession()!, shown(), item.id);
  assert.deepEqual(states(), ["sent"]);
  // The server never takes a refused id again.
  assert.notEqual(calls.at(-1)!.body.id, calls.at(-2)!.body.id);
  assert.deepEqual(balance(), ["0.00", "0.00", "100.00", 1, 0]);
});

test("nobody records a tally again that may be there already", async () => {
  answers = ["saved, but lost", status(404, "tab_not_found")];
  await give("100");
  await outbox.sendOutbox();
  assert.deepEqual(states(), ["maybe_saved"]);
  assert.equal(outbox.canRedoItem(shown(), outbox.outboxItems()[0]), false);
  await outbox.removeOutboxItem(auth.getWebSession()!, outbox.outboxItems()[0].id);

  offline();
  await give("5");
  period.tab.closed_at_ms = 1;
  answers = [status(409, "tab_closed")];
  await online();
  assert.deepEqual(states(), ["tab_closed"]);
  open();
  assert.equal(outbox.canRedoItem(shown(), outbox.outboxItems()[0]), false);
});

test("an answer that the page cannot read changes nothing", async () => {
  answers = [() => Response.json({ unexpected: true })];
  await give("100");
  assert.deepEqual(states(), ["uncertain"]);
  answers = [status(500, "request_failed")];
  await outbox.sendOutbox();
  assert.deepEqual(states(), ["uncertain"]);
  await outbox.sendOutbox();
  assert.deepEqual(states(), ["sent"]);
  assert.equal(new Set(calls.map(({ body }) => body.id)).size, 1);
});

test("a date from a wrong clock is corrected when it is sent", async () => {
  offline();
  const entry = {
    id: crypto.randomUUID(),
    direction: "a_to_b" as const,
    amount: "9",
    note: null,
    occurred_at_ms: Date.now() + 90 * HOUR,
  };
  await save({ kind: "append", entry });
  await online();
  assert.ok(Number(calls[0].body.occurred_at_ms) <= Date.now());
});

test("a strict credit limit keeps a shared tally out of the balance until the answer", async () => {
  use("notify");
  download("clerk");
  known = [structuredClone(period)];
  const policy = {
    relationship_id: customer,
    currency: "AFN",
    mode: "clerk_block",
    restrict_editors: false,
    max_collect_minor: 1000,
    max_pay_minor: null,
  };
  await store.inWebStore(auth.getWebSession()!, "copies", "readwrite", (names) => {
    names("copies").put({ key: store.limitsKey(vault), policies: [policy] });
  });
  offline();
  const id = await give("100");
  assert.equal(outbox.waitsForLimit(id), true);
  assert.equal(row(id), undefined);
  assert.deepEqual(balance(), ["0.00", "0.00", "0.00", 0, 0]);
  await online();
  assert.deepEqual(balance(), ["100.00", "0.00", "0.00", 0, 0]);
});

test("products and the cash book follow the shared tally", async () => {
  use("notify");
  open();
  offline();
  const product = crypto.randomUUID();
  const stock: TallyStock = {
    kind: "shared",
    stock: [{ product_id: product, qty_milli: 1000, unit_minor: 500 }],
    direction: "out",
    date: "2026-12-27",
    base_revision: 0,
    voided: false,
  };
  const sold = await give("5", stock);
  const plain = await give("100");
  const items = () => outbox.outboxItems();
  // Goods are no cash.
  assert.deepEqual(
    sources.withUnsentTallies([], shown(), items()).map((source) => [source.id, source.pending]),
    [[plain, 0]],
  );
  const link = (): SharedStock | undefined =>
    records
      .withUnsentRecords("stock", new Map<string, InventoryRecord>(), items(), vault)
      .get(`shared:${sold}`) as SharedStock | undefined;
  assert.equal(link()?.voided, false);
  answers = [status(409, "credit_limit_exceeded")];
  await online();
  assert.deepEqual(states(), ["credit_limit_exceeded", "needs_earlier", "sent"]);
  assert.equal(link(), undefined);
  // Done again, the products belong to the new tally.
  await outbox.redoRefusedItem(auth.getWebSession()!, shown(), items()[0].id);
  await outbox.sendOutbox();
  assert.deepEqual(states(), ["sent", "sent", "sent"]);
  const put = calls.at(-1)!;
  assert.match(put.path, /\/inventory\/shared\//);
  assert.equal(put.path.split("/").at(-1), calls.at(-2)!.body.id);
});

test("the saved copy follows downloads and answers, and forgets closed doors", async () => {
  const session = auth.getWebSession()!;
  serverTally("50");
  open();
  const person = ledger.people[0];
  const copy = async () => (await copies.readTabCopies(session, ledger, person))?.[0];
  assert.equal(await copy(), undefined);
  await copies.refreshTabCopies(session, ledger);
  assert.equal((await copy())?.entries.length, 1);
  assert.equal(reads, 1);
  // Nothing changed, so nothing is asked.
  await copies.refreshTabCopies(session, ledger);
  assert.equal(reads, 1);
  await give("100");
  const answered = await copy();
  assert.deepEqual([answered?.entries.length, answered?.tab.rev], [2, 1]);
  download();
  await copies.refreshTabCopies(session, ledger);
  assert.deepEqual([reads, (await copy())?.tab.rev], [2, 2]);
  // A download that began earlier comes late.
  const old = { ...structuredClone(period), entries: [] };
  old.tab.rev = 1;
  await copies.keepTabCopies(session, ledger, [old]);
  assert.equal((await copy())?.entries.length, 2);
  // The customer is private again.
  await copies.refreshTabCopies(session, {
    ...ledger,
    people: [{ ...person, shared: null }],
  });
  assert.equal(await copy(), undefined);
});

test("what is in a closed account can still be answered", async () => {
  const theirs = serverTally("50");
  const others = serverTally("20");
  const mine = serverTally("7", { created_by: "a", direction: "a_to_b" });
  Object.assign(period.tab, { closed_at_ms: 5, rev: period.tab.rev + 1 });
  open();
  offline();
  await assert.rejects(give("10"), { code: "tab_closed" });
  await answer(theirs, "accept");
  await answer(others, "dispute");
  await answer(mine, "void");
  assert.deepEqual(balance(), ["-50.00", "-50.00", "0.00", 0, 0]);
  await online();
  assert.deepEqual(states(), ["sent", "sent", "sent"]);
  open();
  assert.deepEqual(balance(), ["-50.00", "-50.00", "0.00", 0, 0]);
});

test("a change whose answer got lost counts once after the next download", async () => {
  use("notify");
  open();
  answers = ["saved, but lost"];
  await give("100");
  assert.equal(balance()[0], "100.00");
  // The ledger has it, and nobody could ask again yet.
  open();
  offline();
  await outbox.sendOutbox();
  assert.deepEqual(states(), ["uncertain"]);
  assert.equal(balance()[0], "100.00");
  // The same when it did not arrive. The next answer brings it back.
  browser.network.online = true;
  await outbox.sendOutbox();
  answers = ["lost"];
  await give("30");
  assert.equal(balance()[0], "130.00");
  await outbox.sendOutbox();
  open();
  assert.deepEqual([states(), balance()[0]], [["sent", "sent"], "130.00"]);
});

test("work done after other changes counts while its answer is missing", async () => {
  use("notify");
  open();
  offline();
  await give("100");
  // The other side wrote something, and this browser read it before sending.
  serverTally("40");
  open();
  await copies.keepLedgerCopy(auth.getWebSession()!, ledger);
  answers = ["lost"];
  await online();
  assert.deepEqual([states(), balance()[0]], [["uncertain"], "60.00"]);
});

test("an answer to a tally that is newer than the ledger moves only what it should", async () => {
  use("notify");
  serverTally("30", { created_by: "a", direction: "a_to_b" });
  open();
  // From the phone. The history was read again, and the ledger was not.
  const mine = serverTally("100", { created_by: "a", direction: "a_to_b" });
  known = [structuredClone(period)];
  offline();
  await answer(mine, "void");
  assert.equal(balance()[0], "30.00");
  // Its own new tally is in this balance, so taking it back moves it.
  const own = await give("5");
  assert.equal(balance()[0], "35.00");
  await answer(own, "void");
  assert.equal(balance()[0], "30.00");

  use("review");
  open();
  const theirs = serverTally("50");
  const other = serverTally("20");
  known = [structuredClone(period)];
  await answer(theirs, "accept");
  await answer(other, "dispute");
  assert.deepEqual(balance(), ["-50.00", "-50.00", "0.00", 0, 0]);
});

test("a slow download does not hide a newer shared account", async () => {
  const session = auth.getWebSession()!;
  use("notify");
  open();
  const old = ledger;
  await give("100");
  download();
  await copies.keepLedgerCopy(session, ledger);
  // The ledger's own number does not move with shared accounts.
  assert.equal(old.server_seq, ledger.server_seq);
  await copies.keepLedgerCopy(session, old);
  const copy = await copies.readLedgerCopy(session, ledger as never);
  assert.equal(copy?.ledger.people[0].shared?.balances[0].recorded, "100.00");
});

test("a copy of the history never gives a changed seat its old rights", async () => {
  const session = auth.getWebSession()!;
  serverTally("50");
  open();
  await copies.refreshTabCopies(session, ledger);
  period = structuredClone(period);
  period.tab.access = { append: false, review: false, void: false, settle: false, manage: false };
  download("viewer");
  const [person] = ledger.people;
  assert.equal(await copies.readTabCopies(session, ledger, person), undefined);
  await copies.refreshTabCopies(session, ledger);
  const [copy] = (await copies.readTabCopies(session, ledger, person))!;
  assert.equal(copy.tab.access?.review, false);
});

test("an export calls unsent answers not sent", async () => {
  const { sharedHistoryCSV } = await import("../pages/workspace/shared-tallies-model");
  const { sharedTalliesCopy } = await import("../pages/workspace/shared-tallies-copy");
  const theirs = serverTally("50");
  const mine = serverTally("7", { created_by: "a", direction: "a_to_b" });
  const quiet = serverTally("9");
  open();
  offline();
  await answer(theirs, "accept");
  await answer(mine, "void");
  const added = await give("3");
  const items = outbox.outboxItems();
  const csv = sharedHistoryCSV(
    ledger.people[0],
    shared.withUnsentShared(known, items),
    [],
    sharedTalliesCopy.en,
    undefined,
    { label: "Not sent yet", server: shared.withSharedAnswers(known, items) },
  );
  const line = (id: string) => csv.split("\n").find((row) => row.includes(id))!;
  for (const id of [theirs, mine, added]) assert.match(line(id), /"Not sent yet"/);
  assert.doesNotMatch(line(quiet), /Not sent/);
  // No cancellation has a number yet.
  for (const { id } of items) assert.ok(!csv.includes(id));
});
