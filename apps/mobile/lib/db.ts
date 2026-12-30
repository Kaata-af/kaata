import * as Crypto from "expo-crypto";
import * as SQLite from "expo-sqlite";
import { KAATA_USE_KEY, type KaataUse } from "./kaata-use";
import { migrateSharedTabBindings } from "./shared-tab-bindings-migration";
import {
  _resetAccountIdCacheForReset,
  _resetActiveVaultIdCacheForReset,
  changeDatabaseSchema,
  clearActiveVaultId,
  getAccountIdSync,
  getActiveVaultId,
  getActiveVaultIdSync,
  getActiveVaultIdSyncMaybe,
  getAppMetaInTx,
  getDb as getDbFromTx,
  getInstallIdSync,
  isLimitedVault,
  getLocalSelfUserIdSync,
  getSessionAccountIdSync,
  refreshLocalSelfUserIdCache,
  setActiveVaultId,
  setActiveVaultIdCache,
  setAppMetaInTx,
  setInstallIdCache,
  setLocalSelfUserIdCache,
} from "./db-tx";
import {
  appendEntryAmended,
  appendEntryCreated,
  appendEntryDeleted,
  appendPersonAdded,
  appendPersonEdit,
  appendPersonArchived,
  appendPersonPhoneChanged,
  appendPersonUnarchived,
  appendPersonRenamed,
  appendShopProfileUpdated,
  findPhoneConflictInVault,
  recoverTallyOccurrence,
  RoleGateRejectionError,
  type OccurrencePosting,
} from "./event-log";
import { requestImmediateCheckIn } from "./checkin-trigger";
import { assertLedgerReadable, checkedMigrations, MIGRATION_001, rebuildEmptyBootstrap } from "./db-health";
import type { SchemaGap } from "./db-schema";
import { deleteLocalBackups } from "./db-backup";
import { resolveAccountIdCandidates } from "./effective-account";
import { normalizePhone } from "./phone";
import { joinName, upsertPersonInPhoneBook } from "./contacts-sync";
import type {
  CreatePersonResult,
  Entry,
  EntryType,
  PersonWithBalance,
  Self,
} from "./types";
import { restorableSince } from "./kaata-deletion";
import { KAATA_UUID_NAMESPACE, uuidv5 } from "./uuid-v5";
import { serializeHLC } from "./hlc";
import { groupIdsFromPayload, storedGroupIds } from "./group-memberships";
import { signedEntryMinorSumSql } from "./money-sql";
import { WAITING_RELATIONSHIPS_SQL } from "./projection/waiting";
import { entryRecordedAtSql, isValidEntryDate } from "./entry-date";
import { isMetal, receiptForTally, type ReceiptMethod } from "./receipt-method";
import { normalizeCustomerNote } from "./customer-note";
import { customerNumberSql } from "./customer-numbers";
import {
  createVaultWithCurrencies,
  validateInitialVaultCurrencies,
} from "./vault-initial-currencies";
import {
  currencySqlLiteral,
  effectiveEntryCurrencySql,
  entryCurrencyMatchesSql,
  getLedgerCurrencyCode,
  isValidCurrencyCode,
  requireCurrencyCode,
} from "./currency-scope";
import {
  getLatestTabLinkForPerson,
  getTabLink,
  getTabLinkForPerson,
  getTabGroupLinkForPerson,
  listTabEntriesAsEntries,
} from "./tabs/db";
import type { TabLink } from "./tabs/types";
import { entryTypeFor, tabBalanceSql } from "./tabs/direction";
import type { DuplicateHint, TabDirection } from "./tabs/types";
import { TabApiError, TabLinkedEntryError } from "./tabs/errors";
import {
  effectiveConfirmedBalanceSql,
  effectiveFinancialBalanceSql,
  effectiveFinancialSql,
  effectivePendingBalanceSql,
  effectiveSharedPeriods,
  privateEntryCurrentSql,
  releasedPrivateHistorySql,
  retainedPrivateHistorySql,
  sharedCustomerSql,
  unjoinedInvitationSql,
  unjoinedOpeningPrivateAdjustmentSql,
  unknownHistorySql,
} from "./tabs/history";

// The mutual-tab immutability guard lives with its siblings in lib/tabs/errors.ts
// (event-log.ts throws it too and cannot import this module); re-exported so
// screens keep one import path for data-layer refusals alongside
// SettledChapterError.
export { TabLinkedEntryError };

// Re-exported from db-tx.ts so existing call sites (`import { getDb } from
// "./db"`) keep compiling unchanged. The handle/singleton lives in db-tx.ts
// to break the circular import between db.ts and event-log.ts.
export const getDb = getDbFromTx;

const MIGRATION_002 = "002_add_updated_at";
const MIGRATION_003 = "003_unify_relationships_to_peer";
const MIGRATION_004 = "004_onboarding_state_keys";
const MIGRATION_005 = "005_event_log_and_projection_cache";
const MIGRATION_006 = "006_backfill_synthetic_events";
const MIGRATION_007 = "007_vaults_and_account_binding";
const MIGRATION_008 = "008_sync_state_and_projection_conflicts";
const MIGRATION_009 = "009_phase4_invites_vault_settings_field_hlcs";
const MIGRATION_010 = "010_event_log_vault_type_target_index";
const MIGRATION_011 = "011_phase5_mesh_credentials";
const MIGRATION_012 = "012_vault_trust_anchor";
const MIGRATION_013 = "013_event_log_signature_and_revocation_lift";
const MIGRATION_014 = "014_event_log_ingest_apply_split";
const MIGRATION_015 = "015_vault_members_mirror_display_name";
const MIGRATION_016 = "016_mem_samples_diagnostics";
const MIGRATION_017 = "017_crash_outbox";
const MIGRATION_018 = "018_event_author_seq";
const MIGRATION_019 = "019_vault_device_registry";
const MIGRATION_020 = "020_reregister_bootstrap_vaults";
const MIGRATION_021 = "021_unstick_rejected_ledger_events";
const MIGRATION_022 = "022_event_log_push_reject_bookkeeping";
const MIGRATION_023 = "023_shared_links";
const MIGRATION_024 = "024_roles_v2_check_widen";
const MIGRATION_025 = "025_settlements";
const MIGRATION_026 = "026_drop_shared_links";
const MIGRATION_027 = "027_relationships_field_hlcs";
const MIGRATION_028 = "028_tabs";
const MIGRATION_029 = "029_tab_failed_ops";
const MIGRATION_030 = "030_tab_actor_identity";
const MIGRATION_031 = "031_shared_record_evidence";
const MIGRATION_032 = "032_shared_settlements";
const MIGRATION_033 = "033_vault_member_profiles";
const MIGRATION_034 = "034_customer_credit_limits";
const MIGRATION_035 = "035_customer_groups";
const MIGRATION_036 = "036_customer_reminders";
const MIGRATION_037 = "037_customer_group_memberships";
const MIGRATION_038 = "038_kaata_credit_defaults";
const MIGRATION_039 = "039_customer_groups_from_payloads";
const MIGRATION_040 = "040_member_credit_permissions";
const MIGRATION_041 = "041_shared_history_order";
const MIGRATION_042 = "042_ledger_currencies";
const MIGRATION_043 = "043_person_default_currency";
const MIGRATION_044 = "044_entry_original_currency";
const MIGRATION_045 = "045_unjoined_invitation";
const MIGRATION_046 = "046_tab_recording_mode";
const MIGRATION_047 = "047_multi_currency_tab_groups";
const MIGRATION_048 = "048_customer_notes";
const MIGRATION_049 = "049_credit_alert_rules";
const MIGRATION_050 = "050_credit_limit_notifications";
const MIGRATION_051 = "051_tally_removal_requests";
const MIGRATION_052 = "052_tally_notes";
const MIGRATION_053 = "053_tally_note_number";
const MIGRATION_054 = "054_shared_invitation_decline";
const MIGRATION_055 = "055_shared_tab_bindings";
const MIGRATION_056 = "056_tally_media_outbox";
const MIGRATION_057 = "057_book_transactions";
const MIGRATION_058 = "058_book_inventory";
const MIGRATION_059 = "059_customer_transfers";
const MIGRATION_060 = "060_receipt_method";
const MIGRATION_061 = "061_book_cashbook";
const MIGRATION_062 = "062_tally_pdf";
const MIGRATION_063 = "063_bill_attachments";
const MIGRATION_064 = "064_product_photos";
const MIGRATION_065 = "065_hawalas";
const MIGRATION_066 = "066_hawala_recovery";
const MIGRATION_067 = "067_cashbook_exchanges";
const MIGRATION_068 = "068_hawala_cash_amounts";
const MIGRATION_069 = "069_hawala_offline";
const MIGRATION_070 = "070_hawala_notes";
const MIGRATION_071 = "071_tab_proposals";
const MIGRATION_072 = "072_check_pulled_history";
const MIGRATION_073 = "073_inventory_sizes";
const MIGRATION_074 = "074_customer_numbers";

// Phase 5 mesh: app_meta keys used by the lib/mesh package. They are NOT
// referenced from db.ts directly — the table itself is the generic key/value
// store created during initDb above — but they're listed here so a grep
// across the codebase always lands at a documented entry point.
//
//   'mesh_device_ed25519_pubkey'   — base64 of this device's Ed25519 public
//                                    key. The matching private key is stored
//                                    in expo-secure-store under the key
//                                    'kaata_mesh_device_privkey' and never
//                                    touches the SQLite database.
//   'mesh_server_pubkey_primary'   — base64 of the server's primary signing
//                                    pubkey, pinned on first /v1/check-in
//                                    that announces it. Used to verify every
//                                    VMC during mesh handshake.
//   'mesh_server_pubkey_rotation'  — base64 of the server's rotation pubkey
//                                    during a key-rotation window; absent
//                                    outside of one. VMCs are accepted if
//                                    signed by EITHER pinned key.
//   'shop_mode_enabled'            — '0' or '1'. Gates mDNS publish/browse
//                                    and WebRTC handshake. Off by default;
//                                    user toggles via Account screen.
//   'shop_mode_last_active_at'     — wall-clock ms of the most recent
//                                    successful mesh handshake. Used by the
//                                    12h auto-off timer to flip
//                                    shop_mode_enabled back to '0' after
//                                    inactivity.
//   'last_revocation_seen_at_ms'   — JSON object {vault_id: ms} of the
//                                    most recent revocation timestamp we
//                                    have ingested per vault. Sent on
//                                    /v1/check-in so the server only ships
//                                    deltas.
//   'mesh_per_device_salt'         — per-device salt reserved for a future
//                                    server-mediated rendezvous token. NOT
//                                    used by discovery.ts (mDNS rendezvous
//                                    requires a deterministic tag both
//                                    sides can compute).
//   'pending_pair_tokens'          — JSON array of one-time pairing nonces
//                                    issued by the owner-side QR-pair flow
//                                    (apps/mobile/app/vault/pair.tsx). Each
//                                    entry: {token, vault_id, expires_at_ms};
//                                    GC'd on every read.

// Sentinel HLC used as the floor for backfilled rows with NULL field_hlcs.
// Any real event has pms >= 1 so this is strictly less than every real HLC
// under compareHLC — the first real amend always wins. Exported so projection
// appliers can synthesize the floor without re-deriving the literal.
export const FIELD_HLC_INIT = { pms: 0, l: 0, did: "init" } as const;

// initDb is split into two implicit phases: schema bootstrap (always runs)
// and ordered migrations (run once each, tracked in schema_migrations).
// Pass installId so migration 006 has it without falling back to a zero
// UUID — call ensureInstallId() first, then initDb({installId}). If
// installId is omitted, migration 006 will read it from app_meta itself;
// if it's missing there too AND there are entries to backfill, the
// migration throws rather than silently using the zero UUID.

// #43 P2 data-safety: the killed-app background entry (bg-catchup) MUST NEVER run
// migrations. The headless task REUSES the app's singleton React context when
// the process survived swipe-kill — true under the New Architecture too, since
// bridgeless ReactHost is likewise one instance per process — so a JS module
// latch shared across "contexts" is a footgun: a one-way "headless" latch
// set by a background run permanently poisoned the foreground initDb() on reopen
// (-> user stuck on DbInitFailedPrompt — a hard lockout). So there is NO latch.
// The real, robust guard is in runBackgroundCatchup: it calls getDb() directly +
// a schema-guard (SELECT schema_migrations '019_…') and NEVER calls initDb. initDb
// is reached ONLY from the foreground boot (_layout), the sole legitimate migrator.
const INTEGRITY_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

// True when the full quick_check hasn't run in a day. Runs BEFORE app_meta is
// guaranteed to exist (initDb creates it a few lines later), so a fresh install
// throws "no such table" here — which correctly reads as "due", and the check
// it triggers costs nothing on an empty file. Writing the timestamp is
// deliberately not awaited into the boot path's critical section: a failed
// write only means we check again next launch.
async function integrityCheckDue(db: SQLite.SQLiteDatabase): Promise<boolean> {
  try {
    const row = await db.getFirstAsync<{ value: string }>(
      "SELECT value FROM app_meta WHERE key = 'last_integrity_check_at'",
    );
    const last = row?.value ? Number(row.value) : 0;
    if (Number.isFinite(last) && last > 0 && Date.now() - last < INTEGRITY_CHECK_INTERVAL_MS) {
      return false;
    }
  } catch {
    // No app_meta yet (fresh install) — check.
  }
  return true;
}

export async function initDb(opts: { installId?: string } = {}): Promise<SchemaGap | undefined> {
  let warning: SchemaGap | undefined;
  await changeDatabaseSchema(async (db) => {
    warning = await migrateDatabase(db, opts);
  });
  return warning;
}

// Every migration and helper must use this connection. Calling getDb() from
// here would wait for our own schema barrier.
async function migrateDatabase(db: SQLite.SQLiteDatabase, opts: { installId?: string }) {
  // A missing dependency can also surface in a migration before it appears
  // in the catalog contract. Attempt at most one rebuild per boot.
  let warning: SchemaGap | undefined;
  const check = () => checkedMigrations(db, (gap) => { warning = gap; });
  let applied = await check();
  if (!applied) {
    if (await rebuildEmptyBootstrap(db)) {
      await runMigrations(db, opts, new Set());
      return;
    }
    // A concurrent writer won the race between inspection and rebuild.
    applied = await check();
    if (!applied) throw new Error("Database changed during initialization");
  }
  try {
    await runMigrations(db, opts, applied);
    return warning;
  } catch (error) {
    // Most steps don't name themselves. What was recorded last says where it stopped.
    if (error instanceof Error)
      await db
        .getFirstAsync<{ name: string }>("SELECT max(name) AS name FROM schema_migrations")
        .then((last) => Object.assign(error, { lastMigration: last?.name?.slice(0, 3) }))
        .catch(() => {});
    if (warning || !/no such (table|column|index|trigger):|has no column named /i.test(String(error))) throw error;
    if (!(await rebuildEmptyBootstrap(db))) throw error;
    await runMigrations(db, opts, new Set());
  }
}

async function runMigrations(db: SQLite.SQLiteDatabase, opts: { installId?: string }, applied: Set<string>) {
  // Connection PRAGMAs now live in getDb() so EVERY handle gets them, not just
  // the foreground boot's (see db-tx.ts CONNECTION_PRAGMAS).
  //
  // Integrity before a single migration runs. A damaged file used to surface
  // as a migration failure — indistinguishable from a transient error — and
  // the user was told to close and reopen the app forever. This throws ONLY
  // when the ledger is genuinely unreadable; damage that the book survives is
  // returned as a warning, because refusing to boot over a bad index would
  // lock a shopkeeper out of a working ledger. See lib/db-health.ts.
  //
  // Rate-limited to once a day. quick_check reads EVERY page, so on every cold
  // start it is a tax that grows with the ledger — charged hardest to the
  // shopkeepers with the most entries, on the cheapest phones. Skipping it is
  // safe because it is not the only detector: _layout.tsx reclassifies any
  // DB-stage boot failure that SQLite calls corruption into the same recovery
  // screen, so real damage still surfaces on the query that trips over it.
  const integrityChecked = await integrityCheckDue(db);
  const integrityWarning = integrityChecked ? await assertLedgerReadable(db) : null;
  if (integrityWarning) {
    console.warn("[init] database reports damage but the ledger reads:", integrityWarning);
    void import("./crash-report")
      .then((cr) =>
        cr.queueCrashReport({
          kind: "boot",
          stage: "db_damaged_readable",
          name: "DatabaseDamaged",
          message: integrityWarning.slice(0, 500),
        }),
      )
      .catch(() => {});
  }
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at INTEGER NOT NULL
    );
  `);

  // Stamp the check only now that app_meta is guaranteed to exist. If the check
  // above had thrown we never get here, so a corrupt database is re-checked on
  // every launch rather than being marked as recently-verified.
  if (integrityChecked) {
    await db
      .runAsync(
        "INSERT INTO app_meta (key, value) VALUES ('last_integrity_check_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        String(Date.now()),
      )
      .catch(() => {});
  }

  if (!applied.has(MIGRATION_001)) {
    try {
      await runMigration001(db);
    } catch (err) {
      console.error("[init] runMigration001 failed:", err);
      throw new Error("runMigration001 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_002)) {
    try {
      await runMigration002(db);
    } catch (err) {
      console.error("[init] runMigration002 failed:", err);
      throw new Error("runMigration002 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_003)) {
    try {
      await runMigration003(db);
    } catch (err) {
      console.error("[init] runMigration003 failed:", err);
      throw new Error("runMigration003 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_004)) {
    try {
      await runMigration004(db);
    } catch (err) {
      console.error("[init] runMigration004 failed:", err);
      throw new Error("runMigration004 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_005)) {
    try {
      await runMigration005(db);
    } catch (err) {
      console.error("[init] runMigration005 failed:", err);
      throw new Error("runMigration005 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_006)) {
    try {
      await runMigration006(db, opts.installId);
    } catch (err) {
      console.error("[init] runMigration006 failed:", err);
      throw new Error("runMigration006 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_007)) {
    try {
      await runMigration007(db);
    } catch (err) {
      console.error("[init] runMigration007 failed:", err);
      throw new Error("runMigration007 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_008)) {
    try {
      await runMigration008(db);
    } catch (err) {
      console.error("[init] runMigration008 failed:", err);
      throw new Error("runMigration008 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_009)) {
    try {
      await runMigration009(db);
    } catch (err) {
      console.error("[init] runMigration009 failed:", err);
      throw new Error("runMigration009 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_010)) {
    try {
      await runMigration010(db);
    } catch (err) {
      console.error("[init] runMigration010 failed:", err);
      throw new Error("runMigration010 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_011)) {
    try {
      await runMigration011(db);
    } catch (err) {
      console.error("[init] runMigration011 failed:", err);
      throw new Error("runMigration011 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_012)) {
    try {
      await runMigration012(db);
    } catch (err) {
      console.error("[init] runMigration012 failed:", err);
      throw new Error("runMigration012 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_013)) {
    try {
      await runMigration013(db);
    } catch (err) {
      console.error("[init] runMigration013 failed:", err);
      throw new Error("runMigration013 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_014)) {
    try {
      await runMigration014(db);
    } catch (err) {
      console.error("[init] runMigration014 failed:", err);
      throw new Error("runMigration014 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_015)) {
    try {
      await runMigration015(db);
    } catch (err) {
      console.error("[init] runMigration015 failed:", err);
      throw new Error("runMigration015 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_016)) {
    try {
      await runMigration016(db);
    } catch (err) {
      console.error("[init] runMigration016 failed:", err);
      throw new Error("runMigration016 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_017)) {
    try {
      await runMigration017(db);
    } catch (err) {
      console.error("[init] runMigration017 failed:", err);
      throw new Error("runMigration017 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_018)) {
    try {
      await runMigration018(db, opts.installId);
    } catch (err) {
      console.error("[init] runMigration018 failed:", err);
      throw new Error("runMigration018 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_019)) {
    try {
      await runMigration019(db);
    } catch (err) {
      console.error("[init] runMigration019 failed:", err);
      throw new Error("runMigration019 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_020)) {
    try {
      await runMigration020(db);
    } catch (err) {
      console.error("[init] runMigration020 failed:", err);
      throw new Error("runMigration020 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_021)) {
    try {
      await runMigration021(db);
    } catch (err) {
      console.error("[init] runMigration021 failed:", err);
      throw new Error("runMigration021 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_022)) {
    try {
      await runMigration022(db);
    } catch (err) {
      console.error("[init] runMigration022 failed:", err);
      throw new Error("runMigration022 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_023)) {
    try {
      await runMigration023(db);
    } catch (err) {
      console.error("[init] runMigration023 failed:", err);
      throw new Error("runMigration023 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_024)) {
    try {
      await runMigration024(db);
    } catch (err) {
      console.error("[init] runMigration024 failed:", err);
      throw new Error("runMigration024 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_025)) {
    try {
      await runMigration025(db);
    } catch (err) {
      console.error("[init] runMigration025 failed:", err);
      throw new Error("runMigration025 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_026)) {
    try {
      await runMigration026(db);
    } catch (err) {
      console.error("[init] runMigration026 failed:", err);
      throw new Error("runMigration026 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_027)) {
    try {
      await runMigration027(db);
    } catch (err) {
      console.error("[init] runMigration027 failed:", err);
      throw new Error("runMigration027 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_028)) {
    try {
      await runMigration028(db);
    } catch (err) {
      console.error("[init] runMigration028 failed:", err);
      throw new Error("runMigration028 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_029)) {
    await runMigration029(db);
  }
  if (!applied.has(MIGRATION_030)) {
    await runMigration030(db);
  }
  if (!applied.has(MIGRATION_031)) {
    await runMigration031(db);
  }
  if (!applied.has(MIGRATION_032)) {
    await runMigration032(db);
  }
  if (!applied.has(MIGRATION_033)) {
    await runMigration033(db);
  }
  if (!applied.has(MIGRATION_034)) {
    await db.withTransactionAsync(async () => {
      await db.execAsync(`CREATE TABLE IF NOT EXISTS customer_credit_limits (
        vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
        relationship_id TEXT NOT NULL REFERENCES relationships(id) ON DELETE CASCADE,
        max_collect_minor INTEGER, max_pay_minor INTEGER,
        mode TEXT NOT NULL CHECK (mode IN ('warn','clerk_block')),
        sync_pending INTEGER NOT NULL DEFAULT 0,
        updated_at_ms INTEGER NOT NULL,
        PRIMARY KEY(vault_id,relationship_id)
      );
      CREATE TABLE IF NOT EXISTS credit_admission_intents (
        event_id TEXT PRIMARY KEY, vault_id TEXT NOT NULL, relationship_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('pending','refused')),
        reason TEXT
      );`);
      await db.runAsync(
        "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
        MIGRATION_034,
        Date.now(),
      );
    });
  }
  if (!applied.has(MIGRATION_035)) {
    await runMigration035(db);
  }
  if (!applied.has(MIGRATION_036)) {
    const { migrateCustomerReminders } = await import("./customer-reminders");
    await migrateCustomerReminders(db);
  }
  if (!applied.has(MIGRATION_037)) {
    await runMigration037(db);
  }
  if (!applied.has(MIGRATION_038)) {
    await runMigration038(db);
  }
  if (!applied.has(MIGRATION_039)) {
    await runMigration039(db);
  }
  if (!applied.has(MIGRATION_040)) {
    await runMigration040(db);
  }
  if (!applied.has(MIGRATION_041)) {
    await runMigration041(db);
  }
  if (!applied.has(MIGRATION_042)) {
    await runMigration042(db);
  }
  if (!applied.has(MIGRATION_043)) {
    await runMigration043(db);
  }
  if (!applied.has(MIGRATION_044)) await runMigration044(db);
  if (!applied.has(MIGRATION_045)) await runMigration045(db);
  if (!applied.has(MIGRATION_046)) await runMigration046(db);
  if (!applied.has(MIGRATION_047)) await runMigration047(db);
  if (!applied.has(MIGRATION_048)) await runMigration048(db);
  if (!applied.has(MIGRATION_049)) await runMigration049(db);
  if (!applied.has(MIGRATION_050)) await runMigration050(db);
  if (!applied.has(MIGRATION_051)) await runMigration051(db);
  if (!applied.has(MIGRATION_052)) await runMigration052(db);
  if (!applied.has(MIGRATION_053)) await runMigration053(db);
  if (!applied.has(MIGRATION_054)) await runMigration054(db);
  if (!applied.has(MIGRATION_055)) await runMigration055(db);
  if (!applied.has(MIGRATION_056)) await runMigration056(db);
  if (!applied.has(MIGRATION_057)) await runMigration057(db);
  if (!applied.has(MIGRATION_058)) await runMigration058(db);
  if (!applied.has(MIGRATION_059)) await runMigration059(db);
  if (!applied.has(MIGRATION_060)) await runMigration060(db);
  if (!applied.has(MIGRATION_061)) await runMigration061(db);
  if (!applied.has(MIGRATION_063))
    await runMigration063(db, applied.has(MIGRATION_056), !applied.has(MIGRATION_062));
  if (!applied.has(MIGRATION_064))
    await runMigration064(db, applied.has(MIGRATION_063));
  if (!applied.has(MIGRATION_065)) await runMigration065(db);
  if (!applied.has(MIGRATION_066)) await runMigration066(db);
  if (!applied.has(MIGRATION_067)) await runMigration067(db);
  if (!applied.has(MIGRATION_068)) await runMigration068(db);
  if (!applied.has(MIGRATION_069)) await runMigration069(db);
  if (!applied.has(MIGRATION_070)) await runMigration070(db);
  if (!applied.has(MIGRATION_071)) {
    await db.withTransactionAsync(async () => {
      const { migrateTabProposals } = await import("./tabs/proposal-migration");
      await migrateTabProposals(db);
      await db.runAsync("INSERT INTO schema_migrations(name, applied_at) VALUES (?, ?)", MIGRATION_071, Date.now());
    });
  }
  if (!applied.has(MIGRATION_072)) {
    await db.withTransactionAsync(async () => {
      // Freeze only pre-upgrade cursors. A fresh snapshot has no historical
      // holes to search. Spread the first online checks over fifteen minutes.
      await db.runAsync(
        `INSERT OR IGNORE INTO app_meta(key,value)
         SELECT 'history_check_320:' || s.vault_id,
                json_object('through',s.last_pulled_server_seq,'due',? + abs(random() % 900000),
                  'entries',(SELECT coalesce(max(rowid),0) FROM entries),
                  'people',(SELECT coalesce(max(rowid),0) FROM relationships),
                  'events',(SELECT coalesce(max(rowid),0) FROM event_log))
           FROM sync_state s JOIN vaults v ON v.id=s.vault_id
          WHERE s.last_pulled_server_seq>0`, Date.now(),
      );
      await db.runAsync("INSERT INTO schema_migrations(name, applied_at) VALUES (?, ?)", MIGRATION_072, Date.now());
    });
  }
  if (!applied.has(MIGRATION_073)) {
    try {
      await db.withTransactionAsync(async () => {
        // Sizes live in the versioned JSON, including pending edits. This
        // index distinguishes an enabled book without rewriting any history.
        await db.execAsync(`CREATE INDEX IF NOT EXISTS book_inventory_sizes ON book_inventory(vault_id)
          WHERE kind='product' AND json_type(confirmed,'$.sizes')='array'`);
        await db.runAsync("INSERT INTO schema_migrations(name, applied_at) VALUES (?, ?)", MIGRATION_073, Date.now());
      });
    } catch (err) {
      throw new Error("runMigration073 failed: " + String(err));
    }
  }
  if (!applied.has(MIGRATION_074)) {
    try {
      await db.withTransactionAsync(async () => {
        if (!(await columnExists(db, "vault_settings", "customer_number_event_id")))
          await db.execAsync("ALTER TABLE vault_settings ADD COLUMN customer_number_event_id TEXT");
        await db.runAsync("INSERT INTO schema_migrations(name, applied_at) VALUES (?, ?)", MIGRATION_074, Date.now());
      });
    } catch (err) {
      throw new Error("runMigration074 failed: " + String(err));
    }
  }
  const { finalizeDeletionGroups } = await import("./deletion-undo-state");
  await db.withTransactionAsync(async () => { await finalizeDeletionGroups(db, Date.now(), undefined, true); });
  // The book must open even if this fails. The next start tries again.
  try {
    const { repairRereadBooks } = await import("./projection/reread-repair");
    await repairRereadBooks(db);
  } catch (error) {
    console.warn("[db] repair after a second reading failed", error);
  }
}

async function tableExists(db: SQLite.SQLiteDatabase, name: string): Promise<boolean> {
  const row = await db.getFirstAsync<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    name,
  );
  return Boolean(row);
}

async function columnExists(
  db: SQLite.SQLiteDatabase,
  table: string,
  column: string,
): Promise<boolean> {
  const rows = await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`);
  return rows.some((r) => r.name === column);
}

