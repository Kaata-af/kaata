import { applyForUnchangedLocalSession, captureCurrentSession, type SessionSnapshot } from "./auth";
import { BILL_MESSAGE_MAX, type BillLanguage } from "./bill-template";
import { getDb } from "./db-tx";
import { appendVaultSettingSet } from "./event-log";
import { getShareLangPref, type LocaleCode } from "./i18n";
import { applyEventMutex } from "./projection";

const LINKS_KEY = "share_bill_links";
const LOCALES = ["en", "fa", "ps"] as const;

type BillSettingScope = { session?: SessionSnapshot; shouldContinue?: () => boolean };
export type BillPreferences = {
  language: BillLanguage;
  messages: Partial<Record<LocaleCode, string>>;
};

function isBillLanguage(value: unknown): value is BillLanguage {
  return value === "auto" || value === "ask" || LOCALES.some((lang) => lang === value);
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
export async function getBillPreferences(vaultId: string): Promise<BillPreferences> {
  const rows = await applyEventMutex.runExclusive(async () => {
    const db = await getDb();
    return db.getAllAsync<{ key: string; value: string | null }>(
      `SELECT key,value FROM vault_settings WHERE vault_id=?
       AND key IN ('bill_language','bill_message_en','bill_message_fa','bill_message_ps')`,
      vaultId,
    );
  });
  const language = rows.find((row) => row.key === "bill_language")?.value;
  const messages: BillPreferences["messages"] = {};
  for (const lang of LOCALES) {
    const text = normalizedMessage(rows.find((row) => row.key === `bill_message_${lang}`)?.value);
    if (text) messages[lang] = text;
  }
  return { language: isBillLanguage(language) ? language : await getShareLangPref(), messages };
}

export async function getBillLanguage(vaultId: string): Promise<BillLanguage> {
  return (await getBillPreferences(vaultId)).language;
}

/** Existing books include bill links. Only an explicit saved OFF disables them. */
export async function getBillLinksEnabled(vaultId: string): Promise<boolean> {
  // The shared SQLite connection can expose another async transaction's
  // uncommitted value. Wait for projection commit/rollback before authorizing
  // bill creation, especially when a saved OFF is temporarily being changed.
  return applyEventMutex.runExclusive(async () => {
    const db = await getDb();
    const row = await db.getFirstAsync<{ value: string | null }>(
      "SELECT value FROM vault_settings WHERE vault_id=? AND key=?",
      vaultId,
      LINKS_KEY,
    );
    return row?.value !== "false";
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

export async function changeBillMessage(
  vaultId: string,
  lang: LocaleCode,
  value: string,
  expected?: BillSettingScope & { previous?: string },
): Promise<void> {
  const text = normalizedMessage(value);
  if (!LOCALES.includes(lang) || text === null) throw new Error("Invalid bill message");
  await saveBillSetting(vaultId, `bill_message_${lang}`, text, expected, expected?.previous);
}

/** Signed, per-Kaata preferences using the ordinary manager/owner role gate. */
async function saveBillSetting(
  vaultId: string,
  key: string,
  value: string,
  expected?: BillSettingScope,
  previousMessage?: string,
): Promise<void> {
  if (typeof vaultId !== "string" || !vaultId.trim()) throw new Error("Invalid bill preference");
  const session = expected?.session ?? (await captureCurrentSession());
  await applyForUnchangedLocalSession(session, async () => {
    const checkScope = () => {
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
          "SELECT id FROM vaults WHERE id=?",
          vaultId,
        );
        if (!row) throw new Error("The Kaata no longer exists");
        // Compare inside the projection transaction so a sync that arrived
        // while the editor was open cannot be silently overwritten or reset.
        if (previousMessage !== undefined) {
          const current = await tx.getFirstAsync<{ value: string | null }>(
            "SELECT value FROM vault_settings WHERE vault_id=? AND key=?",
            vaultId,
            key,
          );
          if ((normalizedMessage(current?.value) ?? "") !== previousMessage)
            throw new Error("bill_message_changed");
        }
        checkScope();
      },
    });
  });
}
