import type { SQLiteDatabase } from "expo-sqlite";

// Contract of the migrations shipped before schema changes had a private
// connection. The first number is the step that *guarantees* the names, even
// on an upgrade. For example today's 028 creates recording_mode, but an old
// 028 database can legitimately lack it until 046. Do not compare CREATE SQL
// strings or total counts. SQLite rewrites SQL, and older books may have extras.
const required: [number, string, string][] = [
  [1, "index", "idx_entries_relationship idx_relationships_a idx_users_phone"],
  [1, "users", "id phone_e164 display_name is_local_self created_at archived_at"],
  [2, "users", "updated_at"],
  [1, "shop_profile", "shop_name owner_name created_at"],
  [2, "shop_profile", "updated_at"],
  [1, "relationships", "id user_a_id user_b_id context created_at archived_at"],
  [2, "relationships", "updated_at"],
  [1, "entries", "id relationship_id type amount_afn note created_at deleted_at proposed_by_user_id accepted_at disputed_at disputed_reason settled_at"],
  [2, "entries", "updated_at"],
  [5, "index", "idx_event_log_relationship idx_event_log_target idx_event_log_unsynced"],
  [5, "entries", "current_event_id is_deleted is_settled"],
  [5, "event_log", "event_id event_type vault_id target_id relationship_id hlc_physical_ms hlc_logical hlc_device_id device_id author_user_id_local_only actor_account_id payload_json payload_schema appended_at server_acked_at rejected_at origin"],
  [7, "index", "idx_entries_vault_created idx_relationships_vault idx_users_google_sub idx_vaults_active"],
  [7, "vaults", "id name currency created_at updated_at archived_at is_default account_id registered_with_server_at vault_epoch hlc_logical hlc_wall_ms"],
  [7, "vault_members_mirror", "vault_id account_id role accepted_at revoked_at"],
  [7, "users", "google_sub account_id"],
  [7, "shop_profile", "vault_id"],
  [7, "relationships", "vault_id"],
  [7, "entries", "vault_id"],
  [8, "index", "idx_projection_conflicts_open idx_projection_conflicts_vault"],
  [8, "sync_state", "vault_id last_pulled_server_seq last_pull_at last_push_at last_error last_error_at updated_at"],
  [8, "projection_conflicts", "id kind vault_id detail_json created_at resolved_at"],
  [9, "index", "idx_pending_invitations_active idx_vault_settings_vault"],
  [9, "users", "field_hlcs"],
  [9, "shop_profile", "field_hlcs"],
  [9, "entries", "field_hlcs"],
  [9, "pending_invitations", "token vault_id vault_name invited_by_email invited_by_name role invite_email invited_at expires_at surfaced_at declined_at accepted_at revoked_at fetched_at"],
  [9, "vault_settings", "vault_id key value hlc_pms hlc_l hlc_did updated_at"],
  [10, "index", "idx_event_log_vault_type_target"],
  [11, "index", "idx_rl_revoked idx_vc_account idx_vc_expiry"],
  [11, "vault_credentials", "vault_id account_id device_id device_pubkey vmc_blob issued_at expires_at vault_epoch"],
  [11, "revocation_list", "vault_id device_id revoked_at"],
  [12, "vaults", "vault_trust_anchor_pubkey"],
  [13, "event_log", "event_sig_b64 signer_device_pubkey"],
  [13, "revocation_list", "lifted_at"],
  [14, "index", "idx_event_log_by_device_hlc idx_event_log_quarantine"],
  [14, "trigger", "event_log_state_machine_insert event_log_state_machine_update"],
  [14, "event_log", "ingested_at applied_at quarantine_reason tombstone_reason"],
  [15, "vault_members_mirror", "display_name"],
  [16, "mem_samples", "id at native_pss_kb dalvik_pss_kb native_alloc_kb js_heap_kb avail_mb storage_free_mb"],
  [17, "index", "idx_crash_outbox_unflushed"],
  [17, "crash_outbox", "id kind stage name message rss_kb aux_kb app_version created_at flushed_at"],
  [18, "index", "idx_event_log_author_seq"],
  [18, "event_log", "author_seq"],
  [19, "index", "idx_event_log_membership idx_vault_device_registry_device"],
  [19, "vault_device_registry", "vault_id device_pubkey device_id account_id added_at_ms removed_at_ms removed_at_l removed_at_did"],
  [22, "event_log", "push_attempts next_push_at last_reject_reason"],
  [23, "index", "idx_shared_links_person"],
  [23, "shared_links", "token url revoke_secret person_user_id person_name created_at"],
  [25, "index", "idx_settlements_rel"],
  [25, "settlements", "id vault_id relationship_id settled_at_ms created_at"],
  [27, "relationships", "field_hlcs"],
  [28, "index", "idx_tab_entries_tab idx_tab_links_open_rel idx_tab_links_vault"],
  [28, "tab_links", "tab_id vault_id relationship_id role currency party_token my_label other_label other_joined_at invite_url rev closed_at linked_at last_synced_at last_error"],
  [28, "tab_entries", "id tab_id seq rev created_by direction amount_minor kind note occurred_at created_at status status_at dispute_reason voids_entry_id voided_by_entry_id local_pending"],
  [28, "tab_outbox", "id tab_id op payload created_at attempts next_at last_error"],
  [29, "index", "idx_tab_failed_ops_tab"],
  [29, "tab_failed_ops", "id tab_id op payload created_at reason"],
  [30, "tab_links", "other_account_name"],
  [30, "tab_entries", "author_account_id author_name"],
  [31, "tab_links", "closed_reason"],
  [31, "tab_entries", "author_member_role reviewer_account_id reviewer_name reviewer_party reviewer_member_role review_semantics_version local_action_pending"],
  [32, "tab_settlements", "id tab_id rev through_seq settled_at_ms created_by actor_account_id actor_name actor_member_role semantics_version"],
  [33, "vault_member_profiles", "viewer_account_id vault_id account_id display_name email updated_at"],
  [34, "customer_credit_limits", "vault_id relationship_id max_collect_minor max_pay_minor mode sync_pending updated_at_ms"],
  [34, "credit_admission_intents", "event_id vault_id relationship_id status reason"],
  [35, "index", "idx_relationships_group"],
  [35, "relationships", "group_id"],
  [35, "customer_groups", "vault_id id name created_at updated_at archived_at field_hlcs"],
  [36, "index", "customer_reminders_due"],
  [36, "customer_reminders", "id owner_scope install_id vault_id person_id schedule_json next_due_at enabled updated_at timezone"],
  [37, "relationships", "group_ids"],
  [38, "kaata_credit_defaults", "vault_id max_collect_minor max_pay_minor mode updated_at_ms"],
  [40, "customer_credit_limits", "restrict_editors"],
  [40, "kaata_credit_defaults", "restrict_editors"],
  [40, "vault_member_credit_permissions", "vault_id account_id credit_limit_override updated_at_ms"],
  [40, "credit_mutation_baselines", "event_id vault_id entry_id row_json"],
  [41, "index", "idx_tab_links_scope_order"],
  [41, "tab_links", "history_order"],
  [42, "index", "idx_entries_currency idx_settlements_currency"],
  [42, "trigger", "vaults_freeze_legacy_currency"],
  [42, "vaults", "legacy_currency default_entry_currency"],
  [42, "entries", "currency"],
  [42, "settlements", "currency"],
  [42, "customer_credit_limits", "currency"],
  [42, "kaata_credit_defaults", "currency"],
  [43, "relationships", "default_entry_currency"],
  [44, "index", "idx_entries_original_currency"],
  [44, "entries", "original_currency"],
  [45, "tab_links", "unjoined_invitation"],
  [46, "tab_links", "recording_mode recording_mode_known"],
  [47, "index", "idx_tab_links_group"],
  [47, "tab_links", "group_id"],
  [48, "relationships", "note"],
  [49, "credit_alert_policies", "vault_id relationship_id groups_json updated_at_ms sync_pending deleted"],
  [50, "customer_credit_limit_notifications", "vault_id relationship_id enabled updated_at_ms sync_pending deleted"],
  [51, "tab_entries", "removal_request_id removal_requested_by removal_state"],
  [52, "index", "idx_tally_notes_active"],
  [52, "tally_notes", "vault_id relationship_id id note created_at author_account_id author_device_id removed_at"],
  [53, "tally_notes", "number_text"],
  [54, "tab_links", "invitation_declined_at"],
  [55, "index", "idx_tab_failed_ops_scope idx_tab_outbox_scope"],
  [55, "trigger", "tab_links_delete_book tab_links_insert_book"],
  [55, "tab_books", "tab_id"],
  [55, "tab_links", "invitation_expires_at"],
  [55, "tab_outbox", "vault_id"],
  [55, "tab_failed_ops", "vault_id"],
  [56, "index", "tally_media_next tally_media_parent"],
  [56, "tally_media_outbox", "id vault_id account_id install_id entry_id scope kind content_type data attempts next_at blocked sent"],
  [57, "index", "book_transactions_pending"],
  [57, "book_transactions", "vault_id id account_id confirmed pending sending problem"],
  [58, "index", "book_inventory_pending"],
  [58, "book_inventory", "vault_id kind id account_id confirmed pending sending event_id prior problem"],
  [59, "index", "idx_customer_transfer_side"],
  [59, "trigger", "immutable_transfer_entry"],
  [59, "entries", "transfer_id transfer_side"],
  [60, "entries", "receipt_method"],
  [60, "tab_entries", "receipt_method"],
  [61, "index", "book_cashbook_pending"],
  [61, "book_cashbook", "vault_id kind id account_id confirmed pending sending problem"],
  [63, "tally_media_outbox", "bill_mutation"],
  [65, "trigger", "immutable_hawala_entry"],
  [65, "entries", "hawala_id"],
  [65, "book_hawala_cash", "vault_id id revision number currency amount_minor occurred_at_ms cash_in cash_out"],
  [68, "book_hawala_cash", "cash_in_minor cash_out_minor"],
  [69, "hawala_journal", "vault_id id revision record"],
  [69, "hawala_outbox", "vault_id id account_id created_at input entries request status reason deferred"],
  [70, "trigger", "hawala_note_saved hawala_note_shown immutable_hawala_note"],
  [70, "hawala_notes", "vault_id entry_id note"],
  [71, "tab_entries", "proposal_json replaces_entry_id replaced_by_entry_id"],
  [73, "index", "book_inventory_sizes"],
  [74, "vault_settings", "customer_number_event_id"],
];

