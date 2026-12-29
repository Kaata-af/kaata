import type { SessionSnapshot } from "./auth";
import type { Receipt, SummaryBook } from "./business-summary";
import { summaryRange } from "./business-summary";
import type { Calendar } from "./calendar";
import { cashCurrency, cashExchangeCurrencies, deriveCashBook, type StoredCash } from "./cash-book-model";
import { customerFlows, hawalaCashCurrencies, hawalaCashRows } from "./cash-book-store";
import { getEnabledCurrencies } from "./currency";
import { effectiveEntryCurrencySql } from "./currency-scope";
import { listActiveVaults, listCustomerBalances, listLedgerCurrencies } from "./db";
import type { SQLiteTx } from "./db-tx";
import { originalFactor } from "./inventory-units";
import { inventoryView } from "./inventory-model";
import { addCatalogCost } from "./sale-cost";
import { readInventoryRows } from "./inventory-store";
import { sumAmounts } from "./money";
import { hasGold } from "./pro";
import { readCommissions, readSaleCosts } from "./profit-data";
import { unknownHistorySql } from "./tabs/history";
import { shiftLocalDay, type TallyDateRange } from "./tally-date-filter";
import {
  type Access,
  readTransactionRows,
  reportBookAccess,
  TransactionAccessError,
  withBookStore,
} from "./transaction-store";
import { needsReview, postedCashTransaction, transactionDay } from "./transaction-view";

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
         AND e.transfer_id IS NULL AND e.transfer_side IS NULL AND e.hawala_id IS NULL
      UNION ALL
      SELECT tl.vault_id, 'shared', te.id, tl.relationship_id, te.occurred_at,
        te.amount_minor, tl.currency, te.receipt_method,
        (te.status='pending' OR te.local_pending<>0 OR te.local_action_pending<>0)
        FROM tab_links tl JOIN tab_entries te ON te.tab_id=tl.tab_id
        WHERE tl.vault_id=? AND te.occurred_at>=? AND te.occurred_at<?
         AND te.kind='entry' AND te.voided_by_entry_id IS NULL AND te.removal_state IS NOT 'approved'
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

export type Coverage = {
  // null = offline local view. A successful empty listing is authoritative.
  allowed: ReadonlySet<string> | null;
  stale: boolean;
};

async function accessibleBooks(
  db: SQLiteTx,
  session: SessionSnapshot,
  active: string,
  activeCaps: Access,
  allowed: Coverage["allowed"],
  scope: string,
) {
  if (scope === "all" && !hasGold()) throw new TransactionAccessError();
  const choices: { id: string; name: string }[] = [];
  const books: { id: string; name: string; caps: Access }[] = [];
  const candidates = await listActiveVaults();
  const registered = allowed
    ? new Set(
        (
          await db.getAllAsync<{ id: string }>(
            "SELECT id FROM vaults WHERE archived_at IS NULL AND registered_with_server_at IS NOT NULL",
          )
        ).map((row) => row.id),
      )
    : null;
  for (const { id, name } of candidates) {
    if (registered?.has(id) && !allowed?.has(id)) continue;
    try {
      const caps = id === active ? activeCaps : await reportBookAccess(db, id, session);
      choices.push({ id, name });
      if (scope === "all" || scope === id) books.push({ id, name, caps });
    } catch (error) {
      if (!(error instanceof TransactionAccessError) || id === active) throw error;
    }
  }
  if (!choices.some((b) => b.id === active) || !books.length) throw new TransactionAccessError();
  return { choices, books };
}

