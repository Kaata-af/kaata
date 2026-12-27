import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { captureCurrentSession } from "./auth";
import type { CashBook, CashDay, CashExchangeDraft, CashMovement } from "./cash-book-model";
import { changeCash, changeCashExchange, readCashBook } from "./cash-book-store";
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
import {
  type BookSyncReason,
  useBookSyncReconnect,
  useBookSyncStatus,
} from "./use-book-sync-status";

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
  const { offline, syncFailed, syncWarning, setSyncFailed } = useBookSyncStatus();
  const reading = useRef<{ again: boolean } | null>(null);
  const syncRun = useRef(0);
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
  const load = useCallback(
    async (replace = false) => {
      if (!focused.current) return;
      // Ledger and transaction sync can emit several changes together. Let
      // the current local read finish, then catch up once for the whole burst.
      if (reading.current && !replace) {
        reading.current.again = true;
        return;
      }
      const run = { again: false };
      reading.current = run;
      do {
        run.again = false;
        const { currency: requested, date } = selected.current;
        try {
          if (!vault || !valid()) throw new TransactionAccessError();
          const session = await captureCurrentSession();
          if (run !== reading.current) return;
          if (!valid() || session.accountId !== account) throw new TransactionAccessError();
          const data = await readCashBook(session, vault, requested, date);
          if (run !== reading.current) return;
          if (!valid()) throw new TransactionAccessError();
          setSnapshot({ data, requested, date });
          setUnavailable(false);
          setLoadingError(false);
        } catch (error) {
          if (run !== reading.current) return;
          setSnapshot(null);
          setUnavailable(error instanceof TransactionAccessError);
          setLoadingError(!(error instanceof TransactionAccessError));
        }
      } while (run.again);
      reading.current = null;
    },
    [valid, vault, account],
  );

  const sync = useCallback(
    async (reason?: BookSyncReason) => {
      if (!focused.current || !vault || !valid()) return load();
      const run = ++syncRun.current;
      if (reason === "manual") setRefreshing(true);
      try {
        const session = await captureCurrentSession();
        if (run !== syncRun.current) return;
        if (session.jwt && session.accountId === account && valid()) {
          const [ledger, book] = await Promise.allSettled([
            syncActiveVaultNow(),
            syncTransactions(vault, true, false, { retryActiveFailure: reason === "reconnect" }),
          ]);
          if (run === syncRun.current && valid()) {
            const ledgerStatus =
              ledger.status === "fulfilled"
                ? typeof ledger.value === "object"
                  ? ledger.value.status
                  : ledger.value
                : "failed";
            setSyncFailed(
              book.status === "rejected" || ledgerStatus !== "updated",
              ledgerStatus === "offline",
            );
          }
        }
      } catch {
        if (run === syncRun.current && valid()) setSyncFailed(true);
      } finally {
        if (run === syncRun.current) await load();
        if (run === syncRun.current) setRefreshing(false);
      }
    },
    [valid, vault, account, load, setSyncFailed],
  );
  useBookSyncReconnect(offline, sync);
  const refresh = useCallback(() => sync("manual"), [sync]);

  useLedgerRefresh(vault, () => void load());
  useEffect(() => {
    void load(true);
  }, [load, currency, date]);
  useEffect(() => {
    const clear = () => {
      setSnapshot(null);
      void load(true);
    };
    const identity = onAccountIdentityChanged(clear);
    const role = onLimitedAccessChanged(clear);
    const access = onTransactionAccessChanged((id, confirmed) => {
      if (id !== vault) return;
      // The grant in use was right, so an open form stays.
      if (confirmed) void load();
      else clear();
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
      // A pull from the previous visit cannot own this visit's spinner.
      setRefreshing(false);
      const resume = () => {
        void load();
        void sync();
      };
      const changes = subscribeTransactions((id, change) => {
        if (id !== vault) return;
        if (change === "refresh") {
          if (AppState.currentState === "active") void sync();
          return;
        }
        if (change === "failed" && valid()) setSyncFailed(true);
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
        reading.current = null;
        syncRun.current++;
        changes();
        appState.remove();
        clearInterval(timer);
      };
    }, [load, sync, vault, valid, setSyncFailed]),
  );

  const data =
    valid() && !unavailable && snapshot?.requested === currency && snapshot.date === date
      ? snapshot.data
      : null;
  // Another day or currency takes a moment to read. Until then the page keeps what it
  // shows, with that day's own date. Nothing can be written from it: every write
  // needs `data`.
  const shown = data ?? (valid() && !unavailable && !loadingError ? snapshot?.data ?? null : null);

  async function commit(edit: Parameters<typeof changeCash>[3] | {
    exchange: CashExchangeDraft | "void" | "discard";
    original?: CashMovement;
  }) {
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
    if ("exchange" in edit) {
      await changeCashExchange(session, vault, edit.exchange, edit.original);
    } else if ("row" in edit && edit.row.source === "transaction") {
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
    await load(true);
  }

  return {
    data,
    shown,
    vaultId: vault,
    loadingError,
    unavailable: !valid() || unavailable,
    refreshing,
    syncFailed,
    syncWarning,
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
      if (row?.source === "exchange") return commit({ exchange: "discard", original: row });
      await commit(row ? { discard: true, row } : { discard: true, day: data.day });
    },
    async recordExchange(draft: CashExchangeDraft, original?: CashMovement) {
      await commit({ exchange: draft, original });
    },
    async voidExchange(original: CashMovement) {
      await commit({ exchange: "void", original });
    },
  };
}
