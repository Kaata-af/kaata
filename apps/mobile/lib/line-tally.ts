// The customer and the tally behind one line of the stock. Read in the moment the
// line is opened, by its primary key, so its buttons are right on the first frame.
import { effectiveEntryCurrencySql } from "./currency-scope";
import { getFirstRowSync } from "./db-tx";
import type { LedgerMovementSource } from "./ledger-source";

export type LineTally = {
  personId: string;
  name: string;
  currency: string;
  /** The customer is not in the list any more, so the tally has no page to open. */
  removed: boolean;
};

type Row = { person_id: string; name: string | null; currency: string; archived_at: number | null };

const sources = {
  private: () => `SELECT r.user_b_id AS person_id, u.display_name AS name, r.archived_at,
      ${effectiveEntryCurrencySql("e")} AS currency
    FROM entries e
    JOIN relationships r ON r.id=e.relationship_id AND r.vault_id=e.vault_id
    JOIN users u ON u.id=r.user_b_id
    WHERE e.id=? AND e.vault_id=? AND e.deleted_at IS NULL`,
  shared: () => `SELECT r.user_b_id AS person_id, u.display_name AS name, r.archived_at,
      tl.currency AS currency
    FROM tab_entries te
    JOIN tab_links tl ON tl.tab_id=te.tab_id
    JOIN relationships r ON r.id=tl.relationship_id AND r.vault_id=tl.vault_id
    JOIN users u ON u.id=r.user_b_id
    WHERE te.id=? AND tl.vault_id=?`,
};

/** null: this phone does not have the tally, so nothing can be opened. */
export function readLineTally(
  vault: string,
  { id, entryKind }: Extract<LedgerMovementSource, { kind: "customer-entry" }>,
): LineTally | null {
  const row = getFirstRowSync<Row>(sources[entryKind](), id, vault);
  return row?.name
    ? {
        personId: row.person_id,
        name: row.name,
        currency: row.currency,
        removed: row.archived_at !== null,
      }
    : null;
}
