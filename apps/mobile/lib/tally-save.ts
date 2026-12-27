// Saving from the form that changes a tally. Each way of writing is one function of
// the data layer, and here each has one small door with the same answer: it is
// saved, or this is why not and what the form can do now. Nothing is decided about
// rights, and a new way of storing something is never invented here.
import { captureCurrentSession, SessionChangedError } from "./auth";
import { getAccountIdSync, getActiveVaultIdSyncMaybe, isSessionEnded } from "./db-tx";
import {
  createEntryDetailed,
  EntryEditChangedError,
  SettledChapterError,
  softDeleteEntry,
  updateEntry,
} from "./db";
import { deleteTallies } from "./deletions";
import { editText, recordText } from "./edit-text";
import { EntryCorrectionError, moveEntryToPerson, recordEntryAgain } from "./entry-corrections";
import type { EntryCorrectionReason, EntryExpectedVersion } from "./entry-correction-model";
import { saveErrorKey } from "./entry-save-errors";
import { RoleGateRejectionError } from "./event-log";
import { t } from "./i18n";
import type { TallyInventory } from "./inventory-store";
import { fromMinorUnits } from "./money";
import { receiptForTally } from "./receipt-method";
import {
  refusalText,
  sharedRefusal,
  type RecordRights,
  type RefusalContext,
  type Side,
} from "./record-view";
import { deleteSharedTally } from "./shared-deletion";
import { getTabLink, getTabLinkForPerson, listTabEntriesAsEntries } from "./tabs/db";
import { directionFor } from "./tabs/direction";
import {
  TabApiError,
  TabAuthUnavailableError,
  TabClosedError,
  TabLinkedEntryError,
  TabPermissionError,
  TabReviewFinalError,
} from "./tabs/errors";
import {
  changeTallyRemoval,
  replaceTallyDirect,
  requestCorrection,
  withdrawProposal,
} from "./tabs/link";
import { dismissNotSentTallies } from "./tabs/not-sent";
import type { TabLink } from "./tabs/types";
import { minorToWire } from "./tabs/wire";
import type { Entry } from "./types";

/** What the form has, ready to be written. */
export type SaveValues = {
  minor: number;
  currency: string;
  side: Side;
  date: number;
  note: string | null;
};

export type SaveContext = {
  vaultId: string;
  /** The customer the tally stands with, for the texts. */
  name: string;
  owner?: string | null;
  rights?: RecordRights;
  /** A shared tally that is changed without asking. */
  direct?: boolean;
  /** The same form is still on the screen. */
  current: () => boolean;
};

export type SaveRefusal = {
  ok: false;
  /**
   * "changed": it is different now, read it again and Save works again.
   * "gone": it isn't there any more.
   * "answered": the other side was faster.
   * "lock": this can't change on a saved tally, only by recording it again.
   * "linked": products or cash hang on it, so it can only be deleted.
   * "signedOut": sign in and save again.
   * "final": it can only be deleted for good, so it has to be asked once more.
   * "stopped": anything else.
   */
  kind: "changed" | "gone" | "answered" | "lock" | "linked" | "signedOut" | "final" | "stopped";
  text: string;
  /** What locks the customer or the side. */
  lock?: "stock" | "attachment" | "cash";
};
/**
 * It is kept on this phone, and until then the old amount counts.
 * "limit": the credit limit is asked first. "internet": the account has it only
 * when this phone reaches it.
 */
export type Waiting = "limit" | "internet";
export type Saved = {
  ok: true;
  entryId: string;
  personId: string;
  waiting: Waiting | null;
};

const major = (minor: number) => fromMinorUnits(minor);
const onLimit = (pending: boolean): Waiting | null => (pending ? "limit" : null);
const expected = (entry: Entry): EntryExpectedVersion => ({
  updated_at: entry.updated_at,
  current_event_id: entry.current_event_id,
  field_hlcs: entry.field_hlcs,
});

// ─── Why not ────────────────────────────────────────────────────────────────

function privateRefusal(
  reason: EntryCorrectionReason,
  doing: RefusalContext["doing"],
  context: SaveContext,
  name = context.name,
): SaveRefusal {
  const text = recordText(refusalText(reason, { ...context, doing, name }));
  if (reason === "missing") return { ok: false, kind: "gone", text };
  if (reason === "stock" || reason === "cash")
    return { ok: false, kind: "lock", text, lock: reason };
  if (doing === "move" && (reason === "attachment" || reason === "attachment_unverified"))
    return { ok: false, kind: "lock", text, lock: "attachment" };
  const changed: readonly EntryCorrectionReason[] = ["changed", "transfer", "hawala", "bill"];
  if (changed.includes(reason)) return { ok: false, kind: "changed", text };
  if (reason === "currency_disabled")
    return { ok: false, kind: "stopped", text: t("entry.currency.disabled") };
  if (reason === "settled") return { ok: false, kind: "stopped", text: t("entry.settledLocked") };
  if (reason === "storage" || reason === "invalid" || reason === "unverified")
    return { ok: false, kind: "stopped", text: t("entry.saveFailed") };
  return { ok: false, kind: "stopped", text };
}

