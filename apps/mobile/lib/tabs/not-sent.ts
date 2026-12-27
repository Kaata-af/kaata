import { applyForCurrentSession, captureCurrentSession, SessionChangedError } from "../auth";
import { getActiveVaultIdSyncMaybe, getDb, isLimitedVault, type SQLiteTx } from "../db-tx";
import { restrictedVisibility } from "../limited-access";
import { isReceiptMethod, type ReceiptMethod } from "../receipt-method";
import { readCurrentTallyNoteRole } from "../tally-note-policy";
import { customRoleAllowsAction, readCachedCustomRole } from "../vault-custom-role-policy";
import { canPerformAction } from "../vault-roles";
import { entryTypeFor } from "./direction";
import { emitTabApplied } from "./events";
import type { AppendRequest, TabRole } from "./types";
import { wireToMinor } from "./wire";

export type NotSentCustomer = { vaultId: string; relationshipId: string };
export type NotSentTally = {
  id: string;
  tabId: string;
  amountMinor: number;
  direction: "debt" | "payment";
  occurredAtMs: number;
  note: string | null;
  currency: string;
  method: ReceiptMethod | null;
  refusalCode: string;
};
export type NotSentReason =
  | "forbidden"
  | "changed"
  | "missing"
  | "pending"
  | "already_sent"
  | "unavailable";
export type NotSentResult<T> = { ok: true; value: T } | { ok: false; reason: NotSentReason };
type RefusedRow = {
  id: string;
  tab_id: string;
  payload: string;
  created_at: number;
  reason: string;
  role: TabRole;
  currency: string;
};

// Keep the original payload as refusal evidence. Recurring posting, stock,
// cash and attachments also use this table to recognize a terminal refusal.
const eligible = `
  FROM tab_failed_ops f
  JOIN tab_links l ON l.tab_id=f.tab_id AND l.vault_id=f.vault_id
  WHERE l.vault_id=? AND l.relationship_id=? AND f.op='append'
    AND json_type(f.payload)='object'
    AND COALESCE(json_extract(f.payload,'$._local.account_id'),json_extract(f.payload,'$.account_id'))=?
    AND json_extract(f.payload,'$._kaata_dismissed') IS NULL
    AND NOT EXISTS (SELECT 1 FROM tab_outbox o WHERE o.id=f.id)
    AND NOT EXISTS (SELECT 1 FROM tab_entries e WHERE e.id=f.id)`;

async function withCustomer<T>(
  customer: NotSentCustomer,
  dismiss: boolean,
  work: (db: SQLiteTx, accountId: string) => Promise<NotSentResult<T>>,
): Promise<NotSentResult<T>> {
  try {
    const session = await captureCurrentSession();
    const { accountId, jwt } = session;
    if (!accountId || !jwt) return { ok: false, reason: "forbidden" };
    const db = await getDb();
    const { applyEventMutex } = await import("../projection");
    return await applyForCurrentSession(session, () =>
      applyEventMutex.runExclusive(async () => {
        const { vaultId, relationshipId } = customer;
        if (getActiveVaultIdSyncMaybe() !== vaultId) return { ok: false, reason: "changed" };
        if (isLimitedVault(vaultId)) return { ok: false, reason: "forbidden" };
        const role = await readCurrentTallyNoteRole(db, vaultId, accountId);
        if (!role) return { ok: false, reason: "forbidden" };
        const custom = role === "owner" ? null : await readCachedCustomRole(db, vaultId, accountId);
        if (
          custom === "unreadable" ||
          restrictedVisibility(custom?.visibility) ||
          (dismiss &&
            (!canPerformAction(role, "entry.delete") ||
              !customRoleAllowsAction(custom, "entry.delete")))
        )
          return { ok: false, reason: "forbidden" };
        const relationship = await db.getFirstAsync(
          "SELECT id FROM relationships WHERE id=? AND vault_id=? AND archived_at IS NULL",
          relationshipId,
          vaultId,
        );
        if (getActiveVaultIdSyncMaybe() !== vaultId) return { ok: false, reason: "changed" };
        if (!relationship) return { ok: false, reason: "missing" };
        return work(db, accountId);
      }),
    );
  } catch (error) {
    return { ok: false, reason: error instanceof SessionChangedError ? "changed" : "unavailable" };
  }
}

