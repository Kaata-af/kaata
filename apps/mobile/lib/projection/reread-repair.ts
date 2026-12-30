// Puts right what reading a book again undid on this phone (customer K7335).
//
// Until 3.3.7 the creation of a tally replaced a row that was already here. A
// phone that joined a kaata, or was restored, starts from a snapshot without the
// older events. When it read its books again from the first record (migration
// 043, in 2.3.0) those creations arrived for the first time, after deletions and
// edits that were already applied and never ran again. So a deleted tally came
// back, and a corrected amount returned to the old one. Before 3.2.0 the
// names and phone numbers of customers went back in the same way.
//
// The log still has every change. A creation that was stored or applied after a
// change of the same tally or customer is the trace of this. (A download stores
// all its pages first and applies them at the end, so a change made meanwhile is
// stored after the creation, but applied before it.) Applying the changes of
// that row again, in their signed order, puts it right: each field keeps its
// newest value and a deletion is final. It changes nothing on a right row.
import { setAppMetaInTx, type SQLiteTx } from "../db-tx";
import type { LedgerEvent } from "../events";
import { applyEntryAmended, applyEntryDeleted } from "./entries";
import { applyPersonPhoneChanged, applyPersonRenamed } from "./persons";

// Not a migration: no table changes, and a personal copy is only accepted with
// the exact list of migrations. A copy leaves this key out, so a phone restored
// from an older copy is repaired too.
const DONE = "reread_repair_337";

const APPLIED = (row: string) =>
  `${row}.applied_at IS NOT NULL AND ${row}.rejected_at IS NULL AND ${row}.tombstone_reason IS NULL`;

type Stored = Omit<LedgerEvent, "hlc" | "payload"> & {
  hlc_physical_ms: number;
  hlc_logical: number;
  hlc_device_id: string;
  payload_json: string;
};
type Applier = (tx: SQLiteTx, event: LedgerEvent) => Promise<void>;

const TALLY = {
  created: "entry_created",
  changes: {
    entry_amended: applyEntryAmended as Applier,
    entry_deleted: applyEntryDeleted as Applier,
  },
  // Transfers and hawalas are never edited, and a bill keeps its own balance.
  rows: `JOIN entries e ON e.id=m.target_id AND e.vault_id=m.vault_id AND e.is_deleted=0
    AND e.transfer_id IS NULL AND e.hawala_id IS NULL
    AND json_extract(e.field_hlcs,'$.bill_balance') IS NULL`,
};
const CUSTOMER = {
  created: "person_added",
  changes: {
    person_renamed: applyPersonRenamed as Applier,
    person_phone_changed: applyPersonPhoneChanged as Applier,
  },
  rows: "",
};

async function applyAgain(db: SQLiteTx, vault: string, kind: typeof TALLY | typeof CUSTOMER) {
  const appliers = kind.changes as Record<string, Applier>;
  const types = Object.keys(appliers)
    .map((type) => `'${type}'`)
    .join(",");
  const undone = await db.getAllAsync<{ target_id: string }>(
    `SELECT DISTINCT m.target_id FROM event_log m
       JOIN event_log c ON c.target_id=m.target_id AND c.vault_id=m.vault_id
         AND c.event_type='${kind.created}' AND ${APPLIED("c")}
         AND (c.rowid>m.rowid OR c.applied_at>m.applied_at)
       ${kind.rows}
      WHERE m.vault_id=? AND m.event_type IN (${types}) AND ${APPLIED("m")}`,
    vault,
  );
  for (const { target_id } of undone) {
    const changes = await db.getAllAsync<Stored>(
      `SELECT * FROM event_log m WHERE m.vault_id=? AND m.target_id=? AND m.event_type IN (${types})
         AND ${APPLIED("m")} ORDER BY hlc_physical_ms,hlc_logical,hlc_device_id,event_id`,
      vault,
      target_id,
    );
    for (const row of changes) {
      try {
        await appliers[row.event_type](db, {
          ...row,
          payload: JSON.parse(row.payload_json),
          hlc: { pms: row.hlc_physical_ms, l: row.hlc_logical, did: row.hlc_device_id },
        } as unknown as LedgerEvent);
      } catch (error) {
        // One change that can't be read must not keep the others wrong.
        console.warn(`[reread-repair] ${row.event_type} ${row.event_id}`, error);
      }
    }
  }
  return undone.length;
}

/** Runs once at boot, on the connection of the migrations. */
export async function repairRereadBooks(db: SQLiteTx): Promise<void> {
  if (await db.getFirstAsync("SELECT 1 FROM app_meta WHERE key=?", DONE)) return;
  await db.withTransactionAsync(async () => {
    // A book that changed its Rial unit got all its rows from the server then,
    // and its older events still hold amounts in the former unit.
    const books = await db.getAllAsync<{ id: string }>(
      "SELECT id FROM vaults WHERE NOT EXISTS (SELECT 1 FROM app_meta WHERE key='rial_version:'||vaults.id)",
    );
    let tallies = 0;
    let customers = 0;
    for (const { id } of books) {
      tallies += await applyAgain(db, id, TALLY);
      customers += await applyAgain(db, id, CUSTOMER);
    }
    await setAppMetaInTx(db, DONE, "1");
    if (tallies || customers)
      console.log(`[reread-repair] checked tallies=${tallies} customers=${customers}`);
  });
}