export type SchemaGap = { step: number; object: string; coreTable?: boolean };

// One schema-only query. pragma_table_info reads SQLite's catalog, never
// user rows. A version gap is legitimate, so check each exact recorded step.
export async function missingSchemaObject(db: SQLiteDatabase, markers: string[]): Promise<SchemaGap | undefined> {
  const applied = new Set(markers.map((name) => Number(name.slice(0, 3))));
  const rows = await db.getAllAsync<{ type: string; name: string; columns: string | null }>(
    `SELECT type, name, CASE WHEN type='table'
        THEN (SELECT group_concat(p.name, ' ') FROM pragma_table_info(m.name) p)
      END AS columns FROM sqlite_master m
      WHERE type IN ('table','index','trigger') AND substr(name,1,7)<>'sqlite_'`,
  );
  const objects = new Map<string, Set<string>>([["index", new Set()], ["trigger", new Set()]]);
  for (const row of rows) {
    if (row.type === "table") objects.set(row.name, new Set(row.columns?.split(" ")));
    else objects.get(row.type)!.add(row.name);
  }
  // A missing table also removes its indexes. Check the four essential
  // tables first so an index can never mask the failure to open the ledger.
  for (const name of ["users", "shop_profile", "relationships", "entries"]) {
    if (!objects.has(name)) return { step: 1, object: name, coreTable: true };
  }
  // Report only constants from the migration contract, never contents or
  // identifiers discovered in a file from another version. Prefer the lost
  // table over the indexes that disappeared with it.
  const active = required.filter(([step]) => applied.has(step) && !(step === 23 && applied.has(26)));
  for (const [step, kind] of active) {
    if (!objects.has(kind)) return { step, object: kind };
  }
  for (const [step, kind, names] of active) {
    const actual = objects.get(kind)!;
    const missing = names.split(" ").find((name) => !actual.has(name));
    if (missing) return { step, object: kind === "index" || kind === "trigger" ? missing : `${kind}.${missing}` };
  }
  // The vault rewrite replaces the old single shop profile key.
  if (applied.has(1) && !applied.has(7)) {
    for (const name of ["id", "user_id"]) {
      if (!objects.get("shop_profile")?.has(name)) return { step: 1, object: `shop_profile.${name}` };
    }
  }
}
