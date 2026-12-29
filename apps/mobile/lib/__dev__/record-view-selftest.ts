// Every state of a tally, every role, settled and ended: which buttons, which
// reason, in three languages. edit-delete-spec.md, section 3 and 13.3.
import assert from "node:assert/strict";
import { editCopy, type EditKey } from "../edit-copy";
import type { EntryCorrectionReason } from "../entry-correction-model";
import { transferUndoEntryId, transferUndoId } from "../entry-correction-ids";
import * as view from "../record-view";
import { tallyChange } from "../tally-change";
import type { TabEntryMeta, TabLink } from "../tabs/types";
import type { Entry } from "../types";
import { editWords, plain } from "./edit-words-fixture";

const { NO_FACTS, recordRights, recordView } = view;
type Facts = Partial<view.EntryFacts>;

const DAY = new Date(2026, 11, 27, 14, 5).getTime();
const EARLIER = new Date(2026, 11, 20, 9, 0).getTime();
const TRANSFER = "7b0c0f2e-1d5b-4a35-9c5f-1a2b3c4d5e6f";

const tally = (change: Partial<Entry> = {}): Entry => ({
  id: "e1",
  relationship_id: "r1",
  type: "debt",
  amount_afn: 5000,
  currency: "AFN",
  note: "2 bags of rice\nfrom Mazar",
  created_at: DAY,
  updated_at: DAY,
  deleted_at: null,
  proposed_by_user_id: null,
  accepted_at: null,
  disputed_at: null,
  disputed_reason: null,
  settled_at: null,
  ...change,
});
const meta = (change: Partial<TabEntryMeta> = {}): TabEntryMeta => ({
  tab_id: "t1",
  by: "me",
  created_by: change.by === "them" ? "b" : "a",
  status: "accepted",
  dispute_reason: null,
  kind: "entry",
  voided: false,
  local_pending: false,
  other_label: "Karim",
  recording_mode: "review",
  recording_mode_known: 1,
  seq: 4,
  rev: 2,
  ...change,
});
const shared = (change: Partial<TabEntryMeta> = {}, entry: Partial<Entry> = {}) =>
  tally({ ...entry, tab: meta(change) });
const facts = (change: Facts = {}): view.EntryFacts => ({ ...NO_FACTS, photos: 0, ...change });

const rightsOf = {
  owner: recordRights({ write: true, amend: true, delete: true, books: true }),
  editor: recordRights({ write: true, amend: true, delete: true, books: false }),
  clerk: recordRights({ write: true, amend: false, delete: false, books: false }),
  viewer: recordRights({ write: false, amend: false, delete: false, books: false }),
  // Own roles: may change but not delete, may delete but not write.
  changer: recordRights({ write: true, amend: true, delete: false, books: false }),
  remover: recordRights({ write: false, amend: true, delete: true, books: true }),
};
type Role = keyof typeof rightsOf;
const roles = Object.keys(rightsOf) as Role[];
assert.equal(rightsOf.owner, "write amend delete books", "one short string keeps a row memo");

const link = (change: Partial<TabLink> = {}) =>
  ({
    tab_id: "t1",
    relationship_id: "r1",
    currency: "AFN",
    role: "a",
    recording_mode: "review",
    recording_mode_known: 1,
    closed_at: null,
    ...change,
  }) as TabLink;

/** The account as a page builds it, with the data layer's answer behind it. */
function accountOf(
  kind: "private" | "shared" | "before",
  options: Partial<view.RecordAccount> & { link?: Partial<TabLink>; role?: Role } = {},
): view.RecordAccount {
  const { link: linkChange, role = "owner", ...change } = options;
  const own = link(linkChange);
  const words = rightsOf[role].split(" ");
  const access = {
    role: role === "clerk" || role === "viewer" ? role : ("manager" as const),
    canCreate: words.includes("write"),
    canAmend: words.includes("amend"),
    canDelete: words.includes("delete"),
  };
  return {
    name: "Karim",
    owner: "Matee",
    removed: false,
    writable: true,
    signedOut: false,
    shared:
      kind === "private"
        ? null
        : kind === "before"
          ? "before"
          : {
              ended: own.closed_at,
              change: (entry, more) => tallyChange(own, entry, access, more),
            },
    ...change,
  };
}

const shape = (value: view.RecordView) => ({
  state: value.state,
  start: value.start?.action ?? null,
  end: value.end?.action ?? null,
  reasons: value.reasons.map((reason) => reason.key),
});
type Shape = [state: string, start: string | null, end: string | null, ...reasons: EditKey[]];
function expect(
  name: string,
  value: view.RecordView,
  [state, start, end, ...reasons]: Shape,
): view.RecordView {
  assert.deepEqual(shape(value), { state, start, end, reasons }, name);
  return value;
}

const peer: view.PeerFact = {
  personId: "p2",
  name: "Farid Noori",
  same: false,
  minor: 500000,
  currency: "AFN",
};
const transfer = (side: "from" | "to" = "from") =>
  tally({ transfer_id: TRANSFER, transfer_side: side, type: side === "from" ? "debt" : "payment" });
const proposal = (by: "a" | "b", change = {}): TabEntryMeta["proposal"] => ({
  request_id: "q1",
  requested_by: by,
  requester_account_id: "x",
  waiting_for: by === "a" ? "b" : "a",
  kind: "correction",
  replacement: {
    amount: "500",
    direction: "a_to_b",
    occurred_at_ms: DAY,
    note: "2 bags of rice\nfrom Mazar",
    ...change,
  },
});
const removal = (by: "a" | "b"): TabEntryMeta["proposal"] => ({
  request_id: "q1",
  requested_by: by,
  requester_account_id: "x",
  waiting_for: by === "a" ? "b" : "a",
  kind: "removal",
  replacement: null,
});

