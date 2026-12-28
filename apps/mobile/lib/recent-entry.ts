// The tally just saved from the entry form, so the person screen can make
// sure it is on screen: with a search or date filter on, a new tally that did
// not match it used to vanish right after saving (audit #3).
//
// It also opens by itself, with Edit and Delete under it: right after saving is
// when a mistake is noticed. The list reads it with peekSavedEntry in the same
// load that brings the row, and takes it when that load is on the screen. A load
// that was overtaken by a newer one leaves it for that one, so the row is drawn
// open and nothing moves afterwards.
let recent: { personId: string; entryId: string; scope?: Customer } | null = null;

type Customer = { accountId: string | null; vaultId: string };
const pages = new Map<() => Promise<unknown>, string>();
const key = (personId: string, { accountId, vaultId }: Customer) =>
  JSON.stringify([accountId, vaultId, personId]);

/** Hidden pages invalidate their snapshot. Visible edits can await their refresh. */
export function onCustomerSaved(
  personId: string,
  scope: Customer,
  reload: () => Promise<unknown>,
): () => void {
  pages.set(reload, key(personId, scope));
  return () => { pages.delete(reload); };
}

export async function noteSavedEntry(
  personId: string,
  entryId: string,
  scope?: Customer,
): Promise<void> {
  recent = { personId, entryId, scope };
  if (!scope) return;
  const target = key(personId, scope);
  for (const [reload, page] of [...pages]) {
    if (page !== target) continue;
    try {
      await reload();
    } catch {
      // Already committed. A failed read must never turn Save into Retry.
      // The ordinary focus read runs again when the form closes.
    }
  }
}

/** Without taking it: for a load that may still be overtaken by a newer one. */
export function peekSavedEntry(personId: string, scope?: Customer): string | null {
  if (recent?.personId !== personId) return null;
  if (recent.scope && scope && key(personId, recent.scope) !== key(personId, scope)) return null;
  return recent.entryId;
}

/** Once per save: the first person screen load for that person takes it. */
export function takeSavedEntry(personId: string, scope?: Customer): string | null {
  const entryId = peekSavedEntry(personId, scope);
  if (!entryId) return null;
  recent = null;
  return entryId;
}
