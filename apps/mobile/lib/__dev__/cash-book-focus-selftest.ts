// Exercise both hooks without a device, database, timers or network traffic.
import assert from "node:assert/strict";
import { compileUI, deferred, jsx, settleUI, uiHooks } from "./ui-fixture";

async function checkFocus(cash: boolean) {
  const hooks = uiHooks();
  const requests: ReturnType<typeof deferred<void>>[] = [];
  let retryActiveFailure = false;
  const vault = "shop";
  let focused = true;
  let allowed = true;
  let reads = 0;
  let holdRead: Promise<void> | undefined;
  let readError = false;
  let network: { isConnected?: boolean; isInternetReachable?: boolean } = {
    isConnected: true,
    isInternetReachable: true,
  };
  let ledgerStatus = "updated";
  let date = "2026-01-01";
  let notify: (id: string, change: string) => void;
  // The page and the rows kept for the next page both listen.
  const access = new Set<(id: string, confirmed?: boolean) => void>();
  const invalidate = (id: string, confirmed?: boolean) =>
    [...access].forEach((listener) => listener(id, confirmed));
  let foreground: (state: string) => void;
  let ledgerChanged: () => void;
  class TransactionAccessError extends Error {}
  const noSubscription = () => () => {};
  async function read() {
    const version = ++reads;
    if (!allowed) throw new TransactionAccessError();
    if (readError) throw new Error("Local database read failed");
    await holdRead;
    return { version, rows: [version], canAccessTransactions: true };
  }
  const screen = compileUI(
    cash ? "../cash-book" : "../transactions",
    {
      react: hooks.react,
      "expo-router": {
        useFocusEffect: (run: () => () => void) =>
          hooks.react.useEffect(() => (focused ? run() : undefined), [focused, run]),
      },
      "react-native": {
        AppState: {
          currentState: "active",
          addEventListener: (_: string, listener: typeof foreground) => {
            foreground = listener;
            return { remove() {} };
          },
        },
      },
      "./auth": { captureCurrentSession: async () => ({ accountId: "owner", jwt: "token" }) },
      "./pro": { usePro: () => ({ active: true }) },
      "./db-tx": {
        getAccountIdSync: () => "owner",
        getActiveVaultIdSyncMaybe: () => vault,
        isLimitedVault: () => false,
        onAccountIdentityChanged: noSubscription,
        onLimitedAccessChanged: noSubscription,
      },
      "./ledger-events": {
        useLedgerRefresh: (_: string, listener: typeof ledgerChanged) => {
          ledgerChanged = listener;
        },
      },
      "./inventory-access": { onInventoryAccessChanged: noSubscription },
      "./bill-replacement": { listBillReplacementNotes: async () => ({ ok: true, value: [] }) },
      "./deletion-undo": {},
      "./transaction-model": require("../transaction-model"),
      "./sync/scheduler": { syncActiveVaultNow: async () => ledgerStatus },
      "./use-book-sync-status": compileUI("../use-book-sync-status", {
        react: hooks.react,
        "expo-network": { useNetworkState: () => network },
        "react-native": { AppState: { currentState: "active" } },
      }),
      "./cash-book-store": { readCashBook: read },
      "./transaction-store": { readTransactions: read, TransactionAccessError },
      "./transaction-access": {
        onTransactionAccessChanged: (listener: typeof invalidate) => {
          access.add(listener);
          return () => access.delete(listener);
        },
      },
      "./transaction-sync": {
        subscribeTransactions: (listener: typeof notify) => {
          notify = listener;
          return () => {};
        },
        syncTransactions: (
          _: string,
          _cash: boolean,
          _inventory: boolean,
          options?: { retryActiveFailure?: boolean },
        ) => {
          retryActiveFailure = options?.retryActiveFailure === true;
          const request = deferred<void>();
          requests.push(request);
          return request.promise;
        },
      },
    },
    { setInterval() {}, clearInterval() {} },
  );
  const render = () =>
    hooks.render(() =>
      jsx("probe", cash ? screen.useCashBook("AFN", date) : screen.useTransactions()),
    ).props;
  const version = () => (cash ? render().data?.version : render().rows[0]);
  try {
    render();
    await settleUI();
    assert.equal(version(), 1, "Local data is readable before the first network response");
    assert.equal(render().refreshing, false, "Opening a page is not a pull gesture");
    const pull = render().refresh();
    await settleUI();
    assert.equal(render().refreshing, true);
    focused = false;
    render();
    focused = true;
    assert.equal(render().refreshing, false, "A prior pull cannot hold the spinner on return");
    await settleUI();
    assert.equal(version(), 2);
    assert.equal(requests.length, 3);
    requests[2].resolve();
    await settleUI();
    const resumed = version();
    requests[0].reject(new Error("Late failure"));
    requests[1].reject(new Error("Stale pull"));
    await pull;
    await settleUI();
    assert.equal(render().syncFailed, false, "Old failures must not override the resumed sync");
    assert.equal(version(), resumed, "Returning requests must not trigger more local reads");

    notify!(vault, "refresh");
    foreground!("active");
    await settleUI();
    assert.equal(render().refreshing, false, "Live hints and foreground sync stay quiet");
    const manual = render().refresh();
    await settleUI();
    for (const request of requests.slice(3, -1)) request.resolve();
    await settleUI();
    assert.equal(render().refreshing, true, "Older completions cannot stop a new pull");
    requests[requests.length - 1].resolve();
    await manual;
    assert.equal(render().refreshing, false);

    // A request can reject before Expo's connectivity listener updates.
    notify!(vault, "failed");
    assert.equal(render().syncWarning, true, "An online failure remains visible");
    network = { isConnected: false, isInternetReachable: false };
    assert.equal(render().syncWarning, false, "Disconnecting immediately hides a sync warning");
    assert.equal(render().syncFailed, true, "Financial freshness remains unverified");
    const offlinePull = render().refresh();
    await settleUI();
    requests.at(-1)!.reject(new Error("No connection"));
    await offlinePull;
    assert.equal(render().syncWarning, false, "An offline pull is not an error banner");
    assert.ok(version(), "Local data still reloads without internet");

    network = { isConnected: true, isInternetReachable: true };
    const beforeReconnect = requests.length;
    assert.equal(render().syncWarning, false, "Old offline errors do not flash on reconnect");
    await settleUI();
    assert.equal(requests.length, beforeReconnect + 1, "Returning online retries the focused book");
    assert.equal(retryActiveFailure, true, "Reconnect must retry a joined stale request's failure");
    requests.at(-1)!.reject(new Error("Server failure"));
    await settleUI();
    assert.equal(render().syncWarning, true, "A new failure while connected is visible");

    // Connected Wi-Fi without internet is offline too; so is a positive
    // offline result from the ledger scheduler, even before a network update.
    network = { isConnected: true, isInternetReachable: false };
    assert.equal(render().syncWarning, false);
    network = {};
    assert.equal(render().syncWarning, false);
    await settleUI();
    requests.at(-1)!.resolve();
    await settleUI();
    assert.equal(render().syncFailed, false);
    if (cash) {
      ledgerStatus = "offline";
      const schedulerOffline = render().refresh();
      await settleUI();
      requests.at(-1)!.resolve();
      await schedulerOffline;
      assert.equal(render().syncFailed, true, "An incomplete ledger cannot certify cash totals");
      assert.equal(render().syncWarning, false, "Scheduler's offline result isn't a failure banner");
      ledgerStatus = "updated";
    }

    network = { isConnected: false };
    render();
    readError = true;
    notify!(vault, "data");
    await settleUI();
    assert.equal(render().loadingError, true, "Local database failures remain visible offline");
    readError = false;
    notify!(vault, "data");
    await settleUI();
    assert.ok(version());
    network = { isConnected: true, isInternetReachable: true };
    render();
    await settleUI();
    requests.at(-1)!.resolve();
    await settleUI();

    if (cash) {
      const before = reads;
      const slow = deferred<void>();
      holdRead = slow.promise;
      ledgerChanged!();
      await settleUI();
      for (let i = 0; i < 10; i++) notify!(vault, "data");
      await settleUI();
      assert.equal(reads, before + 1, "A burst does not queue ten more database reads");
      const trailing = deferred<void>();
      holdRead = trailing.promise;
      slow.resolve();
      await settleUI();
      assert.equal(version(), before + 1, "Hints cannot starve the first local snapshot");
      assert.equal(reads, before + 2);
      date = "2026-01-02";
      holdRead = undefined;
      assert.equal(version(), undefined, "Yesterday's data cannot appear on a new day");
      const kept = render();
      assert.equal(kept.data, null, "Nothing is written from the day before");
      assert.equal(kept.shown?.version, before + 1, "The page keeps what it shows until then");
      await assert.rejects(kept.recordExchange({}), TransactionAccessError);
      await settleUI();
      assert.equal(render().shown, render().data);
      trailing.resolve();
      await settleUI();
      assert.equal(version(), before + 3, "An old read cannot overwrite today's data");
    }

    const inUse = version();
    invalidate(vault, true);
    assert.equal(version(), inUse, "The first answer after a start keeps an open form");
    await settleUI();
    assert.equal(version(), inUse + 1, "It still brings the current rights");

    const stale = deferred<void>();
    holdRead = stale.promise;
    notify!(vault, "data");
    await settleUI();
    focused = false;
    render();
    allowed = false;
    invalidate(vault);
    focused = true;
    assert.equal(version(), undefined, "Revocation while covered clears the first frame back");
    if (cash) assert.equal(render().shown, null, "Nor does the kept day show it");
    await settleUI();
    stale.resolve();
    await settleUI();
    assert.equal(render().unavailable, true);
    assert.equal(version(), undefined, "A pre-revocation read cannot restore private data");
  } finally {
    hooks.unmount();
    requests.forEach((request) => request.resolve());
    await settleUI();
    assert.equal(hooks.lateWrites, 0);
  }
}

void checkFocus(true)
  .then(() => checkFocus(false))
  .then(() => {
    console.log("Cash book and transaction focus checks passed.");
  });
