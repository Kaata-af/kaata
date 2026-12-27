import { onboardingJSX, onboardingMock } from "./onboarding-fixture";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { hasGoldSignInReturn, rememberGoldSignInReturn } from "../sign-in-destination";
import { compileUI, deferred, nodes, settleUI, uiHooks } from "./ui-fixture";

const requiredKey = "onboarding_restore_account";
const skipKey = "restore_skipped_for_account_account-a";
const pendingKey = "vault_recovery_pending:account-a";
type Options = {
  noSelf?: boolean;
  missingJwt?: boolean;
  listing?: "empty" | "archived" | "offline" | "expired" | "unauthorized";
  meta?: Record<string, string>;
};

function restoreFixture(marker = "account-a", options: Options = {}) {
  const hooks = uiHooks();
  const meta = new Map<string, string>([
    ["account_id", "account-a"],
    ["account_deletion_cancelled", marker],
    ...Object.entries(options.meta ?? {}),
  ]);
  const routes: any[] = [],
    toasts: { message: string; kind: string }[] = [],
    writes: [string, string][] = [];
  const backHandlers = new Set<() => boolean>();
  const appHandlers = new Set<(state: string) => void>();
  const timers = new Map<() => void, number>();
  let offline = false;
  let recoveries = 0,
    listings = 0;
  const strictRecoveries: boolean[] = [];
  const archivedRecoveries: boolean[] = [];
  const restoreMarkers: (string | undefined)[] = [];
  let hasSelf = !options.noSelf;
  let result: any = { recovered: ["kaata-a", "kaata-b"], failed: [] };
  let gate: Promise<any> | null = null;
  let generation = 0,
    focused = true;
  const router = {
    replace: (route: string) => routes.push(route),
    dismissTo: (route: string) => routes.push(route),
    push: (route: any) => routes.push(route),
  };
  const session = () => ({
    jwt: options.missingJwt ? null : "session-" + meta.get("account_id"),
    accountId: meta.get("account_id"),
    generation,
    bindingVersion: generation,
  });
  const sameSession = (before: any) =>
    before.accountId === meta.get("account_id") &&
    (before.generation === generation || before.bindingVersion === generation);
  class RestoreSessionExpiredError extends Error {}
  class RestoreTimeoutError extends Error {}
  class SessionChangedError extends Error {}
  const Screen = compileUI("../../app/onboarding/restore", {
    "expo-network": {
      useNetworkState: () => ({ isConnected: !offline, isInternetReachable: !offline }),
    },
    // The query itself is checked against a real database below.
    "../../lib/restore-resume": {
      readRestoreResumeState: async (id: string) =>
        meta.get("account_id") === id && meta.get(requiredKey) === id
          ? (["downloading", "applying"].find((state) =>
              [...meta].some(([key, value]) => key.startsWith("vault_restore:") && value === state),
            ) ?? null)
          : null,
    },
    "react/jsx-runtime": { jsx: onboardingJSX, jsxs: onboardingJSX, Fragment: "Fragment" },
    react: hooks.react,
    "expo-router": {
      useRouter: () => router,
      useIsFocused: () => focused,
      useLocalSearchParams: () => ({}),
    },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "react-native": {
      View: "View",
      Text: "Text",
      Pressable: "Pressable",
      ScrollView: "ScrollView",
      BackHandler: {
        addEventListener: (_event: string, handler: () => boolean) => {
          backHandlers.add(handler);
          return { remove: () => backHandlers.delete(handler) };
        },
      },
      AppState: {
        addEventListener: (_event: string, handler: (state: string) => void) => {
          appHandlers.add(handler);
          return { remove: () => appHandlers.delete(handler) };
        },
      },
      ActivityIndicator: "Spinner",
      Platform: { OS: "android", select: (value: any) => value.android },
      StyleSheet: { create: (value: any) => value },
    },
    "../../components/Onboarding": onboardingMock,
    "react-native-safe-area-context": { SafeAreaView: "SafeArea" },
    "../../components/Button": { Button: "Button" },
    "../../components/ConfirmDialog": { ConfirmDialog: "Confirm" },
    "../../components/RestoreProgress": {
      RestoreProgress: "Progress",
      restoreProgressLabel: () => "normal-progress",
    },
    "../../components/Toast": {
      queuePendingToast: (message: string, kind: string) => toasts.push({ message, kind }),
    },
    "../../lib/checkin-trigger": { requestImmediateCheckIn: () => {} },
    "../../lib/colors": { colors: {} },
    "../../lib/db": {
      getLocalSelf: async () => (hasSelf ? { user_id: "local-self", name: "Shop owner" } : null),
      getAppMeta: async (key: string) => meta.get(key) ?? null,
      setAppMeta: async (key: string, value: string) => {
        writes.push([key, value]);
        meta.set(key, value);
      },
    },
    "../../lib/db-tx": { getAccountIdSync: () => meta.get("account_id") },
    "../../lib/auth": {
      SessionChangedError,
      adoptAccountPhoneToSelf: async () => {},
      captureCurrentSession: async () => session(),
      isCurrentSession: async (before: any) => sameSession(before),
      // Like the real guard, the account guard refuses a missing token.
      applyForCurrentSession: async (before: any, apply: () => Promise<any>) => {
        if (!before.jwt || !sameSession(before)) throw new SessionChangedError();
        return apply();
      },
      applyForUnchangedLocalSession: async (before: any, apply: () => Promise<any>) => {
        if (!sameSession(before)) throw new SessionChangedError();
        return apply();
      },
    },
    "../../lib/direction": {
      useIsRTL: () => false,
      rowDir: () => ({}),
      textDir: () => ({}),
      trackingSafe: () => ({}),
    },
    "../../lib/fonts": { fonts: {}, sansLineHeight: (_: number, height: number) => height },
    "../../lib/i18n": {
      t: (key: string, vars?: { count?: string }) =>
        key === "restore.toast.successVaults" ? `${key} ${vars?.count}` : key,
    },
    "../../lib/recovery": {
      recoveryPendingKey: (id: string) => `vault_recovery_pending:${id}`,
      recoverAllVaults: async ({ onProgress, requireComplete, includeArchived }: any) => {
        recoveries++;
        restoreMarkers.push(meta.get(requiredKey));
        strictRecoveries.push(requireComplete === true);
        archivedRecoveries.push(includeArchived === true);
        onProgress({ fraction: 0.5 });
        const outcome = gate ? await gate : result;
        // One restored Kaata is enough to recreate the local identity. A
        // partial restore must still be mandatory on retry or relaunch.
        if (outcome.recovered.length) hasSelf = true;
        return outcome;
      },
    },
    "../../lib/restore": { RestoreSessionExpiredError, RestoreTimeoutError },
    "../../lib/sign-in-destination": require("../sign-in-destination"),
    "../../lib/tokens": { icon: {}, radius: {}, typography: {} },
    "../../lib/vault-api": {
      listVaults: async () => {
        listings++;
        if (options.listing === "offline") throw new Error("Offline");
        if (options.listing === "expired") throw new RestoreSessionExpiredError();
        if (options.listing === "unauthorized") throw { status: 401 };
        if (options.listing === "empty") return [];
        if (options.listing === "archived") return [{ vault_id: "kaata-a", archived_at_ms: 42 }];
        return [
          { vault_id: "kaata-a", archived_at_ms: null },
          { vault_id: "kaata-b", archived_at_ms: null },
        ];
      },
    },
  }, {
    setTimeout: (work: () => void, wait: number) => {
      timers.set(work, wait);
      return work;
    },
    clearTimeout: (work: () => void) => timers.delete(work),
  }).default;
  const render = () => hooks.render(() => Screen());
  render();
  return {
    hooks,
    meta,
    routes,
    toasts,
    writes,
    backHandlers,
    appHandlers,
    timers,
    render,
    strictRecoveries,
    archivedRecoveries,
    restoreMarkers,
    get recoveries() {
      return recoveries;
    },
    get listings() {
      return listings;
    },
    gate: (value: Promise<any> | null) => {
      gate = value;
    },
    result: (value: any) => {
      result = value;
    },
    switchAccount: (id: string) => {
      meta.set("account_id", id);
      generation++;
    },
    listing: (value: Options["listing"]) => {
      options.listing = value;
    },
    network: (on: boolean) => {
      offline = !on;
      render();
    },
    runTimer: () => {
      const [work] = timers.keys();
      timers.delete(work);
      work();
    },
    focus: (value: boolean) => {
      focused = value;
      render();
    },
    flush: async () => {
      for (let i = 0; i < 8; i++) {
        await settleUI();
        render();
      }
    },
  };
}

