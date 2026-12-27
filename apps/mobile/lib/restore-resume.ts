import { getDb } from "./db-tx";

export type RestoreResumeState = "downloading" | "applying" | null;

/** Local only. Read on the mandatory restore screen before making a request.
 * A background download on an established phone is not a first restore. */
export async function readRestoreResumeState(accountId: string): Promise<RestoreResumeState> {
  if (!accountId) return null;
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: "downloading" | "applying" }>(
    `SELECT marker.value FROM vaults v
       JOIN app_meta marker ON marker.key='vault_restore:' || v.id
      WHERE v.archived_at IS NULL AND marker.value IN ('downloading','applying')
        AND (SELECT value FROM app_meta WHERE key='account_id')=?
        AND (SELECT value FROM app_meta WHERE key='onboarding_restore_account')=?
      ORDER BY marker.value='downloading' DESC LIMIT 1`,
    accountId,
    accountId,
  );
  return row?.value ?? null;
}
