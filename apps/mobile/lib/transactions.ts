import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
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
import type { BookTransaction, TransactionInput } from "./transaction-model";
import { readTransactions, TransactionAccessError, writeTransaction } from "./transaction-store";
import { notifyTransactions, subscribeTransactions, syncTransactions } from "./transaction-sync";

export type { BookTransaction, TransactionInput } from "./transaction-model";
type Snapshot = Awaited<ReturnType<typeof readTransactions>> & { onlineAccount: boolean };

export function useTransactions(includeInventory = false) {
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
  const [syncFailed, setSyncFailed] = useState(false);
  const focused = useRef(false);
  const generation = useRef(0);
  const current = useCallback(
    () =>
      !!vault &&
      getActiveVaultIdSyncMaybe() === vault &&
      getAccountIdSync() === account &&
      !isLimitedVault(vault),
    [vault, account],
  );

  const load = useCallback(async () => {
    const run = ++generation.current;
    if (!vault || !current()) {
      setSnapshot(null);
      setUnavailable(true);
      return;
    }
    try {
      const session = await captureCurrentSession();
      if (!current()) throw new TransactionAccessError();
      const result = await readTransactions(session, vault, includeInventory);
      if (run !== generation.current || !focused.current) return;
      if (!current()) throw new TransactionAccessError();
      setSnapshot({ ...result, onlineAccount: !!session.jwt && !!session.accountId });
      setLoadingError(false);
      setUnavailable(false);
    } catch (error) {
      if (run !== generation.current || !focused.current) return;
      setSnapshot(null);
      setUnavailable(error instanceof TransactionAccessError);
      setLoadingError(!(error instanceof TransactionAccessError));
    }
  }, [vault, current, includeInventory]);

  const refresh = useCallback(async () => {
    if (!vault || !current()) return load();
    setRefreshing(true);
    try {
      await syncTransactions(vault);
      if (focused.current) setSyncFailed(false);
    } catch {
      if (focused.current) setSyncFailed(true);
    } finally {
      if (focused.current) {
        await load();
        setRefreshing(false);
      }
    }
  }, [vault, current, load]);

  useLedgerRefresh(vault, () => {
    if (focused.current) void load();
  });
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      const reload = () => {
        void load();
      };
      const resume = () => {
        reload();
        void refresh();
      };
      resume();
      const stopAccount = onAccountIdentityChanged(reload);
      const stopAccess = onLimitedAccessChanged(reload);
      const stopData = subscribeTransactions((id, change) => {
        if (id !== vault) return;
        if (change === "refresh") {
          if (AppState.currentState === "active") void refresh();
        } else {
          if (change === "failed") setSyncFailed(true);
          reload();
        }
      });
      const appState = AppState.addEventListener("change", (value) => {
        if (value === "active") resume();
      });
      // Catch missed live hints without adding idle traffic on other screens.
      const timer = setInterval(() => {
        if (vault && current() && AppState.currentState === "active")
          void syncTransactions(vault)
            .then(() => {
              if (focused.current) setSyncFailed(false);
            })
            .catch(() => {});
      }, 60000);
      return () => {
        focused.current = false;
        generation.current++;
        clearInterval(timer);
        appState.remove();
        stopAccount();
        stopAccess();
        stopData();
      };
    }, [vault, current, load, refresh]),
  );

  const change = useCallback(
    async (edit: TransactionInput | "delete" | "discard", original?: BookTransaction) => {
      const session = await captureCurrentSession();
      if (!vault || !current() || !focused.current) throw new TransactionAccessError();
      await writeTransaction(session, vault, edit, original);
      // Successful local commit is final for this form. Network failure must
      // never turn a retry of sync into another sale.
      notifyTransactions(vault);
      if (session.jwt)
        void syncTransactions(vault)
          .then(() => {
            if (focused.current) setSyncFailed(false);
          })
          .catch(() => {});
    },
    [current, vault],
  );

  const data = current() && !unavailable ? snapshot : null;
  return {
    vaultId: vault,
    rows: data?.rows ?? [],
    inventory: data?.inventory ?? [],
    ready: !!data,
    unavailable: !current() || unavailable,
    loadingError,
    refreshing,
    syncFailed,
    onlineAccount: !!data?.onlineAccount,
    canCreate: !!data?.canCreate,
    canEdit: !!data?.canEdit,
    canDelete: !!data?.canDelete,
    refresh,
    save: useCallback(
      (input: TransactionInput, original?: BookTransaction) => change(input, original),
      [change],
    ),
    remove: useCallback((original: BookTransaction) => change("delete", original), [change]),
    discard: useCallback((original: BookTransaction) => change("discard", original), [change]),
  };
}
