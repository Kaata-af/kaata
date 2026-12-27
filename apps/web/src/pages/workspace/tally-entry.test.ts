import assert from "node:assert/strict";
import { test } from "node:test";
import { transferUndoEntryId } from "../../../../mobile/lib/entry-correction-ids";
import {
  NO_FACTS,
  recordView,
  transferUndoId,
  type EntryFacts,
  type RecordEntry,
} from "../../lib/mobile-domain";
import type { WebLedger, WebPerson } from "../../lib/web-ledger";
import type { WebTab, WebTabEntry } from "../../lib/web-tabs";
import {
  privateFacts,
  privateRecord,
  settledOn,
  sharedFacts,
  sharedRecord,
  tallyPlaces,
  type TallyPlace,
} from "./tally-entry";
import {
  access,
  book,
  correction,
  customer,
  DAY,
  EARLIER,
  privateRow,
  sharedRow,
  sharedTab,
} from "./tally-fixture";

const TRANSFER = "7b0c0f2e-1d5b-4a35-9c5f-1a2b3c4d5e6f";
const placesOf = (ledger: WebLedger, person: WebPerson = ledger.people[0], more = {}) =>
  tallyPlaces({ ledger, person, owner: "Matee", writable: true, books: true, ...more });
/** [state, start, end, reasons...] */
const says = (
  entry: RecordEntry,
  { account, rights }: TallyPlace,
  facts: EntryFacts = NO_FACTS,
  settled: number | null = null,
) => {
  const view = recordView(entry, facts, rights, settled, account);
  return [
    view.state,
    view.start?.action ?? null,
    view.end?.action ?? null,
    ...view.reasons.map((reason) => reason.key),
  ];
};
const shared = (
  row: Partial<WebTabEntry>,
  tab: WebTab = sharedTab(),
  { unsent = false, facts = NO_FACTS, settled = null as number | null } = {},
) => says(sharedRecord(tab, sharedRow(row), unsent), placesOf(book()).shared(tab), facts, settled);

test("a tally is the same object again, so that its row is not drawn anew", () => {
  const entry = privateRow();
  assert.equal(privateRecord(entry), privateRecord(entry));
  assert.notEqual(privateRecord(entry), privateRecord({ ...entry }));
  const [tab, row] = [sharedTab(), sharedRow()];
  assert.equal(sharedRecord(tab, row, false), sharedRecord(tab, row, false));
  assert.notEqual(sharedRecord(tab, row, false), sharedRecord(tab, row, true));
  const places = placesOf(book());
  assert.equal(places.shared(tab), places.shared(tab));
  assert.equal(places.private(entry), places.private(privateRow({ id: "e2" })));
});

test("private tallies: what is known about them decides, and the server is never offered more", () => {
  const place = (entry: Partial<Parameters<typeof privateRow>[0]>, ledger = book()) =>
    says(
      privateRecord(privateRow(entry)),
      placesOf(ledger).private(privateRow(entry)),
      NO_FACTS,
      entry?.settled_at ?? null,
    );
  assert.deepEqual(place({}), ["private", "edit", "delete"]);
  assert.deepEqual(place({ settled_at: EARLIER, read_only: true }), [
    "settled",
    "recordCorrection",
    null,
    "whySettled",
  ]);
  assert.deepEqual(place({ bill_balance: true, read_only: true }), ["bill", "openBill", null]);
  assert.deepEqual(place({ hawala_id: "h1", read_only: true }), ["hawala", "openHawala", null]);
  // Something this version does not know keeps it from being changed.
  assert.deepEqual(place({ read_only: true }), ["private", "recordCorrection", null, "whyAdd"]);
  const old = privateRow({ read_only: true });
  assert.deepEqual(
    says(privateRecord(old), placesOf(book({ shared_private_entries: [old] })).private(old)),
    ["beforeSharing", "recordCorrection", null, "whyPreLink"],
  );
  const gone = customer({ archived_at: EARLIER, read_only: true });
  assert.deepEqual(
    says(
      privateRecord(old),
      placesOf(book({ people: [gone] }), gone, { writable: false }).private(old),
    ),
    ["removed", "bringBack", null, "whyRemoved"],
  );
});

test("private tallies: a clerk adds, a viewer looks", () => {
  const entry = privateRow();
  const as = (role: WebLedger["role"]) =>
    says(privateRecord(entry), placesOf(book({ role })).private(entry));
  assert.deepEqual(as("editor"), ["private", "edit", "delete"]);
  assert.deepEqual(as("clerk"), ["private", "recordCorrection", null, "whyAdd"]);
  assert.deepEqual(as("viewer"), ["private", null, null, "whyView"]);
});

