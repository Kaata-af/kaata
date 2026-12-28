// What stands under an opened tally: its state, one or two sentences, and what
// can be done with it now. Every state of edit-delete-spec.md, section 3.
//
// Pure, and nothing here reads a language, a database or the clock: the row runs
// it on the first frame from what the page has already loaded, and the website
// runs the same function. lib/edit-text.ts turns the answers into words.
//
// For a shared tally it does not repeat the rules of the account. The data layer
// answers (getTallyChangeCapabilities), and this file only says it.

import type { EditKey } from "./edit-copy";
import type { EntryCorrectionReason } from "./entry-correction-model";
import { isTransferUndoEntry } from "./entry-correction-ids";
import { balanceContribution } from "./export/shared-record";
import { toMinorUnits } from "./money";
import { directionFor, entryTypeFor, otherRole } from "./tabs/direction";
import type { TabReplacement, TabRole } from "./tabs/types";
import { wireToMinor } from "./tabs/wire";
import type { Entry } from "./types";

// ─── Words with values ──────────────────────────────────────────────────────

/** "gave" is the outgoing side of the person who reads it. */
export type Side = "gave" | "received";
/** Hundredths, without a sign. */
export type Money = { minor: number; currency: string };

/** One value of a sentence, not yet written in a language. */
export type RecordValue =
  | { text: string }
  | { money: Money }
  /** Side and amount, for example "I gave 5,000 AFN", in the shop's own words. */
  | { tally: Money & { side: Side } }
  | { side: Side }
  | { date: number }
  /** Date with the time, where only the time is different. */
  | { moment: number }
  /** Another text of edit-copy, for example "the owner of this kaata". */
  | { word: EditKey };

export type RecordText = { key: EditKey; values?: Readonly<Record<string, RecordValue>> };

// ─── What the page knows about one tally ────────────────────────────────────

export type StockFact = { name: string; qty_milli: number; unit: string };

export type MoveFact = {
  /** The customer it goes to. */
  name: string;
  personId: string | null;
  /** "going": on its way. "later": waits for internet. "failed": refused, it stays here. */
  state: "going" | "later" | "failed";
  /** Why it was refused: the server's code or an EntryCorrectionReason. */
  code?: string | null;
};

/** The other side of a transfer. */
export type PeerFact = Money & {
  personId: string;
  name: string;
  /** Both sides belong to this customer: a change from one currency to another. */
  same: boolean;
  /** With `same`: this other side is what it was changed from. Left out, the
   *  side the transfer went out from is. */
  first?: boolean;
};

export type SourceFact = {
  kind: "bill" | "hawala";
  /** null while the bill or hawala is not on this phone. */
  id: string | null;
  number: string | null;
};

export type TransferUndoStep =
  | "open"
  | "going"
  | "undone"
  /** The server said no the last time. Trying once more can work. */
  | "over_limit"
  | "refused"
  /** No for good. */
  | "blocked"
  | "spent"
  | "shared"
  | "later"
  | "removed";

export type TransferUndoFact = {
  step: TransferUndoStep;
  /** The day it was undone. On the transfer that undid another one: that one's day. */
  at: number | null;
};

/** Everything an opened row needs, read together with the rows (lib/entry-facts.ts). */
export type EntryFacts = {
  recurringConflict?: import("./recurring-tally-conflict-types").RecurringTallyConflict;
  stock: readonly StockFact[];
  /** Marked in the cash book, or counted there. */
  cash: boolean;
  /** null while the number is not known. */
  photos: number | null;
  move: MoveFact | null;
  peer: PeerFact | null;
  /** The bill or hawala it came from. null for somebody who may not open the books. */
  source: SourceFact | null;
  undo: TransferUndoFact | null;
  /** "open": a filled-in form of Record again waits. "left": the new one is saved,
   *  this old one still has to go. */
  draft: "open" | "left" | null;
  /** After a correction: the tally that counts now, and the one from before. */
  newer: (Money & { id: string; date: number }) | null;
  older: (Money & { id: string }) | null;
  /** The code of my own last change or request that did not get through
   *  (listFailedCorrections). It is told until it is closed or a newer one goes out. */
  refused: string | null;
  /** What it was: a change or a deletion without asking. Left out: a request. */
  refusedDirect?: "replace" | "remove" | null;
  /** Closes the sentence about it (dismissFailedCorrection). */
  refusedId?: string | null;
};

export const NO_FACTS: EntryFacts = Object.freeze({
  stock: Object.freeze([]) as readonly StockFact[],
  cash: false,
  photos: null,
  move: null,
  peer: null,
  source: null,
  undo: null,
  draft: null,
  newer: null,
  older: null,
  refused: null,
});

// ─── What the page knows about the account and the person ───────────────────

/** What the data layer answers for one shared tally. */
export type TallyChange = {
  edit: "direct" | "ask" | null;
  remove: "direct" | "ask" | null;
  reason?: string | null;
  /** Why only one of the two is missing. */
  editReason?: string | null;
  removeReason?: string | null;
};

export type SharedAccount = {
  /** When the shared account ended, or null while it is open. */
  ended: number | null;
  /** tallyChange of lib/tally-change.ts, already bound to this account and person. */
  change: (entry: Entry, facts: EntryFacts) => TallyChange;
};

/** The account a tally belongs to. Keep the object the same between renders. */
export type RecordAccount = {
  /** The customer, as short as lib/edit-text.ts shortName makes it. */
  name: string;
  /** The owner's name, or null if this phone does not know it. */
  owner: string | null;
  /** The customer was taken off the list. */
  removed: boolean;
  /** A new tally can be written for this customer. No, where only the other side writes. */
  writable: boolean;
  /** New tallies go into a shared account, and this phone lost its sign-in. */
  signedOut: boolean;
  /** "before": a private tally from before the account was shared. */
  shared: SharedAccount | "before" | null;
};

export type RecordRight = "write" | "amend" | "delete" | "books";
/** One short string, so that a row can stay memo. Made by recordRights. */
export type RecordRights = string;

