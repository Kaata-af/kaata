import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { captureCurrentSession } from "./auth";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  isLimitedVault,
  onAccountIdentityChanged,
  onLimitedAccessChanged,
} from "./db-tx";
import { useLedgerRefresh } from "./ledger-events";
import { onInventoryAccessChanged } from "./inventory-access";
import { usePro } from "./pro";
import type { Commission } from "./profit-data";
import type { MediaDraft } from "./tally-media";
import { onTransactionAccessChanged } from "./transaction-access";
import type { BookTransaction, TransactionInput } from "./transaction-model";
import {
  readTransactions,
  transactionAccess,
  TransactionAccessError,
  writeTransaction,
} from "./transaction-store";
import { notifyTransactions, subscribeTransactions, syncTransactions } from "./transaction-sync";
import {
  type BookSyncReason,
  useBookSyncReconnect,
  useBookSyncStatus,
} from "./use-book-sync-status";

export type { BookTransaction, TransactionInput } from "./transaction-model";
const none: readonly Commission[] = [];
type Snapshot = Awaited<ReturnType<typeof readTransactions>> & { onlineAccount: boolean };

// A pushed screen can cover a mounted tab while its grant is revoked.
// Invalidate the cached grant and rows even then. Only focused screens reread.
// The first answer after a start confirms the grant that is already in use.
// Clearing for it would close a form that somebody is filling in.
function useAccessInvalidation(
  vault: string | null,
  clear: () => void,
  reread: () => void,
  inventory = false,
) {
  useEffect(() => {
    if (!vault) return;
    const stopIdentity = onAccountIdentityChanged(clear);
    const stopRole = onLimitedAccessChanged(clear);
    const stopAccess = onTransactionAccessChanged((id, confirmed) => {
      if (id !== vault) return;
      if (confirmed) reread();
      else clear();
    });
    const stopInventory = inventory
      ? onInventoryAccessChanged((id, confirmed) => {
          if (id !== vault) return;
          if (confirmed) reread();
          else clear();
        })
      : null;
    return () => {
      stopIdentity();
      stopRole();
      stopAccess();
      stopInventory?.();
    };
  }, [vault, clear, reread, inventory]);
}

/** Home checks access without loading any sales, expenses or inventory. */
export function useTransactionAccess(vault: string | null) {
  const account = getAccountIdSync();
  const [checked, setChecked] = useState<{
    vault: string;
    account: string | null;
    allowed: boolean;
  } | null>(null);
  const reload = useRef<() => void>(() => {});
  useLedgerRefresh(vault, () => reload.current());
  useAccessInvalidation(
    vault,
    useCallback(() => {
      setChecked(null);
      reload.current();
    }, []),
    useCallback(() => reload.current(), []),
  );
  useFocusEffect(
    useCallback(() => {
      if (!vault) return;
      let generation = 0;
      const read = () => {
        const run = ++generation;
        void captureCurrentSession()
          .then(
            async (session) =>
              session.accountId === account && (await transactionAccess(session, vault)),
          )
          .catch(() => false)
          .then((access) => {
            if (run === generation) setChecked({ account, vault, allowed: access });
          });
      };
      reload.current = read;
      const stopData = subscribeTransactions((id, change) => {
        if (id === vault && change === "refresh" && AppState.currentState === "active")
          void syncTransactions(id).catch(() => {});
      });
      read();
      return () => {
        generation++;
        reload.current = () => {};
        stopData();
      };
    }, [vault, account]),
  );
  // Null means we are still checking this Kaata. Only true grants access.
  if (!vault || vault !== getActiveVaultIdSyncMaybe()) return false;
  return checked?.vault === vault && checked.account === account ? checked.allowed : null;
}

