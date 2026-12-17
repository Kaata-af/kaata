import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { captureCurrentSession, type SessionSnapshot } from "./auth";
import { readBusinessSummary, type Coverage } from "./business-summary-data";
import { useCalendar } from "./calendar";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  isLimitedVault,
  onAccountIdentityChanged,
  onLimitedAccessChanged,
} from "./db-tx";
import { useLedgerRefresh } from "./ledger-events";
import { restrictedVisibility } from "./limited-access";
import { VaultNotRegisteredError } from "./sync/errors";
import { pullEvents } from "./sync/pull";
import { syncActiveVaultNow } from "./sync/scheduler";
import { refreshSharedAccounts } from "./tabs/sync";
import { shiftLocalDay } from "./tally-date-filter";
import { onTransactionAccessChanged } from "./transaction-access";
import { TransactionAccessError } from "./transaction-store";
import { subscribeTransactions, syncTransactions } from "./transaction-sync";
import { ApiError, listVaults } from "./vault-api";
import { parseVaultRole } from "./vault-roles";

type Snapshot = Awaited<ReturnType<typeof readBusinessSummary>>;

// Use the scheduler for the active book and the same pull-only path used by
// live hints for secondary books. Do not activate a book to refresh its data.
async function refreshBooks(
  session: SessionSnapshot,
  active: string,
  books: string[],
  cashBooks: Set<string>,
  allowed: Set<string>,
  current: () => boolean,
) {
  let stale = false;
  const queue = books.filter((id) => allowed.has(id));
  const worker = async () => {
    while (queue.length && current()) {
      const id = queue.shift()!;
      try {
        if (id === active) {
          const result = await syncActiveVaultNow();
          if ((typeof result === "object" ? result.status : result) !== "updated") stale = true;
        } else {
          if ((await pullEvents(id, session, { retryPending: true })).pendingApply) stale = true;
        }
        if (current()) await syncTransactions(id, cashBooks.has(id));
      } catch (err) {
        if (err instanceof VaultNotRegisteredError) allowed.delete(id);
        stale = true;
      }
    }
  };
  await Promise.all([worker(), worker()]);
  if (!current()) return true;
  // These calls coalesce into one shared sweep. Check each book's result.
  const others = books.filter((id) => id !== active && allowed.has(id));
  const checked = await Promise.all(others.map((id) => refreshSharedAccounts(id)));
  return stale || checked.some((ok) => !ok);
}