// Every state by its number in the design: what the owner sees.
type Case = {
  entry: Entry;
  facts?: Facts;
  account?: Parameters<typeof accountOf>;
  owner: Shape;
};
const undo = (step: view.TransferUndoStep, at: number | null = EARLIER): Facts => ({
  peer,
  undo: { step, at },
});
const cases: Record<string, Case> = {
  "2 rejected, mine": {
    entry: shared({ status: "disputed" }),
    owner: ["rejectedMine", "recordAgain", null, "rejectedThem"],
  },
  "3 rejected, theirs": {
    entry: shared({ status: "disputed", by: "them" }),
    owner: ["rejectedTheirs", null, null, "rejectedMe"],
  },
  "4 no answer yet, theirs": {
    entry: shared({ status: "pending", by: "them" }),
    owner: ["pendingTheirs", "reject", "accept", "whyPendingTheirs"],
  },
  "5 no answer yet, mine": {
    entry: shared({ status: "pending" }),
    owner: ["pendingMine", "edit", "delete", "whyPendingMine"],
  },
  "6 not out yet, mine": {
    // The phone keeps -1 for a tally that has no place in the account yet.
    entry: shared({ status: "pending", local_pending: true, seq: -1, rev: 0 }),
    owner: ["sending", "edit", "delete", "whySending"],
  },
  "6 leaving this phone at this moment": {
    entry: shared({
      status: "pending",
      local_pending: true,
      dispatch_pending: true,
      seq: 0,
      rev: 0,
    }),
    owner: ["sending", "edit", "delete", "whySending"],
  },
  "6 not out yet, without approval": {
    entry: shared({ status: "recorded", local_pending: true, seq: -1, rev: 0, recording_mode: "notify" }),
    account: ["shared", { link: { recording_mode: "notify" } }],
    owner: ["sending", "edit", "delete", "whySending"],
  },
  "7 replaced": {
    entry: shared({ voided: true, replaced_by_entry_id: "e2" }),
    facts: { newer: { id: "e2", minor: 50000, currency: "AFN", date: DAY } },
    owner: ["replaced", "showNew", null, "replaced"],
  },
  "10 opening amount, no answer yet": {
    entry: shared({ kind: "opening", status: "pending" }),
    owner: ["pendingMine", "edit", "delete", "whyPendingMine"],
  },
  "10 opening amount, accepted": {
    entry: shared({ kind: "opening" }),
    owner: ["accepted", "askCorrect", "askDelete"],
  },
  "10 opening amount, one-way": {
    entry: shared({ kind: "opening", status: "recorded", recording_mode: "notify_one_way" }),
    account: ["shared", { link: { recording_mode: "notify_one_way" } }],
    owner: ["recordedMine", "edit", "delete"],
  },
  "10 opening amount, protected": {
    entry: shared({ kind: "opening" }),
    account: [
      "shared",
      {
        shared: {
          ended: null,
          change: () => ({ edit: null, remove: null, reason: "recorded_history_final" }),
        },
      },
    ],
    owner: ["opening", "recordCorrection", null, "whyOpening"],
  },
  "11 written before sharing": {
    entry: tally(),
    account: ["before"],
    owner: ["beforeSharing", "recordCorrection", null, "whyPreLink"],
  },
  "12 from a bill": {
    entry: tally({ bill_balance: 1 }),
    facts: { source: { kind: "bill", id: "b1", number: "24" } },
    owner: ["bill", "openBill", null, "whyBill"],
  },
  "12 from a bill that is not on this phone": {
    entry: tally({ bill_balance: 1 }),
    owner: ["bill", "openBill", null],
  },
  "13 from a hawala": {
    entry: tally({ hawala_id: "h1" }),
    facts: { source: { kind: "hawala", id: "h1", number: "1018" } },
    owner: ["hawala", "openHawala", null, "whyHawala"],
  },
  "14 transfer to somebody": {
    entry: transfer("from"),
    facts: { peer },
    owner: ["transfer", "openPerson", "undoTransfer", "transferWith"],
  },
  "14 transfer from somebody": {
    entry: transfer("to"),
    facts: { peer },
    owner: ["transfer", "openPerson", "undoTransfer", "transferWith"],
  },
  "14 transfer whose other side may not be seen": {
    entry: transfer("to"),
    owner: ["transfer", null, "undoTransfer"],
  },
  "15 balance conversion": {
    entry: transfer("from"),
    facts: { peer: { ...peer, same: true, minor: 7100, currency: "USD" } },
    owner: ["conversion", null, "undoTransfer", "conversion"],
  },
  "16 transfer not in the account yet": {
    entry: transfer(),
    facts: undo("later"),
    owner: ["transferLater", "openPerson", null, "undoLater"],
  },
  "17 undo on its way": {
    entry: transfer(),
    facts: undo("going"),
    owner: ["undoGoing", "openPerson", null, "undoing"],
  },
  "18 undone transfer": {
    entry: transfer(),
    facts: undo("undone"),
    owner: ["undone", "recordAgain", null, "undone"],
  },
  "19 the transfer that undid it": {
    entry: tally({
      id: transferUndoEntryId(transferUndoId(TRANSFER)!, "from"),
      transfer_id: transferUndoId(TRANSFER),
      transfer_side: "from",
    }),
    facts: undo("open"),
    owner: ["undoes", "openPerson", null, "isUndo"],
  },
  "20 undo refused": {
    entry: transfer(),
    facts: undo("refused"),
    owner: ["undoRefused", "newTransfer", "undoTransfer", "undoRefused"],
  },
  "20 undo over the credit limit": {
    entry: transfer(),
    facts: undo("over_limit"),
    owner: ["undoRefused", "newTransfer", "undoTransfer", "overLimit", "undoRefused"],
  },
  "20 undo refused for good": {
    entry: transfer(),
    facts: undo("blocked"),
    owner: ["undoRefused", "newTransfer", null, "undoRefused"],
  },
  "15 balance conversion, over the credit limit": {
    entry: transfer(),
    facts: { peer: { ...peer, same: true }, undo: { step: "over_limit", at: null } },
    owner: ["conversion", null, "undoTransfer", "overLimit", "conversion"],
  },
  "21 the money has moved on": {
    entry: transfer(),
    facts: { peer: { ...peer, same: true }, undo: { step: "spent", at: null } },
    owner: ["undoGone", "recordCorrection", null, "undoBalance"],
  },
  "21 the other customer is shared now": {
    entry: transfer(),
    facts: undo("shared"),
    owner: ["undoGone", "recordCorrection", null, "undoShared"],
  },
  "22 customer not in the list any more": {
    entry: tally(),
    account: ["private", { removed: true, writable: false }],
    owner: ["removed", "bringBack", null, "whyRemoved"],
  },
  "23 move on its way": {
    entry: tally(),
    facts: { move: { name: "Farid", personId: "p2", state: "going" } },
    owner: ["moving", "openPerson", null, "whyMoving"],
  },
  "23 move without internet": {
    entry: tally(),
    facts: { move: { name: "Farid", personId: "p2", state: "later" } },
    owner: ["moving", "openPerson", null, "whyMovingLater"],
  },
  "24 move refused": {
    entry: tally(),
    facts: { move: { name: "Farid", personId: "p2", state: "failed", code: "entry_move_changed" } },
    owner: ["moveFailed", "edit", "delete", "moveFailed"],
  },
  "24 move refused, shared now": {
    entry: tally(),
    facts: { move: { name: "Farid", personId: "p2", state: "failed", code: "entry_move_shared" } },
    owner: ["moveFailed", "edit", "delete", "moveFailed", "moveWhyShared"],
  },
  "25 without approval, mine": {
    entry: shared({ status: "recorded", recording_mode: "notify" }),
    account: ["shared", { link: { recording_mode: "notify" } }],
    owner: ["recordedMine", "edit", "delete"],
  },
  "26 without approval, theirs": {
    entry: shared({ status: "recorded", recording_mode: "notify", by: "them" }),
    account: ["shared", { link: { recording_mode: "notify" } }],
    owner: ["recordedTheirs", "recordCorrection", null, "whyRecordedTheirs"],
  },
  "their opening amount, and nobody is asked in this account": {
    entry: shared({ kind: "opening", status: "pending", recording_mode: "notify", by: "them" }),
    account: ["shared", { link: { recording_mode: "notify" } }],
    owner: ["opening", "recordCorrection", null, "whyOpening"],
  },
  "their tally in an account whose way is not known": {
    entry: shared({ status: "pending", recording_mode_known: 0, by: "them" }),
    account: ["shared", { link: { recording_mode_known: 0 } }],
    owner: ["accepted", "recordCorrection", null, "whyRecordedTheirs"],
  },
  "27 only the other side writes": {
    entry: shared({
      status: "recorded",
      by: "them",
      created_by: "a",
      recording_mode: "notify_one_way",
    }),
    account: ["shared", { writable: false, link: { role: "b", recording_mode: "notify_one_way" } }],
    owner: ["readOnly", null, null, "whyReadOnly"],
  },
  "28 my correction waits": {
    entry: shared({ proposal: proposal("a") }),
    owner: ["fixMine", null, "takeBack", "fixOutWait"],
  },
  "28 my correction is still on this phone": {
    entry: shared({ proposal: { ...proposal("a")!, local_pending: true } }),
    owner: ["fixMine", null, "takeBack", "whySending"],
  },
  "29 their correction waits for me": {
    entry: shared({ proposal: proposal("b") }),
    owner: ["fixTheirs", "keepOld", "useNew"],
  },
  "30 my request to delete waits": {
    entry: shared({ proposal: removal("a") }),
    owner: ["dropMine", null, "takeBack", "dropOut"],
  },
  "31 their request to delete waits for me": {
    entry: shared({ proposal: removal("b") }),
    owner: ["dropTheirs", "keep", "yesDelete", "dropIn"],
  },
  "31 the same from an older phone, without a proposal": {
    entry: shared({ removal_request_by: "them", removal_state: "pending" }),
    owner: ["dropTheirs", "keep", "yesDelete", "dropIn"],
  },
  "32 accepted": { entry: shared(), owner: ["accepted", "askCorrect", "askDelete"] },
  "32 accepted after a correction": {
    entry: shared({ replaces_entry_id: "e0", by: "them" }),
    facts: { older: { id: "e0", minor: 500000, currency: "AFN" } },
    owner: ["accepted", "askCorrect", "askDelete", "corrected"],
  },
  "33 with my products": {
    entry: shared(),
    facts: { stock: [{ name: "Rice", qty_milli: 2000, unit: "bag" }] },
    owner: ["acceptedStock", null, "askDelete", "whyStockMine"],
  },
  "33 with a cash mark": {
    entry: shared(),
    facts: { cash: true },
    owner: ["acceptedCash", null, "askDelete", "whyCashMine"],
  },
  "33 with a way of payment": {
    entry: shared({}, { type: "payment", receipt_method: "cash" }),
    owner: ["acceptedCash", null, "askDelete", "whyCashMine"],
  },
  "34 with their products": {
    entry: shared(),
    facts: { refused: "correction_stock" },
    owner: ["acceptedLinked", null, "askDelete", "whyLinkedTheirs"],
  },
  "35 my correction did not get through": {
    entry: shared(),
    facts: { refused: "credit_limit_exceeded" },
    owner: ["requestRefused", "askAgain", "askDelete", "fixNotSent", "overLimit"],
  },
  "35 refused for something asking again can't help": {
    entry: shared(),
    facts: { refused: "invalid_correction" },
    owner: ["requestRefused", "askCorrect", "askDelete", "fixNotSent"],
  },
  "35 asked under another sign-in": {
    entry: shared(),
    facts: { refused: "account_changed" },
    owner: ["requestRefused", "askAgain", "askDelete", "otherSignIn"],
  },
  "my answer has not left this phone": {
    entry: shared({ by: "them", local_pending: true }),
    owner: ["answering", "recordCorrection", null, "whySending"],
  },
  "my products on a tally without an answer": {
    entry: shared({ status: "pending" }),
    facts: { stock: [{ name: "Rice", qty_milli: 2000, unit: "bag" }] },
    owner: ["pendingMine", null, "delete", "whyPendingMine", "whyStockDirect"],
  },
  "25 without approval, in my cash book": {
    entry: shared({ status: "recorded", recording_mode: "notify" }),
    account: ["shared", { link: { recording_mode: "notify" } }],
    facts: { cash: true },
    owner: ["recordedMine", null, "delete", "whyCashDirect"],
  },
  "their opening amount, without approval": {
    entry: shared({ kind: "opening", status: "recorded", recording_mode: "notify", by: "them" }),
    account: ["shared", { link: { recording_mode: "notify" } }],
    owner: ["recordedTheirs", "recordCorrection", null, "whyRecordedTheirs"],
  },
  "my direct correction is on its way": {
    entry: shared({
      status: "recorded",
      recording_mode: "notify",
      direct_change: {
        action: "replace",
        request_id: "q1",
        replacement: proposal("a")!.replacement,
      },
    }),
    account: ["shared", { link: { recording_mode: "notify" } }],
    owner: ["changing", null, "takeBack"],
  },
  "my direct deletion is on its way": {
    entry: shared({
      status: "pending",
      direct_change: { action: "remove", request_id: "q1", replacement: null },
    }),
    owner: ["changing", "undo", null, "whyDeleting"],
  },
  // A change that waited on the phone and was refused later: the row says it, whoever
  // had to agree or not.
  "my change of a recorded tally was refused": {
    entry: shared({ status: "recorded", recording_mode: "notify" }),
    account: ["shared", { link: { recording_mode: "notify" } }],
    facts: { refused: "stale_review", refusedDirect: "replace", refusedId: "q1" },
    owner: ["recordedMine", "edit", "delete", "changeNotSent"],
  },
  "my deletion of a recorded tally was refused": {
    entry: shared({ status: "recorded", recording_mode: "notify_one_way" }),
    account: ["shared", { link: { recording_mode: "notify_one_way" } }],
    facts: { refused: "credit_limit_exceeded", refusedDirect: "remove", refusedId: "q1" },
    owner: ["recordedMine", "edit", "delete", "deleteNotSent", "overLimit"],
  },
  "my change was refused, no answer yet": {
    entry: shared({ status: "pending" }),
    facts: { refused: "credit_limit_exceeded", refusedDirect: "replace", refusedId: "q1" },
    owner: ["pendingMine", "edit", "delete", "changeNotSent", "overLimit"],
  },
  "my deletion was refused, no answer yet": {
    entry: shared({ status: "pending" }),
    facts: { refused: "role_insufficient", refusedDirect: "remove", refusedId: "q1" },
    owner: ["pendingMine", "edit", "delete", "deleteNotSent"],
  },
  "my deletion came after their yes": {
    entry: shared(),
    facts: { refused: "stale_review", refusedDirect: "remove", refusedId: "q1" },
    owner: ["accepted", "askCorrect", "askDelete", "deleteNotSent", "tooLate"],
  },
  "my change was refused, somebody else has products on it": {
    entry: shared({ status: "recorded", recording_mode: "notify" }),
    account: ["shared", { link: { recording_mode: "notify" } }],
    facts: { refused: "correction_stock", refusedDirect: "replace", refusedId: "q1" },
    owner: ["recordedMine", null, "delete", "whyLinkedDirect"],
  },
  "my change was refused under another sign-in": {
    entry: shared({ status: "recorded", recording_mode: "notify" }),
    account: ["shared", { link: { recording_mode: "notify" } }],
    facts: { refused: "account_changed", refusedDirect: "replace", refusedId: "q1" },
    owner: ["recordedMine", "edit", "delete", "otherSignInDirect"],
  },
  "a refused deletion beside my products": {
    entry: shared({ status: "pending" }),
    facts: {
      stock: [{ name: "Rice", qty_milli: 2000, unit: "bag" }],
      refused: "stale_review",
      refusedDirect: "remove",
      refusedId: "q1",
    },
    owner: ["pendingMine", null, "delete", "deleteNotSent", "whyStockDirect"],
  },
  "settled, and only the data layer knows it": {
    entry: shared({ change_blocked: "settled_record" }),
    owner: ["settled", "recordCorrection", null],
  },
  "10 opening amount of an account that was shared again": {
    entry: shared({ kind: "opening", change_blocked: "recorded_history_final" }),
    owner: ["opening", "recordCorrection", null, "whyOpening"],
  },
  "36 my own, private": { entry: tally(), owner: ["private", "edit", "delete"] },
};