test("a shared tally that needs an answer", () => {
  assert.deepEqual(shared({}), ["accepted", "askCorrect", "askDelete"]);
  assert.deepEqual(shared({ status: "pending" }), [
    "pendingMine",
    "edit",
    "delete",
    "whyPendingMine",
  ]);
  assert.deepEqual(shared({ status: "pending", created_by: "b" }), [
    "pendingTheirs",
    "reject",
    "accept",
    "whyPendingTheirs",
  ]);
  assert.deepEqual(shared({ status: "disputed" }), [
    "rejectedMine",
    "recordAgain",
    null,
    "rejectedThem",
  ]);
  assert.deepEqual(shared({ status: "disputed", created_by: "b" }), [
    "rejectedTheirs",
    null,
    null,
    "rejectedMe",
  ]);
  assert.deepEqual(shared({ proposal: correction("a") }), [
    "fixMine",
    null,
    "takeBack",
    "fixOutWait",
  ]);
  assert.deepEqual(shared({ proposal: correction("b") }), ["fixTheirs", "keepOld", "useNew"]);
  assert.deepEqual(
    shared({}, sharedTab(), {
      facts: { ...NO_FACTS, stock: [{ name: "rice", qty_milli: 2000, unit: "bag" }] },
    }),
    ["acceptedStock", null, "askDelete", "whyStockMine"],
  );
});

test("a shared account without answers, and one that only one side writes", () => {
  const notify = sharedTab("notify");
  assert.deepEqual(shared({ status: "recorded" }, notify), ["recordedMine", "edit", "delete"]);
  assert.deepEqual(shared({ status: "recorded", created_by: "b" }, notify), [
    "recordedTheirs",
    "recordCorrection",
    null,
    "whyRecordedTheirs",
  ]);
  const theirs = sharedTab("notify_one_way", { you: "b" });
  assert.deepEqual(shared({ status: "recorded" }, theirs), ["readOnly", null, null, "whyReadOnly"]);
});

test("a shared account that ended or was settled, and somebody who may not change", () => {
  const ended = sharedTab("review", { closed_at_ms: EARLIER });
  assert.deepEqual(shared({}, ended), ["ended", "recordCorrection", null, "whyClosed"]);
  assert.deepEqual(shared({}, sharedTab(), { settled: EARLIER }), [
    "settled",
    "recordCorrection",
    null,
    "whySettled",
  ]);
  const looks = sharedTab("review", {
    access: { ...access, amend: false, review: false, void: false },
  });
  const [, start, end] = shared({}, looks);
  assert.deepEqual([start, end], ["recordCorrection", null]);
});

test("a tally that has not left this browser can be changed and deleted, also while it leaves", () => {
  const row = { status: "pending", rev: 0, seq: 9 } as const;
  const own = ["sending", "edit", "delete", "whySending"];
  assert.deepEqual(shared(row, sharedTab(), { unsent: true }), own);
  // Its buttons don't leave for the second that it is on its way.
  assert.deepEqual(shared({ ...row, dispatch_pending: true }, sharedTab(), { unsent: true }), own);
  const looks = sharedTab("review", { access: { ...access, amend: false, void: false } });
  assert.deepEqual(shared(row, looks, { unsent: true }).slice(1, 3), ["recordCorrection", null]);
});

test("without an answer in an account that has ended it can only be taken away", () => {
  const ended = sharedTab("review", { closed_at_ms: DAY });
  assert.deepEqual(shared({ status: "pending" }, ended).slice(0, 3), [
    "pendingMine",
    null,
    "delete",
  ]);
  assert.deepEqual(shared({ status: "accepted" }, ended).slice(0, 3), [
    "ended",
    "recordCorrection",
    null,
  ]);
});

test("the first amount stays as long as nobody has accepted the invitation", () => {
  const opening = { kind: "opening", status: "pending" } as const;
  const waiting = sharedTab("review", { unjoined_invitation: true });
  assert.equal(shared(opening, waiting)[2], null);
  assert.equal(shared(opening, sharedTab())[2], "delete");
});

test("a change that did not get through stands on the tally until it is closed", () => {
  const tab = sharedTab("notify");
  const row = sharedRow({ status: "recorded" });
  const facts = sharedFacts(
    { tab, entries: [row] },
    {
      refused: () => ({
        refused: "credit_limit_exceeded",
        refusedDirect: "replace",
        refusedId: "work",
      }),
    },
  ).get(row.id)!;
  const view = recordView(
    sharedRecord(tab, row, false),
    facts,
    placesOf(book()).shared(tab).rights,
    null,
    placesOf(book()).shared(tab).account,
  );
  assert.deepEqual(
    view.reasons.map((reason) => reason.key),
    ["changeNotSent", "overLimit"],
  );
  assert.deepEqual(view.close, { action: "close", target: "work" });
});

