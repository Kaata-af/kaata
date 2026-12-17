import { applyForUnchangedLocalSession, captureCurrentSession, type SessionSnapshot } from "./auth";
import { BILL_MESSAGE_MAX, type BillLanguage } from "./bill-template";
import { getDb, isLimitedVault, type SQLiteTx } from "./db-tx";
import { appendVaultSettingSet } from "./event-log";
import { getShareLangPref, type LocaleCode } from "./i18n";
import { applyEventMutex } from "./projection";

const LINKS_KEY = "share_bill_links";
const LOCALES = ["en", "fa", "ps"] as const;
const CUSTOMER_LANGUAGE_PREFIX = "bill_language:";

type BillSettingScope = { session?: SessionSnapshot; shouldContinue?: () => boolean };
export type BillPreferences = {
  language: BillLanguage;
  messages: Partial<Record<LocaleCode, string>>;
};
export type CustomerBillLanguage = LocaleCode | "ask" | "default";
export type BillCustomer = {
  id: string;
  name: string;
  phone: string | null;
  language: CustomerBillLanguage;
};

function isBillLanguage(value: unknown): value is BillLanguage {
  return value === "auto" || value === "ask" || LOCALES.some((lang) => lang === value);
}

// Scope the preference to the customer, across their currencies and shared periods.
// Each customer has a separate signed key so offline edits merge independently.
function customerLanguageKey(id?: string): string | null {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id)
    ? CUSTOMER_LANGUAGE_PREFIX + id
    : null;
}

function customerLanguage(value: unknown): CustomerBillLanguage {
  return isBillLanguage(value) && value !== "auto" ? value : "default";
}

// SQLite and the signed wire payload must round-trip the same Unicode text.
// A blank value is an explicit reset. Invalid remote values fall back to the default.
function normalizedMessage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (/[\u0000\uD800-\uDFFF]/u.test(text) || Array.from(text).length > BILL_MESSAGE_MAX)
    return null;
  return text;
}

/** Read one committed set of templates. Older books inherit the device's
 * former preference until a manager explicitly chooses a language here. */
export async function getBillPreferences(
  vaultId: string,
  customerId?: string,
): Promise<BillPreferences> {
  const key = customerLanguageKey(customerId);
  // Limited settings screens still render the other sections, but never use
  // quarantined local data to prepare a message to a specific customer.
  const limited = (): BillPreferences => {
    if (customerId !== undefined) throw new Error("limited_vault");
    return { language: "auto", messages: {} };
  };
  const rows = await applyEventMutex.runExclusive(async () => {
    if (isLimitedVault(vaultId)) return null;
    const db = await getDb();
    return db.getAllAsync<{ key: string; value: string | null }>(
      `SELECT key,value FROM vault_settings WHERE vault_id=?
       AND key IN ('bill_language','bill_message_en','bill_message_fa','bill_message_ps',?)`,
      vaultId,
      key,
    );
  });
  if (rows === null) return limited();
  const override = customerLanguage(rows.find((row) => row.key === key)?.value);
  const language =
    override === "default" ? rows.find((row) => row.key === "bill_language")?.value : override;
  const messages: BillPreferences["messages"] = {};
  for (const lang of LOCALES) {
    const text = normalizedMessage(rows.find((row) => row.key === `bill_message_${lang}`)?.value);
    if (text) messages[lang] = text;
  }
  const resolved = isBillLanguage(language) ? language : await getShareLangPref();
  if (isLimitedVault(vaultId)) return limited();
  return { language: resolved, messages };
}

export async function getBillLanguage(vaultId: string): Promise<BillLanguage> {
  return (await getBillPreferences(vaultId)).language;
}

/** Only load contact details for the settings picker, without reading any tallies. */
export async function getBillCustomers(vaultId: string): Promise<BillCustomer[]> {
  return applyEventMutex.runExclusive(async () => {
    if (!vaultId || isLimitedVault(vaultId)) return [];
    const db = await getDb();
    const rows = await db.getAllAsync<Omit<BillCustomer, "language"> & { language: string | null }>(
      `SELECT DISTINCT u.id, u.display_name AS name, u.phone_e164 AS phone, s.value AS language
       FROM relationships r
       JOIN vaults v ON v.id=r.vault_id AND v.archived_at IS NULL
       JOIN users u ON u.id=r.user_b_id
       LEFT JOIN vault_settings s ON s.vault_id=r.vault_id AND s.key=? || u.id
       WHERE r.vault_id=? AND r.archived_at IS NULL
       ORDER BY CASE WHEN s.value IN ('en', 'fa', 'ps', 'ask') THEN 0 ELSE 1 END,
                name COLLATE NOCASE, u.id`,
      CUSTOMER_LANGUAGE_PREFIX,
      vaultId,
    );
    if (isLimitedVault(vaultId)) return [];
    return rows
      .filter(({ id }) => customerLanguageKey(id) !== null)
      .map((row) => ({ ...row, language: customerLanguage(row.language) }));
  });
}