const seen = new Map<string, view.RecordView>();
for (const [name, item] of Object.entries(cases)) {
  const account = accountOf(...(item.account ?? [item.entry.tab ? "shared" : "private"]));
  const entry = structuredClone(item.entry);
  const answer = recordView(item.entry, facts(item.facts), rightsOf.owner, null, account);
  seen.set(name, expect(name, answer, item.owner));
  assert.deepEqual(item.entry, entry, "reading a tally never changes it");
}

// 1: the fold "Not sent" is not an entry of the account.
expect("1 not sent", view.notSentView("network", rightsOf.owner, accountOf("shared")), [
  "notSent",
  "recordAgain",
  "delete",
  "notSent",
]);
expect(
  "1 not sent, over the limit",
  view.notSentView("credit_limit_exceeded", rightsOf.owner, accountOf("shared")),
  ["notSent", "recordAgain", "delete", "notSent", "overLimit"],
);
expect(
  "1 for somebody who only adds",
  view.notSentView(null, rightsOf.clerk, accountOf("shared")),
  ["notSent", "recordAgain", null, "notSent"],
);

// ─── The named combinations ─────────────────────────────────────────────────
const ended = { link: { closed_at: EARLIER } };
const see = (
  entry: Entry,
  role: Role = "owner",
  options: { settled?: number; facts?: Facts; account?: Parameters<typeof accountOf>[1] } = {},
) =>
  recordView(
    entry,
    facts(options.facts),
    rightsOf[role],
    options.settled ?? null,
    accountOf(entry.tab ? "shared" : "private", { role, ...options.account }),
  );
