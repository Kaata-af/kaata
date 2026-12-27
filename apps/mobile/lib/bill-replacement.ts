import { randomUUID } from "expo-crypto";
import { SessionChangedError, type SessionSnapshot } from "./auth";
import { duplicateBillNumber } from "./bill-book";
import {
  billReplacementPrefix as prefix,
  type BillReplacementRefusal,
  type BillReplacementTarget,
  type BillRevision,
  type SavedReplacement,
} from "./bill-replacement-state";
import { billCustomerRelationship, requireCurrentBillDebt } from "./bill-posting";
import { getEnabledCurrencies } from "./currency";
import { getAppMetaInTx, setAppMetaInTx, type SQLiteTx } from "./db-tx";
import { hasGold } from "./pro";
import {
  billNumber,
  decodeTransaction,
  transactionInput,
  transactionRecord,
  transactionUUID,
  type BookTransaction,
  type StoredTransaction,
  type TransactionInput,
  type TransactionRecord,
  type TransactionState,
} from "./transaction-model";
import {
  TransactionAccessError,
  readTransactionRows,
  withBookStore,
  writeTransaction,
  type Access,
} from "./transaction-store";
import { notifyTransactions, syncTransactions } from "./transaction-sync";

export type { BillReplacementTarget } from "./bill-replacement-state";
export type BillReplacementReason =
  | "missing"
  | "not_bill"
  | "already_removed"
  | "split_checkout"
  | "pending"
  | "forbidden"
  | "stock_forbidden"
  | "balance_locked"
  | "customer_missing"
  | "shared_customer"
  | "same_customer"
  | "changed"
  | "invalid_draft"
  | "duplicate_number"
  | "currency_disabled"
  | "replacement_exists"
  | "replacement_conflict"
  | "replacement_source_alive"
  | "replacement_missing"
  | "replacement_not_saved"
  | "unavailable";
type Failure = { ok: false; reason: BillReplacementReason; replacementId?: string; sourceId?: string };
export type BillReplacementResult<T> = { ok: true; value: T } | Failure;
export type BillRemovalCheck = BillReplacementResult<BookTransaction>;

export type BillReplacementDraft = {
  vaultId: string;
  accountId: string | null;
  bindingVersion: number;
  original: BillRevision;
  replacementId: string;
  mutationId: string;
  target: BillReplacementTarget;
  input: TransactionInput;
  removal: BillRemovalCheck;
};

export type BillReplacementNote = Pick<
  SavedReplacement,
  "replacementId" | "originalNumber" | "replacementNumber" | "createdAt"
> & {
  originalId: string;
  /** The version of the old bill that the new one was written from. */
  originalMutationId?: string;
  replacementStatus: "saved" | "pending" | "blocked" | "conflict" | "missing" | "unavailable";
  refusal?: BillReplacementRefusal;
  competingReplacementId?: string;
  blockingSourceId?: string;
  removal: BillRemovalCheck;
};
type TransactionWithBill = TransactionRecord & { bill: NonNullable<TransactionRecord["bill"]> };

class ReplacementError extends Error {
  constructor(
    readonly reason: BillReplacementReason,
    readonly replacementId?: string,
    readonly sourceId?: string,
  ) {
    super(reason);
  }
}

function failure(error: unknown): Failure {
  if (error instanceof ReplacementError)
    return {
      ok: false,
      reason: error.reason,
      ...(error.replacementId && { replacementId: error.replacementId }),
      ...(error.sourceId && { sourceId: error.sourceId }),
    };
  if (error instanceof SessionChangedError) return { ok: false, reason: "changed" };
  if (error instanceof TransactionAccessError) return { ok: false, reason: "forbidden" };
  switch ((error as { code?: unknown } | null)?.code) {
    case "bill_pending":
      return { ok: false, reason: "pending" };
    case "bill_balance_locked":
      return { ok: false, reason: "balance_locked" };
    case "bill_customer_missing":
      return { ok: false, reason: "customer_missing" };
    case "bill_requires_private_customer":
      return { ok: false, reason: "shared_customer" };
  }
  return { ok: false, reason: "unavailable" };
}

