import { randomUUID } from "expo-crypto";
import { applyForUnchangedLocalSession, SessionChangedError, type SessionSnapshot } from "./auth";
import { creditWarning, finishCreditAdmission } from "./credit-limits";
import { getEnabledCurrencies } from "./currency";
import { entryCurrencyMatchesSql } from "./currency-scope";
import { getPerson, listAllPeopleForSearch, listLedgerCurrencies } from "./db";
import { getActiveVaultIdSyncMaybe, getInstallIdSync, type SQLiteTx } from "./db-tx";
import { transferUndoEntryId, transferUndoEventId } from "./entry-correction-ids";
import { preparePrivateEntry } from "./event-log";
import { applyLocalEventsAtomically, AtomicEventRejectionError } from "./projection";
import { unjoinedInvitationSql } from "./tabs/history";
import { bookAccess, TransactionAccessError, withBookStore } from "./transaction-store";
import {
  exchangeFits,
  transferNote,
  transferBalances,
  validateTransfer,
  type TransferAccount,
  type TransferDraft,
} from "./transfer-model";

export type { TransferAccount, TransferDraft } from "./transfer-model";

export class TransferError extends Error {
  constructor(readonly code: "invalid" | "access" | "changed" | "credit" | "shared" | "settled" | "storage") {
    super(code);
    this.name = "TransferError";
  }
}

function transferFailure(error: unknown): never {
  if (error instanceof TransferError) throw error;
  if (error instanceof SessionChangedError) throw new TransferError("changed");
  if (error instanceof TransactionAccessError || error instanceof AtomicEventRejectionError)
    throw new TransferError("access");
  throw new TransferError("storage");
}

type AccountRow = { id: string; person: string; currency: string | null; shared: number };

// A pending share can still carry private history into its opening balance.
// Check all currencies and both invitation directions, including legacy links.
async function relationships(
  tx: SQLiteTx,
  vaultId: string,
  session: SessionSnapshot,
  draft?: TransferDraft,
) {
  const scope = `${session.accountId}:${vaultId}:`;
  return tx.getAllAsync<AccountRow>(
    `SELECT r.id,r.user_b_id AS person,r.default_entry_currency AS currency,
       (EXISTS (SELECT 1 FROM tab_links t WHERE t.vault_id=r.vault_id AND t.relationship_id=r.id
           AND (t.closed_at IS NULL OR (${unjoinedInvitationSql("t")} AND EXISTS (
             SELECT 1 FROM tab_entries opening WHERE opening.tab_id=t.tab_id AND opening.kind='opening'
             AND opening.status='pending' AND opening.voided_by_entry_id IS NULL))))
        OR EXISTS (SELECT 1 FROM app_meta WHERE key IN (? || r.id, ? || r.id) AND value <> '')) AS shared
     FROM relationships r JOIN users u ON u.id=r.user_b_id
     WHERE r.vault_id=? AND r.archived_at IS NULL AND u.is_local_self=0
       ${draft ? "AND r.user_b_id IN (?,?)" : ""}`,
    "tab_group_create:" + scope,
    "tab_group_pending_join:" + scope,
    vaultId,
    ...(draft ? [draft.fromId, draft.toId] : []),
  );
}

function checkBook(vaultId: string) {
  if (getActiveVaultIdSyncMaybe() !== vaultId) throw new TransferError("changed");
}

// Resolve the other customer only for a full-access book view. Never put
// their identity in the note that travels on bills and shared statements.
export async function readTransferPeer(session: SessionSnapshot, vaultId: string, entryId: string) {
  return withBookStore(session, vaultId, "read", async (tx) => {
    const peer = await tx.getFirstAsync<{
      name: string;
      currency: string;
      amount: number;
      side: "from" | "to";
    }>(
      `SELECT u.display_name AS name, p.currency, p.amount_afn AS amount, p.transfer_side AS side
       FROM entries e JOIN entries p ON p.vault_id=e.vault_id AND p.transfer_id=e.transfer_id
         AND p.transfer_side<>e.transfer_side
       JOIN relationships r ON r.id=p.relationship_id AND r.vault_id=e.vault_id
       JOIN users u ON u.id=r.user_b_id
       WHERE e.id=? AND e.vault_id=? AND e.transfer_id IS NOT NULL
         AND e.deleted_at IS NULL AND p.deleted_at IS NULL AND r.archived_at IS NULL`,
      entryId,
      vaultId,
    );
    checkBook(vaultId);
    return peer;
  });
}