const settled = EARLIER;
expect("accepted and settled", see(shared(), "owner", { settled }), [
  "settled",
  "recordCorrection",
  null,
  "whySettled",
]);
expect("accepted and ended", see(shared(), "owner", { account: ended }), [
  "ended",
  "recordCorrection",
  null,
  "whyClosed",
]);
expect("ended wins over settled", see(shared(), "owner", { settled, account: ended }), [
  "ended",
  "recordCorrection",
  null,
  "whyClosed",
]);
const oneWay = { recording_mode: "notify_one_way" as const };
expect(
  "written without approval and settled",
  see(shared({ status: "recorded", ...oneWay }), "owner", { settled, account: { link: oneWay } }),
  ["settled", "recordCorrection", null, "whySettled"],
);
expect("settled transfer", see(transfer(), "owner", { settled, facts: { peer } }), [
  "settled",
  "recordCorrection",
  null,
  "whySettled",
]);
expect(
  "settled bill",
  see(tally({ bill_balance: 1 }), "owner", {
    settled,
    facts: { source: { kind: "bill", id: "b1", number: "24" } },
  }),
  ["bill", "openBill", null, "whyBill"],
);
expect("no answer yet and ended", see(shared({ status: "pending" }), "owner", { account: ended }), [
  "pendingMine",
  null,
  "delete",
  "whyPendingMine",
]);
expect(
  "their tally without an answer, ended",
  see(shared({ status: "pending", by: "them" }), "owner", { account: ended }),
  ["pendingTheirs", "reject", "accept", "whyPendingTheirs"],
);

// It was refused because the account was settled or ended meanwhile, or the role is gone.
const lostChange: Facts = { refused: "settled_record", refusedDirect: "replace", refusedId: "q1" };
const recorded = shared({ status: "recorded", ...oneWay });
expect(
  "refused and settled",
  see(recorded, "owner", { settled, facts: lostChange, account: { link: oneWay } }),
  ["settled", "recordCorrection", null, "changeNotSent", "whySettled"],
);
expect(
  "refused and ended",
  see(recorded, "owner", {
    facts: lostChange,
    account: { link: { ...oneWay, closed_at: EARLIER } },
  }),
  ["ended", "recordCorrection", null, "changeNotSent", "whyClosed"],
);
expect(
  "refused, and only adding is left",
  see(recorded, "clerk", { facts: lostChange, account: { link: oneWay } }),
  ["recordedMine", "recordCorrection", null, "changeNotSent", "whyAdd"],
);
expect(
  "refused and signed out",
  see(recorded, "owner", { facts: lostChange, account: { link: oneWay, signedOut: true } }),
  ["recordedMine", "signIn", null, "changeNotSent", "signedOut"],
);