const revision = (row: TransactionRecord): BillRevision => ({
  id: row.id,
  revision: row.revision,
  mutationId: row.mutation_id,
});
const sameRevision = (a: BillRevision, b: BillRevision) =>
  a.id === b.id && a.revision === b.revision && a.mutationId === b.mutationId;

function sameSource(note: SavedReplacement, old: TransactionRecord) {
  return sameRevision(note.original, revision(old)) ||
    (note.original.revision === 0 && note.original.id === old.id &&
      note.original.mutationId === old.mutation_id);
}

async function checkPreviousReplacement(
  db: SQLiteTx,
  vault: string,
  caps: Access,
  note: SavedReplacement,
) {
  const prior = await stateFor(db, vault, note.replacementId, caps);
  if (!note.dismissed || (prior && (!prior.confirmed?.deleted || prior.pending || prior.sending || prior.problem))) {
    if (note.refusal === "replacement_source_alive")
      throw new ReplacementError(note.refusal, undefined, note.blockingSourceId);
    throw new ReplacementError(note.refusal === "replacement_conflict" ? "replacement_conflict" : "replacement_exists",
      note.competingReplacementId ?? note.replacementId);
  }
  if (note.refusal === "replacement_conflict") {
    const winner = note.competingReplacementId
      ? await stateFor(db, vault, note.competingReplacementId, caps)
      : null;
    if (!winner?.confirmed?.deleted)
      throw new ReplacementError("replacement_conflict", note.competingReplacementId);
  }
}

async function checkReplacementChain(
  db: SQLiteTx, session: SessionSnapshot, vault: string, caps: Access, row: TransactionWithBill,
) {
  let earlierId = row.replaces_bill?.id;
  if (!earlierId) {
    const marker = await db.getFirstAsync<{ value: string }>(
      `SELECT value FROM app_meta WHERE key GLOB ?
        AND json_extract(value,'$.replacementId')=? LIMIT 1`,
      prefix(vault, session.accountId) + "*", row.id,
    );
    const note = marker && JSON.parse(marker.value) as SavedReplacement;
    if (note && !note.refusal && !note.originalRemovedLocally) earlierId = note.original.id;
  }
  if (earlierId) {
    const earlier = await stateFor(db, vault, earlierId, caps);
    const live = earlier?.confirmed ?? earlier?.pending;
    if (live && !live.deleted) throw new ReplacementError("replacement_source_alive", undefined, earlierId);
  }
  const successor = await db.getFirstAsync<{ id: string }>(
    `SELECT id FROM book_transactions WHERE vault_id=?
      AND json_extract(confirmed,'$.replaces_bill.id')=?
      AND json_extract(confirmed,'$.deleted')=0 LIMIT 1`, vault, row.id,
  );
  if (successor) throw new ReplacementError("replacement_conflict", successor.id);
}

async function stateFor(db: SQLiteTx, vault: string, id: string, caps: Access) {
  if (!caps.canAccessTransactions) throw new ReplacementError("forbidden");
  const stored = await db.getFirstAsync<StoredTransaction>(
    "SELECT id,confirmed,pending,sending,problem,account_id FROM book_transactions WHERE vault_id=? AND id=?",
    vault,
    id,
  );
  if (!stored) return null;
  if (stored.account_id && stored.account_id !== caps.owner && stored.pending)
    throw new ReplacementError("forbidden");
  return decodeTransaction(stored);
}

async function locallyPosted(db: SQLiteTx, vault: string, caps: Access, state: TransactionState) {
  if (
    caps.owner ||
    state.confirmed ||
    state.sending ||
    state.problem ||
    !state.pending ||
    state.pending.posting?.deferred
  )
    return null;
  const local = await db.getFirstAsync(
    "SELECT 1 FROM vaults WHERE id=? AND account_id IS NULL AND registered_with_server_at IS NULL",
    vault,
  );
  return local ? state.pending : null;
}