export async function readTransferAccounts(session: SessionSnapshot, vaultId: string) {
  try {
    return await withBookStore(session, vaultId, "read", async (tx, access) => {
      const accounts = new Map<string, TransferAccount & { relationshipId: string }>();
      if (access.canCreate) {
        const rows = await relationships(tx, vaultId, session);
        const eligible = new Map(rows.filter((r) => !r.shared).map((r) => [r.person, r]));
        // Reuse the home ledger, including the opening balances of closed
        // shared periods. Each query already runs under the same writer lock.
        for (const code of await listLedgerCurrencies(vaultId)) {
          for (const person of await listAllPeopleForSearch(vaultId, code)) {
            const row = eligible.get(person.id);
            if (!row) continue;
            const account = accounts.get(person.id) ?? {
              id: person.id,
              relationshipId: row.id,
              name: person.name,
              phone: person.phone,
              ...(person.customer_number ? { customer_number: person.customer_number } : {}),
              currency: row.currency,
              balances: {} as Record<string, number>,
            };
            account.balances[code] = person.balance;
            accounts.set(person.id, account);
          }
        }
      }
      checkBook(vaultId);
      return { canCreate: access.canCreate, accounts: [...accounts.values()] };
    });
  } catch (error) {
    return transferFailure(error);
  }
}

async function checkDraft(
  tx: SQLiteTx,
  session: SessionSnapshot,
  vaultId: string,
  draft: TransferDraft,
) {
  const enabled = await getEnabledCurrencies(vaultId);
  try {
    validateTransfer(draft, enabled);
  } catch {
    throw new TransferError("invalid");
  }
  const rows = await relationships(tx, vaultId, session, draft);
  const from = rows.find((row) => row.person === draft.fromId);
  const to = rows.find((row) => row.person === draft.toId);
  if (!from || !to || rows.length !== (draft.exchangeSource ? 1 : 2))
    throw new TransferError("changed");
  if (from.shared || to.shared) throw new TransferError("shared");
  return { from, to };
}

export async function transferCreditWarning(
  session: SessionSnapshot,
  vaultId: string,
  draft: TransferDraft,
) {
  try {
    await withBookStore(session, vaultId, "read", async (tx, access) => {
      if (!access.canCreate) throw new TransferError("access");
      await checkDraft(tx, session, vaultId, draft);
    });
    // creditWarning takes the ledger mutex itself.
    return await applyForUnchangedLocalSession(session, async () => {
      checkBook(vaultId);
      const warning =
        (await creditWarning(
          draft.fromId,
          "debt",
          draft.fromAmount,
          vaultId,
          draft.fromCurrency,
        )) ||
        (await creditWarning(draft.toId, "payment", draft.toAmount, vaultId, draft.toCurrency));
      checkBook(vaultId);
      return warning;
    });
  } catch (error) {
    return transferFailure(error);
  }
}

export async function createTransfer(
  session: SessionSnapshot,
  vaultId: string,
  draft: TransferDraft,
  reviewed?: { from: number; to: number },
): Promise<{ transferId: string; pending: boolean }> {
  return postTransfer(session, vaultId, draft, randomUUID(), reviewed);
}

export function postTransferUndo(
  session: SessionSnapshot,
  vaultId: string,
  draft: TransferDraft,
  undo: { id: string; originalId: string; attempt: number; localOnly: boolean; preflight: (tx: SQLiteTx) => Promise<void> },
): Promise<{ transferId: string; pending: boolean }> {
  return postTransfer(session, vaultId, draft, undo.id, undefined, undo);
}