export function listNotSentTallies(
  customer: NotSentCustomer,
  options?: { currency?: string; excludeCreditRefused?: boolean },
): Promise<NotSentResult<NotSentTally[]>> {
  return withCustomer(customer, false, async (db, accountId) => {
    const rows = await db.getAllAsync<RefusedRow>(
      `SELECT f.id,f.tab_id,f.payload,f.created_at,f.reason,l.role,l.currency ${eligible}
        AND (? IS NULL OR l.currency=?) AND (?=0 OR f.reason<>'credit_limit_exceeded')
        ORDER BY f.created_at DESC, f.id`,
      customer.vaultId,
      customer.relationshipId,
      accountId,
      options?.currency ?? null,
      options?.currency ?? null,
      options?.excludeCreditRefused ? 1 : 0,
    );
    const value: NotSentTally[] = [];
    for (const row of rows) {
      const payload = JSON.parse(row.payload) as Partial<AppendRequest> | null;
      if (
        !payload ||
        (payload.direction !== "a_to_b" && payload.direction !== "b_to_a") ||
        typeof payload.amount !== "string"
      )
        continue;
      let amountMinor: number;
      try {
        amountMinor = wireToMinor(payload.amount);
      } catch {
        continue;
      }
      if (amountMinor <= 0) continue;
      value.push({
        id: row.id,
        tabId: row.tab_id,
        amountMinor,
        direction: entryTypeFor(row.role, payload.direction),
        occurredAtMs:
          typeof payload.occurred_at_ms === "number" && Number.isSafeInteger(payload.occurred_at_ms)
            ? payload.occurred_at_ms
            : row.created_at,
        note: typeof payload.note === "string" ? payload.note : null,
        currency: row.currency,
        method: isReceiptMethod(payload.receipt_method) ? payload.receipt_method : null,
        refusalCode: row.reason,
      });
    }
    return { ok: true, value };
  });
}

/** Omit the ID to dismiss every terminal refused append for this customer. */
export async function dismissNotSentTallies(
  customer: NotSentCustomer,
  id?: string,
): Promise<NotSentResult<string[]>> {
  const result = await withCustomer(customer, true, async (db, accountId) => {
    const rows = await db.getAllAsync<{ id: string; tab_id: string }>(
      `UPDATE tab_failed_ops SET payload=json_set(payload,'$._kaata_dismissed',1)
        WHERE id IN (SELECT f.id ${eligible} AND (? IS NULL OR f.id=?))
        RETURNING id,tab_id`,
      customer.vaultId,
      customer.relationshipId,
      accountId,
      id ?? null,
      id ?? null,
    );
    if (id && !rows.length) {
      const state = await db.getFirstAsync<{ pending: number; sent: number }>(
        `SELECT
          EXISTS(SELECT 1 FROM tab_outbox o WHERE o.id=? AND o.tab_id=l.tab_id
            AND o.vault_id=l.vault_id AND o.op='append') AS pending,
          EXISTS(SELECT 1 FROM tab_entries e WHERE e.id=? AND e.tab_id=l.tab_id
            AND e.kind='entry' AND e.created_by=l.role AND e.local_pending=0) AS sent
         FROM tab_links l WHERE l.vault_id=? AND l.relationship_id=?
         ORDER BY pending DESC, sent DESC LIMIT 1`,
        id,
        id,
        customer.vaultId,
        customer.relationshipId,
      );
      return {
        ok: false,
        reason: state?.pending ? "pending" : state?.sent ? "already_sent" : "missing",
      };
    }
    return { ok: true, value: rows };
  });
  if (!result.ok) return result;
  for (const tabId of new Set(result.value.map((row) => row.tab_id))) {
    emitTabApplied({
      tabId,
      ...customer,
      origin: "local",
      newFromThem: 0,
      statusChangedOnMine: 0,
    });
  }
  return { ok: true, value: result.value.map((row) => row.id).sort() };
}