async function sourceBill(
  db: SQLiteTx,
  vault: string,
  caps: Access,
  state: TransactionState | null,
): Promise<TransactionWithBill> {
  if (!state) throw new ReplacementError("missing");
  if (state.confirmed?.deleted) throw new ReplacementError("already_removed");
  const row = state.pending ? await locallyPosted(db, vault, caps, state) : state.confirmed;
  if (!row || row.deleted) throw new ReplacementError("pending");
  if (row.kind !== "sale" || !row.bill) throw new ReplacementError("not_bill");
  // Split checkout is a single receipt. A component cannot stand in for it.
  if (row.bill.checkout_id) throw new ReplacementError("split_checkout");
  return row as TransactionWithBill;
}

async function checkRemoval(
  db: SQLiteTx,
  session: SessionSnapshot,
  vault: string,
  caps: Access,
  old: TransactionWithBill,
): Promise<BookTransaction> {
  if (!caps.canDelete) throw new ReplacementError("forbidden");
  if (old.stock?.length && (!caps.canUseInventory || !hasGold()))
    throw new ReplacementError("stock_forbidden");
  // Deleting a device-only provisional bill rolls back its original posting.
  // A confirmed bill must pass the same parent checks as a normal bill deletion.
  if (old.revision && old.bill.entry_id) {
    if (!old.bill.customer_id || !old.bill.relationship_id)
      throw new ReplacementError("balance_locked");
    const relationship = await billCustomerRelationship(
      db,
      vault,
      session,
      old.bill.customer_id,
      true,
    );
    if (relationship !== old.bill.relationship_id) throw new ReplacementError("balance_locked");
    await requireCurrentBillDebt(db, vault, old, relationship);
  }
  return { ...old, status: old.revision ? "saved" : "pending" };
}

export async function readBillRemoval(
  session: SessionSnapshot,
  vault: string,
  originalId: string,
): Promise<BillRemovalCheck> {
  try {
    return await withBookStore(session, vault, "read", async (db, caps) => {
      const old = await sourceBill(db, vault, caps, await stateFor(db, vault, originalId, caps));
      return { ok: true, value: await checkRemoval(db, session, vault, caps, old) };
    });
  } catch (error) {
    return failure(error);
  }
}

/** Build an editable sale without touching the ledger or reserving a bill number. */
export async function copyBillForReplacement(
  session: SessionSnapshot,
  vault: string,
  originalId: string,
  target: BillReplacementTarget,
): Promise<BillReplacementResult<BillReplacementDraft>> {
  try {
    return await withBookStore(session, vault, "read", async (db, caps) => {
      const old = await sourceBill(db, vault, caps, await stateFor(db, vault, originalId, caps));
      await checkReplacementChain(db, session, vault, caps, old);
      const marker = await readMarker(db, session, vault, originalId);
      if (marker) await checkPreviousReplacement(db, vault, caps, marker);
      const cash = target.kind === "cash";
      const customerId = cash ? undefined : target.customerId;
      let customer = "";
      if (customerId !== undefined) {
        if (customerId === old.bill.customer_id) throw new ReplacementError("same_customer");
        await billCustomerRelationship(
          db,
          vault,
          session,
          customerId,
          old.bill.paid_minor < old.amount_minor,
        );
        const person = await db.getFirstAsync<{ display_name: string }>(
          "SELECT display_name FROM users WHERE id=? AND is_local_self=0",
          customerId,
        );
        if (!person) throw new ReplacementError("customer_missing");
        customer = person.display_name;
      }
      const input = transactionInput({
        kind: "sale",
        amount_minor: old.amount_minor,
        currency: old.currency,
        date: old.date,
        category: old.category,
        note: old.note,
        stock: old.stock,
        payment_method: cash ? "cash" : old.payment_method,
        bill: {
          customer,
          customer_id: customerId,
          items: old.bill.items,
          discount_minor: old.bill.discount_minor,
          discount_bps: old.bill.discount_bps,
          paid_minor: cash ? old.amount_minor : old.bill.paid_minor,
        },
      });
      let removal: BillRemovalCheck;
      try {
        removal = { ok: true, value: await checkRemoval(db, session, vault, caps, old) };
      } catch (error) {
        removal = failure(error);
      }
      return {
        ok: true,
        value: {
          vaultId: vault,
          accountId: session.accountId,
          bindingVersion: session.bindingVersion,
          original: revision(old),
          replacementId: randomUUID(),
          mutationId: randomUUID(),
          target,
          input,
          removal,
        },
      };
    });
  } catch (error) {
    return failure(error);
  }
}

