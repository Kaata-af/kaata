import type { SQLiteTx } from "./db-tx";
import type { Snapshot } from "./restore";
import { requireEnabledCurrencies } from "./currency-settings";
import { isValidCurrencyCode } from "./currency-scope";

export type RialSnapshot = {
  from?: string;
  previous?: number;
  undo?: boolean;
  undo_base?: number;
  version: number;
  enabled: string;
  people: Record<string, string>;
  periods: Record<string, string> | null;
};

// A switch is a server-sequence barrier. An HLC-sorted sweep of individual
// amendments cannot implement it. The server commits its snapshot with it.
export function switchSequence(events: readonly { event_type: string; server_seq: number }[]) {
  return events.reduce((last, e) =>
    e.event_type === "rial_toman_switched" ? Math.max(last, e.server_seq) : last, 0);
}

export function assertRialSnapshot(s: Snapshot, minimum = 0) {
  if (s.events.some(e => String(e.event_type) === "rial_toman_switched"))
    throw new Error("rial_snapshot_behind");
  const r = s.rial;
  if (!r && !minimum) return;
  if (!r || !Number.isSafeInteger(r.version) || r.version < Math.max(1, minimum) ||
      r.version > s.snapshot_server_seq || !r.people ||
      !requireEnabledCurrencies(r.enabled).includes(s.vault.default_entry_currency ?? s.vault.currency) ||
      s.entries.some(e => !isValidCurrencyCode(e.currency)) ||
      s.relationships.some(p => r.people[p.id] !== "" && !isValidCurrencyCode(r.people[p.id])) ||
      Object.values(r.periods ?? {}).some(c => !isValidCurrencyCode(c)))
    throw new Error("invalid_rial_snapshot");
  const markers = new Set((s.settlement_events ?? []).map(e => e.event_id));
  for (const id of Object.keys(r.periods ?? {}))
    if (!markers.has(id)) throw new Error("missing_rial_period");
}

export async function hasWaitingReview(db: SQLiteTx, v: string) {
  return !!(await db.getFirstAsync(
    `SELECT 1 FROM app_meta WHERE key GLOB ? AND CASE WHEN json_valid(value)
       THEN json_type(value,'$.answered') IS NOT 'true' ELSE 1 END`,
    "rial_review:" + v + ":*",
  ));
}

export async function hasRialWork(db: SQLiteTx, v: string, through = Number.MAX_SAFE_INTEGER, keep: string[] = []) {
  const unsafe = await db.getFirstAsync(
    `SELECT 1 FROM (SELECT ? AS book_id) WHERE EXISTS (SELECT 1 FROM sync_state WHERE vault_id=book_id AND last_pulled_server_seq>?)
       OR EXISTS (SELECT 1 FROM event_log WHERE vault_id=book_id AND rejected_at IS NULL
           AND tombstone_reason IS NULL AND applied_at IS NULL)
       OR EXISTS (SELECT 1 FROM event_log WHERE vault_id=book_id AND rejected_at IS NULL
           AND tombstone_reason IS NULL AND server_acked_at IS NULL
           AND event_id NOT IN (SELECT value FROM json_each(?)))
       OR EXISTS (SELECT 1 FROM hawala_outbox WHERE vault_id=book_id)
       OR EXISTS (SELECT 1 FROM book_transactions WHERE vault_id=book_id AND pending IS NOT NULL)
       OR EXISTS (SELECT 1 FROM book_inventory WHERE vault_id=book_id AND pending IS NOT NULL)
       OR EXISTS (SELECT 1 FROM book_cashbook WHERE vault_id=book_id AND pending IS NOT NULL)
       OR EXISTS (SELECT 1 FROM credit_alert_policies WHERE vault_id=book_id AND sync_pending=1)
       OR EXISTS (SELECT 1 FROM customer_credit_limits WHERE vault_id=book_id AND sync_pending=1)
       OR EXISTS (SELECT 1 FROM customer_credit_limit_notifications WHERE vault_id=book_id AND sync_pending=1)`,
    v, through, JSON.stringify(keep),
  );
  return !!unsafe;
}