export function recordRights(can: Readonly<Record<RecordRight, boolean>>): RecordRights {
  return (["write", "amend", "delete", "books"] as const).filter((right) => can[right]).join(" ");
}

function may(rights: RecordRights, right: RecordRight): boolean {
  return rights.split(" ").includes(right);
}

// ─── The answer ─────────────────────────────────────────────────────────────

/** Each one is also the key of its word in edit-copy. */
export type RecordAction = Extract<
  EditKey,
  | "edit"
  | "delete"
  | "undo"
  | "askCorrect"
  | "askDelete"
  | "takeBack"
  | "recordCorrection"
  | "recordAgain"
  | "goOn"
  | "accept"
  | "reject"
  | "keepOld"
  | "useNew"
  | "keep"
  | "yesDelete"
  | "undoTransfer"
  | "newTransfer"
  | "openBill"
  | "openHawala"
  | "openPerson"
  | "showNew"
  | "showOld"
  | "askAgain"
  | "bringBack"
  | "signIn"
  | "close"
>;

export type RecordButton = {
  action: RecordAction;
  values?: Readonly<Record<string, RecordValue>>;
  /** What it opens: a customer, a tally, a bill or a hawala. null: only its book.
   *  With "close": the request whose sentence goes. */
  target?: string | null;
};

/** Only what makes something disappear is red, and it always has the bin. */
export function isRedAction(action: RecordAction): boolean {
  return action === "delete" || action === "askDelete" || action === "yesDelete";
}

export type RecordPill =
  | "sending"
  | "pending"
  | "accepted"
  | "rejected"
  | "recorded"
  | "corrected"
  | "undone"
  | "fix"
  | "drop"
  | "notSent";

export type RecordState =
  | "notSent"
  | "rejectedMine"
  | "rejectedTheirs"
  | "pendingTheirs"
  | "pendingMine"
  | "sending"
  | "answering"
  | "changing"
  | "replaced"
  | "ended"
  | "settled"
  | "opening"
  | "beforeSharing"
  | "bill"
  | "hawala"
  | "transfer"
  | "conversion"
  | "transferLater"
  | "undoGoing"
  | "undone"
  | "undoes"
  | "undoRefused"
  | "undoGone"
  | "removed"
  | "moving"
  | "moveFailed"
  | "recordedMine"
  | "recordedTheirs"
  | "readOnly"
  | "fixMine"
  | "fixTheirs"
  | "dropMine"
  | "dropTheirs"
  | "accepted"
  | "acceptedStock"
  | "acceptedCash"
  | "acceptedLinked"
  | "requestRefused"
  | "private"
  | "deleted";

export type CompareLine = {
  field: Extract<EditKey, "amount" | "side" | "date" | "note">;
  /** null: there was nothing, or nothing is left. */
  before: RecordValue | null;
  after: RecordValue | null;
};
/** Only what differs, told from the side of the person who reads it. */
export type RecordComparison = { title: RecordText; lines: readonly CompareLine[] };

export type RecordView = {
  state: RecordState;
  pill: RecordPill | null;
  /** At most two sentences. */
  reasons: readonly RecordText[];
  compare: RecordComparison | null;
  /** By how much my balance changes if the waiting request is granted, in signed
   *  hundredths. null without a request. Add it to the balance on the screen and
   *  say the sum with balanceText. */
  change: number | null;
  /** The quiet link behind the reason, for example Show the old one. */
  link: RecordButton | null;
  /** The cross behind the first reason: a refusal that was read can go. */
  close: RecordButton | null;
  start: RecordButton | null;
  end: RecordButton | null;
  /** The word that stands at the end instead of a button. */
  word: EditKey | null;
  /** Reject and Accept of a new tally: the two pills, not the bar. */
  pills: boolean;
};

type Plan = Pick<RecordView, "state"> &
  Partial<RecordView> & {
    /** The data layer says that this person may not change it. */
    denied?: boolean;
  };

const button = (action: RecordAction): RecordButton => ({ action });
const text = (key: EditKey, values?: RecordText["values"]): RecordText =>
  values ? { key, values } : { key };
const record = button("recordCorrection");

function shown({ denied: _, ...plan }: Plan): RecordView {
  return {
    pill: null,
    reasons: [],
    compare: null,
    change: null,
    link: null,
    close: null,
    start: null,
    end: null,
    word: null,
    pills: false,
    ...plan,
  };
}

// ─── Reading a tally ────────────────────────────────────────────────────────

export function moneyOf(entry: Entry): Money {
  return { minor: Math.abs(toMinorUnits(entry.amount_afn)), currency: entry.currency ?? "" };
}

export function sideOf(entry: Pick<Entry, "type">): Side {
  return entry.type === "debt" ? "gave" : "received";
}

/** "I gave 5,000 AFN". */
export function tallyValue(entry: Entry): RecordValue {
  return { tally: { ...moneyOf(entry), side: sideOf(entry) } };
}

/** It has a place in the shared account. The phone keeps -1 for one that has not
 *  left it, the website leaves the number out. */
export function reachedAccount(tab: { seq?: number }): boolean {
  return (tab.seq ?? 0) > 0;
}

/** My party on the shared account, from the tally alone. */
function myRole(entry: Entry): TabRole | null {
  const tab = entry.tab;
  if (!tab?.created_by) return null;
  return tab.by === "me" ? tab.created_by : otherRole(tab.created_by);
}

/** A new tally of theirs that waits for my yes or no. In an account that only sends
 *  notifications nobody is asked, and an unknown one never pretends to ask. */
export function asksForAnswer({ tab }: Entry): boolean {
  return (
    !!tab &&
    tab.by === "them" &&
    tab.status === "pending" &&
    !tab.voided &&
    !tab.local_pending &&
    tab.recording_mode_known !== 0 &&
    (tab.recording_mode ?? "review") === "review"
  );
}

