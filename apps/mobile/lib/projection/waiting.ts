import { KNOWN_EVENT_TYPES } from "../events";

// Alias the event log as p. Keep the first two predicates identical to
// idx_event_log_quarantine. Version drift and deliberate quarantine retain
// their normal retries without making a balance unknowable on this build.
const knownTypes = [...KNOWN_EVENT_TYPES].map((type) => `'${type}'`).join(",");
const balanceTypes = "'entry_created','entry_amended','entry_deleted','entry_settled','person_added'";
export const WAITING_EVENT_SQL = `p.applied_at IS NULL AND p.tombstone_reason IS NULL
  AND p.rejected_at IS NULL AND p.server_acked_at IS NOT NULL
  AND (p.quarantine_reason IS NULL OR (p.quarantine_reason='applier_throw'
       AND p.event_type IN (${balanceTypes})))
  AND p.event_type IN (${knownTypes})`;

// Bind the vault once so SQLite builds one IN set per query, never a scan
// per customer. Transfer legs are distinct creates. An edit or deletion can
// omit its relationship, in which case its target is the original entry.
export const WAITING_RELATIONSHIPS_SQL = `
  SELECT COALESCE(original.relationship_id, p.relationship_id,
           CASE WHEN p.event_type='entry_created' AND json_valid(p.payload_json)
                THEN json_extract(p.payload_json,'$.relationship_id') END)
    FROM event_log p
    LEFT JOIN entries original ON p.event_type IN ('entry_amended','entry_deleted')
      AND original.id=p.target_id AND original.vault_id=p.vault_id
   WHERE p.vault_id=? AND ${WAITING_EVENT_SQL}
     AND p.event_type IN (${balanceTypes})`;