// Called inside the same SQLite transaction as the replacement projection.
// Never attach the new version to an old outbox or delete a pending edit.
export async function beginRialSeed(db: SQLiteTx, s: Snapshot): Promise<boolean> {
  const v = s.vault.id;
  const previous = Number((await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM app_meta WHERE key=?", "rial_version:" + v))?.value ?? 0);
  assertRialSnapshot(s, previous);
  if (!s.rial) return false;
  if (previous === s.rial.version) {
    // A process death after seeding but before durable tail ingestion leaves
    // a downloading marker and the old cursor. Resume that seed only.
    const interrupted = await db.getFirstAsync(
      `SELECT 1 FROM app_meta WHERE ((key=? AND value='downloading')
       OR (key=? AND value='1')) AND COALESCE((SELECT last_pulled_server_seq FROM sync_state WHERE vault_id=?),0)<?`,
      "vault_restore:" + v, "portable_pull:" + v, v, previous,
    );
    if (!interrupted) return false;
  }
  const advancing = previous !== s.rial.version;
  if (advancing && await hasWaitingReview(db, v)) throw new Error("rial_local_work_pending");
  if (await hasRialWork(db, v, s.snapshot_server_seq)) {
    let keep: string[] = [];
    if (advancing && s.rial.from) {
      const { stageRialReview } = await import("./rial-review");
      keep = await stageRialReview(db, s, previous) ?? [];
    }
    if (await hasRialWork(db, v, s.snapshot_server_seq, keep)) throw new Error("rial_local_work_pending");
  }
  // Secondary stores pull independently. Their former keys (especially cash
  // days by currency) cannot coexist with the new full feeds.
  for (const table of ["book_transactions", "book_cashbook", "book_inventory",
    "hawala_journal", "book_hawala_cash", "customer_credit_limits", "kaata_credit_defaults",
    "credit_alert_policies", "customer_credit_limit_notifications"])
    await db.runAsync("DELETE FROM " + table + " WHERE vault_id=?", v);
  for (const prefix of ["book_transactions_cursor", "book_replacements_cursor",
    "book_cashbook_exchange_cursor", "inventory_cursor", "inventory_undo_refresh", "inventory_undo_refresh_v2",
    "hawala_cursor", "hawala_complete", "hawala_notes"])
    await db.runAsync("DELETE FROM app_meta WHERE key=?", prefix + ":" + v);
  await db.runAsync("DELETE FROM app_meta WHERE key GLOB ? OR key GLOB ?",
    "book_costs_cursor:" + v + ":*", "exchange_rates:*:" + v);
  // Preserve the original schedule and every amount. Its owner must
  // review and edit it before resuming in an enabled unit.
  for (const code of ["IRR", "IRT"]) {
    if (requireEnabledCurrencies(s.rial.enabled).includes(code)) continue;
    await db.runAsync(
      `UPDATE app_meta SET value=json_set(value,'$.paused',json('true'),
         '$.revision',COALESCE(json_extract(value,'$.revision'),0)+1)
       WHERE key GLOB ? AND CASE WHEN json_valid(value) THEN
         json_extract(value,'$.template.currency')=? AND json_extract(value,'$.paused')=0 END`,
      "recurring_plan:" + v + ":*", code,
    );
  }
  return true;
}

export async function finishRialSeed(db: SQLiteTx, s: Snapshot) {
  const r = s.rial;
  if (!r) return;
  const v = s.vault.id;
  if (await hasWaitingReview(db,v))
    await (await import("./rial-review")).reconcileRialAnswers(db,s);
  const choice = s.vault.default_entry_currency ?? s.vault.currency;
  await db.runAsync("DELETE FROM app_meta WHERE key=?", "rial_hold:" + v);
  if (r.from === "IRT" || r.from === "IRR")
    await db.runAsync("INSERT OR REPLACE INTO app_meta(key,value) VALUES(?,?)",
      "rial_notice:" + v, r.version + ":" + r.from);
  for (const [key, value] of [["currency", s.vault.currency],
    ["enabled_currencies", r.enabled], ["default_entry_currency", choice]]) {
    await db.runAsync(
      `INSERT OR REPLACE INTO vault_settings(vault_id,key,value,hlc_pms,hlc_l,hlc_did,updated_at)
       VALUES (?,?,?,0,0,'',?)`, v, key, value, s.generated_at_ms);
  }
  for (const [id, unit] of Object.entries(r.people))
    await db.runAsync("UPDATE relationships SET default_entry_currency=? WHERE vault_id=? AND id=?",
      unit || null, v, id);
  for (const e of s.settlement_events ?? []) {
    const currency = r.periods?.[e.event_id];
    if (!currency) continue; // tail marker, projected by the ordinary sweep
    if (e.event_type !== "entry_settled" || !e.relationship_id ||
        !Number.isSafeInteger(e.payload.settled_at_ms)) throw new Error("invalid_rial_period");
    await db.runAsync(
      `INSERT OR REPLACE INTO settlements(id,vault_id,relationship_id,settled_at_ms,created_at,currency)
       VALUES (?,?,?,?,?,?)`, e.event_id, v, e.relationship_id, e.payload.settled_at_ms, e.hlc.pms, currency);
  }
  for (const [key, value] of [["rial_version:", String(r.version)], ["selected_currency:", choice]])
    await db.runAsync("INSERT OR REPLACE INTO app_meta(key,value) VALUES(?,?)", key + v, value);
}
