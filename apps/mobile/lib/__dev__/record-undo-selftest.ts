// From the question to Undo: what is asked, what is deleted, how long Undo is
// offered, and what the next page already knows. The data layer is played here;
// its own rules are in deletion-undo-selftest and entry-corrections-selftest.
import assert from "node:assert/strict";
import type { Deletion } from "../deletions";
import type { TabLink } from "../tabs/types";
import type { Entry, PersonWithBalance } from "../types";
import {
  NO_FACTS,
  deleteQuestion,
  requestDeleteQuestion,
  type RecordQuestion,
} from "../record-view";
import { editWords, plain } from "./edit-words-fixture";
import { compileUI, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

let now = 1_000_000;
let vault = "v1";
let account: string | null = "a1";
const clock = { now: () => now };
const words = editWords("en");
const entry = (id: string, change: Partial<Entry> = {}): Entry => ({
  id,
  relationship_id: "r1",
  type: "debt",
  amount_afn: 5000,
  currency: "AFN",
  note: null,
  created_at: 1,
  updated_at: 1,
  deleted_at: null,
  proposed_by_user_id: null,
  accepted_at: null,
  disputed_at: null,
  disputed_reason: null,
  settled_at: null,
  ...change,
});

async function undoing() {
  type Status = { status: "open"; until: number } | { status: "final" | "undone" };
  const token = (groupId: string) => ({ groupId, vaultId: "v1", accountId: "a1", installId: "i1" });
  let status: Status = { status: "open", until: 0 };
  let answer: { ok: boolean; reason?: string } = { ok: true };
  let undone: string[] = [];
  const listeners = new Set<() => void>();
  const deleted: string[][] = [];
  let results: unknown[] = [];
  const said: { text: string; kind: string; action?: any; retracted: boolean }[] = [];
  const spoken: string[] = [];
  const timers = new Map<number, { run: () => void; at: number }>();
  let timerId = 0;
  const hooks = uiHooks();
  const say = (text: string, kind: string, action?: unknown) => {
    const message = { text, kind, action, retracted: false };
    said.push(message);
    return () => void (message.retracted = true);
  };
  const deletions: typeof import("../deletions") = compileUI(
    "../deletions",
    {
      react: hooks.react,
      "react-native": {
        AccessibilityInfo: { announceForAccessibility: (text: string) => spoken.push(text) },
      },
      "../components/Toast": { queuePendingToast: say, showToast: say },
      "./deletion-undo": {
        read: async () => status,
        subscribe: (listener: () => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        undo: async (one: { groupId: string }) => {
          undone.push(one.groupId);
          return answer;
        },
      },
      "./edit-text": words,
      "./entry-corrections": {
        deleteEntriesWithUndo: async (ids: string[], seen: object) => {
          assert.deepEqual(
            seen,
            Object.fromEntries(
              ids.map((id) => [
                id,
                { updated_at: 1, current_event_id: undefined, field_hlcs: undefined },
              ]),
            ),
            "the version that was on the screen goes along",
          );
          deleted.push(ids);
          return results;
        },
      },
    },
    {
      Date: clock,
      setTimeout: (run: () => void, delay: number) => {
        timers.set(++timerId, { run, at: now + delay });
        return timerId;
      },
      clearTimeout: (id: number) => timers.delete(id),
    },
  );
  const pass = async (ms: number) => {
    now += ms;
    for (const [id, timer] of [...timers])
      if (timer.at <= now) {
        timers.delete(id);
        timer.run();
      }
    await settleUI();
  };
  const change = async (next: Status) => {
    status = next;
    listeners.forEach((run) => run());
    await settleUI();
  };
  const ok = (id: string, pending = false) => ({
    ok: true,
    token: { ...token("g1"), entryId: id, deletionEventId: `d-${id}` },
    undoUntil: now + 15_000,
    pending,
  });

  // Several tallies are one deletion with one Undo.
  const pair = [entry("e1"), entry("e2")];
  results = [ok("e1"), ok("e2")];
  const two = await deletions.deleteTallies(pair, "p1");
  assert.ok(two.ok && !two.pending);
  assert.deepEqual(deleted, [["e1", "e2"]]);
  assert.deepEqual(two.deletion, {
    token: token("g1"),
    until: now + 15_000,
    personId: "p1",
    entries: pair,
  });
  // Left and opened again in time, the page finds it. Another kaata does not.
  assert.deepEqual(deletions.openDeletions("v1", "p1"), [two.deletion]);
  assert.deepEqual(deletions.openDeletions("v1"), [two.deletion]);
  assert.deepEqual(deletions.openDeletions("v1", "p2"), []);
  assert.deepEqual(deletions.openDeletions("v2", "p1"), []);

  // A credit limit is asked first: nothing is struck through before the answer.
  results = [ok("e3", true)];
  const waiting = await deletions.deleteTallies([entry("e3")], "p3");
  assert.ok(waiting.ok && waiting.pending);
  assert.deepEqual(deletions.openDeletions("v1", "p3"), []);
  // One refusal: nothing was deleted, and the reason reaches the screen.
  results = [ok("e1"), { ok: false, reason: "settled" }];
  assert.deepEqual(await deletions.deleteTallies(pair, "p1"), { ok: false, reason: "settled" });

  // The struck row: Undo is there on the first frame and goes at the data's time.
  const draw = (deletion: Deletion | null) => {
    let step: string | null = null;
    hooks.render(() => {
      step = deletions.useDeletion(deletion);
      return jsx("Row", {});
    });
    return step;
  };
  const held: Deletion = { ...two.deletion, until: now + 15_000 };
  status = { status: "open", until: held.until };
  assert.equal(draw(held), "open");
  await pass(14_999);
  assert.equal(draw(held), "open");
  status = { status: "final" };
  await pass(1);
  assert.equal(draw(held), "final");
  assert.equal(draw({ ...held }), "final", "a new object for the same deletion changes nothing");
  // Another one in the same row, ended early by the data, for example by a backup.
  const next: Deletion = { ...held, token: token("g2"), until: now + 15_000 };
  status = { status: "open", until: next.until };
  assert.equal(draw(next), "open", "never the answer of the one before");
  await settleUI();
  await change({ status: "final" });
  assert.equal(draw(next), "final");
  assert.equal(draw(null), null);
  assert.equal(listeners.size, 0);
  assert.equal(timers.size, 0);

  // Undo on the row: it shows itself, so it is only read out.
  assert.equal(await deletions.bringBack(two.deletion), true);
  assert.deepEqual([undone, spoken, said.length], [["g1"], [words.editText("restored")], 0]);
  assert.deepEqual(deletions.openDeletions("v1", "p1"), []);
  answer = { ok: false, reason: "too_late" };
  let again = 0;
  assert.equal(await deletions.bringBack(two.deletion, () => again++), false);
  assert.deepEqual([said[0].text, said[0].kind], [words.editText("restoreFailed"), "error"]);
  assert.equal(said[0].action.label, "Record again");
  said[0].action.run();
  assert.equal(again, 1);

  // The message, for what is not on the screen any more.
  answer = { ok: true };
  undone = [];
  said.length = 0;
  const bill = { token: token("g3"), until: now + 15_000 };
  status = { status: "open", until: bill.until };
  deletions.sayDeleted({ text: "Bill 24 deleted", undo: deletions.undoable(bill) });
  const { label, until, close, run } = said[0].action;
  assert.deepEqual([label, until, close], ["Undo", bill.until, "Close"]);
  assert.equal(listeners.size, 1);
  run();
  run();
  await settleUI();
  assert.deepEqual(undone, ["g3"], "two quick taps undo once");
  assert.equal(said[1].text, words.editText("restored"));
  assert.equal(listeners.size, 0);
  // Ended early: the message that offers Undo goes, nothing false stays.
  deletions.sayDeleted({ text: "Bill 25 deleted", undo: deletions.undoable(bill) });
  await change({ status: "final" });
  assert.equal(said[2].retracted, true);
  assert.equal(listeners.size, 0);
  // At its own time it leaves by itself, and stays for a screen reader.
  status = { status: "open", until: bill.until };
  deletions.sayDeleted({ text: "Bill 26 deleted", undo: deletions.undoable(bill) });
  now = bill.until;
  await change({ status: "final" });
  assert.equal(said[3].retracted, false);
  assert.equal(listeners.size, 0);
  // Without Undo: Record again, or nothing at all.
  deletions.sayDeleted({ text: "Gone", again: () => again++ });
  assert.deepEqual([said[4].text, said[4].action.label], ["Gone", "Record again"]);
  deletions.sayDeleted({ text: "Gone" });
  assert.equal(said[5].action, undefined);
  hooks.unmount();
}

// ─── A shared tally that may be deleted without asking ──────────────────────
async function shared() {
  const calls: unknown[][] = [];
  let status = "done";
  let failure: unknown = null;
  const { deleteSharedTally }: typeof import("../shared-deletion") = compileUI(
    "../shared-deletion",
    {
      "./tabs/link": {
        removeTallyDirect: async (...args: unknown[]) => {
          calls.push(["remove", ...args.slice(1)]);
          if (failure) throw failure;
          return { requestId: "q1", status };
        },
      },
    },
  );
  const link = { closed_at: null } as TabLink;
  const mine = (tab: object) => entry("e1", { tab: { by: "me", kind: "entry", ...tab } as any });
  const sent = mine({ status: "pending", seq: 4, rev: 7 });
  assert.equal(await deleteSharedTally(link, sent), "done");
  await deleteSharedTally(link, mine({ status: "pending", seq: 0, rev: 0, local_pending: true }));
  await deleteSharedTally({ ...link, closed_at: 1 }, sent);
  await deleteSharedTally(link, mine({ status: "recorded", seq: 4, rev: 8 }));
  assert.deepEqual(calls, [
    ["remove", "e1", 7],
    ["remove", "e1", 0],
    ["remove", "e1", 7],
    ["remove", "e1", 8],
  ]);
  status = "waiting";
  assert.equal(await deleteSharedTally(link, sent), "waiting", "saved, and it still counts");
  failure = Object.assign(new Error("settled"), { code: "settled_record" });
  await assert.rejects(deleteSharedTally(link, sent), { code: "settled_record" });
}

// ─── The question ───────────────────────────────────────────────────────────
function asking() {
  const hooks = uiHooks();
  const { RecordQuestion } = compileUI("../../components/RecordQuestion", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "../lib/edit-text": words,
    "./ConfirmDialog": { ConfirmDialog: "ConfirmDialog" },
  });
  const answers: RecordQuestion[] = [];
  let kept = 0;
  const draw = (question: RecordQuestion | null) =>
    hooks.render(() =>
      RecordQuestion({
        question,
        onKeep: () => kept++,
        onConfirm: (one: RecordQuestion) => answers.push(one),
      }),
    );
  assert.equal(draw(null), null);
  const question = deleteQuestion(entry("e1"), { ...NO_FACTS, photos: 0 }, { name: "Karim" }, null);
  const open = draw(question).props;
  assert.equal(open.visible, true);
  assert.equal(plain(open.title), "Delete “I gave 5,000 AFN”?");
  assert.deepEqual(
    [open.confirmLabel, open.cancelLabel, open.destructive, open.guarded],
    ["Delete", "Keep it", true, true],
  );
  open.onConfirm();
  open.onConfirm();
  assert.deepEqual(answers, [question], "two quick taps answer once");
  assert.equal(answers[0].undo, true, "what was read is what is done");
  const closing = draw(null).props;
  assert.deepEqual(
    [closing.visible, closing.title],
    [false, open.title],
    "it closes with its words",
  );
  closing.onConfirm();
  assert.equal(answers.length, 1, "and takes no answer any more");
  const request = requestDeleteQuestion(entry("e2"), { name: "Karim" }, null);
  const second = draw(request).props;
  assert.deepEqual([second.visible, second.destructive], [true, false]);
  second.onCancel();
  assert.equal(kept, 1);

  // Its red button waits a moment, and so does one that only sends something.
  for (const look of [{ destructive: true }, { guarded: true }, {}]) {
    const dialog = uiHooks();
    const { ConfirmDialog } = compileUI(
      "../../components/ConfirmDialog",
      {
        react: dialog.react,
        "react/jsx-runtime": { jsx, jsxs: jsx },
        "react-native": {
          Animated: { View: "AnimatedView" },
          Platform: { select: () => ({}) },
          Pressable: "Pressable",
          StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
          Text: "Text",
          View: "View",
        },
        "./ProtectedModal": { ProtectedModal: "Modal" },
        "./SheetBackdrop": { SheetBackdrop: "SheetBackdrop" },
        "../lib/use-overlay-animation": {
          useOverlayAnimation: (visible: boolean) => ({
            rendered: visible,
            opacity: 1,
            position: 1,
          }),
        },
        "../lib/colors": require("../colors"),
        "../lib/direction": {
          rowDir: () => ({}),
          textDir: () => ({}),
          trackingSafe: () => ({}),
          useIsRTL: () => false,
        },
        "../lib/fonts": { fonts: {} },
        "../lib/i18n": { t: (key: string) => key },
        "../lib/tokens": { radius: {}, TOUCH_MIN: 44, typography: {} },
      },
      { Date: clock },
    );
    let confirmed = 0;
    const tree = dialog.render(() =>
      ConfirmDialog({
        visible: true,
        title: "?",
        ...look,
        onConfirm: () => confirmed++,
        onCancel: () => {},
      }),
    );
    const confirm = nodes(tree)
      .filter((node) => node.type === "Pressable")
      .at(-1)!;
    const press = () => {
      confirm.props.onPressIn?.();
      confirm.props.onPress();
    };
    now += 200;
    press();
    const waits = Object.keys(look).length > 0;
    assert.equal(confirmed, waits ? 0 : 1);
    now += 200;
    press();
    assert.equal(confirmed, waits ? 1 : 2);
  }
}

// ─── What the next page already knows ───────────────────────────────────────
async function firstFrames() {
  const first: typeof import("../first-frame") = compileUI(
    "../first-frame",
    { "./db-tx": { getAccountIdSync: () => account, getActiveVaultIdSyncMaybe: () => vault } },
    { Date: clock },
  );
  const karim = { id: "p1", display_name: "Karim" } as unknown as PersonWithBalance;
  const row = entry("e1");
  assert.equal(first.firstPerson("p1"), null);
  first.rememberPerson(karim);
  assert.equal(first.firstPerson("p2"), null, "only for the one that was tapped");
  assert.equal(first.firstPerson("p1"), karim);
  now += 100;
  assert.equal(first.firstPerson("p1"), karim, "React may draw a new page twice");
  now += 500;
  assert.equal(first.firstPerson("p1"), null, "and the next visit reads for itself");
  first.rememberTally(row, NO_FACTS, karim);
  now += 5_001;
  assert.equal(first.firstTally("e1"), null, "an old row is no answer");
  for (const leave of [() => (vault = "v2"), () => (account = "a2"), first.forgetFirstFrames]) {
    first.rememberTally(row, NO_FACTS, karim);
    first.rememberPerson(karim);
    assert.deepEqual(first.firstTally("e1"), { entry: row, facts: NO_FACTS, person: karim });
    leave();
    assert.equal(first.firstTally("e1"), null, "never in another kaata or account");
    assert.equal(first.firstPerson("p1"), null);
  }

  const recent: typeof import("../recent-entry") = compileUI("../recent-entry", {});
  recent.noteSavedEntry("p1", "e9");
  assert.equal(recent.peekSavedEntry("p2"), null);
  assert.equal(recent.peekSavedEntry("p1"), "e9");
  assert.equal(recent.peekSavedEntry("p1"), "e9", "a load that was overtaken leaves it");
  assert.equal(recent.takeSavedEntry("p2"), null);
  assert.equal(recent.takeSavedEntry("p1"), "e9");
  assert.deepEqual([recent.peekSavedEntry("p1"), recent.takeSavedEntry("p1")], [null, null]);
  const scope = { accountId: "a1", vaultId: "v1" };
  let reads = 0;
  const stop = recent.onCustomerSaved("p1", scope, async () => {
    reads++;
    throw new Error("failed local read");
  });
  await recent.noteSavedEntry("p1", "e10", scope);
  assert.equal(reads, 1);
  assert.equal(recent.takeSavedEntry("p1", { ...scope, accountId: "a2" }), null);
  assert.equal(recent.takeSavedEntry("p1", scope), "e10", "failed reload cannot undo a save");
  stop();
  await recent.noteSavedEntry("p1", "e11", scope);
  assert.equal(reads, 1, "closed pages are released");
}

void (async () => {
  await undoing();
  await shared();
  asking();
  await firstFrames();
  console.log("record-undo: question, deletion, Undo on the row and in a message, first frames ok");
})();
