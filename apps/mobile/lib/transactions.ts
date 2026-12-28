import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { captureCurrentSession } from "./auth";
import { listBillReplacementNotes, type BillReplacementNote } from "./bill-replacement";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  isLimitedVault,
  isSessionEnded,
  onAccountIdentityChanged,
  onLimitedAccessChanged,
} from "./db-tx";
import { begin, type DeletionUndoToken } from "./deletion-undo";
import { useLedgerRefresh } from "./ledger-events";
import { onInventoryAccessChanged } from "./inventory-access";
import { usePro } from "./pro";
import type { Commission } from "./profit-data";
import type { MediaDraft } from "./tally-media";
import { onTransactionAccessChanged } from "./transaction-access";
import {
  needsReview,
  TransactionChangedError,
  type BookTransaction,
  type TransactionInput,
} from "./transaction-model";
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
const noNotes: readonly BillReplacementNote[] = [];
type Snapshot = Awaited<ReturnType<typeof readTransactions>> & {
  onlineAccount: boolean;
  billNotes: readonly BillReplacementNote[];
};

// The rows that were read last, for the first frame of the next page: a bill that
// is opened from the bill book stands there at once, with its buttons. Every page
// reads them again. Nothing is kept across a change of account, role or grant.
let kept: { key: string; snapshot: Snapshot; stop: () => void } | null = null;
const receivers = new Set<(key: string, snapshot: Snapshot) => void>();
const bookKey = (vault: string, account: string | null) => JSON.stringify([vault, account]);

function forget() {
  const old = kept;
  kept = null;
  old?.stop();
}

function keep(vault: string, account: string | null, snapshot: Snapshot) {
  const key = bookKey(vault, account);
  if (kept?.key === key) {
    kept.snapshot = snapshot;
    return;
  }
  forget();
  const stops = [
    onAccountIdentityChanged(forget),
    onLimitedAccessChanged(forget),
    onTransactionAccessChanged((id, confirmed) => {
      if (id === vault && !confirmed) forget();
    }),
  ];
  kept = { key, snapshot, stop: () => stops.forEach((stop) => stop()) };
}

/** Income, expense, sale and purchase without goods can be brought back for a
 *  moment. Known before the question, so the question can say it. */
export function canUndoTransaction(row: BookTransaction): boolean {
  return (
    !row.deleted &&
    !row.bill &&
    !row.posting &&
    !row.stock?.length &&
    !needsReview(row) &&
    (row.status === "saved" || row.revision === 0)
  );
}

export type TransactionUndo = { token: DeletionUndoToken; until: number };