export function useTransactions(includeInventory = false) {
  const gold = usePro();
  const enabled = !includeInventory || !!gold.account;
  const inventoryGold = includeInventory && gold.active;
  // Never carry an open form across a change of account or active Kaata.
  const [scope] = useState(() => ({
    vault: getActiveVaultIdSyncMaybe(),
    account: getAccountIdSync(),
  }));
  const { vault, account } = scope;
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loadingError, setLoadingError] = useState(false);
  const [unavailable, setUnavailable] = useState(!vault);
  const [refreshing, setRefreshing] = useState(false);
  const [checkedInventory, setCheckedInventory] = useState(false);
  const { offline, syncFailed, syncWarning, setSyncFailed } = useBookSyncStatus();
  const focused = useRef(false);
  const generation = useRef(0);
  const syncRun = useRef(0);
  const accessRevision = useRef(0);
  const current = useCallback(
    () =>
      enabled &&
      !!vault &&
      getActiveVaultIdSyncMaybe() === vault &&
      getAccountIdSync() === account &&
      !isLimitedVault(vault),
    [vault, account, enabled],
  );

  const load = useCallback(async () => {
    if (!focused.current) return;
    const run = ++generation.current;
    if (!vault || !current()) {
      setSnapshot(null);
      setUnavailable(true);
      return;
    }
    try {
      const session = await captureCurrentSession();
      if (run !== generation.current) return;
      if (!current() || session.accountId !== account) throw new TransactionAccessError();
      const result = await readTransactions(session, vault, includeInventory);
      if (run !== generation.current || !focused.current) return;
      if (!current() || (includeInventory && result.inventoryRequiresGold && !inventoryGold))
        throw new TransactionAccessError();
      setSnapshot({ ...result, onlineAccount: !!session.jwt && !!session.accountId });
      setLoadingError(false);
      setUnavailable(false);
    } catch (error) {
      if (run !== generation.current || !focused.current) return;
      setSnapshot(null);
      setUnavailable(error instanceof TransactionAccessError);
      setLoadingError(!(error instanceof TransactionAccessError));
    }
  }, [vault, account, current, includeInventory, inventoryGold]);

  const sync = useCallback(
    async (reason?: BookSyncReason) => {
      if (!focused.current || !vault || !current()) return load();
      const run = ++syncRun.current;
      if (reason === "manual") setRefreshing(true);
      try {
        await syncTransactions(vault, false, includeInventory, {
          retryActiveFailure: reason === "reconnect",
        });
        if (run === syncRun.current && current()) setSyncFailed(false);
      } catch {
        if (run === syncRun.current && current()) setSyncFailed(true);
      } finally {
        if (run === syncRun.current) await load();
        if (run === syncRun.current) {
          if (includeInventory) setCheckedInventory(true);
          setRefreshing(false);
        }
      }
    },
    [vault, current, load, includeInventory, setSyncFailed],
  );
  useBookSyncReconnect(offline, sync);
  const refresh = useCallback(() => sync("manual"), [sync]);

  useLedgerRefresh(vault, () => {
    if (focused.current) void load();
  });
  useAccessInvalidation(
    enabled ? vault : null,
    useCallback(() => {
      accessRevision.current++;
      setSnapshot(null);
      if (focused.current) void load();
    }, [load]),
    useCallback(() => {
      if (focused.current) void load();
    }, [load]),
    includeInventory,
  );
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      setRefreshing(false);
      if (!enabled) {
        setSnapshot(null);
        setUnavailable(true);
        return () => {
          focused.current = false;
        };
      }
      const reload = () => {
        void load();
      };
      const resume = () => {
        reload();
        void sync();
      };
      resume();
      const stopData = subscribeTransactions((id, change) => {
        if (id !== vault) return;
        if (change === "refresh") {
          if (AppState.currentState === "active") void sync();
        } else {
          if (change === "failed" && current()) setSyncFailed(true);
          reload();
        }
      });
      const appState = AppState.addEventListener("change", (value) => {
        if (value === "active") resume();
      });
      // Catch missed live hints without adding idle traffic on other screens.
      const timer = setInterval(() => {
        if (AppState.currentState === "active") void sync();
      }, 60000);
      return () => {
        focused.current = false;
        generation.current++;
        syncRun.current++;
        clearInterval(timer);
        appState.remove();
        stopData();
      };
    }, [vault, load, sync, enabled, current, setSyncFailed]),
  );

  const change = useCallback(
    async (
      edit: TransactionInput | "delete" | "discard",
      original?: BookTransaction,
      attachments?: MediaDraft[],
    ) => {
      const session = await captureCurrentSession();
      if (!vault || !current() || !focused.current) throw new TransactionAccessError();
      const id = await writeTransaction(session, vault, edit, original, attachments);
      // Successful local commit is final for this form. Network failure must
      // never turn a retry of sync into another sale.
      notifyTransactions(vault);
      // A new bill opens its receipt immediately, including when offline.
      if (typeof edit !== "string" && edit.bill && focused.current) await load();
      const run = syncRun.current;
      if (session.jwt)
        void syncTransactions(vault)
          .then(() => {
            if (focused.current && run === syncRun.current && current()) setSyncFailed(false);
          })
          .catch(() => {});
      return id;
    },
    [current, vault, load, setSyncFailed],
  );

  const lostInventoryAccess = includeInventory && snapshot?.inventoryRequiresGold && !inventoryGold;
  const data = current() && !unavailable && !lostInventoryAccess ? snapshot : null;
  const revision = accessRevision.current;
  return {
    // A native export can resume after a grant changes, before React has
    // committed the cleared snapshot to the screen.
    isCurrent: () => !!data && focused.current && revision === accessRevision.current && current(),
    vaultId: vault,
    rows: data?.rows ?? [],
    inventory: data?.inventory ?? [],
    // What the goods cost, or null for a member who may not see it.
    costs: data?.costs ?? null,
    commissions: data?.commissions ?? none,
    canReadInventory: !!data?.canReadInventory,
    canAccessTransactions: !!data?.canAccessTransactions,
    canUseInventory: gold.active && !!data?.canUseInventory,
    canManageInventory: gold.active && !!data?.canManageInventory,
    inventoryRoleCanUse: data?.inventoryRoleCanUse,
    inventoryRoleCanManage: data?.inventoryRoleCanManage,
    transactionStockMilli: data?.transactionStockMilli,
    ready: !!data,
    unavailable: !current() || unavailable || !!lostInventoryAccess,
    loadingError,
    refreshing,
    offline,
    checkingInventory: includeInventory && !checkedInventory && current(),
    syncFailed,
    syncWarning,
    onlineAccount: !!data?.onlineAccount,
    canCreate: !!data?.canCreate,
    canEdit: !!data?.canEdit,
    canDelete: !!data?.canDelete,
    refresh,
    save: useCallback(
      (input: TransactionInput, original?: BookTransaction, attachments?: MediaDraft[]) =>
        change(input, original, attachments),
      [change],
    ),
    remove: useCallback((original: BookTransaction) => change("delete", original), [change]),
    discard: useCallback((original: BookTransaction) => change("discard", original), [change]),
  };
}