async function readMarker(
  db: SQLiteTx,
  session: SessionSnapshot,
  vault: string,
  originalId: string,
) {
  const raw = await getAppMetaInTx(db, prefix(vault, session.accountId) + originalId);
  return raw ? (JSON.parse(raw) as SavedReplacement) : null;
}

function announce(session: SessionSnapshot, vault: string) {
  notifyTransactions(vault);
  if (session.jwt) void syncTransactions(vault).catch(() => {});
}

function matchesTarget(input: TransactionInput, target: BillReplacementTarget) {
  if (input.kind !== "sale" || !input.bill) return false;
  if (target.kind === "customer") return input.bill.customer_id === target.customerId;
  return (
    input.bill.customer_id === undefined &&
    input.bill.paid_minor === input.amount_minor &&
    input.payment_method === "cash"
  );
}

/** Save the new bill and its removal reminder as one local transaction.
 * Call this on the editor's Save so killing the app cannot lose the reminder. */
export async function saveBillReplacement(
  session: SessionSnapshot,
  draft: BillReplacementDraft,
  editedInput = draft.input,
): Promise<BillReplacementResult<{ replacementId: string }>> {
  const { accountId, bindingVersion, vaultId, original, replacementId, mutationId, target } = draft;
  if (session.accountId !== accountId || session.bindingVersion !== bindingVersion)
    return { ok: false, reason: "changed" };
  let input: TransactionInput;
  try {
    input = transactionInput(editedInput);
    const bill = input.bill;
    if (
      !bill ||
      bill.checkout_id ||
      bill.relationship_id ||
      bill.entry_id ||
      !matchesTarget(input, target) ||
      !transactionUUID.test(replacementId) ||
      replacementId === original.id ||
      !transactionUUID.test(mutationId)
    )
      throw new ReplacementError("invalid_draft");
  } catch {
    return { ok: false, reason: "invalid_draft" };
  }
  try {
    let reminder: SavedReplacement | undefined;
    const entry = await writeTransaction(
      session,
      vaultId,
      input,
      undefined,
      undefined,
      {
        entryId: replacementId,
        eventId: mutationId,
        onPosted: async (db) => {
          if (reminder)
            await setAppMetaInTx(
              db,
              prefix(vaultId, accountId) + original.id,
              JSON.stringify(reminder),
            );
        },
      },
      async (db, caps) => {
        const prior = await readMarker(db, session, vaultId, original.id);
        const existing = await stateFor(db, vaultId, replacementId, caps);
        if (prior?.replacementId === replacementId) {
          if (prior.refusal) throw new ReplacementError(prior.refusal, prior.competingReplacementId, prior.blockingSourceId);
          if (!existing || existing.confirmed?.deleted || existing.pending?.deleted)
            throw new ReplacementError("replacement_missing", replacementId);
          return;
        }
        if (existing) throw new ReplacementError("changed");
        const old = await sourceBill(
          db,
          vaultId,
          caps,
          await stateFor(db, vaultId, original.id, caps),
        );
        await checkReplacementChain(db, session, vaultId, caps, old);
        if (prior) await checkPreviousReplacement(db, vaultId, caps, prior);
        if (!sameRevision(original, revision(old)) || old.currency !== input.currency)
          throw new ReplacementError("changed");
        if (target.kind === "customer" && target.customerId === old.bill.customer_id)
          throw new ReplacementError("same_customer");
        await checkRemoval(db, session, vaultId, caps, old);
        if (!(await getEnabledCurrencies(vaultId)).includes(input.currency))
          throw new ReplacementError("currency_disabled");
        const replacementNumber = billNumber(replacementId, input.bill);
        if (duplicateBillNumber(await readTransactionRows(db, vaultId, caps), replacementNumber))
          throw new ReplacementError("duplicate_number");
        reminder = {
          original,
          replacementId,
          originalNumber: billNumber(old.id, old.bill),
          replacementNumber,
          target,
          currency: input.currency,
          createdAt: Date.now(),
          dismissed: false,
        };
      },
    );
    announce(session, vaultId);
    return { ok: true, value: { replacementId: entry } };
  } catch (error) {
    return failure(error);
  }
}