// Somebody who only adds.
const add: Shape = ["", "recordCorrection", null, "whyAdd"];
const only = (state: string): Shape => [state, ...(add.slice(1) as [string, null, EditKey])];
expect("clerk, private", see(tally(), "clerk"), only("private"));
expect("clerk, accepted", see(shared(), "clerk"), only("accepted"));
expect("clerk, accepted and settled", see(shared(), "clerk", { settled }), [
  "settled",
  "recordCorrection",
  null,
  "whySettled",
]);
expect("clerk, no answer yet", see(shared({ status: "pending" }), "clerk"), only("pendingMine"));
expect(
  "clerk, one-way",
  see(shared({ status: "recorded", ...oneWay }), "clerk", { account: { link: oneWay } }),
  only("recordedMine"),
);
expect("clerk, opening amount", see(shared({ kind: "opening" }), "clerk"), only("accepted"));
expect(
  "clerk, their request",
  see(shared({ proposal: removal("b") }), "clerk"),
  only("dropTheirs"),
);
expect("clerk, bill", see(tally({ bill_balance: 1 }), "clerk"), [
  "bill",
  null,
  null,
  "whyBillClosed",
]);
expect("clerk, hawala", see(tally({ hawala_id: "h1" }), "clerk"), [
  "hawala",
  null,
  null,
  "whyHawalaClosed",
]);
expect("clerk, transfer", see(transfer(), "clerk", { facts: { peer } }), [
  "transfer",
  "openPerson",
  "undoTransfer",
  "transferWith",
]);
// One button left stands alone, with the same reason as before.
expect("own role: change, not delete", see(tally(), "changer"), ["private", "edit", null]);
expect("own role: delete, not write", see(tally(), "remover"), ["private", "edit", "delete"]);
expect(
  "own role: change, not delete, no answer yet",
  see(shared({ status: "pending" }), "changer"),
  ["pendingMine", "edit", null, "whyPendingMine"],
);
// The amount from before while the invitation is open: Edit alone, and why.
expect(
  "opening amount, not joined yet",
  see(shared({ kind: "opening", status: "pending" }), "owner", {
    account: { link: { unjoined_invitation: 1 } },
  }),
  ["pendingMine", "edit", null, "whyNotJoined"],
);
// Not out yet: editing takes it back and writes a new one, so it needs both.
expect(
  "own role: delete, not write, not out yet",
  see(shared({ status: "pending", local_pending: true, seq: 0, rev: 0 }), "remover"),
  ["sending", "edit", "delete", "whySending"],
);
expect(
  "own role: change, not delete, not out yet",
  see(shared({ status: "pending", local_pending: true, seq: 0, rev: 0 }), "changer"),
  ["sending", "edit", null, "whySending"],
);
expect("own role: their request", see(shared({ proposal: removal("b") }), "changer"), [
  "dropTheirs",
  "keep",
  null,
  "dropIn",
]);
// The data layer says no because of the role, whatever the page believes.
const refusedRole = accountOf("shared", {
  shared: {
    ended: null,
    change: () => ({ edit: null, remove: null, reason: "role_insufficient" }),
  },
});
expect(
  "the data layer knows the role better",
  recordView(shared(), facts(), rightsOf.owner, null, refusedRole),
  only("accepted"),
);

// The answer of the data layer is taken as it is, for every shared tally.
const answered = (change: view.TallyChange, entry = shared()) =>
  recordView(
    entry,
    facts(),
    rightsOf.owner,
    null,
    accountOf("shared", { shared: { ended: null, change: () => change } }),
  );
expect("directly", answered({ edit: "direct", remove: "direct" }), ["accepted", "edit", "delete"]);
expect("only asking to delete", answered({ edit: null, remove: "ask" }), [
  "accepted",
  null,
  "askDelete",
]);
expect(
  "their tally, directly",
  answered({ edit: "direct", remove: "direct" }, shared({ status: "recorded", by: "them" })),
  ["recordedTheirs", "edit", "delete"],
);

// A form of Record again waits, or the old one still has to go.
expect("a form waits", see(tally(), "owner", { facts: { draft: "open" } }), [
  "private",
  "goOn",
  "delete",
  "againOpen",
]);
expect("the old one is left", see(tally(), "owner", { facts: { draft: "left" } }), [
  "private",
  null,
  "delete",
  "againLeft",
]);

// A phone that lost its sign-in: one line and one button, never buttons that fail.
const out = { signedOut: true };
expect("signed out", see(shared(), "owner", { account: out }), [
  "accepted",
  "signIn",
  null,
  "signedOut",
]);
expect(
  "signed out, their new tally",
  see(shared({ status: "pending", by: "them" }), "owner", { account: out }),
  ["pendingTheirs", "signIn", null, "signedOut"],
);
assert.equal(
  see(shared({ status: "pending", by: "them" }), "owner", { account: out }).pills,
  false,
);
expect("signed out, private", see(tally(), "owner", { account: out }), [
  "private",
  "edit",
  "delete",
]);
expect(
  "signed out, showing the new one still works",
  see(cases["7 replaced"].entry, "owner", { account: out, facts: cases["7 replaced"].facts }),
  ["replaced", "showNew", null, "replaced"],
);

// ─── Every state × every role × settled × ended ─────────────────────────────
const colour = { red: 0, plain: 0 };
let combinations = 0;
for (const [name, item] of Object.entries(cases))
  for (const role of roles)
    for (const settledAt of [null, EARLIER])
      for (const closed_at of [null, EARLIER])
        for (const signedOut of [false, true]) {
          const [kind, options] = item.account ?? [item.entry.tab ? "shared" : "private"];
          const account = accountOf(kind, {
            ...options,
            role,
            signedOut,
            link: { ...options?.link, closed_at },
          });
          const answer = recordView(
            item.entry,
            facts(item.facts),
            rightsOf[role],
            settledAt,
            account,
          );
          const where = `${name}, ${role}, settled ${!!settledAt}, ended ${!!closed_at}`;
          combinations++;
          assert.ok(answer.reasons.length <= 2, `${where}: two sentences are the limit`);
          if (!answer.start && !answer.end) {
            // Behind a refusal the wall is the second sentence.
            const only = answer.reasons.at(-1)?.key ?? "";
            const wall =
              role === "viewer" ||
              ["rejectedTheirs", "readOnly", "changing"].includes(answer.state) ||
              ["whyBillClosed", "whyHawalaClosed", "whyReadOnly"].includes(only) ||
              // Nothing new can be written for a customer who is off the list, and
              // somebody who may not write can't be offered to.
              (only === "whyView" && (role === "remover" || account.removed));
            assert.ok(wall, `${where}: a dead end`);
            if (answer.state !== "changing")
              assert.ok(answer.reasons.length, `${where}: a wall says why`);
          }
          if (role === "viewer")
            for (const item of [answer.start, answer.end])
              assert.ok(
                !item || ["openPerson", "showNew", "signIn"].includes(item.action),
                `${where}: ${item?.action} for somebody who only looks`,
              );
          for (const button of [answer.start, answer.end])
            if (button) colour[view.isRedAction(button.action) ? "red" : "plain"]++;
          assert.ok(
            !answer.start || !view.isRedAction(answer.start.action),
            `${where}: red is never at the start`,
          );
          assert.ok(
            !answer.end ||
              [
                "delete",
                "askDelete",
                "takeBack",
                "undoTransfer",
                "useNew",
                "yesDelete",
                "accept",
              ].includes(answer.end.action),
            `${where}: ${answer.end?.action} at the end`,
          );
          for (const locale of ["en", "fa", "ps"] as const) {
            const words = editWords(locale);
            for (const reason of answer.reasons) complete(words.recordText(reason), where);
            for (const button of [answer.start, answer.end, answer.link])
              if (button) complete(words.actionLabel(button), where);
            if (answer.pill) complete(words.pillText(answer.pill), where);
          }
        }