// Migration 001: v0 (shopkeeper/customers/entries) -> v1 (users/shop_profile/relationships/entries-new).
async function runMigration001(db: SQLite.SQLiteDatabase): Promise<void> {
  const hasV0 = await tableExists(db, "customers");

  let oldShopkeeper: V0Shopkeeper | null = null;
  let oldCustomers: V0Customer[] = [];
  let oldEntries: V0Entry[] = [];

  if (hasV0) {
    if (await tableExists(db, "shopkeeper")) {
      oldShopkeeper =
        (await db.getFirstAsync<V0Shopkeeper>(
          "SELECT id, shop_name, owner_name, created_at FROM shopkeeper WHERE id = 1",
        )) ?? null;
    }
    oldCustomers = await db.getAllAsync<V0Customer>(
      "SELECT id, name, phone, created_at, archived_at FROM customers",
    );
    if (await tableExists(db, "entries")) {
      oldEntries = await db.getAllAsync<V0Entry>(
        "SELECT id, customer_id, type, amount_afn, note, created_at, deleted_at FROM entries",
      );
    }
  }

  await db.withTransactionAsync(async () => {
    if (hasV0) {
      await db.execAsync(`
        DROP TABLE IF EXISTS entries;
        DROP TABLE IF EXISTS customers;
      `);
      if (await tableExists(db, "shopkeeper")) {
        await db.execAsync("ALTER TABLE shopkeeper RENAME TO _old_shopkeeper");
      }
    }

    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        phone_e164 TEXT UNIQUE,
        display_name TEXT NOT NULL,
        is_local_self INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        archived_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS shop_profile (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        user_id TEXT NOT NULL REFERENCES users(id),
        shop_name TEXT NOT NULL,
        owner_name TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS relationships (
        id TEXT PRIMARY KEY,
        user_a_id TEXT NOT NULL REFERENCES users(id),
        user_b_id TEXT NOT NULL REFERENCES users(id),
        context TEXT NOT NULL DEFAULT 'customer' CHECK (context IN ('customer', 'supplier', 'peer')),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        archived_at INTEGER,
        UNIQUE (user_a_id, user_b_id, context)
      );

      CREATE TABLE IF NOT EXISTS entries (
        id TEXT PRIMARY KEY,
        relationship_id TEXT NOT NULL REFERENCES relationships(id),
        type TEXT NOT NULL CHECK (type IN ('debt', 'payment')),
        amount_afn INTEGER NOT NULL,
        note TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER,
        proposed_by_user_id TEXT REFERENCES users(id),
        accepted_at INTEGER,
        disputed_at INTEGER,
        disputed_reason TEXT,
        settled_at INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_entries_relationship
        ON entries(relationship_id) WHERE deleted_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_users_phone
        ON users(phone_e164) WHERE phone_e164 IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_relationships_a
        ON relationships(user_a_id) WHERE archived_at IS NULL;
    `);

    if (oldShopkeeper) {
      const localSelfUserId = Crypto.randomUUID();
      const displayName = oldShopkeeper.owner_name?.trim() || oldShopkeeper.shop_name;

      await db.runAsync(
        "INSERT INTO users (id, display_name, is_local_self, created_at, updated_at) VALUES (?, ?, 1, ?, ?)",
        localSelfUserId,
        displayName,
        oldShopkeeper.created_at,
        oldShopkeeper.created_at,
      );
      await db.runAsync(
        "INSERT INTO shop_profile (id, user_id, shop_name, owner_name, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?)",
        localSelfUserId,
        oldShopkeeper.shop_name,
        oldShopkeeper.owner_name,
        oldShopkeeper.created_at,
        oldShopkeeper.created_at,
      );

      const customerToRel = new Map<string, string>();
      const usedPhones = new Set<string>();
      let phonesInvalidCount = 0;
      let phonesConflictCount = 0;

      for (const c of oldCustomers) {
        let phoneE164: string | null = null;
        if (c.phone) {
          const np = normalizePhone(c.phone);
          if (!np) {
            phonesInvalidCount++;
          } else if (usedPhones.has(np)) {
            phonesConflictCount++;
          } else {
            phoneE164 = np;
            usedPhones.add(np);
          }
        }

        const newUserId = c.id;
        const newRelId = Crypto.randomUUID();
        await db.runAsync(
          "INSERT INTO users (id, phone_e164, display_name, is_local_self, created_at, updated_at, archived_at) VALUES (?, ?, ?, 0, ?, ?, ?)",
          newUserId,
          phoneE164,
          c.name,
          c.created_at,
          c.created_at,
          c.archived_at,
        );
        await db.runAsync(
          "INSERT INTO relationships (id, user_a_id, user_b_id, context, created_at, updated_at, archived_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
          newRelId,
          localSelfUserId,
          newUserId,
          "customer",
          c.created_at,
          c.created_at,
          c.archived_at,
        );
        customerToRel.set(c.id, newRelId);
      }

      for (const e of oldEntries) {
        const relId = customerToRel.get(e.customer_id);
        if (!relId) continue;
        await db.runAsync(
          "INSERT INTO entries (id, relationship_id, type, amount_afn, note, created_at, updated_at, deleted_at, proposed_by_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
          e.id,
          relId,
          e.type,
          e.amount_afn,
          e.note,
          e.created_at,
          e.created_at,
          e.deleted_at,
          localSelfUserId,
        );
      }

      if (phonesInvalidCount > 0) {
        await db.runAsync(
          "INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
          "migration_001_phones_invalid_count",
          String(phonesInvalidCount),
        );
      }
      if (phonesConflictCount > 0) {
        await db.runAsync(
          "INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
          "migration_001_phones_conflict_count",
          String(phonesConflictCount),
        );
      }
    }

    await db.runAsync(
      "INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)",
      MIGRATION_001,
      Date.now(),
    );
  });
}

async function runMigration002(db: SQLite.SQLiteDatabase): Promise<void> {
  const tables = ["users", "shop_profile", "relationships", "entries"] as const;
  await db.withTransactionAsync(async () => {
    for (const t of tables) {
      if (!(await tableExists(db, t))) continue;
      if (await columnExists(db, t, "updated_at")) continue;
      await db.execAsync(`ALTER TABLE ${t} ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0`);
      await db.execAsync(`UPDATE ${t} SET updated_at = created_at WHERE updated_at = 0`);
    }
    await db.runAsync(
      "INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)",
      MIGRATION_002,
      Date.now(),
    );
  });
}

// Migration 003: collapse all relationships to 'peer' context.
//
// v1 briefly split persons into customer/supplier with direction baked in at
// creation. v1.1 reverses that — direction is derived from the running net
// balance, not a property of the person. To get there:
//
//   1. For any (user_a, user_b) pair with BOTH a customer AND a supplier
//      relationship, re-point the supplier entries onto the customer rel
//      (flipping their type, since the supplier semantic was inverted), then
//      drop the now-empty supplier rel. This avoids hitting the UNIQUE
//      (user_a, user_b, context) constraint when we rename to peer.
//   2. For remaining supplier-only relationships: flip every entry's type
//      (debt ↔ payment) so the new "I gave"/"I received" semantic is correct.
//   3. Rename every customer/supplier relationship to context = 'peer'.
//
// Entries created under the old supplier semantic had:
//   debt    = "I took from supplier" → in new model this is "I received" (payment)
//   payment = "I paid supplier"      → in new model this is "I gave" (debt)
// So the flip is exact.
async function runMigration003(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    const now = Date.now();

    // Step 1: dual-context pairs
    const dual = await db.getAllAsync<{ customer_rel_id: string; supplier_rel_id: string }>(
      `SELECT c.id AS customer_rel_id, s.id AS supplier_rel_id
       FROM relationships c
       INNER JOIN relationships s
         ON c.user_a_id = s.user_a_id AND c.user_b_id = s.user_b_id
       WHERE c.context = 'customer' AND s.context = 'supplier'`,
    );
    for (const pair of dual) {
      // Re-point supplier entries to customer rel, flipping their type.
      await db.runAsync(
        `UPDATE entries
         SET relationship_id = ?,
             type = CASE type WHEN 'debt' THEN 'payment' WHEN 'payment' THEN 'debt' ELSE type END,
             updated_at = ?
         WHERE relationship_id = ?`,
        pair.customer_rel_id,
        now,
        pair.supplier_rel_id,
      );
      // Drop the supplier rel; its entries now live on the customer rel.
      await db.runAsync(`DELETE FROM relationships WHERE id = ?`, pair.supplier_rel_id);
    }

    // Step 2: remaining supplier-only rels — flip entry types in place.
    await db.runAsync(
      `UPDATE entries
       SET type = CASE type WHEN 'debt' THEN 'payment' WHEN 'payment' THEN 'debt' ELSE type END,
           updated_at = ?
       WHERE relationship_id IN (
         SELECT id FROM relationships WHERE context = 'supplier'
       )`,
      now,
    );

    // Step 3: rename all surviving customer + supplier rels to peer.
    await db.runAsync(
      `UPDATE relationships
       SET context = 'peer', updated_at = ?
       WHERE context IN ('customer', 'supplier')`,
      now,
    );

    await db.runAsync(
      "INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)",
      MIGRATION_003,
      Date.now(),
    );
  });
}

// Migration 004: onboarding state keys + upgrade-path defaults.
//
// app_meta keys that the new onboarding state machine reads/writes (no DDL —
// app_meta is a generic k/v table, this just documents the contract):
//
//   onboarding_step  — values: 'language' | 'auth' | 'profile' | 'done'
//                       (null on fresh install is treated as 'language')
//   onboarding_pending_name   — email name returned by Google sign-in, NOT
//                                used to prefill any field (per UX call); kept
//                                only to render "Signed in as X" subtitle
//   onboarding_pending_email  — email from Google sign-in, used for the
//                                subtitle above
//   tour_completed   — '1' once the user has seen or skipped the home tour.
//                       Absence / '0' means show the tour on next home visit.
//
// SecureStore (NOT app_meta) holds the Google session JWT — see lib/auth.ts.
//
// Upgrade path: any install that already has a local_self user predates this
// migration, so they ARE onboarded. We mark them so:
//   - onboarding_step = 'done' (routing skips /onboarding/* for them)
// We deliberately do NOT set tour_completed for upgraders — they should see
// the tour on next launch, same as fresh installs. They can skip it if they
// already know the app.
async function runMigration004(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    // Detect whether this install already has a local_self user (i.e. they
    // onboarded under the old single-screen flow). Safer than querying
    // getLocalSelf() because we're inside a migration transaction.
    const selfRow = await db.getFirstAsync<{ id: string }>(
      `SELECT id FROM users WHERE is_local_self = 1 LIMIT 1`,
    );
    if (selfRow) {
      await db.runAsync(
        `INSERT INTO app_meta (key, value) VALUES ('onboarding_step', 'done')
         ON CONFLICT(key) DO UPDATE SET value = 'done'`,
      );
    }

    await db.runAsync(
      "INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)",
      MIGRATION_004,
      Date.now(),
    );
  });
}

// Migration 005: event log table + projection cache columns on entries.
//
// The event_log is the append-only source of truth from Phase 1 onward. Every
// entry CRUD path goes through it (see lib/event-log.ts); legacy mutation of
// entries rows is gone. Projection cache columns (current_event_id, is_deleted,
// is_settled) speed up the home/balance queries without scanning the log.
//
// No FK constraints on event_log.relationship_id / target_id — intentional per
// the append-only event-sourcing model: events must remain valid even if a
// referenced row is later hard-deleted or arrives out of order during sync
// (Phase 2). Projection logic enforces referential integrity at apply time,
// not at insert time.
async function runMigration005(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS event_log (
        event_id                  TEXT PRIMARY KEY,
        event_type                TEXT NOT NULL,
        vault_id                  TEXT,
        target_id                 TEXT NOT NULL,
        relationship_id           TEXT,
        hlc_physical_ms           INTEGER NOT NULL,
        hlc_logical               INTEGER NOT NULL,
        hlc_device_id             TEXT    NOT NULL,
        device_id                 TEXT    NOT NULL,
        author_user_id_local_only TEXT NOT NULL,
        actor_account_id          TEXT,
        payload_json              TEXT NOT NULL CHECK (json_valid(payload_json)),
        payload_schema            INTEGER NOT NULL DEFAULT 1,
        appended_at               INTEGER NOT NULL,
        server_acked_at           INTEGER,
        rejected_at               INTEGER,
        origin                    TEXT NOT NULL DEFAULT 'local' CHECK (origin IN ('local','remote','backfill'))
      );

      CREATE INDEX IF NOT EXISTS idx_event_log_target
        ON event_log(target_id, hlc_physical_ms, hlc_logical, hlc_device_id);

      CREATE INDEX IF NOT EXISTS idx_event_log_relationship
        ON event_log(relationship_id, hlc_physical_ms)
        WHERE relationship_id IS NOT NULL;

      CREATE INDEX IF NOT EXISTS idx_event_log_unsynced
        ON event_log(appended_at)
        WHERE server_acked_at IS NULL AND rejected_at IS NULL;
    `);

    // ALTER TABLE ... ADD COLUMN is idempotent only via columnExists guard.
    // Migration 002 demonstrates the pattern; reuse it here.
    if (!(await columnExists(db, "entries", "current_event_id"))) {
      await db.execAsync(`ALTER TABLE entries ADD COLUMN current_event_id TEXT`);
    }
    if (!(await columnExists(db, "entries", "is_deleted"))) {
      await db.execAsync(`ALTER TABLE entries ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0`);
    }
    if (!(await columnExists(db, "entries", "is_settled"))) {
      await db.execAsync(`ALTER TABLE entries ADD COLUMN is_settled INTEGER NOT NULL DEFAULT 0`);
    }

    // Backfill projection booleans from the existing legacy timestamp columns
    // so the cache is correct from day one — migration 006 then emits the
    // matching synthetic events.
    await db.runAsync(`UPDATE entries SET is_deleted = 1 WHERE deleted_at IS NOT NULL`);
    await db.runAsync(`UPDATE entries SET is_settled = 1 WHERE settled_at IS NOT NULL`);

    await db.runAsync(
      "INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)",
      MIGRATION_005,
      Date.now(),
    );
  });
}

// Migration 006: backfill synthetic events into event_log from existing entries.
//
// For every entry row that exists at the time of this migration, emit:
//   1. entry_created  at HLC (created_at, logical, install_id)
//   2. entry_amended  at HLC (updated_at, logical, install_id) — only if edited
//      (updated_at > created_at + 1000ms; the 1s threshold tolerates the
//      tiny jitter between INSERT and UPDATE in the legacy code path)
//   3. entry_deleted  at HLC (deleted_at, logical, install_id) — only if soft-deleted
//
// Logical counter assignment (cross-entry collision safe):
//   We bucket every emitted (physical_ms, kind) candidate by physical_ms and
//   then assign a strictly-increasing logical within each bucket using the
//   tuple (entry_id ASC, kind_priority ASC) as the deterministic order. This
//   way two entries created in the same millisecond don't collide on
//   (pms, l, did) — they get logical 0 and logical 1 respectively. The
//   intra-entry causal order (create < amend < delete) is preserved because
//   each step's physical_ms is monotonically increasing within an entry.
//
// Event IDs are deterministic UUIDv5 over (kind, entry_id, physical_ms), so
// re-running this migration on the same DB is a no-op (INSERT OR IGNORE).
//
// After events are inserted, projection cache column current_event_id is set
// to the latest synthetic event for that entry. is_deleted/is_settled were
// already set in migration 005 from the legacy timestamp columns.
//
// Brand-new installs with no entries: silent no-op (no events, no hlc_last seed).
async function runMigration006(db: SQLite.SQLiteDatabase, preInstallId?: string): Promise<void> {
  type EntryRow = {
    id: string;
    relationship_id: string;
    type: "debt" | "payment";
    amount_afn: number;
    note: string | null;
    created_at: number;
    updated_at: number;
    deleted_at: number | null;
    proposed_by_user_id: string | null;
    accepted_at: number | null;
    disputed_at: number | null;
    disputed_reason: string | null;
    settled_at: number | null;
  };

  const rows = await db.getAllAsync<EntryRow>(`SELECT * FROM entries`);

  if (rows.length === 0) {
    // Fresh install — no entries to backfill. Record migration and return.
    // Crucially: do NOT seed hlc_last here. tickLocal on first real event
    // reads null and starts from epoch, which is correct. INSERT OR IGNORE
    // protects against a crash between the empty-no-op and the row commit:
    // on retry, this branch runs again and the IGNORE swallows the dup.
    await db.runAsync(
      `INSERT OR IGNORE INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_006,
      Date.now(),
    );
    return;
  }

  // We have entries to backfill — install_id MUST be available. Prefer the
  // caller-provided id (passed by _layout.tsx via initDb), then fall back to
  // app_meta. If both are missing we throw — silently writing a zero-UUID
  // hlc.did permanently poisons HLC tiebreaks for these events and we'd
  // rather fail loudly on retry than ship corrupted history.
  let nodeId: string | null = preInstallId ?? null;
  if (!nodeId) {
    const installIdRow = await db.getFirstAsync<{ value: string }>(
      `SELECT value FROM app_meta WHERE key = 'install_id'`,
    );
    nodeId = installIdRow?.value ?? null;
  }
  if (!nodeId) {
    throw new Error(
      "migration 006: install_id missing — ensureInstallId() must run before initDb({installId})",
    );
  }

  // Author fallback: legacy entries created before proposed_by_user_id was
  // populated have NULL. Empty-string author would project to a non-FK-valid
  // users.id; fall back to the local-self user_id (every upgrader to v0.5
  // necessarily has one — they completed onboarding under v0.4).
  const localSelfRow = await db.getFirstAsync<{ id: string }>(
    "SELECT id FROM users WHERE is_local_self = 1 LIMIT 1",
  );
  const localSelfUserId = localSelfRow?.id ?? null;

  // Compute per-physical_ms logical counters across ALL emitted events so two
  // entries that share a created_at don't collide on (pms, l, did). Order
  // within a bucket: (physical_ms, entry_id, kind_priority) ascending. Kind
  // priority enforces causal order for intra-entry collisions (create < amend
  // < delete).
  type Emit = {
    entryId: string;
    kind: "entry_created" | "entry_amended" | "entry_deleted";
    physical: number;
    kindPriority: 0 | 1 | 2;
  };
  const emissions: Emit[] = [];
  for (const r of rows) {
    emissions.push({
      entryId: r.id,
      kind: "entry_created",
      physical: r.created_at,
      kindPriority: 0,
    });
    if (r.updated_at > r.created_at + 1000) {
      emissions.push({
        entryId: r.id,
        kind: "entry_amended",
        physical: r.updated_at,
        kindPriority: 1,
      });
    }
    if (r.deleted_at !== null) {
      emissions.push({
        entryId: r.id,
        kind: "entry_deleted",
        physical: r.deleted_at,
        kindPriority: 2,
      });
    }
  }
  // Sort by (physical asc, entry_id asc, kindPriority asc) so logical
  // assignment is deterministic across migration re-runs.
  emissions.sort((a, b) => {
    if (a.physical !== b.physical) return a.physical - b.physical;
    if (a.entryId !== b.entryId) return a.entryId < b.entryId ? -1 : 1;
    return a.kindPriority - b.kindPriority;
  });
  // Walk the sorted list and assign logical = bucket-relative position.
  const logicalByKey = new Map<string, number>();
  let currentBucketPms = -1;
  let currentLogical = 0;
  for (const e of emissions) {
    if (e.physical !== currentBucketPms) {
      currentBucketPms = e.physical;
      currentLogical = 0;
    }
    logicalByKey.set(`${e.entryId}|${e.kind}`, currentLogical);
    currentLogical++;
  }

  await db.withTransactionAsync(async () => {
    for (const r of rows) {
      const author = r.proposed_by_user_id ?? localSelfUserId ?? "";

      // ---- 1. entry_created ----
      const createPhysical = r.created_at;
      const createLogical = logicalByKey.get(`${r.id}|entry_created`) ?? 0;
      const createEventId = uuidv5(
        KAATA_UUID_NAMESPACE,
        `backfill|entry_created|${r.id}|${createPhysical}`,
      );
      const createPayload = {
        entry_id: r.id,
        relationship_id: r.relationship_id,
        type: r.type,
        amount_afn: r.amount_afn,
        note: r.note,
        // occurred_at_ms is required on the entry_created payload type; use
        // created_at as the proxy (matches the v0.4 schema semantics).
        occurred_at_ms: r.created_at,
        // Carry the pre-existing accepted/disputed/settled flags into the
        // create payload so a future replay rebuilds full state from events
        // alone. The applier reads these on create — they're not lost on
        // wipe-and-replay (the central replay-test invariant).
        backfill_synthetic: true as const,
        backfill_accepted_at: r.accepted_at,
        backfill_disputed_at: r.disputed_at,
        backfill_disputed_reason: r.disputed_reason,
        backfill_settled_at: r.settled_at,
      };

      await db.runAsync(
        `INSERT OR IGNORE INTO event_log (
           event_id, event_type, vault_id, target_id, relationship_id,
           hlc_physical_ms, hlc_logical, hlc_device_id,
           device_id, author_user_id_local_only, actor_account_id,
           payload_json, payload_schema,
           appended_at, server_acked_at, rejected_at, origin
         ) VALUES (?, ?, ?, ?, ?,  ?, ?, ?,  ?, ?, ?,  ?, ?,  ?, ?, ?, ?)`,
        createEventId,
        "entry_created",
        null,
        r.id,
        r.relationship_id,
        createPhysical,
        createLogical,
        nodeId,
        nodeId,
        author,
        null,
        JSON.stringify(createPayload),
        1,
        Date.now(),
        null,
        null,
        "backfill",
      );

      let latestEventId = createEventId;

      // ---- 2. entry_amended (only if meaningfully edited) ----
      if (r.updated_at > r.created_at + 1000) {
        const amendPhysical = r.updated_at;
        const amendLogical = logicalByKey.get(`${r.id}|entry_amended`) ?? 0;
        const amendEventId = uuidv5(
          KAATA_UUID_NAMESPACE,
          `backfill|entry_amended|${r.id}|${amendPhysical}`,
        );
        const amendPayload = {
          // We don't know what actually changed pre-migration — only the
          // current snapshot. Record current values as the post-amend state.
          changes: {
            amount_afn: r.amount_afn,
            note: r.note,
          },
          backfill_synthetic: true,
        };

        await db.runAsync(
          `INSERT OR IGNORE INTO event_log (
             event_id, event_type, vault_id, target_id, relationship_id,
             hlc_physical_ms, hlc_logical, hlc_device_id,
             device_id, author_user_id_local_only, actor_account_id,
             payload_json, payload_schema,
             appended_at, server_acked_at, rejected_at, origin
           ) VALUES (?, ?, ?, ?, ?,  ?, ?, ?,  ?, ?, ?,  ?, ?,  ?, ?, ?, ?)`,
          amendEventId,
          "entry_amended",
          null,
          r.id,
          r.relationship_id,
          amendPhysical,
          amendLogical,
          nodeId,
          nodeId,
          author,
          null,
          JSON.stringify(amendPayload),
          1,
          Date.now(),
          null,
          null,
          "backfill",
        );

        latestEventId = amendEventId;
      }

      // ---- 3. entry_deleted (only if soft-deleted) ----
      if (r.deleted_at !== null) {
        const deletePhysical = r.deleted_at;
        const deleteLogical = logicalByKey.get(`${r.id}|entry_deleted`) ?? 0;
        const deleteEventId = uuidv5(
          KAATA_UUID_NAMESPACE,
          `backfill|entry_deleted|${r.id}|${deletePhysical}`,
        );
        const deletePayload = {
          backfill_synthetic: true,
        };

        await db.runAsync(
          `INSERT OR IGNORE INTO event_log (
             event_id, event_type, vault_id, target_id, relationship_id,
             hlc_physical_ms, hlc_logical, hlc_device_id,
             device_id, author_user_id_local_only, actor_account_id,
             payload_json, payload_schema,
             appended_at, server_acked_at, rejected_at, origin
           ) VALUES (?, ?, ?, ?, ?,  ?, ?, ?,  ?, ?, ?,  ?, ?,  ?, ?, ?, ?)`,
          deleteEventId,
          "entry_deleted",
          null,
          r.id,
          r.relationship_id,
          deletePhysical,
          deleteLogical,
          nodeId,
          nodeId,
          author,
          null,
          JSON.stringify(deletePayload),
          1,
          Date.now(),
          null,
          null,
          "backfill",
        );

        latestEventId = deleteEventId;
      }

      // ---- Projection cache update ----
      // Point the entry at its latest synthetic event. is_deleted/is_settled
      // were set by migration 005 from the legacy timestamp columns.
      await db.runAsync(
        `UPDATE entries SET current_event_id = ? WHERE id = ?`,
        latestEventId,
        r.id,
      );
    }

    // Advance the HLC cursor to the max synthetic HLC we just emitted so the
    // next real event (post-migration) is guaranteed to sort after backfill.
    let maxPhysical = 0;
    let maxLogical = 0;
    for (const e of emissions) {
      const l = logicalByKey.get(`${e.entryId}|${e.kind}`) ?? 0;
      if (e.physical > maxPhysical || (e.physical === maxPhysical && l > maxLogical)) {
        maxPhysical = e.physical;
        maxLogical = l;
      }
    }
    await setAppMetaInTx(
      db,
      "hlc_last",
      serializeHLC({ pms: maxPhysical, l: maxLogical, did: nodeId }),
    );

    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_006,
      Date.now(),
    );
  });
}

// Migration 007: Phase 2 — vaults, account binding, and per-vault scoping.
//
// This is the canonical Phase 2 schema move. ATOMIC: every DDL + backfill step
// runs inside a single withTransactionAsync block. On failure the entire
// migration rolls back and the next initDb() retries cleanly.
//
// What it does (in order):
//   1.  Create the multi-vault scaffolding: vaults + vault_members_mirror.
//   2.  Extend users with google_sub + account_id (Phase 2 auth binding).
//       Drop the global UNIQUE on users.phone_e164 — Phase 2 enforces phone
//       uniqueness per-vault in app code, not at the DB level. Dropping a
//       SQLite UNIQUE requires a table rewrite; we do it here.
//   3.  Add vault_id (nullable) to entries and relationships.
//   4.  Rebuild shop_profile so it's keyed by vault_id, not the fixed id=1
//       singleton row.
//   5.  Backfill: mint ONE default vault (UUIDv4), populate vault_id on every
//       existing entries / relationships / event_log row, and the rebuilt
//       shop_profile row. Write the default vault id to app_meta as both
//       active_vault_id and default_vault_id.
//   6.  Rewrite entries + relationships with vault_id NOT NULL + FK to
//       vaults(id). Done last so backfill in (5) had a nullable column to
//       populate first.
//   7.  Create Phase 2 indexes for the new vault-scoped read paths.
//
// PRAGMA defer_foreign_keys = ON defers FK checks until COMMIT, which is
// exactly what we need for multi-table rewrites in one tx. It resets at
// end-of-tx automatically.
//
// Edge cases:
//   - Brand-new install (no users, no shop_profile): SKIP minting a default
//     vault. The new tables exist with no rows; first sign-in / onboarding
//     mints the vault later.
//   - Mid-onboarding (local_self exists, no shop_profile): mint default vault
//     named "My ledger"; rebuild shop_profile with that name.
//   - Full upgrader (shop_profile row exists): vault inherits shop_name.
async function runMigration007(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    try {
      await db.execAsync(`PRAGMA defer_foreign_keys = ON;`);
    } catch (err) {
      console.error('[mig007:step-0] failed at "PRAGMA defer_foreign_keys = ON":', err);
      throw err;
    }

    // ------------------------------------------------------------------
    // 0.5. Defensive: drop any stale rewrite-helper tables from a prior
    // FAILED attempt of this migration. expo-sqlite rolls back DDL on
    // throw, but on a device that ran a partial migration before crashing
    // (e.g. OOM, app force-quit mid-flight) the rollback may not have
    // restored the schema cleanly; the next launch would then hit
    // "table _new already exists" or — worse — a leftover _old_shop_profile
    // whose FK to the recreated users table is in a dangling state and
    // surfaces only at COMMIT as a generic "FOREIGN KEY constraint failed".
    // Dropping them up-front guarantees a clean working set.
    // ------------------------------------------------------------------
    try {
      await db.execAsync(`
        DROP TABLE IF EXISTS users_new;
        DROP TABLE IF EXISTS relationships_new;
        DROP TABLE IF EXISTS entries_new;
        DROP TABLE IF EXISTS _old_shop_profile;
      `);
    } catch (err) {
      console.error('[mig007:step-0.5] failed at "drop stale rewrite-helper tables":', err);
      throw err;
    }

    // ------------------------------------------------------------------
    // 1. New tables: vaults + vault_members_mirror
    // ------------------------------------------------------------------
    try {
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS vaults (
          id                          TEXT PRIMARY KEY,
          name                        TEXT NOT NULL,
          currency                    TEXT NOT NULL DEFAULT 'AFN',
          created_at                  INTEGER NOT NULL,
          updated_at                  INTEGER NOT NULL,
          archived_at                 INTEGER,
          is_default                  INTEGER NOT NULL DEFAULT 0,
          account_id                  TEXT,
          registered_with_server_at   INTEGER,
          vault_epoch                 INTEGER NOT NULL DEFAULT 0,
          hlc_logical                 INTEGER NOT NULL DEFAULT 0,
          hlc_wall_ms                 INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS vault_members_mirror (
          vault_id    TEXT NOT NULL REFERENCES vaults(id),
          account_id  TEXT NOT NULL,
          role        TEXT NOT NULL CHECK (role IN ('owner','editor','viewer')),
          accepted_at INTEGER,
          revoked_at  INTEGER,
          PRIMARY KEY (vault_id, account_id)
        );
      `);
    } catch (err) {
      console.error(
        '[mig007:step-1] failed at "vaults + vault_members_mirror table creation":',
        err,
      );
      throw err;
    }

    // ------------------------------------------------------------------
    // 2. users: add google_sub + account_id, drop UNIQUE(phone_e164).
    // ------------------------------------------------------------------
    type UserRow = {
      id: string;
      phone_e164: string | null;
      display_name: string;
      is_local_self: number;
      created_at: number;
      updated_at: number;
      archived_at: number | null;
    };
    let userRows: UserRow[];
    try {
      userRows = await db.getAllAsync<UserRow>(
        `SELECT id, phone_e164, display_name, is_local_self, created_at, updated_at, archived_at
         FROM users`,
      );
    } catch (err) {
      console.error('[mig007:step-2a] failed at "SELECT existing users rows":', err);
      throw err;
    }

    try {
      await db.execAsync(`
        CREATE TABLE users_new (
          id            TEXT PRIMARY KEY,
          phone_e164    TEXT,
          display_name  TEXT NOT NULL,
          is_local_self INTEGER NOT NULL DEFAULT 0,
          created_at    INTEGER NOT NULL,
          updated_at    INTEGER NOT NULL,
          archived_at   INTEGER,
          google_sub    TEXT,
          account_id    TEXT
        );
      `);
    } catch (err) {
      console.error('[mig007:step-2b] failed at "CREATE TABLE users_new":', err);
      throw err;
    }
    try {
      for (const u of userRows) {
        await db.runAsync(
          `INSERT INTO users_new
             (id, phone_e164, display_name, is_local_self, created_at, updated_at, archived_at, google_sub, account_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
          u.id,
          u.phone_e164,
          u.display_name,
          u.is_local_self,
          u.created_at,
          u.updated_at,
          u.archived_at,
        );
      }
    } catch (err) {
      console.error('[mig007:step-2c] failed at "INSERT INTO users_new from old users rows":', err);
      throw err;
    }

    try {
      await db.execAsync(`DROP TABLE users;`);
    } catch (err) {
      console.error('[mig007:step-2d] failed at "DROP TABLE users":', err);
      throw err;
    }
    try {
      await db.execAsync(`ALTER TABLE users_new RENAME TO users;`);
    } catch (err) {
      console.error('[mig007:step-2e] failed at "ALTER TABLE users_new RENAME TO users":', err);
      throw err;
    }

    // Re-create the partial index on phone_e164. The global UNIQUE is gone —
    // per-vault uniqueness lives in app code (createPerson/updatePerson).
    try {
      await db.execAsync(`
        CREATE INDEX IF NOT EXISTS idx_users_phone
          ON users(phone_e164) WHERE phone_e164 IS NOT NULL;

        CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub
          ON users(google_sub) WHERE google_sub IS NOT NULL;
      `);
    } catch (err) {
      console.error('[mig007:step-2f] failed at "recreate users indexes":', err);
      throw err;
    }

    // ------------------------------------------------------------------
    // 3. entries + relationships: add nullable vault_id (will be made
    //    NOT NULL after backfill in step 6).
    // ------------------------------------------------------------------
    try {
      if (!(await columnExists(db, "entries", "vault_id"))) {
        await db.execAsync(`ALTER TABLE entries ADD COLUMN vault_id TEXT`);
      }
    } catch (err) {
      console.error('[mig007:step-3a] failed at "ALTER TABLE entries ADD COLUMN vault_id":', err);
      throw err;
    }
    try {
      if (!(await columnExists(db, "relationships", "vault_id"))) {
        await db.execAsync(`ALTER TABLE relationships ADD COLUMN vault_id TEXT`);
      }
    } catch (err) {
      console.error(
        '[mig007:step-3b] failed at "ALTER TABLE relationships ADD COLUMN vault_id":',
        err,
      );
      throw err;
    }

    // ------------------------------------------------------------------
    // 4. shop_profile rebuild: harvest old row, DROP old, create new keyed
    // by vault_id.
    //
    // Crucial: we DROP the old shop_profile (rather than rename to
    // _old_shop_profile and defer the drop) because the v1 shop_profile
    // schema has `user_id NOT NULL REFERENCES users(id)`. With users dropped
    // and re-renamed in step 2, that FK in a renamed _old_shop_profile is
    // in a dangling state until the table is dropped — and on some
    // SQLite builds the deferred FK pass at COMMIT can surface as a generic
    // "FOREIGN KEY constraint failed" with no row info. Harvesting + dropping
    // in one go sidesteps the issue entirely; we no longer need the
    // _old_shop_profile rename at all.
    // ------------------------------------------------------------------
    type OldShopProfileRow = {
      user_id: string;
      shop_name: string;
      owner_name: string | null;
      created_at: number;
      updated_at: number;
    };
    let oldShopProfile: OldShopProfileRow | null = null;
    try {
      if (await tableExists(db, "shop_profile")) {
        oldShopProfile =
          (await db.getFirstAsync<OldShopProfileRow>(
            `SELECT user_id, shop_name, owner_name, created_at, updated_at
             FROM shop_profile WHERE id = 1`,
          )) ?? null;
        await db.execAsync(`DROP TABLE shop_profile;`);
      }
    } catch (err) {
      console.error('[mig007:step-4a] failed at "harvest + drop old shop_profile":', err);
      throw err;
    }

    try {
      await db.execAsync(`
        CREATE TABLE shop_profile (
          vault_id    TEXT PRIMARY KEY REFERENCES vaults(id),
          owner_name  TEXT,
          shop_name   TEXT NOT NULL,
          created_at  INTEGER NOT NULL,
          updated_at  INTEGER NOT NULL
        );
      `);
    } catch (err) {
      console.error('[mig007:step-4b] failed at "CREATE new shop_profile (vault-keyed)":', err);
      throw err;
    }

    // ------------------------------------------------------------------
    // 5. Default vault provisioning + backfill of vault_id everywhere.
    // ------------------------------------------------------------------
    //
    // Mint a default vault iff this install has ledger state (any users
    // row OR an old shop_profile). Brand-new installs skip — onboarding
    // / first sign-in mints later.
    let anyUserRow: { id: string } | null;
    try {
      anyUserRow = await db.getFirstAsync<{ id: string }>(`SELECT id FROM users LIMIT 1`);
    } catch (err) {
      console.error('[mig007:step-5a] failed at "SELECT id FROM users LIMIT 1 (mint check)":', err);
      throw err;
    }
    const shouldMintDefaultVault = anyUserRow !== null || oldShopProfile !== null;

    if (shouldMintDefaultVault) {
      const now = Date.now();
      const defaultVaultId = Crypto.randomUUID();
      const vaultName = oldShopProfile?.shop_name?.trim() || "My ledger";

      try {
        await db.runAsync(
          `INSERT INTO vaults
             (id, name, currency, created_at, updated_at, archived_at,
              is_default, account_id, registered_with_server_at,
              vault_epoch, hlc_logical, hlc_wall_ms)
           VALUES (?, ?, 'AFN', ?, ?, NULL, 1, NULL, NULL, 0, 0, 0)`,
          defaultVaultId,
          vaultName,
          now,
          now,
        );
      } catch (err) {
        console.error('[mig007:step-5b] failed at "INSERT default vault row":', err);
        throw err;
      }

      const spShopName = oldShopProfile?.shop_name?.trim() || vaultName;
      const spOwnerName = oldShopProfile?.owner_name ?? null;
      const spCreatedAt = oldShopProfile?.created_at ?? now;
      const spUpdatedAt = oldShopProfile?.updated_at ?? now;

      try {
        await db.runAsync(
          `INSERT INTO shop_profile
             (vault_id, owner_name, shop_name, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)`,
          defaultVaultId,
          spOwnerName,
          spShopName,
          spCreatedAt,
          spUpdatedAt,
        );
      } catch (err) {
        console.error('[mig007:step-5c] failed at "INSERT shop_profile (vault-keyed)":', err);
        throw err;
      }

      // Backfill vault_id on every existing row across the three tables
      // that gained the column. All existing ledger state belongs to the
      // default vault by definition.
      try {
        await db.runAsync(`UPDATE entries SET vault_id = ? WHERE vault_id IS NULL`, defaultVaultId);
      } catch (err) {
        console.error('[mig007:step-5d] failed at "UPDATE entries SET vault_id":', err);
        throw err;
      }
      try {
        await db.runAsync(
          `UPDATE relationships SET vault_id = ? WHERE vault_id IS NULL`,
          defaultVaultId,
        );
      } catch (err) {
        console.error('[mig007:step-5e] failed at "UPDATE relationships SET vault_id":', err);
        throw err;
      }
      try {
        await db.runAsync(
          `UPDATE event_log SET vault_id = ? WHERE vault_id IS NULL`,
          defaultVaultId,
        );
      } catch (err) {
        console.error('[mig007:step-5f] failed at "UPDATE event_log SET vault_id":', err);
        throw err;
      }
      // Defensive: enforce that NO event_log row escapes this migration with a
      // null vault_id. Without this, a future bug producing an event with
      // vault_id=null would silently land — and Phase 3 forward-sync would
      // reject it for that vault attribution gap. We don't add a CHECK
      // constraint on event_log itself (SQLite can't ALTER existing tables
      // to add CHECKs without a full rewrite, and event_log is large); the
      // post-backfill verification below catches drift at migration time and
      // every append helper is fixed in lib/event-log.ts to stamp the active
      // vault.
      let stragglerRow: { n: number } | null;
      try {
        stragglerRow = await db.getFirstAsync<{ n: number }>(
          `SELECT COUNT(*) AS n FROM event_log WHERE vault_id IS NULL`,
        );
      } catch (err) {
        console.error(
          '[mig007:step-5g] failed at "verify event_log straggler vault_id=NULL count":',
          err,
        );
        throw err;
      }
      if ((stragglerRow?.n ?? 0) > 0) {
        throw new Error(
          `migration 007: ${stragglerRow?.n} event_log rows remain with vault_id IS NULL after backfill`,
        );
      }

      // Stamp app_meta with active + default vault.
      try {
        await setAppMetaInTx(db, "active_vault_id", defaultVaultId);
        await setAppMetaInTx(db, "default_vault_id", defaultVaultId);
      } catch (err) {
        console.error(
          '[mig007:step-5h] failed at "stamp app_meta active_vault_id / default_vault_id":',
          err,
        );
        throw err;
      }
    }

    // step 5i removed: _old_shop_profile no longer exists at this point —
    // step 4a now drops the old shop_profile directly after harvesting its
    // single row, so there is no rename-and-defer phase. Kept as a comment
    // so the step numbering with the inline log labels stays legible.
    // Defensive: tolerate stragglers from a prior installed-but-pre-fix
    // version of the app whose step 4a renamed (rather than dropped).
    try {
      if (await tableExists(db, "_old_shop_profile")) {
        await db.execAsync(`DROP TABLE _old_shop_profile;`);
      }
    } catch (err) {
      console.error('[mig007:step-5i] failed at "DROP TABLE _old_shop_profile":', err);
      throw err;
    }

    // ------------------------------------------------------------------
    // 6. Rewrite entries + relationships to enforce vault_id NOT NULL
    //    with FK to vaults(id).
    // ------------------------------------------------------------------

    // ---- relationships ----
    type RelationshipRow = {
      id: string;
      user_a_id: string;
      user_b_id: string;
      context: string;
      created_at: number;
      updated_at: number;
      archived_at: number | null;
      vault_id: string | null;
    };
    let relRows: RelationshipRow[];
    try {
      relRows = await db.getAllAsync<RelationshipRow>(
        `SELECT id, user_a_id, user_b_id, context, created_at, updated_at, archived_at, vault_id
         FROM relationships`,
      );
    } catch (err) {
      console.error('[mig007:step-6a] failed at "SELECT existing relationships rows":', err);
      throw err;
    }

    try {
      await db.execAsync(`
        CREATE TABLE relationships_new (
          id          TEXT PRIMARY KEY,
          vault_id    TEXT NOT NULL REFERENCES vaults(id),
          user_a_id   TEXT NOT NULL REFERENCES users(id),
          user_b_id   TEXT NOT NULL REFERENCES users(id),
          context     TEXT NOT NULL DEFAULT 'peer' CHECK (context IN ('customer','supplier','peer')),
          created_at  INTEGER NOT NULL,
          updated_at  INTEGER NOT NULL,
          archived_at INTEGER,
          UNIQUE (vault_id, user_a_id, user_b_id, context)
        );
      `);
    } catch (err) {
      console.error('[mig007:step-6b] failed at "CREATE TABLE relationships_new":', err);
      throw err;
    }
    try {
      for (const r of relRows) {
        if (r.vault_id == null) {
          // Defensive: this should be impossible — every row with relationships
          // is from an install that minted a default vault in step 5. Bail loudly
          // rather than silently corrupting via empty string.
          throw new Error(
            `migration 007: relationships row ${r.id} has no vault_id after backfill`,
          );
        }
        await db.runAsync(
          `INSERT INTO relationships_new
             (id, vault_id, user_a_id, user_b_id, context, created_at, updated_at, archived_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          r.id,
          r.vault_id,
          r.user_a_id,
          r.user_b_id,
          r.context,
          r.created_at,
          r.updated_at,
          r.archived_at,
        );
      }
    } catch (err) {
      console.error(
        '[mig007:step-6c] failed at "INSERT INTO relationships_new from old rows":',
        err,
      );
      throw err;
    }
    try {
      await db.execAsync(`DROP TABLE relationships;`);
    } catch (err) {
      console.error('[mig007:step-6d] failed at "DROP TABLE relationships":', err);
      throw err;
    }
    try {
      await db.execAsync(`ALTER TABLE relationships_new RENAME TO relationships;`);
    } catch (err) {
      console.error(
        '[mig007:step-6e] failed at "ALTER TABLE relationships_new RENAME TO relationships":',
        err,
      );
      throw err;
    }

    try {
      await db.execAsync(`
        CREATE INDEX IF NOT EXISTS idx_relationships_a
          ON relationships(user_a_id) WHERE archived_at IS NULL;
      `);
    } catch (err) {
      console.error('[mig007:step-6f] failed at "CREATE INDEX idx_relationships_a":', err);
      throw err;
    }

    // ---- entries ----
    type EntryRow = {
      id: string;
      relationship_id: string;
      type: "debt" | "payment";
      amount_afn: number;
      note: string | null;
      created_at: number;
      updated_at: number;
      deleted_at: number | null;
      proposed_by_user_id: string | null;
      accepted_at: number | null;
      disputed_at: number | null;
      disputed_reason: string | null;
      settled_at: number | null;
      current_event_id: string | null;
      is_deleted: number;
      is_settled: number;
      vault_id: string | null;
    };
    let entryRows: EntryRow[];
    try {
      entryRows = await db.getAllAsync<EntryRow>(
        `SELECT id, relationship_id, type, amount_afn, note,
                created_at, updated_at, deleted_at, proposed_by_user_id,
                accepted_at, disputed_at, disputed_reason, settled_at,
                current_event_id, is_deleted, is_settled, vault_id
         FROM entries`,
      );
    } catch (err) {
      console.error('[mig007:step-7a] failed at "SELECT existing entries rows":', err);
      throw err;
    }

    try {
      await db.execAsync(`
        CREATE TABLE entries_new (
          id                   TEXT PRIMARY KEY,
          vault_id             TEXT NOT NULL REFERENCES vaults(id),
          relationship_id      TEXT NOT NULL REFERENCES relationships(id),
          type                 TEXT NOT NULL CHECK (type IN ('debt','payment')),
          amount_afn           INTEGER NOT NULL,
          note                 TEXT,
          created_at           INTEGER NOT NULL,
          updated_at           INTEGER NOT NULL,
          deleted_at           INTEGER,
          proposed_by_user_id  TEXT REFERENCES users(id),
          accepted_at          INTEGER,
          disputed_at          INTEGER,
          disputed_reason      TEXT,
          settled_at           INTEGER,
          current_event_id     TEXT,
          is_deleted           INTEGER NOT NULL DEFAULT 0,
          is_settled           INTEGER NOT NULL DEFAULT 0
        );
      `);
    } catch (err) {
      console.error('[mig007:step-7b] failed at "CREATE TABLE entries_new":', err);
      throw err;
    }
    try {
      for (const e of entryRows) {
        if (e.vault_id == null) {
          throw new Error(`migration 007: entries row ${e.id} has no vault_id after backfill`);
        }
        await db.runAsync(
          `INSERT INTO entries_new
             (id, vault_id, relationship_id, type, amount_afn, note,
              created_at, updated_at, deleted_at, proposed_by_user_id,
              accepted_at, disputed_at, disputed_reason, settled_at,
              current_event_id, is_deleted, is_settled)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          e.id,
          e.vault_id,
          e.relationship_id,
          e.type,
          e.amount_afn,
          e.note,
          e.created_at,
          e.updated_at,
          e.deleted_at,
          e.proposed_by_user_id,
          e.accepted_at,
          e.disputed_at,
          e.disputed_reason,
          e.settled_at,
          e.current_event_id,
          e.is_deleted,
          e.is_settled,
        );
      }
    } catch (err) {
      console.error('[mig007:step-7c] failed at "INSERT INTO entries_new from old rows":', err);
      throw err;
    }
    try {
      await db.execAsync(`DROP TABLE entries;`);
    } catch (err) {
      console.error('[mig007:step-7d] failed at "DROP TABLE entries":', err);
      throw err;
    }
    try {
      await db.execAsync(`ALTER TABLE entries_new RENAME TO entries;`);
    } catch (err) {
      console.error('[mig007:step-7e] failed at "ALTER TABLE entries_new RENAME TO entries":', err);
      throw err;
    }

    try {
      await db.execAsync(`
        CREATE INDEX IF NOT EXISTS idx_entries_relationship
          ON entries(relationship_id) WHERE deleted_at IS NULL;
      `);
    } catch (err) {
      console.error('[mig007:step-7f] failed at "CREATE INDEX idx_entries_relationship":', err);
      throw err;
    }

    // ------------------------------------------------------------------
    // 8. Phase 2 vault-scoped indexes.
    // ------------------------------------------------------------------
    try {
      await db.execAsync(`
        CREATE INDEX IF NOT EXISTS idx_entries_vault_created
          ON entries(vault_id, created_at DESC) WHERE deleted_at IS NULL;

        CREATE INDEX IF NOT EXISTS idx_relationships_vault
          ON relationships(vault_id, archived_at) WHERE archived_at IS NULL;

        CREATE INDEX IF NOT EXISTS idx_vaults_active
          ON vaults(archived_at) WHERE archived_at IS NULL;
      `);
    } catch (err) {
      console.error('[mig007:step-8] failed at "Phase 2 vault-scoped indexes":', err);
      throw err;
    }

    // Step 8.5: Pre-commit FK integrity check.
    //
    // Migration 007 runs with PRAGMA defer_foreign_keys = ON, which postpones
    // every FK constraint to COMMIT. If any of the table rewrites in steps 2,
    // 6, 7 (or the backfill in step 5) left a row with an FK pointing at a
    // non-existent parent, the violation surfaces only at the implicit COMMIT
    // at the end of `withTransactionAsync` — outside the try/catch blocks
    // above, so we'd just see a bare "FOREIGN KEY constraint failed" against
    // execAsync with no row info.
    //
    // PRAGMA foreign_key_check returns one row per violation: (table, rowid,
    // parent, fkid). Running it BEFORE the schema_migrations INSERT means a
    // violation throws explicitly here with the actionable table/rowid, and
    // the tx rolls back cleanly. On a healthy migration this is a single
    // O(rows) scan over the (mostly empty) child tables.
    try {
      const fkViolations = await db.getAllAsync<{
        table: string;
        rowid: number | null;
        parent: string;
        fkid: number;
      }>(`PRAGMA foreign_key_check;`);
      if (fkViolations.length > 0) {
        console.error(
          "[mig007:step-8.5] foreign_key_check found violations:",
          JSON.stringify(fkViolations),
        );
        throw new Error(
          `migration 007: foreign_key_check found ${fkViolations.length} violation(s): ${JSON.stringify(fkViolations)}`,
        );
      }
    } catch (err) {
      console.error('[mig007:step-8.5] failed at "PRAGMA foreign_key_check":', err);
      throw err;
    }

    try {
      await db.runAsync(
        `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
        MIGRATION_007,
        Date.now(),
      );
    } catch (err) {
      console.error('[mig007:step-9] failed at "INSERT INTO schema_migrations":', err);
      throw err;
    }
  });
}

// Migration 008: per-vault sync cursor + projection conflict ledger (Phase 3).
//
// Two new tables, both pure additions — no rewrites of event_log, entries,
// relationships, users, shop_profile, or vaults. Phase 1's event_log already
// has target_id from day one, no CHECK on event_type (validated in app code
// via isKnownEventType), and no supersedes_event_id column (per-field LWW by
// HLC handles ordering at apply time). Phase 3 does not need to touch
// event_log.
//
//   sync_state
//     One row per vault. Tracks the high-water mark of server_seq pulled from
//     the backend (last_pulled_server_seq), plus loose observability fields
//     (last_pull_at, last_push_at, last_error, last_error_at). The cursor is
//     advanced exclusively by lib/sync/pull.ts after applying a batch.
//     ON DELETE CASCADE off vaults(id): if a vault is hard-deleted locally
//     (only happens in dev reset today), its sync cursor goes with it.
//
//   projection_conflicts
//     Append-only diagnostic log of cases where push surfaced a server-side
//     rejection. detail_json is opaque to the schema; the sync worker logs
//     { kind, event_id, reason, detail } and similar shapes per kind.
//     resolved_at is nullable + currently unused — a Phase 4 admin UI may
//     stamp it when a human acknowledges the conflict; until then every row
//     is "open".
async function runMigration008(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    // Defensive: defer FK checks to COMMIT. CREATE TABLE statements with
    // REFERENCES don't normally trigger row-level checks, but a few SQLite
    // builds surface generic FK errors at COMMIT when a child table is
    // created whose parent was rewritten in the immediately-preceding
    // transaction (mig 007). Setting this here costs nothing on a healthy
    // run and keeps clean-DB boots from hitting "FOREIGN KEY constraint
    // failed" on the implicit COMMIT.
    await db.execAsync(`PRAGMA defer_foreign_keys = ON;`);
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS sync_state (
        vault_id                TEXT PRIMARY KEY REFERENCES vaults(id) ON DELETE CASCADE,
        last_pulled_server_seq  INTEGER NOT NULL DEFAULT 0,
        last_pull_at            INTEGER,
        last_push_at            INTEGER,
        last_error              TEXT,
        last_error_at           INTEGER,
        updated_at              INTEGER
      );

      CREATE TABLE IF NOT EXISTS projection_conflicts (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        kind         TEXT NOT NULL,
        vault_id     TEXT,
        detail_json  TEXT NOT NULL CHECK (json_valid(detail_json)),
        created_at   INTEGER NOT NULL,
        resolved_at  INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_projection_conflicts_open
        ON projection_conflicts(created_at DESC)
        WHERE resolved_at IS NULL;

      CREATE INDEX IF NOT EXISTS idx_projection_conflicts_vault
        ON projection_conflicts(vault_id, created_at DESC)
        WHERE vault_id IS NOT NULL;
    `);

    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_008,
      Date.now(),
    );
  });
}

// Migration 009: Phase 4 — pending_invitations cache, vault_settings table,
// and field_hlcs sidecar columns on entries / users / shop_profile.
//
// pending_invitations: cache of GET /v1/vaults/invites/pending so the
// invite-list screen + ProfileSettingsSheet-side badges render
// without a network roundtrip. The scheduler refreshes this opportunistically;
// the server remains the source of truth at accept-time.
//
// vault_settings: per-(vault_id, key) settings with per-key LWW HLC. Phase 4
// introduces vault_setting_set events carrying arbitrary (key, value) pairs
// scoped to a vault. Stored separately from app_meta because (a) app_meta is
// install-scoped while vault settings are vault-scoped and must sync across
// devices of every member, (b) per-key HLC lets the applier reject stale
// incoming events without an event_log join.
//
// field_hlcs: JSON sidecar column on mutable-field entities. The applier
// reads this column, compares each incoming field's event HLC against the
// stored field HLC via compareHLC, and only applies fields whose event is
// strictly greater. The same JSON is then re-written in the same UPDATE.
// NULL means "never written" → treated as FIELD_HLC_INIT by readers. No
// row-level backfill written: parseFieldHLCs(null) === {} which readFieldHLC
// resolves to the floor, so the first real amend on any backfilled row will
// always be applied.
async function runMigration009(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    // Defensive: defer FK checks to COMMIT (same rationale as mig 008).
    await db.execAsync(`PRAGMA defer_foreign_keys = ON;`);
    // pending_invitations cache.
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS pending_invitations (
        token             TEXT PRIMARY KEY,
        vault_id          TEXT NOT NULL,
        vault_name        TEXT NOT NULL,
        invited_by_email  TEXT,
        invited_by_name   TEXT,
        role              TEXT NOT NULL CHECK (role IN ('owner','editor','viewer')),
        invite_email      TEXT NOT NULL,
        invited_at        INTEGER NOT NULL,
        expires_at        INTEGER NOT NULL,
        surfaced_at       INTEGER,
        declined_at       INTEGER,
        accepted_at       INTEGER,
        revoked_at        INTEGER,
        fetched_at        INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_pending_invitations_active
        ON pending_invitations (expires_at)
        WHERE declined_at IS NULL AND accepted_at IS NULL AND revoked_at IS NULL;
    `);

    // vault_settings: per-key LWW HLC.
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS vault_settings (
        vault_id    TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
        key         TEXT NOT NULL,
        value       TEXT NOT NULL,
        hlc_pms     INTEGER NOT NULL,
        hlc_l       INTEGER NOT NULL,
        hlc_did     TEXT NOT NULL,
        updated_at  INTEGER NOT NULL,
        PRIMARY KEY (vault_id, key)
      );

      CREATE INDEX IF NOT EXISTS idx_vault_settings_vault
        ON vault_settings (vault_id);
    `);

    // field_hlcs sidecar columns. Each is nullable; parseFieldHLCs(null)
    // returns {} which readFieldHLC resolves to FIELD_HLC_INIT — strictly
    // less than every real HLC, so the first real amend always lands.
    if (!(await columnExists(db, "entries", "field_hlcs"))) {
      await db.execAsync(`
        ALTER TABLE entries ADD COLUMN field_hlcs TEXT
          CHECK (field_hlcs IS NULL OR json_valid(field_hlcs))
      `);
    }
    if (!(await columnExists(db, "shop_profile", "field_hlcs"))) {
      await db.execAsync(`
        ALTER TABLE shop_profile ADD COLUMN field_hlcs TEXT
          CHECK (field_hlcs IS NULL OR json_valid(field_hlcs))
      `);
    }
    if (!(await columnExists(db, "users", "field_hlcs"))) {
      await db.execAsync(`
        ALTER TABLE users ADD COLUMN field_hlcs TEXT
          CHECK (field_hlcs IS NULL OR json_valid(field_hlcs))
      `);
    }

    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_009,
      Date.now(),
    );
  });
}

// Migration 010: composite event_log index for high-churn vault membership
// lookups (Phase 4.1 caveat closure).
//
// The Phase 4 baseline idx_event_log_target (target_id, hlc...) is sufficient
// at expected scale, but per-field LWW lookups that scan event_log filtered by
// (vault_id, event_type, target_id) — most prominently the entry_amended /
// shop_profile_updated appliers and the vault_member_* projection paths added
// in Phase 4.1 — degrade to a target_id index scan + filter as vault
// membership churn accumulates. This composite covers (vault_id, event_type,
// target_id) for the equality predicate and orders the trailing HLC tuple so
// the planner can satisfy ORDER BY (hlc_physical_ms, hlc_logical,
// hlc_device_id) DESC from the index alone — no sort step, no row visits for
// the LWW pick.
//
// ENG #12: HLC columns are indexed DESC. SQLite's query planner can walk
// an index in either direction for a single-column ORDER BY but only
// matches multi-column DESC orderings against indexes whose column
// directions match. The LWW queries we serve are uniformly ORDER BY
// hlc_physical_ms DESC, hlc_logical DESC, hlc_device_id DESC — so the
// index columns are declared DESC to let the planner skip the sort step
// entirely. Equality columns (vault_id, event_type, target_id) ignore
// direction so we leave them implicit (ASC).
//
// Partial WHERE rejected_at IS NULL: rejected events are never the LWW
// winner, so excluding them keeps the index small on installs that
// accumulate permission-rejected pulls.
//
// Purely additive — no behavior change. Re-running migration 010 is a no-op
// via CREATE INDEX IF NOT EXISTS; the schema_migrations row guard makes the
// run-once dispatch in initDb() short-circuit on the second launch.
async function runMigration010(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`
      CREATE INDEX IF NOT EXISTS idx_event_log_vault_type_target
        ON event_log(
          vault_id,
          event_type,
          target_id,
          hlc_physical_ms DESC,
          hlc_logical DESC,
          hlc_device_id DESC
        )
        WHERE rejected_at IS NULL;
    `);

    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_010,
      Date.now(),
    );
  });
}

// Migration 011: Phase 5 mesh credentials.
//
// Introduces two tables required for peer-to-peer mesh sync over WebRTC:
//
//   vault_credentials — Cache of server-signed Vault Membership Credentials
//     (VMCs) for this device. A VMC is a compact Ed25519-signed token that
//     proves "device D, owned by account A, has role R in vault V at epoch E,
//     valid until T". Two phones meeting in the same shop complete a mesh
//     handshake offline by exchanging and verifying each other's VMCs
//     against the pinned server pubkey (see app_meta keys above).
//     Refreshed via POST /v1/vaults/:vault_id/credential and on /v1/check-in
//     piggy-back (vmc_renewals). 60-day lifetime; expiry triggers refresh
//     on the next online check-in.
//
//   revocation_list — Tombstones for VMCs the server has revoked (device
//     unlinked, member revoked, role downgraded). Populated from
//     /v1/check-in response (revocations[]). Consulted during mesh handshake;
//     a peer presenting a revoked VMC is rejected. Sticky: rows are never
//     deleted, only added.
//
// The current vault_epoch is stored on vaults(vault_epoch) (mig 007). A VMC
// whose vault_epoch < vaults.vault_epoch is treated as stale by the
// handshake and forces a refresh.
//
// Purely additive — no rewrites, no backfill. Safe on fresh installs and
// upgraders alike; mesh stays dormant until shop_mode_enabled is flipped on.
async function runMigration011(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    // Defensive: defer FK checks to COMMIT (same rationale as mig 008).
    // vault_credentials / revocation_list have no FKs, but the PRAGMA is
    // a per-tx setting that resets at COMMIT, so setting it costs nothing
    // and keeps the migration set uniform.
    await db.execAsync(`PRAGMA defer_foreign_keys = ON;`);
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS vault_credentials (
        vault_id      TEXT NOT NULL,
        account_id    TEXT NOT NULL,
        device_id     TEXT NOT NULL,
        device_pubkey TEXT NOT NULL,
        vmc_blob      TEXT NOT NULL,
        issued_at     INTEGER NOT NULL,
        expires_at    INTEGER NOT NULL,
        vault_epoch   INTEGER NOT NULL,
        PRIMARY KEY (vault_id, device_id)
      );

      CREATE INDEX IF NOT EXISTS idx_vc_account
        ON vault_credentials(account_id);

      CREATE INDEX IF NOT EXISTS idx_vc_expiry
        ON vault_credentials(expires_at);

      CREATE TABLE IF NOT EXISTS revocation_list (
        vault_id   TEXT NOT NULL,
        device_id  TEXT NOT NULL,
        revoked_at INTEGER NOT NULL,
        PRIMARY KEY (vault_id, device_id)
      );

      CREATE INDEX IF NOT EXISTS idx_rl_revoked
        ON revocation_list(revoked_at);
    `);

    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_011,
      Date.now(),
    );
  });
}