/** Who waits for an answer about this tally: "me" if I asked. */
export function requestOn(
  entry: Entry,
): { by: "me" | "them"; kind: "correction" | "removal"; sending: boolean } | null {
  const tab = entry.tab;
  if (!tab || tab.voided) return null;
  const role = myRole(entry);
  if (tab.proposal && role)
    return {
      by: tab.proposal.requested_by === role ? "me" : "them",
      kind: tab.proposal.kind,
      sending: tab.proposal.local_pending === true,
    };
  return tab.removal_request_by
    ? { by: tab.removal_request_by, kind: "removal", sending: tab.local_pending }
    : null;
}

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

function compareProposal(entry: Entry): Pick<RecordView, "compare" | "change"> {
  const proposal = entry.tab?.proposal;
  const counted = toMinorUnits(balanceContribution(entry));
  // -0 would print as an amount somewhere: 0 - x never gives it.
  if (!proposal || proposal.kind === "removal" || !myRole(entry))
    return { compare: null, change: 0 - counted };
  const { type, minor, lines } = compareTerms(entry, proposal.replacement);
  return {
    compare: { title: text("fixOut"), lines },
    change: (type === "debt" ? minor : -minor) - counted,
  };
}

function compareTerms(entry: Entry, replacement: TabReplacement) {
  const role = myRole(entry) ?? "a";
  const old = moneyOf(entry);
  const minor = wireToMinor(replacement.amount);
  const type = entryTypeFor(role, replacement.direction);
  const lines: CompareLine[] = [];
  if (minor !== old.minor)
    lines.push({
      field: "amount",
      before: { money: old },
      after: { money: { minor, currency: old.currency } },
    });
  if (type !== entry.type)
    lines.push({
      field: "side",
      before: { side: sideOf(entry) },
      after: { side: sideOf({ type }) },
    });
  if (replacement.occurred_at_ms !== entry.created_at) {
    const day = !sameDay(replacement.occurred_at_ms, entry.created_at);
    const value = (ms: number): RecordValue => (day ? { date: ms } : { moment: ms });
    lines.push({
      field: "date",
      before: value(entry.created_at),
      after: value(replacement.occurred_at_ms),
    });
  }
  const [note, newNote] = [entry.note?.trim() ?? "", replacement.note?.trim() ?? ""];
  if (note !== newNote)
    lines.push({
      field: "note",
      before: note ? { text: note } : null,
      after: newNote ? { text: newNote } : null,
    });
  return { type, minor, lines };
}

// ─── Shared tallies ─────────────────────────────────────────────────────────

const productCodes: readonly string[] = ["correction_stock", "correction_cash"];
const roleCodes: readonly string[] = ["role", "role_insufficient", "insufficient_role"];
/** Asking once more can work. Every other refusal shows the state it is about. */
const askAgainCodes: readonly string[] = [
  "correction_conflict",
  "removal_conflict",
  "stale_review",
  "credit_limit_exceeded",
  "account_changed",
];

