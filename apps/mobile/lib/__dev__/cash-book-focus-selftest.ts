// Exercise both hooks without a device, database, timers or network traffic.
import assert from "node:assert/strict";
import { compileUI, deferred, jsx, settleUI, uiHooks } from "./ui-fixture";

async function checkFocus(cash: boolean) {
  const hooks = uiHooks();
  const requests: ReturnType<typeof deferred<void>>[] = [];
  const vault = "shop";
  let focused = true;
  let allowed = true;
  let reads = 0;
  let holdRead: Promise<void> | undefined;
  let date = "2026-01-01";
  let notify: (id: string, change: string) => void;
  let invalidate: (id: string) => void;
  let foreground: (state: string) => void;
  let ledgerChanged: () => void;
  class TransactionAccessError extends Error {}
  const noSubscription = () => () => {};
  async function read() {
    const version = ++reads;
    if (!allowed) throw new TransactionAccessError();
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
      "./sync/scheduler": { syncActiveVaultNow: async () => "updated" },
      "./cash-book-store": { readCashBook: read },
      "./transaction-store": { readTransactions: read, TransactionAccessError },
      "./transaction-access": {
        onTransactionAccessChanged: (listener: typeof invalidate) => {
          invalidate = listener;
          return () => {};
        },
      },
      "./transaction-sync": {
        subscribeTransactions: (listener: typeof notify) => {
          notify = listener;
          return () => {};
        },
        syncTransactions: () => {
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
      await settleUI();
      trailing.resolve();
      await settleUI();
      assert.equal(version(), before + 3, "An old read cannot overwrite today's data");
    }

    const stale = deferred<void>();
    holdRead = stale.promise;
    notify!(vault, "data");
    await settleUI();
    focused = false;
    render();
    allowed = false;
    invalidate!(vault);
    focused = true;
    assert.equal(version(), undefined, "Revocation while covered clears the first frame back");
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
