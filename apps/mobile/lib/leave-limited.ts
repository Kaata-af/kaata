// Leaving a kaata of which part is hidden from me. This phone has no seat there
// to sign with, so only the server can do it. What was written here before that
// part was hidden, or in a shared account, can still be waiting: it counts too.
import { captureCurrentSession } from "./auth";
import { resolveAccountIdCandidates } from "./effective-account";
import { leaveVault, listVaults } from "./vault-api";
import { drainBeforeLeavingVault } from "./vault-leave-drain";

/** The same question and answer as leaveVaultRouted in lib/vault-router.ts. */
export async function leaveLimitedKaata(
  vaultId: string,
  accountId: string | null,
  options?: { confirmedPendingCount?: number },
): Promise<{ ok: true } | { ok: false; error: { kind: "pending_entries"; count: number } }> {
  const session = await captureCurrentSession();
  // The server lets go whoever is signed in, and that must be who was asked.
  if (session.accountId !== accountId) throw new Error("another account is signed in");
  const accounts = await resolveAccountIdCandidates(accountId);
  const count = await drainBeforeLeavingVault(vaultId, accounts, options?.confirmedPendingCount);
  if (count) return { ok: false, error: { kind: "pending_entries", count } };
  // Refused when another account signed in while the tallies were being sent.
  await leaveVault(vaultId, session);
  // Home drops the kaata as soon as the server's list says so.
  void listVaults().catch(() => undefined);
  return { ok: true };
}
