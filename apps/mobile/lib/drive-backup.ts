import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { effectiveEntryCurrencySql } from "./currency-scope";
import { inventorySources } from "./inventory-state";
import type { SQLiteTx } from "./db-tx";

export const BACKUP_DATABASE_LIMIT = 64 * 1024 * 1024;
const CSV_LIMIT = 24 * 1024 * 1024;
export const DRIVE_BACKUP_FILE_LIMIT = BACKUP_DATABASE_LIMIT + CSV_LIMIT + 4096;

const DATABASE = "Kaata.sqlite3";
const MANIFEST = "Kaata-backup-v1.sha256";
const README = `Kaata personal backup

This ZIP is unencrypted. Keep it private.

Extract the CSV files and open them in any spreadsheet app. Contacts, private
tallies, shared tallies, settlements, transactions, inventory and staff notes are separate
tables. Transactions use the selected business date. Other dates are UTC.
Amounts are in the listed currency's major units. Private
debt means you gave money or goods. Private payment means you received it.
Shared records show who gave, their status and whether they were voided or
still pending. Keep statuses and settlement history in mind when totaling rows.

Transactions are independent of customer balances. Sales and other income
are money in. Purchases and expenses are money out. Total each currency
separately. Review unsynced transaction changes after restoring a backup.

Inventory shows the stock on this phone, including pending sales and purchases.
Negative counts need review. Quantities use the smallest size. Price and cost
use the original pricing unit. Size definitions include optional sale prices
in minor currency units.

This ZIP excludes photos, PDFs and voice notes. They sync separately in Kaata.
Finish uploading pending attachments before you reset or replace your phone.

Kaata.sqlite3 is the complete sanitized database. It can be opened with any
SQLite reader. To restore in Kaata, keep the original ZIP intact and select it
under Backups. Restoration uses the database, not edits to the CSV files.
`;

export class DriveBackupTooLargeError extends Error {}

type Cell = string | number | null;
type CsvTables = Record<string, Uint8Array>;

function utc(column: string): string {
  return `strftime('%Y-%m-%dT%H:%M:%fZ', ${column}/1000.0, 'unixepoch')`;
}

const CONTACT = `JOIN relationships r ON r.id = e.relationship_id AND r.vault_id = e.vault_id
  JOIN users u ON u.id = r.user_b_id JOIN vaults v ON v.id = r.vault_id`;
const SHARED_CONTACT = `JOIN tab_links l ON l.tab_id = e.tab_id
  LEFT JOIN relationships r ON r.id = l.relationship_id AND r.vault_id = l.vault_id
  LEFT JOIN users u ON u.id = r.user_b_id JOIN vaults v ON v.id = l.vault_id`;

