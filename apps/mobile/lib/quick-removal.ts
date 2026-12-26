import { queuePendingToast } from "../components/Toast";
import { archivePerson, getEmptyPerson, unarchivePerson, type LedgerMutationScope } from "./db";
import { getAccountIdSync } from "./db-tx";
import { t } from "./i18n";

/** Removes a contact nothing was ever written about, without a question. The
 *  message offers Undo, which brings their number back too. False when there is
 *  something to lose, and the caller has to ask first. */
export async function removeEmptyPerson(
  id: string,
  scope: LedgerMutationScope,
  onRestored: () => void,
): Promise<boolean> {
  const person = await getEmptyPerson(id, scope.vaultId);
  if (!person) return false;
  await archivePerson(id, scope);
  const undo = async () => {
    try {
      if (getAccountIdSync() !== scope.accountId) throw new Error("account changed");
      await unarchivePerson(id, scope.vaultId, person.phone);
      queuePendingToast(t("peopleRemoved.restoredToast", { name: person.name }), "success");
      onRestored();
    } catch (err) {
      console.warn("[quick-removal] undo failed", err);
      queuePendingToast(t("peopleRemoved.restoreFailed"), "error");
    }
  };
  queuePendingToast(t("common.removed", { name: person.name }), "success", {
    label: t("common.undo"),
    run: () => void undo(),
  });
  return true;
}
