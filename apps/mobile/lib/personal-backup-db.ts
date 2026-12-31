// Portable copies are data, never a login or permission grant. Only the copy
// is sanitized. Installation happens on the next boot, before getDb opens.
import { File } from "expo-file-system";
import * as SQLite from "expo-sqlite";
import { sha256 } from "@noble/hashes/sha256";
import { BACKEND_URL_FALLBACK } from "../constants/env";
import {
  captureCurrentSession,
  applyForUnchangedLocalSession,
  SessionChangedError,
  type SessionSnapshot,
} from "./auth";
import { DB_NAME, getDb } from "./db-tx";
import { rollbackBillPreview } from "./bill-rollback";
import {
  BACKUP_DATABASE_LIMIT,
  DriveBackupTooLargeError,
  readDriveBackupTables,
} from "./drive-backup";
import {
  PERSONAL_BACKUP_EXPORT as EXPORT,
  PERSONAL_BACKUP_JOINED_RECOVERY_KEY,
  PERSONAL_BACKUP_RESTORE_STAGE as STAGE,
  PERSONAL_BACKUP_RESTORE_MARKER as RECEIPT,
  PERSONAL_BACKUP_RESTORE_MARKER_SCRATCH as RECEIPT_SCRATCH,
  PERSONAL_BACKUP_RESTORE_PARKED as PARKED,
} from "./db-backup";
import { buildLocalAccountId } from "./trust/account-id";
import { decodeTransaction, type StoredTransaction } from "./transaction-model";
import { decodeInventory, type StoredInventory } from "./inventory-state";
import { decodeCash, type StoredCash } from "./cash-book-model";
import { hawalaInputOf } from "./hawala-model";
export type PersonalBackupErrorCode =
  | "ownership"
  | "ownershipUnavailable"
  | "noOwnedVaults"
  | "differentAccount"
  | "notEmpty"
  | "invalid"
  | "empty"
  | "unsupported"
  | "saveUnavailable"
  | "tooLarge"
  | "sessionChanged"
  | "busy";
export class PersonalBackupError extends Error {
  constructor(public readonly code: PersonalBackupErrorCode) {
    super(code);
    this.name = "PersonalBackupError";
  }
}
const INFO = "personal_backup_info";
const ORIGINAL_SCHEMA = "051_tally_removal_requests";
const TALLY_NOTES_SCHEMA = "052_tally_notes";
const TALLY_NOTE_NUMBERS_SCHEMA = "053_tally_note_number";
const SHARED_INVITATION_DECLINE_SCHEMA = "054_shared_invitation_decline";
const SHARED_TAB_BINDINGS_SCHEMA = "055_shared_tab_bindings";
const TALLY_MEDIA_SCHEMA = "056_tally_media_outbox";
const TALLY_PDF_SCHEMA = "062_tally_pdf";
const BILL_ATTACHMENTS_SCHEMA = "063_bill_attachments";
const PRODUCT_PHOTOS_SCHEMA = "064_product_photos";
const HAWALA_SCHEMA = "065_hawalas";
const HAWALA_RECOVERY = "066_hawala_recovery";
const HAWALA_TRIGGER = "immutable_hawala_entry";
const TRANSACTION_SCHEMA = "057_book_transactions";
const INVENTORY_SCHEMA = "058_book_inventory";
const TRANSFER_SCHEMA = "059_customer_transfers";
const RECEIPT_SCHEMA = "060_receipt_method";
const CASH_SCHEMA = "061_book_cashbook";
const CASH_EXCHANGE_SCHEMA = "067_cashbook_exchanges";
const HAWALA_CASH_AMOUNTS_SCHEMA = "068_hawala_cash_amounts";
const HAWALA_OFFLINE_SCHEMA = "069_hawala_offline";
const HAWALA_NOTES_SCHEMA = "070_hawala_notes";
const TAB_PROPOSAL_SCHEMA = "071_tab_proposals";
const PULLED_HISTORY_SCHEMA = "072_check_pulled_history";
const INVENTORY_SIZES_SCHEMA = "073_inventory_sizes";
const CUSTOMER_NUMBERS_SCHEMA = "074_customer_numbers";
const tabProposalColumns = ["proposal_json", "replaces_entry_id", "replaced_by_entry_id"];
const HAWALA_NOTE_TRIGGERS = ["immutable_hawala_note", "hawala_note_shown"];
const TRANSFER_TRIGGER = "immutable_transfer_entry";
const TRANSFER_INDEX = "idx_customer_transfer_side";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MEMBER_ROLES = new Set(["manager", "editor", "clerk", "viewer"]);
const TABLES = new Set([
  "app_meta",
  "schema_migrations",
  "users",
  "shop_profile",
  "relationships",
  "entries",
  "tally_notes",
  "tally_media_outbox",
  "book_transactions",
  "book_inventory",
  "book_cashbook",
  "book_hawala_cash",
  "hawala_journal",
  "hawala_outbox",
  "hawala_notes",
  "event_log",
  "vaults",
  "vault_members_mirror",
  "sync_state",
  "projection_conflicts",
  "pending_invitations",
  "vault_settings",
  "vault_credentials",
  "revocation_list",
  "mem_samples",
  "crash_outbox",
  "vault_device_registry",
  "settlements",
  "tab_links",
  "tab_books",
  "tab_entries",
  "tab_outbox",
  "tab_failed_ops",
  "tab_settlements",
  "vault_member_profiles",
  "customer_credit_limits",
  "credit_admission_intents",
  "customer_groups",
  "customer_reminders",
  "kaata_credit_defaults",
  "vault_member_credit_permissions",
  "credit_mutation_baselines",
  "credit_alert_policies",
  "customer_credit_limit_notifications",
  INFO,
]);
const KEEP_META = new Set([
  "account_id",
  "active_vault_id",
  "default_vault_id",
  "onboarding_step",
  "locale",
  "app_locale",
  "locale_pref",
  "calendar_pref",
  "kaata_use",
  "qamari_offset",
  "default_currency",
  "share_lang_pref",
  "theme",
  "calendar",
  "calendar_mode",
  "number_style",
  "hlc_last",
  "mesh_device_ed25519_pubkey",
  "retired_device_pubkeys",
]);
const TARGET_META = [
  "install_id",
  "installed_at_unix_ms",
  "backend_url_override",
  "mesh_server_pubkey_primary",
  "mesh_server_pubkey_rotation",
  "mesh_server_pubkey_pinned_at_ms",
];
// Who pays the owner's debts never leaves the phone. A restore keeps what is here.
const phoneOnly = (values: Meta) =>
  [...values].filter(([key]) => key.startsWith("debts_after_me:")).sort();
const CLEAR_TABLES = [
  // Device/account-bound upload requests are never portable. This includes
  // blocked uploads and uncertain sends. secure_delete and VACUUM also remove
  // their binary contents from unused pages of the exported copy.
  "tally_media_outbox",
  "pending_invitations",
  "projection_conflicts",
  "vault_credentials",
  "mem_samples",
  "crash_outbox",
  "vault_member_profiles",
  "customer_reminders",
  "sync_state",
];
type DB = SQLite.SQLiteDatabase;
type Meta = Map<string, string>;
type Vault = {
  id: string;
  account_id: string | null;
  registered_with_server_at: number | null;
  vault_trust_anchor_pubkey: string | null;
  is_default: number;
  archived_at: number | null;
};
type CloudVault = { role: string; vault_trust_anchor_pubkey?: unknown };
export type PersonalBackupCoverage = {
  included: number;
  skipped: number;
  skippedPending: number;
  /** The kaatas in the copy. Missing for copies made before 3.2.0. */
  vaults?: string[];
};
type BackupInfo = {
  version: 1;
  accountId: string | null;
  createdAt: number;
};
type Receipt = {
  version: 1;
  hash: string;
  accountId: string | null;
  installId: string;
  installedAt: string;
};
type CatalogRow = {
  type: string;
  name: string;
  tbl_name: string;
  sql: string | null;
};
/** Android keeps this process when Kaata is left with the back button, so a later start
 *  can meet a copy or a restore that still goes on. */
