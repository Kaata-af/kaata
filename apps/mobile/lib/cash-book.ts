import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { captureCurrentSession } from "./auth";
import type { CashBook, CashDay, CashMovement } from "./cash-book-model";
import { changeCash, readCashBook } from "./cash-book-store";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  isLimitedVault,
  onAccountIdentityChanged,
  onLimitedAccessChanged,
} from "./db-tx";
import { useLedgerRefresh } from "./ledger-events";
import { syncActiveVaultNow } from "./sync/scheduler";
import { onTransactionAccessChanged } from "./transaction-access";
import { TransactionAccessError, writeTransaction } from "./transaction-store";
import { notifyTransactions, subscribeTransactions, syncTransactions } from "./transaction-sync";

export type { CashBook, CashDay, CashMovement } from "./cash-book-model";

type Snapshot = { data: CashBook; requested: string; date: string };

export function useCashBook(currency: string, date: string) {
  const [{ vault, account }] = useState(() => ({
    vault: getActiveVaultIdSyncMaybe(),
    account: getAccountIdSync(),
  }));
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loadingError, setLoadingError] = useState(false);
  const [unavailable, setUnavailable] = useState(!vault);
  const [refreshing, setRefreshing] = useState(false);
  const [syncFailed, setSyncFailed] = useState(false);
  const generation = useRef(0);
  const focused = useRef(false);
  const selected = useRef({ currency, date });
  selected.current = { currency, date };
  const valid = useCallback(
    () =>
      !!vault &&
      getActiveVaultIdSyncMaybe() === vault &&
      getAccountIdSync() === account &&
      !isLimitedVault(vault),
    [vault, account],
  );
  const load = useCallback(async () => {
    if (!focused.current) return;
    const run = ++generation.current;
    const { currency: requested, date } = selected.current;
    try {
      if (!vault || !valid()) throw new TransactionAccessError();
      const session = await captureCurrentSession();
      if (!valid() || session.accountId !== account) throw new TransactionAccessError();
      const data = await readCashBook(session, vault, requested, date);
      if (!focused.current || run !== generation.current) return;
      if (!valid()) throw new TransactionAccessError();
      setSnapshot({ data, requested, date });
      setUnavailable(false);
      setLoadingError(false);
    } catch (error) {
      if (!focused.current || run !== generation.current) return;
      setSnapshot(null);
      setUnavailable(error instanceof TransactionAccessError);
      setLoadingError(!(error instanceof TransactionAccessError));
    }
  }, [valid, vault, account]);

  const refresh = useCallback(async () => {
    if (!focused.current || !vault || !valid()) return load();
    setRefreshing(true);
    try {
      const session = await captureCurrentSession();
      if (session.jwt && session.accountId === account && valid()) {
        const [ledger, book] = await Promise.allSettled([
          syncActiveVaultNow(),
          syncTransactions(vault, true),
        ]);
        if (focused.current && valid())
          setSyncFailed(
            book.status === "rejected" ||
              ledger.status === "rejected" ||
              (typeof ledger.value === "object" ? ledger.value.status : ledger.value) !== "updated",
          );
      }
    } catch {
      if (focused.current) setSyncFailed(true);
    } finally {
      if (focused.current) {
        await load();
        if (focused.current) setRefreshing(false);
      }
    }
  }, [valid, vault, account, load]);

  useLedgerRefresh(vault, () => void load());
  useEffect(() => {
    void load();
  }, [load, currency, date]);
  useEffect(() => {
    const clear = () => {
      setSnapshot(null);
      void load();
    };
    const identity = onAccountIdentityChanged(clear);
    const role = onLimitedAccessChanged(clear);
    const access = onTransactionAccessChanged((id) => {
      if (id === vault) clear();
    });
    return () => {
      identity();
      role();
      access();
    };
  }, [vault, load]);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      const resume = () => {
        void load();
        void refresh();
      };
      const changes = subscribeTransactions((id, change) => {
        if (id !== vault) return;
        if (change === "refresh") {
          if (AppState.currentState === "active") void refresh();
          return;
        }
        if (change === "failed") setSyncFailed(true);
        void load();
      });
      const appState = AppState.addEventListener("change", (state) => {
        if (state === "active") resume();
      });
      const timer = setInterval(() => {
        if (vault && valid() && AppState.currentState === "active")
          void syncTransactions(vault, true).catch(() => {});
      }, 60000);
      resume();
      return () => {
        focused.current = false;
        generation.current++;
        changes();
        appState.remove();
        clearInterval(timer);
      };
    }, [load, refresh, vault, valid]),
  );

  const data =
    valid() && !unavailable && snapshot?.requested === currency && snapshot.date === date
      ? snapshot.data
      : null;

  async function commit(edit: Parameters<typeof changeCash>[3]) {
    if (!data || !vault || !valid() || !focused.current || !data.currency)
      throw new TransactionAccessError();
    const session = await captureCurrentSession();
    if (
      !focused.current ||
      !valid() ||
      session.accountId !== account ||
      selected.current.date !== date ||
      selected.current.currency !== currency
    )
      throw new TransactionAccessError();
    if ("row" in edit && edit.row.source === "transaction") {
      const row = edit.row.transaction;
      if (!row || !edit.row.canClassify || !("cash" in edit)) throw new TransactionAccessError();
      await writeTransaction(
        session,
        vault,
        { ...row, payment_method: edit.cash ? "cash" : "other" },
        row,
      );
    } else {
      await changeCash(session, vault, data.currency, edit);
    }
    notifyTransactions(vault);
    // A lost response is a sync retry, never another local cash movement.
    if (session.jwt) void syncTransactions(vault, true).catch(() => {});
    await load();
  }

  return {
    data,
    vaultId: vault,
    loadingError,
    unavailable,
    refreshing,
    syncFailed,
    refresh,
    async save(opening: number | null, counted: number | null, original?: CashDay) {
      if (!data || !data.canSave || (original && original.date !== date))
        throw new TransactionAccessError();
      await commit({ day: original ?? data.day, opening, counted });
    },
    async classify(row: CashMovement, cash: boolean) {
      if (!row.canClassify || row.date !== date) throw new TransactionAccessError();
      await commit({ row, cash });
    },
    async discard(row?: CashMovement) {
      if (!data || row?.source === "transaction") throw new TransactionAccessError();
      await commit(row ? { discard: true, row } : { discard: true, day: data.day });
    },
  };
}
