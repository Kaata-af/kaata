import { useEffect, useState } from "react";

import { captureCurrentSession } from "../lib/auth";
import { getAppMeta } from "../lib/db";
import { ACTIVE_VAULT_META_KEY, onAccountIdentityChanged } from "../lib/db-tx";
import { startSyncScheduler } from "../lib/sync";
import { syncAllTabs } from "../lib/tabs/sync";

// Auto-sync host. Mounts once at the app root and starts the sync
// scheduler (5s foreground / 30s background polling, mandatory
// pull-then-push, exponential backoff). Renders nothing.
//
// Reactive to (account_id, active_vault_id):
//   - Signed out (no session) → noop. Local-only installs
//     must keep working with zero network traffic.
//   - Signed in → start the scheduler. The account-wide sweep can recover
//     accepted invites even before there is a local vault to sync.
//   - Account or active vault changes → restart the scheduler.
//
// Why this replaces the old AutoBackup component:
//   - v0.4 fired POST /v1/backup/upload on AppState→background as a
//     full-snapshot upload. That whole backup path is now RETIRED (M5,
//     docs/m5-recovery.md §4): ledger state syncs incrementally via the
//     event log over /v1/sync/{push,pull}, and recovery rebuilds from the
//     per-vault snapshot+tail (lib/recovery.ts), not a mega-snapshot.
//   - The scheduler owns its own AppState listener and its own retry
//     policy, so this component is intentionally minimal.
//
// Phase 3 sibling task lib/sync/scheduler.ts gates the loop on
// Network.getNetworkStateAsync() internally — don't gate from here so
// backoff/retry timing stays in one place.

export function AutoSync() {
  const [accountId, setAccountId] = useState<string | null>(null);
  const [vaultId, setVaultId] = useState<string | null>(null);

  useEffect(() => {
    let generation = 0;
    const refresh = async (signIn = false) => {
      const request = ++generation;
      try {
        // Identity notifications can fire mid-sign-in. Wait for the binding
        // to commit. The persisted account id alone survives sign-out.
        const session = await captureCurrentSession();
        if (request !== generation) return;
        const id = session.jwt ? (session.accountId ?? (await getAppMeta("account_id"))) : null;
        const vault = id ? await getAppMeta(ACTIVE_VAULT_META_KEY) : null;
        if (request !== generation) return;
        setAccountId(id);
        setVaultId(vault);
        // TabSync owns the regular loop. Discover this account's links now,
        // even if the initial sweep ran while the phone was still signed out.
        if (signIn && id) void syncAllTabs({ discover: true });
      } catch {
        // A transient storage error must not stop later identity or vault reads.
      }
    };
    const unsubscribe = onAccountIdentityChanged(() => {
      setAccountId(null);
      void refresh(true);
    });
    void refresh();
    // Retain the fallback for boot hydration and active vault changes.
    const t = setInterval(refresh, 10_000);
    return () => {
      generation++;
      unsubscribe();
      clearInterval(t);
    };
  }, []);

  useEffect(() => {
    if (!accountId) return; // local-only mode — sync stays dormant
    const stop = startSyncScheduler({ accountId });
    return stop;
  }, [accountId, vaultId]);

  return null;
}