let running: { restore: boolean; ended: Promise<void> } | null = null;
let exportHeld = false;
function fail(code: PersonalBackupErrorCode): never {
  throw new PersonalBackupError(code);
}
function file(name: string): File {
  const directory = SQLite.defaultDatabaseDirectory;
  return new File(directory.startsWith("file://") ? directory : `file://${directory}`, name);
}
function remove(name: string): void {
  const f = file(name);
  if (f.exists) f.delete();
}
function removeDatabase(name: string): void {
  for (const suffix of ["", "-wal", "-shm", "-journal"]) remove(name + suffix);
}
function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (n) => n.toString(16).padStart(2, "0")).join("");
}
function hashFile(name: string): string {
  return hex(sha256(file(name).bytesSync()));
}
function quote(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}
function sqlTokens(sql: string | null): string[] {
  // Preserve literal contents; whitespace or case inside a CHECK literal is
  // meaningful. Ignore only harmless identifier quoting/formatting.
  return (
    (sql ?? "").match(
      /'(?:''|[^'])*'|"(?:""|[^"])*"|`[^`]*`|\[[^\]]*\]|[A-Za-z_][\w]*|\d+|[^\s;]/g,
    ) ?? []
  ).map((token) =>
    token.startsWith("'") ? token : token.replace(/^["`\[]|["`\]]$/g, "").toLowerCase(),
  );
}
function normalizedSQL(sql: string | null): string {
  return sqlTokens(sql).join(" ");
}
function tableDefinition(sql: string | null, omittedColumns: string[] = []): string {
  const tokens = sqlTokens(sql),
    start = tokens.indexOf("(");
  if (start < 0) fail("unsupported");
  const definitions: string[] = [];
  let depth = 1,
    part: string[] = [],
    end = start;
  for (let index = start + 1; index < tokens.length; index++) {
    const token = tokens[index];
    if (token === "(") depth++;
    if (token === ")") depth--;
    if (depth === 0) {
      definitions.push(part.join(" "));
      end = index;
      break;
    }
    if (token === "," && depth === 1) {
      definitions.push(part.join(" "));
      part = [];
    } else part.push(token);
  }
  if (depth !== 0) fail("unsupported");
  // ALTER TABLE appends columns; fresh installs may declare those columns
  // earlier. Preserve every constraint/expression while ignoring that order.
  return JSON.stringify({
    definitions: definitions.filter((definition) => !omittedColumns.includes(definition)).sort(),
    options: tokens.slice(end + 1),
  });
}
async function exclusive<T>(work: () => Promise<T>, restore = false): Promise<T> {
  if (running || exportHeld) fail("busy");
  let end!: () => void;
  running = { restore, ended: new Promise<void>((resolve) => (end = resolve)) };
  try {
    return await work();
  } catch (error) {
    if (error instanceof PersonalBackupError) throw error;
    if (error instanceof SessionChangedError) fail("sessionChanged");
    const wrapped = new PersonalBackupError("invalid");
    (
      wrapped as Error & {
        cause?: unknown;
      }
    ).cause = error;
    throw wrapped;
  } finally {
    running = null;
    end();
  }
}
async function open(name: string): Promise<DB> {
  const db = await SQLite.openDatabaseAsync(name, { useNewConnection: true });
  try {
    await db.execAsync("PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000;");
    return db;
  } catch (error) {
    await db.closeAsync();
    throw error;
  }
}
async function tables(db: DB): Promise<Set<string>> {
  return new Set(
    (
      await db.getAllAsync<{
        name: string;
      }>("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    ).map((row) => row.name),
  );
}
async function meta(db: DB): Promise<Meta> {
  if (!(await tables(db)).has("app_meta")) return new Map();
  return new Map(
    (
      await db.getAllAsync<{
        key: string;
        value: string;
      }>("SELECT key,value FROM app_meta")
    ).map((row) => [row.key, row.value]),
  );
}
async function setMeta(db: DB, key: string, value: string): Promise<void> {
  await db.runAsync(
    "INSERT INTO app_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    key,
    value,
  );
}
async function count(db: DB, name: string): Promise<number> {
  if (!(await tables(db)).has(name)) return 0;
  return (
    (
      await db.getFirstAsync<{
        n: number;
      }>(`SELECT COUNT(*) AS n FROM ${quote(name)}`)
    )?.n ?? 0
  );
}
async function integrity(db: DB): Promise<void> {
  const result = await db.getAllAsync<Record<string, string>>("PRAGMA quick_check");
  if (result.length !== 1 || Object.values(result[0])[0] !== "ok") fail("invalid");
  if ((await db.getAllAsync("PRAGMA foreign_key_check")).length) fail("invalid");
}
async function catalog(db: DB): Promise<CatalogRow[]> {
  return db.getAllAsync<CatalogRow>(
    "SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name",
  );
}
async function validateSchema(db: DB, trusted?: DB): Promise<void> {
  const items = await catalog(db);
  const names = new Set(items.filter((r) => r.type === "table").map((r) => r.name));
  for (const required of [
    "app_meta",
    "schema_migrations",
    "users",
    "vaults",
    "vault_members_mirror",
    "event_log",
    "relationships",
    "entries",
  ])
    if (!names.has(required)) fail("unsupported");
  for (const item of items) {
    if (
      (!TABLES.has(item.tbl_name) && item.tbl_name !== "_old_shopkeeper") ||
      !["table", "index", "trigger"].includes(item.type) ||
      /\bVIRTUAL\s+TABLE\b/i.test(item.sql ?? "")
    )
      fail("unsupported");
    if (
      item.type === "trigger" &&
      ![
        "event_log_state_machine_insert",
        "event_log_state_machine_update",
        "vaults_freeze_legacy_currency",
        "tab_links_insert_book",
        "tab_links_delete_book",
        TRANSFER_TRIGGER,
        HAWALA_TRIGGER,
        "hawala_note_saved",
        ...HAWALA_NOTE_TRIGGERS,
      ].includes(item.name)
    )
      fail("unsupported");
  }
  const migrations = await db.getAllAsync<{
    name: string;
  }>("SELECT name FROM schema_migrations");
  const hasTallyNotes = migrations.some((row) => row.name === TALLY_NOTES_SCHEMA);
  const hasTallyNoteNumbers = migrations.some((row) => row.name === TALLY_NOTE_NUMBERS_SCHEMA);
  const hasSharedInvitationDecline = migrations.some(
    (row) => row.name === SHARED_INVITATION_DECLINE_SCHEMA,
  );
  const hasSharedBindings = migrations.some((row) => row.name === SHARED_TAB_BINDINGS_SCHEMA);
  const hasMedia = migrations.some((row) => row.name === TALLY_MEDIA_SCHEMA);
  const hasTransactions = migrations.some((row) => row.name === TRANSACTION_SCHEMA);
  const hasInventory = migrations.some((row) => row.name === INVENTORY_SCHEMA);
  const hasTransfers = migrations.some((row) => row.name === TRANSFER_SCHEMA);
  const hasReceipts = migrations.some((row) => row.name === RECEIPT_SCHEMA);
  const hasCash = migrations.some((row) => row.name === CASH_SCHEMA);
  const hasPdf = migrations.some((row) => row.name === TALLY_PDF_SCHEMA);
  const hasBillAttachments = migrations.some((row) => row.name === BILL_ATTACHMENTS_SCHEMA);
  const hasProductPhotos = migrations.some((row) => row.name === PRODUCT_PHOTOS_SCHEMA);
  const hasHawalas = migrations.some((row) => row.name === HAWALA_SCHEMA);
  const hasHawalaRecovery = migrations.some((row) => row.name === HAWALA_RECOVERY);
  const hasCashExchanges = migrations.some((row) => row.name === CASH_EXCHANGE_SCHEMA);
  const hasHawalaCashAmounts = migrations.some((row) => row.name === HAWALA_CASH_AMOUNTS_SCHEMA);
  const hasHawalaOffline = migrations.some((row) => row.name === HAWALA_OFFLINE_SCHEMA);
  const hasHawalaNotes = migrations.some((row) => row.name === HAWALA_NOTES_SCHEMA);
  const hasTabProposals = migrations.some((row) => row.name === TAB_PROPOSAL_SCHEMA);
  const hasSizes = migrations.some((row) => row.name === INVENTORY_SIZES_SCHEMA);
  const hasCustomerNumbers = migrations.some((row) => row.name === CUSTOMER_NUMBERS_SCHEMA);
  const hasPulledHistoryCheck = migrations.some((row) => row.name === PULLED_HISTORY_SCHEMA);
  const hawalaCashAmountColumns = ["cash_in_minor", "cash_out_minor"];
  const expectedMigrations =
    51 +
    [
      hasTallyNotes,
      hasTallyNoteNumbers,
      hasSharedInvitationDecline,
      hasSharedBindings,
      hasMedia,
      hasTransactions,
      hasInventory,
      hasTransfers,
      hasReceipts,
      hasCash,
      hasPdf,
      hasBillAttachments,
      hasProductPhotos,
      hasHawalas,
      hasHawalaRecovery,
      hasCashExchanges,
      hasHawalaCashAmounts,
      hasHawalaOffline,
      hasHawalaNotes,
      hasTabProposals,
      hasPulledHistoryCheck,
      hasSizes,
      hasCustomerNumbers,
    ].filter(Boolean).length;
  if (
    migrations.length !== expectedMigrations ||
    !migrations.some((row) => row.name === ORIGINAL_SCHEMA) ||
    (hasTallyNoteNumbers && !hasTallyNotes) ||
    (hasSharedInvitationDecline && !hasTallyNoteNumbers) ||
    (hasSharedBindings && !hasSharedInvitationDecline) ||
    (hasMedia && !hasSharedBindings) ||
    (hasTransactions && !hasMedia) ||
    (hasInventory && !hasTransactions) ||
    (hasTransfers && !hasInventory) ||
    (hasReceipts && !hasTransfers) ||
    (hasCash && !hasReceipts) ||
    (hasPdf && !hasCash) ||
    (hasBillAttachments && !hasPdf) ||
    (hasProductPhotos && !hasBillAttachments) ||
    (hasHawalas && !hasProductPhotos) ||
    (hasHawalaRecovery && !hasHawalas) ||
    (hasCashExchanges && !hasHawalaRecovery) ||
    (hasHawalaCashAmounts && !hasCashExchanges) ||
    (hasHawalaOffline && !hasHawalaCashAmounts) ||
    (hasHawalaNotes && !hasHawalaOffline) ||
    (hasTabProposals && !hasHawalaNotes) ||
    (hasPulledHistoryCheck && !hasTabProposals) ||
    (hasSizes && !hasPulledHistoryCheck) ||
    (hasCustomerNumbers && !hasSizes) ||
    names.has("hawala_notes") !== hasHawalaNotes ||
    names.has("hawala_journal") !== hasHawalaOffline ||
    names.has("hawala_outbox") !== hasHawalaOffline ||
    names.has("book_hawala_cash") !== hasHawalas ||
    names.has("book_cashbook") !== hasCash ||
    names.has("book_inventory") !== hasInventory ||
    names.has("book_transactions") !== hasTransactions ||
    names.has("tally_media_outbox") !== hasMedia ||
    names.has("tab_books") !== hasSharedBindings ||
    names.has("tally_notes") !== hasTallyNotes ||
    new Set(migrations.map((r) => r.name.slice(0, 3))).size !== expectedMigrations ||
    migrations.some(
      (r) =>
        !/^\d{3}_/.test(r.name) ||
        Number(r.name.slice(0, 3)) < 1 ||
        Number(r.name.slice(0, 3)) > expectedMigrations,
    )
  )
    fail("unsupported");
  if (hasHawalas) {
    const columns = await db.getAllAsync<{ name: string }>("PRAGMA table_xinfo(book_hawala_cash)");
    if (
      hawalaCashAmountColumns.some(
        (name) => columns.some((column) => column.name === name) !== hasHawalaCashAmounts,
      )
    )
      fail("unsupported");
  }
  if (hasTallyNotes) {
    const columns = await db.getAllAsync<{ name: string }>("PRAGMA table_xinfo(tally_notes)");
    if (columns.some((column) => column.name === "number_text") !== hasTallyNoteNumbers)
      fail("unsupported");
  }
  // Check linked entries' triggers and unique index in the full SQL
  // comparison against the app's own schema below.
  for (const [name, type, expected] of [
    [TRANSFER_TRIGGER, "trigger", hasTransfers],
    [TRANSFER_INDEX, "index", hasTransfers],
    [HAWALA_TRIGGER, "trigger", hasHawalas],
    ...HAWALA_NOTE_TRIGGERS.map((name) => [name, "trigger", hasHawalaNotes] as const),
  ] as const) {
    const item = items.find((row) => row.name === name);
    if (!!item !== expected || (item && (item.type !== type || item.tbl_name !== "entries")))
      fail("unsupported");
  }
  for (const table of ["entries", "tab_entries"]) {
    const columns = await db.getAllAsync<{ name: string }>(`PRAGMA table_xinfo(${table})`);
    const hasColumn = (name: string) => columns.some((column) => column.name === name);
    if (hasColumn("receipt_method") !== hasReceipts) fail("unsupported");
    if (table === "tab_entries" && tabProposalColumns.some((name) => hasColumn(name) !== hasTabProposals))
      fail("unsupported");
    if (table === "entries" && hasColumn("hawala_id") !== hasHawalas) fail("unsupported");
    if (
      table === "entries" &&
      (hasColumn("transfer_id") !== hasTransfers || hasColumn("transfer_side") !== hasTransfers)
    )
      fail("unsupported");
  }
  const tabLinkColumns = await db.getAllAsync<{ name: string }>("PRAGMA table_xinfo(tab_links)");
  if (
    tabLinkColumns.some((column) => column.name === "invitation_declined_at") !==
      hasSharedInvitationDecline ||
    tabLinkColumns.some((column) => column.name === "invitation_expires_at") !== hasSharedBindings
  )
    fail("unsupported");
  if (trusted) {
    // Older backups keep their original schema until initDb upgrades it.
    const bindingOnlyObjects = new Set([
      "tab_books",
      "tab_links_insert_book",
      "tab_links_delete_book",
      "idx_tab_outbox_scope",
      "idx_tab_failed_ops_scope",
    ]);
    const known = (await catalog(trusted))
      .filter((row) => hasHawalas || (row.name !== HAWALA_TRIGGER && row.tbl_name !== "book_hawala_cash"))
      .filter(
        (row) =>
          hasHawalaOffline ||
          (row.tbl_name !== "hawala_journal" && row.tbl_name !== "hawala_outbox"),
      )
      .filter(
        (row) =>
          hasHawalaNotes ||
          (row.tbl_name !== "hawala_notes" && !HAWALA_NOTE_TRIGGERS.includes(row.name)),
      )
      .filter(
        (row) => hasTransfers || (row.name !== TRANSFER_TRIGGER && row.name !== TRANSFER_INDEX),
      )
      .filter((row) => hasSizes || row.name !== "book_inventory_sizes")
      .filter((row) => hasInventory || row.tbl_name !== "book_inventory")
      .filter((row) => hasCash || row.tbl_name !== "book_cashbook")
      .filter((row) => hasTransactions || row.tbl_name !== "book_transactions")
      .filter((row) => hasMedia || row.tbl_name !== "tally_media_outbox")
      .filter((row) => hasTallyNotes || row.tbl_name !== "tally_notes")
      .filter((row) => hasSharedBindings || !bindingOnlyObjects.has(row.name));
    const trustedMigrations = await trusted.getAllAsync<{
      name: string;
    }>("SELECT name FROM schema_migrations ORDER BY name");
    if (
      JSON.stringify(migrations.map((r) => r.name).sort()) !==
      JSON.stringify(
        trustedMigrations
          .map((row) => row.name)
          .filter((name) => hasTallyNotes || name !== TALLY_NOTES_SCHEMA)
          .filter((name) => hasTallyNoteNumbers || name !== TALLY_NOTE_NUMBERS_SCHEMA)
          .filter((name) => hasSharedInvitationDecline || name !== SHARED_INVITATION_DECLINE_SCHEMA)
          .filter((name) => hasSharedBindings || name !== SHARED_TAB_BINDINGS_SCHEMA)
          .filter((name) => hasMedia || name !== TALLY_MEDIA_SCHEMA)
          .filter((name) => hasTransactions || name !== TRANSACTION_SCHEMA)
          .filter((name) => hasInventory || name !== INVENTORY_SCHEMA)
          .filter((name) => hasTransfers || name !== TRANSFER_SCHEMA)
          .filter((name) => hasReceipts || name !== RECEIPT_SCHEMA)
          .filter((name) => hasCash || name !== CASH_SCHEMA)
          .filter((name) => hasPdf || name !== TALLY_PDF_SCHEMA)
          .filter((name) => hasBillAttachments || name !== BILL_ATTACHMENTS_SCHEMA)
          .filter((name) => hasProductPhotos || name !== PRODUCT_PHOTOS_SCHEMA)
          .filter((name) => hasHawalas || name !== HAWALA_SCHEMA)
          .filter((name) => hasHawalaRecovery || name !== HAWALA_RECOVERY)
          .filter((name) => hasCashExchanges || name !== CASH_EXCHANGE_SCHEMA)
          .filter((name) => hasHawalaCashAmounts || name !== HAWALA_CASH_AMOUNTS_SCHEMA)
          .filter((name) => hasHawalaOffline || name !== HAWALA_OFFLINE_SCHEMA)
          .filter((name) => hasHawalaNotes || name !== HAWALA_NOTES_SCHEMA)
          .filter((name) => hasTabProposals || name !== TAB_PROPOSAL_SCHEMA)
          .filter((name) => hasPulledHistoryCheck || name !== PULLED_HISTORY_SCHEMA)
          .filter((name) => hasCustomerNumbers || name !== CUSTOMER_NUMBERS_SCHEMA)
          .filter((name) => hasSizes || name !== INVENTORY_SIZES_SCHEMA),
      )
    )
      fail("unsupported");
    const compareLegacyBindings =
      !hasSharedBindings &&
      trustedMigrations.some((row) => row.name === SHARED_TAB_BINDINGS_SCHEMA);
    const keys = (rows: CatalogRow[]) =>
      rows
        .filter((r) => r.tbl_name !== INFO && r.tbl_name !== "_old_shopkeeper")
        .map((r) => r.type + ":" + r.name)
        .sort();
    if (JSON.stringify(keys(items)) !== JSON.stringify(keys(known))) fail("unsupported");
    for (const item of items) {
      if (item.name === INFO) continue;
      const prior = known.find((r) => r.name === item.name && r.type === item.type);
      if (!prior) fail("unsupported");
      let expectedSQL = normalizedSQL(prior.sql);
      if (item.name === "tab_outbox" && !hasTabProposals) {
        expectedSQL = expectedSQL.replace(
          normalizedSQL("CHECK(op IN ('append','accept','dispute','void','label','close','proposal'))"),
          normalizedSQL("CHECK(op IN ('append','accept','dispute','void','label','close'))"),
        );
      }
      if (item.name === HAWALA_TRIGGER && !hasHawalaNotes) {
        expectedSQL = expectedSQL.replace(
          normalizedSQL("amount_afn,type,currency,"),
          normalizedSQL("amount_afn,type,note,currency,"),
        );
      }
      if (item.name === TRANSFER_TRIGGER && !hasHawalaNotes) {
        expectedSQL = expectedSQL.replace(
          normalizedSQL("OLD.transfer_id IS NOT NULL AND OLD.hawala_id IS NULL"),
          normalizedSQL("OLD.transfer_id IS NOT NULL"),
        );
      }
      if (item.name === "book_cashbook" && !hasCashExchanges) {
        expectedSQL = expectedSQL.replace(
          normalizedSQL("CHECK(kind IN ('day','private','shared','exchange'))"),
          normalizedSQL("CHECK(kind IN ('day','private','shared'))"),
        );
      }
      if (item.name === "tally_media_outbox" && !hasProductPhotos) {
        expectedSQL = expectedSQL.replace(
          normalizedSQL("CHECK(scope IN ('private','shared','bill','product'))"),
          normalizedSQL("CHECK(scope IN ('private','shared','bill'))"),
        );
      }
      if (item.name === "tally_media_outbox" && !hasBillAttachments) {
        expectedSQL = expectedSQL.replace(
          normalizedSQL("CHECK(scope IN ('private','shared','bill'))"),
          normalizedSQL("CHECK(scope IN ('private','shared'))"),
        );
      }
      if (item.name === "tally_media_outbox" && !hasPdf) {
        expectedSQL = expectedSQL.replace(
          normalizedSQL("CHECK(kind IN ('image','voice','pdf'))"),
          normalizedSQL("CHECK(kind IN ('image','voice'))"),
        );
      }
      if (compareLegacyBindings) {
        // Reverse only migration 055's known structural changes. All other
        // constraints, expressions and trigger bodies still compare exactly.
        if (item.type === "table" && item.name === "tab_links") {
          expectedSQL = expectedSQL
            .replace("tab_id text not null", "tab_id text primary key")
            .replace(", primary key ( tab_id , vault_id )", "");
        } else if (
          item.type === "table" &&
          ["tab_entries", "tab_settlements", "tab_outbox", "tab_failed_ops"].includes(item.name)
        ) {
          expectedSQL = expectedSQL.replaceAll(
            "references tab_books ( tab_id )",
            "references tab_links ( tab_id )",
          );
        } else if (item.type === "index" && item.name === "idx_tab_links_open_rel") {
          expectedSQL = expectedSQL.replace(
            "tab_links ( vault_id , relationship_id , currency )",
            "tab_links ( relationship_id , currency )",
          );
        }
      }
      // Includes CHECK, FK, UNIQUE, STRICT and table options, not just columns.
      if (item.type === "table") {
        const omittedColumns: Array<{ name: string; definition: string }> = [];
        if (item.name === "vault_settings" && !hasCustomerNumbers)
          omittedColumns.push({ name: "customer_number_event_id", definition: "customer_number_event_id text" });
        if (item.name === "tab_entries" && !hasTabProposals)
          for (const name of tabProposalColumns)
            omittedColumns.push({ name, definition: name + " text" });
        if (item.name === "book_hawala_cash" && !hasHawalaCashAmounts)
          for (const name of hawalaCashAmountColumns)
            omittedColumns.push({ name, definition: name + " integer" });
        if (item.name === "tally_media_outbox" && !hasBillAttachments)
          omittedColumns.push({ name: "bill_mutation", definition: "bill_mutation text" });
        if (item.name === "entries" && !hasTransfers) {
          omittedColumns.push({ name: "transfer_id", definition: "transfer_id text" });
          omittedColumns.push({ name: "transfer_side", definition: "transfer_side text" });
        }
        if (item.name === "entries" && !hasHawalas)
          omittedColumns.push({ name: "hawala_id", definition: "hawala_id text" });
        if ((item.name === "entries" || item.name === "tab_entries") && !hasReceipts)
          omittedColumns.push({
            name: "receipt_method",
            definition: normalizedSQL(
              "receipt_method TEXT CHECK(receipt_method IN ('cash','bank','other'))",
            ),
          });
        if (item.name === "tally_notes" && !hasTallyNoteNumbers)
          omittedColumns.push({ name: "number_text", definition: "number_text text" });
        if (item.name === "tab_links" && !hasSharedInvitationDecline)
          omittedColumns.push({
            name: "invitation_declined_at",
            definition: "invitation_declined_at integer",
          });
        if (compareLegacyBindings && item.name === "tab_links")
          omittedColumns.push({
            name: "invitation_expires_at",
            definition: "invitation_expires_at integer",
          });
        if (compareLegacyBindings && ["tab_outbox", "tab_failed_ops"].includes(item.name))
          omittedColumns.push({
            name: "vault_id",
            definition: "vault_id text not null default ''",
          });
        if (
          tableDefinition(
            expectedSQL,
            omittedColumns.map((column) => column.definition),
          ) !== tableDefinition(item.sql)
        )
          fail("unsupported");
        const shape = async (handle: DB, omittedNames: string[] = []) =>
          (
            await handle.getAllAsync<Record<string, unknown>>(
              `PRAGMA table_xinfo(${quote(item.name)})`,
            )
          )
            .filter((row) => !omittedNames.includes(String(row.name)))
            .map(({ cid, ...row }) => {
              if (handle === trusted && compareLegacyBindings && item.name === "tab_links") {
                if (row.name === "tab_id") return { ...row, notnull: 0, pk: 1 };
                if (row.name === "vault_id") return { ...row, pk: 0 };
              }
              return row;
            })
            .sort((a, b) => String(a.name).localeCompare(String(b.name)));
        if (
          JSON.stringify(await shape(db)) !==
          JSON.stringify(
            await shape(
              trusted,
              omittedColumns.map((column) => column.name),
            ),
          )
        )
          fail("unsupported");
      } else if (expectedSQL !== normalizedSQL(item.sql)) fail("unsupported");
    }
    // Checked at staging and again before the database swap. Never let an
    // imported URI, identifier or byte stream become a signed-in user's upload.
    if (hasMedia && (await count(db, "tally_media_outbox"))) fail("invalid");
    if (hasTransactions) {
      const owner = (await meta(db)).get("account_id") || "";
      if (hasHawalaOffline)
        for (const row of await db.getAllAsync<{
          id: string;
          account_id: string;
          input: string;
          entries: string;
          request: string | null;
        }>("SELECT id,account_id,input,entries,request FROM hawala_outbox")) {
          try {
            const entries: unknown = JSON.parse(row.entries);
            if (
              row.account_id !== owner ||
              row.request !== null ||
              hawalaInputOf(JSON.parse(row.input)).id !== row.id ||
              !Array.isArray(entries) ||
              !entries.every((id) => typeof id === "string" && UUID.test(id))
            )
              fail("invalid");
          } catch {
            fail("invalid");
          }
        }
      if (hasCash) {
        for (const row of await db.getAllAsync<StoredCash>("SELECT * FROM book_cashbook")) {
          try {
            decodeCash(row);
          } catch {
            fail("invalid");
          }
          if (row.account_id !== "" && row.account_id !== owner) fail("invalid");
        }
      }
      if (hasInventory) {
        for (const row of await db.getAllAsync<StoredInventory>("SELECT * FROM book_inventory")) {
          try {
            decodeInventory(row);
          } catch {
            fail("invalid");
          }
          if (row.account_id !== "" && row.account_id !== owner) fail("invalid");
        }
      }
      for (const row of await db.getAllAsync<StoredTransaction>(
        "SELECT * FROM book_transactions",
      )) {
        try {
          decodeTransaction(row);
        } catch {
          fail("invalid");
        }
        if (row.account_id !== "" && row.account_id !== owner) fail("invalid");
      }
    }
  }
}
function accountFromJWT(jwt: string | null): string | null {
  if (!jwt) return null;
  try {
    const body = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const account = JSON.parse(atob(body.padEnd(Math.ceil(body.length / 4) * 4, "="))).account_id;
    if (typeof account !== "string" || !UUID.test(account)) fail("differentAccount");
    return account;
  } catch {
    return fail("differentAccount");
  }
}
function matchSession(
  values: Meta,
  session: SessionSnapshot,
  expected?: string | null,
): string | null {
  const bound = values.get("account_id") || null;
  const jwtAccount = accountFromJWT(session.jwt);
  if (bound !== jwtAccount || (expected !== undefined && bound !== expected))
    fail("differentAccount");
  return bound;
}
/** The server erases a deleted kaata after 30 days and no longer lists it, while the phone
 *  keeps its row. It must not stop the other kaatas from being copied or restored. */
function erasedAfterDeletion(vault: Vault, cloud: ReadonlyMap<string, CloudVault>): boolean {
  return (
    vault.registered_with_server_at !== null && vault.archived_at !== null && !cloud.has(vault.id)
  );
}
async function selectBackupVaults(
  db: DB,
  accountId: string | null,
  {
    cloud,
    skipKnownNonOwners = false,
  }: { cloud?: ReadonlyMap<string, CloudVault>; skipKnownNonOwners?: boolean } = {},
) {
  const values = await meta(db);
  const publicKeys = [values.get("mesh_device_ed25519_pubkey")];
  try {
    const retired: unknown = JSON.parse(values.get("retired_device_pubkeys") ?? "[]");
    if (
      !Array.isArray(retired) ||
      retired.length > 100 ||
      retired.some((v) => typeof v !== "string")
    )
      fail("invalid");
    publicKeys.push(...retired);
  } catch {
    fail("invalid");
  }
  const keys = publicKeys.filter((v): v is string => !!v);
  const localOwners = keys.map((key) => {
    try {
      return buildLocalAccountId(key);
    } catch {
      return fail("invalid");
    }
  });
  const vaults = await db.getAllAsync<Vault>(
    `SELECT id, account_id, registered_with_server_at, vault_trust_anchor_pubkey,
            is_default, archived_at FROM vaults ORDER BY id`,
  );
  if (!vaults.length) fail("empty");
  const owned: Vault[] = [];
  const skipped: Vault[] = [];
  for (const vault of vaults) {
    if (!UUID.test(vault.id)) fail("ownership");
    const memberships = await db.getAllAsync<{
      account_id: string;
      role: string;
      accepted_at: number | null;
      revoked_at: number | null;
    }>(
      "SELECT account_id,role,accepted_at,revoked_at FROM vault_members_mirror WHERE vault_id=?",
      vault.id,
    );
    // A real account row wins over local sentinels, including an explicit
    // revocation. Untouched pre-sign-in books can still belong to the local key.
    const real = accountId ? memberships.find((row) => row.account_id === accountId) : undefined;
    const effective =
      real ??
      localOwners.map((id) => memberships.find((row) => row.account_id === id)).find(Boolean);
    const mine =
      effective?.role === "owner" &&
      effective.accepted_at !== null &&
      effective.revoked_at === null;
    const foreign = vault.account_id !== null && vault.account_id !== accountId;
    // A confirmed member seat (including a removed seat) is safe to exclude.
    // Ambiguous ownership still stops the snapshot. An imported candidate
    // must contain only owned books and cannot skip untrusted rows.
    const cloudRole = cloud?.get(vault.id)?.role;
    const knownNonOwner =
      !mine &&
      (foreign ||
        effective?.revoked_at != null ||
        (effective?.accepted_at != null && MEMBER_ROLES.has(effective.role)));
    if (
      skipKnownNonOwners &&
      ((accountId && cloud && erasedAfterDeletion(vault, cloud)) ||
        (cloudRole === undefined ? knownNonOwner : MEMBER_ROLES.has(cloudRole)))
    ) {
      skipped.push(vault);
      continue;
    }
    // An unregistered book has no server ownership proof. Its original anchor
    // must instead be one of this installation's own current/retired keys.
    if (
      !mine ||
      foreign ||
      (!accountId && vault.registered_with_server_at !== null) ||
      ((!real || !vault.account_id || vault.registered_with_server_at === null) &&
        !keys.includes(vault.vault_trust_anchor_pubkey ?? ""))
    )
      fail("ownership");
    owned.push(vault);
  }
  if (!owned.length) fail("noOwnedVaults");
  return { owned, skipped };
}

async function assertLedgerScope(db: DB, accountId: string | null): Promise<void> {
  const names = await tables(db);
  const self = await db.getAllAsync<{
    account_id: string | null;
  }>("SELECT account_id FROM users WHERE is_local_self=1");
  if (self.length !== 1 || (self[0].account_id !== null && self[0].account_id !== accountId))
    fail("ownership");
  for (const table of [
    "relationships",
    "entries",
    "tally_notes",
    "book_transactions",
    "book_inventory",
    "book_cashbook",
    "book_hawala_cash",
    "hawala_journal",
    "hawala_outbox",
    "hawala_notes",
    "event_log",
    "shop_profile",
    "tab_links",
    "settlements",
    "customer_groups",
    "customer_credit_limits",
    "credit_admission_intents",
    "credit_mutation_baselines",
    "credit_alert_policies",
    "customer_credit_limit_notifications",
  ]) {
    if (!names.has(table)) continue;
    if (
      await db.getFirstAsync(
        `SELECT 1 FROM ${quote(table)} r WHERE r.vault_id IS NULL OR NOT EXISTS(SELECT 1 FROM vaults v WHERE v.id=r.vault_id) LIMIT 1`,
      )
    )
      fail("ownership");
  }
  for (const table of ["tab_entries", "tab_outbox", "tab_failed_ops", "tab_settlements"]) {
    if (!names.has(table)) continue;
    if (
      await db.getFirstAsync(
        `SELECT 1 FROM ${quote(table)} r WHERE NOT EXISTS(SELECT 1 FROM tab_links t WHERE t.tab_id=r.tab_id${
          names.has("tab_books") && ["tab_outbox", "tab_failed_ops"].includes(table)
            ? " AND t.vault_id=r.vault_id"
            : ""
        }) LIMIT 1`,
      )
    )
      fail("ownership");
  }
}

async function ownedVaults(db: DB, accountId: string | null): Promise<Vault[]> {
  const { owned } = await selectBackupVaults(db, accountId);
  await assertLedgerScope(db, accountId);
  return owned;
}

async function pruneJoinedVaults(
  db: DB,
  { owned, skipped }: { owned: Vault[]; skipped: Vault[] },
): Promise<PersonalBackupCoverage> {
  const coverage = {
    included: owned.length,
    skipped: skipped.length,
    skippedPending: 0,
    vaults: owned.map(({ id }) => id),
  };
  if (!skipped.length) return coverage;

  const names = await tables(db);
  const skippedIds = JSON.stringify(skipped.map(({ id }) => id));
  const excluded = "SELECT value FROM json_each(?)";
  const pending = [
    `EXISTS (SELECT 1 FROM event_log e WHERE e.vault_id=v.id
             AND e.server_acked_at IS NULL AND e.tombstone_reason IS NULL)`,
  ];
  if (names.has("book_inventory"))
    pending.push(
      "EXISTS (SELECT 1 FROM book_inventory b WHERE b.vault_id=v.id AND b.pending IS NOT NULL)",
    );
  if (names.has("book_cashbook"))
    pending.push(
      "EXISTS (SELECT 1 FROM book_cashbook b WHERE b.vault_id=v.id AND b.pending IS NOT NULL)",
    );
  if (names.has("hawala_outbox"))
    pending.push("EXISTS (SELECT 1 FROM hawala_outbox h WHERE h.vault_id=v.id)");
  if (names.has("book_transactions"))
    pending.push(
      "EXISTS (SELECT 1 FROM book_transactions b WHERE b.vault_id=v.id AND b.pending IS NOT NULL)",
    );
  for (const table of ["tab_outbox", "tab_failed_ops"]) {
    if (!names.has("tab_links") || !names.has(table)) continue;
    pending.push(
      names.has("tab_books")
        ? `EXISTS (SELECT 1 FROM ${quote(table)} o WHERE o.vault_id=v.id)`
        : `EXISTS (SELECT 1 FROM tab_links t JOIN ${quote(table)} o USING (tab_id)
                          WHERE t.vault_id=v.id)`,
    );
  }
  for (const table of [
    "customer_credit_limits",
    "credit_alert_policies",
    "customer_credit_limit_notifications",
  ]) {
    if (!names.has(table)) continue;
    pending.push(
      `EXISTS (SELECT 1 FROM ${quote(table)} p WHERE p.vault_id=v.id AND p.sync_pending<>0)`,
    );
  }
  coverage.skippedPending =
    (
      await db.getFirstAsync<{ n: number }>(
        `SELECT COUNT(*) AS n FROM vaults v WHERE v.id IN (${excluded}) AND (${pending.join(" OR ")})`,
        skippedIds,
      )
    )?.n ?? 0;

  // Work only on the private temporary copy. Disable cascades while removing
  // scoped rows explicitly, so a corrupt cross-book reference can't delete an
  // included row. The caller validates the surviving foreign keys afterward.
  await db.execAsync("PRAGMA secure_delete=ON; PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE;");
  try {
    const columns = await db.getAllAsync<{ name: string; column_name: string }>(
      `SELECT t.name, p.name AS column_name FROM sqlite_master t
        JOIN pragma_table_info(t.name) p WHERE t.type='table'`,
    );
    const scoped = columns.filter(
      ({ name, column_name }) => TABLES.has(name) && column_name === "vault_id",
    );
    for (const { name } of scoped) {
      if (!columns.some((col) => col.name === name && col.column_name === "relationship_id"))
        continue;
      if (
        await db.getFirstAsync(
          `SELECT 1 FROM ${quote(name)} s JOIN relationships r ON r.id=s.relationship_id
            WHERE s.vault_id<>r.vault_id AND s.vault_id NOT IN (${excluded}) LIMIT 1`,
          skippedIds,
        )
      )
        fail("ownership");
    }
    for (const table of ["tab_entries", "tab_outbox", "tab_failed_ops", "tab_settlements"]) {
      if (!names.has(table)) continue;
      // Intent belongs to the Kaata/role that authored it. Shared financial
      // history belongs to the book and survives while any included link does.
      if (names.has("tab_books") && ["tab_outbox", "tab_failed_ops"].includes(table)) continue;
      await db.runAsync(
        `DELETE FROM ${quote(table)} WHERE NOT EXISTS (
           SELECT 1 FROM tab_links l WHERE l.tab_id=${quote(table)}.tab_id AND l.vault_id NOT IN (${excluded})
         )`,
        skippedIds,
      );
    }
    for (const { name } of scoped)
      await db.runAsync(`DELETE FROM ${quote(name)} WHERE vault_id IN (${excluded})`, skippedIds);
    if (names.has("tab_books"))
      await db.execAsync(
        "DELETE FROM tab_books WHERE NOT EXISTS(SELECT 1 FROM tab_links l WHERE l.tab_id=tab_books.tab_id);",
      );
    await db.runAsync(`DELETE FROM vaults WHERE id IN (${excluded})`, skippedIds);

    // Contact identities are global and may belong to several books. Retain
    // local self and every identity still referenced by an included book.
    const references = await db.getAllAsync<{ name: string; column_name: string }>(
      `SELECT t.name, f."from" AS column_name FROM sqlite_master t
        JOIN pragma_foreign_key_list(t.name) f WHERE t.type='table' AND f."table"='users'`,
    );
    const referenced = references
      .filter(({ name }) => TABLES.has(name) && !CLEAR_TABLES.includes(name))
      .map(
        ({ name, column_name }) =>
          `EXISTS (SELECT 1 FROM ${quote(name)} r WHERE r.${quote(column_name)}=users.id)`,
      );
    await db.execAsync(
      `DELETE FROM users WHERE COALESCE(is_local_self,0)<>1${referenced.map((sql) => ` AND NOT ${sql}`).join("")};`,
    );

    const values = await meta(db);
    const activeBooks = owned.filter((v) => v.archived_at === null);
    const defaultBook =
      activeBooks.find((v) => v.id === values.get("default_vault_id")) ??
      activeBooks.find((v) => v.is_default === 1) ??
      activeBooks[0];
    const activeBook =
      activeBooks.find((v) => v.id === values.get("active_vault_id")) ?? defaultBook;
    await setMeta(db, "active_vault_id", activeBook?.id ?? "");
    await setMeta(db, "default_vault_id", defaultBook?.id ?? "");
    await db.runAsync(
      "UPDATE vaults SET is_default=CASE WHEN id=? THEN 1 ELSE 0 END",
      defaultBook?.id ?? "",
    );
    await db.execAsync("COMMIT;");
  } catch (error) {
    await db.execAsync("ROLLBACK;");
    throw error;
  }
  return coverage;
}

// This request authenticates the scoped JWT on the server. The file's backend
// URL is NEVER used: only the existing installation's trusted configuration.
async function listCloudVaults(
  session: SessionSnapshot,
  values: Meta,
  accountId: string | null,
): Promise<Map<string, CloudVault>> {
  const result = new Map<string, CloudVault>();
  if (!accountId) return result;
  if (accountFromJWT(session.jwt) !== accountId) fail("differentAccount");
  const url = (values.get("backend_url_override") || BACKEND_URL_FALLBACK).replace(/\/$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`${url}/v1/vaults`, {
      headers: { Authorization: `Bearer ${session.jwt}` },
      signal: controller.signal,
    });
    if (!response.ok) fail("ownershipUnavailable");
    const body: unknown = await response.json();
    const listings =
      body && typeof body === "object" && "vaults" in body
        ? (
            body as {
              vaults: unknown;
            }
          ).vaults
        : null;
    if (!Array.isArray(listings)) fail("ownershipUnavailable");
    for (const row of listings) {
      if (
        !row ||
        typeof row.vault_id !== "string" ||
        !UUID.test(row.vault_id) ||
        (row.role !== "owner" && !MEMBER_ROLES.has(row.role)) ||
        result.has(row.vault_id)
      )
        fail("ownershipUnavailable");
      result.set(row.vault_id, row);
    }
    return result;
  } catch (error) {
    if (error instanceof PersonalBackupError) throw error;
    fail("ownershipUnavailable");
  } finally {
    clearTimeout(timer);
  }
}
function assertCloudOwnership(vaults: Vault[], cloud: ReadonlyMap<string, CloudVault>): void {
  for (const vault of vaults) {
    const remote = cloud.get(vault.id);
    if (vault.registered_with_server_at === null && !remote) continue;
    if (
      remote?.role !== "owner" ||
      (vault.vault_trust_anchor_pubkey &&
        remote.vault_trust_anchor_pubkey !== vault.vault_trust_anchor_pubkey)
    )
      fail("ownership");
  }
}
async function verifyCloudOwnership(
  session: SessionSnapshot,
  values: Meta,
  vaults: Vault[],
  accountId: string | null,
): Promise<void> {
  assertCloudOwnership(vaults, await listCloudVaults(session, values, accountId));
}
async function assertEmpty(db: DB, exporting = false): Promise<void> {
  // A pending upload must survive on its source phone. It cannot by itself
  // turn an empty export into a backup worth replacing an older copy with.
  if (!exporting && (await count(db, "tally_media_outbox"))) fail("notEmpty");
  for (const table of [
    "relationships",
    "entries",
    "tally_notes",
    "book_transactions",
    "book_inventory",
    "book_cashbook",
    "hawala_outbox",
    "tab_links",
    "tab_entries",
    "tab_outbox",
    "tab_failed_ops",
    "settlements",
    "customer_groups",
    "customer_reminders",
    "customer_credit_limits",
    "credit_alert_policies",
    "customer_credit_limit_notifications",
  ])
    if (await count(db, table)) fail("notEmpty");
  const names = await tables(db);
  const values = await meta(db);
  const account = values.get("account_id") || null;
  const publicKey = values.get("mesh_device_ed25519_pubkey");
  const localOwner = publicKey ? buildLocalAccountId(publicKey) : null;
  const ownIdentities = [account, localOwner].filter(Boolean);
  if (
    names.has("users") &&
    (await db.getFirstAsync("SELECT 1 FROM users WHERE is_local_self<>1 LIMIT 1"))
  )
    fail("notEmpty");
  const vaults = names.has("vaults")
    ? await db.getAllAsync<{
        id: string;
        is_default: number;
      }>("SELECT id,is_default FROM vaults")
    : [];
  if (vaults.length > 1 || vaults.some((v) => v.is_default !== 1)) fail("notEmpty");
  if (!names.has("event_log")) return;
  const events = await db.getAllAsync<{
    vault_id: string;
    event_type: string;
    payload_json: string;
  }>("SELECT vault_id,event_type,payload_json FROM event_log");
  const seen = new Set<string>();
  for (const event of events) {
    if (vaults.length !== 1 || event.vault_id !== vaults[0].id) fail("notEmpty");
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(event.payload_json);
    } catch {
      return fail("notEmpty");
    }
    let key = event.event_type;
    if (key === "vault_member_added") {
      if (payload.role !== "owner" || !ownIdentities.includes(String(payload.account_id)))
        fail("notEmpty");
    } else if (key === "vault_setting_set") {
      if (
        !["enabled_currencies", "default_entry_currency", "currency"].includes(String(payload.key))
      )
        fail("notEmpty");
      key += ":" + payload.key;
    } else if (key === "vault_device_added") {
      if (
        !ownIdentities.includes(String(payload.account_id)) ||
        payload.device_id !== values.get("install_id") ||
        payload.device_pubkey !== publicKey
      )
        fail("notEmpty");
    } else if (key === "account_bound") {
      if (!account || payload.account_id !== account) fail("notEmpty");
    } else if (key !== "shop_profile_updated") fail("notEmpty");
    if (seen.has(key)) fail("notEmpty");
    seen.add(key);
  }
  if (names.has("vault_members_mirror")) {
    const members = await db.getAllAsync<{
      account_id: string;
      role: string;
      revoked_at: number | null;
    }>("SELECT account_id,role,revoked_at FROM vault_members_mirror");
    const boundOwner =
      account &&
      members.some(
        (row) => row.account_id === account && row.role === "owner" && row.revoked_at === null,
      );
    if (
      members.some(
        (row) =>
          row.role !== "owner" ||
          !ownIdentities.includes(row.account_id) ||
          (row.revoked_at !== null && !(boundOwner && row.account_id === localOwner)),
      )
    )
      fail("notEmpty");
  }
}
// Work only on the portable copy. A preview belongs to its originating
// outbox. Undo it before removing that outbox or blocking it on a new device.
async function rollbackBillDrafts(db: DB, keepAccount?: string) {
  const rows = await db.getAllAsync<StoredTransaction & { vault_id: string }>(
    `SELECT * FROM book_transactions WHERE pending IS NOT NULL
       AND json_type(pending,'$.posting')='object'
       AND (? IS NULL OR account_id NOT IN ('',?))`,
    keepAccount ?? null,
    keepAccount ?? null,
  );
  for (const row of rows) await rollbackBillPreview(db, row.vault_id, decodeTransaction(row));
}

/** Take amounts of unsent hawalas out of the balances of a copy: all of them,
 * or only those of other accounts than `keep`. */
async function hideUnsentHawalas(db: DB, keep?: string) {
  await db.runAsync(
    `DELETE FROM entries WHERE json_extract(field_hlcs,'$.hawala_pending') IS NOT NULL
      AND EXISTS (SELECT 1 FROM hawala_outbox h, json_each(h.entries) posted
        WHERE h.vault_id=entries.vault_id AND posted.value=entries.id
          AND (? IS NULL OR h.account_id<>?))`,
    keep ?? null,
    keep ?? null,
  );
}

async function sanitize(db: DB, target?: Meta): Promise<void> {
  const names = await tables(db);
  await db.execAsync("PRAGMA secure_delete=ON; PRAGMA journal_mode=DELETE;");
  // The online journal is authoritative. Never trust a restored cash cursor.
  if (names.has("book_hawala_cash")) await db.execAsync("DELETE FROM book_hawala_cash;");
  if (names.has("hawala_journal")) await db.execAsync("DELETE FROM hawala_journal;");
  // A signed request belongs to the phone that made it.
  if (names.has("hawala_outbox")) await db.execAsync("UPDATE hawala_outbox SET request=NULL;");
  if (names.has("_old_shopkeeper")) await db.execAsync("DROP TABLE _old_shopkeeper;");
  for (const { key } of await db.getAllAsync<{
    key: string;
  }>("SELECT key FROM app_meta")) {
    // Review drafts live outside entries and the retry queue. Rebind
    // only their install on verified import, preserving owner and book.
    const [kind,vault,account,install,event,...extra] = key.split(":");
    if (kind === "rial_version" && UUID.test(vault) && !account) continue;
    if ((kind === "rial_review" || kind === "rial_cash_review") && !extra.length && [vault,account,install,event].every(id => UUID.test(id))) {
      if (target) {
        const destination = target.get("install_id");
        if (!destination || !UUID.test(destination)) fail("invalid");
        await db.runAsync("UPDATE app_meta SET key=? WHERE key=?",
          [kind,vault,account,destination,event].join(":"),key);
      }
      continue;
    }
    if (!KEEP_META.has(key)) await db.runAsync("DELETE FROM app_meta WHERE key=?", key);
  }
  for (const table of CLEAR_TABLES)
    if (names.has(table)) await db.execAsync(`DELETE FROM ${quote(table)};`);
  if (names.has("tab_links"))
    await db.execAsync(
      "UPDATE tab_links SET party_token=NULL,invite_url=NULL,last_error=NULL,last_synced_at=NULL,rev=0;",
    );
  if (names.has("tab_outbox"))
    await db.execAsync("UPDATE tab_outbox SET attempts=0,next_at=NULL,last_error=NULL;");
  // Keep financial intent but not operational error text that may contain URLs.
  if (names.has("tab_failed_ops")) {
    const cols = await db.getAllAsync<{
      name: string;
    }>("PRAGMA table_info(tab_failed_ops)");
    if (cols.some((row) => row.name === "last_error"))
      await db.execAsync("UPDATE tab_failed_ops SET last_error=NULL;");
  }
  if (target) {
    // A portable copy is data, not authority to edit money on another phone.
    // Keep unsent work visible for review. A fresh pull can still recognize a
    // previously committed mutation by its ID without resending anything.
    if (names.has("book_transactions")) {
      await rollbackBillDrafts(db);
      await db.execAsync(
        "UPDATE book_transactions SET sending=NULL, problem=COALESCE(problem,'blocked') WHERE pending IS NOT NULL;",
      );
    }
    if (names.has("book_inventory"))
      await db.execAsync(
        "UPDATE book_inventory SET sending=NULL, problem=COALESCE(problem,'blocked') WHERE pending IS NOT NULL;",
      );
    if (names.has("book_cashbook"))
      await db.execAsync(
        "UPDATE book_cashbook SET sending=NULL, problem=COALESCE(problem,'blocked') WHERE pending IS NOT NULL;",
      );
    // It may have been sent since. If so, the journal closes it by its id.
    if (names.has("hawala_outbox")) {
      await hideUnsentHawalas(db);
      await db.execAsync(
        "UPDATE hawala_outbox SET reason=CASE status WHEN 'refused' THEN reason ELSE 'restored' END, status='refused';",
      );
    }
    for (const key of TARGET_META) {
      const value = target.get(key);
      if (value !== undefined) await setMeta(db, key, value);
    }
    for (const [key, value] of phoneOnly(target)) await setMeta(db, key, value);
    await setMeta(db, "device_key_reregister_pending", "1");
    await setMeta(db, "device_key_rebind_pending", "1");
    // Never import a source phone's cursor or checkpoint. Recheck each book
    // against the first cursor established on this installation, including
    // older ZIPs whose sync_state was already stripped at export.
    await db.runAsync(
      `INSERT INTO app_meta(key,value)
       SELECT 'history_check_320:' || id, json_object('through',0,'due',0) FROM vaults`,
    );
    // This marker belongs exclusively to the ordinary pull. Optional audit
    // progress, including a reset or a disabled server, cannot release it.
    await db.runAsync("INSERT INTO app_meta(key,value) SELECT 'portable_pull:' || id,'1' FROM vaults");
  }
  await db.execAsync("VACUUM;");
  await integrity(db);
}
async function info(db: DB): Promise<BackupInfo> {
  const rows = await db.getAllAsync<{
    value: string;
  }>(`SELECT value FROM ${INFO}`);
  if (rows.length !== 1) fail("invalid");
  let value: BackupInfo;
  try {
    value = JSON.parse(rows[0].value);
  } catch {
    return fail("invalid");
  }
  if (
    value.version !== 1 ||
    (value.accountId !== null && !UUID.test(value.accountId)) ||
    !Number.isSafeInteger(value.createdAt) ||
    value.createdAt <= 0
  )
    fail("invalid");
  return value;
}
function identity(values: Meta): {
  installId: string;
  installedAt: string;
} {
  const installId = values.get("install_id") ?? "",
    installedAt = values.get("installed_at_unix_ms") ?? "";
  if (!UUID.test(installId) || !/^\d+$/.test(installedAt) || Number(installedAt) <= 0)
    fail("invalid");
  return { installId, installedAt };
}
function validBytes(bytes: Uint8Array): void {
  if (bytes.byteLength > BACKUP_DATABASE_LIMIT) fail("tooLarge");
  const header = "SQLite format 3\0";
  if (
    bytes.byteLength < 100 ||
    !Array.from(header).every((char, index) => bytes[index] === char.charCodeAt(0))
  )
    fail("invalid");
}
export async function createPersonalBackupSnapshot(
  includeReadableTables = false,
  {
    requireData = false,
    localOnly = false,
    expectedSession,
  }: { requireData?: boolean; localOnly?: boolean; expectedSession?: SessionSnapshot } = {},
): Promise<{
  file: File;
  readableTables: Awaited<ReturnType<typeof readDriveBackupTables>>;
  coverage: PersonalBackupCoverage;
  dispose: () => void;
}> {
  return exclusive(async () => {
    const session = expectedSession ?? (await captureCurrentSession());
    if (expectedSession) await applyForUnchangedLocalSession(session, async () => {});
    const live = await getDb();
    removeDatabase(EXPORT);
    // A dedicated reader cannot accidentally join a transaction begun on the
    // singleton while the native online-backup operation is awaiting a lock.
    const source = await open(DB_NAME);
    let copy: DB | null = null;
    try {
      copy = await open(EXPORT);
      // Network I/O stays outside the session mutex. Validate the captured
      // scope again before copying, then authorize the exact resulting copy.
      const initialValues = await meta(source),
        initialAccount = matchSession(initialValues, session);
      // Manual copies use the live local membership mirror without a network request.
      // Cloud backups still require fresh ownership verification.
      const initialCloud = localOnly
        ? undefined
        : await listCloudVaults(session, initialValues, initialAccount);
      const selection = { cloud: initialCloud, skipKnownNonOwners: true };
      const initialScope = await selectBackupVaults(source, initialAccount, selection);
      await assertLedgerScope(source, initialAccount);
      if (initialCloud) assertCloudOwnership(initialScope.owned, initialCloud);
      const coverage = await applyForUnchangedLocalSession(session, async () => {
        if (await live.isInTransactionAsync()) fail("busy");
        const values = await meta(source),
          accountId = matchSession(values, session);
        const currentScope = await selectBackupVaults(source, accountId, selection);
        if (JSON.stringify(currentScope) !== JSON.stringify(initialScope)) fail("sessionChanged");
        const { withFinalizedDeletions } = await import("./deletion-undo");
        const before = await withFinalizedDeletions(async () => {
          const rows = (await count(source, "event_log")) +
            (await count(source, "book_transactions")) +
            (await count(source, "book_inventory")) +
            (await count(source, "book_cashbook")) +
            (await count(source, "hawala_outbox")) +
            (await count(source, "entries")) +
            (await count(source, "relationships"));
          await SQLite.backupDatabaseAsync({ sourceDatabase: source, destDatabase: copy! });
          return rows;
        });
        await validateSchema(copy!);
        await integrity(copy!);
        if (
          (await count(copy!, "event_log")) +
            (await count(copy!, "book_transactions")) +
            (await count(copy!, "book_inventory")) +
            (await count(copy!, "book_cashbook")) +
            (await count(copy!, "hawala_outbox")) +
            (await count(copy!, "entries")) +
            (await count(copy!, "relationships")) <
          before
        )
          fail("invalid");
        matchSession(await meta(copy!), session);
        const copyScope = await selectBackupVaults(copy!, accountId, selection);
        if (JSON.stringify(copyScope) !== JSON.stringify(initialScope)) fail("sessionChanged");
        await assertLedgerScope(copy!, accountId);
        const coverage = await pruneJoinedVaults(copy!, copyScope);
        // A shared device may retain another account's draft. Only include
        // the shared server version in this owner's portable snapshot.
        if ((await tables(copy!)).has("book_inventory")) {
          await copy!.execAsync("PRAGMA secure_delete=ON;");
          await copy!.runAsync(
            "DELETE FROM book_inventory WHERE confirmed IS NULL AND account_id NOT IN ('',?)",
            accountId ?? "",
          );
          await copy!.runAsync(
            "UPDATE book_inventory SET pending=NULL,sending=NULL,problem=NULL,account_id='',event_id=NULL,prior='[]' WHERE account_id NOT IN ('',?)",
            accountId ?? "",
          );
        }
        if ((await tables(copy!)).has("book_cashbook")) {
          await copy!.runAsync(
            "DELETE FROM book_cashbook WHERE confirmed IS NULL AND account_id NOT IN ('',?)",
            accountId ?? "",
          );
          await copy!.runAsync(
            "UPDATE book_cashbook SET pending=NULL,sending=NULL,problem=NULL,account_id='' WHERE account_id NOT IN ('',?)",
            accountId ?? "",
          );
        }
        if ((await tables(copy!)).has("hawala_outbox")) {
          await hideUnsentHawalas(copy!, accountId ?? "");
          await copy!.runAsync("DELETE FROM hawala_outbox WHERE account_id<>?", accountId ?? "");
        }
        if ((await tables(copy!)).has("book_transactions")) {
          await copy!.execAsync("PRAGMA secure_delete=ON;");
          await rollbackBillDrafts(copy!, accountId ?? "");
          await copy!.runAsync(
            "DELETE FROM book_transactions WHERE confirmed IS NULL AND account_id NOT IN ('',?)",
            accountId ?? "",
          );
          await copy!.runAsync(
            "UPDATE book_transactions SET pending=NULL,sending=NULL,problem=NULL,account_id='' WHERE account_id NOT IN ('',?)",
            accountId ?? "",
          );
        }
        if (requireData) {
          // A new installation may already have a default book. Do not publish
          // that shell as the latest copy when a real backup exists elsewhere.
          try {
            await assertEmpty(copy!, true);
            fail("empty");
          } catch (error) {
            if (!(error instanceof PersonalBackupError && error.code === "notEmpty")) throw error;
          }
        }
        await sanitize(copy!);
        await copy!.execAsync(
          `DROP TABLE IF EXISTS ${INFO};CREATE TABLE ${INFO}(value TEXT NOT NULL);`,
        );
        await copy!.runAsync(
          `INSERT INTO ${INFO}(value) VALUES(?)`,
          JSON.stringify({ version: 1, accountId, createdAt: Date.now() } satisfies BackupInfo),
        );
        return coverage;
      });
      const copyVaults = await ownedVaults(copy, initialAccount);
      if (!localOnly) {
        const latestCloud = await listCloudVaults(session, initialValues, initialAccount);
        assertCloudOwnership(copyVaults, latestCloud);
        if (initialScope.skipped.some(({ id }) => latestCloud.get(id)?.role === "owner"))
          fail("sessionChanged");
      }
      await applyForUnchangedLocalSession(session, async () => {
        matchSession(await meta(source), session, initialAccount);
        if (localOnly) {
          const latestScope = await selectBackupVaults(source, initialAccount, selection);
          if (JSON.stringify(latestScope) !== JSON.stringify(initialScope)) fail("sessionChanged");
        }
      });
      if (file(EXPORT).size > BACKUP_DATABASE_LIMIT) fail("tooLarge");
      const readableTables = includeReadableTables ? await readDriveBackupTables(copy) : {};
      await copy.closeAsync();
      copy = null;
      exportHeld = true;
      let disposed = false;
      return {
        file: file(EXPORT),
        readableTables,
        coverage,
        dispose: () => {
          if (disposed) return;
          disposed = true;
          try {
            removeDatabase(EXPORT);
          } finally {
            exportHeld = false;
          }
        },
      };
    } catch (error) {
      if (copy) await copy.closeAsync();
      removeDatabase(EXPORT);
      if (error instanceof DriveBackupTooLargeError) fail("tooLarge");
      throw error;
    } finally {
      await source.closeAsync();
    }
  });
}
/** Validates and prepares files only. The running ledger is never replaced. */
export async function stagePersonalBackupRestore(
  bytes: Uint8Array,
  expectedSession?: SessionSnapshot,
): Promise<void> {
  validBytes(bytes);
  const ownedBytes = bytes.slice();
  return exclusive(async () => {
    if (file(RECEIPT).exists || file(PARKED).exists) fail("busy");
    const session = expectedSession ?? (await captureCurrentSession()),
      live = await getDb();
    const target = await meta(live);
    const targetIdentity = identity(target);
    await assertEmpty(live);
    removeDatabase(STAGE);
    file(STAGE).writeSync(ownedBytes);
    let candidate: DB | null = null;
    try {
      candidate = await open(STAGE);
      await validateSchema(candidate, live);
      await integrity(candidate);
      const header = await info(candidate);
      matchSession(target, session, header.accountId);
      const sourceAccount = (await meta(candidate)).get("account_id") || null;
      if (sourceAccount !== header.accountId) fail("differentAccount");
      const vaults = await ownedVaults(candidate, header.accountId);
      const cloud = await listCloudVaults(session, target, header.accountId);
      const erased = vaults.filter((vault) => erasedAfterDeletion(vault, cloud));
      const owned = vaults.filter((vault) => !erased.includes(vault));
      if (!owned.length) fail("ownership");
      assertCloudOwnership(owned, cloud);
      await pruneJoinedVaults(candidate, { owned, skipped: erased });
      await sanitize(candidate, target);
      // The restored ZIP contains only owned books. Schedule account-scoped
      // recovery of joined books after the staged DB is installed.
      if (header.accountId)
        await setMeta(candidate, PERSONAL_BACKUP_JOINED_RECOVERY_KEY, header.accountId);
      await candidate.closeAsync();
      candidate = null;
      const receipt: Receipt = {
        version: 1,
        hash: hashFile(STAGE),
        accountId: header.accountId,
        ...targetIdentity,
      };
      await applyForUnchangedLocalSession(session, async () => {
        const current = await meta(live);
        matchSession(current, session, header.accountId);
        if (JSON.stringify(identity(current)) !== JSON.stringify(targetIdentity))
          fail("sessionChanged");
        await assertEmpty(live);
        remove(RECEIPT_SCRATCH);
        file(RECEIPT_SCRATCH).writeSync(JSON.stringify(receipt));
        file(RECEIPT_SCRATCH).moveSync(file(RECEIPT));
      });
    } catch (error) {
      if (candidate) await candidate.closeAsync();
      removeDatabase(STAGE);
      remove(RECEIPT);
      remove(RECEIPT_SCRATCH);
      throw error;
    }
  }, true);
}
function readReceipt(): Receipt {
  if (file(RECEIPT).size > 4096) fail("invalid");
  let receipt: Receipt;
  try {
    receipt = JSON.parse(file(RECEIPT).textSync());
  } catch {
    return fail("invalid");
  }
  if (
    receipt.version !== 1 ||
    !/^[0-9a-f]{64}$/.test(receipt.hash) ||
    !UUID.test(receipt.installId) ||
    !/^\d+$/.test(receipt.installedAt) ||
    (receipt.accountId !== null && !UUID.test(receipt.accountId))
  )
    fail("invalid");
  return receipt;
}
function finishFiles(): void {
  // Keep the receipt until every prior step is complete. A crash during cleanup
  // can still recognize the installed hash without treating it as a new import.
  removeDatabase(STAGE);
  removeDatabase(PARKED);
  remove(RECEIPT_SCRATCH);
  remove(RECEIPT);
}
function moveSidecars(from: string, to: string): void {
  for (const suffix of ["-wal", "-shm", "-journal"])
    if (file(from + suffix).exists) file(from + suffix).moveSync(file(to + suffix));
}
function rollbackParked(): void {
  if (!file(PARKED).exists) return;
  if (file(DB_NAME).exists) {
    // Preserve an unexpected/partial landing as staging, never delete it to
    // make room for the original. The foreground gate prevented any app opens.
    removeDatabase(STAGE);
    file(DB_NAME).moveSync(file(STAGE));
    moveSidecars(DB_NAME, STAGE);
  }
  file(PARKED).moveSync(file(DB_NAME));
  moveSidecars(PARKED, DB_NAME);
  remove(RECEIPT_SCRATCH);
  remove(RECEIPT);
}
/** Called before the singleton DB is opened, including headless boot. No getDb. */
export async function finishPendingPersonalBackupRestore(): Promise<boolean> {
  const pending = () => file(RECEIPT).exists || file(PARKED).exists;
  while (running && (running.restore || pending())) await running.ended;
  // Without a restore there is nothing to finish, and a copy that is still being made needs its
  // own file. It must not keep Kaata from opening either: it can wait long for a weak connection.
  if ((running || exportHeld) && !pending()) return false;
  return exclusive(async () => {
    removeDatabase(EXPORT);
    if (!file(RECEIPT).exists) {
      if (file(PARKED).exists) rollbackParked();
      else removeDatabase(STAGE);
      remove(RECEIPT_SCRATCH);
      return false;
    }
    let receipt: Receipt;
    try {
      receipt = readReceipt();
    } catch (error) {
      if (file(PARKED).exists) rollbackParked();
      else {
        removeDatabase(STAGE);
        remove(RECEIPT_SCRATCH);
        remove(RECEIPT);
      }
      throw error;
    }
    // An interrupted rename is resolved before any code can create an empty
    // kaata.db. Never overwrite an unexpected live file during recovery.
    if (file(PARKED).exists) {
      if (!file(DB_NAME).exists) {
        rollbackParked();
        removeDatabase(STAGE);
        return false;
      }
      if (hashFile(DB_NAME) !== receipt.hash) {
        rollbackParked();
        fail("invalid");
      }
      finishFiles();
      return true;
    }
    if (!file(STAGE).exists && file(DB_NAME).exists && hashFile(DB_NAME) === receipt.hash) {
      finishFiles();
      return true;
    }
    let live: DB | null = null,
      candidate: DB | null = null;
    try {
      if (!file(DB_NAME).exists || !file(STAGE).exists || hashFile(STAGE) !== receipt.hash)
        fail("invalid");
      const session = await captureCurrentSession();
      live = await open(DB_NAME);
      candidate = await open(STAGE);
      const target = await meta(live);
      matchSession(target, session, receipt.accountId);
      const targetIdentity = identity(target);
      if (
        targetIdentity.installId !== receipt.installId ||
        targetIdentity.installedAt !== receipt.installedAt
      )
        fail("sessionChanged");
      await assertEmpty(live);
      await validateSchema(candidate, live);
      await integrity(candidate);
      const header = await info(candidate);
      if (header.accountId !== receipt.accountId) fail("differentAccount");
      const vaults = await ownedVaults(candidate, receipt.accountId);
      await verifyCloudOwnership(session, target, vaults, receipt.accountId);
      await applyForUnchangedLocalSession(session, async () => {
        await live!.execAsync("BEGIN IMMEDIATE;");
        try {
          matchSession(await meta(live!), session, receipt.accountId);
          await assertEmpty(live!);
          const [here, staged] = [phoneOnly(await meta(live!)), phoneOnly(await meta(candidate!))];
          if (JSON.stringify(here) !== JSON.stringify(staged)) fail("sessionChanged");
          await live!.execAsync("COMMIT;PRAGMA wal_checkpoint(TRUNCATE);");
        } catch (error) {
          try {
            await live!.execAsync("ROLLBACK;");
          } catch {}
          throw error;
        }
        await candidate!.closeAsync();
        candidate = null;
        await live!.closeAsync();
        live = null;
        // All filesystem changes below are synchronous. Do not introduce an
        // await between parking the original and installing the verified copy.
        if (hashFile(STAGE) !== receipt.hash) fail("invalid");
        file(DB_NAME).moveSync(file(PARKED));
        moveSidecars(DB_NAME, PARKED);
        try {
          file(STAGE).moveSync(file(DB_NAME));
        } catch (error) {
          rollbackParked();
          throw error;
        }
        finishFiles();
      });
      return true;
    } catch (error) {
      if (candidate) await candidate.closeAsync();
      if (live) await live.closeAsync();
      if (!file(PARKED).exists) {
        remove(RECEIPT);
        remove(RECEIPT_SCRATCH);
        removeDatabase(STAGE);
      }
      throw error;
    }
  }, true);
}