// The other side was faster.
const answeredCodes = ["stale_review", "correction_conflict", "removal_conflict", "review_final"];
// The form stood on an older picture of the account. It is read again.
const changedCodes = [
  "tab_closed",
  "settled_record",
  "recorded_history_final",
  "correction_ineligible",
  "written_by_other_side",
  "not_author",
  "join_required",
];
const saidCodes = [
  "account_changed",
  "credit_limit_exceeded",
  "proposal_requester_unavailable",
  "role_insufficient",
  "insufficient_role",
  "correction_wrong_party",
  "removal_wrong_party",
];

/** For everything that throws, private or shared. */
export function saveRefusal(error: unknown, context: SaveContext): SaveRefusal {
  if (error instanceof EntryCorrectionError) return privateRefusal(error.reason, "edit", context);
  if (error instanceof EntryEditChangedError) return privateRefusal("changed", "edit", context);
  if (error instanceof RoleGateRejectionError) return privateRefusal("role", "edit", context);
  if (error instanceof SettledChapterError || error instanceof TabLinkedEntryError)
    return { ok: false, kind: "stopped", text: t(saveErrorKey(error)) };
  if (
    error instanceof TabAuthUnavailableError ||
    (error instanceof SessionChangedError && isSessionEnded())
  )
    return { ok: false, kind: "signedOut", text: editText("signedOut") };
  if (error instanceof TabPermissionError)
    return { ok: false, kind: "stopped", text: shared("role_insufficient", context) };
  if (error instanceof TabReviewFinalError)
    return { ok: false, kind: "answered", text: shared("stale_review", context) };
  if (error instanceof TabClosedError)
    return { ok: false, kind: "changed", text: shared("tab_closed", context) };
  if (error instanceof TabApiError) {
    const { code } = error;
    if (code === "correction_stock" || code === "correction_cash")
      return { ok: false, kind: "linked", text: shared(code, context) };
    if (code === "already_voided") return { ok: false, kind: "gone", text: shared(code, context) };
    if (answeredCodes.includes(code))
      return { ok: false, kind: "answered", text: shared("stale_review", context) };
    if (changedCodes.includes(code))
      return { ok: false, kind: "changed", text: editText("changedElsewhere") };
    // It left this phone, or is leaving it, and whether it arrived isn't known yet. What
    // was typed stays, and Save works again as soon as the account has answered.
    if (code === "too_late" || code === "local_pending")
      return { ok: false, kind: "stopped", text: editText("needsInternet") };
    if (saidCodes.includes(code))
      return { ok: false, kind: "stopped", text: shared(code, context) };
  }
  return { ok: false, kind: "stopped", text: t(saveErrorKey(error)) };
}

const shared = (code: string, context: SaveContext) =>
  recordText(sharedRefusal(code, context).text);

// ─── In my own book ─────────────────────────────────────────────────────────

/** Changes the tally where it stands. */
export async function saveEdit(
  entry: Entry,
  values: SaveValues,
  personId: string,
  context: SaveContext,
  inventory?: TallyInventory,
): Promise<Saved | SaveRefusal> {
  const write = async () =>
    updateEntry(entry.id, major(values.minor), values.note, values.date, values.currency, {
      ...(inventory ? { inventory } : {}),
      session: await captureCurrentSession(),
      vaultId: context.vaultId,
      original: entry,
      type: values.side === "gave" ? "debt" : "payment",
      shouldContinue: context.current,
      reportPending: true,
    });
  const account = getAccountIdSync();
  try {
    const state = await write().catch((error) => {
      // The same person signed in again while this was open. The tally is still
      // compared with what was on the screen, so nothing is written twice.
      if (
        error instanceof SessionChangedError &&
        context.current() &&
        getAccountIdSync() === account
      )
        return write();
      throw error;
    });
    return { ok: true, entryId: entry.id, personId, waiting: onLimit(state.credit_pending) };
  } catch (error) {
    return saveRefusal(error, context);
  }
}

/** To another customer, with everything else that was changed, in one step. */
export async function saveMove(
  entry: Entry,
  values: SaveValues,
  to: { id: string; name: string },
  context: SaveContext,
): Promise<Saved | SaveRefusal> {
  const result = await moveEntryToPerson(entry.id, to.id, draftOf(values), expected(entry));
  if (!result.ok)
    return ["shared", "archived", "credit_limit"].includes(result.reason)
      ? privateRefusal(result.reason, "move", context, to.name)
      : privateRefusal(result.reason, "move", context);
  return {
    ok: true,
    entryId: result.entryId,
    personId: to.id,
    waiting: onLimit(result.credit_pending),
  };
}

