import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import type { SharedDueState } from "../tabs/api";
import * as recordingMode from "../tabs/recording-mode";
import type { TabEntryMeta, TabLink, TabSettlement } from "../tabs/types";
import type { Entry } from "../types";
import { compileUI } from "./ui-fixture";

type Due = typeof import("../tabs/due-reminder");
const link = {
  tab_id: "tab",
  vault_id: "vault",
  relationship_id: "contact",
  currency: "AFN",
  role: "a",
  recording_mode: "review",
  other_joined_at: 1,
  closed_at: null,
} as TabLink;
const tally = (overrides: Partial<TabEntryMeta> = {}) =>
  ({
    id: "saved",
    settled_at: null,
    deleted_at: null,
    tab: { tab_id: link.tab_id, by: "me", kind: "entry", status: "pending", ...overrides },
  }) as Entry;

function checkFirstTally({ firstSharedTally, savedSharedTally }: Due) {
  const select = (entry: Entry, tab: TabLink = link, previous: Entry[] = []) =>
    firstSharedTally("saved", [entry], [{ tab, priorPeriods: [{ entries: previous }] }]);
  assert.equal(select(tally()), link);
  assert.equal(select(tally({ status: "recorded" })), link);
  for (const entry of [
    { ...tally(), id: "different" },
    { ...tally(), tab: undefined },
    { ...tally(), settled_at: 1 },
    { ...tally(), deleted_at: 1 },
    { ...tally(), transfer_id: "transfer" },
    { ...tally(), hawala_id: "hawala" },
    { ...tally(), bill_balance: 1 },
    tally({ by: "them" }),
    tally({ kind: "opening" }),
    tally({ kind: "void" }),
    tally({ voided: true }),
    tally({ removal_state: "pending" }),
    tally({ status: "disputed" }),
  ])
    assert.equal(select(entry), null);
  for (const patch of [
    { tab_id: "different" },
    { closed_at: 1 },
    { other_joined_at: null },
    { unjoined_invitation: 1 },
    { recording_mode_known: 0 },
    { recording_mode: "notify_one_way", role: "b" },
  ] as const)
    assert.equal(select(tally(), { ...link, ...patch }), null);
  const previous = { ...tally({ tab_id: "other", by: "them" }), id: "earlier", currency: "USD" };
  assert.equal(select(tally(), link, [previous]), null, "archived chapters count");
  const periods = [{ tab: link, priorPeriods: [] }];
  assert.equal(
    firstSharedTally("saved", [tally(), previous], periods),
    null,
    "all currencies count",
  );
  const opening = { ...tally({ kind: "opening" }), id: "opening" };
  assert.equal(firstSharedTally("saved", [opening, tally()], periods), link);

  const settlement = { through_seq: 10, settled_at_ms: 100 } as TabSettlement;
  const cleared = [{ tab: link, priorPeriods: [], sharedSettlements: [settlement] }];
  const old = { ...tally({ seq: 10, status: "accepted" }), id: "closed", created_at: 30 };
  const fresh = { ...tally({ seq: 11 }), created_at: 2 };
  assert.equal(
    savedSharedTally("saved", [old, fresh], periods),
    link,
    "a remote clear can still sync",
  );
  assert.equal(firstSharedTally("saved", [old, fresh], periods), null, "no confirmed cut yet");
  assert.equal(firstSharedTally("saved", [old, fresh, previous], cleared), link, "backdated save");
  assert.equal(firstSharedTally("saved", [tally({ seq: 10 })], cleared), null, "on the cut");
  const pending = tally({ seq: -1, local_pending: true });
  assert.equal(firstSharedTally("saved", [old, pending], cleared), link, "optimistic save");
  const later = { ...tally({ seq: 12 }), id: "later" };
  assert.equal(firstSharedTally("saved", [old, later, fresh], cleared), link, "later save");
  const second = tally({ seq: 12 });
  const earlier = { ...tally({ seq: 11, by: "them" }), id: "earlier" };
  assert.equal(
    firstSharedTally("saved", [old, earlier, second], cleared),
    null,
    "pending earlier tally",
  );
  assert.equal(
    firstSharedTally(
      "saved",
      [old, { ...earlier, tab: { ...earlier.tab!, status: "disputed" } }, second],
      cleared,
    ),
    link,
    "rejected earlier tally",
  );
  assert.equal(
    firstSharedTally(
      "saved",
      [old, { ...earlier, tab: { ...earlier.tab!, voided: true } }, second],
      cleared,
    ),
    link,
    "voided earlier tally",
  );
  const foreignClear = [
    {
      tab: link,
      financialTab: { ...link, tab_id: "old-tab" },
      priorPeriods: [],
      sharedSettlements: [settlement],
      sharedSettlementsByTab: new Map([["old-tab", [settlement]]]),
    },
  ];
  assert.equal(firstSharedTally("saved", [old, fresh], foreignClear), null, "another tab's cut");
  const matchingClear = [
    {
      ...foreignClear[0],
      sharedSettlementsByTab: new Map([[link.tab_id, [settlement]]]),
    },
  ];
  assert.equal(firstSharedTally("saved", [old, fresh], matchingClear), link, "own tab's cut");
}