export function readBusinessSummaryAccess(
  session: SessionSnapshot,
  active: string,
  allowed: ReadonlySet<string>,
  scope: string,
) {
  return withBookStore(session, active, "read", (db, caps) =>
    accessibleBooks(db, session, active, caps, allowed, scope),
  );
}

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
  months = false,
) {
  return withBookStore(session, active, "read", async (db, activeCaps) => {
    const access = await accessibleBooks(db, session, active, activeCaps, coverage.allowed, scope);
    const month = summaryRange(months ? "months" : "month", now, calendar);
    // The hook reuses the long snapshot for both monthly charts. In the
    // first five months six months reaches into the preceding calendar year.
    const earliest = months ? summaryRange("year", now, calendar).start : shiftLocalDay(now, -6);
    const range = { start: Math.min(month.start, earliest), end: month.end };
    const from = transactionDay(range.start),
      until = transactionDay(range.end);
    const books: SummaryBook[] = [];
    for (const { id, name, caps } of access.books) {
      try {
        const drafts = caps.canAccessTransactions ? await readTransactionRows(db, id, caps) : [];
        // Failed revisions cannot move cash, change quantities or create
        // sales. Keep the review badge over the confirmed value.
        const problems = new Map(drafts.filter(needsReview).map((row) => [row.id, row.status]));
        const records = drafts.map((row) => postedCashTransaction(row) ?? { ...row, deleted: true });
        const cashRows = caps.canAccessTransactions
          ? await db.getAllAsync<StoredCash>(
              `WITH visible AS (
                 SELECT *, COALESCE(CASE WHEN account_id IN ('',?) THEN pending END, confirmed) AS record
                 FROM book_cashbook WHERE vault_id=?
               )
               SELECT * FROM visible WHERE kind IN ('day','exchange') OR (
                 json_extract(record,'$.currency')=? AND
                 json_extract(record,'$.occurred_at_ms')>=? AND json_extract(record,'$.occurred_at_ms')<?)`,
              caps.owner,
              id,
              currency,
              range.start,
              range.end,
            )
          : [];
        const currencies = [
          ...new Set([
            ...(await getEnabledCurrencies(id)),
            ...(await listLedgerCurrencies(id)),
            ...(caps.canAccessTransactions ? await hawalaCashCurrencies(db, id) : []),
            ...cashExchangeCurrencies(cashRows, caps.owner),
            ...records.filter((r) => !r.deleted).map((r) => r.currency),
            ...cashRows
              .filter(
                (r) =>
                  r.kind === "day" && (r.confirmed || !r.account_id || r.account_id === caps.owner),
              )
              .map((r) => r.id.slice(0, 3)),
          ]),
        ];
        const people = await listCustomerBalances(id, currency);
        const known = people.filter((person) => person.tab_unsynced !== 1);
        const balances = {
          collect: sumAmounts(
            known.filter(({ balance }) => balance > 0).map(({ balance }) => balance),
          ),
          pay: sumAmounts(
            known.filter(({ balance }) => balance < 0).map(({ balance }) => -balance),
          ),
          pending: known.length !== people.length,
        };
        const selected = records.filter(
          (r) => r.date >= from && r.date < until && r.currency === currency,
        );
        const missing = (await unknownCurrencies(db, id)).includes(currency);
        // Dashboard charts need recorded flows and the actual closing count
        // only. Never present the first day of a bounded query as an opening.
        let cashDays: SummaryBook["cashDays"] = [];
        let cashReview = false;
        let payments: Receipt[] = [];
        if (caps.canAccessTransactions && cashCurrency(currency) && currencies.includes(currency)) {
          const movements = await customerFlows(
            db,
            id,
            caps.owner,
            currency,
            range.end,
            undefined,
            range.start,
            months,
          );
          const cash = deriveCashBook(
            currency,
            transactionDay(range.end - 1),
            currencies,
            [],
            caps,
            cashRows.filter((r) => r.kind !== "day" || r.id.slice(4) >= from),
            movements,
            selected,
            missing,
            await hawalaCashRows(db, id, currency, range.end, range.start),
          );
          cashDays = [cash.day, ...cash.history];
          cashReview = cash.missing || cash.review;
          // Reuse the authorized, stock-filtered query. Classifying a drawer
          // entry never alters the original ledger's receipt method.
          payments = movements
            .filter((m) => m.direction === "in" && !!m.name && m.method !== "other")
            .map((m) => ({
              id: m.id,
              source: m.source,
              person: m.name,
              currency: m.currency,
              amount_minor: m.amount_minor,
              method: m.method,
              pending: m.pending,
              occurred_at: m.occurred_at_ms,
            }))
            .sort((a, b) => b.occurred_at - a.occurred_at || b.id.localeCompare(a.id));
        } else if (!caps.canAccessTransactions && cashCurrency(currency)) {
          // A member without a grant can still see ordinary customer receipts.
          payments = await receipts(db, id, caps.owner, range);
        }
        let stock: SummaryBook["stock"];
        if (
          caps.canAccessTransactions &&
          caps.canReadInventory &&
          caps.canReadSaleCosts !== false &&
          cashCurrency(currency)
        ) {
          const inventory = await readInventoryRows(db, id, caps.owner);
          // Stock follows the product even if a customer paid in another
          // currency. Only the catalog valuation below is currency-specific.
          const { products } = inventoryView(inventory, records);
          stock = {
            currency,
            available: 0,
            low: 0,
            out: 0,
            products: new Map(),
            costs: new Map(),
            onHand: 0n,
          };
          for (const product of products) {
            stock.products.set(product.id, product.name);
            stock.costs.set(product.id, product);
            // Archiving a product or selling it in another currency must not
            // erase its identity from historical sales.
            if (product.currency !== currency || product.archived) continue;
            stock.onHand = addCatalogCost(
              stock.onHand,
              product.on_hand_milli,
              product.cost_minor,
              originalFactor(product),
            );
            if (product.on_hand_milli <= 0) stock.out++;
            else {
              stock.available++;
              if (product.on_hand_milli <= product.low_milli * originalFactor(product)) stock.low++;
            }
          }
        }
        const costs = !caps.canAccessTransactions
          ? null
          : (stock?.costs ?? (await readSaleCosts(db, id, caps, drafts, selected)));
        books.push({
          id,
          name,
          costs,
          commissions: caps.canAccessTransactions
            ? (await readCommissions(db, id)).filter(
                (row) => row.currency === currency && row.date >= from && row.date < until,
              )
            : [],
          canAccessTransactions: caps.canAccessTransactions,
          currencies,
          balances,
          people: known
            .filter((person) => person.balance !== 0)
            .map(({ id, name, balance }) => ({ id, name, balance })),
          missing,
          cashDays,
          cashReview,
          stock,
          receipts: payments,
          transactions: selected.map(
            ({ id, kind, date, currency, amount_minor, status, deleted, bill, stock: lines }) => ({
              id,
              kind,
              date,
              currency,
              amount_minor,
              status: problems.get(id) ?? status,
              deleted,
              ...(bill && {
                bill: {
                  customer: bill.customer,
                  paid_minor: bill.paid_minor,
                  items: bill.items.map(({ product_id, qty_milli, unit_cost_minor }) => ({
                    product_id, qty_milli, ...(costs && unit_cost_minor !== undefined && { unit_cost_minor }),
                  })),
                },
              }),
              ...((stock || costs) &&
                lines?.length && {
                  stock: lines,
                  stockOnly: !bill || bill.items.every((item) => !!item.product_id),
                }),
            }),
          ),
        });
      } catch (error) {
        if (!(error instanceof TransactionAccessError) || id === active) throw error;
      }
    }
    if (!books.length || (scope === "all" && !hasGold())) throw new TransactionAccessError();
    const { choices } = access;
    const ids = new Set(choices.map((b) => b.id));
    const incomplete = coverage.allowed && [...coverage.allowed].some((id) => !ids.has(id));
    return {
      books,
      choices,
      scope,
      currency,
      months,
      incomplete: !!incomplete,
      stale: coverage.stale,
    };
  });
}