function complete(text: string, where: string) {
  assert.ok(text.trim().length > 1, `${where}: empty words`);
  assert.doesNotMatch(text, /[{}]|undefined|null|NaN|Invalid/, `${where}: ${text}`);
}
assert.ok(colour.red > 50 && colour.plain > 50);

// ─── Words with their values ────────────────────────────────────────────────
const en = editWords("en");
const fa = editWords("fa");
const ps = editWords("ps");
const say = (words: typeof en, name: string) =>
  seen.get(name)!.reasons.map((reason) => plain(words.recordText(reason)));
assert.deepEqual(say(en, "7 replaced"), [
  "Replaced by 500 AFN on 27 Dec 2026. This one no longer counts.",
]);
assert.deepEqual(say(en, "15 balance conversion"), [
  "Changed from 5,000 AFN to 71 USD. To change it, undo it first.",
]);
assert.deepEqual(say(en, "20 undo refused"), [
  "This could not be undone. Make a new transfer from Farid Noori to Karim.",
]);
assert.deepEqual(
  say(en, "20 undo over the credit limit")[0],
  "This is over the credit limit of Farid Noori.",
  "the money would go back to the one it was taken to",
);
assert.equal(plain(en.actionLabel(seen.get("12 from a bill")!.start!)), "Open bill 24");
assert.equal(
  en.actionLabel(seen.get("12 from a bill that is not on this phone")!.start!),
  "Open bill",
);
assert.equal(
  plain(fa.actionLabel(seen.get("12 from a bill")!.start!)),
  editCopy.fa.openBill.replace("{number}", "24"),
);
assert.equal(
  en.recordText({ key: "whyView", values: { owner: { word: "ownerWord" } } }),
  "You can only look here. Ask \u2068the owner of this kaata\u2069 to change it.",
);
// A number and a name keep their own direction inside a Dari sentence.
assert.ok(fa.recordText(seen.get("7 replaced")!.reasons[0]).includes("\u2066500 AFN\u2069"));
assert.equal(en.shortName("Karim Ahmadi"), "Karim");
assert.equal(en.shortName("Haji Karim Ahmadi"), "Haji Karim");
assert.equal(en.shortName("حاجی محمد کریم"), "حاجی محمد کریم");
assert.equal(en.shortName("کریم احمدی"), "کریم");
assert.equal(en.shortName("Haji"), "Haji");

// ─── The comparison ─────────────────────────────────────────────────────────
const fix = seen.get("29 their correction waits for me")!;
assert.deepEqual(fix.compare, {
  title: { key: "fixIn", values: { name: { text: "Karim" } } },
  lines: [
    {
      field: "amount",
      before: { money: { minor: 500000, currency: "AFN" } },
      after: { money: { minor: 50000, currency: "AFN" } },
    },
  ],
});
assert.equal(fix.change, 50000 - 500000);
assert.equal(
  plain(en.changeLabel(fix.compare!.lines[0])),
  "Amount: before 5,000 AFN, now 500 AFN",
  "never read as a crossed-out number",
);
assert.equal(seen.get("28 my correction waits")!.compare!.title.key, "fixOut");
// My own direct correction: the sentence stands above what is on its way.
const going = seen.get("my direct correction is on its way")!;
assert.deepEqual(
  [going.compare?.title.key, going.compare?.lines.length, going.pill, going.word],
  ["whySending", 1, "sending", null],
);
const leaving = seen.get("my direct deletion is on its way")!;
assert.deepEqual([leaving.word, leaving.pill], [null, "sending"], "not deleted while it waits");

// ─── What did not get through ───────────────────────────────────────────────
for (const [name, value] of seen)
  assert.deepEqual(
    value.close,
    cases[name].facts?.refusedId ? { action: "close", target: "q1" } : null,
    `${name}: a refusal can be closed, nothing else`,
  );
for (const [code, key] of [["request_unaccepted", "requestUnaccepted"], ["request_ended", "requestEnded"]]) {
  const reason = view.refusalOn(shared(), facts({ refused: code, refusedId: "q1" }), "Karim");
  assert.deepEqual(reason.map((r) => r.key), [key]);
}
const lostDeletion = { refused: "stale_review", refusedDirect: "remove", refusedId: "q1" } as const;
const lost = (change: Parameters<typeof meta>[0]) =>
  view.refusalOn(shared(change), facts(lostDeletion), "Karim").map((reason) => reason.key);
assert.deepEqual(lost({ status: "recorded" }), ["deleteNotSent"], "for the closed row");
assert.equal(
  view.refusalOn(shared(), facts({ refused: "correction_stock" }), "Karim")[0].key,
  "fixNotSent",
  "the closed row gives no advice it can't keep",
);
// The closed row and the opened one say it in the same cases.
assert.deepEqual(lost({ status: "disputed" }), [], "it does not count any more");
assert.deepEqual(lost({ voided: true }), []);
assert.deepEqual(lost({ proposal: proposal("a") }), [], "a newer request is on its way");
assert.deepEqual(
  lost({ direct_change: { action: "remove", request_id: "q2", replacement: null } }),
  [],
  "a newer deletion is on its way",
);
assert.deepEqual(view.refusalOn(tally(), facts(lostDeletion), "Karim"), []);
// Told from my side: what b gives, a receives.
const everything = see(
  shared({
    by: "them",
    proposal: proposal("b", {
      amount: "4500.5",
      direction: "b_to_a",
      occurred_at_ms: EARLIER,
      note: null,
    }),
  }),
);
assert.deepEqual(everything.compare!.lines, [
  {
    field: "amount",
    before: { money: { minor: 500000, currency: "AFN" } },
    after: { money: { minor: 450050, currency: "AFN" } },
  },
  { field: "side", before: { side: "gave" }, after: { side: "received" } },
  { field: "date", before: { date: DAY }, after: { date: EARLIER } },
  { field: "note", before: { text: "2 bags of rice\nfrom Mazar" }, after: null },
]);
assert.equal(everything.change, -450050 - 500000, "the other side counts twice");
assert.deepEqual(
  see(shared({ proposal: proposal("b", { amount: "5000.00", occurred_at_ms: DAY + 60_000 }) }))
    .compare!.lines,
  [{ field: "date", before: { moment: DAY }, after: { moment: DAY + 60_000 } }],
  "the same day shows the time",
);
assert.equal(seen.get("31 their request to delete waits for me")!.change, -500000);
assert.equal(seen.get("30 my request to delete waits")!.compare, null);
assert.equal(seen.get("32 accepted")!.change, null);

