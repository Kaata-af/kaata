package vaults

// Derive the browser's default from the same snapshot as its membership and
// grants. A hint carries no permissions. Retired devices, restricted seats
// and archived books never expose activity in either product.
const workspaceProductSQL = `CASE WHEN v.archived_at IS NULL AND v.purged_at IS NULL
 AND NOT COALESCE(cr.own_entries_only OR cr.hide_totals OR cr.hide_members, false)
 AND EXISTS (
   SELECT 1 FROM installs i JOIN accounts a ON a.id=i.account_id
    WHERE i.install_id=NULLIF($2,'')::uuid AND a.id=$1::uuid
      AND i.account_deleted_at IS NULL AND a.pending_delete_at IS NULL AND a.disabled_at IS NULL
      AND (i.platform='web' OR (COALESCE(i.platform,'') IN ('','unknown') AND i.app_version='web'))
 )
 AND NOT EXISTS (
   SELECT 1 FROM events admission WHERE admission.event_id=vm.readmission_member_event_id
    AND EXISTS (SELECT 1 FROM vault_devices vd WHERE vd.vault_id=v.vault_id AND vd.account_id=vm.account_id
      AND (vd.device_id=NULLIF($2,'')::uuid OR vd.device_pubkey=(SELECT ed25519_pubkey FROM device_keys WHERE install_id=NULLIF($2,'')::uuid))
      AND (vd.removed_at_ms IS NOT NULL OR vd.added_at_ms<admission.hlc_physical_ms))
    AND NOT EXISTS (SELECT 1 FROM vault_devices rebound WHERE rebound.vault_id=v.vault_id AND rebound.account_id=vm.account_id
      AND rebound.device_id=NULLIF($2,'')::uuid AND rebound.removed_at_ms IS NULL AND rebound.added_at_ms>=admission.hlc_physical_ms)
 )
 THEN COALESCE((
   SELECT product FROM (
     (SELECT 'hawala' AS product, recorded_at FROM book_hawalas
       WHERE vault_id=v.vault_id AND NOT cancelled AND (vm.role='owner' OR vm.can_access_transactions)
       ORDER BY revision DESC LIMIT 1)
     UNION ALL
     SELECT 'inventory', GREATEST(
       (SELECT recorded_at FROM inventory_records WHERE vault_id=v.vault_id AND is_current
         AND (kind<>'product' OR data->>'archived' IS DISTINCT FROM 'true')
         AND (kind NOT IN ('private','shared') OR data->>'voided'='false')
         ORDER BY revision DESC LIMIT 1),
       (SELECT MAX(recorded_at) FROM book_transactions WHERE vault_id=v.vault_id
         AND is_current AND NOT deleted AND stock<>'[]'::jsonb)
     ) WHERE vm.role='owner' OR vm.inventory_access IN ('view','use','manage')
       OR (vm.inventory_access IS NULL AND EXISTS(SELECT 1 FROM active_kaata_pro WHERE account_id=$1::uuid))
   ) products WHERE recorded_at IS NOT NULL
   ORDER BY recorded_at DESC, product LIMIT 1
 ), 'personal') ELSE '' END`