export function useBusinessSummary(currency: string, book?: string, months = false) {
  const calendar = useCalendar();
  const [scope] = useState(() => ({
    active: getActiveVaultIdSyncMaybe(),
    account: getAccountIdSync(),
  }));
  const { active, account } = scope;
  const target = book ?? active;
  const current = () =>
    !!active &&
    active === getActiveVaultIdSyncMaybe() &&
    account === getAccountIdSync() &&
    !isLimitedVault(active);
  const [data, setData] = useState<Snapshot | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [now, setNow] = useState(Date.now);
  const coverage = useRef<Coverage>({ allowed: null, stale: !!account });
  const refresh = useRef<() => void>(() => {});
  const reload = useRef<(force?: boolean) => void>(() => {});
  const requested = useRef(currency);
  requested.current = currency;
  const extended = useRef(months);
  extended.current = months;
  const cashBooks = useRef(new Set<string>());
  const invalidateRead = useRef<() => void>(() => {});
  // A covered screen must also forget protected rows on revocation.
  useEffect(() => {
    const invalidate = () => {
      setData(null);
      cashBooks.current.clear();
      invalidateRead.current();
    };
    const stopIdentity = onAccountIdentityChanged(invalidate);
    const stopLimited = onLimitedAccessChanged(invalidate);
    const stopAccess = onTransactionAccessChanged((id) => {
      if (target === "all" || id === target) invalidate();
    });
    return () => {
      stopIdentity();
      stopLimited();
      stopAccess();
    };
  }, [target]);
  useLedgerRefresh(null, () => reload.current());
  useFocusEffect(
    useCallback(() => {
      let live = true,
        busy = false,
        generation = 0;
      let timer: ReturnType<typeof setTimeout>;
      const valid = () =>
        live &&
        !!active &&
        active === getActiveVaultIdSyncMaybe() &&
        account === getAccountIdSync() &&
        !isLimitedVault(active);
      const fail = () => {
        if (!live) return;
        setData(null);
        setFailed(true);
      };
      const read = async () => {
        const run = ++generation;
        if (!active || !valid()) return fail();
        try {
          const session = await captureCurrentSession();
          if (!valid() || account !== session.accountId) throw new TransactionAccessError();
          const timestamp = Date.now();
          const next = await readBusinessSummary(
            session,
            active,
            requested.current,
            timestamp,
            calendar,
            coverage.current,
            target ?? active,
            extended.current,
          );
          if (!live) return;
          if (!valid()) throw new TransactionAccessError();
          // A currency change can supersede a render while a refresh is
          // gathering authorized book IDs. Keep the sync pass running.
          if (run !== generation) return next;
          cashBooks.current = new Set(
            next.books.filter((b) => b.canAccessTransactions).map((b) => b.id),
          );
          setNow(timestamp);
          setData(next);
          setFailed(false);
          return next;
        } catch {
          if (run === generation) fail();
        }
      };
      const synchronize = async () => {
        if (busy || !valid() || !active) return;
        busy = true;
        setRefreshing(true);
        try {
          const session = await captureCurrentSession();
          if (!session.jwt || !session.accountId || account !== session.accountId || !valid())
            return;
          const listing = await listVaults(session);
          if (!valid()) return;
          const allowed = new Set(
            listing
              .filter(
                (v) =>
                  v.archived_at_ms == null &&
                  parseVaultRole(v.role) &&
                  !restrictedVisibility(v.visibility),
              )
              .map((v) => v.vault_id),
          );
          coverage.current = { allowed, stale: true };
          const local = await read();
          if (!local || !valid()) return;
          const stale = await refreshBooks(
            session,
            active,
            local.books.map((b) => b.id),
            new Set(local.books.filter((b) => b.canAccessTransactions).map((b) => b.id)),
            allowed,
            valid,
          );
          if (valid()) coverage.current = { allowed, stale };
        } catch (error) {
          if (!live) return;
          if (error instanceof ApiError && (error.status === 401 || error.status === 403))
            coverage.current = { allowed: new Set(), stale: true };
          else coverage.current = { ...coverage.current, stale: true };
        } finally {
          busy = false;
          if (live) {
            setRefreshing(false);
            void read();
          }
        }
      };
      const tick = () => {
        clearTimeout(timer);
        const time = Date.now();
        timer = setTimeout(tick, shiftLocalDay(time, 1) - time + 100);
        void read();
      };
      const resume = () => {
        tick();
        if (account) void synchronize();
      };
      invalidateRead.current = () => {
        ++generation;
        // Revoking several grants in one listing needs a single new read.
        if (!busy) void read();
      };
      reload.current = (force) => {
        if (force || !busy) void read();
      };
      refresh.current = () => {
        if (!valid()) fail();
        else void synchronize();
      };
      const stopTransactions = subscribeTransactions((id, change) => {
        if (busy || !valid() || (target !== "all" && id !== target)) return;
        if (change === "refresh") {
          if (coverage.current.allowed?.has(id) && AppState.currentState === "active")
            void syncTransactions(id, cashBooks.current.has(id)).catch(() => {});
        } else {
          if (change === "failed") coverage.current = { ...coverage.current, stale: true };
          void read();
        }
      });
      const app = AppState.addEventListener("change", (state) => {
        if (state === "active") resume();
      });
      resume();
      return () => {
        live = false;
        generation++;
        invalidateRead.current = reload.current = refresh.current = () => {};
        clearTimeout(timer);
        stopTransactions();
        app.remove();
      };
    }, [active, account, calendar, target]),
  );
  useFocusEffect(
    useCallback(() => {
      if (data && (data.currency !== currency || (months && !data.months))) reload.current(true);
    }, [currency, data?.currency, months, data?.months]),
  );
  const visible =
    current() &&
    data?.scope === target &&
    (!months || data.months) &&
    !data.books.some((b) => isLimitedVault(b.id))
      ? data
      : null;
  return {
    data: visible,
    active,
    now,
    calendar,
    failed: failed || !current(),
    refreshing,
    refresh: () => refresh.current(),
  };
}