async function replacementStatus(
  db: SQLiteTx,
  vault: string,
  caps: Access,
  state: TransactionState | null,
  note: SavedReplacement,
): Promise<BillReplacementNote["replacementStatus"]> {
  if (!state || state.confirmed?.deleted) return "missing";
  if (state.problem) return state.problem;
  const row = state.pending ? await locallyPosted(db, vault, caps, state) : state.confirmed;
  if (!row || row.deleted) return "pending";
  return row.currency === note.currency && matchesTarget(row, note.target) ? "saved" : "conflict";
}

async function removalForReplacement(
  db: SQLiteTx,
  session: SessionSnapshot,
  vault: string,
  caps: Access,
  note: SavedReplacement,
  status: BillReplacementNote["replacementStatus"],
  oldState: TransactionState | null,
) {
  if (note.dismissed) throw new ReplacementError("changed");
  if (status !== "saved")
    throw new ReplacementError(
      status === "missing" ? "replacement_missing" : "replacement_not_saved",
    );
  const old = await sourceBill(db, vault, caps, oldState);
  if (!sameSource(note, old)) throw new ReplacementError("changed");
  return checkRemoval(db, session, vault, caps, old);
}

const dismissedConfirmedKey = (vault: string, session: SessionSnapshot, replacementId: string) =>
  `bill_replacement_dismissed:${vault}:${session.accountId ?? "local"}:${replacementId}`;

async function confirmedReplacementNote(
  db: SQLiteTx, session: SessionSnapshot, vault: string, caps: Access, copy: TransactionRecord,
): Promise<SavedReplacement | null> {
  const link = copy.replaces_bill;
  if (!link || !copy.bill || copy.deleted) return null;
  const original = (await stateFor(db, vault, link.id, caps))?.confirmed;
  if (!original?.bill || original.deleted) return null;
  return {
    original: { id: link.id, revision: link.revision, mutationId: link.mutation_id },
    replacementId: copy.id,
    originalNumber: billNumber(original.id, original.bill),
    replacementNumber: billNumber(copy.id, copy.bill),
    createdAt: Date.parse(copy.date + "T00:00:00Z"),
    target: copy.bill.customer_id ? { kind: "customer", customerId: copy.bill.customer_id } : { kind: "cash" },
    currency: copy.currency,
    dismissed: (await getAppMetaInTx(db, dismissedConfirmedKey(vault, session, copy.id))) !== null,
  };
}

async function readReminder(
  db: SQLiteTx, session: SessionSnapshot, vault: string, caps: Access,
  originalId: string, replacementId: string,
) {
  const local = await readMarker(db, session, vault, originalId);
  if (local?.replacementId === replacementId) return { note: local, local: true };
  const copy = (await stateFor(db, vault, replacementId, caps))?.confirmed;
  const note = copy?.replaces_bill?.id === originalId
    ? await confirmedReplacementNote(db, session, vault, caps, copy)
    : null;
  if (!note) throw new ReplacementError("changed");
  return { note, local: false };
}