function sharedPlan(
  entry: Entry,
  facts: EntryFacts,
  settled: number | null,
  account: RecordAccount,
): Plan {
  const tab = entry.tab!;
  const mine = tab.by === "me";
  const name: RecordValue = { text: account.name };
  const shared = account.shared === "before" ? null : account.shared;
  const change: TallyChange = shared?.change(entry, facts) ?? { edit: null, remove: null };
  const edit =
    change.edit === "direct" ? button("edit") : change.edit === "ask" ? button("askCorrect") : null;
  const remove =
    change.remove === "direct"
      ? button("delete")
      : change.remove === "ask"
        ? button("askDelete")
        : null;

  if (tab.voided) {
    const { newer } = facts;
    if (!tab.replaced_by_entry_id) return deletedView(null);
    return {
      state: "replaced",
      pill: "corrected",
      reasons: newer
        ? [text("replaced", { amount: { money: newer }, date: { date: newer.date } })]
        : [],
      start: newer ? { action: "showNew", target: newer.id } : null,
    };
  }

  // 3.1: still open, or it never counted. Before "ended", because the server
  // still takes an answer and a deletion there.
  if (tab.status === "disputed")
    return mine
      ? {
          state: "rejectedMine",
          pill: "rejected",
          reasons: [text("rejectedThem", { name })],
          start: button("recordAgain"),
        }
      : { state: "rejectedTheirs", pill: "rejected", reasons: [text("rejectedMe")] };
  // Never on the server yet, against an answer of mine that has not left.
  const unsent = tab.local_pending && !reachedAccount(tab);
  if (asksForAnswer(entry))
    return {
      state: "pendingTheirs",
      pill: "pending",
      reasons: [text("whyPendingTheirs", { name })],
      start: button("reject"),
      end: button("accept"),
      pills: true,
    };
  // My change is saved on this phone and has not reached the account. Until then
  // the old one counts, and it can still be called back (withdrawDirectChange).
  if (tab.direct_change) {
    const { action, replacement } = tab.direct_change;
    if (action === "remove")
      return {
        state: "changing",
        pill: "sending",
        reasons: [text("whyDeleting")],
        start: button("undo"),
      };
    const lines = replacement ? compareTerms(entry, replacement).lines : [];
    return {
      state: "changing",
      pill: "sending",
      reasons: lines.length ? [] : [text("whySending")],
      compare: lines.length ? { title: text("whySending"), lines } : null,
      end: button("takeBack"),
    };
  }
  if (mine && (unsent || tab.status === "pending")) {
    // It is leaving this phone at this moment. A moment later it waits for an answer
    // like any other, so its buttons stay where they are instead of leaving and
    // coming back. Without internet the write says that it needs some.
    const leaving = unsent && tab.dispatch_pending && change.reason === "local_pending";
    const book = leaving || (remove && !edit) ? bookReason(entry, facts, change) : [];
    const fix = leaving && !book.length ? button("edit") : edit;
    const drop = leaving ? button("delete") : remove;
    // The amount from before, while the invitation is open: nobody sees it yet.
    const why = change.removeReason === "join_required" ? "whyNotJoined" : "whyPendingMine";
    return {
      state: unsent ? "sending" : "pendingMine",
      pill: unsent || tab.local_pending ? "sending" : "pending",
      reasons: [unsent ? text("whySending") : text(why, { name }), ...book],
      start: fix ?? (drop || refusedRole(change) ? null : record),
      end: drop,
      denied: refusedRole(change),
    };
  }

  // 3.2: closed for good.
  if (shared?.ended != null)
    return {
      state: "ended",
      pill: pillOf(tab.status),
      reasons: [text("whyClosed", { date: { date: shared.ended } })],
      start: record,
    };
  if (settled != null || change.reason === "settled_record")
    return {
      state: "settled",
      pill: pillOf(tab.status),
      reasons: settled != null ? [text("whySettled", { date: { date: settled } })] : [],
      start: record,
    };

  // 3.3: what kind it is.
  const request = requestOn(entry);
  if (request) {
    const terms = compareProposal(entry);
    const fix = request.kind === "correction";
    if (request.by === "me")
      return {
        state: fix ? "fixMine" : "dropMine",
        pill: fix ? "fix" : "drop",
        ...terms,
        reasons: [
          request.sending ? text("whySending") : text(fix ? "fixOutWait" : "dropOut", { name }),
        ],
        end: button("takeBack"),
      };
    if (terms.compare) terms.compare = { ...terms.compare, title: text("fixIn", { name }) };
    return {
      state: fix ? "fixTheirs" : "dropTheirs",
      pill: fix ? "fix" : "drop",
      ...terms,
      reasons: fix ? [] : [text("dropIn", { name })],
      start: button(fix ? "keepOld" : "keep"),
      end: button(fix ? "useNew" : "yesDelete"),
    };
  }

  const pill = pillOf(tab.status);
  // My answer to their tally, or a deletion of mine, is still on this phone.
  if (tab.local_pending)
    return {
      state: "answering",
      pill: "sending",
      reasons: [text("whySending")],
      start: edit ?? (remove ? null : record),
      end: remove,
    };

  if (edit || remove) {
    const book = edit ? [] : bookReason(entry, facts, change);
    if (tab.status === "recorded")
      return {
        state: mine ? "recordedMine" : "recordedTheirs",
        pill,
        reasons: book,
        start: edit,
        end: remove,
      };
    if (book.length)
      return {
        state: facts.stock.length ? "acceptedStock" : "acceptedCash",
        pill,
        reasons: book,
        end: remove,
      };
    // What it says comes from refusalOn, as for every other tally.
    if (facts.refused && !facts.refusedDirect)
      return productCodes.includes(facts.refused)
        ? { state: "acceptedLinked", pill, end: remove }
        : {
            state: "requestRefused",
            pill,
            start: askAgainCodes.includes(facts.refused) && edit ? button("askAgain") : edit,
            end: remove,
          };
    return {
      state: "accepted",
      pill,
      reasons: facts.older ? [text("corrected", { amount: { money: facts.older } })] : [],
      link: facts.older ? { action: "showOld", target: facts.older.id } : null,
      start: edit,
      end: remove,
    };
  }

  // The data layer allows neither. There is still a way: a new tally.
  if (refusedRole(change))
    return { state: tab.status === "recorded" ? "recordedMine" : "accepted", pill, denied: true };
  if (!account.writable || change.reason === "one_way_read_only")
    return { state: "readOnly", pill, reasons: [text("whyReadOnly", { name })] };
  if (tab.kind === "opening" && change.reason !== "written_by_other_side")
    return { state: "opening", pill, reasons: [text("whyOpening")], start: record };
  return {
    state: tab.status === "recorded" ? (mine ? "recordedMine" : "recordedTheirs") : "accepted",
    pill,
    reasons: mine ? [] : [text("whyRecordedTheirs", { name })],
    start: record,
  };
}

/**
 * My last change, deletion or request, if the account did not take it. The tally is
 * still what it was, so somebody who went on with the new amount has to hear it: on
 * the closed row the first sentence, on the opened one all of them. Nothing, where a
 * newer one is on its way or the tally does not count any more.
 */
export function refusalOn(entry: Entry, facts: EntryFacts, name: string): readonly RecordText[] {
  const { tab } = entry;
  const { refused: code, refusedDirect: direct } = facts;
  if (!code || !tab || tab.voided || tab.status === "disputed") return [];
  if (tab.direct_change || requestOn(entry)) return [];
  const who = { name: { text: name } };
  if (code === "request_unaccepted") return [text("requestUnaccepted")];
  if (code === "request_ended" || code === "request_expired" || (!direct && code === "tab_closed"))
    return [text("requestEnded")];
  if (code === "account_changed") return [text(direct ? "otherSignInDirect" : "otherSignIn")];
  const accepted = tab.status === "accepted";
  const first = text(
    direct === "remove" ? "deleteNotSent" : direct ? "changeNotSent" : "fixNotSent",
  );
  if (direct !== "remove" && productCodes.includes(code))
    return [first, accepted ? text("whyLinkedTheirs", who) : text("whyLinkedDirect")];
  if (code === "credit_limit_exceeded") return [first, text("overLimit", who)];
  // It waited here while the other side said yes.
  return direct && accepted ? [first, text("tooLate", who)] : [first];
}

/** The refusal stands before everything else the row says, and takes the place of a
 *  sentence that would be wrong beside it. */
function withRefusal(
  view: RecordView,
  entry: Entry,
  facts: EntryFacts,
  account: RecordAccount,
): RecordView {
  const lost = refusalOn(entry, facts, account.name);
  if (!lost.length) return view;
  const others = view.reasons.filter(({ key }) => key !== "whyPendingMine" && key !== "corrected");
  const [first, cause] = lost;
  const linked = cause?.key === "whyLinkedDirect" || cause?.key === "whyLinkedTheirs";
  const shown = {
    ...view,
    link: null,
    close: facts.refusedId ? ({ action: "close", target: facts.refusedId } as const) : null,
  };
  // Changing it would be refused again. The sentence that says to delete it instead is
  // enough, and stands only where that works.
  if (linked && view.end && isRedAction(view.end.action))
    return { ...shown, reasons: [cause], start: null };
  return {
    ...shown,
    reasons: others.length ? [first, others[0]] : linked ? [first] : lost,
  };
}