/** Record again: the new one first, then the old one goes. One step on this phone. */
export async function saveAgain(
  entry: Entry,
  values: SaveValues,
  to: { id: string; name: string },
  context: SaveContext,
  inventory?: Pick<TallyInventory, "stock">,
): Promise<Saved | SaveRefusal> {
  const result = await recordEntryAgain(
    entry.id,
    { ...draftOf(values), personId: to.id, ...(inventory ? { inventory } : {}) },
    expected(entry),
  );
  if (!result.ok) {
    // The old one is gone or different. Then there is nothing to lock any more.
    const refusal = privateRefusal(result.reason, "edit", context, to.name);
    return result.reason === "shared" || result.reason === "archived"
      ? privateRefusal(result.reason, "move", context, to.name)
      : refusal.kind === "lock"
        ? { ok: false, kind: "stopped", text: t("entry.saveFailed") }
        : refusal;
  }
  return {
    ok: true,
    entryId: result.entryId,
    personId: to.id,
    waiting: onLimit(result.credit_pending),
  };
}

function draftOf({ minor, currency, side, date, note }: SaveValues) {
  return {
    type: side === "gave" ? ("debt" as const) : ("payment" as const),
    amountAfn: major(minor),
    note,
    occurredAtMs: date,
    currency,
  };
}

// ─── A new one ──────────────────────────────────────────────────────────────

export type SavedNew = Saved & {
  /** The limit was asked and said no: it is not in the account. */
  refused: boolean;
  /** Over the limit, but recorded. */
  overLimit: boolean;
  /** It waits on this phone until somebody signs in. The other side's name. */
  unsentTo: string | null;
};

/** A correction, or Record again without an old one. In a shared account it goes to
 *  the other side like any new tally. No `date`: now. */
export async function saveNew(
  personId: string,
  values: Omit<SaveValues, "date"> & { date?: number },
  context: SaveContext,
  more: {
    /** A tally that never reached the other side. It leaves that list. */
    notSent?: { id: string; link: TabLink } | null;
    inventory?: Pick<TallyInventory, "stock">;
  } = {},
): Promise<SavedNew | SaveRefusal> {
  const { notSent, inventory } = more;
  try {
    const session = await captureCurrentSession();
    if (getActiveVaultIdSyncMaybe() !== context.vaultId) throw new SessionChangedError();
    const type = values.side === "gave" ? "debt" : "payment";
    const saved = await createEntryDetailed(personId, type, major(values.minor), values.note, {
      session,
      vaultId: context.vaultId,
      currency: values.currency,
      ...(values.date === undefined ? {} : { occurredAtMs: values.date }),
      ...(type === "payment"
        ? { receiptMethod: receiptForTally(type, values.currency, !!inventory, null) }
        : {}),
      ...(inventory ? { inventory } : {}),
    });
    if (notSent)
      await dismissNotSentTallies(
        { vaultId: context.vaultId, relationshipId: notSent.link.relationship_id },
        notSent.id,
      ).catch(() => null);
    const unsent =
      !session.jwt && !saved.admission_status
        ? await getTabLinkForPerson(personId, values.currency).catch(() => null)
        : null;
    return {
      ok: true,
      entryId: saved.entry_id,
      personId,
      waiting: onLimit(saved.admission_status === "pending"),
      refused: saved.admission_status === "refused",
      overLimit: !!saved.credit_warning && !saved.admission_status,
      unsentTo: unsent ? unsent.other_label || t("tab.them") : null,
    };
  } catch (error) {
    // A shared account can't be written to without a sign-in.
    if (
      error instanceof SessionChangedError &&
      (await getTabLinkForPerson(personId, values.currency).catch(() => null)) &&
      !(await captureCurrentSession().catch(() => null))?.jwt
    )
      return saveRefusal(new TabAuthUnavailableError(), context);
    return saveRefusal(error, context);
  }
}

// ─── In a shared account ────────────────────────────────────────────────────

const terms = (link: TabLink, { minor, side, date, note }: SaveValues) => ({
  amount: minorToWire(minor),
  direction: directionFor(link.role, side === "gave" ? "debt" : "payment"),
  occurred_at_ms: date,
  note,
});

/** The tally as it is now, or null when it can't be read. */
export async function readShared(link: TabLink, entryId: string): Promise<Entry | null> {
  const fresh = (await getTabLink(link.tab_id, link.vault_id)) ?? link;
  return (await listTabEntriesAsEntries(fresh)).find((entry) => entry.id === entryId) ?? null;
}