// Migration 012: Phase 7 local-CA mesh trust anchor.
//
// The vault owner's device key (Ed25519, generated in Phase 5 for mesh
// handshake) doubles as the mesh trust anchor for this vault. Peers
// verify VMCs against this column instead of the pinned server pubkey
// when the column is non-NULL.
//
// Back-compat: NULL means "server-anchored" — the Phase 5 verification
// path against app_meta.mesh_server_pubkey_primary still applies. Phase
// 7 vault creation (vault/new.tsx + onboarding/profile.tsx) stamps the
// creator's device pubkey unconditionally, so vaults minted from this
// migration forward are always local-anchored even if the user is
// signed in. Pre-existing vaults keep NULL — they remain server-
// anchored until the owner runs a one-shot "claim" path (deferred,
// see backlog).
//
// Storage: base64-encoded 32-byte Ed25519 pubkey (44 chars). Same
// encoding used by app_meta.mesh_server_pubkey_primary and
// vault_credentials.device_pubkey so existing decoders in vmc.ts and
// device-key.ts apply unchanged.
async function runMigration012(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`PRAGMA defer_foreign_keys = ON;`);
    // ALTER TABLE ... ADD COLUMN is purely additive; existing rows get
    // NULL (= server-anchored, back-compat).
    if (!(await columnExists(db, "vaults", "vault_trust_anchor_pubkey"))) {
      await db.execAsync(`ALTER TABLE vaults ADD COLUMN vault_trust_anchor_pubkey TEXT;`);
    }
    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_012,
      Date.now(),
    );
  });
}

// Migration 013: Phase 8 D-ROLE-ENFORCEMENT-MOBILE — event signing + revocation lift.
//
// Closes SECURITY #2/#3 in the offline-member-management threat model.
// Before this migration, ledger events on the mesh wire were unsigned —
// any verified peer (editor or viewer) could forge a vault_member_*
// event with actor_account_id set to the OWNER and the role-gate would
// accept it on the basis of the claimed string alone. This is now
// closed by:
//
//   1. Each event in event_log carries a 64-byte Ed25519 signature
//      (event_sig_b64, NULLABLE only for pre-013 backfilled rows; new
//      writes always populate it). The signing key is the local
//      device's mesh Ed25519 privkey (lib/mesh/device-key.ts), the same
//      key that mints VMCs in local-CA mode.
//
//   2. The signature covers a canonical encoding of the envelope +
//      payload (see lib/event-sig.ts canonicalizeEvent). Signer device
//      identity is bound via the event's device_id; the verifier looks
//      up vault_credentials by (vault_id, device_id) to retrieve the
//      authenticated device_pubkey and then verifies the signature
//      AND extracts the authenticated account_id + role for the role-
//      gate. The wire `actor_account_id` is treated as informational.
//
//   3. revocation_list gets a `lifted_at` column. When a previously-
//      removed account is re-paired and applyVaultMemberAdded sees a
//      fresh vault_member_added with newer HLC than the removal, the
//      applier sets lifted_at = appended_at so the mesh handshake
//      revocation check (lib/trust/revocation.ts isRevoked) treats the
//      row as inactive.
//      This closes ENG #8 — "removed-then-re-added device is
//      permanently rejected at mesh handshake."
//
// Pure ADD-COLUMN migration. event_sig_b64 stays NULL on every existing
// row (pre-013 events were authored locally with no signing scheme); the
// verifier accepts NULL for local-origin replay and remote-origin events
// whose envelope predates the schema version. New events authored after
// this migration always carry a signature.
async function runMigration013(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`PRAGMA defer_foreign_keys = ON;`);
    if (!(await columnExists(db, "event_log", "event_sig_b64"))) {
      await db.execAsync(`ALTER TABLE event_log ADD COLUMN event_sig_b64 TEXT;`);
    }
    if (!(await columnExists(db, "event_log", "signer_device_pubkey"))) {
      // Snapshot of the signing pubkey at event-creation time. Bound here
      // (and not just looked up from vault_credentials) so an event that
      // outlives the credential row (e.g. cache eviction) can still be
      // re-verified during a replay test. NULL for pre-013 rows.
      await db.execAsync(`ALTER TABLE event_log ADD COLUMN signer_device_pubkey TEXT;`);
    }
    if (!(await columnExists(db, "revocation_list", "lifted_at"))) {
      // ENG #8: when a removed device is re-paired, applyVaultMemberAdded
      // stamps this column so isRevoked() ignores the row. Sticky write
      // path: a later revocation OVERWRITES lifted_at back to NULL via
      // the applier in vault_members.ts.
      await db.execAsync(`ALTER TABLE revocation_list ADD COLUMN lifted_at INTEGER;`);
    }
    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_013,
      Date.now(),
    );
  });
}

// ---------------------------------------------------------------------------
// Migration 014 — INGEST / APPLY SPLIT
// ---------------------------------------------------------------------------
//
// THE BUG (Mythos round-2 audit):
//
// Events refused by role-gate are durably logged today (projection/
// index.ts:265-322 — INSERT OR IGNORE runs BEFORE the role-gate check at
// line 314). But:
//   1. They are never retried — the next sweep never runs because there
//      is no sweep.
//   2. The summary's `WHERE rejected_at IS NULL` filter at
//      anti-entropy.ts:1132 doesn't exclude them, so the head advances
//      past them on the next round.
//   3. Peers never re-send them — their (fetchNextBatch) floor is now
//      past the refused event's HLC.
//
// Net effect on a multi-phone ledger: a refused event is in the LOG
// but missing from the PROJECTION, and no peer in the mesh will ever
// re-deliver it. For a "your entries never disappear" product, this is
// the most important bug in the system. Same pathology, narrowly
// scoped: when a later event from the same device DOES apply, every
// previously-refused event from that device below its HLC drops into
// a permanent hole.
//
// THE FIX (Mythos round-3 design, two criticals folded in):
//
// Make ingest and apply EXPLICITLY separate states via four columns:
//
//   ingested_at: "durably received + (for remote) signature-verified"
//   applied_at:  "applied to projections successfully"
//   quarantine_reason: NULL or a QuarantineReason — apply was skipped
//                     for a curable reason; the sweep retries it on
//                     credential / prereq / role-change events.
//   tombstone_reason: NULL or a TombstoneReason — apply will NEVER
//                     happen; row stays for summary advancement and
//                     audit, but is never relayed or retried.
//
// RELAY FILTER (Mythos Critical 1 — the "gap-below-head" hole one hop
// out): the send filter is per-DEVICE-stream all-or-nothing, never
// per-event withholding. tombstone is per-event but cryptographically
// certain. unknown_actor is per-event but hole-free because the gate
// is "credential exists or not" — when it's absent, EVERY row from
// that device is unknown_actor, so the stream withhold is total. When
// the credential arrives, the sweep reclassifies the whole stream
// atomically. Other quarantine reasons (missing_prereq /
// role_insufficient / applier_throw) come from credentialed devices,
// are fully authenticated, and DO relay — a downstream peer might
// apply what we can't.
//
// rejected_at NOT REPURPOSED (Mythos Critical 2): server-authoritative
// rejection from push.ts:184 happens AFTER local apply. Folding it
// into tombstone_reason would crash the push path on the first server
// rejection because applied_at + tombstone_reason violates the
// state-machine. rejected_at stays orthogonal; the mesh relay filter
// excludes it independently. server_rejected is NOT a TombstoneReason.
//
// POLICY (written down so a future reader knows it was a choice):
//
//   - Upward healing only. A quarantined event applies when its
//     prereq lands.
//   - NO downward re-evaluation. A later-arriving role-change that
//     retroactively invalidates an already-applied event leaves the
//     projection as-is. Full retroactive enforcement requires
//     projection rebuilds; deferred.
//   - server-rejection-after-applied: rejected_at gets set on a row
//     whose projection effects are already live. Same downward
//     problem, same deferral.
//
// BACKFILL STRATEGY:
//
//   - Critical 2: rejected_at IS NOT NULL → applied_at = appended_at.
//     They WERE applied; we just relabel ingest and trust the
//     orthogonal rejected_at column to gate relay.
//   - Role-gate-refused under the old code → quarantine(role_insufficient).
//     Identified via projection_conflicts where kind =
//     'event_rejected_by_local_role_gate' (NOT the other kind which is
//     server-rejection mirror), with event_id extracted from
//     detail_json (no event_id column on that table).
//   - Everything else → applied_at = appended_at.
//   - The migration's classification can be ROUGHLY right because the
//     one-time re-apply pass at runFullReapplyAfterMigration (queued
//     for commit 6 in this PR series) runs applyAlreadyIngestedEvent
//     over every non-tombstoned row, oldest-HLC first. Idempotent
//     appliers cure any misclassification. Errors biased toward
//     "applied" here are corrected; errors biased toward "quarantined"
//     are also corrected (sweep applies them on the first pass).
//
// SCHEMA EVOLUTION:
//
//   - Enum membership is enforced in TRIGGERS, not column-level CHECKs.
//     CHECKs added via ALTER TABLE are frozen and require a 12-step
//     table rebuild to extend. Triggers can be dropped and recreated
//     in a one-line migration when a new reason (e.g. 'revocation_pending')
//     is added later.
//   - Triggers are CREATED LAST, after the backfill UPDATEs. Per-row
//     trigger overhead during the 5-statement backfill would be wasted
//     and a broken backfill is caught wholesale by aborting the txn.
async function runMigration014(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    // ---- 1. new columns (no column-level CHECKs) ----
    if (!(await columnExists(db, "event_log", "ingested_at"))) {
      await db.execAsync(`ALTER TABLE event_log ADD COLUMN ingested_at INTEGER;`);
    }
    if (!(await columnExists(db, "event_log", "applied_at"))) {
      await db.execAsync(`ALTER TABLE event_log ADD COLUMN applied_at INTEGER;`);
    }
    if (!(await columnExists(db, "event_log", "quarantine_reason"))) {
      await db.execAsync(`ALTER TABLE event_log ADD COLUMN quarantine_reason TEXT;`);
    }
    if (!(await columnExists(db, "event_log", "tombstone_reason"))) {
      await db.execAsync(`ALTER TABLE event_log ADD COLUMN tombstone_reason TEXT;`);
    }

    // ---- 2a. backfill — server-rejected rows are applied. ----
    await db.runAsync(`
      UPDATE event_log
         SET ingested_at = appended_at,
             applied_at  = appended_at
       WHERE rejected_at IS NOT NULL
         AND ingested_at IS NULL
    `);

    // ---- 2b. backfill — role-gate refused rows. ----
    //
    // Filter projection_conflicts on the correct kind discriminator;
    // event_id is INSIDE detail_json (no column on projection_conflicts).
    await db.runAsync(`
      UPDATE event_log
         SET ingested_at = appended_at,
             quarantine_reason = 'role_insufficient'
       WHERE event_id IN (
         SELECT json_extract(detail_json, '$.event_id')
           FROM projection_conflicts
          WHERE kind = 'event_rejected_by_local_role_gate'
       )
         AND ingested_at IS NULL
    `);

    // ---- 2c. backfill — everything else applied. ----
    await db.runAsync(`
      UPDATE event_log
         SET ingested_at = appended_at,
             applied_at  = appended_at
       WHERE ingested_at IS NULL
    `);

    // ---- 3. indexes ----
    //
    // Partial index for the sweep. The sweep's WHERE clause matches
    // this predicate exactly, so the planner picks it up.
    await db.execAsync(`
      CREATE INDEX IF NOT EXISTS idx_event_log_quarantine
        ON event_log(vault_id, hlc_physical_ms, hlc_logical, hlc_device_id)
        WHERE applied_at IS NULL AND tombstone_reason IS NULL;
    `);
    // Full index (NOT predicated) for computeSummary's
    // GROUP BY device_id pattern. We don't predicate on ingested_at
    // IS NOT NULL because the trigger makes that an invariant; a
    // predicated index forces every consumer to repeat the predicate
    // in their WHERE clause for the planner to use it.
    await db.execAsync(`
      CREATE INDEX IF NOT EXISTS idx_event_log_by_device_hlc
        ON event_log(vault_id, device_id, hlc_physical_ms, hlc_logical);
    `);

    // ---- 4. state-machine triggers (CREATED LAST) ----
    //
    // Enforced on BOTH insert and update:
    //   - ingested_at must be set (NOT NULL invariant — SQLite can't
    //     ADD NOT NULL via ALTER, so trigger-enforced).
    //   - applied_at + tombstone_reason mutually exclusive.
    //   - applied_at + quarantine_reason mutually exclusive.
    //   - tombstone_reason + quarantine_reason mutually exclusive.
    //   - quarantine_reason if non-NULL must be a known enum value.
    //   - tombstone_reason if non-NULL must be a known enum value.
    //
    // Future enum additions: DROP TRIGGER + CREATE TRIGGER in a
    // one-line migration. No table rebuild.
    await db.execAsync(`
      CREATE TRIGGER IF NOT EXISTS event_log_state_machine_insert
      BEFORE INSERT ON event_log
      WHEN
        (NEW.ingested_at IS NULL) OR
        (NEW.applied_at IS NOT NULL AND NEW.tombstone_reason IS NOT NULL) OR
        (NEW.applied_at IS NOT NULL AND NEW.quarantine_reason IS NOT NULL) OR
        (NEW.tombstone_reason IS NOT NULL AND NEW.quarantine_reason IS NOT NULL) OR
        (NEW.quarantine_reason IS NOT NULL AND NEW.quarantine_reason NOT IN
           ('unknown_actor', 'missing_prereq', 'role_insufficient', 'applier_throw')) OR
        (NEW.tombstone_reason IS NOT NULL AND NEW.tombstone_reason NOT IN
           ('bad_signature', 'unsigned_event', 'schema_invalid'))
      BEGIN
        SELECT RAISE(ABORT, 'event_log state machine violation on insert');
      END;
    `);
    await db.execAsync(`
      CREATE TRIGGER IF NOT EXISTS event_log_state_machine_update
      BEFORE UPDATE ON event_log
      WHEN
        (NEW.ingested_at IS NULL) OR
        (NEW.applied_at IS NOT NULL AND NEW.tombstone_reason IS NOT NULL) OR
        (NEW.applied_at IS NOT NULL AND NEW.quarantine_reason IS NOT NULL) OR
        (NEW.tombstone_reason IS NOT NULL AND NEW.quarantine_reason IS NOT NULL) OR
        (NEW.quarantine_reason IS NOT NULL AND NEW.quarantine_reason NOT IN
           ('unknown_actor', 'missing_prereq', 'role_insufficient', 'applier_throw')) OR
        (NEW.tombstone_reason IS NOT NULL AND NEW.tombstone_reason NOT IN
           ('bad_signature', 'unsigned_event', 'schema_invalid'))
      BEGIN
        SELECT RAISE(ABORT, 'event_log state machine violation on update');
      END;
    `);

    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_014,
      Date.now(),
    );
  });

  // ---- 5. One-time full re-apply (Mythos round-3 commit 6). ----
  //
  // After migration commits, schedule a sweep for every vault that has
  // at least one quarantined row from the backfill. The sweep runs
  // 100ms later, picks up the quarantine_reason='role_insufficient'
  // rows that the backfill marked, and re-runs them through
  // applyAlreadyIngestedEvent. Rows whose role gate now permits them
  // (e.g. role was elevated since the original refusal) transition to
  // applied_at; rows that still fail update their reason; rows that
  // fail with a permanent reason tombstone.
  //
  // Why this is safe even though it runs AFTER schema_migrations
  // INSERT: scheduleSweep uses a timer; the migration function
  // returns synchronously, so the caller's next migration (or app
  // start) proceeds without blocking on the sweep. The sweep takes
  // the sweep mutex which is also held by applyIncomingBatch — so
  // even if a mesh round fires before the sweep finishes, they
  // serialize correctly.
  //
  // The "every non-tombstoned row" version Mythos originally proposed
  // is also safe but unnecessary: under the old code, applier throws
  // rolled back the INSERT atomically (projection/index.ts:197 wraps
  // INSERT + role-gate + applier in one withTransactionAsync), so
  // there are no orphan rows where the projection is missing despite
  // applied_at being set. The backfill in steps 2a-2c is complete
  // modulo what scheduleSweep cures.
  try {
    const quarantinedVaults = await db.getAllAsync<{ vault_id: string }>(
      `SELECT DISTINCT vault_id
         FROM event_log
        WHERE quarantine_reason IS NOT NULL
          AND vault_id IS NOT NULL`,
    );
    if (quarantinedVaults.length > 0) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { scheduleSweep } = require("./projection/sweep") as {
        scheduleSweep: (vaultId: string) => void;
      };
      for (const v of quarantinedVaults) {
        scheduleSweep(v.vault_id);
      }
      console.log(
        `[migration 014] scheduled re-apply sweep for ${quarantinedVaults.length} vault(s) with quarantined rows`,
      );
    }
  } catch (err) {
    // Best-effort: if sweep scheduling fails the runtime sweep will
    // pick these up on the first mesh round after install.
    console.warn("[migration 014] post-migration re-apply schedule failed", err);
  }
}

// ---------------------------------------------------------------------------
// Migration 015 — vault_members_mirror.display_name (Mythos Issue 1)
// ---------------------------------------------------------------------------
//
// The Members tab showed the role label ("Owner"/"Editor") instead of a
// name because there was NOWHERE for a peer's display name to live:
// vault_members_mirror had only (vault_id, account_id, role, accepted_at,
// revoked_at), and the users LEFT JOIN only resolves for the Google-
// signed-in local-self. The QR carries issuer_display_name but it was
// thrown away at pair-scan time.
//
// This column lets pair-scan persist the owner's name, vault/new persist
// the owner's own name, and a future vault_member_added event payload
// carry the joiner's name. Purely additive; nullable; no backfill needed
// (existing rows just render via the old users-join / self-name fallback
// until the next pair refreshes them).
async function runMigration015(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    if (!(await columnExists(db, "vault_members_mirror", "display_name"))) {
      await db.execAsync(`ALTER TABLE vault_members_mirror ADD COLUMN display_name TEXT;`);
    }
    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_015,
      Date.now(),
    );
  });
}

// ---------------------------------------------------------------------------
// Migration 016 — mem_samples (Mythos crash-diagnosis instrumentation)
// ---------------------------------------------------------------------------
//
// A capped ring of per-minute memory/storage snapshots taken while shop
// mode is on. The Diagnostics screen renders the last ~15 rows as plain
// text the user can screenshot — so we get the native-vs-dalvik PSS slope
// over a crash window with NO adb. The mem-probe writer caps the table to
// 240 rows (~4 hours at 60s cadence).
async function runMigration016(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS mem_samples (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        at              INTEGER NOT NULL,
        native_pss_kb   INTEGER,
        dalvik_pss_kb   INTEGER,
        native_alloc_kb INTEGER,
        js_heap_kb      INTEGER,
        avail_mb        INTEGER,
        storage_free_mb INTEGER
      );
    `);
    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_016,
      Date.now(),
    );
  });
}

// ---------------------------------------------------------------------------
// Migration 017 — crash_outbox (Mythos crash-reporter)
// ---------------------------------------------------------------------------
//
// A durable SQLite outbox for crash/diagnostic items. The reporter queues
// here (so a crash that kills the process doesn't lose the report — the row
// is already committed), and the next check-in flushes a batch to the
// backend /v1/crash-reports endpoint, marking rows flushed_at on success.
//
// kind taxonomy matches the backend's CHECK constraint:
//   boot | mesh | sync | exit | memsample | js | native
//
// rss_kb / aux_kb carry numeric telemetry for exit + memsample rows
// (rss-at-death / pss, or native_pss / dalvik_pss). NULL for error rows.
async function runMigration017(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS crash_outbox (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        kind        TEXT NOT NULL,
        stage       TEXT,
        name        TEXT,
        message     TEXT NOT NULL DEFAULT '',
        rss_kb      INTEGER,
        aux_kb      INTEGER,
        app_version TEXT NOT NULL DEFAULT 'unknown',
        created_at  INTEGER NOT NULL,
        flushed_at  INTEGER
      );
    `);
    await db.execAsync(`
      CREATE INDEX IF NOT EXISTS idx_crash_outbox_unflushed
        ON crash_outbox(id) WHERE flushed_at IS NULL;
    `);
    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_017,
      Date.now(),
    );
  });
}

