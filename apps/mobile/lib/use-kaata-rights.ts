// What I may do with each kaata in the switcher: edit it, and delete or restore
// it. Known before the sheet opens, and remembered, so its buttons never appear
// late. Whoever really deletes or restores is checked again at that moment.

import { useCallback, useEffect, useRef, useState } from "react";
import { getAppMeta } from "./db";
import { getDb, isLimitedVault } from "./db-tx";
import { onVaultRoleInvalidated, readVaultRoles } from "./use-vault-role";
import { customRoleAllowsAction, customRoleCacheKey, parseCachedCustomRole } from "./vault-custom-role-policy";
import { canPerformAction, type VaultAction } from "./vault-roles";

export type KaataRights = { edit: boolean; remove: boolean };
type Rights = Readonly<Record<string, KaataRights>>;

const NONE: KaataRights = { edit: false, remove: false };
const UNKNOWN: Rights = {};

/** The rules of the settings page, for kaatas that are not open. */
export async function readKaataRights(
  vaultIds: readonly string[],
  accountId: string | null,
): Promise<Rights> {
  // Only the server knows what a limited seat may do, and it is never these.
  const full = vaultIds.filter((id) => !isLimitedVault(id));
  const me = accountId ?? (await getAppMeta("account_id"));
  const roles = await readVaultRoles(full, me);
  const keys = me ? full.filter(id => roles.get(id) === "manager")
    .map(id => customRoleCacheKey(id, me)) : [];
  const customRoles = new Map<string, string>();
  if (keys.length) {
    const rows = await (await getDb()).getAllAsync<{ key: string; value: string }>(
      `SELECT key, value FROM app_meta WHERE key IN (SELECT value FROM json_each(?))`,
      JSON.stringify(keys),
    );
    for (const row of rows) customRoles.set(row.key, row.value);
  }
  const rights: Record<string, KaataRights> = {};
  for (const id of vaultIds) {
    rights[id] = NONE;
    const role = roles.get(id);
    if (!role) continue;
    const may = (action: VaultAction) => canPerformAction(role, action);
    if (!may("vault.rename") && !may("vault.archive")) continue;
    try {
      const custom = role === "owner" || !me ? null :
        parseCachedCustomRole(customRoles.get(customRoleCacheKey(id, me)) ?? null);
      const allowed = (action: VaultAction) =>
        may(action) && customRoleAllowsAction(custom, action);
      rights[id] = { edit: allowed("vault.rename"), remove: allowed("vault.archive") };
    } catch {
      // One unreadable custom role offers nothing, and spares the other kaatas.
    }
  }
  return rights;
}

export type PreparedRights = {
  accountId: string | null;
  ids: string;
  result: Promise<Rights | null>;
};

/** Start alongside currency reads. An unchanged Home reload needs no new query. */
export function prepareKaataRights(
  previous: PreparedRights | null, vaultIds: string[], accountId: string | null,
): PreparedRights {
  const ids = vaultIds.filter(id => !isLimitedVault(id)).join();
  if (previous?.accountId === accountId && previous.ids === ids) return previous;
  return { accountId, ids, result: readKaataRights(vaultIds, accountId).catch(() => null) };
}

/** The remembered rights of these kaatas, and a way to read them again. A failed
 * read keeps what was known; another account starts from nothing. */
export function useKaataRights(
  vaultIds: readonly string[],
  accountId: string | null,
  prepared?: PreparedRights | null,
): { rights: Rights; ready: boolean; refresh: () => void } {
  const [known, setKnown] = useState<{ accountId: string | null; rights: Rights; ids: string }>({
    ids: "",
    accountId,
    rights: UNKNOWN,
  });
  const read = useRef<() => void>(() => {});
  const ids = vaultIds.filter(id => !isLimitedVault(id)).join();
  useEffect(() => {
    let current = true;
    let reading = false;
    let again = false;
    // One read at a time: a sync can change many roles in a row.
    const readAll = async (invalidate = false, first = false) => {
      if (reading) {
        if (invalidate) again = true;
        return;
      }
      reading = true;
      do {
        again = false;
        try {
          const initial = first && prepared?.accountId === accountId && prepared.ids === ids
            ? await prepared.result : null;
          first = false;
          if (!current) return;
          const rights = initial ?? await readKaataRights(ids ? ids.split(",") : [], accountId);
          if (!current) return;
          setKnown((before) =>
            before.accountId === accountId && before.ids === ids &&
            JSON.stringify(before.rights) === JSON.stringify(rights)
              ? before
              : { accountId, rights, ids },
          );
        } catch (err) {
          if (current) setKnown(before => before.accountId === accountId && before.ids === ids
            ? before : { accountId, ids, rights: UNKNOWN });
          if (__DEV__) console.warn("[kaata-rights] read failed", err);
        }
      } while (current && again);
      reading = false;
    };
    read.current = () => void readAll();
    void readAll(false, true);
    const unsubscribe = onVaultRoleInvalidated(() => void readAll(true));
    return () => {
      current = false;
      unsubscribe();
    };
  }, [ids, accountId, prepared]);
  const refresh = useCallback(() => read.current(), []);
  const ready = known.accountId === accountId && known.ids === ids;
  return { rights: ready ? known.rights : UNKNOWN, ready, refresh };
}
