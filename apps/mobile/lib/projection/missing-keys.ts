// A key that was left out although something still waits for it.
//
// A phone that lost its key writes the record of its new key first. Only then does it
// download the record of the key before, together with everything that key signed.
// applyVaultDeviceAdded keeps only the newest record of a phone, so the older key was
// left out as outdated. What it had signed waited as unknown_actor for good, and a
// kaata stayed empty after signing in again although the server had all of it.
//
// A sweep that is stuck asks here whether that is the reason. The signed membership
// chain (lib/trust/chain.ts) says if the key counts and when a removal ended it. This
// only adds a key that is missing here. It never changes one that is noted, and records
// that can apply by themselves never get this far.

import { getDb } from "../db-tx";
import { getLocalMembershipState } from "../trust/proof";
import { invalidateVaultRoleCache } from "../use-vault-role";
import { applyEventMutex } from "./index";

/** True when it added a key, so that what waits is worth another try. */
export async function addMissingKeys(vaultId: string): Promise<boolean> {
  return applyEventMutex.runExclusive(async () => {
    const db = await getDb();
    // The role gate let the record of the key in, but the key is not noted.
    const missing = await db.getAllAsync<{ pubkey: string }>(
      `SELECT DISTINCT json_extract(k.payload_json, '$.device_pubkey') AS pubkey
         FROM event_log k
        WHERE k.vault_id = ? AND k.event_type = 'vault_device_added'
          AND k.applied_at IS NOT NULL AND k.quarantine_reason IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM vault_device_registry r
             WHERE r.vault_id = k.vault_id
               AND r.device_pubkey = json_extract(k.payload_json, '$.device_pubkey'))
          AND EXISTS (
            SELECT 1 FROM event_log w
             WHERE w.vault_id = k.vault_id
               AND w.applied_at IS NULL AND w.tombstone_reason IS NULL
               AND w.quarantine_reason = 'unknown_actor'
               AND w.signer_device_pubkey = json_extract(k.payload_json, '$.device_pubkey'))`,
      vaultId,
    );
    if (!missing.length) return false;

    const chain = await getLocalMembershipState(vaultId);
    let added = 0;
    for (const { pubkey } of missing) {
      const key = chain?.devices.get(pubkey);
      if (!key) continue;
      const { changes } = await db.runAsync(
        `INSERT OR IGNORE INTO vault_device_registry
           (vault_id, device_pubkey, device_id, account_id, added_at_ms,
            removed_at_ms, removed_at_l, removed_at_did)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        vaultId,
        pubkey,
        key.device_id,
        key.account_id,
        key.added_at.pms,
        key.removed_at?.pms ?? null,
        key.removed_at?.l ?? null,
        key.removed_at?.did ?? null,
      );
      added += changes;
    }
    if (added) invalidateVaultRoleCache(vaultId);
    return added > 0;
  });
}
