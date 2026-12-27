import { captureCurrentSession } from "./auth";
import { getPerson } from "./db";
import { getActiveVaultIdSyncMaybe, isLimitedVault } from "./db-tx";
import { toMinorUnits } from "./money";
import { personCurrencyRows } from "./multi-currency-view";
import { hasCustomerCurrencyActivity } from "./settled-customers";
import { withBookStore } from "./transaction-store";
import type { PersonWithBalance } from "./types";

export type BalanceCheckRow = { currency: string; minor: bigint | null };

function confirmedAmount(row: PersonWithBalance): bigint | null {
  if (
    row.tab_unsynced ||
    row.tab_pending ||
    row.tab_pending_count ||
    row.tab_pending_balance ||
    row.tab_close_pending ||
    // Beyond this range a REAL major-unit projection can lose a cent.
    Math.abs(row.balance) >= 2 ** 46
  )
    return null;
  try {
    return BigInt(toMinorUnits(row.balance));
  } catch {
    return null;
  }
}

/** Read the full book only on request. The same local session, role and
 * projection lock as Reports protects the totals and outstanding work. */
export async function readBalanceCheck(vault: string, personId: string) {
  const session = await captureCurrentSession();
  return withBookStore(session, vault, "read", async (db) => {
    const person = await getPerson(personId, undefined, { allCurrencies: true });
    if (!person || person.id !== personId || person.archived_at != null) return null;
    // Pending credit changes can be absent from the projected ledger. An
    // unconfirmed currency edit can also have moved its source already.
    const blocked = await db.getAllAsync<{ currency: string | null }>(
      `WITH customer AS (
         SELECT id FROM relationships WHERE vault_id=? AND user_b_id=? AND archived_at IS NULL
       )
       SELECT DISTINCT CASE
         WHEN json_type(e.payload_json,'$.changes.currency') IS NOT NULL THEN NULL
         ELSE COALESCE(x.currency,json_extract(e.payload_json,'$.currency'),v.legacy_currency,v.currency)
       END AS currency
       FROM event_log e JOIN vaults v ON v.id=e.vault_id
       LEFT JOIN entries x ON x.id=e.target_id AND x.vault_id=e.vault_id
       WHERE e.vault_id=? AND (e.relationship_id IN customer OR x.relationship_id IN customer)
         AND e.event_type IN ('entry_created','entry_amended','entry_deleted','entry_settled')
         AND ((e.applied_at IS NULL AND e.rejected_at IS NULL AND e.tombstone_reason IS NULL)
           OR (e.server_acked_at IS NULL AND e.applied_at IS NOT NULL
             AND (v.registered_with_server_at IS NOT NULL OR ?=1)))
       UNION
       SELECT json_extract(h.input,'$.currency') FROM hawala_outbox h
       WHERE h.vault_id=? AND h.status<>'refused' AND EXISTS (
         SELECT 1 FROM json_each(json_array('sender','recipient')) side
         WHERE json_extract(h.input,'$.'||side.value||'.relationship_id') IN customer
           AND COALESCE(json_extract(h.input,'$.'||side.value||'.settlement'),'ledger')='ledger')
       UNION
       SELECT l.currency FROM tab_links l WHERE l.vault_id=? AND l.relationship_id IN customer
         AND (l.last_synced_at IS NULL OR l.last_error IS NOT NULL
           OR l.unjoined_invitation IS NULL OR (l.unjoined_invitation=1 AND l.closed_at IS NULL)
           OR EXISTS (SELECT 1 FROM tab_outbox o WHERE o.tab_id=l.tab_id AND o.vault_id=l.vault_id)
           OR EXISTS (SELECT 1 FROM tab_entries t WHERE t.tab_id=l.tab_id
             AND (t.local_pending<>0 OR t.local_action_pending<>0 OR t.removal_state='pending' OR t.proposal_json IS NOT NULL
               OR (t.voided_by_entry_id IS NULL AND t.kind<>'void' AND t.status='pending'))))`,
      vault,
      personId,
      vault,
      session.accountId ? 1 : 0,
      vault,
      vault,
    );
    if (getActiveVaultIdSyncMaybe() !== vault || isLimitedVault(vault)) return null;
    const unavailable = new Set(blocked.map((r) => r.currency));
    const rows: BalanceCheckRow[] = [];
    for (const row of personCurrencyRows(person)) {
      if (!row.currency || !hasCustomerCurrencyActivity(row)) continue;
      const minor =
        unavailable.has(null) || unavailable.has(row.currency) ? null : confirmedAmount(row);
      rows.push({ currency: row.currency, minor });
      unavailable.delete(row.currency);
    }
    for (const currency of unavailable) if (currency) rows.push({ currency, minor: null });
    return { name: person.name, rows };
  });
}