/** Both buttons are missing because of what this person may do. */
function refusedRole({ edit, remove, reason }: TallyChange): boolean {
  return !edit && !remove && !!reason && roleCodes.includes(reason);
}

/** My products or my cash book keep it from being edited. It can still go. */
function bookReason(entry: Entry, facts: EntryFacts, change: TallyChange): RecordText[] {
  const direct = change.remove === "direct";
  if (facts.stock.length) return [text(direct ? "whyStockDirect" : "whyStockMine")];
  if (facts.cash || entry.receipt_method != null)
    return [text(direct ? "whyCashDirect" : "whyCashMine")];
  return [];
}

function pillOf(status: "pending" | "accepted" | "disputed" | "recorded"): RecordPill {
  return status === "disputed" ? "rejected" : status;
}

// ─── Private tallies ────────────────────────────────────────────────────────

function transferPlan(entry: Entry, facts: EntryFacts, account: RecordAccount): Plan {
  const { peer } = facts;
  const here: RecordValue = { text: account.name };
  const there: RecordValue | null = peer ? { text: peer.name } : null;
  const out = entry.transfer_side === "from";
  const open: RecordButton | null =
    peer && !peer.same
      ? { action: "openPerson", target: peer.personId, values: { name: { text: peer.name } } }
      : null;
  const at = facts.undo?.at ?? null;

  if (isTransferUndoEntry(entry.transfer_id, entry.transfer_side, entry.id))
    return {
      state: "undoes",
      pill: "undone",
      reasons: at == null ? [] : [text("isUndo", { date: { date: at } })],
      start: open,
    };
  switch (facts.undo?.step ?? "open") {
    case "going":
      return { state: "undoGoing", pill: "undone", reasons: [text("undoing")], start: open };
    case "undone":
      return {
        state: "undone",
        pill: "undone",
        reasons: at == null ? [] : [text("undone", { date: { date: at } })],
        start: button("recordAgain"),
      };
    case "later":
      return { state: "transferLater", reasons: [text("undoLater")], start: open };
    case "removed":
      return {
        state: "removed",
        reasons: there ? [text("whyRemoved", { name: there })] : [],
        start: { action: "bringBack", target: peer?.personId ?? null },
      };
    case "shared":
      return {
        state: "undoGone",
        reasons: there ? [text("undoShared", { name: there })] : [],
        start: record,
      };
    case "spent":
      return { state: "undoGone", reasons: [text("undoBalance")], start: record };
    case "over_limit":
    case "refused":
    case "blocked": {
      // A change from one currency to another has no other customer to send it to.
      if (peer?.same) {
        if (facts.undo?.step === "blocked")
          return { state: "undoGone", reasons: [text("undoBalance")], start: record };
        break;
      }
      const reasons: RecordText[] = [];
      // Undoing puts the money back on the account it was taken to.
      if (facts.undo?.step === "over_limit")
        reasons.push(text("overLimit", { name: (out ? there : here) ?? here }));
      if (there)
        reasons.push(
          text("undoRefused", out ? { from: here, to: there } : { from: there, to: here }),
        );
      return {
        state: "undoRefused",
        reasons,
        start: button("newTransfer"),
        end: facts.undo?.step === "blocked" ? null : button("undoTransfer"),
      };
    }
    case "open":
  }
  if (peer?.same) {
    const mine: RecordValue = { money: moneyOf(entry) };
    const other: RecordValue = { money: peer };
    const otherFirst = peer.first ?? !out;
    return {
      state: "conversion",
      reasons: [
        ...(facts.undo?.step === "over_limit" ? [text("overLimit", { name: here })] : []),
        text("conversion", otherFirst ? { from: other, to: mine } : { from: mine, to: other }),
      ],
      end: button("undoTransfer"),
    };
  }
  return {
    state: "transfer",
    // A debt that moved is saved like a transfer the other way round, so "from" or "to"
    // would be wrong for one of them. The amount already says who gave.
    reasons: there ? [text("transferWith", { name: there })] : [],
    start: open,
    end: button("undoTransfer"),
  };
}

function privatePlan(
  entry: Entry,
  facts: EntryFacts,
  settled: number | null,
  account: RecordAccount,
): Plan {
  // Asked for first: opening the bill or the hawala works in every case.
  const source =
    entry.hawala_id != null ? "hawala" : entry.bill_balance ? "bill" : (facts.source?.kind ?? null);
  if (source) {
    const number = facts.source?.number ?? null;
    const values = { number: { text: number ?? "" } };
    const hawala = source === "hawala";
    return {
      state: source,
      reasons: number ? [text(hawala ? "whyHawala" : "whyBill", values)] : [],
      start: {
        action: hawala ? "openHawala" : "openBill",
        target: facts.source?.id ?? entry.hawala_id ?? null,
        values,
      },
    };
  }
  // A customer who is off the list can't get a new tally either.
  const removed: Plan = {
    state: "removed",
    reasons: [text("whyRemoved", { name: { text: account.name } })],
    start: { action: "bringBack", target: null },
  };
  if (account.shared === "before")
    return { state: "beforeSharing", reasons: [text("whyPreLink")], start: record };
  if (settled != null)
    return account.removed
      ? removed
      : {
          state: "settled",
          reasons: [text("whySettled", { date: { date: settled } })],
          start: record,
        };
  if (entry.transfer_id && !account.removed) return transferPlan(entry, facts, account);
  if (account.removed) return removed;

  const { move } = facts;
  const own = { start: button("edit"), end: button("delete") };
  if (!move) return { state: "private", ...own };
  const name: RecordValue = { text: move.name };
  if (move.state !== "failed")
    return {
      state: "moving",
      reasons: [text(move.state === "going" ? "whyMoving" : "whyMovingLater", { name })],
      start: move.personId
        ? { action: "openPerson", target: move.personId, values: { name } }
        : null,
    };
  const cause = moveCause(move.code);
  return {
    state: "moveFailed",
    reasons: [text("moveFailed", { name }), ...(cause ? [text(cause, { name })] : [])],
    ...own,
  };
}

// ─── Rights ─────────────────────────────────────────────────────────────────

