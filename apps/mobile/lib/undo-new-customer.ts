import { customerNumberSql, setCustomerNumber } from "./customer-numbers";
import { getDb } from "./db-tx";

/** Before a customer that was only just added is taken back: free the customer number they
 * got, automatic or not. With a number they would be listed under Removed customers, and
 * every further try would use up the next one. Who may not change numbers leaves it as it
 * is. Nothing here stops the customer from being taken back. It has its own file because
 * lib/tabs talks to other people and must not know the number. */
export async function freeNewCustomer(
  personId: string,
  vaultId: string,
  mayChangeSettings: () => Promise<boolean>,
): Promise<void> {
  try {
    const numbered = await (await getDb()).getFirstAsync<{ id: string }>(
      `SELECT r.id FROM relationships r
        WHERE r.vault_id=? AND r.user_b_id=? AND ${customerNumberSql("r")} IS NOT NULL`,
      vaultId,
      personId,
    );
    if (numbered && (await mayChangeSettings())) await setCustomerNumber(vaultId, numbered.id, null);
  } catch (error) {
    console.warn("[undo-new-customer] the number stays with the removed customer", error);
  }
}