/** Existing books include bill links. Only an explicit saved OFF disables them. */
export async function getBillLinksEnabled(vaultId: string): Promise<boolean> {
  // The shared SQLite connection can expose another async transaction's
  // uncommitted value. Wait for projection commit/rollback before authorizing
  // bill creation, especially when a saved OFF is temporarily being changed.
  return applyEventMutex.runExclusive(async () => {
    if (isLimitedVault(vaultId)) return false;
    const db = await getDb();
    const row = await db.getFirstAsync<{ value: string | null }>(
      "SELECT value FROM vault_settings WHERE vault_id=? AND key=?",
      vaultId,
      LINKS_KEY,
    );
    return !isLimitedVault(vaultId) && row?.value !== "false";
  });
}

export async function changeBillLinksEnabled(
  vaultId: string,
  enabled: boolean,
  expected?: BillSettingScope,
): Promise<void> {
  if (typeof enabled !== "boolean") throw new Error("Invalid bill link preference");
  await saveBillSetting(vaultId, LINKS_KEY, enabled ? "true" : "false", expected);
}

export async function changeBillLanguage(
  vaultId: string,
  value: BillLanguage,
  expected?: BillSettingScope,
): Promise<void> {
  if (!isBillLanguage(value)) throw new Error("Invalid bill language");
  await saveBillSetting(vaultId, "bill_language", value, expected);
}

export async function changeCustomerBillLanguage(
  vaultId: string,
  customerId: string,
  value: CustomerBillLanguage,
  expected?: BillSettingScope & { previous?: CustomerBillLanguage },
): Promise<void> {
  const key = customerLanguageKey(customerId);
  if (!key || customerLanguage(value) !== value) throw new Error("Invalid customer bill language");
  const previous = expected?.previous;
  await saveBillSetting(vaultId, key, value, expected, async (tx) => {
    const current = await tx.getFirstAsync<{ value: string | null }>(
      `SELECT s.value FROM relationships r
       JOIN users u ON u.id=r.user_b_id
       LEFT JOIN vault_settings s ON s.vault_id=r.vault_id AND s.key=?
       WHERE r.vault_id=? AND r.user_b_id=? AND r.archived_at IS NULL LIMIT 1`,
      key,
      vaultId,
      customerId,
    );
    if (!current) throw new Error("bill_customer_missing");
    if (previous !== undefined && customerLanguage(current.value) !== previous)
      throw new Error("bill_customer_language_changed");
  });
}

export async function changeBillMessage(
  vaultId: string,
  lang: LocaleCode,
  value: string,
  expected?: BillSettingScope & { previous?: string },
): Promise<void> {
  const text = normalizedMessage(value);
  if (!LOCALES.includes(lang) || text === null) throw new Error("Invalid bill message");
  const key = `bill_message_${lang}`;
  const previous = expected?.previous;
  await saveBillSetting(vaultId, key, text, expected, async (tx) => {
    if (previous === undefined) return;
    const current = await tx.getFirstAsync<{ value: string | null }>(
      "SELECT value FROM vault_settings WHERE vault_id=? AND key=?",
      vaultId,
      key,
    );
    if ((normalizedMessage(current?.value) ?? "") !== previous)
      throw new Error("bill_message_changed");
  });
}

/** Signed, per-Kaata preferences using the ordinary manager/owner role gate. */
async function saveBillSetting(
  vaultId: string,
  key: string,
  value: string,
  expected?: BillSettingScope,
  checkPrevious?: (tx: SQLiteTx) => Promise<void>,
): Promise<void> {
  if (typeof vaultId !== "string" || !vaultId.trim()) throw new Error("Invalid bill preference");
  const session = expected?.session ?? (await captureCurrentSession());
  await applyForUnchangedLocalSession(session, async () => {
    const checkScope = () => {
      if (isLimitedVault(vaultId)) throw new Error("limited_vault");
      if (expected?.shouldContinue?.() === false) throw new Error("Bill settings changed scope");
    };
    checkScope();
    await appendVaultSettingSet({
      targetVaultId: vaultId,
      key,
      value,
      preflight: async (tx) => {
        checkScope();
        const row = await tx.getFirstAsync<{ id: string }>(
          "SELECT id FROM vaults WHERE id=? AND archived_at IS NULL",
          vaultId,
        );
        if (!row) throw new Error("The Kaata no longer exists");
        // Compare inside the projection transaction so a sync that arrived
        // while the editor was open cannot be silently overwritten or reset.
        await checkPrevious?.(tx);
        checkScope();
      },
    });
  });
}