/** My own tally that nobody answered, or one that needs no answer. The old one is
 *  taken back and the new one sent, in one step, also without internet. */
export async function saveShared(
  link: TabLink,
  entry: Entry,
  values: SaveValues,
  personId: string,
  context: SaveContext,
): Promise<Saved | SaveRefusal> {
  const rev = entry.tab?.rev ?? 0;
  try {
    const { status } = await replaceTallyDirect(link, entry.id, rev, terms(link, values));
    // The old one still stands there and says what it becomes.
    if (status === "waiting") return { ok: true, entryId: entry.id, personId, waiting: "internet" };
  } catch (error) {
    return saveRefusal(error, { ...context, direct: true });
  }
  const rows = await listTabEntriesAsEntries(link).catch(() => []);
  const successor = rows.find((row) => row.tab?.replaces_entry_id === entry.id);
  return { ok: true, entryId: successor?.id ?? entry.id, personId, waiting: null };
}

export type SavedRequest = Saved & {
  requestId: string;
  /** It is on the way and not there yet. */
  later: boolean;
};

/** The other side has to say yes. */
export async function saveRequest(
  link: TabLink,
  entry: Entry,
  values: SaveValues,
  personId: string,
  context: SaveContext,
): Promise<SavedRequest | SaveRefusal> {
  try {
    const rev = entry.tab?.rev ?? 0;
    const requestId = await requestCorrection(link, entry.id, rev, terms(link, values));
    const now = await readShared(link, entry.id).catch(() => null);
    return {
      ok: true,
      entryId: entry.id,
      personId,
      waiting: null,
      requestId,
      later: now?.tab?.proposal?.request_id === requestId && !!now.tab.proposal.local_pending,
    };
  } catch (error) {
    return saveRefusal(error, context);
  }
}

/** Instead of a correction, when the other side has linked products or cash. */
export async function askToDelete(
  link: TabLink,
  entry: Entry,
  requestId: string,
  context: SaveContext,
): Promise<{ ok: true } | SaveRefusal> {
  try {
    await changeTallyRemoval(link, entry.id, "request", requestId, entry.tab?.rev ?? 0);
    return { ok: true };
  } catch (error) {
    return saveRefusal(error, context);
  }
}

/** Take back, from the message right after sending. */
export async function takeBackRequest(
  link: TabLink,
  entryId: string,
  requestId: string,
  context: SaveContext,
): Promise<{ ok: true } | SaveRefusal> {
  try {
    const now = await readShared(link, entryId);
    const proposal = now?.tab?.proposal;
    if (proposal?.request_id !== requestId) return answered(context);
    await withdrawProposal(link, entryId, now?.tab?.rev ?? 0, requestId, proposal.kind);
    return { ok: true };
  } catch (error) {
    return saveRefusal(error, context);
  }
}

// ─── Deleting ───────────────────────────────────────────────────────────────

/** Undo can't cover these. */
const forGood: readonly EntryCorrectionReason[] = [
  "stock",
  "cash",
  "attachment",
  "attachment_unverified",
  "currency_disabled",
  "unverified",
];

/** After the question. `undo` is what it promised. Of a shared tally the other side
 *  sees that it was deleted, and nothing brings it back. */
export async function saveDelete(
  entry: Entry,
  personId: string,
  link: TabLink | null,
  undo: boolean,
  context: SaveContext,
): Promise<{ ok: true; waiting: Waiting | null } | SaveRefusal> {
  try {
    if (entry.tab) {
      if (!link) return { ok: false, kind: "changed", text: editText("failed") };
      const state = await deleteSharedTally(link, entry);
      return { ok: true, waiting: state === "waiting" ? "internet" : null };
    }
    if (!undo) {
      const scope = { vaultId: context.vaultId, accountId: getAccountIdSync() };
      const result = await softDeleteEntry(entry.id, scope, expected(entry));
      return result.ok
        ? { ok: true, waiting: onLimit(result.credit_pending) }
        : privateRefusal("changed", "delete", context);
    }
    const result = await deleteTallies([entry], personId);
    if (result.ok) return { ok: true, waiting: onLimit(result.pending) };
    const { text } = privateRefusal(result.reason, "delete", context);
    if (forGood.includes(result.reason)) return { ok: false, kind: "final", text };
    return result.reason === "credit_limit"
      ? { ok: false, kind: "stopped", text: t("credit.refusedChange") }
      : privateRefusal(result.reason, "delete", context);
  } catch (error) {
    return saveRefusal(error, { ...context, direct: true });
  }
}

const answered = (context: SaveContext): SaveRefusal => ({
  ok: false,
  kind: "answered",
  text: shared("stale_review", context),
});