// Migration 018 — Sync v2 M1 (docs/sync-v2-architecture.md §5): per-author
// sequence numbers on the event log.
//
// `author_seq` is TRANSFER BOOKKEEPING, not authored content: it is NOT part
// of the signed envelope (see lib/event-sig.ts SIGNED_FIELDS) and never
// affects projection/merge order — HLC remains the merge order. It exists so
// replicas can describe their state of knowledge as a per-device version
// vector ({device_id → highest contiguous seq held}) and exchange exactly
// the missing events, resumably, over any transport.
//
// Backfill: every existing row gets a seq per (vault, device) in HLC order.
// This is deterministic — each device's HLC is strictly monotonic, so any
// replica holding the same prefix of a device's events computes identical
// numbers for them. The per-(vault,device) watermark of backfilled seqs is
// recorded in app_meta (JSON map) because backfilled numbers for OTHER
// devices' events are inferences, not author assignments — the LAN/BLE
// channels (M3/M4) must treat seqs at or below a foreign watermark as
// advisory. The server channel never relies on them (outbox flags remain
// push truth in M1).
async function runMigration018(db: SQLite.SQLiteDatabase, preInstallId?: string): Promise<void> {
  await db.withTransactionAsync(async () => {
    // Same install-id resolution as migration 006: prefer the param,
    // fall back to app_meta (ensureInstallId persisted it pre-initDb).
    let installId: string | null = preInstallId ?? null;
    if (!installId) {
      const row = await db.getFirstAsync<{ value: string }>(
        `SELECT value FROM app_meta WHERE key = 'install_id'`,
      );
      installId = row?.value ?? null;
    }
    if (!installId) {
      throw new Error(
        "migration 018: install_id missing — ensureInstallId() must run before initDb({installId})",
      );
    }
    if (!(await columnExists(db, "event_log", "author_seq"))) {
      await db.execAsync(`ALTER TABLE event_log ADD COLUMN author_seq INTEGER;`);
    }

    // Deterministic backfill: ROW_NUMBER per (vault, device) in HLC order,
    // event_id as the final tiebreaker so the numbering stays total and
    // reproducible even if a pathological (pms, l) collision exists
    // (lost hlc_last + clock rollback). COALESCE(vault_id,'') groups the
    // pre-Phase-2 NULL-vault legacy rows into one stable partition instead
    // of NULL-isolating each row.
    await db.execAsync(`
      WITH ranked AS (
        SELECT event_id,
               ROW_NUMBER() OVER (
                 PARTITION BY COALESCE(vault_id, ''), device_id
                 ORDER BY hlc_physical_ms ASC, hlc_logical ASC, event_id ASC
               ) AS rn
          FROM event_log
      )
      UPDATE event_log
         SET author_seq = (SELECT rn FROM ranked WHERE ranked.event_id = event_log.event_id)
       WHERE author_seq IS NULL;
    `);

    // Record backfill watermarks: { "<vault>|<device>": <max backfilled seq> }.
    const watermarkRows = await db.getAllAsync<{
      vault_id: string | null;
      device_id: string;
      max_seq: number;
    }>(
      `SELECT vault_id, device_id, MAX(author_seq) AS max_seq
         FROM event_log
        WHERE author_seq IS NOT NULL
        GROUP BY COALESCE(vault_id, ''), device_id`,
    );
    const watermarks: Record<string, number> = {};
    for (const r of watermarkRows) {
      watermarks[`${r.vault_id ?? ""}|${r.device_id}`] = r.max_seq;
    }
    await db.runAsync(
      `INSERT INTO app_meta (key, value) VALUES ('author_seq_backfill_watermarks', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      JSON.stringify(watermarks),
    );

    // One-shot seq re-announce flags: for every vault where THIS device's
    // own history just got numbered, mark it pending. The next push for
    // that vault un-acks our own sequenced rows once so the server's
    // duplicate re-announce path can stamp author_seq onto its stored
    // copies (otherwise pre-M1 history stays seq-less server-side forever
    // and the vector never becomes provable). See lib/sync/push.ts.
    for (const r of watermarkRows) {
      if (r.device_id === installId && r.vault_id != null) {
        await db.runAsync(
          `INSERT INTO app_meta (key, value) VALUES (?, '1')
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
          `seq_reannounce_pending:${r.vault_id}`,
        );
      }
    }

    // UNIQUE per (vault, device, seq). Partial: legacy mesh-ingested rows
    // may legitimately remain NULL (their author never told us a seq).
    await db.execAsync(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_event_log_author_seq
        ON event_log(vault_id, device_id, author_seq)
        WHERE author_seq IS NOT NULL;
    `);

    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_018,
      Date.now(),
    );
  });
}

// ---------------------------------------------------------------------------
// Migration 019 — vault_device_registry (M2 membership chain)
// ---------------------------------------------------------------------------
//
// Fold-target table for the M2 membership chain (docs/m2-membership-chain.md
// §6): the materialized device-binding state produced by folding
// vault_device_added / vault_device_removed events (appliers in
// lib/projection/vault_devices.ts). Lets the role-gate answer "which account
// does this signer pubkey belong to, and is the binding live?" without the
// legacy vault_credentials VMC cache. The event log remains the history for
// at-HLC queries; this table is current-state only.
//
// device_pubkey is base64 Ed25519 — the same encoding as
// event_log.signer_device_pubkey, so lookups join byte-for-byte.
//
// Also adds idx_event_log_membership: membership-chain folds scan "all
// membership events for a vault in HLC order". The existing
// idx_event_log_vault_type_target (migration 010) cannot serve that scan —
// it is PARTIAL (WHERE rejected_at IS NULL, and the chain fold must see every
// event regardless of server rejection) and orders target_id before the HLC
// columns. Purely additive; safe on fresh installs and upgraders alike.
async function runMigration019(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS vault_device_registry (
        vault_id      TEXT NOT NULL,
        device_pubkey TEXT NOT NULL,
        device_id     TEXT NOT NULL,
        account_id    TEXT NOT NULL,
        added_at_ms   INTEGER NOT NULL,
        removed_at_ms INTEGER,
        -- Full removal HLC (logical + device-id components). The role-gate's
        -- device_removed verdict must compare the FULL HLC tuple against the
        -- signing event, not pms alone — a removed device can author an event
        -- at exactly removed_at_ms with a higher logical counter, which is
        -- post-removal in the chain fold's full-HLC order but ties on pms.
        -- (M2 security review.)
        removed_at_l   INTEGER,
        removed_at_did TEXT,
        PRIMARY KEY (vault_id, device_pubkey)
      );
    `);
    await db.execAsync(`
      CREATE INDEX IF NOT EXISTS idx_vault_device_registry_device
        ON vault_device_registry(vault_id, device_id);
    `);
    await db.execAsync(`
      CREATE INDEX IF NOT EXISTS idx_event_log_membership
        ON event_log(vault_id, event_type, hlc_physical_ms, hlc_logical);
    `);

    // M2 (review P1): rewind every per-vault pull cursor. A v0.5.x client
    // that pulled vault_device_added/removed events it didn't yet know
    // (HEAD added those types) dropped them per-event while ADVANCING the
    // cursor past them — they'd never be re-fetched, so the upgraded
    // client's chain would be permanently missing those bindings/removals
    // (handshake refusals + unsigned_event quarantines that never heal).
    // Reset to 0 so the next sync re-pulls the full log once; applyEvent is
    // idempotent (INSERT OR IGNORE on event_id) so already-held events are
    // no-ops and only the previously-dropped membership events land.
    if (await tableExists(db, "sync_state")) {
      await db.runAsync(`UPDATE sync_state SET last_pulled_server_seq = 0`);
    }

    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_019,
      Date.now(),
    );
  });
}

// 020 — heal installs whose backup silently never worked.
//
// Bootstrap vaults minted by migration 007 (the pre-vaults-table upgrade path —
// i.e. "I already had kaatas+tallies" users) were created with
// vault_trust_anchor_pubkey NULL. The registration-reconcile safety net filtered
// on `vault_trust_anchor_pubkey = <ourPubkey>`, and `NULL = value` is never true
// in SQL, so those vaults were silently skipped forever: never registered with
// the server, never pushed, "will back up when online" permanently, and nothing
// to restore on reinstall.
//
// reconcile.ts is now fixed to also match NULL-anchor own-vaults. This migration
// just makes sure ANY such vault is re-evaluated on next sync, including the
// edge case where a prior buggy postSignInHousekeeping stamped
// registered_with_server_at on a NULL-anchor vault the server never actually
// stored (a "lying" flag that would still exclude it from reconcile). We reset
// registered_with_server_at = NULL for NULL-anchor vaults so reconcile re-POSTs
// them (idempotent — createVaultOnServer treats 409 "already there" as success
// and re-stamps + adopts the anchor). DATA-SAFE: only nulls a status flag; it
// never touches users / relationships / entries / events. A genuinely-registered
// bootstrap vault just gets one harmless idempotent re-POST on the next sweep.
async function runMigration020(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `UPDATE vaults
          SET registered_with_server_at = NULL
        WHERE vault_trust_anchor_pubkey IS NULL
          AND archived_at IS NULL`,
    );
    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_020,
      Date.now(),
    );
  });
}

// Migration 021: un-stick LEDGER events that were permanently exiled from the
// push outbox by a rejected_at stamp. The server used to reject entries authored
// before Google sign-in (unauthored_pre_binding) and post-restore owner-key drift
// (insufficient_role); push.ts stamped rejected_at, which the outbox excludes and
// which was NEVER cleared — so a user-visible tally/contact silently never backed
// up and went missing on the next restore. push.ts no longer stamps rejected_at
// for those reasons; this clears the already-stuck rows so they re-enter the
// outbox and back up. Scoped to USER ledger events (entries/people/shop profile)
// — never membership/device/binding rows, which have their own lifecycle.
// DATA-SAFE: only flips a sync flag; never touches ledger content.
async function runMigration021(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `UPDATE event_log
          SET rejected_at = NULL
        WHERE rejected_at IS NOT NULL
          AND tombstone_reason IS NULL
          AND event_type IN (
            'entry_created', 'entry_amended', 'entry_deleted',
            'person_added', 'person_renamed', 'person_archived',
            'person_unarchived', 'person_phone_changed', 'shop_profile_updated'
          )`,
    );
    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_021,
      Date.now(),
    );
  });
}

// Migration 022: per-event push-reject bookkeeping. The dd5c31f/021 policy keeps
// server-rejected USER-LEDGER events unacked (a rejected_at stamp is permanent
// exile from the outbox = silent data loss on restore), but with zero
// bookkeeping those rows re-entered the HLC-ascending LIMIT-500 outbox on EVERY
// push: unbounded hot-retry, and — because stuck rows are by construction the
// OLDEST HLCs — 500 of them fill the whole batch and starve every newer event
// forever (including the account_bound that would cure unauthored_pre_binding).
// push.ts now counts attempts (push_attempts), records the server's latest
// verdict (last_reject_reason, diagnostics only), and excludes rows whose
// exponential backoff hasn't elapsed (next_push_at, epoch ms; NULL = eligible)
// from the outbox SELECT. DATA-SAFE: columns only; no row content is touched.
async function runMigration022(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    if (!(await columnExists(db, "event_log", "push_attempts"))) {
      await db.execAsync(
        `ALTER TABLE event_log ADD COLUMN push_attempts INTEGER NOT NULL DEFAULT 0;`,
      );
    }
    if (!(await columnExists(db, "event_log", "next_push_at"))) {
      await db.execAsync(`ALTER TABLE event_log ADD COLUMN next_push_at INTEGER;`);
    }
    if (!(await columnExists(db, "event_log", "last_reject_reason"))) {
      await db.execAsync(`ALTER TABLE event_log ADD COLUMN last_reject_reason TEXT;`);
    }
    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_022,
      Date.now(),
    );
  });
}

// Migration 023 — local registry of shared-ledger links (2026-07-26 security
// hardening). The backend's POST /v1/shared now returns a revoke_secret next
// to the token; storing both per share is what lets the shopkeeper KILL a
// link early (POST /v1/shared/{token}/revoke) instead of waiting out the
// TTL. person_user_id ties links to the person they expose so the revoke
// affordance can say "revoke N links for Ahmad".
async function runMigration023(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS shared_links (
        token          TEXT PRIMARY KEY,
        url            TEXT NOT NULL,
        revoke_secret  TEXT NOT NULL,
        person_user_id TEXT,
        person_name    TEXT,
        created_at     INTEGER NOT NULL
      );
    `);
    await db.execAsync(
      `CREATE INDEX IF NOT EXISTS idx_shared_links_person ON shared_links(person_user_id);`,
    );
    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_023,
      Date.now(),
    );
  });
}

// Roles v2 Phase A (docs/roles-v2-design.md): widen the role CHECK on
// vault_members_mirror + pending_invitations to the five-role vocabulary
// (viewer < clerk < editor < manager < owner). SQLite can't ALTER a CHECK,
// so both tables are rebuilt copy-rename style. Must land before any
// manager/clerk event can arrive or the appliers abort on the old CHECK
// and the event quarantines forever.
async function runMigration024(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    // Rebuilding a table other tables FK-reference (none reference these
    // two) is safe; still defer FK checks like migrations 008/013 do so
    // the vaults(id) reference on the mirror can't trip mid-rebuild.
    await db.execAsync(`PRAGMA defer_foreign_keys = ON;`);
    await db.execAsync(`
      CREATE TABLE vault_members_mirror_v2 (
        vault_id     TEXT NOT NULL REFERENCES vaults(id),
        account_id   TEXT NOT NULL,
        role         TEXT NOT NULL CHECK (role IN ('owner','manager','editor','clerk','viewer')),
        accepted_at  INTEGER,
        revoked_at   INTEGER,
        display_name TEXT,
        PRIMARY KEY (vault_id, account_id)
      );
      INSERT INTO vault_members_mirror_v2
        (vault_id, account_id, role, accepted_at, revoked_at, display_name)
        SELECT vault_id, account_id, role, accepted_at, revoked_at, display_name
          FROM vault_members_mirror;
      DROP TABLE vault_members_mirror;
      ALTER TABLE vault_members_mirror_v2 RENAME TO vault_members_mirror;

      CREATE TABLE pending_invitations_v2 (
        token             TEXT PRIMARY KEY,
        vault_id          TEXT NOT NULL,
        vault_name        TEXT NOT NULL,
        invited_by_email  TEXT,
        invited_by_name   TEXT,
        role              TEXT NOT NULL CHECK (role IN ('owner','manager','editor','clerk','viewer')),
        invite_email      TEXT NOT NULL,
        invited_at        INTEGER NOT NULL,
        expires_at        INTEGER NOT NULL,
        surfaced_at       INTEGER,
        declined_at       INTEGER,
        accepted_at       INTEGER,
        revoked_at        INTEGER,
        fetched_at        INTEGER NOT NULL
      );
      INSERT INTO pending_invitations_v2
        SELECT token, vault_id, vault_name, invited_by_email, invited_by_name, role,
               invite_email, invited_at, expires_at, surfaced_at, declined_at,
               accepted_at, revoked_at, fetched_at
          FROM pending_invitations;
      DROP TABLE pending_invitations;
      ALTER TABLE pending_invitations_v2 RENAME TO pending_invitations;
      CREATE INDEX IF NOT EXISTS idx_pending_invitations_active
        ON pending_invitations (expires_at)
        WHERE declined_at IS NULL AND accepted_at IS NULL AND revoked_at IS NULL;
    `);
    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_024,
      Date.now(),
    );
  });
}

// Settlements ("ruled-off" chapter markers, docs feature 2026-07-27): one row
// per applied entry_settled event. The boundary (settled_at_ms) partitions a
// person's entries by immutable recording time, independently of the editable
// business date. Projection-only — balances never consult this table. A new
// marker requires full-ledger balance zero; old markers and any historically
// incoherent chapters remain untouched when the user deliberately rules off.
async function runMigration025(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS settlements (
        id              TEXT PRIMARY KEY,
        vault_id        TEXT,
        relationship_id TEXT NOT NULL,
        settled_at_ms   INTEGER NOT NULL,
        created_at      INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_settlements_rel
        ON settlements(relationship_id, settled_at_ms DESC);
    `);
    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_025,
      Date.now(),
    );
  });
}

// Migration 026 — drop the shared-links revocation registry (migration 023).
// PAPER RULE (2026-08-07): a shared bill is the recipient's asset — permanent
// and unrevocable, like a paper bill handed across the counter. The backend's
// revoke endpoint is gone and POST /v1/shared no longer returns a
// revoke_secret, so the registry has nothing left to do.
async function runMigration026(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`DROP INDEX IF EXISTS idx_shared_links_person;`);
    await db.execAsync(`DROP TABLE IF EXISTS shared_links;`);
    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_026,
      Date.now(),
    );
  });
}

// Migration 027 — field_hlcs sidecar on relationships, so archived_at can be
// an HLC-guarded LWW register like users.phone_e164 (migration 009 pattern).
// Needed by the removed-people restore feature: person_unarchived is now
// authored by the UI, and without a guard a late-arriving concurrent archive
// (applied in server-arrival order, not HLC order) would silently undo a
// restore and diverge from the server's HLC-sorted fold.
async function runMigration027(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    if (!(await columnExists(db, "relationships", "field_hlcs"))) {
      await db.execAsync(`
        ALTER TABLE relationships ADD COLUMN field_hlcs TEXT
          CHECK (field_hlcs IS NULL OR json_valid(field_hlcs))
      `);
    }
    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_027,
      Date.now(),
    );
  });
}

// Migration 028 — mutual tab (Kaata 2.0, docs/mutual-tab-design.md §4.1).
// A LOCAL CACHE of server-held tab state plus this device's outbox, in three
// tables that are deliberately NOT a projection of the event log (D2): a
// counterparty's tally is not this device's event, cannot be signed by it,
// and must be voidable visibly — none of which entries/event_log can express.
//   tab_links   — one row per tab this device is a party to, bound to ONE
//                 contact (relationship_id) in ONE kaata (D3). The partial
//                 unique index is the "one open tab per contact" rule; closed
//                 links stay as history. party_token is the capability token
//                 (NULL when the link was recovered through the account).
//   tab_entries — the tab's rows as the server sent them. amount_minor is
//                 INTEGER hundredths, unlike entries.amount_afn (major units):
//                 the wire carries decimal strings and never a float.
//                 local_pending=1 marks an optimistic row awaiting its ack.
//   tab_outbox  — this device's intent, flushed in order by lib/tabs/sync.ts
//                 with exponential backoff; for 'append' the op id IS the
//                 entry id, the server's idempotency key.
// The selftest (lib/__dev__/tabs-selftest.ts) extracts this DDL from the
// source and builds its fixture from it, so the tables it exercises are the
// shipped ones.
async function runMigration028(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS tab_links (
        tab_id          TEXT PRIMARY KEY,
        vault_id        TEXT NOT NULL,
        relationship_id TEXT NOT NULL,
        role            TEXT NOT NULL CHECK (role IN ('a','b')),
        currency        TEXT NOT NULL,
        party_token     TEXT,
        my_label        TEXT NOT NULL DEFAULT '',
        other_label     TEXT NOT NULL DEFAULT '',
        other_joined_at INTEGER,
        invitation_declined_at INTEGER,
        unjoined_invitation INTEGER,
        recording_mode TEXT NOT NULL DEFAULT 'review',
        recording_mode_known INTEGER NOT NULL DEFAULT 1,
        invite_url      TEXT,
        rev             INTEGER NOT NULL DEFAULT 0,
        closed_at       INTEGER,
        linked_at       INTEGER NOT NULL,
        last_synced_at  INTEGER,
        last_error      TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_tab_links_open_rel
        ON tab_links(relationship_id) WHERE closed_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_tab_links_vault ON tab_links(vault_id);

      CREATE TABLE IF NOT EXISTS tab_entries (
        id                 TEXT PRIMARY KEY,
        tab_id             TEXT NOT NULL REFERENCES tab_links(tab_id) ON DELETE CASCADE,
        seq                INTEGER NOT NULL,
        rev                INTEGER NOT NULL,
        created_by         TEXT NOT NULL,
        direction          TEXT NOT NULL,
        amount_minor       INTEGER NOT NULL,
        kind               TEXT NOT NULL,
        note               TEXT,
        occurred_at        INTEGER NOT NULL,
        created_at         INTEGER NOT NULL,
        status             TEXT NOT NULL,
        status_at          INTEGER,
        dispute_reason     TEXT,
        voids_entry_id     TEXT,
        voided_by_entry_id TEXT,
        local_pending      INTEGER NOT NULL DEFAULT 0,
        removal_request_id TEXT,
        removal_requested_by TEXT,
        removal_state TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_tab_entries_tab ON tab_entries(tab_id, occurred_at DESC);

      CREATE TABLE IF NOT EXISTS tab_outbox (
        id         TEXT PRIMARY KEY,
        tab_id     TEXT NOT NULL,
        op         TEXT NOT NULL CHECK (op IN ('append','accept','dispute','void','label','close')),
        payload    TEXT NOT NULL CHECK (json_valid(payload)),
        created_at INTEGER NOT NULL,
        attempts   INTEGER NOT NULL DEFAULT 0,
        next_at    INTEGER,
        last_error TEXT
      );
    `);
    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_028,
      Date.now(),
    );
  });
}

// Keep refused offline intent separately: it must no longer affect the
// shared balance, but what the user typed must not silently disappear.
async function runMigration029(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS tab_failed_ops (
        id TEXT PRIMARY KEY,
        tab_id TEXT NOT NULL REFERENCES tab_links(tab_id) ON DELETE CASCADE,
        op TEXT NOT NULL,
        payload TEXT NOT NULL CHECK (json_valid(payload)),
        created_at INTEGER NOT NULL,
        reason TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tab_failed_ops_tab ON tab_failed_ops(tab_id);
    `);
    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_029,
      Date.now(),
    );
  });
}

async function runMigration030(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`
      ALTER TABLE tab_entries ADD COLUMN author_account_id TEXT;
      ALTER TABLE tab_entries ADD COLUMN author_name TEXT NOT NULL DEFAULT '';
      ALTER TABLE tab_links ADD COLUMN other_account_name TEXT NOT NULL DEFAULT '';
    `);
    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_030,
      Date.now(),
    );
  });
}

async function runMigration031(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`
      ALTER TABLE tab_entries ADD COLUMN author_member_role TEXT;
      ALTER TABLE tab_entries ADD COLUMN reviewer_account_id TEXT;
      ALTER TABLE tab_entries ADD COLUMN reviewer_name TEXT NOT NULL DEFAULT '';
      ALTER TABLE tab_entries ADD COLUMN reviewer_party TEXT;
      ALTER TABLE tab_entries ADD COLUMN reviewer_member_role TEXT;
      ALTER TABLE tab_entries ADD COLUMN review_semantics_version TEXT;
      ALTER TABLE tab_entries ADD COLUMN local_action_pending INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE tab_links ADD COLUMN closed_reason TEXT;
      UPDATE tab_entries SET local_action_pending = 1 WHERE EXISTS (
        SELECT 1 FROM tab_outbox o WHERE o.tab_id = tab_entries.tab_id
          AND o.op IN ('accept', 'dispute', 'void')
          AND CASE WHEN json_valid(o.payload) THEN json_extract(o.payload, '$.entry_id') END = tab_entries.id
      );
      UPDATE tab_links SET rev = 0;
    `);
    // A full pull obtains evidence added to historical rows server-side. It
    // must not invent a reviewer from whichever account owns the party today.
    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_031,
      Date.now(),
    );
  });
}

async function runMigration032(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS tab_settlements (
        id TEXT PRIMARY KEY,
        tab_id TEXT NOT NULL REFERENCES tab_links(tab_id) ON DELETE CASCADE,
        rev INTEGER NOT NULL,
        through_seq INTEGER NOT NULL,
        settled_at_ms INTEGER NOT NULL,
        created_by TEXT NOT NULL,
        actor_account_id TEXT,
        actor_name TEXT NOT NULL,
        actor_member_role TEXT,
        semantics_version TEXT NOT NULL,
        UNIQUE(tab_id, through_seq)
      );
      UPDATE tab_links SET rev = 0;
    `);
    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_032,
      Date.now(),
    );
  });
}

// Mutable profiles stay outside signed membership history and cloud event
// exports. A full local SQLite backup still includes this viewer-scoped cache.
// Viewer scoping prevents another account on this phone from reading a previous
// account's cached co-member email addresses.
async function runMigration033(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS vault_member_profiles (
        viewer_account_id TEXT NOT NULL,
        vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
        account_id TEXT NOT NULL,
        display_name TEXT,
        email TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (viewer_account_id, vault_id, account_id)
      );
    `);
    await db.runAsync(
      `INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`,
      MIGRATION_033,
      Date.now(),
    );
  });
}

// One optional group per relationship, local to its kaata. No FK on group_id:
// sync can receive the assignment before its group's create event; the applier
// quarantines/retries that prerequisite, and archived groups retain history.
async function runMigration035(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`CREATE TABLE IF NOT EXISTS customer_groups (
      vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
      id TEXT NOT NULL, name TEXT NOT NULL,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      archived_at INTEGER,
      field_hlcs TEXT CHECK (field_hlcs IS NULL OR json_valid(field_hlcs)),
      PRIMARY KEY (vault_id,id)
    );`);
    const columns = await db.getAllAsync<{ name: string }>("PRAGMA table_info(relationships)");
    if (!columns.some((c) => c.name === "group_id")) {
      await db.execAsync("ALTER TABLE relationships ADD COLUMN group_id TEXT");
    }
    await db.execAsync(
      "CREATE INDEX IF NOT EXISTS idx_relationships_group ON relationships(vault_id,group_id)",
    );
    await db.runAsync(
      "INSERT INTO schema_migrations (name,applied_at) VALUES (?,?)",
      MIGRATION_035,
      Date.now(),
    );
  });
}

// Multiple groups preserve the single-group projection and its existing HLC.
// JSON avoids a second independent register that could disagree after restore.
async function runMigration037(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    const columns = await db.getAllAsync<{ name: string }>("PRAGMA table_info(relationships)");
    if (!columns.some((c) => c.name === "group_ids")) {
      await db.execAsync(
        "ALTER TABLE relationships ADD COLUMN group_ids TEXT CHECK (group_ids IS NULL OR json_valid(group_ids))",
      );
    }
    await db.execAsync(`UPDATE relationships SET group_ids =
      CASE WHEN group_id IS NULL THEN '[]' ELSE json_array(group_id) END
      WHERE group_ids IS NULL;`);
    await db.runAsync(
      "INSERT INTO schema_migrations (name,applied_at) VALUES (?,?)",
      MIGRATION_037,
      Date.now(),
    );
  });
}

// The kaata-wide default credit limit (Matee, 2026-10-12). It covers every
// customer without their own limit, so it cannot live in customer_credit_limits,
// whose rows reference a relationship. The server keys it by the all-zero id.
async function runMigration038(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`CREATE TABLE IF NOT EXISTS kaata_credit_defaults (
      vault_id TEXT PRIMARY KEY REFERENCES vaults(id) ON DELETE CASCADE,
      max_collect_minor INTEGER, max_pay_minor INTEGER,
      mode TEXT NOT NULL CHECK (mode IN ('warn','clerk_block')),
      updated_at_ms INTEGER NOT NULL
    );`);
    await db.runAsync(
      "INSERT INTO schema_migrations (name,applied_at) VALUES (?,?)",
      MIGRATION_038,
      Date.now(),
    );
  });
}

// Single-group test builds (2.2.0 33/53) projected only `group_id` from
// person_group_set events whose payloads already carried the full
// `group_ids`, and 037 then seeded group_ids from that one id. The next group
// edit on such a phone dropped the other groups. The event log kept every
// payload, so re-read the WINNING event (the HLC stored for the group field)
// and restore its complete set. HLCs are untouched; nothing is re-signed.
async function runMigration039(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    const rows = await db.getAllAsync<{
      id: string;
      vault_id: string;
      group_id: string | null;
      group_ids: string | null;
      pms: number | null;
      l: number | null;
      did: string | null;
    }>(
      `SELECT id,vault_id,group_id,group_ids,
        json_extract(field_hlcs,'$.group_id.pms') AS pms,
        json_extract(field_hlcs,'$.group_id.l') AS l,
        json_extract(field_hlcs,'$.group_id.did') AS did
      FROM relationships
      WHERE field_hlcs IS NOT NULL AND json_valid(field_hlcs)
        AND json_extract(field_hlcs,'$.group_id') IS NOT NULL`,
    );
    for (const row of rows) {
      if (row.pms == null || row.l == null || row.did == null) continue;
      const winner = await db.getFirstAsync<{ payload_json: string }>(
        `SELECT payload_json FROM event_log
        WHERE event_type='person_group_set' AND target_id=?
          AND hlc_physical_ms=? AND hlc_logical=? AND hlc_device_id=? LIMIT 1`,
        row.id,
        row.pms,
        row.l,
        row.did,
      );
      if (!winner) continue;
      let ids: string[];
      let current: string[];
      try {
        ids = groupIdsFromPayload(JSON.parse(winner.payload_json));
        current = storedGroupIds(row.group_ids, row.group_id);
      } catch {
        continue;
      }
      if (JSON.stringify(ids) === JSON.stringify(current)) continue;
      // Same prerequisite as the applier: every group exists in this kaata.
      let known = true;
      for (const groupId of ids) {
        const group = await db.getFirstAsync<{ id: string }>(
          "SELECT id FROM customer_groups WHERE vault_id=? AND id=?",
          row.vault_id,
          groupId,
        );
        if (!group) known = false;
      }
      if (!known) continue;
      await db.runAsync(
        "UPDATE relationships SET group_id=?,group_ids=? WHERE vault_id=? AND id=?",
        ids[0] ?? null,
        JSON.stringify(ids),
        row.vault_id,
        row.id,
      );
    }
    await db.runAsync(
      "INSERT INTO schema_migrations (name,applied_at) VALUES (?,?)",
      MIGRATION_039,
      Date.now(),
    );
  });
}