const TABLES = [
  {
    file: "Contacts.csv",
    columns: ["Kaata", "Contact", "Phone", "Customer note", "Archived at UTC", "Contact ID"],
    sql: `SELECT v.name, u.display_name, u.phone_e164, r.note, ${utc("r.archived_at")}, r.id
          FROM relationships r JOIN users u ON u.id = r.user_b_id JOIN vaults v ON v.id = r.vault_id
          ORDER BY v.name, u.display_name, r.id`,
  },
  {
    file: "Private tallies.csv",
    columns: [
      "Kaata",
      "Contact",
      "Date UTC",
      "Direction",
      "Amount",
      "Currency",
      "Note",
      "Tally ID",
    ],
    sql: `SELECT v.name, u.display_name, ${utc("e.created_at")},
            CASE e.type WHEN 'debt' THEN 'Gave' ELSE 'Received' END,
            e.amount_afn, ${effectiveEntryCurrencySql("e", "v")}, e.note, e.id
          FROM entries e ${CONTACT} WHERE e.is_deleted = 0
          ORDER BY v.name, e.created_at, e.id`,
  },
  {
    file: "Shared tallies.csv",
    columns: [
      "Kaata",
      "Contact",
      "Date UTC",
      "Direction",
      "Amount",
      "Currency",
      "Note",
      "Kind",
      "Status",
      "Voided",
      "Pending upload",
      "Tally ID",
    ],
    sql: `SELECT v.name, COALESCE(u.display_name, l.other_label), ${utc("e.occurred_at")},
            CASE WHEN (e.direction = 'a_to_b' AND l.role = 'a') OR
                      (e.direction = 'b_to_a' AND l.role = 'b') THEN 'Gave' ELSE 'Received' END,
            ROUND(e.amount_minor / 100.0, 2), l.currency, e.note, e.kind, e.status,
            CASE WHEN e.voided_by_entry_id IS NULL THEN 'No' ELSE 'Yes' END,
            CASE WHEN e.local_pending = 0 AND NOT EXISTS (
              SELECT 1 FROM tab_outbox o WHERE o.vault_id=l.vault_id AND o.tab_id=e.tab_id
                AND o.op='proposal' AND json_extract(o.payload,'$.entry_id')=e.id
            ) THEN 'No' ELSE 'Yes' END, e.id
          FROM tab_entries e ${SHARED_CONTACT} ORDER BY v.name, e.occurred_at, e.id`,
  },
  {
    file: "Settlements.csv",
    columns: ["Kaata", "Contact", "Date UTC", "Kind", "Settlement ID"],
    sql: `SELECT v.name, u.display_name, ${utc("e.settled_at_ms")}, 'Private', e.id
          FROM settlements e ${CONTACT}
          UNION ALL
          SELECT v.name, COALESCE(u.display_name, l.other_label), ${utc("e.settled_at_ms")}, 'Shared', e.id
          FROM tab_settlements e ${SHARED_CONTACT} ORDER BY 1, 3, 5`,
  },
  {
    file: "Inventory.csv",
    columns: ["Kaata", "Product", "SKU", "Category", "Unit", "On hand", "Low at", "Currency", "Price", "Cost", "Archived", "Product ID", "Pricing unit", "Sizes"],
    sql: `WITH sources AS (${inventorySources}),
          items AS (
            SELECT vault_id,kind,id,pending,CASE WHEN held OR refused THEN COALESCE(json_extract(fallback,'$.pending'),confirmed)
              -- Until an edit in conflict is settled, the saved sizes count, as in countedCatalog.
              WHEN kind='product' AND problem IS NOT NULL AND confirmed IS NOT NULL
                THEN json_set(COALESCE(pending,confirmed),'$.sizes',json(json_extract(confirmed,'$.sizes')))
              ELSE COALESCE(pending,confirmed) END AS data
            FROM sources WHERE NOT removed
          ),
          sales AS (SELECT vault_id,id, CASE WHEN problem IS NOT NULL OR json_extract(pending,'$.posting.deferred')=1
            THEN confirmed ELSE COALESCE(pending,confirmed) END AS data FROM book_transactions),
          lines AS (
            SELECT vault_id, data, CASE json_extract(data,'$.kind') WHEN 'sale' THEN -1 ELSE 1 END AS sign
            FROM sales WHERE json_extract(data,'$.deleted')=0 AND json_extract(data,'$.kind') IN ('sale','purchase')
            UNION ALL
            SELECT vault_id, data, CASE json_extract(data,'$.direction') WHEN 'out' THEN -1 ELSE 1 END
            FROM items WHERE kind IN ('private','shared') AND json_extract(data,'$.voided')=0
          ),
          products AS (
            SELECT items.*,COALESCE((SELECT json_extract(s.value,'$.factor') FROM json_each(items.data,'$.sizes') s
              WHERE json_extract(s.value,'$.name')=json_extract(items.data,'$.unit') AND NOT COALESCE(json_extract(s.value,'$.retired'),0)),1) AS factor
            FROM items WHERE kind='product'
          ),
          -- Mirror purchaseCosts: first eligible day, transaction ID, then line.
          purchases AS (
            SELECT p.vault_id,p.id,json_extract(s.data,'$.date') AS day,s.id AS sale_id,l.key AS line,
              CASE WHEN json_extract(l.value,'$.size_factor') IS NULL THEN json_extract(l.value,'$.unit_minor')
                ELSE (json_extract(l.value,'$.unit_minor')*p.factor+json_extract(l.value,'$.size_factor')/2)
                     /json_extract(l.value,'$.size_factor') END AS cost
            FROM sales s JOIN json_each(s.data,'$.stock') l
            JOIN products p ON p.vault_id=s.vault_id AND p.id=json_extract(l.value,'$.product_id')
            WHERE json_extract(s.data,'$.kind')='purchase' AND json_extract(s.data,'$.deleted')=0
              AND json_extract(p.data,'$.cost_minor')=0
              AND json_extract(s.data,'$.currency')=json_extract(p.data,'$.currency')
              AND (json_extract(l.value,'$.size_id') IS NULL
                OR json_extract(l.value,'$.size')=json_extract(p.data,'$.unit')
                OR EXISTS (SELECT 1 FROM json_each(p.data,'$.sizes') sz
                  WHERE json_extract(sz.value,'$.id')=json_extract(l.value,'$.size_id'))
                OR EXISTS (SELECT 1 FROM json_each(p.pending,'$.sizes') sz
                  WHERE json_extract(sz.value,'$.id')=json_extract(l.value,'$.size_id')))
          ),
          ranked AS (
            SELECT *,row_number() OVER (PARTITION BY vault_id,id ORDER BY day,sale_id,line) AS position
            FROM purchases WHERE cost BETWEEN 1 AND 999999999999
          ),
          changes AS (
            SELECT vault_id,json_extract(l.value,'$.product_id') AS product_id,sign*json_extract(l.value,'$.qty_milli') AS delta,json_extract(l.value,'$.size_factor') AS factor
            FROM lines JOIN json_each(lines.data,'$.stock') l
            UNION ALL
            SELECT vault_id,json_extract(data,'$.product_id'),json_extract(data,'$.delta_milli'),json_extract(data,'$.size_factor') FROM items WHERE kind='adjustment'
          ),
          totals AS (SELECT c.vault_id,c.product_id,SUM(c.delta*COALESCE(c.factor,p.factor)) AS change_milli
            FROM changes c JOIN products p ON p.vault_id=c.vault_id AND p.id=c.product_id GROUP BY c.vault_id,c.product_id)
          SELECT v.name,json_extract(p.data,'$.name'),json_extract(p.data,'$.sku'),json_extract(p.data,'$.category'),
            COALESCE(json_extract(p.data,'$.sizes[0].name'),json_extract(p.data,'$.unit')),
            (json_extract(p.data,'$.opening_milli')*p.factor+COALESCE(t.change_milli,0))/1000.0,
            json_extract(p.data,'$.low_milli')*p.factor/1000.0,json_extract(p.data,'$.currency'),
            json_extract(p.data,'$.price_minor')/100.0,COALESCE(r.cost,json_extract(p.data,'$.cost_minor'))/100.0,
            CASE json_extract(p.data,'$.archived') WHEN 1 THEN 'Yes' ELSE 'No' END,p.id,json_extract(p.data,'$.unit'),json_extract(p.data,'$.sizes')
          FROM products p JOIN vaults v ON v.id=p.vault_id
          LEFT JOIN totals t ON t.vault_id=p.vault_id AND t.product_id=p.id
          LEFT JOIN ranked r ON r.vault_id=p.vault_id AND r.id=p.id AND r.position=1
          WHERE p.kind='product' ORDER BY 1,2,3`,
  },
  {
    file: "Transactions.csv",
    columns: [
      "Kaata", "Date", "Type", "Direction", "Amount", "Currency",
      "Category", "Note", "Status", "Transaction ID",
    ],
    sql: `WITH local_rows AS (
            SELECT vault_id, id, COALESCE(pending, confirmed) AS data,
              COALESCE(problem, CASE WHEN pending IS NULL THEN 'saved' ELSE 'pending' END) AS status
            FROM book_transactions
          )
          SELECT v.name, json_extract(data,'$.date'), json_extract(data,'$.kind'),
            CASE WHEN json_extract(data,'$.kind') IN ('sale','income') THEN 'In' ELSE 'Out' END,
            json_extract(data,'$.amount_minor') / 100.0, json_extract(data,'$.currency'),
            json_extract(data,'$.category'), json_extract(data,'$.note'), b.status, b.id
          FROM local_rows b JOIN vaults v ON v.id=b.vault_id
          WHERE json_extract(data,'$.deleted')=0 ORDER BY 1,2,b.id`,
  },
  {
    file: "Tally notes.csv",
    columns: ["Kaata", "Contact", "Date UTC", "Note", "Number", "Note ID"],
    sql: `SELECT v.name, u.display_name, ${utc("e.created_at")}, e.note, e.number_text, e.id
          FROM tally_notes e ${CONTACT} WHERE e.removed_at IS NULL AND e.note IS NOT NULL
          ORDER BY v.name, e.created_at, e.id`,
  },
];