const amend: readonly RecordRight[] = ["amend"];
const remove: readonly RecordRight[] = ["delete"];
const write: readonly RecordRight[] = ["write"];
const books: readonly RecordRight[] = ["books"];
const anyone: readonly RecordRight[] = [];

const needs: Record<RecordAction, readonly RecordRight[]> = {
  edit: amend,
  delete: remove,
  undo: remove,
  askCorrect: remove,
  askDelete: remove,
  askAgain: remove,
  takeBack: remove,
  useNew: remove,
  yesDelete: remove,
  accept: amend,
  reject: amend,
  keepOld: amend,
  keep: amend,
  bringBack: amend,
  recordCorrection: write,
  recordAgain: write,
  goOn: write,
  undoTransfer: write,
  newTransfer: write,
  openBill: books,
  openHawala: books,
  openPerson: anyone,
  showNew: anyone,
  showOld: anyone,
  signIn: anyone,
  close: anyone,
};

function withRights(
  view: RecordView,
  rights: RecordRights,
  account: RecordAccount,
  denied = false,
): RecordView {
  const allowed = (item: RecordButton | null) => {
    if (!item) return null;
    if (item.action === "recordCorrection" && !account.writable) return null;
    return needs[item.action].every((right) => may(rights, right)) ? item : null;
  };
  const start = allowed(view.start);
  const end = allowed(view.end);
  if (!denied && (start || end || !(view.start || view.end))) return { ...view, start, end };

  const owner: RecordValue = account.owner ? { text: account.owner } : { word: "ownerWord" };
  const wall = (reason: RecordText, way: RecordButton | null = null): RecordView => ({
    ...view,
    reasons: [reason],
    start: way,
    end: null,
    pills: false,
  });
  if (view.state === "bill") return wall(text("whyBillClosed", { owner }));
  if (view.state === "hawala") return wall(text("whyHawalaClosed", { owner }));
  if (!may(rights, "write") || account.removed) return wall(text("whyView", { owner }));
  return account.writable
    ? wall(text("whyAdd", { owner }), record)
    : wall(text("whyReadOnly", { name: { text: account.name } }));
}

const openers: readonly RecordAction[] = [
  "openPerson",
  "openBill",
  "openHawala",
  "showNew",
  "showOld",
];

/**
 * What an opened tally shows. `settled` is the day its account was settled, or
 * null while it is still open; `account` says whose tally it is.
 */
export function recordView(
  entry: Entry,
  facts: EntryFacts,
  rights: RecordRights,
  settled: number | null,
  account: RecordAccount,
): RecordView {
  const plan = entry.tab
    ? sharedPlan(entry, facts, settled, account)
    : privatePlan(entry, facts, settled, account);
  let view = shown(plan);
  // A tally that is being recorded again. Until then the old one counts.
  if (facts.draft && view.end?.action === "delete")
    view = {
      ...view,
      reasons: [text(facts.draft === "open" ? "againOpen" : "againLeft")],
      start: facts.draft === "open" ? button("goOn") : null,
    };
  view = withRights(view, rights, account, plan.denied);
  const sends = (item: RecordButton | null) => !!item && !openers.includes(item.action);
  if (account.signedOut && account.shared && (sends(view.start) || sends(view.end)))
    view = {
      ...view,
      reasons: [text("signedOut")],
      start: button("signIn"),
      end: null,
      pills: false,
    };
  const conflict = facts.recurringConflict;
  if (!entry.tab && conflict && conflict.entryId === entry.id) {
    const amount = (version: typeof conflict.accepted) => ({
      money: {
        minor: Math.abs(toMinorUnits(version.amountAfn)),
        currency: version.currency ?? "",
      },
    });
    view = {
      ...view,
      reasons: [
        text("tallyFirst", {
          accepted: amount(conflict.accepted),
          attempted: amount(conflict.attempted),
        }),
        ...view.reasons,
      ],
    };
  }
  return withRefusal(view, entry, facts, account);
}

/** A tally that never reached the other side. It lives in the "Not sent" fold and
 *  is not an entry of the account (lib/tabs/not-sent.ts). */
export function notSentView(
  refusalCode: string | null,
  rights: RecordRights,
  account: RecordAccount,
): RecordView {
  const name: RecordValue = { text: account.name };
  return withRights(
    shown({
      state: "notSent",
      pill: "notSent",
      reasons: [
        text("notSent", { name }),
        ...(refusalCode === "credit_limit_exceeded" ? [text("overLimit", { name })] : []),
      ],
      start: button("recordAgain"),
      end: button("delete"),
    }),
    rights,
    account,
  );
}

/**
 * The row of a tally that was just deleted. It keeps its place until the next
 * visit. "again" is for a shared one, which can only be written once more.
 */
export function deletedView(way: "undo" | "again" | null): RecordView {
  return shown({
    state: "deleted",
    start: way === "undo" ? button("undo") : way === "again" ? button("recordAgain") : null,
    word: "deletedHere",
  });
}

// ─── The balance afterwards ─────────────────────────────────────────────────

/** "Then Karim owes you 7,400 AFN". Positive: they owe me, as everywhere. */
export function balanceText(name: string, minor: number, currency: string): RecordText {
  if (minor === 0) return text("thenEven");
  return text(minor > 0 ? "thenTheyOwe" : "thenYouOwe", {
    name: { text: name },
    amount: { money: { minor: Math.abs(minor), currency } },
  });
}

/** The balance on the screen without these tallies, in signed hundredths. A tally
 *  that is not in that balance (no answer yet, rejected) changes nothing. */
export function balanceWithout(balanceMinor: number, entries: readonly Entry[]): number {
  let left = balanceMinor;
  for (const entry of entries) left -= toMinorUnits(balanceContribution(entry));
  if (!Number.isSafeInteger(left)) throw new RangeError("Balance exceeds safe cents range");
  return left;
}

// ─── Questions ──────────────────────────────────────────────────────────────