async function runMigration040(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    for (const table of ["customer_credit_limits", "kaata_credit_defaults"]) {
      const columns = await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`);
      if (!columns.some((column) => column.name === "restrict_editors"))
        await db.execAsync(
          `ALTER TABLE ${table} ADD COLUMN restrict_editors INTEGER NOT NULL DEFAULT 0 CHECK (restrict_editors IN (0,1))`,
        );
    }
    await db.execAsync(`CREATE TABLE IF NOT EXISTS vault_member_credit_permissions (
      vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
      account_id TEXT NOT NULL,
      credit_limit_override TEXT NOT NULL CHECK (credit_limit_override IN ('inherit','enforce','bypass')),
      updated_at_ms INTEGER NOT NULL,
      PRIMARY KEY (vault_id,account_id)
    );`);
    await db.execAsync(`CREATE TABLE IF NOT EXISTS credit_mutation_baselines (
      event_id TEXT PRIMARY KEY,
      vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
      entry_id TEXT NOT NULL,
      row_json TEXT NOT NULL CHECK (json_valid(row_json))
    );`);
    await db.runAsync(
      "INSERT INTO schema_migrations (name,applied_at) VALUES (?,?)",
      MIGRATION_040,
      Date.now(),
    );
  });
}

async function runMigration041(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`ALTER TABLE tab_links ADD COLUMN history_order TEXT;
      CREATE INDEX IF NOT EXISTS idx_tab_links_scope_order ON tab_links(vault_id, relationship_id, history_order);`);
    await db.runAsync(
      "INSERT INTO schema_migrations (name,applied_at) VALUES (?,?)",
      MIGRATION_041,
      Date.now(),
    );
  });
}

async function runMigration042(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    if (!(await columnExists(db, "vaults", "legacy_currency")))
      await db.execAsync("ALTER TABLE vaults ADD COLUMN legacy_currency TEXT");
    if (!(await columnExists(db, "vaults", "default_entry_currency")))
      await db.execAsync("ALTER TABLE vaults ADD COLUMN default_entry_currency TEXT");
    if (!(await columnExists(db, "entries", "currency")))
      await db.execAsync("ALTER TABLE entries ADD COLUMN currency TEXT");
    if (!(await columnExists(db, "settlements", "currency")))
      await db.execAsync("ALTER TABLE settlements ADD COLUMN currency TEXT");
    await db.execAsync(`UPDATE vaults SET legacy_currency=COALESCE(NULLIF(currency,''),'AFN') WHERE legacy_currency IS NULL;
      UPDATE vaults SET default_entry_currency=COALESCE(NULLIF(currency,''),'AFN') WHERE default_entry_currency IS NULL;
      UPDATE entries SET currency=(SELECT legacy_currency FROM vaults v WHERE v.id=entries.vault_id) WHERE currency IS NULL;
      UPDATE settlements SET currency=(SELECT legacy_currency FROM vaults v WHERE v.id=settlements.vault_id) WHERE currency IS NULL;
      CREATE TRIGGER IF NOT EXISTS vaults_freeze_legacy_currency AFTER INSERT ON vaults
        WHEN NEW.legacy_currency IS NULL OR NEW.default_entry_currency IS NULL BEGIN
          UPDATE vaults SET legacy_currency=COALESCE(NEW.legacy_currency,NULLIF(NEW.currency,''),'AFN'),
            default_entry_currency=COALESCE(NEW.default_entry_currency,NULLIF(NEW.currency,''),'AFN') WHERE id=NEW.id;
        END;
      CREATE INDEX IF NOT EXISTS idx_entries_currency ON entries(vault_id,currency,relationship_id,created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_settlements_currency ON settlements(vault_id,relationship_id,currency,settled_at_ms);
      DROP INDEX IF EXISTS idx_tab_links_open_rel;
      CREATE UNIQUE INDEX idx_tab_links_open_rel ON tab_links(relationship_id,currency) WHERE closed_at IS NULL;`);
    if (!(await columnExists(db, "customer_credit_limits", "currency"))) {
      await db.execAsync(`CREATE TABLE customer_credit_limits_currency (
        vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
        relationship_id TEXT NOT NULL REFERENCES relationships(id) ON DELETE CASCADE,
        currency TEXT NOT NULL, max_collect_minor INTEGER, max_pay_minor INTEGER,
        mode TEXT NOT NULL CHECK(mode IN ('warn','clerk_block')),
        sync_pending INTEGER NOT NULL DEFAULT 0, updated_at_ms INTEGER NOT NULL,
        restrict_editors INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(vault_id,relationship_id,currency));
      INSERT INTO customer_credit_limits_currency SELECT p.vault_id,p.relationship_id,
        COALESCE(v.legacy_currency,v.currency,'AFN'),p.max_collect_minor,p.max_pay_minor,p.mode,
        p.sync_pending,p.updated_at_ms,p.restrict_editors FROM customer_credit_limits p JOIN vaults v ON v.id=p.vault_id;
      DROP TABLE customer_credit_limits;
      ALTER TABLE customer_credit_limits_currency RENAME TO customer_credit_limits;`);
    }
    if (!(await columnExists(db, "kaata_credit_defaults", "currency"))) {
      await db.execAsync(`CREATE TABLE kaata_credit_defaults_currency (
        vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
        currency TEXT NOT NULL,max_collect_minor INTEGER,max_pay_minor INTEGER,
        mode TEXT NOT NULL CHECK(mode IN ('warn','clerk_block')),updated_at_ms INTEGER NOT NULL,
        restrict_editors INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(vault_id,currency));
      INSERT INTO kaata_credit_defaults_currency SELECT p.vault_id,COALESCE(v.legacy_currency,v.currency,'AFN'),
        p.max_collect_minor,p.max_pay_minor,p.mode,p.updated_at_ms,p.restrict_editors
        FROM kaata_credit_defaults p JOIN vaults v ON v.id=p.vault_id;
      DROP TABLE kaata_credit_defaults;
      ALTER TABLE kaata_credit_defaults_currency RENAME TO kaata_credit_defaults;`);
    }
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_042,
      Date.now(),
    );
  });
}

// --- v0 row shapes (used only during migration) ---
type V0Shopkeeper = {
  id: number;
  shop_name: string;
  owner_name: string | null;
  created_at: number;
};

type V0Customer = {
  id: string;
  name: string;
  phone: string | null;
  created_at: number;
  archived_at: number | null;
};

type V0Entry = {
  id: string;
  customer_id: string;
  type: EntryType;
  amount_afn: number;
  note: string | null;
  created_at: number;
  deleted_at: number | null;
};

async function runMigration043(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    if (!(await columnExists(db, "relationships", "default_entry_currency")))
      await db.execAsync("ALTER TABLE relationships ADD COLUMN default_entry_currency TEXT");
    // Older clients retained unknown pulled events, but could have recovered
    // from a snapshot without this new field. Re-pull idempotently once to
    // recover pre-cursor preference history, and retry locally retained rows.
    await db.runAsync("UPDATE sync_state SET last_pulled_server_seq=0");
    await db.runAsync(`UPDATE event_log SET applied_at=NULL,quarantine_reason=NULL
      WHERE event_type='person_default_currency_set' AND rejected_at IS NULL AND tombstone_reason IS NULL`);
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_043,
      Date.now(),
    );
  });
}

// --- internal helpers ---
async function runMigration044(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    if (!(await columnExists(db, "entries", "original_currency")))
      await db.execAsync("ALTER TABLE entries ADD COLUMN original_currency TEXT");
    await db.execAsync(`CREATE INDEX IF NOT EXISTS idx_entries_original_currency
      ON entries(vault_id) WHERE original_currency IS NOT NULL AND original_currency <> ''`);
    // Additive metadata only: no amounts, dates, currencies or signed history
    // are rewritten, and old books keep their existing sync behaviour.
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_044,
      Date.now(),
    );
  });
}

async function runMigration045(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    if (!(await columnExists(db, "tab_links", "unjoined_invitation")))
      await db.execAsync("ALTER TABLE tab_links ADD COLUMN unjoined_invitation INTEGER");
    // Refresh closed invitations too. Keep cached balances available offline;
    // only the server can establish that nobody ever joined or reviewed them.
    await db.execAsync("UPDATE tab_links SET rev=0 WHERE unjoined_invitation IS NULL");
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_045,
      Date.now(),
    );
  });
}

async function runMigration046(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    if (!(await columnExists(db, "tab_links", "recording_mode")))
      await db.execAsync(
        "ALTER TABLE tab_links ADD COLUMN recording_mode TEXT NOT NULL DEFAULT 'review'",
      );
    if (!(await columnExists(db, "tab_links", "recording_mode_known")))
      await db.execAsync(
        "ALTER TABLE tab_links ADD COLUMN recording_mode_known INTEGER NOT NULL DEFAULT 1",
      );
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_046,
      Date.now(),
    );
  });
}

async function runMigration047(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    if (!(await columnExists(db, "tab_links", "group_id")))
      await db.execAsync("ALTER TABLE tab_links ADD COLUMN group_id TEXT");
    await db.execAsync("CREATE INDEX IF NOT EXISTS idx_tab_links_group ON tab_links(group_id)");
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_047,
      Date.now(),
    );
  });
}

async function runMigration048(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    if (!(await columnExists(db, "relationships", "note")))
      await db.execAsync("ALTER TABLE relationships ADD COLUMN note TEXT");
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_048,
      Date.now(),
    );
  });
}

async function runMigration049(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`CREATE TABLE IF NOT EXISTS credit_alert_policies (
      vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
      relationship_id TEXT NOT NULL,
      groups_json TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL,
      sync_pending INTEGER NOT NULL DEFAULT 0,
      deleted INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(vault_id,relationship_id)
    );`);
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_049,
      Date.now(),
    );
  });
}

async function runMigration050(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`CREATE TABLE IF NOT EXISTS customer_credit_limit_notifications (
      vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
      relationship_id TEXT NOT NULL,
      enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
      updated_at_ms INTEGER NOT NULL,
      sync_pending INTEGER NOT NULL DEFAULT 0,
      deleted INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(vault_id,relationship_id)
    );`);
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_050,
      Date.now(),
    );
  });
}

async function runMigration051(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    // Old database backups run migrations on import too. Keep money and review
    // evidence intact, then re-fetch metadata an older client may have skipped.
    let upgraded = false;
    for (const column of ["removal_request_id", "removal_requested_by", "removal_state"]) {
      if (!(await columnExists(db, "tab_entries", column))) {
        await db.execAsync(`ALTER TABLE tab_entries ADD COLUMN ${column} TEXT`);
        upgraded = true;
      }
    }
    if (upgraded) await db.execAsync("UPDATE tab_links SET rev=0");
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_051,
      Date.now(),
    );
  });
}

async function runMigration052(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`
      CREATE TABLE tally_notes (
        vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
        relationship_id TEXT NOT NULL REFERENCES relationships(id) ON DELETE CASCADE,
        id TEXT NOT NULL,
        note TEXT,
        created_at INTEGER,
        author_account_id TEXT,
        author_device_id TEXT,
        removed_at INTEGER,
        PRIMARY KEY (vault_id, relationship_id, id)
      );
      CREATE INDEX idx_tally_notes_active
        ON tally_notes(vault_id, relationship_id, created_at DESC, id)
        WHERE removed_at IS NULL;
    `);
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_052,
      Date.now(),
    );
  });
}

async function runMigration053(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    if (!(await columnExists(db, "tally_notes", "number_text")))
      await db.execAsync("ALTER TABLE tally_notes ADD COLUMN number_text TEXT");
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_053,
      Date.now(),
    );
  });
}

async function runMigration054(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    if (!(await columnExists(db, "tab_links", "invitation_declined_at")))
      await db.execAsync("ALTER TABLE tab_links ADD COLUMN invitation_declined_at INTEGER");
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_054,
      Date.now(),
    );
  });
}

async function runMigration055(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await migrateSharedTabBindings(db);
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_055,
      Date.now(),
    );
  });
}

// Media stays outside event payloads, snapshots and mesh. A local save
// commits its upload bytes alongside the tally, even with no network.
const mediaOutboxSchema = `CREATE TABLE IF NOT EXISTS tally_media_outbox (
      id TEXT PRIMARY KEY, vault_id TEXT NOT NULL, account_id TEXT NOT NULL,
      install_id TEXT NOT NULL, entry_id TEXT NOT NULL,
      scope TEXT NOT NULL CHECK(scope IN ('private','shared','bill','product')),
      kind TEXT NOT NULL CHECK(kind IN ('image','voice','pdf')),
      content_type TEXT NOT NULL, data BLOB NOT NULL CHECK(length(data) BETWEEN 1 AND 4194304),
      attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0,
      blocked INTEGER NOT NULL DEFAULT 0, sent INTEGER NOT NULL DEFAULT 0,
      bill_mutation TEXT
    );
    CREATE INDEX IF NOT EXISTS tally_media_next ON tally_media_outbox(install_id, account_id, blocked, next_at);
    CREATE INDEX IF NOT EXISTS tally_media_parent ON tally_media_outbox(vault_id, scope, entry_id);`;

async function runMigration056(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(mediaOutboxSchema);
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_056,
      Date.now(),
    );
  });
}

// The local view and durable outbound work share one row. Transaction history
// is separate from credit events, customer projections, and tab snapshots.
async function runMigration057(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`CREATE TABLE IF NOT EXISTS book_transactions (
      vault_id TEXT NOT NULL, id TEXT NOT NULL, account_id TEXT NOT NULL,
      confirmed TEXT, pending TEXT, sending TEXT,
      problem TEXT CHECK(problem IN ('conflict','blocked')),
      PRIMARY KEY(vault_id,id),
      CHECK(confirmed IS NOT NULL OR pending IS NOT NULL),
      CHECK(pending IS NOT NULL OR (sending IS NULL AND problem IS NULL))
    );
    CREATE INDEX IF NOT EXISTS book_transactions_pending
      ON book_transactions(account_id,vault_id) WHERE pending IS NOT NULL AND problem IS NULL;`);
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_057,
      Date.now(),
    );
  });
}

// One source, one contribution. Keep the accepted and proposed versions
// together so offline edits replace a quantity instead of adding it again.
async function runMigration058(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`CREATE TABLE IF NOT EXISTS book_inventory (
      vault_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('product','adjustment','private','shared')),
      id TEXT NOT NULL, account_id TEXT NOT NULL,
      confirmed TEXT, pending TEXT, sending TEXT, event_id TEXT,
      prior TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(prior) AND json_type(prior)='array'),
      problem TEXT CHECK(problem IN ('conflict','blocked')),
      PRIMARY KEY(vault_id,kind,id),
      CHECK(confirmed IS NOT NULL OR pending IS NOT NULL),
      CHECK(pending IS NOT NULL OR (sending IS NULL AND problem IS NULL AND event_id IS NULL))
    );
    CREATE INDEX IF NOT EXISTS book_inventory_pending ON book_inventory(account_id,vault_id,kind)
      WHERE pending IS NOT NULL AND problem IS NULL;`);
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_058,
      Date.now(),
    );
  });
}

async function runMigration059(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    if (!(await columnExists(db, "entries", "transfer_id")))
      await db.execAsync("ALTER TABLE entries ADD COLUMN transfer_id TEXT");
    if (!(await columnExists(db, "entries", "transfer_side")))
      await db.execAsync("ALTER TABLE entries ADD COLUMN transfer_side TEXT");
    // Previous builds could replay the ordinary tallies before upgrading.
    await db.execAsync(`UPDATE entries AS e SET
      (transfer_id,transfer_side) = (SELECT json_extract(payload_json,'$.transfer_id'),
        json_extract(payload_json,'$.transfer_side') FROM event_log
        WHERE event_id=e.current_event_id AND vault_id=e.vault_id)
      WHERE e.current_event_id IN (SELECT event_id FROM event_log
        WHERE event_type='entry_created' AND json_valid(payload_json)
          AND json_extract(payload_json,'$.transfer_id') IS NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_transfer_side
        ON entries(vault_id,transfer_id,transfer_side) WHERE transfer_id IS NOT NULL;
      CREATE TRIGGER IF NOT EXISTS immutable_transfer_entry
        BEFORE UPDATE OF amount_afn,type,note,currency,created_at,deleted_at,is_deleted,relationship_id
        ON entries WHEN OLD.transfer_id IS NOT NULL
        BEGIN SELECT RAISE(ABORT,'Transfer entries must be reversed together'); END;`);
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_059,
      Date.now(),
    );
  });
}

async function runMigration060(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    for (const table of ["entries", "tab_entries"]) {
      if (!(await columnExists(db, table, "receipt_method")))
        await db.execAsync(`ALTER TABLE ${table} ADD COLUMN receipt_method TEXT
          CHECK(receipt_method IN ('cash','bank','other'))`);
    }
    // An old build can already have acknowledged the same signed events.
    // Recover the last explicit classification (including a clear), ignoring
    // unrelated edits. A fresh tab pull recovers authoritative shared methods.
    await db.execAsync(`WITH candidates AS (
      SELECT vault_id, target_id, hlc_physical_ms, hlc_logical, hlc_device_id,
        json_extract(payload_json, CASE event_type WHEN 'entry_created'
          THEN '$.receipt_method' ELSE '$.changes.receipt_method' END) AS method
      FROM event_log WHERE applied_at IS NOT NULL AND rejected_at IS NULL AND (
        (event_type='entry_created' AND json_type(payload_json,'$.receipt_method')='text') OR
        (event_type='entry_amended' AND json_type(payload_json,'$.changes.receipt_method') IS NOT NULL)
      )
    ), ranked AS (
      SELECT *, ROW_NUMBER() OVER (PARTITION BY vault_id, target_id
        ORDER BY hlc_physical_ms DESC, hlc_logical DESC, hlc_device_id DESC) AS rn
      FROM candidates WHERE method IS NULL OR method IN ('cash','bank','other')
    )
    UPDATE entries AS e SET receipt_method=r.method,
      field_hlcs=json_set(COALESCE(e.field_hlcs,'{}'),'$.receipt_method',
        json_object('pms',r.hlc_physical_ms,'l',r.hlc_logical,'did',r.hlc_device_id))
    FROM ranked AS r WHERE r.rn=1 AND e.id=r.target_id AND e.vault_id=r.vault_id AND e.transfer_id IS NULL;
    UPDATE tab_links SET rev=0;`);
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_060,
      Date.now(),
    );
  });
}

// Only explicit cash counts and tally classifications persist. Daily cash
// totals always follow the underlying ledger, including edits and deletions.
async function runMigration061(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`CREATE TABLE IF NOT EXISTS book_cashbook (
      vault_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('day','private','shared')),
      id TEXT NOT NULL, account_id TEXT NOT NULL,
      confirmed TEXT, pending TEXT, sending TEXT,
      problem TEXT CHECK(problem IN ('conflict','blocked')),
      PRIMARY KEY(vault_id,kind,id),
      CHECK(confirmed IS NOT NULL OR pending IS NOT NULL),
      CHECK(pending IS NOT NULL OR (sending IS NULL AND problem IS NULL))
    );
    CREATE INDEX IF NOT EXISTS book_cashbook_pending ON book_cashbook(account_id,vault_id)
      WHERE pending IS NOT NULL AND problem IS NULL;`);
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_061,
      Date.now(),
    );
  });
}

async function runMigration067(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`DROP INDEX IF EXISTS book_cashbook_pending;
    ALTER TABLE book_cashbook RENAME TO book_cashbook_previous;
    CREATE TABLE book_cashbook (
      vault_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('day','private','shared','exchange')),
      id TEXT NOT NULL, account_id TEXT NOT NULL,
      confirmed TEXT, pending TEXT, sending TEXT,
      problem TEXT CHECK(problem IN ('conflict','blocked')),
      PRIMARY KEY(vault_id,kind,id),
      CHECK(confirmed IS NOT NULL OR pending IS NOT NULL),
      CHECK(pending IS NOT NULL OR (sending IS NULL AND problem IS NULL))
    );
    INSERT INTO book_cashbook(vault_id,kind,id,account_id,confirmed,pending,sending,problem)
      SELECT vault_id,kind,id,account_id,confirmed,pending,sending,problem
      FROM book_cashbook_previous ORDER BY rowid;
    DROP TABLE book_cashbook_previous;
    CREATE INDEX IF NOT EXISTS book_cashbook_pending ON book_cashbook(account_id,vault_id)
      WHERE pending IS NOT NULL AND problem IS NULL;`);
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_067,
      Date.now(),
    );
  });
}

async function runMigration063(
  db: SQLite.SQLiteDatabase,
  existingQueue: boolean,
  needsPdf: boolean,
): Promise<void> {
  await db.withTransactionAsync(async () => {
    // Both 062 and 063 widen the outbox constraints. Rebuild only once for
    // older phones, preserving upload bytes, retry state and acknowledgements.
    if (existingQueue) {
      await db.execAsync(`ALTER TABLE tally_media_outbox RENAME TO tally_media_before_bills;
        DROP INDEX IF EXISTS tally_media_next;
        DROP INDEX IF EXISTS tally_media_parent;
        ${mediaOutboxSchema}
        INSERT INTO tally_media_outbox (
          id,vault_id,account_id,install_id,entry_id,scope,kind,content_type,data,attempts,next_at,blocked,sent
        ) SELECT id,vault_id,account_id,install_id,entry_id,scope,kind,content_type,data,attempts,next_at,blocked,sent
          FROM tally_media_before_bills;
        DROP TABLE tally_media_before_bills;`);
    }
    if (needsPdf)
      await db.runAsync(
        "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
        MIGRATION_062,
        Date.now(),
      );
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_063,
      Date.now(),
    );
  });
}

async function runMigration064(db: SQLite.SQLiteDatabase, existingQueue: boolean): Promise<void> {
  await db.withTransactionAsync(async () => {
    // Earlier upgrades already installed the latest schema above. A phone
    // on 063 must retain every byte, retry flag and pending parent mutation.
    if (existingQueue) {
      await db.execAsync(`ALTER TABLE tally_media_outbox RENAME TO media_before_products;
        DROP INDEX IF EXISTS tally_media_next;
        DROP INDEX IF EXISTS tally_media_parent;
        ${mediaOutboxSchema}
        INSERT INTO tally_media_outbox SELECT * FROM media_before_products;
        DROP TABLE media_before_products;`);
    }
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_064,
      Date.now(),
    );
  });
}

async function runMigration065(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    if (!(await columnExists(db, "entries", "hawala_id")))
      await db.execAsync("ALTER TABLE entries ADD COLUMN hawala_id TEXT");
    // Older clients could already have applied the account posting. Rebuild
    // the link from its signed creation, never from a matching note or number.
    await db.execAsync(`UPDATE entries AS e SET hawala_id=json_extract(log.payload_json,'$.hawala_id'),
        receipt_method=NULL
      FROM event_log AS log
      WHERE log.event_type='entry_created' AND log.vault_id=e.vault_id AND log.target_id=e.id
        AND log.applied_at IS NOT NULL AND log.rejected_at IS NULL
        AND json_valid(log.payload_json) AND json_extract(log.payload_json,'$.hawala_id') IS NOT NULL;`);
    await createHawalaGuards(db);
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_065,
      Date.now(),
    );
  });
}

async function createHawalaGuards(db: SQLite.SQLiteDatabase) {
  await db.execAsync(`CREATE TRIGGER IF NOT EXISTS immutable_hawala_entry
      BEFORE UPDATE OF amount_afn,type,note,currency,created_at,deleted_at,is_deleted,relationship_id,
        receipt_method,transfer_id,transfer_side,hawala_id
      ON entries WHEN OLD.hawala_id IS NOT NULL
      BEGIN SELECT RAISE(ABORT,'Hawala entries are read-only'); END;
      CREATE TABLE IF NOT EXISTS book_hawala_cash (
        vault_id TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL, number TEXT NOT NULL,
        currency TEXT NOT NULL, amount_minor INTEGER NOT NULL, occurred_at_ms INTEGER NOT NULL,
        cash_in INTEGER NOT NULL, cash_out INTEGER NOT NULL,
        PRIMARY KEY(vault_id,id), UNIQUE(vault_id,revision));`);
}

async function runMigration068(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    // Version 4 cached only whether a leg used cash. Its principal was also
    // its settlement amount. Null continues to identify that historical shape.
    await db.execAsync(`ALTER TABLE book_hawala_cash ADD COLUMN cash_in_minor INTEGER;
      ALTER TABLE book_hawala_cash ADD COLUMN cash_out_minor INTEGER;`);
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_068,
      Date.now(),
    );
  });
}

// The journal as the server last sent it, and hawalas that wait to be sent.
// They stay apart: a downloaded page can never overwrite unsent work, and an
// unsent row can never move the cursor. See docs/offline.md.
async function runMigration069(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`CREATE TABLE IF NOT EXISTS hawala_journal (
        vault_id TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL, record TEXT NOT NULL,
        PRIMARY KEY(vault_id,id));
      CREATE TABLE IF NOT EXISTS hawala_outbox (
        vault_id TEXT NOT NULL, id TEXT NOT NULL, account_id TEXT NOT NULL,
        created_at INTEGER NOT NULL, input TEXT NOT NULL, entries TEXT NOT NULL, request TEXT,
        status TEXT NOT NULL CHECK(status IN ('waiting','uncertain','refused')),
        reason TEXT, deferred INTEGER NOT NULL CHECK(deferred IN (0,1)),
        PRIMARY KEY(vault_id,id));`);
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_069,
      Date.now(),
    );
  });
}

// A hawala's account entries are signed and stay as they are. Only the words
// that a customer reads can change, and the server keeps those beside the
// ledger. This table holds them, and an entry always shows them, also when it
// arrives or is restored later. Write rows with INSERT OR REPLACE only.
// A hawala between two customers is a transfer too. Only its note may change,
// so its own two rules guard it and the one for transfers leaves it alone.
async function runMigration070(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`CREATE TABLE IF NOT EXISTS hawala_notes (
        vault_id TEXT NOT NULL, entry_id TEXT NOT NULL, note TEXT NOT NULL,
        PRIMARY KEY(vault_id,entry_id));
      DROP TRIGGER IF EXISTS immutable_transfer_entry;
      CREATE TRIGGER immutable_transfer_entry
        BEFORE UPDATE OF amount_afn,type,note,currency,created_at,deleted_at,is_deleted,relationship_id
        ON entries WHEN OLD.transfer_id IS NOT NULL AND OLD.hawala_id IS NULL
        BEGIN SELECT RAISE(ABORT,'Transfer entries must be reversed together'); END;
      DROP TRIGGER IF EXISTS immutable_hawala_entry;
      CREATE TRIGGER immutable_hawala_entry
        BEFORE UPDATE OF amount_afn,type,currency,created_at,deleted_at,is_deleted,relationship_id,
          receipt_method,transfer_id,transfer_side,hawala_id
        ON entries WHEN OLD.hawala_id IS NOT NULL
        BEGIN SELECT RAISE(ABORT,'Hawala entries are read-only'); END;
      CREATE TRIGGER IF NOT EXISTS immutable_hawala_note BEFORE UPDATE OF note ON entries
        WHEN OLD.hawala_id IS NOT NULL AND NEW.note IS NOT OLD.note AND NEW.note IS NOT
          (SELECT note FROM hawala_notes WHERE vault_id=OLD.vault_id AND entry_id=OLD.id)
        BEGIN SELECT RAISE(ABORT,'Hawala entries are read-only'); END;
      CREATE TRIGGER IF NOT EXISTS hawala_note_saved AFTER INSERT ON hawala_notes BEGIN
        UPDATE entries SET note=NEW.note
          WHERE id=NEW.entry_id AND vault_id=NEW.vault_id AND hawala_id IS NOT NULL;
      END;
      CREATE TRIGGER IF NOT EXISTS hawala_note_shown AFTER UPDATE OF hawala_id ON entries
        WHEN NEW.hawala_id IS NOT NULL BEGIN
        UPDATE entries SET note=(SELECT note FROM hawala_notes
            WHERE vault_id=NEW.vault_id AND entry_id=NEW.id)
          WHERE id=NEW.id AND EXISTS (SELECT 1 FROM hawala_notes
            WHERE vault_id=NEW.vault_id AND entry_id=NEW.id);
      END;`);
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_070,
      Date.now(),
    );
  });
}

async function runMigration066(db: SQLite.SQLiteDatabase): Promise<void> {
  const { recoverHawalaTallies, recoveryKey } = await import("./hawala-recovery");
  await db.withTransactionAsync(async () => {
    const books = await db.getAllAsync<{ vault_id: string }>(
      "SELECT DISTINCT vault_id FROM entries WHERE vault_id IS NOT NULL",
    );
    await db.execAsync("DROP TRIGGER IF EXISTS immutable_hawala_entry");
    for (const { vault_id } of books) {
      const records = await db.getAllAsync<{ event_id: string; payload_json: string }>(
        `
        SELECT l.event_id,l.payload_json FROM event_log l JOIN entries e
          ON e.vault_id=l.vault_id AND e.id=l.target_id
        WHERE l.vault_id=? AND l.event_type='entry_created' AND l.applied_at IS NOT NULL
          AND l.rejected_at IS NULL AND l.server_acked_at IS NOT NULL
          AND e.hawala_id IS NOT NULL AND json_valid(l.payload_json)
          AND json_extract(l.payload_json,'$.hawala_id')=e.hawala_id
          AND json_extract(l.payload_json,'$.entry_id')=e.id`,
        vault_id,
      );
      for (const { event_id, payload_json } of records) {
        const record = { event_id, payload: JSON.parse(payload_json) };
        try {
          await recoverHawalaTallies(db, vault_id, [record], true);
        } catch (error) {
          // One entry that can't be repaired here must never keep the whole book
          // closed. It stays as it is, and the next sync repairs it from the server.
          console.warn("[init] a hawala entry was left as it is:", error);
        }
      }
      await db.runAsync(
        "INSERT OR REPLACE INTO app_meta(key,value) VALUES(?,'pending')",
        recoveryKey(vault_id),
      );
    }
    await createHawalaGuards(db);
    await db.runAsync(
      "INSERT INTO schema_migrations(name,applied_at) VALUES (?,?)",
      MIGRATION_066,
      Date.now(),
    );
  });
}

async function getLocalSelfUserId(db: SQLite.SQLiteDatabase): Promise<string | null> {
  const row = await db.getFirstAsync<{ id: string }>(
    "SELECT id FROM users WHERE is_local_self = 1 LIMIT 1",
  );
  return row?.id ?? null;
}

async function findRelationshipIdForPerson(
  db: SQLite.SQLiteDatabase,
  personId: string,
): Promise<string | null> {
  // After migration_003 every active relationship is 'peer'; after migration_007
  // every relationship has vault_id NOT NULL. Filter both so we never hand back
  // a relationship from a different vault than the active one.
  const vaultId = getActiveVaultIdSync();
  const row = await db.getFirstAsync<{ id: string }>(
    `SELECT id FROM relationships
     WHERE user_b_id = ?
       AND vault_id  = ?
       AND archived_at IS NULL
     ORDER BY created_at DESC
     LIMIT 1`,
    personId,
    vaultId,
  );
  return row?.id ?? null;
}

/**
 * The person's active relationship in the ACTIVE vault — the id every entry
 * write and every tab link hangs off. Exported for lib/tabs/link.ts, which
 * needs the same resolution createEntry uses without re-deriving the query.
 */
export async function getActiveRelationshipIdForPerson(personId: string): Promise<string | null> {
  const db = await getDb();
  return findRelationshipIdForPerson(db, personId);
}

// Drops every kaata table and rebuilds them before releasing other callers.
// Lists both v0 (customers/shopkeeper) and v1 (users/relationships/etc)
// table names so the reset works against any historical schema state.
export function resetAllLocalData(opts: { keepLocalBackups?: boolean; freshInstallId?: string } = {}): Promise<void> {
  return changeDatabaseSchema(async (db) => {
    const { clearDeletionUndoTimers } = await import("./deletion-undo");
    clearDeletionUndoTimers();
    await dropLocalTables(db, opts.keepLocalBackups);
    setLocalSelfUserIdCache(null);
    const { ensureInstallIdOn } = await import("./install-id");
    const installId = await ensureInstallIdOn(db, opts.freshInstallId);
    setInstallIdCache(installId);
    await migrateDatabase(db, { installId });
  }, true);
}

async function dropLocalTables(db: SQLite.SQLiteDatabase, keepLocalBackups?: boolean) {
  await db.withTransactionAsync(() => db.execAsync(`
    DROP TABLE IF EXISTS vault_device_registry;
    DROP TABLE IF EXISTS sync_state;
    DROP TABLE IF EXISTS projection_conflicts;
    DROP TABLE IF EXISTS pending_invitations;
    DROP TABLE IF EXISTS vault_settings;
    DROP TABLE IF EXISTS event_log;
    DROP TABLE IF EXISTS entries;
    DROP TABLE IF EXISTS entries_new;
    DROP TABLE IF EXISTS tally_notes;
    DROP TABLE IF EXISTS tally_media_outbox;
    DROP TABLE IF EXISTS book_transactions;
    DROP TABLE IF EXISTS book_inventory;
    DROP TABLE IF EXISTS book_cashbook;
    DROP TABLE IF EXISTS book_hawala_cash;
    DROP TABLE IF EXISTS hawala_journal;
    DROP TABLE IF EXISTS hawala_outbox;
    DROP TABLE IF EXISTS hawala_notes;
    DROP TABLE IF EXISTS relationships;
    DROP TABLE IF EXISTS relationships_new;
    DROP TABLE IF EXISTS shop_profile;
    DROP TABLE IF EXISTS _old_shop_profile;
    DROP TABLE IF EXISTS vault_members_mirror;
    DROP TABLE IF EXISTS vault_member_profiles;
    DROP TABLE IF EXISTS customer_credit_limits;
    DROP TABLE IF EXISTS credit_alert_policies;
    DROP TABLE IF EXISTS customer_credit_limit_notifications;
    DROP TABLE IF EXISTS vault_member_credit_permissions;
    DROP TABLE IF EXISTS credit_mutation_baselines;
    DROP TABLE IF EXISTS kaata_credit_defaults;
    DROP TABLE IF EXISTS credit_admission_intents;
    DROP TABLE IF EXISTS customer_reminders;
    DROP TABLE IF EXISTS customer_groups;
    DROP TABLE IF EXISTS vaults;
    DROP TABLE IF EXISTS users;
    DROP TABLE IF EXISTS users_new;
    DROP TABLE IF EXISTS app_meta;
    DROP TABLE IF EXISTS schema_migrations;
    DROP TABLE IF EXISTS shopkeeper;
    DROP TABLE IF EXISTS _old_shopkeeper;
    DROP TABLE IF EXISTS customers;
    -- L27: these were omitted, so "Reset all data" left the previous identity's
    -- signed vault membership credentials (still-valid VMC blobs), revocation
    -- tombstones, and diagnostics rows behind on a supposedly-clean install —
    -- recoverable by anyone with the device. schema_migrations is dropped above,
    -- so migrations 011/016/017 recreate these (CREATE TABLE IF NOT EXISTS) fresh.
    DROP TABLE IF EXISTS vault_credentials;
    DROP TABLE IF EXISTS revocation_list;
    DROP TABLE IF EXISTS mem_samples;
    DROP TABLE IF EXISTS crash_outbox;
    -- Mutual tab (migration 028). tab_links holds per-party capability tokens:
    -- left behind, a previous identity's tabs stay READABLE AND WRITABLE from
    -- this device after "erase everything" — the L27 hole again, with money in
    -- it. tab_entries would otherwise cascade only if its parent row went.
    DROP TABLE IF EXISTS tab_entries;
    DROP TABLE IF EXISTS tab_settlements;
    DROP TABLE IF EXISTS tab_outbox;
    DROP TABLE IF EXISTS tab_failed_ops;
    DROP TABLE IF EXISTS tab_links;
    DROP TABLE IF EXISTS tab_books;
    -- settlements (migration 025) was never added here when it shipped
    -- (2026-07-27), so a wipe kept the previous identity's ruled-off chapter
    -- markers and re-attached them to any relationship id that matched.
    DROP TABLE IF EXISTS settlements;
  `));
  _resetActiveVaultIdCacheForReset();
  _resetAccountIdCacheForReset();
  // The rolling local backup is a complete copy of the ledger, in plaintext.
  // DROPping the tables above says nothing about it, so by default an "erase
  // everything" — account deletion, or the wipe offered when a different
  // account signs in — must take it too, or the previous ledger stays fully
  // readable on disk.
  //
  // keepLocalBackups is for the corruption-recovery screen, where the wipe is
  // clearing a DAMAGED ledger to make room for the server copy. There the
  // backup is still the user's fallback if the server turns out to have
  // nothing, so deleting it would spend their last option to perform a
  // recovery that hasn't succeeded yet.
  if (!keepLocalBackups) deleteLocalBackups();
  const { clearProductPhotoCache } =
    require("./product-photo-cache") as typeof import("./product-photo-cache");
  clearProductPhotoCache();
  (require("./tally-offline") as typeof import("./tally-offline")).clearTallyCache();
  const { clearSavedActivity } =
    require("./profile-activity-cache") as typeof import("./profile-activity-cache");
  clearSavedActivity();
}

// --- public API ---

export async function getLocalSelf(): Promise<Self | null> {
  const db = await getDb();
  // After migration 007 shop_profile is keyed by vault_id (no user_id).
  // Read the active vault's shop name when one exists; null otherwise.
  // The local-self user row is the device identity, shared across vaults.
  const vaultId = getActiveVaultIdSyncMaybe();
  if (vaultId) {
    // COALESCE to vaults.name so the home header NEVER blanks to the user's own
    // name when the active vault has no shop_profile row (or a null shop_name).
    // That happened after a partially-failed leave: the vaults row + name
    // survived but the shop_profile name didn't, so the switcher showed the
    // user's name instead of the kaata's. The vault's own name is the correct
    // fallback. (Matee: "switcher shows my name instead of the kaata name".)
    const row = await db.getFirstAsync<Self>(
      `SELECT u.id            AS user_id,
              u.display_name  AS name,
              u.phone_e164    AS phone,
              COALESCE(sp.shop_name, v.name) AS shop_name,
              v.name AS kaata_name
       FROM users u
       LEFT JOIN shop_profile sp ON sp.vault_id = ?
       LEFT JOIN vaults v        ON v.id = ?
       WHERE u.is_local_self = 1
       LIMIT 1`,
      vaultId,
      vaultId,
    );
    return row ?? null;
  }
  // No vault yet (brand-new install pre-onboarding). Return self user without
  // shop_name; onboarding will mint vault + shop_profile together.
  const row = await db.getFirstAsync<Self>(
    `SELECT u.id           AS user_id,
            u.display_name AS name,
            u.phone_e164   AS phone,
            NULL           AS shop_name
     FROM users u
     WHERE u.is_local_self = 1
     LIMIT 1`,
  );
  return row ?? null;
}

// Self-heal a dangling active-vault pointer on launch. If app_meta.active_vault_id
// points at a vault that no longer exists or has been archived (e.g. left behind
// by a partially-failed leave/archive), switch to the most-recently-updated
// surviving non-archived vault, or clear the pointer when none remain. Idempotent
// + ZERO-DATA-LOSS: it only moves/clears the active POINTER, never deletes ledger
// data, and is a no-op in the normal case (pointer already valid + active).
export async function healActiveVaultId(): Promise<void> {
  const activeId = getActiveVaultIdSyncMaybe();
  if (!activeId) return; // pre-onboarding or already clear — nothing to heal
  const db = await getDb();
  const row = await db.getFirstAsync<{ id: string; archived_at: number | null }>(
    "SELECT id, archived_at FROM vaults WHERE id = ?",
    activeId,
  );
  let reason: string | null = null;
  if (!row) reason = "missing";
  else if (row.archived_at != null) reason = "archived";
  else {
    // The vault exists + isn't archived, but did I LEAVE it? (revoked
    // membership for my id and no active row.) A left-but-still-active vault
    // would otherwise stay "open" in the app even though it's gone from the
    // switcher list. (Matee: "I leave a kaata ... but it still opened in the
    // app".) Self-heals the already-stuck state on the next launch.
    const candidates = await resolveAccountIdCandidates(getAccountIdSync());
    if (candidates.length > 0) {
      const ph = candidates.map(() => "?").join(",");
      const active = await db.getFirstAsync(
        `SELECT 1 FROM vault_members_mirror
          WHERE vault_id = ? AND account_id IN (${ph}) AND revoked_at IS NULL LIMIT 1`,
        activeId,
        ...candidates,
      );
      if (!active) {
        const revoked = await db.getFirstAsync(
          `SELECT 1 FROM vault_members_mirror
            WHERE vault_id = ? AND account_id IN (${ph}) AND revoked_at IS NOT NULL LIMIT 1`,
          activeId,
          ...candidates,
        );
        if (revoked) reason = "left";
      }
    }
  }
  if (!reason) return; // valid + active + still a member — common case, no-op
  if (__DEV__) console.warn(`[heal] active vault ${activeId} is ${reason} — repairing`);
  // Pick the next valid vault to land on — listActiveVaults already excludes
  // archived AND left vaults, so this never re-selects a bad one.
  const next = (await listActiveVaults("recent")).find((v) => v.id !== activeId);
  if (next) {
    await setActiveVaultId(next.id);
  } else {
    await clearActiveVaultId();
  }
}

/** Identify the single, unused book created when a phone was set up offline. */
export async function isUnregisteredSetupVaultEmpty(vaultId: string): Promise<boolean> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ id: string }>(
    `SELECT v.id FROM vaults v
      WHERE v.id = ? AND v.is_default = 1 AND v.archived_at IS NULL
        AND v.account_id IS NULL AND v.registered_with_server_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM vaults WHERE id <> v.id)
        AND NOT EXISTS (SELECT 1 FROM relationships WHERE vault_id = v.id)
        AND NOT EXISTS (SELECT 1 FROM entries WHERE vault_id = v.id)
        AND NOT EXISTS (SELECT 1 FROM customer_groups WHERE vault_id = v.id)
        AND NOT EXISTS (SELECT 1 FROM tab_links WHERE vault_id = v.id)
        AND NOT EXISTS (SELECT 1 FROM book_transactions WHERE vault_id = v.id)
        AND NOT EXISTS (SELECT 1 FROM book_inventory WHERE vault_id = v.id)
        AND NOT EXISTS (SELECT 1 FROM book_cashbook WHERE vault_id = v.id)
        AND NOT EXISTS (SELECT 1 FROM book_hawala_cash WHERE vault_id = v.id)
        AND NOT EXISTS (SELECT 1 FROM hawala_outbox WHERE vault_id = v.id)
        AND NOT EXISTS (
          SELECT 1 FROM event_log WHERE vault_id = v.id AND event_type NOT IN (
            'shop_profile_updated', 'vault_setting_set', 'vault_member_added', 'vault_device_added'
          )
        )`,
    vaultId,
  );
  return row != null;
}

export async function createSelfProfile(
  name: string,
  shopName: string,
  phone?: string | null,
  currency?: string | null,
  enabledCurrencies?: readonly string[],
  useCase?: KaataUse,
): Promise<void> {
  // Creates the local-self user and, when a kaata name is supplied, mints the
  // shopkeeper's first vault in the SAME transaction. The onboarding kaata
  // step (app/onboarding/kaata.tsx) is the caller that passes a non-empty
  // shopName + currency; a vault is minted ONLY then (see shouldMintVault
  // below). Callers that pass "" create just the local-self user (e.g. a
  // pair/restore flow that mints its own vaults). Currency defaults to AFN;
  // omitted enabledCurrencies keeps that single denomination enabled.
  //
  // Phone is OPTIONAL — no OTP gate, no verification. It's stored in
  // users.phone_e164 for future "search your contacts to add a person"
  // matching but doesn't gate any flow.
  const trimmedName = name.trim();
  const trimmedShop = (shopName ?? "").trim();
  // Normalize HERE, not just in the calling screen: users.phone_e164 is the
  // canonical identity column, and createPerson/updatePerson enforce E.164
  // inside the data layer. Leaving the self path to caller convention meant a
  // raw string ("0700 123 456") could reach the column — which is exactly what
  // happened before the screens started normalizing. An unnormalizable value
  // is stored as NULL rather than as garbage: the phone is optional and
  // gates nothing, so a silent drop beats a poisoned identity key.
  const rawPhone = (phone ?? "").trim();
  const trimmedPhone = rawPhone ? (normalizePhone(rawPhone) ?? "") : "";
  if (!trimmedName) {
    throw new Error("createSelfProfile: name is required");
  }
  // Only used when shouldMintVault (i.e. a non-empty shopName was supplied).
  const effectiveShopName = trimmedShop || "My kaata";
  const effectiveCurrency = (currency ?? "").trim() || "AFN";
  const initialCurrencies = validateInitialVaultCurrencies(effectiveCurrency, enabledCurrencies);
  const creatingAccountId = getAccountIdSync();
  const db = await getDb();
  const now = Date.now();
  const userId = Crypto.randomUUID();
  // Brand-new install: migration 007 skipped minting a default vault, so
  // onboarding completion mints it here in the same transaction that
  // creates the local-self user + shop_profile. Mid-onboarding upgraders
  // already have a vault (migration 007 minted it from the existing
  // local_self row); skip the vault mint in that case.
  const existingVaultId = await getActiveVaultId();
  let vaultId = existingVaultId;

  // Only an explicitly supplied kaata name mints a book. Identity-only and
  // pair/restore callers pass "" and keep no book; returning onboarding users
  // preserve an existing active vault and its settings.
  const shouldMintVault = !existingVaultId && trimmedShop.length > 0;

  // M4: the owner's device pubkey is the mesh trust anchor for every vault.
  // Only needed when we actually touch a vault (mint a new one or backfill an
  // existing one's anchor); a vault-less fresh account skips it entirely.
  // ensureDeviceKey runs OUTSIDE the txn so a throw aborts before any write.
  let trustAnchorPubkey: string | null = null;
  if (shouldMintVault || existingVaultId) {
    const deviceKey = await import("./mesh/device-key");
    try {
      await deviceKey.ensureDeviceKey({ interactive: true });
    } catch (err) {
      // Same typed surface as applyEvent, so the onboarding screen shows the
      // "couldn't prepare a secure save" copy instead of the generic one.
      if (err instanceof deviceKey.DeviceKeyUnavailableError) {
        const { EventSigningUnavailableError } = await import("./event-log");
        throw new EventSigningUnavailableError(
          `device signing key unavailable (${err.reason}): ${err.message}`,
        );
      }
      throw err;
    }
    const pk = deviceKey.getDevicePubkey();
    if (!pk) {
      throw new Error(
        "createSelfProfile: device pubkey unavailable after ensureDeviceKey — cannot create an anchor-less vault",
      );
    }
    trustAnchorPubkey = pk;
  }

  const priorSelf = shouldMintVault
    ? await db.getFirstAsync<{ id: string }>("SELECT id FROM users WHERE is_local_self=1 LIMIT 1")
    : null;
  const authorUserId = priorSelf?.id ?? userId;
  if (shouldMintVault) vaultId = Crypto.randomUUID();
  const writeProfile = async () => {
    if (shouldMintVault && (await getAppMetaInTx(db, "active_vault_id")))
      throw new Error("An active Kaata was created before this save");
    // Save with the self row. Recovery and pairing don't choose a new layout.
    if (useCase) await setAppMetaInTx(db, KAATA_USE_KEY, useCase);
    // Idempotent self: a prior flow may have already created the local-self row —
    // notably a cloud restore that minted it (lib/recovery.ts ensureLocalSelfForRestore)
    // before the user backed out via "Start fresh". Reuse + update that row rather
    // than inserting a SECOND is_local_self=1 row (which would orphan one of them).
    const existingSelf = await db.getFirstAsync<{ id: string }>(
      "SELECT id FROM users WHERE is_local_self = 1 LIMIT 1",
    );
    if (shouldMintVault && (existingSelf?.id ?? userId) !== authorUserId)
      throw new Error("Local self changed before creating Kaata");
    if (existingSelf) {
      await db.runAsync(
        "UPDATE users SET display_name = ?, phone_e164 = ?, updated_at = ? WHERE id = ?",
        trimmedName,
        trimmedPhone || null,
        now,
        existingSelf.id,
      );
    } else {
      await db.runAsync(
        "INSERT INTO users (id, phone_e164, display_name, is_local_self, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)",
        userId,
        trimmedPhone || null,
        trimmedName,
        now,
        now,
      );
    }

    if (shouldMintVault) {
      if (!vaultId) throw new Error("New Kaata identity is unavailable");
      await db.runAsync(
        `INSERT INTO vaults
           (id, name, currency, created_at, updated_at, archived_at,
            is_default, account_id, registered_with_server_at,
            vault_epoch, hlc_logical, hlc_wall_ms,
            vault_trust_anchor_pubkey)
         VALUES (?, ?, ?, ?, ?, NULL, 1, NULL, NULL, 0, 0, 0, ?)`,
        vaultId,
        effectiveShopName,
        effectiveCurrency,
        now,
        now,
        trustAnchorPubkey, // non-null when shouldMintVault (set above)
      );
      await setAppMetaInTx(db, "active_vault_id", vaultId);
      await setAppMetaInTx(db, "default_vault_id", vaultId);
      // shop_profile row for the just-minted vault, seeded with the name.
      await db.runAsync(
        `INSERT OR REPLACE INTO shop_profile
           (vault_id, owner_name, shop_name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
        vaultId,
        trimmedName,
        effectiveShopName,
        now,
        now,
      );
    } else if (existingVaultId && trustAnchorPubkey) {
      // Backfill the trust anchor on a pre-existing vault row that was
      // minted before the anchor column existed (e.g. a mid-onboarding
      // upgrader from migration 007's bootstrap vault). COALESCE keeps an
      // existing non-NULL value so a re-run of onboarding doesn't clobber
      // an already-anchored vault. The existing vault keeps its own
      // shop_profile (don't overwrite it here).
      await db.runAsync(
        `UPDATE vaults
            SET vault_trust_anchor_pubkey = COALESCE(vault_trust_anchor_pubkey, ?)
          WHERE id = ?`,
        trustAnchorPubkey,
        vaultId,
      );
    }
    // Fresh account with no kaata name: only the local-self user row is
    // written — no vault, no shop_profile. (The user creates a kaata later.)
  };
  if (shouldMintVault) {
    if (!vaultId || !trustAnchorPubkey) throw new Error("New Kaata identity is unavailable");
    await createVaultWithCurrencies(
      {
        vaultId,
        currency: effectiveCurrency,
        enabledCurrencies: initialCurrencies,
        expectedSignerPubkey: trustAnchorPubkey,
        authorUserId,
        accountId: creatingAccountId,
        ownerDisplayName: trimmedName,
      },
      writeProfile,
    );
  } else {
    await db.withTransactionAsync(writeProfile);
  }

  // M4: no self-VMC issuance. Trust comes from the atomic genesis
  // vault_member_added above — the chain fold implicitly binds
  // this anchor device from it. The owner participates in the mesh
  // immediately via the chain handshake.

  // Prime the in-memory caches so the first event append works immediately.
  if (vaultId) setActiveVaultIdCache(vaultId);
  await refreshLocalSelfUserIdCache();

  // Emit a shop_profile_updated event so the initial shop_name + owner_name
  // are reconstructable from event_log alone. Without this a wipe-and-replay
  // (or a Phase 3 second-device restore-from-log) ends up with NO shop_profile
  // row for the vault, because the INSERT above is a direct projection write
  // outside the event log. The event projection applier UPDATEs the existing
  // row idempotently, so emitting this AFTER the initial INSERT is safe (the
  // event becomes the canonical write-history record; the INSERT is just the
  // initial value seed).
  //
  // The local-self person is intentionally NOT emitted as a person_added —
  // person_added events carry a relationship which the local-self has none of
  // (it's the "user_a" side of every relationship, not a customer). Because of
  // that, the self never reaches the server and the server stores every
  // relationship with user_a_id="" — so a cloud restore mints a FRESH self row
  // (lib/recovery.ts ensureLocalSelfForRestore) and remaps that empty ref to it;
  // the device's self users.id is device-local and not preserved across reinstall.
  if (shouldMintVault && vaultId) {
    try {
      await appendShopProfileUpdated({
        vaultId,
        changes: { shop_name: effectiveShopName, owner_name: trimmedName },
      });
    } catch (err) {
      // Best-effort: a transient failure here means the event log is missing
      // the initial shop_name (recoverable on next updateSelfProfile call),
      // not a data-integrity disaster. Don't fail onboarding for this.
      console.warn("[db] createSelfProfile: shop_profile_updated emit failed", err);
    }
  }

  // New-vault owner genesis and initial currency settings were signed and
  // committed with the profile above, before any post-commit work can run.

  // Push the freshly-created identity to the backend right now. The only other
  // check-in triggers are cold launch + throttled foreground, so without this an
  // offline (not-signed-in) user who onboards mid-session stays "not onboarded"
  // with no name/phone on the admin dashboard until their NEXT launch — the
  // launch check-in already ran while getLocalSelf() was still null. Synchronous
  // + best-effort: no-ops if BackgroundCheckIn isn't mounted or the device is
  // offline (the next online check-in self-heals because the self now exists).
  requestImmediateCheckIn();
}