function csvLine(cells: readonly Cell[]): string {
  return (
    cells
      .map((cell) => {
        if (cell === null) return "";
        if (typeof cell === "number") return String(cell);
        // Keep user text and phone numbers from becoming spreadsheet formulas.
        const value = /^\s*[=+\-@]/u.test(cell) || /^[\t\r\n]/.test(cell) ? `'${cell}` : cell;
        return `"${value.replaceAll('"', '""')}"`;
      })
      .join(",") + "\r\n"
  );
}

/** Read the same sanitized snapshot that the ZIP will restore. */
export async function readDriveBackupTables(
  db: Pick<SQLiteTx, "getEachAsync">,
): Promise<CsvTables> {
  const files: CsvTables = {};
  let total = 0;
  for (const { file, columns, sql } of TABLES) {
    const lines = ["\uFEFF" + csvLine(columns)];
    for await (const row of db.getEachAsync<Record<string, Cell>>(sql)) {
      const line = csvLine(Object.values(row));
      total += strToU8(line).length;
      if (total > CSV_LIMIT)
        throw new DriveBackupTooLargeError("Backup spreadsheets are too large");
      lines.push(line);
    }
    files[file] = strToU8(lines.join(""));
  }
  return files;
}

export function createDriveBackup(database: Uint8Array, tables: CsvTables): Uint8Array {
  if (database.length > BACKUP_DATABASE_LIMIT) throw new DriveBackupTooLargeError();
  return zipSync(
    {
      ...tables,
      "Read me.txt": strToU8(README),
      [MANIFEST]: strToU8(bytesToHex(sha256(database))),
      [DATABASE]: database,
    },
    { level: 0 },
  );
}

/** Only extract our two bounded, uncompressed members. CSVs are never imported. */
export function openDriveBackup(archive: Uint8Array): Uint8Array {
  if (archive.length > DRIVE_BACKUP_FILE_LIMIT) throw new DriveBackupTooLargeError();
  const selected = new Set<string>();
  const files = unzipSync(archive, {
    filter({ name, compression, size, originalSize }) {
      if (name !== DATABASE && name !== MANIFEST) return false;
      const limit = name === DATABASE ? BACKUP_DATABASE_LIMIT : 64;
      if (
        selected.has(name) ||
        compression !== 0 ||
        size !== originalSize ||
        size < 1 ||
        size > limit
      )
        throw new Error("Invalid Kaata ZIP member");
      selected.add(name);
      return true;
    },
  });
  const database = files[DATABASE];
  const digest = files[MANIFEST];
  if (!database || !digest || strFromU8(digest) !== bytesToHex(sha256(database))) {
    database?.fill(0);
    throw new Error("Invalid Kaata ZIP checksum");
  }
  return database;
}