async function postTransfer(
  session: SessionSnapshot,
  vaultId: string,
  draft: TransferDraft,
  transferId: string,
  reviewed?: { from: number; to: number },
  undo?: { originalId: string; attempt: number; localOnly: boolean; preflight: (tx: SQLiteTx) => Promise<void> },
): Promise<{ transferId: string; pending: boolean }> {
  try {
    const accounts = await withBookStore(session, vaultId, "read", async (tx, access) => {
      if (!access.canCreate) throw new TransferError("access");
      return checkDraft(tx, session, vaultId, draft);
    });
    let pending = false;
    const firstId = await applyForUnchangedLocalSession(session, async () => {
      const guard = () => checkBook(vaultId);
      guard();
      const events = (["from", "to"] as const).map((side) => {
        const entry = preparePrivateEntry({
          relationshipId: accounts[side].id,
          type: side === "from" ? "debt" : "payment",
          currency: side === "from" ? draft.fromCurrency : draft.toCurrency,
          amountAfn: side === "from" ? draft.fromAmount : draft.toAmount,
          occurredAtMs: draft.occurredAtMs,
          note: transferNote(transferId, side, draft.note, draft.locale, draft.exchangeSource),
        }, undo ? {
          entryId: transferUndoEntryId(transferId, side),
          eventId: transferUndoEventId(transferId, side, getInstallIdSync(), undo.attempt),
        } : undefined);
        entry.payload.transfer_id = transferId;
        entry.payload.transfer_side = side;
        if (undo) entry.payload.transfer_undo_of = undo.originalId;
        if (draft.exchangeSource)
          entry.payload.balance_exchange = draft.exchangeSource === side ? "source" : "destination";
        return entry;
      });
      await applyLocalEventsAtomically(events, {
        guard,
        localOnlyTransferUndo: undo?.localOnly,
        onTransferPending: () => {
          pending = true;
        },
        preflight: async (tx) => {
          await undo?.preflight(tx);
          if (!(await bookAccess(tx, vaultId, session)).canCreate)
            throw new TransferError("access");
          const current = await checkDraft(tx, session, vaultId, draft);
          if (current.from.id !== accounts.from.id || current.to.id !== accounts.to.id)
            throw new TransferError("changed");
          const from = await getPerson(draft.fromId, draft.fromCurrency);
          const to = await getPerson(draft.toId, draft.toCurrency);
          if (
            !from ||
            !to ||
            !exchangeFits(draft, from.balance, to.balance) ||
            (reviewed && (from.balance !== reviewed.from || to.balance !== reviewed.to))
          )
            throw new TransferError("changed");
          transferBalances(from.balance, to.balance, draft.fromAmount, draft.toAmount);
          // The pair must be newer than both frozen histories, even when
          // backdated or recorded by a phone with a slow clock.
          let recorded = Date.now();
          for (const { payload } of events) {
            const boundary = await tx.getFirstAsync<{ floor: number | null }>(
              `SELECT MAX(ms) AS floor FROM (
                 SELECT linked_at AS ms FROM tab_links WHERE vault_id=? AND relationship_id=?
                 UNION ALL SELECT settled_at_ms FROM settlements s WHERE s.vault_id=? AND s.relationship_id=?
                   AND ${entryCurrencyMatchesSql("s", payload.currency!)}
               )`,
              vaultId,
              payload.relationship_id,
              vaultId,
              payload.relationship_id,
            );
            recorded = Math.max(recorded, (boundary?.floor ?? 0) + 1);
          }
          for (const event of events) event.payload.recorded_at_ms = recorded;
        },
      });
      return events[0].event_id;
    });
    if (pending) {
      // Once committed, even an interrupted follow-up must not invite a second save.
      const status = await finishCreditAdmission(firstId, vaultId).catch(() => "pending");
      if (status === "refused") {
        const result = await withBookStore(session, vaultId, "read", (tx) =>
          tx.getFirstAsync<{ reason: string }>(
            "SELECT reason FROM credit_admission_intents WHERE event_id=? AND vault_id=?",
            firstId,
            vaultId,
          ),
        );
        throw new TransferError(result?.reason === "credit_limit_exceeded" ? "credit"
          : result?.reason === "insufficient_role" ? "access"
          : result?.reason === "transfer_original_settled" ? "settled"
          : result?.reason === "transfer_requires_private_accounts" ? "shared" : "changed");
      }
      pending = status !== "recorded";
    }
    return { transferId, pending };
  } catch (error) {
    return transferFailure(error);
  }
}