export type RecordQuestion = {
  title: RecordText;
  /** Which tally it is: its day and the first line of its note. A bill says before
   *  that whose it is and how much. */
  about: { lead?: readonly RecordValue[]; date: number; note: string | null } | null;
  body: readonly RecordText[];
  confirm: Extract<
    EditKey,
    "delete" | "sendRequest" | "undoTransfer" | "removeFromList" | "undoAdjust"
  >;
  /** Filled red, and it needs its moment before it takes a press. */
  red: boolean;
  /** Delete it in a way that can be undone (deleteEntryWithUndo). */
  undo: boolean;
};

/** The account's balance in signed hundredths, or null when it is not sure that
 *  the tallies on the screen add up to it. Then the question leaves it out. */
export type BalanceNow = { minor: number; currency: string } | null;

function firstLine(note: string | null): string | null {
  return note?.trim().split(/\r?\n/, 1)[0]?.trim() || null;
}

const after = (name: string, balance: BalanceNow, minor: number): RecordText[] =>
  balance ? [balanceText(name, minor, balance.currency)] : [];

/** Decided once, from what is known before the question opens. */
export function canUndoDelete(
  entry: Entry,
  facts: EntryFacts,
  options: { currencyOff?: boolean } = {},
): boolean {
  return (
    !entry.tab && facts.photos === 0 && !facts.cash && !facts.stock.length && !options.currencyOff
  );
}

export function deleteQuestion(
  entry: Entry,
  facts: EntryFacts,
  account: Pick<RecordAccount, "name">,
  balance: BalanceNow,
  options: { currencyOff?: boolean } = {},
): RecordQuestion {
  const undo = canUndoDelete(entry, facts, options);
  return {
    title: text("askDeleteTally", { what: tallyValue(entry) }),
    about: { date: entry.created_at, note: firstLine(entry.note) },
    body: [
      ...after(account.name, balance, balance ? balanceWithout(balance.minor, [entry]) : 0),
      ...(facts.stock.length ? [text(entry.type === "debt" ? "stockBack" : "stockOut")] : []),
      ...(entry.tab && reachedAccount(entry.tab)
        ? [text("seesDelete", { name: { text: account.name } })]
        : []),
      text(undo ? "canUndo" : facts.photos ? "cantUndoPhoto" : "cantUndo"),
    ],
    confirm: "delete",
    red: true,
    undo,
  };
}

/** `left`: how many of the chosen ones are locked and stay. */
export function deleteManyQuestion(
  entries: readonly Entry[],
  left: number,
  account: Pick<RecordAccount, "name">,
  balance: BalanceNow,
  undo: boolean,
): RecordQuestion {
  const [only] = entries;
  return {
    // One that was chosen is asked about by its amount, like from its own row.
    ...(entries.length === 1
      ? {
          title: text("askDeleteTally", { what: tallyValue(only) }),
          about: { date: only.created_at, note: firstLine(only.note) },
        }
      : {
          title: text("deleteMany", { count: { text: String(entries.length) } }),
          about: null,
        }),
    body: [
      ...after(account.name, balance, balance ? balanceWithout(balance.minor, entries) : 0),
      ...(left > 0 ? [text("manyLeft", { count: { text: String(left) } })] : []),
      text(undo ? "canUndo" : "cantUndo"),
    ],
    confirm: "delete",
    red: true,
    undo,
  };
}

export function requestDeleteQuestion(
  entry: Entry,
  account: Pick<RecordAccount, "name">,
  balance: BalanceNow,
): RecordQuestion {
  const name: RecordValue = { text: account.name };
  return {
    title: text("askRequestDelete", { name, amount: { money: moneyOf(entry) } }),
    about: null,
    body: [
      text("askRequestDeleteBody", { name }),
      ...after(account.name, balance, balance ? balanceWithout(balance.minor, [entry]) : 0),
    ],
    confirm: "sendRequest",
    red: false,
    undo: false,
  };
}

export function yesDeleteQuestion(
  entry: Entry,
  account: Pick<RecordAccount, "name">,
  balance: BalanceNow,
): RecordQuestion {
  return {
    title: text("askYesDelete", {
      name: { text: account.name },
      amount: { money: moneyOf(entry) },
    }),
    about: null,
    body: [
      ...after(account.name, balance, balance ? balanceWithout(balance.minor, [entry]) : 0),
      text("cantUndo"),
    ],
    confirm: "delete",
    red: true,
    undo: false,
  };
}

/** Two customers stand in it, so `name` is the full name of this one. */
export function undoTransferQuestion(
  entry: Entry,
  facts: EntryFacts,
  name: string,
): RecordQuestion {
  const { peer } = facts;
  return {
    title: text("askUndoTransfer"),
    about: null,
    body:
      peer && !peer.same
        ? [
            text("undoTransferBody", {
              amount: { money: moneyOf(entry) },
              name: { text: name },
              other: { text: peer.name },
            }),
          ]
        : [],
    confirm: "undoTransfer",
    red: false,
    undo: false,
  };
}

// ─── When a button is refused ───────────────────────────────────────────────

/** Three causes of a refused move say something new. The others show moveFailed alone. */
export function moveCause(code: string | null | undefined): EditKey | null {
  switch (code) {
    case "credit_limit_exceeded":
    case "credit_limit":
      return "overLimit";
    case "entry_move_shared":
    case "shared":
      return "moveWhyShared";
    case "entry_move_archived":
    case "archived":
      return "moveWhyGone";
    default:
      return null;
  }
}

/** The part of the data layer's TransferUndoState that is asked for here. */
export type TransferUndoAnswer =
  | {
      status: "available" | "already_undone" | "pending" | "is_undo";
      previousRefusal?: EntryCorrectionReason;
    }
  | { status: "unavailable"; reason: EntryCorrectionReason };