/** What is on its way to the server has its answer, or nobody waits any longer. */
async function answered(vault: string, wait = 6000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    syncTransactions(vault).catch(() => {}),
    new Promise<void>((done) => {
      timer = setTimeout(done, wait);
    }),
  ]);
  clearTimeout(timer);
}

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
  const enabled = !includeInventory || !!gold.account || isSessionEnded();
  const inventoryGold = includeInventory && gold.active;
  // Never carry an open form across a change of account or active Kaata.
  const [scope] = useState(() => ({
    vault: getActiveVaultIdSyncMaybe(),
    account: getAccountIdSync(),
  }));
  const { vault, account } = scope;
  const [snapshot, setSnapshot] = useState<Snapshot | null>(() =>
    !includeInventory &&
    vault &&
    !isLimitedVault(vault) &&
    kept?.key === bookKey(vault, account) &&
    kept.snapshot.canAccessTransactions
      ? kept.snapshot
      : null,
  );
  const [fresh, setFresh] = useState(false);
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
      // Which bills were recorded again while the old one still counts.
      const notes =
        !includeInventory && result.canAccessTransactions
          ? await listBillReplacementNotes(session, vault)
          : null;
      if (run !== generation.current || !focused.current) return;
      if (!current()) throw new TransactionAccessError();
      const next: Snapshot = {
        ...result,
        onlineAccount: !!session.jwt && !!session.accountId,
        billNotes: notes?.ok ? notes.value : noNotes,
      };
      if (!includeInventory) keep(vault, account, next);
      setSnapshot(next);
      setFresh(true);
      setLoadingError(false);
      setUnavailable(false);
    } catch (error) {
      if (run !== generation.current || !focused.current) return;
      if (!includeInventory) forget();
      setSnapshot(null);
      setUnavailable(error instanceof TransactionAccessError);
      setLoadingError(!(error instanceof TransactionAccessError));
    }
  }, [vault, account, current, includeInventory, inventoryGold]);

  // The pages under this one get the same rows, so what was deleted here is not
  // seen again for a moment on the way back.
  useEffect(() => {
    if (includeInventory || !vault) return;
    const own = bookKey(vault, account);
    const receive = (key: string, next: Snapshot) => {
      if (key === own && !focused.current && current()) setSnapshot((old) => (old ? next : old));
    };
    receivers.add(receive);
    return () => {
      receivers.delete(receive);
    };
  }, [vault, account, current, includeInventory]);
  const reload = useCallback(async () => {
    await load();
    if (kept) for (const receive of receivers) receive(kept.key, kept.snapshot);
  }, [load]);
  // Asked right after deleting. The rows of this page may still be on their way.
  const stillCounts = useCallback(
    async (id: string): Promise<boolean> => {
      if (!vault || !current()) return false;
      const { rows } = await readTransactions(await captureCurrentSession(), vault);
      // A plain pending deletion has a revision but no separate server copy.
      return rows.some(
        (row) =>
          row.id === id &&
          (row.server
            ? !row.server.deleted
            : row.revision > 0 && (row.status === "pending" || !row.deleted)),
      );
    },
    [vault, current],
  );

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
      if (!includeInventory) forget();
      setSnapshot(null);
      if (focused.current) void load();
    }, [load, includeInventory]),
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
      // It was asked for on this page, which another one may cover by now.
      covered = false,
    ) => {
      const session = await captureCurrentSession();
      if (!vault || !current() || !(covered || focused.current)) throw new TransactionAccessError();
      const id = await writeTransaction(session, vault, edit, original, attachments);
      // Successful local commit is final for this form. Network failure must
      // never turn a retry of sync into another sale.
      notifyTransactions(vault);
      // A new bill opens its receipt immediately, including when offline.
      if (typeof edit !== "string" && edit.bill && focused.current) await load();
      if (original?.bill && typeof edit === "string" && focused.current) await reload();
      const run = syncRun.current;
      if (session.jwt)
        void syncTransactions(vault)
          .then(() => {
            if (focused.current && run === syncRun.current && current()) setSyncFailed(false);
          })
          .catch(() => {});
      return id;
    },
    [current, vault, load, reload, setSyncFailed],
  );
  const removeWithUndo = useCallback(
    async (original: BookTransaction): Promise<TransactionUndo | null> => {
      if (!vault || !current() || !focused.current) throw new TransactionAccessError();
      let waited = false;
      if (canUndoTransaction(original)) {
        const target = { kind: "transaction", id: original.id, expected: original } as const;
        let result = await begin(target);
        if (!result.ok && result.reason === "pending") {
          // On its way to the server at this moment. After that it has a way back.
          await answered(vault);
          if (!current()) throw new TransactionAccessError();
          waited = true;
          result = await begin(target);
        }
        if (result.ok) return { token: result.token, until: result.undoUntil };
        if (result.reason === "changed" || result.reason === "missing")
          throw new TransactionChangedError();
        if (result.reason === "role") throw new TransactionAccessError();
        // Still without an answer: then it is deleted as before, for good.
        if (result.reason !== "pending") throw new Error("Transaction was not deleted");
      }
      await change("delete", original, undefined, waited);
      return null;
    },
    [vault, current, change],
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
    /** Bills that were recorded again while the old one still counts. */
    billNotes: data?.billNotes ?? noNotes,
    canReadInventory: !!data?.canReadInventory,
    canAccessTransactions: !!data?.canAccessTransactions,
    canUseInventory: gold.active && !!data?.canUseInventory,
    canManageInventory: gold.active && !!data?.canManageInventory,
    inventoryRoleCanUse: data?.inventoryRoleCanUse,
    inventoryRoleCanManage: data?.inventoryRoleCanManage,
    transactionStockMilli: data?.transactionStockMilli,
    ready: !!data,
    /** False while the rows are still the ones the page before had read. */
    fresh,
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
    /** Reads again, also for the pages under this one. */
    reload,
    /** Whether a bill that was just deleted still counts: its deletion waits for the
     *  server, or was not accepted. */
    stillCounts,
    save: useCallback(
      (input: TransactionInput, original?: BookTransaction, attachments?: MediaDraft[]) =>
        change(input, original, attachments),
      [change],
    ),
    remove: useCallback((original: BookTransaction) => change("delete", original), [change]),
    /** The way back while there is one, or null: then it is gone for good. */
    removeWithUndo,
    /** Also when another page came in front: what never counted must not stay. */
    discard: useCallback(
      (original: BookTransaction) => change("discard", original, undefined, true),
      [change],
    ),
  };
}
