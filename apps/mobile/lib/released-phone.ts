import type { SQLiteTx } from "./db-tx";
import { findPhoneConflictInVault } from "./event-log";

/** Recover a released number even if the archive was made on another device.
 * Keep this replay in step with releasedPhones in sync/web_released_phone.go. */
export async function releasedPhone(
  tx: SQLiteTx,
  vaultId: string,
  id: string,
): Promise<{ phone: string | null; taken: boolean }> {
  const user = await tx.getFirstAsync<{ phone_e164: string | null }>(
    "SELECT phone_e164 FROM users WHERE id=? AND is_local_self=0",
    id,
  );
  if (!user || user.phone_e164 != null) return { phone: null, taken: false };
  const rows = await tx.getAllAsync<{
    event_type: string;
    relationship_id: string;
    phone: string | null;
  }>(
    `SELECT event_type, relationship_id, json_extract(payload_json,'$.phone_e164') AS phone
       FROM event_log WHERE vault_id=? AND target_id=?
        AND event_type IN ('person_added','person_phone_changed','person_archived','person_unarchived')
        AND applied_at IS NOT NULL AND rejected_at IS NULL
      ORDER BY hlc_physical_ms,hlc_logical,hlc_device_id,event_id`,
    vaultId,
    id,
  );
  const active = new Set<string>();
  let removed = false;
  let phone: string | null = null;
  for (const row of rows) {
    if (row.event_type === "person_archived") {
      active.delete(row.relationship_id);
      removed = !active.size;
    } else if (row.event_type === "person_phone_changed") {
      // A null while active is a deliberate edit. After archive it frees the number.
      if (!removed || row.phone != null) phone = row.phone;
    } else {
      active.add(row.relationship_id);
      removed = false;
      if (row.event_type === "person_added") phone = row.phone;
    }
  }
  if (!removed || !phone) return { phone: null, taken: false };
  const taken = !!(await findPhoneConflictInVault(phone, vaultId, id, tx)) ||
    !!(await tx.getFirstAsync("SELECT 1 FROM users WHERE is_local_self=1 AND phone_e164=?", phone));
  return { phone, taken };
}