/** What the data layer said about a transfer, for EntryFacts.undo. */
export function transferUndoStep(state: TransferUndoAnswer): TransferUndoStep {
  switch (state.status) {
    case "available":
      return state.previousRefusal === "credit_limit"
        ? "over_limit"
        : state.previousRefusal === "refused"
          ? "refused"
          : "open";
    case "is_undo":
      return "open";
    case "pending":
      return "going";
    case "already_undone":
      return "undone";
    case "unavailable":
      switch (state.reason) {
        case "credit_limit":
          return "over_limit";
        case "conversion_balance":
        case "settled":
          return "spent";
        case "shared":
          return "shared";
        case "archived":
          return "removed";
        case "unverified":
          return "later";
        case "pending":
          return "going";
        case "already_undone":
          return "undone";
        case "refused":
        case "too_late":
        case "currency_disabled":
          return "blocked";
        // The rights take the button away, or the write says it once more.
        default:
          return "open";
      }
  }
}

export type RefusalContext = {
  doing: "edit" | "move" | "delete" | "undoDelete" | "undoTransfer";
  /** The customer it is about; when moving, the customer it should have gone to. */
  name: string;
  owner?: string | null;
  rights?: RecordRights;
  /** The day of the settlement, or of the undone transfer, if the screen knows it. */
  date?: number | null;
  /** The two customers of a transfer. */
  from?: string;
  to?: string;
};

/** The sentence for every typed reason (section 3.9). */
export function refusalText(reason: EntryCorrectionReason, context: RefusalContext): RecordText {
  const { doing, date } = context;
  const name: RecordValue = { text: context.name };
  const moving = doing === "move";
  const deleting = doing === "delete";
  switch (reason) {
    case "missing":
      return text("whyGone");
    case "changed":
      return text("changedElsewhere");
    case "role":
    case "limited":
      return roleText(context.owner, context.rights);
    case "archived":
      return moving ? text("moveWhyGone", { name }) : text("whyRemoved", { name });
    case "settled":
      return date != null ? text("whySettled", { date: { date } }) : text("changedElsewhere");
    case "shared":
      return doing === "undoTransfer"
        ? text("undoShared", { name })
        : moving
          ? text("moveWhyShared", { name })
          : text("changedElsewhere");
    // The row was drawn from an older picture. It shows its new state now.
    case "transfer":
    case "hawala":
    case "bill":
      return text("changedElsewhere");
    case "stock":
      return deleting ? text("cantUndo") : text("lockBoth");
    case "attachment":
      return moving
        ? text("lockMove", { what: { word: "whatPhoto" } })
        : deleting
          ? text("cantUndoPhoto")
          : text("failed");
    case "attachment_unverified":
      return moving
        ? text("lockMove", { what: { word: "whatPhoto" } })
        : text(deleting ? "cantUndo" : "failed");
    case "cash":
      return moving
        ? text("lockMove", { what: { word: "whatCash" } })
        : text(deleting ? "cantUndo" : "failed");
    case "currency_disabled":
      return text(deleting ? "cantUndo" : "failed");
    case "credit_limit":
      return text("overLimit", { name });
    case "pending":
      return doing === "undoTransfer"
        ? text("undoing")
        : moving
          ? text("whyMoving", { name })
          : text("changedElsewhere");
    case "already_undone":
      return doing === "undoTransfer" && date != null
        ? text("undone", { date: { date } })
        : text(doing === "undoDelete" ? "restored" : "changedElsewhere");
    case "is_undo":
      return date != null ? text("isUndo", { date: { date } }) : text("changedElsewhere");
    case "conversion_balance":
      return text("undoBalance");
    case "unverified":
      return text(doing === "undoTransfer" ? "undoLater" : "failed");
    case "too_late":
      return text(doing === "undoDelete" ? "restoreFailed" : "failed");
    case "refused":
      return doing === "undoTransfer" && context.from && context.to
        ? text("undoRefused", { from: { text: context.from }, to: { text: context.to } })
        : text(doing === "undoDelete" ? "restoreFailed" : "failed");
    case "atomic_move_unavailable":
    case "invalid":
    case "not_transfer":
    case "storage":
      return text("failed");
  }
}

function roleText(owner?: string | null, rights?: RecordRights): RecordText {
  return text(rights && may(rights, "write") ? "whyAdd" : "whyView", {
    owner: owner ? { text: owner } : { word: "ownerWord" },
  });
}

export type SharedRefusal = {
  text: RecordText;
  /** The same request can be sent once more. */
  again: boolean;
};

/** What the server's code means for a request or an answer on a shared tally
 *  (section 3.8). The screen reads the tally again after every one of them. */
export function sharedRefusal(
  code: string,
  context: Pick<RefusalContext, "name" | "owner" | "rights"> & {
    /** A change or deletion without asking. Left out: a request or an answer. */
    direct?: boolean;
    /** This was my answer, or the account has no reviews. */
    noAnswer?: boolean;
  },
): SharedRefusal {
  const name: RecordValue = { text: context.name };
  const say = (value: RecordText): SharedRefusal => ({
    text: value,
    again: askAgainCodes.includes(code),
  });
  switch (code) {
    case "correction_stock":
    case "correction_cash":
      return say(context.direct ? text("whyLinkedDirect") : text("whyLinkedTheirs", { name }));
    case "already_voided":
      return say(text("whyGone"));
    case "tab_closed":
    case "settled_record":
    case "recorded_history_final":
    case "correction_ineligible":
      return say(text("changedElsewhere"));
    case "correction_conflict":
    case "removal_conflict":
    case "review_final":
    case "stale_review":
      return say(context.noAnswer ? text("changedElsewhere") : text("tooLate", { name }));
    case "credit_limit_exceeded":
      return say(text("overLimit", { name }));
    case "role_insufficient":
    case "insufficient_role":
    case "correction_wrong_party":
    case "removal_wrong_party":
      return say(roleText(context.owner, context.rights));
    case "proposal_requester_unavailable":
      return say(text("askerGone", { name }));
    case "account_changed":
      return say(text("otherSignIn"));
    case "signed_out":
      return say(text("signedOut"));
    case "network":
    case "timeout":
      return say(text("answerOffline"));
    case "credit_confirmation_pending":
      return say(text("whySending"));
    default:
      return say(text("failed"));
  }
}

/** The way a side is written on the shared account, for a request. */
export function requestDirection(entry: Entry, side: Side) {
  const role = myRole(entry);
  return role ? directionFor(role, side === "gave" ? "debt" : "payment") : null;
}