const button = (fixture: ReturnType<typeof restoreFixture>, label: string) =>
  nodes(fixture.hooks.tree).find((node) => node.props.label === label)!;

function assertNoBypass(f: ReturnType<typeof restoreFixture>) {
  for (const label of [
    "onboardingRestore.restore.title",
    "onboardingRestore.fresh.title",
    "onboardingRestore.startFresh",
    "backups.restorePersonal",
  ]) {
    assert.equal(button(f, label), undefined, label);
  }
}

/** A first restore that waits says so calmly, and goes on by itself. */
async function waitingRestore() {
  const meta = { [requiredKey]: "account-a", "vault_restore:only": "downloading" };
  const text = (f: ReturnType<typeof restoreFixture>, key: string) =>
    nodes(f.hooks.tree).some((node) => node.type === "Text" && node.props.children === key);
  const calm = (f: ReturnType<typeof restoreFixture>, busy = false) => {
    assert.ok(text(f, "onboardingRestore.resumeTitle"));
    assert.ok(text(f, "onboardingRestore.resumeBody"));
    assert.ok(!text(f, "onboardingRestore.errorTitle"));
    assertNoBypass(f);
    const buttons = nodes(f.hooks.tree).filter((node) => node.type === "Button");
    assert.deepEqual(
      buttons.map((node) => node.props.label),
      ["onboardingRestore.tryAgain"],
      "one button only",
    );
    assert.equal(buttons[0].props.loading, busy);
  };

  for (const state of ["downloading", "applying"]) {
    const f = restoreFixture("", {
      listing: "offline",
      meta: { ...meta, "vault_restore:only": state },
    });
    f.network(false);
    await f.flush();
    calm(f);
    assert.equal(f.timers.size, 0, "nothing is tried without internet");
    const before = f.listings;
    button(f, "onboardingRestore.tryAgain").props.onPress();
    f.render();
    calm(f, true);
    await f.flush();
    calm(f);
    assert.equal(f.listings, before + 1);
    [...f.appHandlers].forEach((handler) => handler("background"));
    await f.flush();
    assert.equal(f.listings, before + 1);
    [...f.appHandlers].forEach((handler) => handler("active"));
    await f.flush();
    assert.equal(f.listings, before + 2, "opening the app again goes on");

    f.network(true);
    assert.deepEqual([...f.timers.values()], [0], "internet back: at once");
    f.runTimer();
    f.render();
    calm(f, true);
    await f.flush();
    calm(f);
    assert.deepEqual([...f.timers.values()], [30_000], "the server was away: a little later");
    f.listing(undefined);
    f.runTimer();
    const rest = deferred<any>();
    f.gate(rest.promise);
    await f.flush();
    assert.ok(button(f, "normal-progress"), "the progress follows once it moves");
    assert.equal(f.timers.size, 0);
    rest.resolve({ recovered: ["kaata-a", "kaata-b"], failed: [] });
    await f.flush();
    assert.deepEqual(f.routes, ["/"]);
    f.hooks.unmount();
    assert.equal(f.appHandlers.size, 0);
  }

  // Interrupted for the first time while this screen is open.
  for (const cut of ["incomplete", "thrown"]) {
    const f = restoreFixture("", { noSelf: true });
    const job = deferred<any>();
    f.gate(job.promise);
    await f.flush();
    f.meta.set("vault_restore:only", "downloading");
    if (cut === "thrown") job.reject(new Error("Connection lost"));
    else job.resolve({ recovered: [], failed: [{ vaultId: "kaata-a", reason: "timeout" }] });
    await f.flush();
    calm(f);
    assert.deepEqual(f.routes, []);
    assert.equal([...f.backHandlers][0](), true);
    await f.flush();
    assert.deepEqual(f.routes, ["/onboarding/auth"], "Back still works");
    f.hooks.unmount();
  }

  // The most common cut: the very first piece never arrived, so nothing on the
  // phone tells that a restore had begun.
  for (const how of ["offline", "slow"]) {
    const f = restoreFixture("", { noSelf: true });
    const job = deferred<any>();
    f.gate(job.promise);
    await f.flush();
    if (how === "offline") f.network(false);
    job.resolve({
      recovered: [],
      failed: [{ vaultId: "kaata-a", error: how === "slow" ? "restore_timeout" : "Unknown" }],
    });
    await f.flush();
    calm(f);
    f.listing("offline");
    button(f, "onboardingRestore.tryAgain").props.onPress();
    await f.flush();
    calm(f);
    f.listing(undefined);
    f.gate(null);
    f.network(true);
    f.runTimer();
    await f.flush();
    assert.deepEqual(f.routes, ["/"], "and it goes on by itself");
    f.hooks.unmount();
  }
  // Internet can't help a kaata the server refuses. That stays an error.
  const refused = restoreFixture("", { noSelf: true });
  const answer = deferred<any>();
  refused.gate(answer.promise);
  await refused.flush();
  answer.resolve({
    recovered: [],
    failed: [{ vaultId: "kaata-a", error: "restore_fetch_failed:403" }],
  });
  await refused.flush();
  assert.ok(text(refused, "onboardingRestore.errorTitle"));
  assert.ok(button(refused, "onboardingRestore.tryAgain"));
  assert.equal(refused.timers.size, 0);
  refused.hooks.unmount();
  // Nor is anything promised before a kaata was found.
  const nothing = restoreFixture("", { noSelf: true, listing: "offline" });
  nothing.network(false);
  await nothing.flush();
  assert.ok(text(nothing, "onboardingRestore.errorTitle"));
  nothing.hooks.unmount();

  // Internet alone can't help an expired sign-in, and another account's
  // unfinished kaata says nothing about this one.
  const expired = restoreFixture("", { listing: "expired", meta });
  await expired.flush();
  assert.ok(text(expired, "onboardingRestore.errorTitle"));
  assert.ok(button(expired, "onboardingRestore.signInAgain"));
  assert.equal(expired.timers.size, 0);
  expired.hooks.unmount();
  const others = restoreFixture("", {
    listing: "offline",
    meta: { ...meta, [requiredKey]: "account-b" },
  });
  await others.flush();
  assert.ok(text(others, "onboardingRestore.errorTitle"));
  assert.ok(button(others, "onboardingRestore.startFresh"));
  assert.equal(others.timers.size, 0);
  others.hooks.unmount();
  const switched = restoreFixture("", { listing: "offline", meta });
  await switched.flush();
  calm(switched);
  switched.switchAccount("account-b");
  switched.listing(undefined);
  button(switched, "onboardingRestore.tryAgain").props.onPress();
  await switched.flush();
  assert.ok(button(switched, "onboardingRestore.fresh.title"), "a new account gets its own choice");
  switched.hooks.unmount();
}