test("the side is mine, whoever wrote it", () => {
  const typeOf = (you: "a" | "b", direction: "a_to_b" | "b_to_a") =>
    sharedRecord(sharedTab("review", { you }), sharedRow({ direction }), false).type;
  assert.deepEqual(
    [typeOf("a", "a_to_b"), typeOf("a", "b_to_a"), typeOf("b", "a_to_b"), typeOf("b", "b_to_a")],
    ["debt", "payment", "payment", "debt"],
  );
});

test("the day of the settlement that covers it", () => {
  const at = (through_seq: number, settled_at_ms: number) =>
    ({ through_seq, settled_at_ms }) as never;
  assert.equal(settledOn([at(9, 300), at(5, 200), at(2, 100)], sharedRow({ seq: 4 })), 200);
  assert.equal(settledOn([at(2, 100)], sharedRow({ seq: 4 })), null);
  assert.equal(settledOn([at(9, 100)], sharedRow({ seq: 9, rev: 0 })), null);
  assert.equal(settledOn(undefined, sharedRow()), null);
});

test("a correction points to the tally before it, and the old one to the new one", () => {
  const tab = sharedTab();
  const old = sharedRow({ id: "old", voided_by_entry_id: "v1", replaced_by_entry_id: "new" });
  const next = sharedRow({ id: "new", amount: "500", replaces_entry_id: "old" });
  const facts = sharedFacts({ tab, entries: [old, next] });
  assert.deepEqual(facts.get("old")!.newer, {
    id: "new",
    minor: 50000,
    currency: "AFN",
    date: DAY,
  });
  assert.equal(facts.get("new")!.older!.minor, 500000);
  const place = placesOf(book()).shared(tab);
  assert.deepEqual(says(sharedRecord(tab, old, false), place, facts.get("old")), [
    "replaced",
    "showNew",
    null,
    "replaced",
  ]);
  assert.deepEqual(says(sharedRecord(tab, next, false), place, facts.get("new")), [
    "accepted",
    "askCorrect",
    "askDelete",
    "corrected",
  ]);
});

test("a transfer knows its other side and whether it was undone", () => {
  const farid = customer({ relationship_id: "farid", user_id: "farid-user", name: "Farid Noori" });
  const undoId = transferUndoId(TRANSFER)!;
  const out = privateRow({
    id: "out",
    transfer_id: TRANSFER,
    transfer_side: "from",
    type: "debt",
    read_only: true,
  });
  const into = privateRow({
    id: "in",
    relationship_id: "farid",
    transfer_id: TRANSFER,
    transfer_side: "to",
    type: "payment",
    read_only: true,
  });
  const people = [customer(), farid];
  const standing = book({ people, entries: [out, into] });
  const facts = privateFacts(standing, [out]).get("out")!;
  assert.deepEqual(facts.peer, {
    minor: 500000,
    currency: "AFN",
    personId: "farid",
    name: "Farid Noori",
    same: false,
  });
  assert.notEqual(facts.undo, null);

  const back = privateRow({
    ...into,
    id: transferUndoEntryId(undoId, "from"),
    transfer_id: undoId,
    transfer_side: "from",
    created_at: DAY + 1,
  });
  const home = privateRow({
    ...out,
    id: transferUndoEntryId(undoId, "to"),
    transfer_id: undoId,
    transfer_side: "to",
    created_at: DAY + 1,
  });
  const undone = book({ people, entries: [out, into, back, home] });
  const both = privateFacts(undone, [out, home]);
  assert.deepEqual(both.get("out")!.undo, { step: "undone", at: DAY + 1 });
  assert.deepEqual(both.get(home.id)!.undo, { step: "open", at: DAY });
  const place = placesOf(undone).private(out);
  assert.deepEqual(says(privateRecord(out), place, both.get("out")), [
    "undone",
    "recordAgain",
    null,
    "undone",
  ]);
  assert.deepEqual(says(privateRecord(home), place, both.get(home.id)), [
    "undoes",
    "openPerson",
    null,
    "isUndo",
  ]);
});

test("four hundred tallies are ready at once", () => {
  const ledger = book({
    entries: Array.from({ length: 400 }, (_, index) =>
      privateRow({ id: `e${index}`, created_at: DAY - index }),
    ),
  });
  const { entries } = ledger;
  const began = performance.now();
  const facts = privateFacts(ledger, entries);
  const places = placesOf(ledger);
  for (const entry of entries) {
    const { account, rights } = places.private(entry);
    recordView(privateRecord(entry), facts.get(entry.id)!, rights, null, account);
  }
  const took = performance.now() - began;
  assert.ok(took < 100, `${took} ms`);
});
