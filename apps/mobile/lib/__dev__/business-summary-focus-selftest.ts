import assert from "node:assert/strict";
import type { readBusinessSummary } from "../business-summary-data";
import * as inventoryAccess from "../inventory-access";
import * as syncErrors from "../sync/errors";
import { shiftLocalDay } from "../tally-date-filter";
import * as transactionAccess from "../transaction-access";
import { parseVaultRole } from "../vault-roles";
import { compileUI, deferred, jsx, settleUI, uiHooks } from "./ui-fixture";

type Snapshot = Awaited<ReturnType<typeof readBusinessSummary>>;
type View = ReturnType<typeof import("../use-business-summary").useBusinessSummary>;
type Deferred<T> = ReturnType<typeof deferred<T>>;

async function checkFocus() {
  const hooks = uiHooks();
  const vault = "shop";
  const name = "Fixture Kaata";
  let jwt = "token";
  const session = { accountId: "owner", jwt: "token", bindingVersion: 1 };
  const listing = [{ vault_id: vault, role: "owner" }];
  const listings: Deferred<typeof listing>[] = [];
  const syncs: Deferred<void>[] = [];
  const accessReads: string[] = [];
  const reports: Snapshot[] = [];
  const reportHolds: Deferred<void>[] = [];
  const foreground = new Set<(state: string) => void>();
  const transactions = new Set<(id: string, change: "data") => void>();
  let ledgerChanged: () => void = () => {};
  let nextHold: Deferred<void> | undefined;
  let currency = "AFN";
  let months = false;
  let enabled = false;
  let synced = "updated";

  class TransactionAccessError extends Error {}
  class ApiError extends Error {}

  const screen = compileUI(
    "../use-business-summary",
    {
      react: hooks.react,
      "expo-router": {
        useFocusEffect: (run: () => void | (() => void)) => hooks.react.useEffect(run, [run]),
      },
      "react-native": {
        AppState: {
          currentState: "active",
          addEventListener: (_: string, listener: (state: string) => void) => {
            foreground.add(listener);
            return { remove: () => foreground.delete(listener) };
          },
        },
      },
      "./auth": { captureCurrentSession: async () => ({ ...session, jwt }) },
      "./business-summary-data": {
        readBusinessSummary: (async (
          _session,
          active,
          unit,
          _now,
          _calendar,
          coverage,
          scope,
          wide,
        ) => {
          const snapshot: Snapshot = {
            books: [
              {
                id: active,
                name,
                currencies: [unit],
                canAccessTransactions: true,
                receipts: [],
                balances: { collect: 0, pay: 0, pending: false },
                people: [],
                cashDays: [],
                cashReview: false,
                costs: null,
                commissions: [],
                transactions: [],
                missing: false,
              },
            ],
            choices: [{ id: active, name }],
            scope: scope ?? active,
            currency: unit,
            months: !!wide,
            incomplete: false,
            stale: coverage.stale,
          };
          reports.push(snapshot);
          const hold = nextHold;
          nextHold = undefined;
          await hold?.promise;
          return snapshot;
        }) satisfies typeof readBusinessSummary,
        readBusinessSummaryAccess: async (
          _session: unknown,
          active: string,
          allowed: ReadonlySet<string>,
          target: string,
        ) => {
          assert.equal(active, vault);
          assert.ok(allowed.has(vault));
          accessReads.push(target);
          return {
            choices: [{ id: vault, name }],
            books: [{ id: vault, name, caps: { canAccessTransactions: true } }],
          };
        },
      },
      "./calendar": { useCalendar: () => "gregorian" },
      "./db-tx": {
        getAccountIdSync: () => session.accountId,
        getActiveVaultIdSyncMaybe: () => vault,
        isLimitedVault: () => false,
        onAccountIdentityChanged: () => () => {},
        onLimitedAccessChanged: () => () => {},
      },
      "./inventory-access": inventoryAccess,
      "./ledger-events": {
        useLedgerRefresh: (_id: string, onChange: () => void) => {
          ledgerChanged = onChange;
        },
      },
      "./limited-access": { restrictedVisibility: () => false },
      "./sync/errors": syncErrors,
      "./sync/pull": { pullEvents: async () => ({ pendingApply: false }) },
      "./sync/scheduler": { syncActiveVaultNow: async () => synced },
      "./tabs/sync": { refreshSharedAccounts: async () => true },
      "./tally-date-filter": { shiftLocalDay },
      "./transaction-access": transactionAccess,
      "./transaction-store": { TransactionAccessError },
      "./transaction-sync": {
        subscribeTransactions: (listener: (id: string, change: "data") => void) => {
          transactions.add(listener);
          return () => transactions.delete(listener);
        },
        syncTransactions: (id: string, cash: boolean) => {
          assert.equal(id, vault);
          assert.equal(cash, true);
          const sync = deferred<void>();
          syncs.push(sync);
          return sync.promise;
        },
      },
      "./vault-api": {
        ApiError,
        listVaults: () => {
          const request = deferred<typeof listing>();
          listings.push(request);
          return request.promise;
        },
      },
      "./vault-roles": { parseVaultRole },
    },
    { setTimeout() {}, clearTimeout() {} },
  ) as typeof import("../use-business-summary");

  const render = () =>
    hooks.render(() =>
      jsx("probe", screen.useBusinessSummary(currency, undefined, months, { enabled })),
    ).props as View;
  const holdNextReport = () => {
    const hold = deferred<void>();
    nextHold = hold;
    reportHolds.push(hold);
    return hold;
  };

  try {
    render();
    await settleUI();
    assert.equal(reports.length, 0, "An unopened Dashboard does not read a report");
    assert.equal(listings.length, 0);

    enabled = true;
    render();
    await settleUI();
    assert.equal(listings.length, 1);
    assert.equal(reports.length, 1);
    assert.equal(render().data, reports[0], "Local data appears before the server lists Kaatas");
    assert.equal(render().refreshing, false, "Opening Dashboard does not start pull-to-refresh");
    assert.equal(
      render().data?.stale,
      false,
      "Nothing is said about old data while the first refresh still runs",
    );

    listings[0].resolve(listing);
    await settleUI();
    assert.deepEqual(accessReads, [vault]);
    assert.equal(syncs.length, 1);
    assert.equal(reports.length, 1, "Planning sync does not read a second report");
    syncs[0].resolve();
    await settleUI();
    assert.equal(reports.length, 2, "A successful sync reads one final report");
    assert.equal(render().data, reports[1]);
    assert.equal(render().data?.stale, false);

    const slow = holdNextReport();
    currency = "USD";
    months = true;
    render();
    await settleUI();
    assert.equal(reports[2]?.currency, "USD");
    currency = "EUR";
    render();
    currency = "GBP";
    render();
    await settleUI();
    assert.equal(reports.length, 3, "Filter changes wait for the in-flight report");

    const latest = holdNextReport();
    slow.resolve();
    await settleUI();
    assert.deepEqual(
      reports.map((report) => [report.currency, report.months]),
      [
        ["AFN", false],
        ["AFN", false],
        ["USD", true],
        ["GBP", true],
      ],
      "Only the latest queued filter is read",
    );
    assert.equal(render().data, null, "A superseded report cannot satisfy the new range");
    latest.resolve();
    await settleUI();
    const current = render().data;
    assert.equal(current, reports[3]);
    months = false;
    assert.equal(render().data, current, "A wider report still covers the shorter period");
    await settleUI();
    assert.equal(reports.length, 4);

    enabled = false;
    render();
    ledgerChanged();
    for (const listener of transactions) listener(vault, "data");
    for (const listener of foreground) listener("active");
    await settleUI();
    assert.equal(reports.length, 4, "Hidden Dashboard does not refresh from live updates");
    assert.equal(listings.length, 1);

    const hidden = holdNextReport();
    enabled = true;
    assert.equal(
      render().data,
      null,
      "Returning to Dashboard hides the old money until the recount",
    );
    await settleUI();
    assert.equal(reports.length, 5);
    assert.equal(listings.length, 2);
    enabled = false;
    render();
    inventoryAccess.setInventoryAccess(
      session,
      vault,
      inventoryAccess.beginInventoryCheck(),
      "hidden",
      true,
    );
    hidden.resolve();
    listings[1].resolve(listing);
    await settleUI();
    assert.equal(reports.length, 5, "Hidden permission changes discard the report without reading");
    assert.equal(accessReads.length, 1);

    enabled = true;
    assert.equal(
      render().data,
      null,
      "Access changes clear retained data before the first frame back",
    );

    // Only a refresh that really failed is mentioned, and the word stays until one works.
    synced = "offline";
    await settleUI();
    listings.at(-1)!.resolve(listing);
    await settleUI();
    syncs.at(-1)!.resolve();
    await settleUI();
    assert.equal(render().data?.stale, true, "A failed refresh is said");
    synced = "updated";
    const before = reports.length;
    const asked = listings.length;
    for (const listener of foreground) listener("active");
    await settleUI();
    assert.equal(listings.length, asked + 1);
    assert.equal(render().data?.stale, true, "The line doesn't blink while it is tried again");
    listings.at(-1)!.resolve(listing);
    await settleUI();
    syncs.at(-1)!.resolve();
    await settleUI();
    assert.ok(reports.length > before);
    assert.equal(render().data?.stale, false);
    jwt = "";
    for (const listener of foreground) listener("active");
    await settleUI();
    assert.equal(render().data?.stale, true, "Without a sign-in nothing new can arrive");
  } finally {
    hooks.unmount();
    for (const request of listings) request.resolve(listing);
    for (const request of syncs) request.resolve();
    for (const request of reportHolds) request.resolve();
    await settleUI();
    assert.equal(hooks.lateWrites, 0);
  }
}

void checkFocus().then(() => console.log("Dashboard focus checks passed."));