async function freshRestore() {
  const fresh = restoreFixture("", {
    noSelf: true,
    meta: { [skipKey]: "1", [pendingKey]: "kaata-b" },
  });
  const first = deferred<any>();
  fresh.gate(first.promise);
  await fresh.flush();
  assert.deepEqual(fresh.strictRecoveries, [true]);
  assert.deepEqual(fresh.archivedRecoveries, [false]);
  assert.deepEqual(
    fresh.restoreMarkers,
    ["account-a"],
    "journal before the first Kaata is restored",
  );
  assertNoBypass(fresh);
  assert.ok(button(fresh, "normal-progress"));
  assert.deepEqual(fresh.routes, []);
  first.resolve({ recovered: ["kaata-a"], failed: [{ vaultId: "kaata-b", reason: "timeout" }] });
  await fresh.flush();
  assertNoBypass(fresh);
  assert.deepEqual(fresh.routes, []);
  assert.deepEqual(fresh.toasts, []);
  assert.notEqual(fresh.meta.get("onboarding_step"), "done");
  assert.equal(fresh.meta.get(requiredKey), "account-a");

  fresh.gate(null);
  button(fresh, "onboardingRestore.tryAgain").props.onPress();
  await fresh.flush();
  assert.deepEqual(
    fresh.strictRecoveries,
    [true, true],
    "a newly restored self cannot bypass retry",
  );
  assert.deepEqual(fresh.routes, ["/"]);
  assert.equal(fresh.meta.get("onboarding_step"), "done");
  for (const key of [requiredKey, skipKey, pendingKey]) assert.equal(fresh.meta.get(key), "", key);
  fresh.hooks.unmount();

  const resumed = restoreFixture("", { meta: { [requiredKey]: "account-a" } });
  await resumed.flush();
  assert.deepEqual(resumed.strictRecoveries, [true], "relaunch after restoring the local identity");
  assert.deepEqual(resumed.archivedRecoveries, [false]);
  assert.deepEqual(resumed.routes, ["/"]);
  resumed.hooks.unmount();

  const changed = restoreFixture("", { noSelf: true });
  changed.result({ recovered: ["kaata-a", "kaata-c"], failed: [] });
  await changed.flush();
  assertNoBypass(changed);
  assert.ok(button(changed, "onboardingRestore.tryAgain"));
  assert.deepEqual(changed.routes, [], "a different Kaata cannot replace a missing listed one");
  assert.equal(changed.meta.get(requiredKey), "account-a");
  changed.hooks.unmount();

  const other = restoreFixture("", { meta: { [requiredKey]: "account-b" } });
  await other.flush();
  assert.equal(other.recoveries, 0);
  assert.ok(button(other, "onboardingRestore.restore.title"));
  assert.equal(other.meta.get(requiredKey), "account-b");
  other.hooks.unmount();

  const failure = restoreFixture("", { noSelf: true });
  const job = deferred<never>();
  failure.gate(job.promise);
  await failure.flush();
  job.reject(new Error("Connection lost"));
  await failure.flush();
  assertNoBypass(failure);
  assert.ok(button(failure, "onboardingRestore.tryAgain"));
  assert.deepEqual(failure.routes, []);
  assert.equal(failure.meta.get(requiredKey), "account-a");
  assert.equal([...failure.backHandlers][0](), true);
  await failure.flush();
  assert.deepEqual(failure.routes, ["/onboarding/auth"]);
  assert.equal(failure.meta.get("onboarding_step"), "auth");
  failure.hooks.unmount();
  const offline = restoreFixture("", { noSelf: true, listing: "offline" });
  await offline.flush();
  assertNoBypass(offline);
  assert.equal(offline.recoveries, 0);
  assert.ok(button(offline, "onboardingRestore.tryAgain"));
  assert.deepEqual(offline.routes, [], "a failed listing is not proof there are no Kaatas");
  offline.hooks.unmount();

  // The first page created a profile and a hidden shell before the process
  // died. A new screen must keep the required marker even with a local self.
  const resumedOffline = restoreFixture("", {
    listing: "offline",
    meta: { [requiredKey]: "account-a", "vault_restore:only": "downloading" },
  });
  await resumedOffline.flush();
  assertNoBypass(resumedOffline);
  assert.equal(resumedOffline.recoveries, 0);
  assert.deepEqual(resumedOffline.routes, []);
  assert.deepEqual(resumedOffline.writes, []);
  assert.ok(button(resumedOffline, "onboardingRestore.tryAgain"));
  assert.equal(resumedOffline.meta.has("active_vault_id"), false);
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE vaults(id TEXT PRIMARY KEY,archived_at INTEGER);
           INSERT INTO vaults VALUES('only',NULL);
           CREATE TABLE app_meta(key TEXT PRIMARY KEY,value TEXT);`);
  for (const [key, value] of resumedOffline.meta)
    db.prepare("INSERT INTO app_meta VALUES(?,?)").run(key, value);
  const resume = compileUI("../restore-resume", {
    "./db-tx": { getDb: async () => ({
      getFirstAsync: async (query: string, ...args: unknown[]) => db.prepare(query).get(...args),
    }) },
  }) as typeof import("../restore-resume");
  assert.equal(await resume.readRestoreResumeState("account-a"), "downloading");
  assert.equal(await resume.readRestoreResumeState("account-b"), null);
  db.exec("UPDATE app_meta SET value='applying' WHERE key='vault_restore:only'");
  assert.equal(await resume.readRestoreResumeState("account-a"), "applying");
  db.exec("DELETE FROM app_meta WHERE key='onboarding_restore_account'");
  assert.equal(await resume.readRestoreResumeState("account-a"), null);
  db.close();
  resumedOffline.hooks.unmount();

  for (const listing of ["empty", "archived"] as const) {
    const empty = restoreFixture("", {
      noSelf: true,
      listing,
      meta: { pending_tab_token: "after-profile" },
    });
    await empty.flush();
    assert.equal(empty.recoveries, 0);
    assert.deepEqual(empty.routes, ["/onboarding/profile"]);
    assert.notEqual(empty.meta.get(requiredKey), "account-a");
    assert.equal(empty.meta.get("pending_tab_token"), "after-profile");
    empty.hooks.unmount();
  }
  const deleted = restoreFixture("account-a", { noSelf: true, listing: "archived" });
  deleted.result({ recovered: ["kaata-a"], failed: [] });
  await deleted.flush();
  assert.deepEqual(
    deleted.archivedRecoveries,
    [true],
    "deletion recovery includes archived Kaatas",
  );
  assert.deepEqual(deleted.routes, ["/"]);
  deleted.hooks.unmount();
}

async function restoreDestinations() {
  for (const [key, value, route] of [
    [
      "pending_invite_token",
      "member",
      { pathname: "/invite/[token]", params: { token: "member" } },
    ],
    ["pending_tab_token", "shared", { pathname: "/t/[token]", params: { token: "shared" } }],
    ["pending_tab_person", "person", { pathname: "/person/[id]", params: { id: "person" } }],
    [
      "pending_pair_deeplink",
      "kaata://pair/device?p=payload",
      { pathname: "/pair/[token]", params: { token: "device", p: "payload" } },
    ],
  ] as const) {
    const f = restoreFixture("", { noSelf: true, meta: { [key]: value } });
    const finished = deferred<any>();
    f.gate(finished.promise);
    await f.flush();
    assert.equal(f.meta.get(key), value, "the intent survives until recovery finishes");
    assert.deepEqual(f.routes, []);
    finished.resolve({ recovered: ["kaata-a", "kaata-b"], failed: [] });
    await f.flush();
    assert.deepEqual(f.routes, [route]);
    assert.equal(f.meta.get("onboarding_step"), "done");
    assert.equal(f.meta.get(key), key === "pending_tab_token" ? value : "");
    f.hooks.unmount();
  }
  const invited = restoreFixture("", {
    noSelf: true,
    listing: "empty",
    meta: { pending_invite_token: "first-book" },
  });
  await invited.flush();
  assert.deepEqual(invited.routes, [
    { pathname: "/invite/[token]", params: { token: "first-book" } },
  ]);
  assert.equal(invited.meta.get("pending_invite_token"), "");
  assert.equal(invited.recoveries, 0);
  invited.hooks.unmount();

  for (const listing of [undefined, "empty"] as const) {
    const meta: Record<string, string> = {};
    await rememberGoldSignInReturn(async (key, value) => { meta[key] = value; }, "account-a");
    const gold = restoreFixture("", { noSelf: true, listing, meta });
    await gold.flush();
    assert.deepEqual(gold.routes, [listing === "empty" ? "/onboarding/profile" : "/pro"]);
    assert.equal(
      await hasGoldSignInReturn(async (key) => gold.meta.get(key) ?? null, "account-a"),
      listing === "empty",
      "a restored account opens Gold, while new setup retains the intent",
    );
    gold.hooks.unmount();
  }
}

async function main() {
  await freshRestore();
  await waitingRestore();
  await restoreDestinations();
  const normal = restoreFixture(),
    finished = deferred<any>();
  normal.gate(finished.promise);
  await normal.flush();
  assert.equal(
    normal.recoveries,
    1,
    "proved deletion cancellation automatically restores cloud ledgers",
  );
  assert.deepEqual(
    normal.strictRecoveries,
    [true],
    "deletion recovery requires complete ordinary and shared tallies",
  );
  assert.deepEqual(normal.archivedRecoveries, [true]);
  assert.ok(
    nodes(normal.hooks.tree).some(
      (node) => node.props.children === "account.deleteAccount.restoring",
    ),
  );
  assert.equal(button(normal, "normal-progress").type, "Progress");
  const busyBack = nodes(normal.hooks.tree).find(
    (node) => node.props.accessibilityLabel === "common.back",
  )!;
  assert.equal(busyBack.props.disabled, true);
  await busyBack.props.onPress();
  assert.equal([...normal.backHandlers][0](), true);
  assert.deepEqual(normal.routes, [], "Neither Back path interrupts recovery");
  assert.deepEqual(normal.toasts, [], "Restoring does not announce success while still running");
  assert.equal(
    normal.meta.get("account_deletion_cancelled"),
    "account-a",
    "marker stays until recovery finishes",
  );
  finished.resolve({ recovered: ["kaata-a", "kaata-b"], failed: [] });
  await normal.flush();
  assert.deepEqual(normal.routes, ["/"]);
  assert.deepEqual(normal.toasts, [{ message: "restore.toast.successVaults 2", kind: "success" }]);
  assert.equal(normal.meta.get("onboarding_step"), "done");
  assert.equal(normal.meta.get("account_deletion_cancelled"), "");

  const partial = restoreFixture();
  partial.result({ recovered: ["kaata-a"], failed: [{ vaultId: "kaata-b", reason: "timeout" }] });
  await partial.flush();
  assert.equal(partial.recoveries, 1);
  assert.deepEqual(
    partial.routes,
    [],
    "partly restored deletion recovery stays on an actionable error",
  );
  assert.deepEqual(partial.toasts, [], "An incomplete deletion restore does not announce success");
  assert.equal(partial.meta.get("account_deletion_cancelled"), "account-a");
  assertNoBypass(partial);
  assert.ok(button(partial, "onboardingRestore.tryAgain"));
  partial.result({ recovered: ["kaata-a", "kaata-b"], failed: [] });
  button(partial, "onboardingRestore.tryAgain").props.onPress();
  await partial.flush();
  assert.equal(partial.recoveries, 2, "Try again retries the cancellation recovery after reprobe");
  assert.deepEqual(partial.routes, ["/"]);

  const other = restoreFixture("account-b");
  await other.flush();
  assert.equal(
    other.recoveries,
    0,
    "another account's cancellation marker never auto-restores this one",
  );
  assert.equal(other.meta.get("account_deletion_cancelled"), "account-b");
  const ordinary = restoreFixture("");
  await ordinary.flush();
  assert.equal(
    ordinary.recoveries,
    0,
    "existing local identity retains the explicit restore choice",
  );
  assert.ok(button(ordinary, "onboardingRestore.fresh.title"));
  const local = restoreFixture("", { meta: { [pendingKey]: "kaata-b" } });
  await local.flush();
  button(local, "onboardingRestore.fresh.title").props.onPress();
  await local.flush();
  const confirm = nodes(local.hooks.tree).find((n) => n.type === "Confirm" && n.props.visible);
  assert.ok(confirm);
  assert.deepEqual(local.routes, []);
  confirm.props.onConfirm();
  await local.flush();
  assert.deepEqual(local.routes, ["/onboarding/profile"]);
  assert.equal(local.meta.get(pendingKey), "");
  assert.equal(local.meta.get(skipKey), "1");
  local.hooks.unmount();
  const personal = restoreFixture("");
  await personal.flush();
  const openPersonal = button(personal, "backups.restorePersonal").props.onPress;
  openPersonal();
  openPersonal();
  await personal.flush();
  assert.deepEqual(personal.routes, [{ pathname: "/backups", params: { restore: "1" } }]);
  assert.equal(personal.recoveries, 0, "personal restore navigation never starts cloud recovery");
  personal.focus(false);
  personal.focus(true);
  assert.equal(
    button(personal, "backups.restorePersonal").props.disabled,
    false,
    "returning from Backups unlocks the original choice",
  );
  personal.hooks.unmount();
  const stalePersonal = restoreFixture("");
  await stalePersonal.flush();
  const oldOpen = button(stalePersonal, "backups.restorePersonal").props.onPress;
  stalePersonal.switchAccount("account-b");
  oldOpen();
  await stalePersonal.flush();
  assert.deepEqual(stalePersonal.routes, [], "old-account personal restore navigation is refused");
  stalePersonal.hooks.unmount();
  button(ordinary, "onboardingRestore.restore.title").props.onPress();
  await ordinary.flush();
  assert.deepEqual(
    ordinary.strictRecoveries,
    [false],
    "ordinary restore retains its existing best-effort behavior",
  );
  const incomplete = restoreFixture("");
  incomplete.result({ recovered: ["kaata-a"], failed: [{ vaultId: "kaata-b" }] });
  await incomplete.flush();
  button(incomplete, "onboardingRestore.restore.title").props.onPress();
  await incomplete.flush();
  assert.deepEqual(incomplete.routes, ["/"]);
  assert.deepEqual(incomplete.toasts, [{ message: "restore.toast.partialVaults", kind: "error" }]);

  // A delayed callback from the original optional choice cannot bypass a
  // session that then expired during restoration.
  const expiredDuring = restoreFixture("");
  await expiredDuring.flush();
  button(expiredDuring, "onboardingRestore.fresh.title").props.onPress();
  await expiredDuring.flush();
  const prior = nodes(expiredDuring.hooks.tree).find((n) => n.type === "Confirm")!.props;
  prior.onCancel();
  await expiredDuring.flush();
  const request = deferred<never>();
  expiredDuring.gate(request.promise);
  button(expiredDuring, "onboardingRestore.restore.title").props.onPress();
  await expiredDuring.flush();
  request.reject({ status: 401 });
  await expiredDuring.flush();
  assertNoBypass(expiredDuring);
  assert.ok(button(expiredDuring, "onboardingRestore.signInAgain"));
  prior.onConfirm();
  await expiredDuring.flush();
  assert.deepEqual(expiredDuring.routes, []);
  assert.notEqual(expiredDuring.meta.get(skipKey), "1");
  expiredDuring.hooks.unmount();

  for (const options of [
    { noSelf: true, missingJwt: true },
    { noSelf: true, listing: "expired" },
    { noSelf: true, listing: "unauthorized" },
    { noSelf: false, listing: "unauthorized" },
  ] as const) {
    const expired = restoreFixture("", {
      ...options,
      meta: { [pendingKey]: "kaata-b" },
    });
    await expired.flush();
    assertNoBypass(expired);
    assert.equal(expired.recoveries, 0);
    assert.equal(button(expired, "onboardingRestore.tryAgain"), undefined);
    button(expired, "onboardingRestore.signInAgain").props.onPress();
    await expired.flush();
    assert.deepEqual(expired.routes, ["/onboarding/auth"]);
    assert.equal(expired.meta.get("onboarding_step"), "auth");
    assert.equal(expired.meta.get(pendingKey), "kaata-b");
    expired.hooks.unmount();
  }

  const switched = restoreFixture(),
    oldResult = deferred<any>();
  switched.gate(oldResult.promise);
  await switched.flush();
  switched.switchAccount("account-b");
  switched.meta.set("account_deletion_cancelled", "account-b");
  switched.meta.set(requiredKey, "account-b");
  oldResult.resolve({ recovered: ["kaata-a", "kaata-b"], failed: [] });
  await switched.flush();
  assert.equal(
    switched.meta.get("account_deletion_cancelled"),
    "account-b",
    "late recovery cannot clear a new account's marker",
  );
  assert.ok(!switched.writes.some(([key]) => key === "onboarding_step"));
  assert.equal(switched.meta.get(requiredKey), "account-b");
  assert.deepEqual(
    switched.routes,
    [],
    "late old-account recovery never routes the new account home",
  );

  const unmounted = restoreFixture(),
    pending = deferred<any>();
  unmounted.gate(pending.promise);
  await unmounted.flush();
  unmounted.hooks.unmount();
  pending.resolve({ recovered: ["kaata-a", "kaata-b"], failed: [] });
  await settleUI();
  assert.deepEqual(unmounted.routes, []);
  assert.equal(unmounted.meta.get("account_deletion_cancelled"), "account-a");
  assert.equal(unmounted.hooks.lateWrites, 0);

  const unfocused = restoreFixture(),
    backgroundResult = deferred<any>();
  unfocused.gate(backgroundResult.promise);
  await unfocused.flush();
  unfocused.focus(false);
  backgroundResult.resolve({ recovered: ["kaata-a", "kaata-b"], failed: [] });
  await unfocused.flush();
  assert.deepEqual(
    unfocused.routes,
    [],
    "background recovery does not navigate over the focused screen",
  );
  assert.equal(unfocused.meta.get("account_deletion_cancelled"), "account-a");
  assert.ok(!unfocused.writes.some(([key]) => key === "onboarding_step"));
  unfocused.focus(true);
  await unfocused.flush();
  assert.deepEqual(unfocused.routes, ["/"], "returning to recovery resumes after a covered result");
  console.log(
    "PASS mandatory fresh and deletion recovery, pending intents, retry, existing local choices and session guards.",
  );
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