// Updates the local-self user's display name and shop name. Both can be
// edited independently. In Phase 2:
//   - Display name update routes through the person_renamed event applier
//     so the projection rebuild path stays consistent.
//   - Shop profile update routes through shop_profile_updated, keyed by
//     vault_id (migration 007 collapsed the singleton id=1 row).
//
// Setting shopName to null/"" is treated as "no change to shop_name" since
// shop_profile is now an always-present row per vault — clearing the name
// is not a user gesture the UI supports.
export async function updateSelfProfile(
  name: string,
  shopName: string | null,
  phone?: string | null,
): Promise<void> {
  const db = await getDb();
  const self = await getLocalSelfUserId(db);
  if (!self) throw new Error("local user not yet created");
  // Personal identity remains editable even while viewing a read-only kaata.
  // Authorized ledger renames still use the event log; restricted roles keep
  // this device's own self name locally, while Account saves its cloud profile.
  const vaultId = getActiveVaultIdSyncMaybe();
  const previousSelf = await db.getFirstAsync<{ display_name: string | null }>(
    "SELECT display_name FROM users WHERE id = ? AND is_local_self = 1",
    self,
  );

  // Phone is device-local self identity (users.phone_e164, set directly at
  // onboarding, not event-sourced). `undefined` = leave unchanged; null/"" =
  // clear. Normalized here so E.164 is an invariant of the column rather than
  // a convention each caller has to remember (see createSelfProfile).
  if (phone !== undefined) {
    const nextPhone = phone ? normalizePhone(phone) : null;
    await db.runAsync(
      "UPDATE users SET phone_e164 = ?, updated_at = ? WHERE id = ?",
      nextPhone,
      Date.now(),
      self,
    );
  }

  if (previousSelf?.display_name !== name) {
    let deviceLocal = !vaultId;
    if (vaultId) {
      const { readVaultRole, canPerformAction } = await import("./use-vault-role");
      deviceLocal = !canPerformAction(
        await readVaultRole(vaultId, getAccountIdSync()),
        "person.rename",
      );
      if (!deviceLocal) {
        try {
          await appendPersonRenamed({ userId: self, vaultId, name });
        } catch (err) {
          // A demotion may commit after the preflight. The gate still refuses
          // the ledger event; only this phone's own identity may be updated.
          if (
            err instanceof RoleGateRejectionError &&
            err.reason === "insufficient_role" &&
            err.required_role === "editor"
          ) {
            deviceLocal = true;
          } else {
            throw err;
          }
        }
      }
    }
    if (deviceLocal) {
      await db.runAsync(
        "UPDATE users SET display_name = ?, updated_at = ? WHERE id = ? AND is_local_self = 1",
        name,
        Date.now(),
        self,
      );
    }
  }

  // Shop name update — only emit when there's a vault + a non-empty value
  // different from current. (The Account screen passes null; shop/kaata name is
  // edited in Manage-this-Kaata.)
  if (vaultId && shopName && shopName.length > 0) {
    const current = await db.getFirstAsync<{ shop_name: string | null }>(
      "SELECT shop_name FROM shop_profile WHERE vault_id = ?",
      vaultId,
    );
    if (!current) {
      // Migration 007 + onboarding both create a row for the active vault.
      // If somehow missing, insert a minimal row first so the event applier
      // has something to UPDATE — then ROUTE THROUGH THE EVENT LOG so a
      // replay/restore reconstructs the same shop_name. Skipping the event
      // here would break the "event log is the source of truth" contract.
      const now = Date.now();
      await db.runAsync(
        `INSERT INTO shop_profile (vault_id, owner_name, shop_name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
        vaultId,
        name,
        shopName,
        now,
        now,
      );
      await appendShopProfileUpdated({
        vaultId,
        changes: { shop_name: shopName, owner_name: name },
      });
    } else if ((current.shop_name ?? "") !== shopName) {
      await appendShopProfileUpdated({
        vaultId,
        changes: { shop_name: shopName, owner_name: name },
      });
    }
  }
}

// A rejected preflight must roll back the transaction and still give the
// caller the same structured result as an ordinary validation failure.
class PersonPhoneConflict extends Error {
  constructor(readonly result: Extract<CreatePersonResult, { ok: false }>) {
    super(result.error);
  }
}

// Creates a person with a single 'peer' relationship via event-sourced
// person_added (Phase 2). Return type unchanged.
//
// Name is supplied as first + last (matching the phone Contacts app); kaata
// stores a single display_name, so we join here and split again only for the
// phone-book write. lastName is optional (single-word names are normal).
//
// Names are display labels. Customers in different books may have the same
// number, and a book can have multiple customers with the same name.
export async function createPerson(
  firstName: string,
  lastName: string | null,
  phone: string | null,
  countryCode?: string,
  options?: { note?: string | null; customerNumber?: string | null },
): Promise<CreatePersonResult> {
  const note = options?.note === undefined ? undefined : normalizeCustomerNote(options.note);
  // Capture the destination before the first await, even for a name-only save.
  const vaultId = getActiveVaultIdSync();
  const accountId = getAccountIdSync();
  const sessionAccount = getSessionAccountIdSync();
  const installId = getInstallIdSync();
  const selfId = getLocalSelfUserIdSync();
  const assertScope = () => {
    if (
      getActiveVaultIdSyncMaybe() !== vaultId ||
      getAccountIdSync() !== accountId ||
      getSessionAccountIdSync() !== sessionAccount ||
      getInstallIdSync() !== installId ||
      getLocalSelfUserIdSync() !== selfId
    )
      throw new Error("Contact creation changed scope");
  };
  const db = await getDb();
  assertScope();
  const localSelf = await getLocalSelfUserId(db);
  assertScope();
  if (!localSelf) throw new Error("local user not yet created");
  if (localSelf !== selfId) throw new Error("Contact creation changed scope");
  const name = joinName(firstName, lastName);
  const phoneE164 = phone ? normalizePhone(phone, countryCode) : null;
  if (phone && !phoneE164) return { ok: false, error: "phone_invalid" };
  const checkPhone = async (tx: SQLite.SQLiteDatabase) => {
    if (!phoneE164) return;
    // Check the owner separately, even when this is the first relationship.
    const self = await tx.getFirstAsync<{ phone_e164: string | null }>(
      "SELECT phone_e164 FROM users WHERE id = ? AND is_local_self = 1",
      localSelf,
    );
    if (!self) throw new Error("Contact creation changed scope");
    if (self.phone_e164 === phoneE164)
      throw new PersonPhoneConflict({ ok: false, error: "phone_is_self" });
    const existing = await findPhoneConflictInVault(phoneE164, vaultId, null, tx);
    if (existing) throw new PersonPhoneConflict({ ok: false, error: "phone_conflict", existing });
  };

  const id = Crypto.randomUUID();
  let customerNumber: string | null | undefined;
  try {
    // Fail fast before opening the signer. Even this read must wait for any
    // in-progress projection, since the shared connection can see rows that
    // may still roll back. Recheck inside person_added in case of a later save.
    if (phoneE164) {
      const { applyEventMutex } = require("./projection") as typeof import("./projection");
      await applyEventMutex.runExclusive(() => checkPhone(db));
    }
    assertScope();
    const saved = await appendPersonAdded({
      userId: id,
      relationshipId: Crypto.randomUUID(),
      name,
      phoneE164,
      vaultId,
      note,
      customerNumber: options?.customerNumber,
      preflight: checkPhone,
    });
    customerNumber = saved.customerNumber;
  } catch (error) {
    if (!(error instanceof PersonPhoneConflict)) throw error;
    assertScope();
    return error.result;
  }

  // Keep the phone book "one with" the app: best-effort, fire-and-forget, deduped.
  // Never blocks/affects the ledger result (Matee: "adding contacts should add it
  // in phone"). A phone contact tapped from the inline list already exists, so
  // the upsert finds it by number and leaves it alone — NO expectedExistingName
  // is passed here, which is what makes the create path unable to rename an
  // existing card. Only an explicit edit (updatePerson) may do that.
  void upsertPersonInPhoneBook(firstName, lastName, phoneE164).catch(() => {});

  await bumpUsageCounter("customers_added");
  return customerNumber === undefined ? { ok: true, id } : { ok: true, id, customerNumber };
}

// ---- mutual-tab read-site integration (docs/mutual-tab-design.md §4.3) ----
//
// A contact with an OPEN tab link reads its balance from the tab cache, not
// from its local entries (D8: the opening entry already carries their sum;
// counting both doubles it). The LEFT JOIN below is 0..1 per relationship
// (idx_tab_links_open_rel), so it never multiplies the entries join, and for
// an unlinked contact every tl.* column is NULL and each CASE falls to the
// pre-existing expression — the numbers are byte-identical to before 028.

/** Row shape the people queries return before finishTabColumns folds the
 *  local-vs-tab "newest entry" pair into last_entry_at / last_entry_type. */
type RawPersonRow = PersonWithBalance & {
  tab_last_at: number | null;
  tab_last_direction: TabDirection | null;
  tab_role: "a" | "b" | null;
  selection_debt_count?: number;
  selection_credit_count?: number;
  selection_debt_minor?: number;
  selection_credit_minor?: number;
};

// The opening copied into an unaccepted invitation is never another tally.
// After cancellation it can stay in sync history for auditing, including when
// the customer has no private entries to trigger retainedPrivateHistorySql.
const hiddenSharedOpeningSql = (entry: "tn" | "te") =>
  `(${retainedPrivateHistorySql()} OR (${entry}.voided_by_entry_id IS NOT NULL AND ${releasedPrivateHistorySql()}))`;

// During replay only the relationships with unfinished work are uncertain.
const TAB_UNSYNCED_SQL = `CASE WHEN (CASE (
              SELECT value FROM app_meta WHERE key='vault_restore:' || r.vault_id)
              WHEN 'downloading' THEN 1
              ELSE r.id IN (${WAITING_RELATIONSHIPS_SQL}) END)
            OR tl.tab_id IS NOT NULL AND ((${unknownHistorySql()}) OR EXISTS (
              SELECT 1 FROM tab_links history WHERE history.vault_id=tl.vault_id
                AND history.relationship_id=tl.relationship_id AND history.currency=tl.currency
                AND history.last_synced_at IS NULL)) THEN 1 ELSE 0 END AS tab_unsynced`;

// A same-day bill has a recording time as well as its noon UTC business-day
// marker. Only Home's recency uses that time. Skip parsing ordinary tallies.
const lastTallyMomentSql = (alias: string) => `CASE
  WHEN ${alias}.created_at % 86400000 <> 43200000 THEN ${alias}.created_at
  WHEN json_extract(${alias}.field_hlcs,'$.bill_balance') IS NOT NULL
   AND date(${entryRecordedAtSql(alias)}/1000,'unixepoch','localtime') =
       date(${alias}.created_at/1000,'unixepoch')
  THEN ${entryRecordedAtSql(alias)} ELSE ${alias}.created_at END`;

/** The tab-aware SELECT columns shared by selectAllPeopleRaw and getPerson. */
const TAB_PERSON_COLUMNS = `
            tl.tab_id AS tab_id,
            ${sharedCustomerSql} AS shared_for_list,
            EXISTS(SELECT 1 FROM tab_outbox co WHERE co.tab_id=tl.tab_id AND co.vault_id=tl.vault_id AND co.op='close') AS tab_close_pending,
            tl.other_account_name AS tab_account_name,
            CASE WHEN tl.tab_id IS NULL THEN 0 ELSE
              (SELECT COUNT(*) FROM tab_entries tp
                WHERE tp.tab_id = tl.tab_id AND tp.created_by <> tl.role
                  AND tp.status = 'pending' AND tp.kind <> 'void'
                  AND tp.voided_by_entry_id IS NULL)
            END AS tab_pending,
            (SELECT COUNT(*) FROM tab_entries tp
              JOIN tab_links pl ON pl.tab_id=tp.tab_id
              WHERE pl.vault_id=tl.vault_id AND pl.relationship_id=tl.relationship_id AND pl.currency=tl.currency AND tp.kind <> 'void'
                AND tp.voided_by_entry_id IS NULL
                AND NOT (tp.kind='opening' AND ${retainedPrivateHistorySql("pl")})
                AND (tp.status = 'pending' OR tp.local_pending <> 0
                  OR COALESCE(tp.local_action_pending, 0) <> 0)) AS tab_pending_count,
            (SELECT ${tabBalanceSql("tl.role", "te")} FROM tab_entries te WHERE te.tab_id = tl.tab_id) / 100.0 AS tab_recorded_balance,
            (${effectiveConfirmedBalanceSql()}) / 100.0 AS tab_confirmed_balance,
            (${effectivePendingBalanceSql()}) / 100.0 AS tab_pending_balance,
            tl.closed_at AS tab_closed_at,
            CASE WHEN tl.other_joined_at IS NOT NULL THEN 1 ELSE 0 END AS tab_other_joined,
            tl.invitation_declined_at AS tab_invitation_declined_at,
             tl.invitation_expires_at AS tab_invitation_expires_at,
            ${TAB_UNSYNCED_SQL},
            (SELECT MAX(tn.occurred_at) FROM tab_entries tn
              WHERE tn.tab_id = tl.tab_id AND tn.kind <> 'void'
                AND NOT (tn.kind='opening' AND ${hiddenSharedOpeningSql("tn")})) AS tab_last_at,
            (SELECT tn.direction FROM tab_entries tn
              WHERE tn.tab_id = tl.tab_id AND tn.kind <> 'void'
                AND tn.voided_by_entry_id IS NULL
                AND NOT (tn.kind='opening' AND ${hiddenSharedOpeningSql("tn")})
              ORDER BY tn.occurred_at DESC, tn.created_at DESC, tn.id DESC
              LIMIT 1) AS tab_last_direction,
            tl.role AS tab_role`;

/**
 * A participating shared period absorbs earlier private entries even after
 * closing. An untouched invitation does not: its pending opening proposes
 * money already recorded in the private book. Older acknowledged periods
 * remain until a later opening is acknowledged, in server binding order.
 */
const PERSON_BALANCE_SQL = `
            CASE WHEN tl.tab_id IS NOT NULL THEN
              (${effectiveFinancialBalanceSql()})
              + ${signedEntryMinorSumSql("e", privateEntryCurrentSql("e"))}
            ELSE (${signedEntryMinorSumSql("e")}) END / 100.0 AS balance`;

/**
 * The contact's tab, open or closed — closed ones still own their history
 * (see PERSON_BALANCE_SQL), so the read sites must not filter them out. One
 * row per relationship: the open link if there is one (the partial unique
 * index guarantees at most one), else the most recently linked closed one.
 * `(x IS NULL)` is 1/0 in SQLite, so DESC sorts the open link first.
 */
const tabLinkJoin = (
  currencyCode: string,
) => `LEFT JOIN tab_links tl ON tl.vault_id=r.vault_id AND tl.tab_id = (
       SELECT t2.tab_id FROM tab_links t2
        WHERE t2.relationship_id = r.id AND t2.vault_id = r.vault_id AND t2.currency=${currencySqlLiteral(currencyCode)}
        ORDER BY (t2.closed_at IS NULL) DESC, CAST(t2.history_order AS INTEGER) DESC, t2.linked_at DESC
        LIMIT 1)`;

const financialTabLinkJoin = (
  currencyCode: string,
) => `LEFT JOIN tab_links ftl ON ftl.vault_id=r.vault_id AND ftl.tab_id = (
       SELECT f.tab_id FROM tab_links f WHERE f.relationship_id=r.id AND f.vault_id=r.vault_id
         AND f.currency=${currencySqlLiteral(currencyCode)} AND NOT ${unjoinedInvitationSql("f")}
       ORDER BY CAST(f.history_order AS INTEGER) DESC,f.linked_at DESC,f.tab_id DESC LIMIT 1)`;

/** A new empty shared period does not reopen older, explicitly cleared rows.
 * Each source sequence must retain its own marker. An acknowledged zero opening
 * is only a handover: unlike a nonzero opening or one explicitly settled itself,
 * it cannot erase an older unsettled chapter merely by checkpointing its zero. */
const carriedSharedSettlementSql = `
  EXISTS (SELECT 1 FROM tab_settlements marker JOIN tab_links history ON history.tab_id=marker.tab_id
    WHERE history.vault_id=tl.vault_id AND history.relationship_id=tl.relationship_id AND history.currency=tl.currency)
  AND NOT (${unknownHistorySql()})
  AND NOT EXISTS (SELECT 1 FROM tab_links history
    WHERE history.vault_id=tl.vault_id AND history.relationship_id=tl.relationship_id AND history.currency=tl.currency
      AND history.last_synced_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM tab_entries pending JOIN tab_links history ON history.tab_id=pending.tab_id
    WHERE history.vault_id=tl.vault_id AND history.relationship_id=tl.relationship_id AND history.currency=tl.currency
      AND (pending.seq IS NULL OR pending.seq<=0 OR pending.local_pending<>0 OR COALESCE(pending.local_action_pending,0)<>0))
  AND NOT EXISTS (SELECT 1 FROM tab_entries uncleared JOIN tab_links history ON history.tab_id=uncleared.tab_id
    WHERE history.vault_id=tl.vault_id AND history.relationship_id=tl.relationship_id AND history.currency=tl.currency
      AND NOT (uncleared.kind='opening' AND uncleared.amount_minor=0
        AND uncleared.status IN ('accepted','recorded') AND uncleared.voided_by_entry_id IS NULL)
      AND NOT EXISTS (SELECT 1 FROM tab_settlements marker
        WHERE marker.tab_id=uncleared.tab_id AND marker.through_seq>=uncleared.seq)
      AND NOT EXISTS (SELECT 1 FROM tab_links checkpoint JOIN tab_entries opening ON opening.tab_id=checkpoint.tab_id
        WHERE checkpoint.vault_id=tl.vault_id AND checkpoint.relationship_id=tl.relationship_id AND checkpoint.currency=tl.currency
          AND CAST(checkpoint.history_order AS INTEGER)>CAST(history.history_order AS INTEGER)
          AND opening.kind='opening' AND opening.status IN ('accepted','recorded') AND opening.voided_by_entry_id IS NULL
          AND opening.local_pending=0 AND COALESCE(opening.local_action_pending,0)=0
          AND (opening.amount_minor<>0 OR EXISTS(SELECT 1 FROM tab_settlements marker
            WHERE marker.tab_id=opening.tab_id AND marker.through_seq>=opening.seq))))`;

/** The same deliberate-clearance classification serves Home and detail.
 * Source sequences keep their own markers across relinks. Private rows created
 * after the last explicitly marked shared binding cannot inherit its clearance
 * merely because a later empty binding moved the monetary cutover. */
const personSettledSql = (currencyCode: string) => `CASE
  WHEN EXISTS (SELECT 1 FROM tab_entries tp JOIN tab_links pl ON pl.tab_id=tp.tab_id
    WHERE pl.vault_id=r.vault_id AND pl.relationship_id=r.id AND pl.currency=${currencySqlLiteral(currencyCode)}
      AND tp.kind<>'void' AND tp.voided_by_entry_id IS NULL
      AND (tp.status='pending' OR tp.local_pending<>0 OR COALESCE(tp.local_action_pending,0)<>0
           OR tp.removal_state='pending' OR tp.proposal_json IS NOT NULL)
      AND NOT (tp.kind='opening' AND ${retainedPrivateHistorySql("pl")})) THEN 0
  WHEN ftl.tab_id IS NOT NULL
   AND ((${effectiveFinancialBalanceSql()})
        + ${signedEntryMinorSumSql("e", privateEntryCurrentSql("e"))}) = 0
   AND (${carriedSharedSettlementSql})
   AND NOT EXISTS (SELECT 1 FROM tab_entries te WHERE te.tab_id = ftl.tab_id
        AND (te.seq IS NULL OR te.seq <= 0 OR te.local_pending <> 0 OR te.local_action_pending <> 0
             OR (te.kind <> 'void' AND te.voided_by_entry_id IS NULL AND te.status = 'pending')))
   AND NOT EXISTS (SELECT 1 FROM tab_outbox o JOIN tab_links ol ON ol.tab_id=o.tab_id AND ol.vault_id=o.vault_id
        WHERE ol.vault_id=r.vault_id AND ol.relationship_id=r.id AND ol.currency=${currencySqlLiteral(currencyCode)})
   AND NOT EXISTS (SELECT 1 FROM entries le WHERE le.relationship_id = r.id
        AND +le.vault_id = r.vault_id AND le.deleted_at IS NULL AND ${entryCurrencyMatchesSql("le", currencyCode)} AND ${privateEntryCurrentSql("le")})
   AND NOT EXISTS (SELECT 1 FROM entries le WHERE le.relationship_id=r.id
        AND +le.vault_id=r.vault_id AND le.deleted_at IS NULL AND ${entryCurrencyMatchesSql("le", currencyCode)}
        AND ${entryRecordedAtSql("le")} > COALESCE((SELECT marked.linked_at FROM tab_links marked
          WHERE marked.vault_id=r.vault_id AND marked.relationship_id=r.id AND marked.currency=${currencySqlLiteral(currencyCode)}
            AND NOT ${unjoinedInvitationSql("marked")}
            AND EXISTS(SELECT 1 FROM tab_settlements s WHERE s.tab_id=marked.tab_id)
          ORDER BY CAST(marked.history_order AS INTEGER) DESC,marked.linked_at DESC,marked.tab_id DESC LIMIT 1),-1))
  THEN 1
  WHEN ftl.tab_id IS NULL
   AND ${signedEntryMinorSumSql("e")} = 0
   AND (SELECT MAX(s.settled_at_ms) FROM settlements s
         WHERE s.relationship_id = r.id AND s.vault_id = r.vault_id AND ${entryCurrencyMatchesSql("s", currencyCode)})
       >= COALESCE(MAX(CASE WHEN e.deleted_at IS NULL THEN ${entryRecordedAtSql("e")} END), 0)
  THEN 1 ELSE 0
END`;

/**
 * last_entry_at is the home sort key and last_entry_type the settled-person
 * side picker; for a linked contact both must consider the tab's newest row
 * as well as the local book's so linked activity sorts on the correct side. Done in
 * JS because SQLite's scalar MAX() is NULL when either side is NULL, and the
 * mapping of a direction to a type needs the viewer's role (entryTypeFor).
 * Unlinked rows pass through untouched.
 */
function finishTabColumns(row: RawPersonRow): PersonWithBalance {
  const {
    tab_last_at,
    tab_last_direction,
    tab_role,
    selection_debt_count,
    selection_credit_count,
    selection_debt_minor,
    selection_credit_minor,
    ...person
  } = row;
  if (selection_debt_count != null && selection_credit_count != null) {
    person.selection_totals = {
      currency: person.currency,
      debtCount: selection_debt_count,
      creditCount: selection_credit_count,
      debtMinor: selection_debt_minor!,
      creditMinor: selection_credit_minor!,
    };
  }
  if (row.tab_id != null && tab_last_at != null) {
    const localAt = person.last_entry_at;
    if (localAt == null || tab_last_at >= localAt) {
      person.last_entry_at = tab_last_at;
      if (tab_last_direction && tab_role) {
        person.last_entry_type = entryTypeFor(tab_role, tab_last_direction);
      }
    }
  }
  return person;
}

async function selectAllPeopleRaw(
  db: SQLite.SQLiteDatabase,
  vaultId = getActiveVaultIdSyncMaybe(),
  currencyCode = getLedgerCurrencyCode(),
): Promise<PersonWithBalance[]> {
  // Vault filter on BOTH relationships and the LEFT-JOINed entries. The
  // entries filter goes in the ON clause (not WHERE) because this is a
  // LEFT JOIN; a person with zero entries must still appear.
  // As in listCustomerBalances, keep the vault comparison but use the
  // live relationship index instead of walking the whole book per person.
  // Pre-onboarding (no vault yet) returns [] cleanly.
  if (!vaultId || isLimitedVault(vaultId)) return [];
  // financialTabLinkJoin already picks the privateEntryCurrentSql boundary for
  // this relationship, vault and currency. Reuse it for all four selection totals.
  const currentPrivate = `${entryRecordedAtSql("e")} > COALESCE(ftl.linked_at,-1)`;
  const rows = await db.getAllAsync<RawPersonRow>(
    `WITH selection_tab_totals AS (
       -- Aggregate each shared book once, before the local-entry join. The
       -- current link below chooses its one carried opening/history; neither
       -- older books nor pre-link local records may be counted again.
       SELECT stl.tab_id,
              SUM(CASE WHEN te.direction = CASE WHEN hl.role = 'a' THEN 'a_to_b' ELSE 'b_to_a' END
                       THEN 1 ELSE 0 END) AS debt_count,
              SUM(CASE WHEN te.direction <> CASE WHEN hl.role = 'a' THEN 'a_to_b' ELSE 'b_to_a' END
                       THEN 1 ELSE 0 END) AS credit_count,
              SUM(CASE WHEN te.direction = CASE WHEN hl.role = 'a' THEN 'a_to_b' ELSE 'b_to_a' END
                       THEN te.amount_minor ELSE 0 END) AS debt_minor,
              SUM(CASE WHEN te.direction <> CASE WHEN hl.role = 'a' THEN 'a_to_b' ELSE 'b_to_a' END
                       THEN te.amount_minor ELSE 0 END) AS credit_minor
         FROM tab_links stl INNER JOIN tab_links hl ON hl.vault_id=stl.vault_id AND hl.relationship_id=stl.relationship_id
         INNER JOIN tab_entries te ON te.tab_id = hl.tab_id
        WHERE stl.vault_id = ? AND stl.currency=${currencySqlLiteral(currencyCode)} AND ${effectiveFinancialSql("te", "hl", "stl")}
        GROUP BY stl.tab_id
     )
     SELECT u.id            AS id,
            u.display_name  AS name,
            u.phone_e164    AS phone,
            ${customerNumberSql("r")} AS customer_number,
            u.created_at    AS created_at,
            r.archived_at   AS archived_at,
            ${currencySqlLiteral(currencyCode)} AS currency,
            ${PERSON_BALANCE_SQL},
            COALESCE(st.debt_count, 0)
              + SUM(CASE WHEN e.deleted_at IS NULL AND e.type = 'debt'
                          AND ${currentPrivate}
                         THEN 1 ELSE 0 END) AS selection_debt_count,
            COALESCE(st.credit_count, 0)
              + SUM(CASE WHEN e.deleted_at IS NULL AND e.type = 'payment'
                          AND ${currentPrivate}
                         THEN 1 ELSE 0 END) AS selection_credit_count,
            COALESCE(st.debt_minor, 0)
              + SUM(CASE WHEN e.deleted_at IS NULL AND e.type = 'debt'
                          AND ${currentPrivate}
                         THEN CAST(ROUND(e.amount_afn * 100) AS INTEGER) ELSE 0 END) AS selection_debt_minor,
            COALESCE(st.credit_minor, 0)
              + SUM(CASE WHEN e.deleted_at IS NULL AND e.type = 'payment'
                          AND ${currentPrivate}
                         THEN CAST(ROUND(e.amount_afn * 100) AS INTEGER) ELSE 0 END) AS selection_credit_minor,
            MAX(CASE WHEN e.deleted_at IS NULL THEN ${lastTallyMomentSql("e")} END) AS last_entry_at,
            -- Type of the most-recent non-deleted entry. Only meaningful for a
            -- SETTLED person (balance 0): that entry is the one that zeroed them,
            -- so the side they were on before is the opposite of its effect (see
            -- PersonWithBalance.last_entry_type and the home-screen personSide()).
            (SELECT le.type
               FROM entries le
              WHERE le.relationship_id = r.id
                AND +le.vault_id       = ?
                AND le.deleted_at IS NULL
                AND ${entryCurrencyMatchesSql("le", currencyCode)}
              ORDER BY le.created_at DESC, le.id DESC
              LIMIT 1) AS last_entry_type,
            ${personSettledSql(currencyCode)} AS is_settled,
            ${TAB_PERSON_COLUMNS}
     FROM relationships r
     INNER JOIN users u ON u.id = r.user_b_id
     ${tabLinkJoin(currencyCode)}
     ${financialTabLinkJoin(currencyCode)}
     LEFT JOIN selection_tab_totals st ON st.tab_id = tl.tab_id
     LEFT JOIN entries e
       ON e.relationship_id = r.id
      AND +e.vault_id = ? AND e.deleted_at IS NULL
      AND ${entryCurrencyMatchesSql("e", currencyCode)}
     WHERE r.vault_id   = ?
       AND r.archived_at IS NULL
     GROUP BY u.id`,
    vaultId, // shared financial totals, aggregated once per book
    vaultId, // last_entry_type correlated subquery
    vaultId, // waiting relationships
    vaultId, // LEFT JOIN entries e ON ... e.vault_id = ?
    vaultId, // WHERE r.vault_id = ?
  );
  return rows.map(finishTabColumns);
}

// Legacy tally-only list, regardless of financial side. Sorted by the latest
// tally date, then name. Home now uses the complete list below and separates
// customers without financial activity into its neutral section.
export async function listAllPeople(
  vaultId = getActiveVaultIdSyncMaybe(),
  currencyCode = getLedgerCurrencyCode(),
): Promise<PersonWithBalance[]> {
  const db = await getDb();
  const rows = await selectAllPeopleRaw(db, vaultId, currencyCode);
  // Retain the legacy activity-only contract for existing callers.
  return rows
    .filter((p) => p.last_entry_at != null)
    .sort((a, b) => {
      const at = a.last_entry_at ?? 0;
      const bt = b.last_entry_at ?? 0;
      if (at !== bt) return bt - at;
      return a.name.localeCompare(b.name);
    });
}

// Every active saved person, including contacts without tallies. Home and the
// search/add flow use this complete source; native phone-book suggestions are
// read separately by the add flow and are not automatically home customers.
export async function listAllPeopleForSearch(
  vaultId = getActiveVaultIdSyncMaybe(),
  currencyCode = getLedgerCurrencyCode(),
  options?: { allCurrencies?: boolean },
): Promise<PersonWithBalance[]> {
  const db = await getDb();
  if (options?.allCurrencies && vaultId) {
    const { applyEventMutex } = require("./projection") as typeof import("./projection");
    const { mergeCurrencyPeople } =
      require("./multi-currency-view") as typeof import("./multi-currency-view");
    return applyEventMutex.runExclusive(async () => {
      const currencies = await listLedgerCurrencies(vaultId);
      const lists = await Promise.all(
        currencies.map((code) => selectAllPeopleRaw(db, vaultId, code)),
      );
      return mergeCurrencyPeople(lists, currencyCode).sort(
        (a, b) => (b.last_entry_at ?? 0) - (a.last_entry_at ?? 0) || a.name.localeCompare(b.name),
      );
    });
  }
  const rows = await selectAllPeopleRaw(db, vaultId, currencyCode);
  rows.sort((a, b) => {
    const at = a.last_entry_at ?? 0;
    const bt = b.last_entry_at ?? 0;
    if (at !== bt) return bt - at;
    return a.name.localeCompare(b.name);
  });
  return rows;
}

/** The same money projection as Home, by exact relationship, inside a removal review. */
export function removalBalances(
  tx: import("./db-tx").SQLiteTx, vaultId:string, ids:readonly string[], currency:string,
) {
  return tx.getAllAsync<{id:string; balance:number; tab_unsynced:number}>(
    `SELECT r.id, ${PERSON_BALANCE_SQL}, ${TAB_UNSYNCED_SQL}
       FROM relationships r ${tabLinkJoin(currency)}
       LEFT JOIN entries e ON e.relationship_id=r.id AND +e.vault_id=r.vault_id
         AND e.deleted_at IS NULL AND ${entryCurrencyMatchesSql("e",currency)}
       WHERE r.vault_id=? AND r.id IN (SELECT value FROM json_each(?))
       GROUP BY r.id ORDER BY r.id`,
    vaultId,vaultId,JSON.stringify(ids),
  );
}

/** The dashboard ranks balances using the same shared-history rules as Home. */
export async function listCustomerBalances(vaultId: string, currency: string) {
  if (isLimitedVault(vaultId)) return [];
  const db = await getDb();
  // Keep the vault check, but disqualify it as an index key. Otherwise SQLite
  // can walk the entire vault's date index once per customer without ANALYZE.
  return db.getAllAsync<Pick<PersonWithBalance, "id" | "name" | "balance" | "tab_unsynced">>(
    `SELECT u.id, u.display_name AS name, ${PERSON_BALANCE_SQL}, ${TAB_UNSYNCED_SQL}
       FROM relationships r
       INNER JOIN users u ON u.id = r.user_b_id
       ${tabLinkJoin(currency)}
       LEFT JOIN entries e ON e.relationship_id = r.id AND +e.vault_id = r.vault_id
        AND e.deleted_at IS NULL
        AND ${entryCurrencyMatchesSql("e", currency)}
      WHERE r.vault_id = ? AND r.archived_at IS NULL
      GROUP BY u.id`,
    vaultId, // waiting relationships
    vaultId,
  );
}

type CustomerReadOptions = {
  allCurrencies?: boolean;
  currencies?: (vaultId: string) => Promise<string[]>;
  latestLink?: (code: string) => Promise<TabLink | null>;
};

/** Create inside one locked customer read. Never retain across reads or writes. */
export function customerLedgerRead(personId: string) {
  let currencies: Promise<string[]> | undefined;
  const links = new Map<string, Promise<TabLink | null>>();
  return {
    allCurrencies: true,
    currencies: (vaultId: string) => (currencies ??= listLedgerCurrencies(vaultId)),
    latestLink(code: string) {
      let link = links.get(code);
      if (!link) {
        link = getLatestTabLinkForPerson(personId, code);
        links.set(code, link);
      }
      return link;
    },
  };
}

export async function getPerson(
  id: string,
  currencyCode = getLedgerCurrencyCode(),
  options?: CustomerReadOptions,
): Promise<PersonWithBalance | null> {
  const db = await getDb();
  const vaultId = getActiveVaultIdSyncMaybe();
  if (!vaultId) return null;
  if (options?.allCurrencies) {
    const currencies = await (options.currencies ?? listLedgerCurrencies)(vaultId);
    const rows = (await Promise.all(currencies.map((code) => getPerson(id, code)))).filter(
      (row): row is PersonWithBalance => row !== null,
    );
    const base = rows.find((row) => row.currency === currencyCode) ?? rows[0];
    if (!base) return null;
    const { mergeCurrencyPeople } =
      require("./multi-currency-view") as typeof import("./multi-currency-view");
    const combined = mergeCurrencyPeople(
      rows.map((row) => [row]),
      currencyCode,
    )[0];
    return {
      ...base,
      last_entry_at: combined.last_entry_at,
      is_settled: combined.is_settled,
      currency_balances: combined.currency_balances,
    };
  }
  const row = await db.getFirstAsync<RawPersonRow>(
    `SELECT u.id            AS id,
            u.display_name  AS name,
            u.phone_e164    AS phone,
            ${customerNumberSql("r")} AS customer_number,
            u.created_at    AS created_at,
            r.archived_at   AS archived_at,
            ${PERSON_BALANCE_SQL},
            ${personSettledSql(currencyCode)} AS is_settled,
            MAX(CASE WHEN e.deleted_at IS NULL THEN ${lastTallyMomentSql("e")} END) AS last_entry_at,
            ${currencySqlLiteral(currencyCode)} AS currency,
            ${TAB_PERSON_COLUMNS}
     FROM relationships r
     INNER JOIN users u ON u.id = r.user_b_id
     ${tabLinkJoin(currencyCode)}
     ${financialTabLinkJoin(currencyCode)}
     LEFT JOIN entries e
       ON e.relationship_id = r.id
      AND e.vault_id = ?
      AND ${entryCurrencyMatchesSql("e", currencyCode)}
     WHERE u.id = ?
       AND r.vault_id = ?
       AND r.archived_at IS NULL
     GROUP BY u.id
     LIMIT 1`,
    vaultId, // waiting relationships
    vaultId,
    id,
    vaultId,
  );
  return row ? finishTabColumns(row) : null;
}

/** One row of the removed-people screen: an archived person with what the
 *  book said when they were ruled out. */
export type ArchivedPersonRow = {
  id: string; // user id
  name: string;
  balance: number;
  entry_count: number;
  archived_at: number;
};

// Nothing was ever written about this contact, so removing them loses a name
// and a number. That needs no question, only a way to undo it.
export const emptyRelationshipSql = (r: string) => `(
  COALESCE(TRIM(${r}.note), '') = ''
  AND ${customerNumberSql(r)} IS NULL
  AND NOT EXISTS (SELECT 1 FROM entries ee WHERE ee.relationship_id = ${r}.id AND ee.deleted_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM tally_notes en WHERE en.relationship_id = ${r}.id AND en.removed_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM tab_links et WHERE et.relationship_id = ${r}.id)
  AND NOT EXISTS (SELECT 1 FROM credit_admission_intents ec WHERE ec.relationship_id = ${r}.id)
  AND NOT EXISTS (SELECT 1 FROM customer_reminders er
    WHERE er.vault_id = ${r}.vault_id AND er.person_id = ${r}.user_b_id)
)`;

/** The contact when nothing was ever written about them, otherwise null. */
export async function getEmptyPerson(
  id: string,
  vaultId: string,
): Promise<{ name: string; phone: string | null } | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ name: string; phone: string | null; empty: number }>(
    `SELECT u.display_name AS name, u.phone_e164 AS phone, MIN(${emptyRelationshipSql("r")}) AS empty
       FROM relationships r
       INNER JOIN users u ON u.id = r.user_b_id
      WHERE r.vault_id = ? AND r.user_b_id = ? AND r.archived_at IS NULL
      GROUP BY u.id`,
    vaultId,
    id,
  );
  return row?.empty === 1 ? { name: row.name, phone: row.phone } : null;
}

/**
 * People removed from a vault (archived relationships), most recently
 * removed first. Their entries stay on the device — this list is what makes
 * the remove dialog's "entries are kept" promise reachable: without it,
 * archived history had NO surface at all (re-adding a person mints a brand
 * new user + relationship, so the old book stayed orphaned forever).
 * Someone without any history has nothing to come back to and is left out.
 * Excludes people who also hold an ACTIVE relationship in the vault
 * (defensive — restore clears archived_at rather than creating parallel
 * rows, so this shouldn't occur).
 *
 * Uses the same tab-aware balance as the home list: removing a contact does
 * not un-link it, so a bare local sum here would print the stale pre-link
 * number for a contact whose account was a shared one — the very number the
 * screen it was removed from had stopped showing.
 */
export async function listArchivedPeople(
  vaultId: string,
  currencyCode = getLedgerCurrencyCode(),
): Promise<ArchivedPersonRow[]> {
  const db = await getDb();
  return db.getAllAsync<ArchivedPersonRow>(
    `SELECT u.id           AS id,
            u.display_name AS name,
            ${PERSON_BALANCE_SQL},
            COUNT(e.id) AS entry_count,
            MAX(r.archived_at) AS archived_at
     FROM relationships r
     INNER JOIN users u ON u.id = r.user_b_id
     LEFT JOIN entries e
       ON e.relationship_id = r.id
      AND +e.vault_id = ?
      AND e.deleted_at IS NULL
      AND ${entryCurrencyMatchesSql("e", currencyCode)}
     ${tabLinkJoin(currencyCode)}
     WHERE r.vault_id = ?
       AND r.archived_at IS NOT NULL
       AND NOT ${emptyRelationshipSql("r")}
       AND NOT EXISTS (
         SELECT 1 FROM relationships ar
          WHERE ar.vault_id = r.vault_id
            AND ar.user_b_id = r.user_b_id
            AND ar.archived_at IS NULL
       )
     GROUP BY u.id
     ORDER BY MAX(r.archived_at) DESC`,
    vaultId,
    vaultId,
  );
}

export async function countArchivedPeople(vaultId: string): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ n: number }>(
    `SELECT COUNT(DISTINCT r.user_b_id) AS n
       FROM relationships r
      WHERE r.vault_id = ?
        AND r.archived_at IS NOT NULL
        AND NOT ${emptyRelationshipSql("r")}
        AND NOT EXISTS (
          SELECT 1 FROM relationships ar
           WHERE ar.vault_id = r.vault_id
             AND ar.user_b_id = r.user_b_id
             AND ar.archived_at IS NULL
        )`,
    vaultId,
  );
  return row?.n ?? 0;
}

/**
 * Restore a removed person: clear archived_at on their archived
 * relationship(s) via person_unarchived events (editor-tier, synced, and
 * server-verified — the kind is plumbed through all three parity layers).
 * The person returns to home/search with full history and chapters intact.
 * Their phone stays NULL — archivePerson deliberately freed the number for
 * re-use, and silently re-claiming it here could collide with a newer
 * contact; the shopkeeper re-enters it from the edit screen when needed.
 * Only an undo a moment later passes the number they had. It comes back
 * unless somebody else has it by now.
 */
export async function unarchivePerson(
  id: string,
  vaultId: string,
  phoneE164: string | null = null,
): Promise<void> {
  const db = await getDb();
  const rels = await db.getAllAsync<{ id: string }>(
    `SELECT id FROM relationships
      WHERE user_b_id   = ?
        AND vault_id    = ?
        AND archived_at IS NOT NULL`,
    id,
    vaultId,
  );
  for (const r of rels) {
    await appendPersonUnarchived({
      userId: id,
      relationshipId: r.id,
      vaultId,
    });
  }
  if (rels.length && phoneE164 && !(await findPhoneConflictInVault(phoneE164, vaultId, id)))
    await appendPersonPhoneChanged({ userId: id, vaultId, phoneE164 });
}

// Archives the person via event-sourced person_archived events — one per
// active relationship for the person in the ACTIVE vault. Same public
// signature as before (Promise<void>); the applier nulls the phone_e164
// inside the same transaction once no active relationships remain across
// any vault.
//
// In Phase 2 single-vault UI there's at most one active relationship; we
// walk the list defensively so a future multi-vault UI doesn't silently
// leave active rows behind.
export type LedgerMutationScope = { vaultId: string; accountId: string | null };

function assertMutationScope(scope: LedgerMutationScope): void {
  if (getActiveVaultIdSyncMaybe() !== scope.vaultId || getAccountIdSync() !== scope.accountId)
    throw new Error("ledger mutation context changed");
}

function captureMutationScope(expectedScope?: LedgerMutationScope): LedgerMutationScope {
  // Capture before the first await: opening the database can yield while the
  // user switches books, including books that contain the same contact.
  const scope = { vaultId: getActiveVaultIdSync(), accountId: getAccountIdSync() };
  if (expectedScope) assertMutationScope(expectedScope);
  return scope;
}

export async function archivePerson(
  id: string,
  expectedScope?: LedgerMutationScope,
): Promise<void> {
  const scope = captureMutationScope(expectedScope);
  const { vaultId } = scope;
  const db = await getDb();
  assertMutationScope(scope);

  const rels = await db.getAllAsync<{ id: string }>(
    `SELECT id FROM relationships
      WHERE user_b_id   = ?
        AND vault_id    = ?
        AND archived_at IS NULL`,
    id,
    vaultId,
  );
  assertMutationScope(scope);

  for (const r of rels) {
    assertMutationScope(scope);
    await appendPersonArchived({
      userId: id,
      relationshipId: r.id,
      vaultId,
      expectedAccountId: scope.accountId,
    });
    assertMutationScope(scope);
  }

  // Companion phone-null as an EXPLICIT register write. The archive applier's
  // count-gated phone null is evaluated against each device's current state,
  // which is inherently arrival-order-dependent: a device whose archived_at
  // HLC guard skips a stale archive also (correctly) skips its phone null,
  // yet the server's HLC-sorted fold still executes it — leaving phone_e164
  // permanently diverged. Authoring the null as a person_phone_changed event
  // moves the condition to the writer (evaluated once, here) and turns the
  // null into a pure LWW register write that every fold converges on.
  // `force` bypasses the same-value no-op — the local applier already nulled
  // the phone by the time this runs. Failure here is best-effort: without the
  // companion we're merely back to the applier-only behavior.
  if (rels.length > 0) {
    const stillActive = await db.getFirstAsync<{ n: number }>(
      `SELECT COUNT(*) AS n FROM relationships
        WHERE user_b_id = ? AND archived_at IS NULL`,
      id,
    );
    assertMutationScope(scope);
    if ((stillActive?.n ?? 0) === 0) {
      try {
        assertMutationScope(scope);
        await appendPersonPhoneChanged({
          userId: id,
          vaultId,
          phoneE164: null,
          force: true,
          expectedAccountId: scope.accountId,
        });
      } catch (err) {
        if (__DEV__) console.warn("[archivePerson] companion phone-null append failed", err);
      }
      assertMutationScope(scope);
    }
  }
}

/**
 * Settled-chapter summary for a person on the active vault: how many times
 * this account has been ruled off, and the latest boundary. Drives the
 * person screen's chapter filter, the "N settled" history row, and the
 * WhatsApp trust line ("N accounts settled together").
 */
export async function getSettlementSummary(
  personId: string,
  currencyCode = getLedgerCurrencyCode(),
): Promise<{ count: number; lastSettledAtMs: number | null }> {
  const db = await getDb();
  const vaultId = getActiveVaultIdSyncMaybe();
  if (!vaultId) return { count: 0, lastSettledAtMs: null };
  // Two different aggregates on purpose (review fixes):
  //  - lastSettledAtMs = MAX over ALL markers on the live relationship —
  //    the boundary must honor the newest ruling-off even if two devices
  //    settled concurrently.
  //  - count = only markers whose chapter CONTAINS at least one live entry
  //    (an entry after the previous marker, at/before this one). Two
  //    concurrent settlements of one zero-moment produce ONE counted
  //    chapter, not a fabricated "2 accounts settled" trust line; all-
  //    deleted chapters don't count either (no dead history toggle).
  //  - r.archived_at IS NULL matches listEntries — a removed-then-re-added
  //    person must not be haunted by the old relationship's markers.
  const row = await db.getFirstAsync<{ n: number; last_ms: number | null }>(
    `SELECT
        (SELECT COUNT(DISTINCT s.relationship_id || ':' || s.settled_at_ms) FROM settlements s
          INNER JOIN relationships r ON r.id = s.relationship_id
          WHERE r.user_b_id = ? AND r.vault_id = ? AND r.archived_at IS NULL
            AND ${entryCurrencyMatchesSql("s", currencyCode)}
            AND EXISTS (
              SELECT 1 FROM entries e
               WHERE e.relationship_id = s.relationship_id
                 AND e.vault_id = s.vault_id
                 AND e.deleted_at IS NULL
                 AND ${entryCurrencyMatchesSql("e", currencyCode)}
                 AND ${entryRecordedAtSql("e")} <= s.settled_at_ms
                 AND ${entryRecordedAtSql("e")} > COALESCE((
                   SELECT MAX(s2.settled_at_ms) FROM settlements s2
                    WHERE s2.relationship_id = s.relationship_id
                      AND ${entryCurrencyMatchesSql("s2", currencyCode)}
                      AND s2.settled_at_ms < s.settled_at_ms), 0)
            )) AS n,
        (SELECT MAX(s.settled_at_ms) FROM settlements s
          INNER JOIN relationships r ON r.id = s.relationship_id
          WHERE r.user_b_id = ? AND r.vault_id = ? AND r.archived_at IS NULL AND ${entryCurrencyMatchesSql("s", currencyCode)}) AS last_ms`,
    personId,
    vaultId,
    personId,
    vaultId,
  );
  return { count: row?.n ?? 0, lastSettledAtMs: row?.last_ms ?? null };
}

/**
 * Every settlement boundary for a person on the active vault, oldest first.
 * Drives the ruled-off chapter lines in the full-history view — a paper
 * khata shows every line with its date, not one continuous list.
 */
export async function listSettlementBoundaries(
  personId: string,
  currencyCode = getLedgerCurrencyCode(),
): Promise<number[]> {
  const db = await getDb();
  const vaultId = getActiveVaultIdSyncMaybe();
  if (!vaultId) return [];
  const rows = await db.getAllAsync<{ settled_at_ms: number }>(
    `SELECT s.settled_at_ms
       FROM settlements s
       INNER JOIN relationships r ON r.id = s.relationship_id
      WHERE r.user_b_id = ? AND r.vault_id = ? AND r.archived_at IS NULL AND ${entryCurrencyMatchesSql("s", currencyCode)}
      ORDER BY s.settled_at_ms ASC`,
    personId,
    vaultId,
  );
  return rows.map((r) => r.settled_at_ms);
}

export async function listEntries(
  personId: string,
  currencyCode = getLedgerCurrencyCode(),
  options?: CustomerReadOptions,
): Promise<Entry[]> {
  const db = await getDb();
  const vaultId = getActiveVaultIdSyncMaybe();
  if (!vaultId) return [];
  if (options?.allCurrencies) {
    const currencies = await (options.currencies ?? listLedgerCurrencies)(vaultId);
    const lists = await Promise.all(
      currencies.map((code) => listEntries(personId, code, { latestLink: options.latestLink })),
    );
    return [...new Map(lists.flat().map((entry) => [entry.id, entry])).values()].sort(
      (a, b) => b.created_at - a.created_at || b.id.localeCompare(a.id),
    );
  }
  // Linked contact: the tab IS the account (D8). Tab rows come back here
  // (voided originals flagged, void rows omitted) merged with any LOCAL
  // tallies written after the link — there are none while the tab is open,
  // because createEntry routes those to the tab, but once it is closed new
  // tallies are ordinary local rows again and belong on the same list. The
  // frozen pre-link rows are NOT here; the person screen folds them away
  // separately via listPreLinkEntries.
  const link = await (options?.latestLink?.(currencyCode) ?? getLatestTabLinkForPerson(personId, currencyCode));
  if (link) {
    const [tabRows, afterLink] = await Promise.all([
      listEffectiveSharedEntries(link),
      db.getAllAsync<Entry>(
        `SELECT e.id, e.relationship_id, e.type, e.amount_afn, e.note, ${effectiveEntryCurrencySql("e")} AS currency,
                e.created_at, ${entryRecordedAtSql("e")} AS recorded_at_ms, e.updated_at, e.current_event_id, e.field_hlcs, e.deleted_at, e.proposed_by_user_id,
                e.accepted_at, e.disputed_at, e.disputed_reason, e.settled_at, e.transfer_id, e.transfer_side, e.hawala_id, e.receipt_method,
                json_extract(e.field_hlcs, '$.bill_balance') IS NOT NULL AS bill_balance
         FROM entries e
         WHERE e.relationship_id = ?
           AND e.vault_id        = ?
           AND e.deleted_at IS NULL
           AND ${entryCurrencyMatchesSql("e", currencyCode)}
           AND ${privateEntryCurrentSql("e")}`,
        link.relationship_id,
        vaultId,
      ),
    ]);
    // Newest first, id breaking a same-date tie, exactly like both sources.
    return [...tabRows, ...afterLink].sort(
      (a, b) => b.created_at - a.created_at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
    );
  }
  return db.getAllAsync<Entry>(
    `SELECT e.id, e.relationship_id, e.type, e.amount_afn, e.note, ${effectiveEntryCurrencySql("e")} AS currency,
            e.created_at, ${entryRecordedAtSql("e")} AS recorded_at_ms, e.updated_at, e.current_event_id, e.field_hlcs, e.deleted_at, e.proposed_by_user_id,
            e.accepted_at, e.disputed_at, e.disputed_reason, e.settled_at, e.transfer_id, e.transfer_side, e.hawala_id, e.receipt_method,
            json_extract(e.field_hlcs, '$.bill_balance') IS NOT NULL AS bill_balance
     FROM entries e
     INNER JOIN relationships r ON r.id = e.relationship_id
     WHERE r.user_b_id  = ?
       AND e.vault_id   = ?
       AND r.vault_id   = ?
       AND r.archived_at IS NULL
       AND e.deleted_at IS NULL
       AND ${entryCurrencyMatchesSql("e", currencyCode)}
     ORDER BY e.created_at DESC`,
    personId,
    vaultId,
    vaultId,
  );
}

/** Earlier shared periods retain their evidence independently of the latest
 *  opening balance. Their amounts must never be added to that balance again. */
export async function listArchivedSharedPeriodsForExport(
  personId: string,
  currencyCode = getLedgerCurrencyCode(),
  options?: { requireComplete?: boolean; latestLink?: CustomerReadOptions["latestLink"] },
): Promise<Array<{ link: TabLink; entries: Entry[] }>> {
  const current = await (options?.latestLink?.(currencyCode) ?? getLatestTabLinkForPerson(personId, currencyCode));
  if (!current) return [];
  const db = await getDb();
  const links = await db.getAllAsync<TabLink>(
    `SELECT * FROM tab_links WHERE relationship_id = ? AND vault_id = ? AND tab_id <> ? AND currency=${currencySqlLiteral(currencyCode)}
      ORDER BY linked_at ASC, tab_id ASC`,
    current.relationship_id,
    current.vault_id,
    current.tab_id,
  );
  if (options?.requireComplete && links.some((link) => link.last_synced_at == null))
    throw new Error("Shared history is still syncing. Please try exporting again shortly.");
  const result: Array<{ link: TabLink; entries: Entry[] }> = [];
  const activeIds = new Set((await listEffectiveSharedEntries(current)).map((entry) => entry.id));
  for (const link of links) {
    const entries = (await listTabEntriesAsEntries(link)).filter(
      (entry) => !activeIds.has(entry.id),
    );
    // Keep an unknown empty period visible to completeness checks; an absent
    // cache is different from an authoritatively empty historical account.
    if (entries.length || link.last_synced_at == null) result.push({ link, entries });
  }
  return result;
}

/** Current visible shared history includes older acknowledged records until
 * a later opening is acknowledged. The entry's original tab_id and receipt
 * stay intact, so reviews/exports never invent a new author or acceptance. */
async function listEffectiveSharedEntries(current: TabLink): Promise<Entry[]> {
  const db = await getDb();
  const links = await db.getAllAsync<TabLink>(
    "SELECT * FROM tab_links WHERE vault_id=? AND relationship_id=? AND currency=?",
    current.vault_id,
    current.relationship_id,
    current.currency,
  );
  const periods = await Promise.all(
    links.map(async (link) => ({ link, entries: await listTabEntriesAsEntries(link) })),
  );
  const openings = await db.getAllAsync<{ id: string; hidden: number; private_minor: number }>(
    `SELECT te.id, ${hiddenSharedOpeningSql("te")} AS hidden,
       ${unjoinedOpeningPrivateAdjustmentSql()} AS private_minor
     FROM tab_entries te JOIN tab_links tl ON tl.tab_id=te.tab_id
     WHERE tl.vault_id=? AND tl.relationship_id=? AND tl.currency=?
       AND te.kind='opening'`,
    current.vault_id,
    current.relationship_id,
    current.currency,
  );
  const byId = new Map(openings.map((row) => [row.id, row]));
  const effective = effectiveSharedPeriods(
    periods.map((period) => ({
      ...period,
      entries: period.entries.filter((entry) => !byId.get(entry.id)?.hidden),
    })),
  ).current;
  return effective.map((entry) => {
    const overlap = byId.get(entry.id)?.private_minor ?? 0;
    return entry.tab && overlap !== 0
      ? {
          ...entry,
          tab: {
            ...entry.tab,
            pending_balance_adjustment: (entry.tab.pending_balance_adjustment ?? 0) - overlap / 100,
          },
        }
      : entry;
  });
}

/** One row of the whole-kaata export journal: an entry plus its person. */
export type ExportEntryRow = {
  id: string;
  type: EntryType;
  amount_afn: number;
  note: string | null;
  currency?: string;
  created_at: number;
  recorded_at_ms?: number;
  person_id: string;
  person_name: string;
  person_phone: string | null;
  /** 'entry' for a local tally, or the tab row's kind ('entry' | 'opening').
   *  The CSV journal uses it to label an opening row, which stores no note. */
  kind: string;
  tab?: Entry["tab"];
};

/**
 * Every live entry in a vault joined with its person, oldest first — the
 * whole-kaata export journal. Takes an EXPLICIT vault id (not the active-vault
 * cache) because vault settings can be open for a non-active vault via its
 * `?id=` param, and export must serve the vault on screen. Ties on
 * `created_at` (entries can share a business date) break by id so repeated
 * exports of the same book order identically.
 */
export async function listEntriesForExport(
  vaultId: string,
  currencyCode = getLedgerCurrencyCode(),
): Promise<ExportEntryRow[]> {
  if (isLimitedVault(vaultId)) throw new Error("limited_vault");
  const db = await getDb();
  // The UI shows an ellipsis for incomplete shared history. Never turn the
  // same missing cache into an authoritative zero or a partial printed book.
  const incomplete = await db.getFirstAsync<{ pending: number }>(
    `SELECT 1 AS pending FROM relationships r ${tabLinkJoin(currencyCode)}
     WHERE r.vault_id=? AND r.archived_at IS NULL AND tl.tab_id IS NOT NULL
       AND ((${unknownHistorySql()}) OR EXISTS (
         SELECT 1 FROM tab_links history WHERE history.vault_id=tl.vault_id
           AND history.relationship_id=tl.relationship_id AND history.currency=tl.currency
           AND history.last_synced_at IS NULL)) LIMIT 1`,
    vaultId,
  );
  if (incomplete)
    throw new Error("Shared history is still syncing. Please try exporting again shortly.");
  // Linked contacts contribute their TAB rows (including rejected/cancelled
  // originals, never the separate void rows) and NOT their pre-link local rows
  // — the opening entry carries that sum. Exporters give excluded originals
  // zero contribution so the per-person running balance must end where the
  // person's balance is (D8). Direction → type from the link's role, in SQL,
  // so the UNION shares one ORDER BY. Neither arm filters on closed_at: a
  // closed tab's rows are still the account's history and still counted by
  // PERSON_BALANCE_SQL, and its pre-link rows are still excluded — the
  // journal has to agree with the balance it is explaining. BOTH arms are
  // scoped to the LATEST link, never "any link on this relationship": a
  // contact can accumulate several tabs (the unique index only forbids two
  // OPEN ones), an unscoped join is 0..N and would emit each post-link local
  // row once per link, and an earlier tab's rows are already inside the
  // latest tab's opening entry — counting them again doubles the account.
  // Every column is aliased in BOTH arms: a compound SELECT's ORDER BY may
  // only name result columns, and SQLite resolves an unaliased `e.id` in the
  // first arm as "e.id", not "id" — the second ORDER BY term then matches
  // nothing and the statement fails to prepare.
  const rows = await db.getAllAsync<ExportEntryRow & { tab_id: string | null }>(
    `SELECT e.id           AS id,
            e.type         AS type,
            e.amount_afn   AS amount_afn,
            e.note         AS note,
            ${effectiveEntryCurrencySql("e")} AS currency,
            e.created_at   AS created_at,
            ${entryRecordedAtSql("e")} AS recorded_at_ms,
            'entry'        AS kind,
            u.id           AS person_id,
            u.display_name AS person_name,
            u.phone_e164   AS person_phone,
            NULL           AS tab_id
     FROM entries e
     INNER JOIN relationships r ON r.id = e.relationship_id
     INNER JOIN users u ON u.id = r.user_b_id
     ${tabLinkJoin(currencyCode)}
     WHERE e.vault_id   = ?
       AND r.vault_id   = ?
       AND r.archived_at IS NULL
       AND e.deleted_at IS NULL
       AND ${entryCurrencyMatchesSql("e", currencyCode)}
       AND ${privateEntryCurrentSql("e")}
     UNION ALL
     SELECT te.id          AS id,
            CASE WHEN te.direction = CASE WHEN tl.role = 'a' THEN 'a_to_b' ELSE 'b_to_a' END
                 THEN 'debt' ELSE 'payment' END AS type,
            te.amount_minor / 100.0 AS amount_afn,
            te.note        AS note,
            tl.currency    AS currency,
            te.occurred_at AS created_at,
            te.created_at  AS recorded_at_ms,
            te.kind        AS kind,
            u.id           AS person_id,
            u.display_name AS person_name,
            u.phone_e164   AS person_phone,
            te.tab_id      AS tab_id
     FROM tab_entries te
     INNER JOIN tab_links tl ON tl.tab_id = te.tab_id
       AND tl.tab_id = (SELECT t2.tab_id FROM tab_links t2
                         WHERE t2.relationship_id = tl.relationship_id AND t2.vault_id=tl.vault_id
                           AND t2.currency=tl.currency
                         ORDER BY (t2.closed_at IS NULL) DESC, CAST(t2.history_order AS INTEGER) DESC, t2.linked_at DESC
                         LIMIT 1)
     INNER JOIN relationships r ON r.id = tl.relationship_id
     INNER JOIN users u ON u.id = r.user_b_id
     WHERE tl.vault_id  = ?
       AND r.vault_id   = ?
       AND r.archived_at IS NULL
       AND te.kind <> 'void'
       AND NOT (te.kind='opening' AND ${retainedPrivateHistorySql()})
       AND tl.currency=${currencySqlLiteral(currencyCode)}
     ORDER BY created_at ASC, id ASC`,
    vaultId,
    vaultId,
    vaultId,
    vaultId,
  );
  // Reuse the same attribution mapping as the person statement, including
  // the linked cancellation action. Only shared rows gain evidence metadata;
  // private CSV/PDF columns remain unchanged.
  const sharedEntries = new Map<string, Entry>();
  for (const tabId of new Set(rows.flatMap((r) => (r.tab_id ? [r.tab_id] : [])))) {
    const link = await getTabLink(tabId, vaultId);
    if (link) for (const e of await listTabEntriesAsEntries(link)) sharedEntries.set(e.id, e);
  }
  const mapped = rows.map(({ tab_id, ...row }) => {
    if (!tab_id) return row;
    const entry = sharedEntries.get(row.id);
    if (!entry?.tab) throw new Error("Shared records changed during export. Please try again.");
    // Read amount and evidence from the same cache row. A concurrent pull may
    // have replaced it since the person-join query above.
    return {
      ...row,
      type: entry.type,
      amount_afn: entry.amount_afn,
      note: entry.note,
      created_at: entry.created_at,
      kind: entry.tab.kind,
      tab: entry.tab,
    };
  });
  const contacts = await db.getAllAsync<{
    id: string;
    name: string;
    phone: string | null;
    tab_id: string;
  }>(
    `SELECT u.id,u.display_name AS name,u.phone_e164 AS phone,tl.tab_id FROM relationships r
     JOIN users u ON u.id=r.user_b_id ${tabLinkJoin(currencyCode)}
     WHERE r.vault_id=? AND r.archived_at IS NULL AND tl.tab_id IS NOT NULL`,
    vaultId,
  );
  const seen = new Set(mapped.map((entry) => entry.id));
  for (const contact of contacts) {
    const link = await getTabLink(contact.tab_id, vaultId);
    if (!link) continue;
    for (const entry of await listEffectiveSharedEntries(link)) {
      if (seen.has(entry.id)) {
        const existing = mapped.find((row) => row.id === entry.id);
        if (existing) existing.tab = entry.tab;
        continue;
      }
      seen.add(entry.id);
      mapped.push({
        id: entry.id,
        type: entry.type,
        amount_afn: entry.amount_afn,
        currency: entry.currency ?? currencyCode,
        note: entry.note,
        created_at: entry.created_at,
        kind: entry.tab?.kind ?? "entry",
        tab: entry.tab,
        person_id: contact.id,
        person_name: contact.name,
        person_phone: contact.phone,
      });
    }
  }
  return mapped.sort((a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id));
}

// Public API preserved — same signature, same return type, same usage-counter
// side effect. Internals now route through the event log instead of writing
// to entries directly. The applier inside event-log.ts performs the actual
// INSERT into entries within the same transaction that writes the event_log
// row and advances hlc_last.
export async function createEntry(
  personId: string,
  type: EntryType,
  amountAfn: number,
  note: string | null,
  occurredAtMs?: number,
): Promise<string> {
  return (await createEntryDetailed(personId, type, amountAfn, note, { occurredAtMs })).entry_id;
}

/**
 * createEntry with the mutual-tab detail the entry screen needs: when the
 * person is LINKED the tally goes to the tab (lib/tabs/link.ts addTabEntry —
 * optimistic row, outbox, immediate flush) and `duplicate_hint` is the D17
 * "the other side already recorded this transfer" warning, when the server
 * answered within the flush wait. Unlinked contacts take the event-log path
 * unchanged and always return a null hint. Lazy import: lib/tabs/link.ts
 * imports this module, and it reaches react-native / expo-network, which the
 * Node selftests that load lib/db.ts must never pull in.
 */
export async function createEntryDetailed(
  personId: string,
  type: EntryType,
  amountAfn: number,
  note: string | null,
  expected?: {
    cash?: boolean;
    receiptMethod?: ReceiptMethod | null;
    media?: import("./tally-media").PreparedMedia;
    inventory?: import("./inventory-store").TallyInventory;
    occurrence?: OccurrencePosting;
    session?: import("./auth").SessionSnapshot;
    vaultId?: string;
    occurredAtMs?: number;
    currency?: string;
  },
): Promise<{
  entry_id: string;
  duplicate_hint: DuplicateHint | null;
  admission_status?: "pending" | "refused";
  credit_warning?: boolean;
}> {
  if (expected?.occurredAtMs !== undefined && !isValidEntryDate(expected.occurredAtMs))
    throw new Error("Invalid entry date");
  const currency = requireCurrencyCode(expected?.currency ?? getLedgerCurrencyCode());
  const { captureCurrentSession, applyForUnchangedLocalSession, SessionChangedError } =
    await import("./auth");
  const session = expected?.session ?? (await captureCurrentSession());
  const vaultId = expected?.vaultId ?? getActiveVaultIdSync();
  const occurrence = expected?.occurrence;
  if (occurrence) {
    const recovered = await applyForUnchangedLocalSession(session, async () => {
      const { applyEventMutex } = require("./projection") as typeof import("./projection");
      const db = await getDb();
      return applyEventMutex.runExclusive(async () => {
        if (getActiveVaultIdSync() !== vaultId) throw new SessionChangedError();
        let status: Awaited<ReturnType<typeof recoverTallyOccurrence>>;
        await db.withTransactionAsync(async () => {
          status = await recoverTallyOccurrence(db, vaultId, session.accountId, occurrence);
        });
        return status;
      });
    });
    if (recovered)
      return {
        entry_id: occurrence.entryId,
        duplicate_hint: null,
        admission_status: recovered === "recorded" ? undefined : recovered,
      };
  }
  const credit = await import("./credit-limits");
  const warning = await credit.creditWarning(personId, type, amountAfn, vaultId, currency);
  const selection = expected?.inventory;
  const cash = expected?.cash;
  const receiptMethod = receiptForTally(
    type,
    currency,
    !!selection?.stock.length,
    cash === undefined ? expected?.receiptMethod : cash ? "cash" : "other",
  );
  // Only a receiver may attest a receipt. The sender's cash decision belongs
  // to this book alone and never changes the customer's own cash drawer.
  const saveBookDetails = selection?.stock.length
    ? async (
        tx: SQLite.SQLiteDatabase,
        id: string,
        source: "private" | "shared",
        ms: number,
        eventId?: string,
      ) => {
        const { saveTallyInventory } = await import("./inventory-store");
        const { transactionDay } = await import("./transaction-view");
        await saveTallyInventory(
          tx,
          vaultId,
          session,
          id,
          source,
          type,
          transactionDay(ms),
          selection,
          false,
          eventId,
        );
      }
    : type === "debt" && cash !== undefined && !isMetal(currency)
      ? async (tx: SQLite.SQLiteDatabase, id: string, source: "private" | "shared", ms: number) => {
          const { saveOutgoingCash } = await import("./cash-book-store");
          await saveOutgoingCash(tx, vaultId, session, source, id, ms, currency, amountAfn, cash);
        }
      : undefined;
  let link = await getTabLinkForPerson(personId, currency);
  if (occurrence?.target && (link?.tab_id ?? "private") !== occurrence.target)
    throw new TabApiError(409, "recurring_tally_target_changed", "The recurring tally's account changed");
  if (!link && (await getTabGroupLinkForPerson(personId))) {
    if (occurrence?.target)
      throw new TabApiError(409, "recurring_tally_target_changed", "The recurring tally's account changed");
    const { ensureContactGroupCurrency } = await import("./tabs/groups");
    link = await ensureContactGroupCurrency(personId, currency, { session, vaultId });
    if (!link) throw new Error("Shared currency could not be prepared");
  }
  if (link) {
    const { addTabEntry } = await import("./tabs/link");
    const r = await addTabEntry(personId, type, amountAfn, note, {
      receiptMethod,
      ...(saveBookDetails ? { saveBookDetails } : {}),
      ...(expected?.media ? { media: expected.media } : {}),
      ...(occurrence ? { occurrence } : {}),
      session,
      vaultId,
      occurredAtMs: expected?.occurredAtMs,
      currency,
    });
    if (!r.replayed) await bumpUsageCounter("entries_created");
    return {
      entry_id: r.entryId,
      duplicate_hint: r.duplicateHint,
      admission_status: r.refusedAdmission ? "refused" : r.pendingAdmission ? "pending" : undefined,
      credit_warning: warning,
    };
  }
  const db = await getDb();
  const relId = await credit.relationshipForCredit(personId, vaultId);
  if (!relId) throw new Error(`no active relationship for person ${personId}`);
  if (
    (await getAppMeta(`tab_group_create:${session.accountId}:${vaultId}:${relId}`)) ||
    (await getAppMeta(`tab_group_pending_join:${session.accountId}:${vaultId}:${relId}`))
  )
    throw new TabApiError(
      409,
      "shared_account_pending",
      "Retry the pending invitation before recording private tallies",
    );
  const saved = await applyForUnchangedLocalSession(session, async () => {
    if (getActiveVaultIdSync() !== vaultId) throw new SessionChangedError();
    return appendEntryCreated({
      receiptMethod,
      ...(saveBookDetails ? { saveBookDetails } : {}),
      ...(expected?.media ? { media: expected.media } : {}),
      ...(occurrence ? { occurrence } : {}),
      relationshipId: relId,
      type,
      amountAfn,
      note,
      occurredAtMs: expected?.occurredAtMs,
      currency,
    });
  });
  if (!saved.replayed) await bumpUsageCounter("entries_created");
  let status: "recorded" | "pending" | "refused" = saved.refused_admission
    ? "refused"
    : saved.pending_admission ? "pending" : "recorded";
  if (status === "pending" && !saved.replayed)
    status = await credit.finishCreditAdmission(saved.event_id, vaultId);
  return {
    entry_id: saved.entry_id,
    duplicate_hint: null,
    admission_status: status === "recorded" ? undefined : status,
    credit_warning: warning,
  };
}

// Same public API. Internally we compute a minimal delta against the current
// row so we don't emit no-op amend events that would just churn the log on a
// "Save" press where the user didn't actually change anything.
/**
 * A mutation targets an entry inside a SETTLED (ruled-off) chapter. Closed
 * periods are immutable — the accounting way to fix an old entry is a
 * correcting entry in the open chapter, never editing closed history.
 */
export class SettledChapterError extends Error {
  readonly kind = "settled_chapter" as const;
  constructor() {
    super("entry is in a settled chapter — closed history is immutable");
    this.name = "SettledChapterError";
  }
}

// Data-layer closed-period guard (2026-07-27): the person screen already
// hides edit/delete for settled entries, but immutability must be a
// property of the DATA LAYER, not one screen — any other path (future bulk
// edit, deep link, code drift) hits this and refuses. Local-only: remote
// events keep their lawful-at-HLC semantics and the UI coherence rule.
export async function assertNotInSettledChapter(
  db: Pick<SQLite.SQLiteDatabase, "getFirstAsync">,
  entryId: string,
): Promise<void> {
  const row = await db.getFirstAsync<{ one: number }>(
    `SELECT 1 AS one
       FROM entries e
       INNER JOIN settlements s ON s.relationship_id = e.relationship_id
      WHERE e.id = ? AND s.vault_id = e.vault_id AND s.settled_at_ms >= ${entryRecordedAtSql("e")}
        AND ${effectiveEntryCurrencySql("e")} = ${effectiveEntryCurrencySql("s")}
      LIMIT 1`,
    entryId,
  );
  if (row != null) throw new SettledChapterError();
}

// Mutual-tab guard (docs/mutual-tab-design.md §4.2/§4.3): a linked contact's
// rows are immutable locally — the tab rows because they are append-only
// server state (a void is the author's only correction, through the tab
// flows), the pre-link local rows because the opening entry already carries
// their sum and an edit would silently desync the two parties. The id may be
// a tab_entries id (the person screen lists tab rows as Entry) or a local
// entries id under a linked relationship; both refuse. Same data-layer
// posture as assertNotInSettledChapter, and like it local-only: remote
// events keep their own semantics.
//
// The pre-link cut uses immutable authoring time, rather than the editable
// business date or whether the link is open:
// those rows stay frozen out of the balance after the tab closes (they are
// still inside the opening entry), so they must stay uneditable too — while
// a tally written AFTER the tab closed is an ordinary local row again and
// edits normally.
export async function assertNotTabLinked(
  db: Pick<SQLite.SQLiteDatabase, "getFirstAsync">,
  entryId: string,
): Promise<void> {
  const row = await db.getFirstAsync<{ one: number }>(
    `SELECT 1 AS one FROM tab_entries te WHERE te.id = ?
     UNION ALL
     SELECT 1 AS one FROM entries e
       INNER JOIN tab_links tl ON tl.relationship_id = e.relationship_id
      WHERE e.id = ? AND ${entryRecordedAtSql("e")} <= tl.linked_at
        AND tl.vault_id=e.vault_id
        AND NOT ${releasedPrivateHistorySql()}
        AND ${effectiveEntryCurrencySql("e")} = tl.currency
     LIMIT 1`,
    entryId,
    entryId,
  );
  if (row != null) throw new TabLinkedEntryError();
}

export async function updateEntry(
  id: string,
  amountAfn: number,
  note: string | null,
  occurredAtMs?: number,
  currencyCode?: string,
  expected?: {
    session: import("./auth").SessionSnapshot;
    vaultId: string;
    original: Entry;
    type?: EntryType;
    receiptMethod?: ReceiptMethod | null;
    inventory?: import("./inventory-store").TallyInventory;
    shouldContinue: () => boolean;
    reportPending?: boolean;
  },
): Promise<import("./entry-correction-model").EntryMutationState> {
  const scope = captureMutationScope(
    expected ? { vaultId: expected.vaultId, accountId: expected.session.accountId } : undefined,
  );
  const installId = getInstallIdSync();
  const guard = () => {
    assertMutationScope(scope);
    if (getInstallIdSync() !== installId || expected?.shouldContinue() === false)
      throw new EntryEditChangedError();
  };
  guard();
  if (occurredAtMs !== undefined && !isValidEntryDate(occurredAtMs))
    throw new Error("Invalid entry date");
  const db = await getDb();
  const { vaultId } = scope;
  guard();
  await assertNotTabLinked(db, id);
  await assertNotInSettledChapter(db, id);
  // Read the current row (vault-scoped) so we can compute a minimal delta.
  // A stale id from a different vault is treated as missing and no-ops.
  const current = await db.getFirstAsync<{
    amount_afn: number;
    note: string | null;
    created_at: number;
    updated_at: number;
    current_event_id: string | null;
    field_hlcs: string | null;
    relationship_id: string;
    type: EntryType;
    currency: string;
    receipt_method?: ReceiptMethod | null;
    original_currency?: string | null;
    hawala_id?: string | null;
    recorded_at: number;
    is_deleted: number;
  }>(
    `SELECT entries.*, ${effectiveEntryCurrencySql("entries")} AS currency, ${entryRecordedAtSql("entries")} AS recorded_at FROM entries WHERE id = ? AND vault_id = ?`,
    id,
    vaultId,
  );
  guard();
  if (!current) {
    // Mirror the old behavior: silently no-op on missing id. The previous
    // UPDATE would simply affect 0 rows.
    if (expected) throw new EntryEditChangedError();
    return { pending: false, credit_pending: false };
  }
  if (current.is_deleted === 1 || current.hawala_id) throw new EntryEditChangedError();
  const type = expected?.type ?? current.type;
  if (type !== "debt" && type !== "payment") throw new EntryEditChangedError();
  const directionChanged = type !== current.type;
  const currency = requireCurrencyCode(currencyCode ?? current.currency);
  const currencyChanged = currency !== current.currency;
  if (
    expected &&
    (expected.original.updated_at !== current.updated_at ||
      (expected.original.current_event_id !== undefined && expected.original.current_event_id !== current.current_event_id) ||
      (expected.original.field_hlcs !== undefined && expected.original.field_hlcs !== current.field_hlcs) ||
      expected.original.type !== current.type ||
      expected.original.currency !== current.currency ||
      expected.original.amount_afn !== current.amount_afn ||
      (expected.original.receipt_method ?? null) !== (current.receipt_method ?? null) ||
      (expected.original.note ?? null) !== (current.note ?? null) ||
      expected.original.created_at !== current.created_at)
  )
    throw new EntryEditChangedError();
  if (currencyChanged) {
    const { getEnabledCurrencies } = await import("./currency");
    if (!(await getEnabledCurrencies(vaultId)).includes(currency))
      throw new EntryEditCurrencyDisabledError();
    guard();
  }
  const changes: {
    type?: EntryType;
    amount_afn?: number;
    receipt_method?: ReceiptMethod | null;
    note?: string | null;
    occurred_at_ms?: number;
    currency?: string;
  } = {};
  if (directionChanged) changes.type = type;
  if (current.amount_afn !== amountAfn) changes.amount_afn = amountAfn;
  if (currencyChanged || (changes.amount_afn !== undefined && current.original_currency)) {
    changes.amount_afn = amountAfn;
    changes.currency = currency;
  }
  // Normalize undefined / "" vs null so a no-op round-trip doesn't emit an event.
  if ((current.note ?? null) !== (note ?? null)) changes.note = note;
  if (occurredAtMs !== undefined && current.created_at !== occurredAtMs)
    changes.occurred_at_ms = occurredAtMs;
  const selection = expected?.inventory;
  if (directionChanged || expected?.receiptMethod !== undefined || selection?.stock.length || currencyChanged) {
    const receiptMethod = receiptForTally(
      type,
      currency,
      !!selection?.stock.length,
      expected?.receiptMethod === undefined ? current.receipt_method : expected.receiptMethod,
    );
    if ((directionChanged && type === "debt") || receiptMethod !== (current.receipt_method ?? null))
      changes.receipt_method = receiptMethod;
  }
  const saveStock =
    selection && expected && !directionChanged
      ? async (tx: SQLite.SQLiteDatabase, eventId?: string) => {
          const { saveTallyInventory } = await import("./inventory-store");
          const { transactionDay } = await import("./transaction-view");
          await saveTallyInventory(
            tx,
            vaultId,
            expected.session,
            id,
            "private",
            current.type,
            transactionDay(occurredAtMs ?? current.created_at),
            selection,
            true,
            eventId,
          );
        }
      : undefined;
  const preflight = async (tx: SQLite.SQLiteDatabase) => {
    guard();
    // Recheck after taking the write lock, including after a slow key read.
    const latest = await tx.getFirstAsync<typeof current>(
      `SELECT entries.*, ${effectiveEntryCurrencySql("entries")} AS currency FROM entries WHERE id=? AND vault_id=?`,
      id,
      vaultId,
    );
    if (
      !latest ||
      latest.is_deleted === 1 ||
      latest.updated_at !== current.updated_at ||
      latest.current_event_id !== current.current_event_id ||
      latest.field_hlcs !== current.field_hlcs ||
      latest.amount_afn !== current.amount_afn ||
      latest.currency !== current.currency ||
      latest.type !== current.type ||
      latest.receipt_method !== current.receipt_method ||
      latest.note !== current.note ||
      latest.created_at !== current.created_at
    )
      throw new EntryEditChangedError();
    await assertNotTabLinked(tx, id);
    await assertNotInSettledChapter(tx, id);
    if (directionChanged) {
      const { assertEntryDirectionChange } = await import("./entry-corrections");
      const oldStock = selection?.original && "stock" in selection.original && selection.original.stock.length;
      await assertEntryDirectionChange(tx, vaultId, scope.accountId, id, !!(oldStock || selection?.stock.length));
    }
    if (currencyChanged) {
      const settled = await tx.getFirstAsync<{ one: number }>(
        `SELECT 1 AS one FROM settlements s WHERE s.vault_id=? AND s.relationship_id=? AND ${effectiveEntryCurrencySql("s")}=? AND s.settled_at_ms>=? LIMIT 1`,
        vaultId,
        current.relationship_id,
        currency,
        current.recorded_at,
      );
      if (settled) throw new SettledChapterError();
    }
    if (currencyChanged) {
      const linked = await tx.getFirstAsync<{ one: number }>(
        `SELECT 1 AS one FROM tab_links tl WHERE vault_id=? AND relationship_id=? AND currency=?
               AND (closed_at IS NULL OR linked_at>=?)
               AND NOT ${releasedPrivateHistorySql()} LIMIT 1`,
        vaultId,
        current.relationship_id,
        currency,
        current.recorded_at,
      );
      if (linked) throw new TabLinkedEntryError();
      const book = await tx.getFirstAsync<{
        enabled: string | null;
        preferred: string | null;
        default_entry_currency: string | null;
        currency: string;
      }>(
        `SELECT v.currency,v.default_entry_currency,(SELECT value FROM vault_settings WHERE vault_id=v.id AND key='enabled_currencies') AS enabled,(SELECT value FROM vault_settings WHERE vault_id=v.id AND key='default_entry_currency') AS preferred FROM vaults v WHERE v.id=? AND v.archived_at IS NULL`,
        vaultId,
      );
      const { parseEnabledCurrencies, settingCurrency } = await import("./currency-settings");
      const enabled = parseEnabledCurrencies(book?.enabled);
      const defaultCurrency =
        settingCurrency(book?.preferred) ?? book?.default_entry_currency ?? book?.currency;
      if (!book || (enabled && !enabled.includes(currency) && defaultCurrency !== currency))
        throw new EntryEditCurrencyDisabledError();
    }
    guard();
  };
  if (Object.keys(changes).length === 0) {
    // Fixing only the item list does not change the financial history.
    if (saveStock && expected) {
      const { withBookStore } = await import("./transaction-store");
      await withBookStore(expected.session, vaultId, "write", async (tx) => {
        await preflight(tx);
        await saveStock(tx);
        guard();
      });
      const { notifyTransactions, syncTransactions } = await import("./transaction-sync");
      notifyTransactions(vaultId);
      void syncTransactions(vaultId).catch(() => {});
    }
    return { pending: false, credit_pending: false };
  }
  const save = () =>
    appendEntryAmended({
      entryId: id,
      changes,
      guard,
      preflight,
      ...(saveStock ? { saveStock } : {}),
    });
  const saved = expected
    ? await (await import("./auth")).applyForUnchangedLocalSession(expected.session, save)
    : await save();
  if (saved === null) throw new EntryEditChangedError();
  return finishEntryMutationAdmission(saved, vaultId, expected?.reportPending);
}

export class EntryEditChangedError extends Error {
  constructor() {
    super("This tally changed. Reopen it before editing.");
    this.name = "EntryEditChangedError";
  }
}
export class EntryEditCurrencyDisabledError extends Error {
  constructor() {
    super("This currency is no longer enabled");
    this.name = "EntryEditCurrencyDisabledError";
  }
}

async function finishEntryMutationAdmission(
  saved: { event_id: string; pending_admission?: boolean } | null,
  vaultId: string,
  reportPending?: boolean,
): Promise<import("./entry-correction-model").EntryMutationState> {
  if (!saved?.pending_admission) return { pending: false, credit_pending: false };
  if (reportPending) return { pending: true, credit_pending: true };
  const { finishCreditAdmission } = await import("./credit-limits");
  const status = await finishCreditAdmission(saved.event_id, vaultId);
  if (status !== "recorded") {
    const { CreditMutationAdmissionError } = await import("./credit-admission");
    throw new CreditMutationAdmissionError(status);
  }
  return { pending: false, credit_pending: false };
}

export async function getEntry(id: string): Promise<Entry | null> {
  const db = await getDb();
  const vaultId = getActiveVaultIdSyncMaybe();
  if (!vaultId) return null;
  const row = await db.getFirstAsync<Entry>(
    `SELECT id, relationship_id, type, amount_afn, note, ${effectiveEntryCurrencySql("entries")} AS currency,
            created_at, ${entryRecordedAtSql("entries")} AS recorded_at_ms, updated_at, current_event_id, field_hlcs, deleted_at, proposed_by_user_id,
            accepted_at, disputed_at, disputed_reason, settled_at, transfer_id, transfer_side, hawala_id, receipt_method,
            json_extract(field_hlcs, '$.bill_balance') IS NOT NULL AS bill_balance
     FROM entries
     WHERE id = ?
       AND vault_id = ?
       AND deleted_at IS NULL`,
    id,
    vaultId,
  );
  return row ?? null;
}

type EntryDeleteVersion = import("./entry-correction-model").EntryExpectedVersion;
export type EntryDeleteResult = { ok: true } & import("./entry-correction-model").EntryMutationState |
  { ok: false; reason: "changed" };

export async function softDeleteEntry(
  id: string,
  expected?: LedgerMutationScope | EntryDeleteVersion,
  seenVersion?: EntryDeleteVersion,
): Promise<EntryDeleteResult> {
  const scope = captureMutationScope(expected && "vaultId" in expected ? expected : undefined);
  const version = seenVersion ?? (expected && "updated_at" in expected ? expected : undefined);
  const { vaultId } = scope;
  const db = await getDb();
  assertMutationScope(scope);
  await assertNotTabLinked(db, id);
  assertMutationScope(scope);
  await assertNotInSettledChapter(db, id);
  assertMutationScope(scope);
  const current = await db.getFirstAsync<{ is_deleted: number | null; hawala_id: string | null }>(
    "SELECT is_deleted, hawala_id FROM entries WHERE id = ? AND vault_id = ?",
    id,
    vaultId,
  );
  assertMutationScope(scope);
  if (!current || current.is_deleted === 1) return version ? { ok: false, reason: "changed" }
    : { ok: true, pending: false, credit_pending: false };
  if (current.hawala_id) throw new EntryEditChangedError();
  assertMutationScope(scope);
  try {
    const saved = await appendEntryDeleted({
      entryId: id,
      guard: () => assertMutationScope(scope),
      preflight: async (tx) => {
        if (version) {
          const latest = await tx.getFirstAsync<EntryDeleteVersion & { is_deleted: number; hawala_id: string | null }>(
            "SELECT updated_at,current_event_id,field_hlcs,is_deleted,hawala_id FROM entries WHERE vault_id=? AND id=?",
            vaultId, id,
          );
          const { matchesEntryVersion } = await import("./entry-correction-model");
          if (!latest || latest.is_deleted || latest.hawala_id || !matchesEntryVersion(latest, version))
            throw new EntryEditChangedError();
        }
        await assertNotTabLinked(tx, id);
        await assertNotInSettledChapter(tx, id);
      },
    });
    if (!saved && version) return { ok: false, reason: "changed" };
    return { ok: true, ...(await finishEntryMutationAdmission(saved, vaultId, !!version)) };
  } catch (error) {
    if (version && error instanceof EntryEditChangedError) return { ok: false, reason: "changed" };
    throw error;
  }
}

export async function updatePerson(
  id: string,
  edit: import("./customer-edit").CustomerEdit,
): Promise<import("./customer-edit").CustomerEditResult> {
  return (await import("./customer-edit")).updateCustomerFields(id, edit);
}

// --- usage counters ---
//
// Local, lifetime-of-pending counts of things the user has done. Mobile
// increments these on every action; on each successful check-in the values
// are sent as DELTAS and then decremented by the snapshot that was sent.
// Subtracting (rather than zeroing) means a concurrent increment between
// the read and the clear isn't lost — it just rides the next check-in.

export type UsageCounter = "entries_created" | "customers_added" | "shares_sent";

const usageKey = (k: UsageCounter) => `usage_pending_${k}`;

export async function bumpUsageCounter(k: UsageCounter): Promise<void> {
  // Best effort: callers have already committed the contact/tally (or shared
  // it). A failed analytics write must not turn that success into a save error
  // and invite a retry that duplicates an already-saved tally.
  try {
    const db = await getDb();
    await db.runAsync(
      `INSERT INTO app_meta (key, value) VALUES (?, '1')
       ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT)`,
      usageKey(k),
    );
  } catch {
    // Losing a usage count must never affect ledger data or the save result.
  }
}

export type PendingUsage = Record<UsageCounter, number>;

export async function readPendingUsage(): Promise<PendingUsage> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ key: string; value: string }>(
    `SELECT key, value FROM app_meta WHERE key IN (?, ?, ?)`,
    usageKey("entries_created"),
    usageKey("customers_added"),
    usageKey("shares_sent"),
  );
  const get = (k: UsageCounter): number => {
    const r = rows.find((x) => x.key === usageKey(k));
    return r ? Number(r.value) || 0 : 0;
  };
  return {
    entries_created: get("entries_created"),
    customers_added: get("customers_added"),
    shares_sent: get("shares_sent"),
  };
}

export async function decrementPendingUsage(snapshot: PendingUsage): Promise<void> {
  const db = await getDb();
  // B8: this fires on every launch check-in success — exactly while the launch
  // pull/sweep is applying its backlog under applyEventMutex. withTransactionAsync
  // is non-exclusive on the shared connection, so an un-mutexed BEGIN here can
  // collide with that in-flight transaction and its rollback tears the victim
  // into autocommit statements (silent event/projection divergence). Serialize
  // under the same mutex. This body only touches app_meta (no applyEvent), so it
  // can never re-enter the mutex and deadlock. Lazy require avoids a static
  // import cycle (projection -> db-tx -> db).
  const { applyEventMutex } = require("./projection") as typeof import("./projection");
  await applyEventMutex.runExclusive(async () => {
    await db.withTransactionAsync(async () => {
      for (const k of ["entries_created", "customers_added", "shares_sent"] as const) {
        const n = snapshot[k];
        if (n <= 0) continue;
        await db.runAsync(
          `UPDATE app_meta SET value = CAST(MAX(0, CAST(value AS INTEGER) - ?) AS TEXT) WHERE key = ?`,
          n,
          usageKey(k),
        );
      }
    });
  });
}

// Thin wrappers around the transaction-aware primitives in db-tx.ts. These
// versions open their own implicit autocommit transaction per call — fine for
// UI banner state, NOT safe for the hlc_last cursor (which uses the *InTx
// variants inside withTransactionAsync).
export async function getAppMeta(key: string): Promise<string | null> {
  const db = await getDb();
  return getAppMetaInTx(db, key);
}

export async function setAppMeta(key: string, value: string): Promise<void> {
  const db = await getDb();
  return setAppMetaInTx(db, key, value);
}

// ---------------------------------------------------------------------------
// Vault list helpers — D-ARCHIVED-VAULT-FILTER
//
// Two distinct entry points, never one with a flag:
//
//   listActiveVaults()      → archived_at IS NULL
//   listRestorableVaults()  → deleted, and I can still bring them back
//
// Returning a flagged-union with `archived: boolean` would push the filter
// to every call site (the v0 mistake we just cleaned up in
// VaultPickerSheet / ProfileSettingsSheet). The split forces the call site
// to declare intent at compile time: "I want the picker list" vs "I want
// the deleted Kaatas". Adding a third surface means a third helper, not a
// third call-site filter.
// ---------------------------------------------------------------------------

export type VaultListRow = {
  id: string;
  name: string;
  currency: string;
  archived: boolean;
  archived_at: number | null;
};

export async function listActiveVaults(order: "name" | "recent" = "name"): Promise<VaultListRow[]> {
  const db = await getDb();
  const sort = order === "recent" ? "updated_at DESC, name COLLATE NOCASE" : "name COLLATE NOCASE";
  // Exclude kaatas I've LEFT / been removed from: a vault where I have a REVOKED
  // membership row and NO active one. Vaults with no membership rows at all
  // (a local solo store, empty mirror) stay visible — I'm the implicit owner.
  // Matched against ALL of my account ids (Google + device-key) so a kaata I
  // was paired into (membership keyed by the device-key id) is filtered out
  // after I leave even when signed in. If my id can't be resolved, don't filter
  // (show every non-archived vault — local-only-must-keep-working invariant).
  // (Matee: "I leave a kaata ... but it still shows in the switcher".)
  const candidates = await resolveAccountIdCandidates(getAccountIdSync());
  let rows: { id: string; name: string; currency: string; archived_at: number | null }[];
  if (candidates.length > 0) {
    const ph = candidates.map(() => "?").join(",");
    rows = await db.getAllAsync(
      `SELECT v.id, v.name, v.currency, v.archived_at
         FROM vaults v
        WHERE v.archived_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM app_meta WHERE key='vault_restore:' || v.id AND value='downloading')
          AND NOT (
            EXISTS (SELECT 1 FROM vault_members_mirror m
                     WHERE m.vault_id = v.id AND m.account_id IN (${ph})
                       AND m.revoked_at IS NOT NULL)
            AND NOT EXISTS (SELECT 1 FROM vault_members_mirror m
                     WHERE m.vault_id = v.id AND m.account_id IN (${ph})
                       AND m.revoked_at IS NULL)
          )
        ORDER BY ${sort}`,
      ...candidates,
      ...candidates,
    );
  } else {
    rows = await db.getAllAsync(
      `SELECT id, name, currency, archived_at FROM vaults
        WHERE archived_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM app_meta WHERE key='vault_restore:' || vaults.id AND value='downloading')
        ORDER BY ${sort}`,
    );
  }
  return rows.filter((r) => !isLimitedVault(r.id)).map((r) => ({
    id: r.id,
    name: r.name,
    currency: r.currency || "AFN",
    archived: false,
    archived_at: null,
  }));
}

// The server erases its copy after 30 days, so a Kaata that reached it leaves
// this list then. One that never did is only on this phone, and stays. Someone
// else's deleted Kaata is not mine to restore.
export async function listRestorableVaults(): Promise<(VaultListRow & { archived_at: number; localOnly: boolean })[]> {
  const db = await getDb();
  const candidates = await resolveAccountIdCandidates(getAccountIdSync());
  const mine = candidates.map(() => "?").join(",") || "NULL";
  const rows = await db.getAllAsync<{
    id: string;
    name: string;
    currency: string;
    archived_at: number;
    localOnly: number;
  }>(
    `SELECT v.id, v.name, v.currency, v.archived_at, v.registered_with_server_at IS NULL AS localOnly
       FROM vaults v
      WHERE v.archived_at IS NOT NULL
        AND (v.archived_at > ? OR v.registered_with_server_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM vault_members_mirror m
                         WHERE m.vault_id = v.id AND m.account_id IN (${mine})
                           AND m.role <> 'owner')
      ORDER BY v.archived_at DESC`,
    restorableSince(),
    ...candidates,
  );
  return rows.filter((r) => !isLimitedVault(r.id)).map((r) => ({
    id: r.id,
    name: r.name,
    currency: r.currency || "AFN",
    archived: true,
    archived_at: r.archived_at,
    localOnly: !!r.localOnly,
  }));
}

/** Every denomination with ledger history, plus the book's current default. */
export async function listLedgerCurrencies(vaultId: string, tx?: import("./db-tx").SQLiteTx): Promise<string[]> {
  const db = tx ?? await getDb();
  const vault = await db.getFirstAsync<{
    currency: string;
    legacy_currency: string | null;
    default_entry_currency: string | null;
  }>("SELECT currency,legacy_currency,default_entry_currency FROM vaults WHERE id=?", vaultId);
  if (!vault) return [];
  const setting = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM vault_settings WHERE vault_id=? AND key='default_entry_currency'",
    vaultId,
  );
  let settingCurrency = setting?.value;
  if (settingCurrency) {
    try {
      const parsed = JSON.parse(settingCurrency);
      if (typeof parsed === "string") settingCurrency = parsed;
    } catch {}
  }
  const preferred = [settingCurrency, vault.default_entry_currency, vault.currency, "AFN"].find(
    isValidCurrencyCode,
  )!;
  // Enumerate codes from the covering currency index, then check for one
  // live entry per code. Untagged entries use the legacy code added below.
  const rows = await db.getAllAsync<{ currency: string }>(
    `WITH codes AS (
       SELECT DISTINCT currency FROM entries WHERE vault_id=? AND currency IS NOT NULL
     )
     SELECT c.currency FROM codes c WHERE EXISTS (
       SELECT 1 FROM entries e WHERE e.vault_id=? AND e.currency=c.currency AND e.deleted_at IS NULL
     )
     UNION SELECT currency FROM tab_links WHERE vault_id=?`,
    vaultId,
    vaultId,
    vaultId,
  );
  const codes = new Set([
    preferred,
    // The frozen legacy unit still decodes unsigned currency fields. A
    // switched book offers it only if a real row uses it again.
    ...((await getAppMetaInTx(db, "rial_version:" + vaultId)) ? [] : [vault.legacy_currency ?? vault.currency]),
    ...rows.map((row) => row.currency),
  ]);
  return [...codes]
    .filter((code) => /^[A-Z]{3}$/.test(code))
    .sort((a, b) => (a === preferred ? -1 : b === preferred ? 1 : a.localeCompare(b)));
}

export type CurrencyBalanceSummary = {
  currency: string;
  collect: number;
  pay: number;
  pending: boolean;
};

/** Whole-book balances in each denomination, independent of a visible search
 * or selected currency. Opposing contacts remain separate collect/pay totals.
 * Pending shared books have unknown amounts; callers must not present their
 * partial figures as complete. Zero rows remain available for empty states. */
export async function listCurrencyBalanceSummaries(
  vaultId: string,
): Promise<CurrencyBalanceSummary[]> {
  const { applyEventMutex } = require("./projection") as typeof import("./projection");
  const { sumAmounts } = require("./money") as typeof import("./money");
  return applyEventMutex.runExclusive(async () => {
    const currencies = await listLedgerCurrencies(vaultId);
    return Promise.all(
      currencies.map(async (currency) => {
        const people = await listAllPeopleForSearch(vaultId, currency);
        const known = people.filter((person) => person.tab_unsynced !== 1);
        return {
          currency,
          collect: sumAmounts(
            known.filter((person) => person.balance > 0).map((person) => person.balance),
          ),
          pay: sumAmounts(
            known.filter((person) => person.balance < 0).map((person) => -person.balance),
          ),
          pending: known.length !== people.length,
        };
      }),
    );
  });
}

// D-ACTIVE-VAULT-REACTIVE: cheap 1-row read for the home-screen safety
// net. Returns the archived_at timestamp (null = active) for one vault
// id. Returns Date.now() (a "treat as archived" sentinel) if the row
// doesn't exist — the caller's fallback path is identical for archived
// and missing rows, so we collapse both into one signal.
export async function getActiveVaultArchivedAt(vaultId: string): Promise<number | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ archived_at: number | null }>(
    `SELECT archived_at FROM vaults WHERE id = ?`,
    vaultId,
  );
  if (!row) return Date.now(); // row missing → treat as archived
  return row.archived_at;
}

// D-DEFENSIVE-ARCHIVED-GUARD: cheap status check used by create-flows
// (entry/new, person/new, home FAB) to refuse writes when the active
// vault has been archived out from under the user — e.g. a remote
// vault_setting_set landed via mesh between the screen load and the
// user tap. Returns:
//   - { state: "none" }       → no active vault id at all
//   - { state: "archived" }   → active vault exists but archived_at is set
//   - { state: "ok" }         → active vault is writable
// Resolves to "none" if the vault row is missing (e.g. ledger reset).
export async function getActiveVaultArchivedState(): Promise<
  { state: "none" } | { state: "archived" } | { state: "ok" }
> {
  const vaultId = getActiveVaultIdSyncMaybe();
  if (!vaultId) return { state: "none" };
  const db = await getDb();
  const row = await db.getFirstAsync<{ archived_at: number | null }>(
    `SELECT archived_at FROM vaults WHERE id = ?`,
    vaultId,
  );
  if (!row) return { state: "none" };
  return row.archived_at != null ? { state: "archived" } : { state: "ok" };
}
