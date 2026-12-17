import type { SessionSnapshot } from "./auth";
import type { Receipt, SummaryBook } from "./business-summary";
import { summaryRange } from "./business-summary";
import type { Calendar } from "./calendar";
import { getEnabledCurrencies } from "./currency";
import { effectiveEntryCurrencySql } from "./currency-scope";
import { listActiveVaults, listAllPeopleForSearch, listLedgerCurrencies } from "./db";
import type { SQLiteTx } from "./db-tx";
import { currencyBalances } from "./multi-currency-view";
import { hasGold } from "./pro";
import { unknownHistorySql } from "./tabs/history";
import { shiftLocalDay, type TallyDateRange } from "./tally-date-filter";
import {
  readTransactionRows,
  reportBookAccess,
  TransactionAccessError,
  withBookStore,
} from "./transaction-store";
import { transactionDay } from "./transaction-view";

// A period's actual receipts span every phase of a relationship, including
// private entries before sharing and closed tabs. The carried opening in the
// next phase is never another payment. Settlement only changes the balance.
// Branches use the business date, not recorded_at, updated_at or sync time.
async function receipts(db: SQLiteTx, vault: string, owner: string, range: TallyDateRange) {
  const args = [vault, range.start, range.end] as const;
  return db.getAllAsync<Receipt>(
    `WITH received AS (
      SELECT e.vault_id, 'private' AS source, e.id, e.relationship_id, e.created_at AS occurred_at,
        CAST(ROUND(e.amount_afn * 100) AS INTEGER) AS amount_minor, ${effectiveEntryCurrencySql("e")} AS currency,
        e.receipt_method AS method, 0 AS pending
        FROM entries e WHERE e.vault_id=? AND e.created_at>=? AND e.created_at<?
         AND e.type='payment' AND e.deleted_at IS NULL AND e.is_deleted=0 AND e.disputed_at IS NULL
         AND e.transfer_id IS NULL AND e.transfer_side IS NULL
      UNION ALL
      SELECT tl.vault_id, 'shared', te.id, tl.relationship_id, te.occurred_at,
        te.amount_minor, tl.currency, te.receipt_method,
        (te.status='pending' OR te.local_pending<>0 OR te.local_action_pending<>0)
        FROM tab_links tl JOIN tab_entries te ON te.tab_id=tl.tab_id
        WHERE tl.vault_id=? AND te.occurred_at>=? AND te.occurred_at<?
         AND te.kind='entry' AND te.voided_by_entry_id IS NULL
         AND te.status IN ('recorded','accepted','pending')
         AND te.direction=CASE tl.role WHEN 'a' THEN 'b_to_a' WHEN 'b' THEN 'a_to_b' END
    )
    SELECT x.id,x.source,x.currency,x.occurred_at,x.amount_minor,x.method,x.pending,u.display_name AS person
    FROM received x
    JOIN relationships r ON r.id=x.relationship_id AND r.vault_id=x.vault_id
    JOIN users u ON u.id=r.user_b_id
    WHERE r.archived_at IS NULL AND x.currency NOT IN ('XAU','XAG','AUM','AGM')
      AND (x.method IS NULL OR x.method IN ('cash','bank'))
      AND NOT EXISTS (
        SELECT 1 FROM book_inventory i
         WHERE i.vault_id=x.vault_id AND i.kind=x.source AND i.id=x.id
           AND json_array_length(COALESCE(
             CASE WHEN i.account_id IN ('',?) THEN i.pending END, i.confirmed), '$.stock')>0)
    ORDER BY x.occurred_at DESC,x.id DESC`,
    ...args,
    ...args,
    owner,
  );
}

async function unknownCurrencies(db: SQLiteTx, vault: string) {
  const rows = await db.getAllAsync<{ currency: string }>(
    `SELECT DISTINCT tl.currency FROM tab_links tl
     JOIN relationships r ON r.id=tl.relationship_id AND r.vault_id=tl.vault_id
     WHERE tl.vault_id=? AND r.archived_at IS NULL AND
       (tl.last_synced_at IS NULL OR tl.last_error IS NOT NULL OR (${unknownHistorySql()}))`,
    vault,
  );
  return rows.map((r) => r.currency);
}

// Home does not open other books, sync the network or recalculate balances.
// Its rotating currency card can reuse this one bounded read across all pages.
export function readToday(session: SessionSnapshot, active: string, now: number) {
  return withBookStore(session, active, "read", async (db, caps) => {
    const range = summaryRange("today", now, "gregorian");
    return {
      range,
      rows: await receipts(db, active, caps.owner, range),
      missing: await unknownCurrencies(db, active),
    };
  });
}

export type Coverage = {
  // null = offline local view. A successful empty listing is authoritative.
  allowed: ReadonlySet<string> | null;
  stale: boolean;
};

// The active book is the access anchor even for the combined read. No changes
// to the global book selector, permissions or transaction write checks.
export function readBusinessSummary(
  session: SessionSnapshot,
  active: string,
  currency: string,
  now: number,
  calendar: Calendar,
  coverage: Coverage,
  scope: string = active,
) {
  return withBookStore(session, active, "read", async (db, activeCaps) => {
    if (scope === "all" && !hasGold()) throw new TransactionAccessError();
    const month = summaryRange("month", now, calendar);
    const range = { start: Math.min(month.start, shiftLocalDay(now, -6)), end: month.end };
    const from = transactionDay(range.start),
      until = transactionDay(range.end);
    const books: SummaryBook[] = [];
    const choices: { id: string; name: string }[] = [];
    const candidates = await listActiveVaults();
    const registered = new Set(
      (
        await db.getAllAsync<{ id: string }>(
          "SELECT id FROM vaults WHERE archived_at IS NULL AND registered_with_server_at IS NOT NULL",
        )
      ).map((row) => row.id),
    );
    for (const { id, name } of candidates) {
      if (registered.has(id) && coverage.allowed && !coverage.allowed.has(id)) continue;
      try {
        const caps = id === active ? activeCaps : await reportBookAccess(db, id, session);
        choices.push({ id, name });
        if (scope !== "all" && scope !== id) continue;
        const records = caps.canAccessTransactions ? await readTransactionRows(db, id, caps) : [];
        const currencies = [
          ...new Set([
            ...(await getEnabledCurrencies(id)),
            ...(await listLedgerCurrencies(id)),
            ...records.filter((r) => !r.deleted).map((r) => r.currency),
          ]),
        ];
        const people = await listAllPeopleForSearch(id, currency);
        const balances = currencyBalances(people, currency)[0] ?? {
          collect: 0,
          pay: 0,
          pending: false,
        };
        books.push({
          id,
          name,
          canAccessTransactions: caps.canAccessTransactions,
          currencies,
          balances,
          missing: (await unknownCurrencies(db, id)).includes(currency),
          receipts: await receipts(db, id, caps.owner, range),
          transactions: records
            .filter((r) => r.date >= from && r.date < until)
            .map(({ kind, date, currency, amount_minor, status, deleted }) => ({
              kind,
              date,
              currency,
              amount_minor,
              status,
              deleted,
            })),
        });
      } catch (error) {
        if (!(error instanceof TransactionAccessError) || id === active) throw error;
      }
    }
    if (!choices.some((b) => b.id === active) || !books.length || (scope === "all" && !hasGold()))
      throw new TransactionAccessError();
    const ids = new Set(choices.map((b) => b.id));
    const incomplete = coverage.allowed && [...coverage.allowed].some((id) => !ids.has(id));
    return { books, choices, scope, currency, incomplete: !!incomplete, stale: coverage.stale };
  });
}
