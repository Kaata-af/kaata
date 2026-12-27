import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { captureCurrentSession, type SessionSnapshot } from "./auth";
import {
  readBusinessSummary,
  readBusinessSummaryAccess,
  type Coverage,
} from "./business-summary-data";
import { useCalendar } from "./calendar";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  isLimitedVault,
  onAccountIdentityChanged,
  onLimitedAccessChanged,
} from "./db-tx";
import { onInventoryAccessChanged } from "./inventory-access";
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
type Request = { currency: string; months: boolean };

function covers(snapshot: Request, request: Request) {
  return snapshot.currency === request.currency && (!request.months || snapshot.months);
}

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

export function useBusinessSummary(
  currency: string,
  book?: string,
  months = false,
  { enabled = true, watchChoices = true }: { enabled?: boolean; watchChoices?: boolean } = {},
) {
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
  const snapshot = useRef<Snapshot | null>(null);
  const publish = useCallback((next: Snapshot | null) => {
    snapshot.current = next;
    setData(next);
  }, []);
  // stale: a refresh really didn't work. While the first one runs nothing is said, or
  // the line would stand there for a moment on every opening and move the page.
  const coverage = useRef<Coverage>({ allowed: null, stale: false });
  const refresh = useRef<() => void>(() => {});
  const reload = useRef<() => void>(() => {});
  const changeRequest = useRef<() => void>(() => {});
  const requested = useRef<Request>({ currency, months });
  requested.current = { currency, months };
  const invalidateRead = useRef<() => void>(() => {});
  const mounted = useRef(false);
  // A covered screen must also forget protected rows on revocation.
  useEffect(() => {
    mounted.current = true;
    const invalidate = () => {
      publish(null);
      invalidateRead.current();
    };
    const stopIdentity = onAccountIdentityChanged(invalidate);
    const stopLimited = onLimitedAccessChanged(invalidate);
    const onAccessChanged = (id: string, confirmed = false) => {
      if (target !== "all" && id !== target && id !== active) return;
      // The first answer after a start may only confirm what is shown.
      if (confirmed) reload.current();
      else invalidate();
    };
    const stopAccess = onTransactionAccessChanged(onAccessChanged);
    const stopInventory = onInventoryAccessChanged(onAccessChanged);
    return () => {
      mounted.current = false;
      stopIdentity();
      stopLimited();
      stopAccess();
      stopInventory();
    };
  }, [active, publish, target]);
  // The standalone picker displays other Kaata names even in a single-book report.
  useLedgerRefresh(
    watchChoices || target === "all" ? null : target,
    () => reload.current(),
    enabled,
  );
  useFocusEffect(
    useCallback(() => {
      if (!enabled) return;
      setRefreshing(false);
      let live = true;
      let busy = false;
      let generation = 0;
      let reading = false;
      let queued = false;
      let lastRequest: Request | undefined;
      let timer: ReturnType<typeof setTimeout>;
      const valid = () =>
        live &&
        !!active &&
        active === getActiveVaultIdSyncMaybe() &&
        account === getAccountIdSync() &&
        !isLimitedVault(active);
      const fail = () => {
        if (!live) return;
        publish(null);
        setFailed(true);
      };
      const read = () => {
        queued = true;
        if (reading) return;
        reading = true;
        void (async () => {
          while (live && queued) {
            queued = false;
            if (!active || !valid()) {
              fail();
              break;
            }
            const run = generation;
            const request = requested.current;
            lastRequest = request;
            const isLatest = () => run === generation && covers(request, requested.current);
            try {
              const session = await captureCurrentSession();
              if (!valid() || account !== session.accountId) throw new TransactionAccessError();
              if (!isLatest()) continue;
              const timestamp = Date.now();
              const next = await readBusinessSummary(
                session,
                active,
                request.currency,
                timestamp,
                calendar,
                coverage.current,
                target ?? active,
                request.months,
              );
              if (!valid()) throw new TransactionAccessError();
              if (!isLatest()) continue;
              setNow(timestamp);
              publish(next);
              setFailed(false);
            } catch {
              if (isLatest()) fail();
            }
          }
          reading = false;
        })();
      };
      const synchronize = async (manual = false) => {
        if (!active || !target || !valid()) return fail();
        if (!account) {
          read();
          return;
        }
        if (manual) setRefreshing(true);
        if (busy) return;
        busy = true;
        let needsRead = manual;
        try {
          const session = await captureCurrentSession();
          if (!session.jwt || !session.accountId || account !== session.accountId || !valid()) {
            // Signed out here: nothing new can arrive until the sign-in.
            if (valid() && account === session.accountId && !coverage.current.stale) {
              coverage.current = { ...coverage.current, stale: true };
              needsRead = true;
            }
            return;
          }
          needsRead = true;
          const before = generation;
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
          // The sync workers may drop unregistered books. Publish that result
          // only if this Dashboard still owns the refresh when it finishes.
          coverage.current = { allowed: new Set(allowed), stale: coverage.current.stale };
          const local = await readBusinessSummaryAccess(session, active, allowed, target);
          if (!valid()) return;
          const permitted = new Set(local.choices.map((b) => b.id));
          if (snapshot.current?.choices.some((b) => !permitted.has(b.id))) {
            publish(null);
            generation++;
          }
          // Replace redacted data promptly when a listing changes access.
          if (generation !== before) read();
          const stale = await refreshBooks(
            session,
            active,
            local.books.map((b) => b.id),
            new Set(local.books.filter((b) => b.caps.canAccessTransactions).map((b) => b.id)),
            allowed,
            valid,
          );
          if (valid()) coverage.current = { allowed, stale };
        } catch (error) {
          if (!live) return;
          if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
            coverage.current = { allowed: new Set(), stale: true };
            publish(null);
            generation++;
          } else {
            coverage.current = { ...coverage.current, stale: true };
            if (error instanceof TransactionAccessError) {
              publish(null);
              generation++;
            }
          }
        } finally {
          busy = false;
          if (live) {
            setRefreshing(false);
            if (needsRead) read();
          }
        }
      };
      const tick = () => {
        clearTimeout(timer);
        const time = Date.now();
        timer = setTimeout(tick, shiftLocalDay(time, 1) - time + 100);
        read();
      };
      const resume = () => {
        tick();
        if (account) void synchronize();
      };
      invalidateRead.current = () => {
        ++generation;
        // Revoking several grants in one listing needs a single new read.
        if (!busy) read();
      };
      reload.current = () => {
        if (!busy) read();
      };
      changeRequest.current = () => {
        if (!lastRequest || !covers(lastRequest, requested.current)) read();
      };
      refresh.current = () => void synchronize(true);
      const stopTransactions = subscribeTransactions((id, change) => {
        if (busy || !valid() || AppState.currentState !== "active") return;
        if (target !== "all" && id !== target) return;
        if (change === "refresh") {
          if (coverage.current.allowed?.has(id)) {
            const cash = snapshot.current?.books.some(
              (b) => b.id === id && b.canAccessTransactions,
            );
            void syncTransactions(id, cash).catch(() => {});
          }
        } else {
          if (change === "failed") coverage.current = { ...coverage.current, stale: true };
          read();
        }
      });
      const app = AppState.addEventListener("change", (state) => {
        if (state === "active") resume();
      });
      resume();
      return () => {
        live = false;
        generation++;
        // The hidden dashboard isn't listening to ledger changes. Its next
        // frame must wait for a fresh count even when the vault is unchanged.
        if (mounted.current) publish(null);
        invalidateRead.current =
          reload.current =
          refresh.current =
          changeRequest.current =
            () => {};
        clearTimeout(timer);
        stopTransactions();
        app.remove();
      };
    }, [active, account, calendar, enabled, publish, target]),
  );
  useFocusEffect(
    useCallback(() => {
      if (enabled) changeRequest.current();
    }, [currency, enabled, months]),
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