// ─── The balance afterwards ─────────────────────────────────────────────────
// The tallies here add up to 12,400.10: 5,000 private, 7,400.10 before it.
const before = 1240010;
assert.equal(view.balanceWithout(before, [tally()]), 740010, "private");
assert.equal(view.balanceWithout(before, [tally({ type: "payment" })]), 1740010);
assert.equal(view.balanceWithout(before, [shared()]), 740010, "accepted");
assert.equal(view.balanceWithout(before, [shared({ status: "recorded" })]), 740010);
// The balance on the page leaves out what nobody has answered (countsTowardBalance),
// so taking such a tally back leaves that balance as it is.
assert.equal(view.balanceWithout(before, [shared({ status: "pending" })]), before);
assert.equal(view.balanceWithout(before, [shared({ status: "disputed" })]), before);
assert.equal(
  view.balanceWithout(30, [tally({ amount_afn: 0.1 }), tally({ amount_afn: 0.2 })]),
  0,
  "to the last hundredth",
);
const then = (words: typeof en, minor: number) =>
  plain(words.recordText(view.balanceText("Karim", minor, "AFN")));
assert.equal(then(en, 740010), "Then Karim owes you 7,400.10 AFN");
assert.equal(then(en, -500), "Then you owe Karim 5 AFN");
assert.equal(then(en, 0), "Then nothing is left to pay");
for (const words of [fa, ps]) {
  assert.ok(then(words, 740010).includes("7,400.10 AFN"));
  assert.notEqual(then(words, 740010), then(words, -740010));
}

// ─── The questions ──────────────────────────────────────────────────────────
const karim = { name: "Karim" };
const balance = { minor: 1240000, currency: "AFN" };
const ask = (words: typeof en, question: view.RecordQuestion) => {
  const text = words.questionText(question);
  return { ...text, title: plain(text.title), description: plain(text.description) };
};
const plainDelete = view.deleteQuestion(tally(), facts(), karim, balance);
assert.deepEqual(ask(en, plainDelete), {
  title: "Delete “I gave 5,000 AFN”?",
  description:
    "27 Dec 2026, 2 bags of rice.\nThen Karim owes you 7,400 AFN. You can undo it for a moment.",
  confirmLabel: "Delete",
  cancelLabel: "Keep it",
  destructive: true,
});
assert.equal(plainDelete.undo, true);
assert.equal(ask(fa, plainDelete).title, "«دادم 5,000 AFN» حذف شود؟");
assert.match(ask(fa, plainDelete).description, /^۶ جدی ۱۴۰۵، 2 bags of rice\.\n/);
for (const words of [fa, ps]) {
  const name = "شرکت Al-Noor";
  const note = "پرداخت (A-12) 2026-12-28";
  const mixed = words.questionText({
    ...plainDelete,
    about: { lead: [{ text: name }], date: DAY, note },
  });
  assert.ok(mixed.description.includes(name), "never split a mixed name at the hyphen");
  assert.ok(mixed.description.includes(note), "keep brackets and dates inside the note");
  const date = words.valueText({ date: DAY });
  assert.match(date, /^\u2067\u2066۶\u2069\u00a0.+\u00a0\u2066۱۴۰۵\u2069\u2069$/);
  for (const name of ["Omar", "کریم", "دکان بزرگ در بازار شهر ".repeat(6).trim()]) {
    for (const currency of ["AFN", "USD", "AUM", "AGM"]) {
      const money = { minor: 151250, currency };
      const amount = words.amountText(money.minor, currency);
      assert.match(amount, /^\u20661,512\.50[ \u00a0][^\u2069]+\u2069$/);
      if (currency === "AUM" || currency === "AGM") assert.doesNotMatch(amount, / |\u200f/);
      const q = words.questionText({
        ...plainDelete,
        about: { lead: [{ text: name }, { money }], date: DAY, note: null },
        body: [{ key: "replaced", values: { amount: { money }, date: { date: DAY } } }],
      });
      const [heading, details] = q.description.split("\n");
      assert.equal(plain(heading), plain(name + "، " + amount + "، " + date + "."));
      assert.ok(plain(details).includes(plain(date)) && plain(details).includes(plain(amount)));
      // A wrapped Android 14 line may not need to reorder nested runs.
      for (const line of [heading, details, q.title]) {
        assert.match(line, /^\u200f.*\u200f$/);
        const rtl = line.replace(/\u2066([^\u2066-\u2069]*)\u2069/g, (_, run) => {
          assert.doesNotMatch(run, /[\u0620-\u065f\u066e-\u06ef]/);
          return "";
        });
        assert.doesNotMatch(rtl, /[\u2066-\u2069A-Za-z]/);
        if (line !== q.title) assert.ok(line.includes("1,512.50\u00a0"));
      }
      assert.match(words.editText("openBill", { number: "12" }), /\u206612\u2069/);
    }
  }
}
const lastWords = (entry: Entry, change: Facts, options = {}) => {
  const question = view.deleteQuestion(entry, facts(change), karim, balance, options);
  return [question.undo, ...question.body.map((line) => line.key).slice(1)];
};
assert.deepEqual(lastWords(tally(), { photos: 2 }), [false, "cantUndoPhoto"]);
assert.deepEqual(lastWords(tally(), { photos: null }), [false, "cantUndo"], "not known yet");
assert.deepEqual(lastWords(tally(), { cash: true }), [false, "cantUndo"]);
assert.deepEqual(lastWords(tally(), {}, { currencyOff: true }), [false, "cantUndo"]);
const rice = [{ name: "Rice", qty_milli: 2000, unit: "bag" }];
assert.deepEqual(lastWords(tally(), { stock: rice }), [false, "stockBack", "cantUndo"]);
assert.deepEqual(lastWords(tally({ type: "payment" }), { stock: rice }), [
  false,
  "stockOut",
  "cantUndo",
]);
assert.deepEqual(lastWords(shared({ status: "pending" }), {}), [false, "seesDelete", "cantUndo"]);
assert.deepEqual(lastWords(shared({ local_pending: true, seq: -1, rev: 0 }), {}), [false, "cantUndo"]);
for (const code of ["stale_review", "review_final", "correction_conflict", "removal_conflict"]) {
  assert.equal(view.sharedRefusal(code, { ...karim, noAnswer: true }).text.key, "changedElsewhere");
  assert.equal(view.sharedRefusal(code, karim).text.key, "tooLate");
}
assert.deepEqual(
  view.deleteQuestion(tally({ note: "  " }), facts(), karim, null).body.map((line) => line.key),
  ["canUndo"],
  "no figure is better than a wrong one",
);
assert.equal(
  ask(en, view.deleteQuestion(tally({ note: null }), facts(), karim, null)).description,
  "27 Dec 2026.\nYou can undo it for a moment.",
);
assert.deepEqual(ask(en, view.requestDeleteQuestion(shared(), karim, balance)), {
  title: "Ask Karim to delete 5,000 AFN?",
  description: "It counts until Karim says yes. Then Karim owes you 7,400 AFN.",
  confirmLabel: "Send request",
  cancelLabel: "Keep it",
  destructive: false,
});
assert.deepEqual(ask(en, view.yesDeleteQuestion(shared(), karim, balance)), {
  title: "Delete 5,000 AFN for you and Karim?",
  description: "Then Karim owes you 7,400 AFN. You can’t get it back afterwards.",
  confirmLabel: "Delete",
  cancelLabel: "Keep it",
  destructive: true,
});
// A moved debt is saved like a transfer the other way round, so the question names no
// direction, and both customers in full.
for (const side of ["from", "to"] as const)
  assert.equal(
    ask(en, view.undoTransferQuestion(transfer(side), facts({ peer }), "Karim Ahmadi")).description,
    "The transfer of 5,000 AFN between Karim Ahmadi and Farid Noori is undone. Both tallies stay in the history.",
  );