async function main() {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE app_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  let now = 1_800_000_000_000;
  let account: string | null = "account";
  let active = true;
  const current = () => active;
  const calls: unknown[][] = [];
  const eligible = {
    can_set: true,
    can_cancel: false,
    reminder: null,
    suggested_entry_id: "saved",
  };
  let state: SharedDueState = eligible;
  let onSend = () => {};
  class SessionChangedError extends Error {}
  const due: Due = compileUI(
    "../tabs/due-reminder",
    {
      "./recording-mode": recordingMode,
      "../auth": {
        SessionChangedError,
        captureCurrentSession: async () => ({ accountId: account, jwt: account && "jwt" }),
        applyForCurrentSession: async (session: { accountId: string }, work: () => unknown) => {
          if (session.accountId !== account) throw new SessionChangedError();
          return work();
        },
      },
      "./api": {
        tabDueReminder: async (...args: unknown[]) => {
          calls.push(args);
          onSend();
          return state;
        },
      },
      "../db-tx": {
        getSessionAccountIdSync: () => account,
        getDb: async () => ({
          runAsync: async (sql: string, ...args: (string | number)[]) =>
            db.prepare(sql).run(...args),
        }),
      },
    },
    { Date: { now: () => now } },
  );
  const claim = (target = link, entryId = "saved") => due.claimSharedDueOffer(target, entryId, current);
  try {
    checkFirstTally(due);
    const change = { entry_id: "saved", due_at_ms: now + 60_000, expected_due_at_ms: null };
    account = null;
    assert.equal(await claim(), false);
    await assert.rejects(due.sharedDueRequest(link, current, change), SessionChangedError);
    account = "account";
    active = false;
    await assert.rejects(due.sharedDueRequest(link, current, change), SessionChangedError);
    assert.equal(calls.length, 0);
    active = true;
    assert.equal(await due.sharedDueRequest(link, current, change), state);
    assert.deepEqual(calls[0], ["jwt", link, change]);
    const cancel = { cancel: true, expected_due_at_ms: change.due_at_ms } as const;
    await due.sharedDueRequest(link, current, cancel);
    assert.deepEqual(calls[1], ["jwt", link, cancel]);
    onSend = () => {
      active = false;
    };
    await assert.rejects(due.sharedDueRequest(link, current), SessionChangedError);
    active = true;
    onSend = () => {
      account = "other";
    };
    await assert.rejects(due.sharedDueRequest(link, current), SessionChangedError);
    account = "account";
    onSend = () => {};

    for (const unavailable of [
      { ...eligible, can_set: false },
      { ...eligible, suggested_entry_id: "different" },
      { ...eligible, offer_entry_id: "different", offer_chapter_seq: 2 },
      { ...eligible, offer_entry_id: null, offer_chapter_seq: 2 },
      { ...eligible, reminder: { entry_id: "saved", due_at_ms: now + 1 } },
    ]) {
      state = unavailable;
      assert.equal(await claim(), false);
    }
    assert.equal(db.prepare("SELECT * FROM app_meta").all().length, 0);
    state = eligible;
    const results = await Promise.all([claim(), claim()]);
    assert.equal(results.filter(Boolean).length, 1, "two screens can claim one offer");
    const rows = db.prepare("SELECT key, value FROM app_meta").all();
    assert.equal(rows.length, 2);
    assert.ok(rows.every((row) => row.value === String(now)));
    state = { ...eligible, suggested_entry_id: "later", offer_entry_id: "saved", offer_chapter_seq: 2 };
    assert.equal(await claim(), true, "an explicit clearing opens a new chapter the same day");
    assert.equal(await claim(), false, "the chapter can be claimed only once");
    state = { ...state, offer_entry_id: "replacement" };
    assert.equal(await claim(link, "replacement"), false, "a new entry in a claimed chapter stays quiet");
    assert.equal(await claim({ ...link, tab_id: "another-currency" }, "replacement"), true);
    state = { ...state, offer_chapter_seq: 9 };
    assert.equal(await claim(link, "replacement"), true, "a second clearing opens a new chapter");
    state = { ...state, offer_chapter_seq: 2 };
    assert.equal(await claim(link, "replacement"), false, "a slower response cannot reopen an older chapter");
    state = eligible;
    const another = { ...link, relationship_id: "other-contact", tab_id: "other-tab" };
    now += 86_400_000 - 1;
    assert.equal(await claim(another), false, "the cooldown crosses contacts");
    now++;
    assert.equal(await claim({ ...link, tab_id: "relinked", currency: "USD" }), false);
    assert.equal(await claim(another), true, "a skipped offer did not reset the cooldown");
    account = "other";
    assert.equal(await claim(), true, "the cooldown and contact claim are account specific");
    console.log("Shared due reminders passed chapter, session and SQLite offer checks.");
  } finally {
    db.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