export async function listBillReplacementNotes(
  session: SessionSnapshot,
  vault: string,
): Promise<BillReplacementResult<BillReplacementNote[]>> {
  try {
    return await withBookStore(session, vault, "read", async (db, caps) => {
      if (!caps.canAccessTransactions) throw new ReplacementError("forbidden");
      const rows = await db.getAllAsync<{ value: string }>(
        "SELECT value FROM app_meta WHERE key GLOB ?",
        prefix(vault, session.accountId) + "*",
      );
      const reminders = rows.map((row) => JSON.parse(row.value) as SavedReplacement);
      const localIds = new Set(reminders.map((note) => note.replacementId));
      const copies = await db.getAllAsync<{ id: string; confirmed: string }>(
        `SELECT id,confirmed FROM book_transactions WHERE vault_id=?
          AND json_type(confirmed,'$.replaces_bill')='object' AND json_extract(confirmed,'$.deleted')=0`, vault,
      );
      for (const copy of copies) {
        if (localIds.has(copy.id)) continue;
        const note = await confirmedReplacementNote(db, session, vault, caps, transactionRecord(JSON.parse(copy.confirmed)));
        if (note) reminders.push(note);
      }
      const notes: BillReplacementNote[] = [];
      for (const note of reminders) {
        if (note.dismissed) continue;
        if (note.refusal) {
          notes.push({
            originalId: note.original.id,
            originalMutationId: note.original.mutationId,
            replacementId: note.replacementId,
            originalNumber: note.originalNumber,
            replacementNumber: note.replacementNumber,
            createdAt: note.createdAt,
            replacementStatus: "conflict",
            refusal: note.refusal,
            ...(note.competingReplacementId && { competingReplacementId: note.competingReplacementId }),
            ...(note.blockingSourceId && { blockingSourceId: note.blockingSourceId }),
            removal: failure(new ReplacementError(note.refusal, note.competingReplacementId, note.blockingSourceId)),
          });
          continue;
        }
        let status: BillReplacementNote["replacementStatus"] = "unavailable";
        let removal: BillRemovalCheck;
        try {
          const oldState = await stateFor(db, vault, note.original.id, caps);
          if (oldState?.confirmed?.deleted || (!oldState && note.original.revision === 0)) continue;
          status = await replacementStatus(
            db,
            vault,
            caps,
            await stateFor(db, vault, note.replacementId, caps),
            note,
          );
          removal = {
            ok: true,
            value: await removalForReplacement(db, session, vault, caps, note, status, oldState),
          };
        } catch (error) {
          removal = failure(error);
        }
        notes.push({
          originalId: note.original.id,
          originalMutationId: note.original.mutationId,
          replacementId: note.replacementId,
          originalNumber: note.originalNumber,
          replacementNumber: note.replacementNumber,
          createdAt: note.createdAt,
          replacementStatus: status,
          removal,
        });
      }
      return { ok: true, value: notes.sort((a, b) => b.createdAt - a.createdAt) };
    });
  } catch (error) {
    return failure(error);
  }
}

/** Only the explicit confirmation invokes the standard bill delete path. */
export async function removeOriginalBillForReplacement(
  session: SessionSnapshot,
  vault: string,
  originalId: string,
  replacementId: string,
): Promise<BillReplacementResult<"pending" | "removed">> {
  try {
    const check = async (db: SQLiteTx, caps: Access) => {
      const { note } = await readReminder(db, session, vault, caps, originalId, replacementId);
      const status = await replacementStatus(
        db,
        vault,
        caps,
        await stateFor(db, vault, replacementId, caps),
        note,
      );
      return removalForReplacement(
        db,
        session,
        vault,
        caps,
        note,
        status,
        await stateFor(db, vault, originalId, caps),
      );
    };
    const original = await withBookStore(session, vault, "read", check);
    await writeTransaction(
      session,
      vault,
      "delete",
      original,
      undefined,
      undefined,
      async (db, caps) => {
        const latest = await check(db, caps);
        if (!latest.revision) {
          const note = (await readMarker(db, session, vault, originalId))!;
          await setAppMetaInTx(db, prefix(vault, session.accountId) + originalId,
            JSON.stringify({ ...note, originalRemovedLocally: true }));
        }
      },
    );
    announce(session, vault);
    return { ok: true, value: original.revision ? "pending" : "removed" };
  } catch (error) {
    return failure(error);
  }
}

export async function dismissBillReplacement(
  session: SessionSnapshot,
  vault: string,
  originalId: string,
  replacementId: string,
): Promise<BillReplacementResult<void>> {
  try {
    await withBookStore(session, vault, "write", async (db, caps) => {
      if (!caps.canAccessTransactions) throw new ReplacementError("forbidden");
      const { note, local } = await readReminder(db, session, vault, caps, originalId, replacementId);
      if (!note.dismissed) {
        if (local) await setAppMetaInTx(db, prefix(vault, session.accountId) + originalId,
          JSON.stringify({ ...note, dismissed: true }));
        else await setAppMetaInTx(db, dismissedConfirmedKey(vault, session, replacementId), "1");
      }
    });
    notifyTransactions(vault);
    return { ok: true, value: undefined };
  } catch (error) {
    return failure(error);
  }
}
