import { onboardingJSX, onboardingMock } from "./onboarding-fixture";
import assert from "node:assert/strict";
import { compileUI, deferred, nodes, settleUI, uiHooks } from "./ui-fixture";

function restoreFixture(marker = "account-a", options: { expiredSession?: boolean } = {}) {
  const hooks = uiHooks();
  const meta = new Map<string, string>([
    ["account_id", "account-a"],
    ["account_deletion_cancelled", marker],
  ]);
  const routes: any[] = [],
    toasts: { message: string; kind: string }[] = [],
    writes: [string, string][] = [];
  const backHandlers = new Set<() => boolean>();
  let recoveries = 0,
    listings = 0;
  const strictRecoveries: boolean[] = [];
  const archivedRecoveries: boolean[] = [];
  let result: any = { recovered: ["kaata-a", "kaata-b"], failed: [] };
  let gate: Promise<any> | null = null;
  let generation = 0,
    focused = true;
  const router = {
    replace: (route: string) => routes.push(route),
    push: (route: any) => routes.push(route),
  };
  const session = () => ({
    jwt: options.expiredSession ? null : "session-" + meta.get("account_id"),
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
  const timers = new Map<number, () => void>();
  let nextTimer = 0;
  const Screen = compileUI(
    "../../app/onboarding/restore",
    {
      "react/jsx-runtime": { jsx: onboardingJSX, jsxs: onboardingJSX, Fragment: "Fragment" },
      react: hooks.react,
      "expo-router": { useRouter: () => router, useIsFocused: () => focused },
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
          strictRecoveries.push(requireComplete === true);
          archivedRecoveries.push(includeArchived === true);
          onProgress({ fraction: 0.5 });
          return gate ? gate : result;
        },
      },
      "../../lib/restore": { RestoreSessionExpiredError, RestoreTimeoutError },
      "../../lib/tokens": { icon: {}, radius: {}, typography: {} },
      "../../lib/vault-api": {
        listVaults: async () => {
          listings++;
          if (options.expiredSession) throw new RestoreSessionExpiredError();
          return [
            { vault_id: "kaata-a", archived_at_ms: null },
            { vault_id: "kaata-b", archived_at_ms: null },
          ];
        },
      },
    },
    {
      setTimeout: (fn: () => void) => {
        timers.set(++nextTimer, fn);
        return nextTimer;
      },
      clearTimeout: (id: number) => timers.delete(id),
    },
  ).default;
  const render = () => hooks.render(() => Screen());
  render();
  return {
    hooks,
    meta,
    routes,
    toasts,
    writes,
    backHandlers,
    render,
    strictRecoveries,
    archivedRecoveries,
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

async function main() {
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
  assert.equal(ordinary.recoveries, 0, "ordinary sign-in retains the explicit restore choice");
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

  // Audit #8: an expired or missing session token used to dead-end here.
  const expired = restoreFixture("", { expiredSession: true });
  await expired.flush();
  assert.ok(button(expired, "onboardingRestore.signInAgain"), "an expired session offers sign-in");
  assert.equal(button(expired, "onboardingRestore.tryAgain"), undefined);
  assert.equal(
    button(expired, "backups.restorePersonal"),
    undefined,
    "expired sign-in does not offer account-bound personal restore",
  );
  expired.meta.set("vault_recovery_pending:account-a", "kaata-b");
  button(expired, "onboardingRestore.startFresh").props.onPress();
  await expired.flush();
  assert.equal(expired.meta.get("vault_recovery_pending:account-a"), "");
  assert.deepEqual(expired.routes, ["/onboarding/profile"], "Start fresh escapes without a token");
  const signInAgain = restoreFixture("", { expiredSession: true });
  await signInAgain.flush();
  button(signInAgain, "onboardingRestore.signInAgain").props.onPress();
  await signInAgain.flush();
  assert.deepEqual(signInAgain.routes, ["/onboarding/auth"], "Sign in again opens sign-in");
  assert.equal(signInAgain.meta.get("onboarding_step"), "auth");

  const switched = restoreFixture(),
    oldResult = deferred<any>();
  switched.gate(oldResult.promise);
  await switched.flush();
  switched.switchAccount("account-b");
  switched.meta.set("account_deletion_cancelled", "account-b");
  oldResult.resolve({ recovered: ["kaata-a"], failed: [] });
  await switched.flush();
  assert.equal(
    switched.meta.get("account_deletion_cancelled"),
    "account-b",
    "late recovery cannot clear a new account's marker",
  );
  assert.ok(!switched.writes.some(([key]) => key === "onboarding_step"));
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
  pending.resolve({ recovered: ["kaata-a"], failed: [] });
  await settleUI();
  assert.deepEqual(unmounted.routes, []);
  assert.equal(unmounted.meta.get("account_deletion_cancelled"), "account-a");
  assert.equal(unmounted.hooks.lateWrites, 0);

  const unfocused = restoreFixture(),
    backgroundResult = deferred<any>();
  unfocused.gate(backgroundResult.promise);
  await unfocused.flush();
  unfocused.focus(false);
  backgroundResult.resolve({ recovered: ["kaata-a"], failed: [] });
  await unfocused.flush();
  assert.deepEqual(
    unfocused.routes,
    [],
    "background recovery does not navigate over the focused screen",
  );
  assert.equal(unfocused.meta.get("account_deletion_cancelled"), "account-a");
  assert.ok(!unfocused.writes.some(([key]) => key === "onboarding_step"));
  console.log(
    "Account deletion restore: automatic recovery, partial retry and account/mount-scoped completion passed.",
  );
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