assert.deepEqual(
  ask(en, view.deleteManyQuestion([tally(), tally({ amount_afn: 400 })], 1, karim, balance, true)),
  {
    title: "Delete 2 tallies?",
    description:
      "Then Karim owes you 7,000 AFN. 1 of them can’t be deleted here and stay. You can undo it for a moment.",
    confirmLabel: "Delete",
    cancelLabel: "Keep it",
    destructive: true,
  },
);

// ─── The deleted row ────────────────────────────────────────────────────────
for (const [way, action] of [
  ["undo", "undo"],
  ["again", "recordAgain"],
  [null, null],
] as const) {
  const gone = view.deletedView(way);
  assert.equal(gone.start?.action ?? null, action);
  assert.deepEqual([gone.end, gone.word], [null, "deletedHere"]);
}

// ─── Every reason and every code has a sentence ─────────────────────────────
// The compiler keeps this list complete: a new reason is an error here.
const everyReason: Record<EntryCorrectionReason, true> = {
  missing: true,
  changed: true,
  role: true,
  limited: true,
  archived: true,
  settled: true,
  shared: true,
  transfer: true,
  hawala: true,
  bill: true,
  stock: true,
  attachment: true,
  attachment_unverified: true,
  cash: true,
  atomic_move_unavailable: true,
  currency_disabled: true,
  credit_limit: true,
  pending: true,
  invalid: true,
  too_late: true,
  already_undone: true,
  is_undo: true,
  not_transfer: true,
  conversion_balance: true,
  unverified: true,
  refused: true,
  storage: true,
};
for (const reason of Object.keys(everyReason) as EntryCorrectionReason[]) {
  for (const doing of ["edit", "move", "delete", "undoDelete", "undoTransfer"] as const)
    for (const known of [{}, { date: EARLIER, from: "Karim", to: "Farid", owner: "Matee" }])
      for (const words of [en, fa, ps])
        complete(
          words.recordText(view.refusalText(reason, { doing, name: "Farid", ...known })),
          `${reason} while ${doing}`,
        );
  assert.ok(view.transferUndoStep({ status: "unavailable", reason }));
}
assert.equal(view.transferUndoStep({ status: "available" }), "open");
for (const [reason, step] of [
  ["credit_limit", "over_limit"],
  ["refused", "refused"],
  // Both are asked again now, and the answer is yes.
  ["role", "open"],
  ["shared", "open"],
] as const)
  assert.equal(view.transferUndoStep({ status: "available", previousRefusal: reason }), step);
assert.equal(view.transferUndoStep({ status: "pending" }), "going");
const refusal = (reason: EntryCorrectionReason, doing: view.RefusalContext["doing"]) =>
  view.refusalText(reason, { doing, name: "Farid" }).key;
assert.equal(refusal("missing", "delete"), "whyGone");
assert.equal(refusal("changed", "edit"), "changedElsewhere");
assert.equal(refusal("attachment", "move"), "lockMove");
assert.equal(refusal("attachment", "delete"), "cantUndoPhoto");
assert.equal(refusal("shared", "undoTransfer"), "undoShared");
assert.equal(refusal("shared", "move"), "moveWhyShared");
assert.equal(refusal("stock", "edit"), "lockBoth");
assert.equal(refusal("too_late", "undoDelete"), "restoreFailed");

// The 17 codes of a refused move have three causes. The rest shows moveFailed alone.
const moveCodes: Record<string, EditKey | null> = {
  entry_move_unsupported: null,
  entry_move_changed: null,
  entry_move_archived: "moveWhyGone",
  entry_move_settled: null,
  entry_move_hawala: null,
  entry_move_shared: "moveWhyShared",
  entry_move_stock: null,
  entry_move_attachment: null,
  entry_move_cash: null,
  entry_move_currency: null,
  entry_move_limited: null,
  bill_required: null,
  transfer_immutable: null,
  invalid_currency: null,
  invalid_entry_move: null,
  insufficient_role: null,
  credit_limit_exceeded: "overLimit",
};
for (const [code, cause] of Object.entries(moveCodes))
  assert.equal(view.moveCause(code), cause, code);

const again = new Set<string>();
const codes = [
  "invalid_correction invalid_amount invalid_direction invalid_note invalid_occurred_at",
  "correction_ineligible correction_stock correction_cash correction_conflict removal_conflict",
  "stale_review correction_wrong_party removal_wrong_party role_insufficient credit_limit_exceeded",
  "tab_closed settled_record recorded_history_final already_voided settlement_pending",
  "proposal_requester_unavailable account_changed signed_out network timeout",
  "credit_confirmation_pending",
]
  .join(" ")
  .split(" ");
for (const code of codes) {
  const refused = view.sharedRefusal(code, { name: "Karim" });
  if (refused.again) again.add(code);
  for (const words of [en, fa, ps]) complete(words.recordText(refused.text), code);
}
assert.deepEqual(
  [...again].sort(),
  [
    "account_changed",
    "correction_conflict",
    "credit_limit_exceeded",
    "removal_conflict",
    "stale_review",
  ],
  "asking again only where it can help",
);
const linked = { name: "Karim", direct: true };
assert.equal(view.sharedRefusal("correction_cash", linked).text.key, "whyLinkedDirect");
assert.equal(view.sharedRefusal("correction_cash", karim).text.key, "whyLinkedTheirs");
assert.equal(view.requestDirection(shared(), "gave"), "a_to_b");
assert.equal(view.requestDirection(shared({ by: "them" }), "gave"), "a_to_b");
assert.equal(view.requestDirection(shared({ created_by: "b" }), "gave"), "b_to_a");
assert.equal(view.requestDirection(tally(), "gave"), null);

console.log(
  `record-view: ${Object.keys(cases).length + 1} states, ${combinations} combinations of role, settled, ended and sign-in, three languages, balances and refusals ok`,
);
