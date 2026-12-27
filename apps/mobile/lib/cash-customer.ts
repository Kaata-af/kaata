import {
  applyForUnchangedLocalSession,
  captureCurrentSession,
  SessionChangedError,
  type SessionSnapshot,
} from "./auth";
import type { CashMovement } from "./cash-book-model";
import { customerFlows } from "./cash-book-store";
import {
  assertNotInSettledChapter,
  assertNotTabLinked,
  SettledChapterError,
  TabLinkedEntryError,
} from "./db";
import { getActiveVaultIdSyncMaybe, type SQLiteTx } from "./db-tx";
import { appendEntryDeleted, appendPersonUnarchived, RoleGateRejectionError } from "./event-log";
import { TabApiError } from "./tabs/errors";
import { reportBookAccess, TransactionAccessError } from "./transaction-store";

export type CashCustomerActionReason =
  | "missing"
  | "changed"
  | "forbidden"
  | "shared"
  | "settled"
  | "unavailable";
export type CashCustomerActionResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: CashCustomerActionReason };

class CashCustomerError extends Error {
  constructor(readonly reason: CashCustomerActionReason) {
    super(reason);
  }
}

async function actOnRemovedCustomer<T>(
  vaultId: string,
  currency: string,
  row: CashMovement,
  action: (
    session: SessionSnapshot,
    guard: () => void,
    check: (db: SQLiteTx, deleting?: boolean) => Promise<void>,
  ) => Promise<T>,
  expectedSession?: SessionSnapshot,
): Promise<CashCustomerActionResult<T>> {
  const { customer, occurredAt, source, id } = row;
  if (!customer || (source !== "private" && source !== "shared") || occurredAt == null)
    return { ok: false, reason: "missing" };
  if (customer.state !== "removed") return { ok: false, reason: "changed" };
  const guard = () => {
    if (getActiveVaultIdSyncMaybe() !== vaultId) throw new SessionChangedError();
  };
  try {
    guard();
    const session = expectedSession ?? (await captureCurrentSession());
    const value = await action(session, guard, async (db, deleting = false) => {
      const caps = await reportBookAccess(db, vaultId, session);
      if (!caps.canAccessTransactions || (deleting && !caps.canDelete))
        throw new CashCustomerError("forbidden");
      const flows = await customerFlows(db, vaultId, caps.owner, currency, occurredAt + 1, id);
      const current = flows.find((item) => item.source === source);
      if (!current) throw new CashCustomerError("missing");
      if (
        current.relationship_id !== customer.relationshipId ||
        current.person_id !== customer.personId ||
        current.archived_at !== customer.removedAt ||
        current.occurred_at_ms !== occurredAt ||
        current.pending ||
        BigInt(current.amount_minor) !== row.amount ||
        current.direction !== (row.kind === "received" ? "in" : "out") ||
        current.method === "bank" ||
        current.method === "other"
      )
        throw new CashCustomerError("changed");
      guard();
    });
    return { ok: true, value };
  } catch (error) {
    if (error instanceof CashCustomerError) return { ok: false, reason: error.reason };
    if (error instanceof SessionChangedError) return { ok: false, reason: "changed" };
    if (error instanceof TransactionAccessError || error instanceof RoleGateRejectionError)
      return { ok: false, reason: "forbidden" };
    if (error instanceof SettledChapterError) return { ok: false, reason: "settled" };
    if (
      error instanceof TabLinkedEntryError ||
      (error instanceof TabApiError && error.status === 409)
    )
      return { ok: false, reason: "shared" };
    return { ok: false, reason: "unavailable" };
  }
}

export function restoreCashCustomer(
  vaultId: string,
  currency: string,
  row: CashMovement,
  expectedSession?: SessionSnapshot,
): Promise<CashCustomerActionResult<{ personId: string }>> {
  return actOnRemovedCustomer(
    vaultId,
    currency,
    row,
    (session, guard, check) =>
      applyForUnchangedLocalSession(session, async () => {
        const customer = row.customer!;
        const saved = await appendPersonUnarchived({
          userId: customer.personId,
          relationshipId: customer.relationshipId,
          vaultId,
          guard,
          preflight: (db) => check(db),
        });
        if (!saved) throw new CashCustomerError("changed");
        return { personId: customer.personId };
      }),
    expectedSession,
  );
}

export function deleteCashCustomerEntry(
  vaultId: string,
  currency: string,
  row: CashMovement,
  expectedSession?: SessionSnapshot,
): Promise<CashCustomerActionResult<{ status: "recorded" | "pending" | "refused" }>> {
  if (row.source === "shared") return Promise.resolve({ ok: false, reason: "shared" });
  return actOnRemovedCustomer(
    vaultId,
    currency,
    row,
    async (session, guard, check) => {
      const saved = await applyForUnchangedLocalSession(session, async () => {
        guard();
        return appendEntryDeleted({
          entryId: row.id,
          guard,
          preflight: async (db) => {
            await check(db, true);
            await assertNotTabLinked(db, row.id);
            await assertNotInSettledChapter(db, row.id);
          },
        });
      });
      if (!saved) throw new CashCustomerError("changed");
      if (!saved.pending_admission) return { status: "recorded" };
      const { finishCreditAdmission } = await import("./credit-limits");
      return { status: await finishCreditAdmission(saved.event_id, vaultId) };
    },
    expectedSession,
  );
}
