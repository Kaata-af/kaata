import type { SQLiteTx } from "./db-tx";
import { toAsciiDigits } from "./digits";
import type { LedgerEvent } from "./events";

const AUTO = "auto_customer_numbers";
const PREFIX = "customer_number:";
const relationshipId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const canonical = (n: unknown): n is string => typeof n === "string" && /^[1-9]\d{0,5}$/.test(n);

export function normalizeCustomerNumber(input: string): string | null {
  const digits = toAsciiDigits(input.trim());
  return /^\d{1,6}$/.test(digits) ? digits.replace(/^0+/, "") || null : null;
}

export function isCustomerNumberKey(key: unknown): boolean {
  return typeof key === "string" && (key === AUTO || key.startsWith(PREFIX));
}

function numberWrite(event: LedgerEvent) {
  if (event.payload_schema !== 1 || !event.vault_id) return;
  if (event.event_type === "person_added") {
    const value = event.payload?.customer_number;
    if (canonical(value) && event.target_id === event.payload.user_id &&
        event.relationship_id && relationshipId.test(event.relationship_id))
      return { key: PREFIX + event.relationship_id, value };
  } else if (event.event_type === "vault_setting_set" &&
      event.target_id === event.vault_id && event.relationship_id === null) {
    const { key, value } = event.payload ?? {};
    if (key === AUTO && (value === "true" || value === "false")) return { key, value };
    if (typeof key === "string" && key.startsWith(PREFIX) &&
        relationshipId.test(key.slice(PREFIX.length)) && (value === "" || canonical(value)))
      return { key, value };
  }
}

export function validCustomerNumberEvent(event: LedgerEvent): boolean {
  return event.customer_number_verified === true && !!numberWrite(event);
}

// Older clients put unknown settings in this table. Only a row with a proven
// event ID counts. A setting can arrive before the relationship it belongs to.
export async function projectCustomerNumber(tx: SQLiteTx, event: LedgerEvent) {
  const write = numberWrite(event);
  if (!write) return false;
  if (event.origin !== "local") {
    if (!event.customer_number_verified || !event.event_sig_b64 || !event.signer_device_pubkey) return false;
    const { verifyEventSignature } = require("./event-sig") as typeof import("./event-sig");
    if (!verifyEventSignature(event, event.event_sig_b64, event.signer_device_pubkey).valid) return false;
  }
  await tx.runAsync(
    `INSERT INTO vault_settings(vault_id,key,value,hlc_pms,hlc_l,hlc_did,updated_at,customer_number_event_id)
     VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(vault_id,key) DO UPDATE SET
       value=excluded.value,hlc_pms=excluded.hlc_pms,hlc_l=excluded.hlc_l,hlc_did=excluded.hlc_did,
       updated_at=excluded.updated_at,customer_number_event_id=excluded.customer_number_event_id
     WHERE customer_number_event_id IS NULL OR
       (excluded.hlc_pms,excluded.hlc_l,excluded.hlc_did,excluded.customer_number_event_id) >
       (hlc_pms,hlc_l,hlc_did,customer_number_event_id)`,
    event.vault_id, write.key, write.value, event.hlc.pms, event.hlc.l, event.hlc.did,
    event.hlc.pms, event.event_id,
  );
  return true;
}

export const customerNumberSql = (r: string) =>
  `(SELECT NULLIF(cn.value,'') FROM vault_settings cn WHERE cn.vault_id=${r}.vault_id
    AND cn.key='customer_number:'||${r}.id AND cn.customer_number_event_id IS NOT NULL)`;

async function automatic(tx: SQLiteTx, vaultId: string) {
  return !!await tx.getFirstAsync(
    "SELECT 1 FROM vault_settings WHERE vault_id=? AND key=? AND value='true' AND customer_number_event_id IS NOT NULL",
    vaultId, AUTO,
  );
}

// Choose again under the save mutex. Include archived customers and ignore
// pending settings whose relationship hasn't arrived. A clear has value "".
export async function numberForAdd(tx: SQLiteTx, vaultId: string, input?: string | null) {
  if (input !== undefined) return input ? normalizeCustomerNumber(input) : null;
  if (!(await automatic(tx, vaultId))) return undefined;
  const row = await tx.getFirstAsync<{ highest: number }>(
    `SELECT COALESCE(MAX(CAST(c.value AS INTEGER)),0) AS highest FROM vault_settings c
     JOIN relationships r ON r.vault_id=c.vault_id AND r.id=substr(c.key,${PREFIX.length + 1})
     WHERE c.vault_id=? AND c.key GLOB 'customer_number:*' AND c.customer_number_event_id IS NOT NULL`, vaultId,
  );
  return row && row.highest < 999999 ? String(row.highest + 1) : null;
}

function checkBook(vaultId: string) {
  const { getActiveVaultIdSyncMaybe, isLimitedVault } = require("./db-tx") as typeof import("./db-tx");
  if (isLimitedVault(vaultId) || getActiveVaultIdSyncMaybe() !== vaultId)
    throw new Error("Customer number changed scope");
}

/** Undefined means automatic numbering is off. Null means the maximum is 999999. */
export async function nextCustomerNumber(vaultId: string) {
  checkBook(vaultId);
  const tx = await (require("./db-tx") as typeof import("./db-tx")).getDb();
  const result = await numberForAdd(tx, vaultId);
  checkBook(vaultId);
  return result;
}

export async function customerNumberMatches(vaultId: string, input: string, exceptPersonId?: string) {
  checkBook(vaultId);
  const number = normalizeCustomerNumber(input);
  if (!number) return [];
  const tx = await (require("./db-tx") as typeof import("./db-tx")).getDb();
  const rows = await tx.getAllAsync<{ id: string; name: string; phone: string | null; archived_at: number | null }>(
    `SELECT u.id, u.display_name AS name, u.phone_e164 AS phone, r.archived_at
     FROM relationships r JOIN users u ON u.id=r.user_b_id
     WHERE r.vault_id=? AND u.id<>? AND ${customerNumberSql("r")}=?`,
    vaultId, exceptPersonId ?? "", number,
  );
  checkBook(vaultId);
  return rows;
}

async function save(vaultId: string, key: string, value: string) {
  checkBook(vaultId);
  const { appendVaultSettingSet } = require("./event-log") as typeof import("./event-log");
  return appendVaultSettingSet({
    targetVaultId: vaultId, key, value,
    preflight: async (tx) => {
      checkBook(vaultId);
      if (key !== AUTO && !await tx.getFirstAsync(
        "SELECT 1 FROM relationships WHERE vault_id=? AND id=?", vaultId, key.slice(PREFIX.length),
      )) throw new Error("Unknown customer");
    },
  });
}

export function setAutoCustomerNumbers(vaultId: string, enabled: boolean) {
  return save(vaultId, AUTO, String(enabled));
}

export async function setCustomerNumber(vaultId: string, relationship: string, input: string | null) {
  const value = input == null || input.trim() === "" ? "" : normalizeCustomerNumber(input);
  if (value === null || !relationshipId.test(relationship)) throw new Error("Invalid customer number");
  return save(vaultId, PREFIX + relationship, value);
}
