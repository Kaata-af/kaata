import type { SQLiteTx } from "./db-tx";

export type BillReplacementTarget = { kind: "customer"; customerId: string } | { kind: "cash" };
export type BillRevision = { id: string; revision: number; mutationId: string };
export type BillReplacementClaim = {
  source_id: string;
  source_revision: number;
  source_mutation_id: string;
};
export type BillReplacementRefusal = "replacement_conflict" | "replacement_source_alive" | "changed";

export type SavedReplacement = {
  original: BillRevision;
  replacementId: string;
  originalNumber: string;
  replacementNumber: string;
  target: BillReplacementTarget;
  currency: string;
  createdAt: number;
  dismissed: boolean;
  originalRemovedLocally?: true;
  refusal?: BillReplacementRefusal;
  competingReplacementId?: string;
  blockingSourceId?: string;
};

export const billReplacementPrefix = (vault: string, account: string | null) =>
  `bill_replacement:${vault}:${account ?? "local"}:`;

/** Call inside the ownership transaction after verifying the first owner. What was
 * begun before signing in goes along: the forms that were not saved yet
 * (lib/correction-draft.ts) and which bills were sent (lib/bill-again.ts). */
export async function adoptLocalBillReplacementNotes(
  db: SQLiteTx,
  vault: string,
  account: string,
): Promise<void> {
  const local = billReplacementPrefix(vault, null);
  const bound = billReplacementPrefix(vault, account);
  await db.runAsync(
    `UPDATE app_meta AS source SET key=?||substr(source.key,?)
       WHERE source.key GLOB ? AND NOT EXISTS (
         SELECT 1 FROM app_meta AS existing WHERE existing.key=?||substr(source.key,?)
       )`,
    bound, local.length + 1, local + "*", bound, local.length + 1,
  );
  for (const kind of ["correction_drafts_v1", "bills_sent"])
    await db.runAsync("UPDATE OR IGNORE app_meta SET key=? WHERE key=?",
      `${kind}:${account}:${vault}`, `${kind}:local:${vault}`);
}
