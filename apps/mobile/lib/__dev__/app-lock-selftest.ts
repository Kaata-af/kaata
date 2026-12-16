// Exercise real lock policy with synthetic storage, native prompts and lifecycle.
// No phone credentials, financial database, or actual authentication is accessed.
import assert from "node:assert/strict";
import { compileUI, deferred, settleUI } from "./ui-fixture";

type Lock = typeof import("../app-lock");
type AuthResult = { success: true } | { success: false; error: string };
function fixture({
  platform = "android",
  platformVersion = 31 as number | string,
  stored = "0" as string | null,
  initialState = "active" as string | null,
  passcodeAvailable = false,
} = {}) {
  const os = { currentState: initialState };
  const listeners = new Set<(value: any) => void>();
  const retired: ((value: any) => void)[] = [];
  let read = () => Promise.resolve(stored);
  let write = () => Promise.resolve();
  let hardware = true,
    enrolled = true,
    level = 3;
  let capabilityFailure = false,
    nativeMissing = false;
  let levelRead = () => Promise.resolve(level);
  let reads = 0,
    imports = 0,
    hardwareReads = 0,
    cancels = 0;
  const prompts: { options: any; response: ReturnType<typeof deferred<AuthResult>> }[] = [];
  const passcodes: {
    requestId: string;
    reason: string;
    cancelLabel: string;
    response: ReturnType<typeof deferred<any>>;
  }[] = [];
  const passcodeCancels: string[] = [];
  let passcodeThrows = false;
  const writes: { value: string; options: any }[] = [];
  const mocks: Record<string, any> = {
    react: { useSyncExternalStore: (_sub: any, get: () => any) => get() },
    "react-native": {
      Platform: { OS: platform, Version: platformVersion },
      AppState: {
        get currentState() {
          return os.currentState;
        },
        addEventListener: (name: string, callback: (value: any) => void) => {
          assert.equal(name, "change");
          assert.equal(listeners.size, 0, "One shared lifecycle subscription");
          listeners.add(callback);
          return {
            remove: () => {
              listeners.delete(callback);
              retired.push(callback);
            },
          };
        },
      },
    },
    "expo-secure-store": {
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 12,
      getItemAsync: (key: string) => {
        assert.equal(key, "kaata.app_lock.enabled.v1");
        reads++;
        return read();
      },
      setItemAsync: async (key: string, value: string, options: any) => {
        assert.equal(key, "kaata.app_lock.enabled.v1");
        writes.push({ value, options });
        await write();
        stored = value;
      },
    },
    "./i18n": { t: (key: string) => key },
    "./device-passcode": {
      supportsDevicePasscode: () => passcodeAvailable,
      authenticateWithDevicePasscode: (requestId: string, reason: string, cancelLabel: string) => {
        if (passcodeThrows) throw Error("Synthetic native passcode failure");
        const response = deferred<any>();
        passcodes.push({ requestId, reason, cancelLabel, response });
        return response.promise;
      },
      cancelDevicePasscode: async (requestId: string) => {
        passcodeCancels.push(requestId);
      },
    },
  };
  Object.defineProperty(mocks, "expo-local-authentication", {
    get: () => {
      imports++;
      if (nativeMissing) throw Error("Native module missing from older binary");
      return {
        hasHardwareAsync: async () => {
          hardwareReads++;
          if (capabilityFailure) throw Error("synthetic capability failure");
          return hardware;
        },
        isEnrolledAsync: async () => enrolled,
        getEnrolledLevelAsync: () => levelRead(),
        authenticateAsync: (options: any) => {
          const response = deferred<AuthResult>();
          prompts.push({ options, response });
          return response.promise;
        },
        cancelAuthenticate: async () => {
          cancels++;
        },
      };
    },
  });
  let now = 0,
    timerId = 0;
  const timers = new Map<number, { at: number; callback: () => void }>();
  const api = compileUI("../app-lock", mocks, {
    Date: { now: () => now },
    setTimeout: (callback: () => void, delay: number) => {
      const id = ++timerId;
      timers.set(id, { at: now + delay, callback });
      return id;
    },
    clearTimeout: (id: number) => timers.delete(id),
  }) as Lock;
  return {
    api,
    prompts,
    passcodes,
    passcodeCancels,
    writes,
    retired,
    listeners,
    snapshot: () => api.getAppLockSnapshot(),
    start: () => api.subscribeAppLock(() => {}),
    state: (value: string) => {
      os.currentState = value;
      for (const callback of [...listeners]) callback(value);
    },
    setCurrentState: (value: string | null) => {
      os.currentState = value;
    },
    advance: async (milliseconds: number) => {
      await settleUI();
      const target = now + milliseconds;
      let count = 0;
      while (true) {
        const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at > target) break;
        assert.ok(count++ < 500, "Startup rechecks are bounded");
        now = next[1].at;
        timers.delete(next[0]);
        next[1].callback();
        await settleUI();
      }
      now = target;
      await settleUI();
    },
    get pendingTimers() {
      return timers.size;
    },
    setRead: (value: () => Promise<string | null>) => {
      read = value;
    },
    setWrite: (value: () => Promise<void>) => {
      write = value;
    },
    setCapabilities: (value: {
      hardware?: boolean;
      enrolled?: boolean;
      level?: number;
      failure?: boolean;
      missing?: boolean;
    }) => {
      if (value.hardware !== undefined) hardware = value.hardware;
      if (value.enrolled !== undefined) enrolled = value.enrolled;
      if (value.level !== undefined) level = value.level;
      if (value.failure !== undefined) capabilityFailure = value.failure;
      if (value.missing !== undefined) nativeMissing = value.missing;
    },
    setLevelRead: (value: () => Promise<number>) => {
      levelRead = value;
    },
    setPasscodeAvailable: (value: boolean) => {
      passcodeAvailable = value;
    },
    setPasscodeThrows: (value: boolean) => {
      passcodeThrows = value;
    },
    get counts() {
      return { reads, imports, hardwareReads, cancels };
    },
    get stored() {
      return stored;
    },
  };
}
async function waitFor(check: () => boolean) {
  for (let i = 0; i < 12 && !check(); i++) await settleUI();
  assert.ok(check(), "Expected asynchronous boundary reached");
}

async function passcodeTests() {
  for (const [platform, available] of [
    ["ios", false],
    ["android", true],
    ["web", true],
  ] as const) {
    const f = fixture({ platform, stored: "1", passcodeAvailable: available });
    const stop = f.start();
    await f.api.initializeAppLock();
    assert.equal(f.api.canUseAppLockPasscode(), false);
    assert.equal(await f.api.unlockAppWithPasscode(), false);
    assert.equal(
      f.passcodes.length + f.prompts.length,
      0,
      "Unsupported passcode must not silently retry Face ID",
    );
    if (platform !== "web") assert.equal(f.snapshot().locked, true);
    stop();
  }

  const f = fixture({ platform: "ios", stored: "1", passcodeAvailable: true });
  const stop = f.start();
  await f.api.initializeAppLock();
  assert.equal(f.api.canUseAppLockPasscode(), true);
  const prepared = f.counts.imports;
  const unlocking = f.api.unlockAppWithPasscode();
  assert.equal(
    f.api.unlockAppWithPasscode(),
    unlocking,
    "Repeated passcode taps share one operation",
  );
  assert.equal(f.api.unlockApp(), unlocking, "Biometric and passcode operations cannot overlap");
  assert.equal(
    await f.api.setAppLockEnabled(false),
    false,
    "Unlock success cannot disable the lock",
  );
  await waitFor(() => f.passcodes.length === 1);
  assert.equal(f.prompts.length, 0, "Explicit passcode bypasses Expo's Face ID-first prompt");
  assert.equal(f.counts.imports, prepared, "Explicit passcode does not reload biometrics");
  assert.equal(f.passcodes[0].reason, "appLock.auth.unlock");
  assert.equal(f.passcodes[0].cancelLabel, "common.cancel");
  assert.ok(f.passcodes[0].requestId);
  f.state("inactive");
  f.passcodes[0].response.resolve({ success: true });
  await settleUI();
  assert.equal(
    f.snapshot().locked,
    true,
    "Passcode success waits until its system prompt returns foreground",
  );
  assert.equal(f.snapshot().busy, true);
  f.state("active");
  assert.equal(await unlocking, true);
  assert.equal(f.snapshot().locked, false);
  assert.equal(f.snapshot().enabled, true);
  assert.equal(f.writes.length, 0, "Unlock does not rewrite a stored preference");
  stop();

  for (const response of [
    { success: false, error: "user_cancel" },
    { success: false, error: "app_cancel" },
    { success: false, error: "system_cancel" },
    { success: false, error: "authentication_failed" },
    { success: false, error: "passcode_not_set" },
    { success: false, error: "not_available" },
    null,
    {},
    { success: 1 },
    { success: "true" },
    "throw",
  ]) {
    const cancelled = fixture({ platform: "ios", stored: "1", passcodeAvailable: true });
    const stopCancelled = cancelled.start();
    await cancelled.api.initializeAppLock();
    if (response === "throw") cancelled.setPasscodeThrows(true);
    const action = cancelled.api.unlockAppWithPasscode();
    if (response !== "throw") {
      await waitFor(() => cancelled.passcodes.length === 1);
      cancelled.passcodes[0].response.resolve(response);
    }
    assert.equal(await action, false, `Passcode result ${JSON.stringify(response)} cannot unlock`);
    assert.equal(cancelled.snapshot().locked, true);
    assert.equal(cancelled.snapshot().enabled, true);
    assert.equal(cancelled.snapshot().busy, false);
    assert.equal(cancelled.prompts.length + cancelled.writes.length, 0);
    if (
      response &&
      typeof response === "object" &&
      "error" in response &&
      typeof response.error === "string" &&
      ["user_cancel", "app_cancel", "system_cancel"].includes(response.error)
    )
      assert.equal(cancelled.snapshot().error, null, "Native cancellation stays quiet");
    stopCancelled();
  }

  const stale = fixture({ platform: "ios", stored: "1", passcodeAvailable: true });
  const stopStale = stale.start();
  await stale.api.initializeAppLock();
  const old = stale.api.unlockAppWithPasscode();
  await waitFor(() => stale.passcodes.length === 1);
  const oldId = stale.passcodes[0].requestId;
  stale.state("background");
  assert.equal(await old, false);
  await settleUI();
  assert.deepEqual(
    stale.passcodeCancels,
    [oldId],
    "Cancellation is scoped to the retired native request",
  );
  assert.equal(stale.snapshot().locked, true);
  stale.state("active");
  const fresh = stale.api.unlockAppWithPasscode();
  await settleUI();
  assert.equal(
    stale.passcodes.length,
    1,
    "A replacement waits for the old native passcode sheet to drain",
  );
  stale.passcodes[0].response.resolve({ success: true });
  await waitFor(() => stale.passcodes.length === 2);
  assert.equal(stale.snapshot().locked, true, "A success from before background cannot unlock");
  assert.notEqual(
    stale.passcodes[1].requestId,
    oldId,
    "New prompt has a fresh cancellation identity",
  );
  stale.passcodes[1].response.resolve({ success: true });
  assert.equal(await fresh, true);
  stopStale();

  const disposed = fixture({ platform: "ios", stored: "1", passcodeAvailable: true });
  const stopDisposed = disposed.start();
  await disposed.api.initializeAppLock();
  const pending = disposed.api.unlockAppWithPasscode();
  await waitFor(() => disposed.passcodes.length === 1);
  stopDisposed();
  assert.equal(await pending, false);
  await settleUI();
  assert.deepEqual(disposed.passcodeCancels, [disposed.passcodes[0].requestId]);
  disposed.passcodes[0].response.resolve({ success: true });
  await settleUI();
  assert.equal(disposed.snapshot().locked, true, "Disposed gate cannot accept late native success");

  const biometric = fixture({ platform: "ios", stored: "1", passcodeAvailable: true });
  const stopBiometric = biometric.start();
  await biometric.api.initializeAppLock();
  const ordinary = biometric.api.unlockApp();
  await waitFor(() => biometric.prompts.length === 1);
  assert.equal(biometric.api.unlockAppWithPasscode(), ordinary);
  assert.equal(biometric.passcodes.length, 0);
  biometric.prompts[0].response.resolve({ success: false, error: "user_cancel" });
  assert.equal(await ordinary, false);
  const explicit = biometric.api.unlockAppWithPasscode();
  await waitFor(() => biometric.passcodes.length === 1);
  biometric.passcodes[0].response.resolve({ success: true });
  assert.equal(await explicit, true);
  assert.equal(
    biometric.prompts.length,
    1,
    "Choosing passcode does not open another Face ID prompt",
  );
  stopBiometric();

  for (const initialState of ["inactive", "background", null]) {
    const background = fixture({
      platform: "ios",
      stored: "1",
      passcodeAvailable: true,
      initialState,
    });
    const stopBackground = background.start();
    await background.api.initializeAppLock();
    assert.equal(background.counts.reads, 0, "Do not read protected storage before activation");
    assert.equal(await background.api.unlockAppWithPasscode(), false);
    assert.equal(background.passcodes.length, 0);
    assert.equal(background.snapshot().locked, true);
    stopBackground();
  }
  const unreadable = fixture({ platform: "ios", passcodeAvailable: true });
  unreadable.setRead(() => Promise.reject(Error("synthetic storage error")));
  const stopUnreadable = unreadable.start();
  const unavailable = unreadable.api.unlockAppWithPasscode();
  await unreadable.advance(150);
  assert.equal(await unavailable, false);
  assert.equal(unreadable.passcodes.length, 0);
  assert.equal(unreadable.snapshot().locked, true);
  stopUnreadable();
  console.log(
    "PASS explicit iOS passcode: native-only availability, no Face ID retry, single-flight, strict success, cancellation/errors, foreground waiting and stale/background/disposed request containment",
  );
}

async function defaultTests() {
  for (const platform of ["ios", "android"]) {
    const fresh = fixture({ platform, stored: null, passcodeAvailable: true });
    const warmup = fresh.api.initializeAppLock();
    const stop = fresh.start();
    assert.equal(fresh.api.initializeAppLock(), warmup);
    await warmup;
    assert.equal(fresh.counts.reads, 1);
    assert.equal(fresh.snapshot().capability, "available");
    assert.equal(fresh.snapshot().enabled, true);
    assert.equal(fresh.snapshot().locked, true);
    assert.equal(fresh.prompts.length + fresh.writes.length, 0);
    const cancel = fresh.api.unlockApp();
    await waitFor(() => fresh.prompts.length === 1);
    fresh.prompts[0].response.resolve({ success: false, error: "user_cancel" });
    assert.equal(await cancel, false);
    assert.equal(fresh.snapshot().locked, true);
    assert.equal(fresh.stored, null, "Cancelling does not create a preference");
    const successful =
      platform === "ios" ? fresh.api.unlockAppWithPasscode() : fresh.api.unlockApp();
    if (platform === "ios") {
      await waitFor(() => fresh.passcodes.length === 1);
      fresh.passcodes[0].response.resolve({ success: true });
    } else {
      await waitFor(() => fresh.prompts.length === 2);
      fresh.prompts[1].response.resolve({ success: true });
    }
    assert.equal(await successful, true);
    assert.equal(fresh.snapshot().locked, false);
    assert.deepEqual(fresh.writes, [{ value: "1", options: { keychainAccessible: 12 } }]);
    const disable = fresh.api.setAppLockEnabled(false);
    await waitFor(() => fresh.prompts.length === (platform === "ios" ? 2 : 3));
    fresh.prompts.at(-1)!.response.resolve({ success: true });
    assert.equal(await disable, true);
    assert.equal(fresh.stored, "0");
    stop();
  }

  for (const unsupported of [
    { hardware: false },
    { enrolled: false },
    { level: 1 },
    { level: 2 },
  ]) {
    const f = fixture({ stored: null });
    f.setCapabilities(unsupported);
    const stop = f.start();
    await f.api.initializeAppLock();
    assert.equal(f.snapshot().initialized, true);
    assert.equal(f.snapshot().enabled, false);
    assert.equal(f.snapshot().locked, false);
    assert.equal(f.writes.length + f.prompts.length, 0);
    stop();
  }

  for (const failure of [{ failure: true }, { missing: true }]) {
    const f = fixture({ stored: null });
    f.setCapabilities(failure);
    const stop = f.start();
    await f.advance(150);
    assert.equal(f.snapshot().capability, "unavailable");
    assert.equal(f.snapshot().enabled, false);
    assert.equal(f.snapshot().locked, false, "A new user can still open an unsupported device");
    assert.equal(f.writes.length, 0);
    stop();
  }

  for (const interruption of ["inactive", "background", "save_error"]) {
    const f = fixture({ platform: "ios", stored: null });
    const stop = f.start();
    await f.api.initializeAppLock();
    const write = deferred<void>();
    f.setWrite(() => write.promise);
    const attempt = f.api.unlockApp();
    await waitFor(() => f.prompts.length === 1);
    f.prompts[0].response.resolve({ success: true });
    await waitFor(() => f.writes.length === 1);
    assert.equal(f.snapshot().locked, false, "A validated first unlock need not wait for storage");
    assert.equal(
      await f.api.setAppLockEnabled(false),
      false,
      "A pending write cannot overtake an opt-out",
    );
    if (interruption === "save_error") {
      write.reject(Error("Unavailable"));
      assert.equal(await attempt, true);
      assert.equal(f.snapshot().enabled, true);
      f.state("background");
      f.state("active");
      assert.equal(f.snapshot().locked, true);
      f.setWrite(() => Promise.resolve());
      const next = f.api.unlockApp();
      await waitFor(() => f.prompts.length === 2);
      f.prompts[1].response.resolve({ success: true });
      assert.equal(await next, true);
      assert.equal(f.stored, "1");
    } else {
      f.state(interruption);
      write.resolve();
      assert.equal(await attempt, interruption === "inactive");
      f.state("active");
      assert.equal(f.snapshot().locked, interruption === "background");
      assert.equal(f.stored, "1");
    }
    stop();
  }

  const saved = fixture({ stored: "1" });
  saved.setCapabilities({ hardware: false, enrolled: false });
  const stop = saved.start();
  await saved.api.initializeAppLock();
  assert.equal(saved.snapshot().locked, true);
  assert.equal(saved.counts.hardwareReads, 0, "No enrollment check on a returning locked phone");
  stop();
}

async function recoveryTests() {
  for (const stored of ["0", "1"]) {
    const f = fixture({ platform: "ios", initialState: "background", stored });
    f.setRead(() => Promise.reject(Error("Keychain temporarily unavailable")));
    const stop = f.start();
    await f.advance(10_000);
    assert.equal(f.counts.reads, 0);
    f.state("active");
    await f.advance(149);
    assert.equal(f.snapshot().error, null);
    assert.equal(f.snapshot().locked, true);
    f.setRead(() => Promise.resolve(stored));
    await f.advance(1);
    assert.equal(f.counts.reads, 2);
    assert.equal(f.snapshot().initialized, true);
    assert.equal(f.snapshot().locked, stored === "1");
    assert.equal(f.snapshot().error, null);
    assert.equal(f.pendingTimers, 0);
    stop();
  }

  const f = fixture({ platform: "ios" });
  f.setRead(() => Promise.reject(Error("Unavailable")));
  const stop = f.start();
  await f.advance(5000);
  assert.equal(f.snapshot().error, "storage");
  assert.equal(f.counts.reads, 2, "No endless retry loop");
  f.state("background");
  f.setRead(() => Promise.resolve("0"));
  f.state("active");
  await settleUI();
  assert.equal(f.snapshot().error, null, "Returning recovers without a manual retry");
  assert.equal(f.snapshot().locked, false);
  stop();

  for (const interruptedBy of ["background", "timeout"]) {
    const delayed = deferred<string | null>();
    const race = fixture({ platform: "ios" });
    race.setRead(() => delayed.promise);
    const end = race.start();
    race.setRead(() => Promise.resolve("1"));
    if (interruptedBy === "background") {
      race.state("inactive");
      race.state("background");
      assert.equal(race.pendingTimers, 0);
      race.state("active");
    } else {
      await race.advance(1_400);
    }
    await race.api.initializeAppLock();
    assert.equal(race.snapshot().locked, true);
    assert.equal(race.snapshot().enabled, true);
    delayed.resolve("0");
    await settleUI();
    assert.equal(race.snapshot().locked, true, "Retired storage reads cannot unlock");
    end();
  }
}

function launchAndResumeTests() {
  for (const currentState of [null, "inactive", "background", "active"]) {
    let reads = 0;
    compileUI("../app-lock-startup", {
      "react-native": { AppState: { currentState } },
      "./app-lock": { initializeAppLock: () => reads++ },
    });
    assert.equal(reads, currentState === "active" ? 1 : 0);
  }

  let change!: (state: string) => void;
  const { subscribeBackgroundCycle } = compileUI("../background-cycle", {
    "react-native": {
      AppState: {
        currentState: "active",
        addEventListener: (name: string, fn: typeof change) => {
          assert.equal(name, "change");
          change = fn;
        },
      },
    },
  });
  const events: string[] = [];
  subscribeBackgroundCycle(() => events.push("reload"), () => events.push("backup"));
  change("inactive");
  change("active");
  assert.deepEqual(events, [], "Face ID alone must not start a backup or reload the ledger");
  for (const next of ["inactive", "background", "background", "inactive", "active", "active"])
    change(next);
  assert.deepEqual(events, ["backup", "reload"]);
  change("background");
  change("active");
  assert.deepEqual(events, ["backup", "reload", "backup", "reload"]);
}

async function main() {
  launchAndResumeTests();
  await defaultTests();
  await recoveryTests();
  for (const platform of ["ios", "android"]) {
    const f = fixture({ platform, stored: "0" });
    assert.equal(f.snapshot().initialized, false);
    assert.equal(f.snapshot().locked, true, "Never show content before reading the switch");
    const stop = f.start(),
      second = f.start();
    await f.api.initializeAppLock();
    assert.equal(f.snapshot().initialized, true);
    assert.equal(f.snapshot().enabled, false);
    assert.equal(f.snapshot().locked, false);
    assert.equal(f.prompts.length, 0);
    assert.equal(f.counts.imports, 0, "An explicit Off skips enrollment and authentication");
    assert.equal(f.counts.reads, 1);
    assert.equal(f.listeners.size, 1);
    const snapshot = f.snapshot();
    await f.api.initializeAppLock();
    assert.equal(f.snapshot(), snapshot, "Unchanged snapshots retain identity");
    assert.equal(await f.api.unlockApp(), true);
    assert.equal(await f.api.setAppLockEnabled(false), true);
    assert.equal(f.writes.length, 0);
    stop();
    assert.equal(f.listeners.size, 1);
    second();
    assert.equal(f.listeners.size, 0);
  }

  for (const failure of ["rejected", "synchronous", "corrupt"] as const) {
    const f = fixture();
    f.setRead(() => {
      if (failure === "synchronous") throw Error("synthetic sync read error");
      return failure === "corrupt"
        ? Promise.resolve("garbled")
        : Promise.reject(Error("read error"));
    });
    const stop = f.start();
    const first = f.api.initializeAppLock();
    await f.advance(150);
    await first;
    assert.equal(f.snapshot().initialized, false);
    assert.equal(f.snapshot().locked, true);
    assert.equal(f.snapshot().error, "storage");
    assert.equal(f.counts.reads, failure === "corrupt" ? 1 : 2);
    const disable = f.api.setAppLockEnabled(false);
    await f.advance(150);
    assert.equal(await disable, false);
    assert.equal(f.prompts.length, 0);
    f.setRead(() => Promise.resolve("0"));
    await f.api.initializeAppLock();
    assert.equal(f.snapshot().initialized, true);
    assert.equal(f.snapshot().locked, false);
    assert.equal(f.snapshot().error, null);
    stop();
  }

  const deferredRead = deferred<string | null>();
  const startup = fixture();
  startup.setRead(() => deferredRead.promise);
  const stopStartup = startup.start();
  const firstRead = startup.api.initializeAppLock();
  assert.equal(startup.api.initializeAppLock(), firstRead);
  deferredRead.resolve("1");
  await firstRead;
  assert.equal(startup.snapshot().enabled, true);
  assert.equal(startup.snapshot().locked, true);
  assert.equal(startup.prompts.length, 0, "Only the gate initiates an automatic unlock");
  stopStartup();

  for (const stateBecomesKnown of ["during-read", "after-read"] as const) {
    const read = deferred<string | null>();
    const f = fixture({ initialState: null });
    f.setRead(() => read.promise);
    const stop = f.start();
    assert.equal(f.snapshot().appState, null);
    if (stateBecomesKnown === "during-read") f.setCurrentState("active");
    read.resolve("1");
    await f.api.initializeAppLock();
    if (stateBecomesKnown === "after-read") {
      assert.equal(f.snapshot().appState, null);
      f.setCurrentState("active");
      await f.advance(50);
    }
    assert.equal(
      f.snapshot().appState,
      "active",
      "RN's cached initial state need not emit a change",
    );
    assert.equal(f.snapshot().locked, true);
    assert.equal(f.snapshot().foregroundVersion, 0);
    assert.equal(f.prompts.length, 0);
    stop();
    assert.equal(
      f.pendingTimers,
      0,
      "Resolved startup reads and initial-state rechecks are cleaned up",
    );
  }

  const unknownState = fixture({ initialState: null, stored: "1" });
  const stopUnknownState = unknownState.start();
  await unknownState.api.initializeAppLock();
  await unknownState.advance(10_000);
  assert.equal(unknownState.snapshot().appState, null);
  assert.equal(unknownState.snapshot().error, "unavailable");
  assert.equal(unknownState.snapshot().locked, true);
  assert.equal(
    unknownState.pendingTimers,
    0,
    "Initial-state sampling never becomes a recurring poll",
  );
  unknownState.setCurrentState("active");
  await unknownState.api.initializeAppLock();
  assert.equal(unknownState.snapshot().initialized, true);
  assert.equal(unknownState.snapshot().error, null);
  assert.equal(
    unknownState.snapshot().appState,
    "active",
    "An explicit retry resamples a later native state",
  );
  stopUnknownState();

  for (const value of ["0", "1", "garbled"] as const) {
    const read = deferred<string | null>();
    const f = fixture();
    f.setRead(() => read.promise);
    const stop = f.start();
    const loading = f.api.initializeAppLock();
    await f.advance(2_649);
    assert.equal(f.snapshot().error, null);
    assert.equal(f.snapshot().initialized, false);
    await f.advance(1);
    await loading;
    assert.equal(f.snapshot().initialized, false, "A read timeout is not a default-Off value");
    assert.equal(f.snapshot().locked, true);
    assert.equal(
      f.snapshot().error,
      "storage",
      "A hung read presents a retryable error instead of an endless spinner",
    );
    read.resolve(value);
    await settleUI();
    if (value === "garbled") {
      assert.equal(f.snapshot().initialized, false);
      assert.equal(f.snapshot().locked, true);
      assert.equal(f.snapshot().error, "storage");
    } else {
      assert.equal(
        f.snapshot().initialized,
        true,
        "A valid late result may resolve the current read attempt",
      );
      assert.equal(f.snapshot().enabled, value === "1");
      assert.equal(f.snapshot().locked, value === "1");
      assert.equal(f.snapshot().error, null);
    }
    assert.equal(f.prompts.length, 0);
    stop();
  }

  for (const oldResult of ["0", "1", "reject"] as const) {
    const first = deferred<string | null>();
    const f = fixture();
    f.setRead(() => first.promise);
    const stop = f.start();
    await f.advance(5_000);
    f.setRead(() => Promise.resolve("1"));
    await f.api.initializeAppLock();
    const accepted = f.snapshot();
    if (oldResult === "reject") first.reject(Error("obsolete read error"));
    else first.resolve(oldResult);
    await settleUI();
    assert.equal(
      f.snapshot(),
      accepted,
      "A retired read cannot override a successful retry or error state",
    );
    assert.equal(f.snapshot().enabled, true);
    assert.equal(f.counts.reads, 3, "One timed retry before a manual retry");
    stop();
  }

  const oldPreference = deferred<string | null>();
  const savedAfterRetry = fixture();
  savedAfterRetry.setRead(() => oldPreference.promise);
  const stopSavedAfterRetry = savedAfterRetry.start();
  await savedAfterRetry.advance(5_000);
  savedAfterRetry.setRead(() => Promise.resolve("0"));
  await savedAfterRetry.api.initializeAppLock();
  const savedChoice = savedAfterRetry.api.setAppLockEnabled(true);
  await waitFor(() => savedAfterRetry.prompts.length === 1);
  savedAfterRetry.prompts[0].response.resolve({ success: true });
  assert.equal(await savedChoice, true);
  oldPreference.resolve("0");
  await settleUI();
  assert.equal(
    savedAfterRetry.snapshot().enabled,
    true,
    "A saved enable cannot be undone by a pre-timeout read",
  );
  assert.equal(savedAfterRetry.snapshot().locked, false);
  stopSavedAfterRetry();

  const web = fixture({ platform: "web", stored: "1" });
  web.setCapabilities({ missing: true });
  const stopWeb = web.start();
  await web.api.initializeAppLock();
  await web.api.refreshAppLockCapability();
  assert.equal(web.snapshot().initialized, true);
  assert.equal(web.snapshot().locked, false);
  assert.equal(web.snapshot().enabled, false);
  assert.equal(web.snapshot().capability, "no_hardware");
  assert.equal(await web.api.setAppLockEnabled(true), false);
  assert.equal(web.counts.reads + web.counts.imports, 0);
  stopWeb();

  const change = fixture();
  const stopChange = change.start();
  await change.api.initializeAppLock();
  const enabling = change.api.setAppLockEnabled(true);
  assert.equal(change.api.setAppLockEnabled(true), enabling, "Duplicate intent shares one prompt");
  assert.equal(
    await change.api.unlockApp(),
    false,
    "Another operation cannot adopt enable success",
  );
  await waitFor(() => change.prompts.length === 1);
  assert.equal(change.snapshot().busy, true);
  assert.equal(change.snapshot().enabled, false);
  assert.equal(change.writes.length, 0, "Never persist an enable before native success");
  assert.deepEqual(change.prompts[0].options, {
    promptMessage: "appLock.auth.enable",
    cancelLabel: "common.cancel",
    fallbackLabel: "appLock.auth.passcode",
    disableDeviceFallback: false,
    biometricsSecurityLevel: "strong",
    requireConfirmation: true,
  });
  change.prompts[0].response.resolve({ success: true });
  assert.equal(await enabling, true);
  assert.equal(change.snapshot().enabled, true);
  assert.equal(change.snapshot().locked, false);
  assert.equal(change.snapshot().busy, false);
  assert.equal(change.stored, "1");
  assert.deepEqual(change.writes[0], { value: "1", options: { keychainAccessible: 12 } });
  const cancelledDisable = change.api.setAppLockEnabled(false);
  await waitFor(() => change.prompts.length === 2);
  change.prompts[1].response.resolve({ success: false, error: "user_cancel" });
  assert.equal(await cancelledDisable, false);
  assert.equal(change.snapshot().enabled, true);
  assert.equal(change.snapshot().error, null);
  assert.equal(change.writes.length, 1);
  const disabling = change.api.setAppLockEnabled(false);
  await waitFor(() => change.prompts.length === 3);
  change.prompts[2].response.resolve({ success: true });
  assert.equal(await disabling, true);
  assert.equal(change.stored, "0");
  assert.equal(change.snapshot().locked, false);
  stopChange();

  for (const [platform, platformVersion, fallback] of [
    ["android", 29, false],
    ["android", 30, true],
    ["android", 31, true],
    ["android", "29", false],
    ["android", "unknown", false],
    ["android", NaN, false],
    ["android", Infinity, false],
    ["ios", "16.4", true],
  ] as const) {
    const f = fixture({ platform, platformVersion, stored: "1" });
    const stop = f.start();
    await f.api.initializeAppLock();
    assert.equal(f.api.supportsAppLockDeviceFallback(), fallback);
    const auth = f.api.unlockApp();
    await waitFor(() => f.prompts.length === 1);
    assert.equal(f.prompts[0].options.biometricsSecurityLevel, "strong");
    assert.equal(f.prompts[0].options.disableDeviceFallback, !fallback);
    f.state("background");
    assert.equal(await auth, false);
    f.prompts[0].response.resolve({ success: true });
    await settleUI();
    assert.equal(
      f.snapshot().locked,
      true,
      "Every OS rejects an obsolete success after background",
    );
    stop();
  }

  for (const [capabilities, capability, error] of [
    [{ hardware: false }, "no_hardware", "unavailable"],
    [{ enrolled: false }, "not_enrolled", "not_enrolled"],
    [{ level: 2 }, "weak", "weak"],
    [{ level: NaN }, "weak", "weak"],
    [{ level: Infinity }, "weak", "weak"],
    [{ level: 4 }, "weak", "weak"],
    [{ failure: true }, "unavailable", "unavailable"],
    [{ missing: true }, "unavailable", "unavailable"],
  ] as const) {
    const f = fixture();
    const stop = f.start();
    await f.api.initializeAppLock();
    f.setCapabilities(capabilities);
    assert.equal(await f.api.setAppLockEnabled(true), false);
    assert.equal(f.snapshot().capability, capability);
    assert.equal(f.snapshot().error, error);
    assert.equal(f.snapshot().enabled, false);
    assert.equal(f.prompts.length + f.writes.length, 0);
    stop();
  }

  const capabilities = fixture();
  const level = deferred<number>();
  capabilities.setLevelRead(() => level.promise);
  const stopCapabilities = capabilities.start();
  await capabilities.api.initializeAppLock();
  const cap = capabilities.api.refreshAppLockCapability();
  assert.equal(capabilities.api.refreshAppLockCapability(), cap);
  await waitFor(() => capabilities.counts.hardwareReads === 1);
  level.resolve(3);
  await cap;
  assert.equal(capabilities.snapshot().capability, "available");
  assert.equal(capabilities.prompts.length, 0);
  stopCapabilities();

  for (const enabling of [true, false]) {
    const f = fixture({ stored: enabling ? "0" : "1" });
    const stop = f.start();
    await f.api.initializeAppLock();
    f.setWrite(() => Promise.reject(Error("synthetic write failure")));
    const action = f.api.setAppLockEnabled(enabling);
    await waitFor(() => f.prompts.length === 1);
    f.prompts[0].response.resolve({ success: true });
    assert.equal(await action, false);
    assert.equal(f.snapshot().enabled, !enabling);
    assert.equal(f.snapshot().error, "storage");
    assert.equal(f.snapshot().busy, false);
    f.state("background");
    assert.equal(f.snapshot().locked, !enabling);
    stop();
  }

  const interrupted = fixture({ stored: "1", platform: "ios" });
  const stopInterrupted = interrupted.start();
  await interrupted.api.initializeAppLock();
  interrupted.setCurrentState("inactive");
  assert.equal(await interrupted.api.unlockApp(), false);
  interrupted.state("active");
  assert.equal(interrupted.prompts.length, 0);
  assert.equal(interrupted.snapshot().needsUnlockAction, true);
  assert.equal(interrupted.snapshot().locked, true);
  stopInterrupted();

  const unlock = fixture({ stored: "1", platform: "ios" });
  const stopUnlock = unlock.start();
  await unlock.api.initializeAppLock();
  const failed = unlock.api.unlockApp();
  await waitFor(() => unlock.prompts.length === 1);
  assert.equal(unlock.snapshot().needsUnlockAction, false);
  unlock.prompts[0].response.resolve({ success: false, error: "authentication_failed" });
  assert.equal(await failed, false);
  assert.equal(unlock.snapshot().locked, true);
  assert.equal(unlock.snapshot().error, "authentication");
  assert.equal(unlock.snapshot().needsUnlockAction, true);
  const valid = unlock.api.unlockApp();
  await waitFor(() => unlock.prompts.length === 2);
  unlock.state("inactive");
  unlock.prompts[1].response.resolve({ success: true });
  await settleUI();
  assert.equal(unlock.snapshot().locked, true, "Inactive prompt success waits for foreground");
  assert.equal(unlock.snapshot().busy, true);
  unlock.state("active");
  assert.equal(await valid, true);
  assert.equal(unlock.snapshot().locked, false);
  assert.equal(unlock.snapshot().needsUnlockAction, false);
  assert.equal(
    unlock.snapshot().foregroundVersion,
    0,
    "Own prompt inactivity is not a resume cycle",
  );
  unlock.state("inactive");
  assert.equal(unlock.snapshot().appState, "inactive", "The gate can hide previews independently");
  unlock.state("background");
  assert.equal(unlock.snapshot().locked, true);
  unlock.state("inactive");
  unlock.state("active");
  assert.equal(unlock.snapshot().foregroundVersion, 1);
  assert.equal(
    unlock.prompts.length,
    2,
    "Store never re-prompts automatically after cancellation/resume",
  );
  stopUnlock();

  const stale = fixture({ stored: "1" });
  const stopStale = stale.start();
  await stale.api.initializeAppLock();
  const old = stale.api.unlockApp();
  await waitFor(() => stale.prompts.length === 1);
  stale.state("background");
  assert.equal(await old, false);
  assert.equal(stale.snapshot().busy, false);
  assert.equal(stale.snapshot().needsUnlockAction, false, "Retired prompts cannot show retry");
  stale.state("active");
  const fresh = stale.api.unlockApp();
  await settleUI();
  assert.equal(
    stale.prompts.length,
    1,
    "Wait for an old native prompt to drain before replacing it",
  );
  stale.prompts[0].response.resolve({ success: true });
  await waitFor(() => stale.prompts.length === 2);
  assert.equal(stale.snapshot().locked, true, "A late success after background cannot unlock");
  assert.equal(stale.counts.cancels, 1);
  stale.prompts[1].response.resolve({ success: true });
  assert.equal(await fresh, true);
  assert.equal(stale.snapshot().locked, false);
  const oldCallback = [...stale.listeners][0];
  stopStale();
  assert.equal(stale.snapshot().locked, true, "Unmounted gates do not retain an unlocked session");
  const stopRemount = stale.start();
  const beforeStaleEvent = stale.snapshot();
  oldCallback("background");
  assert.equal(
    stale.snapshot(),
    beforeStaleEvent,
    "Removed lifecycle callbacks cannot mutate the new session",
  );
  stopRemount();

  const setup = fixture();
  const pendingLevel = deferred<number>();
  setup.setLevelRead(() => pendingLevel.promise);
  const stopSetup = setup.start();
  await setup.api.initializeAppLock();
  const pendingEnable = setup.api.setAppLockEnabled(true);
  await waitFor(() => setup.counts.hardwareReads === 1);
  setup.state("background");
  assert.equal(await pendingEnable, false);
  pendingLevel.resolve(3);
  await settleUI();
  assert.equal(
    setup.prompts.length + setup.writes.length,
    0,
    "A late preflight cannot open auth in the background",
  );
  stopSetup();

  const persistence = fixture();
  const pendingWrite = deferred<void>();
  persistence.setWrite(() => pendingWrite.promise);
  const stopPersistence = persistence.start();
  await persistence.api.initializeAppLock();
  const savingEnable = persistence.api.setAppLockEnabled(true);
  await waitFor(() => persistence.prompts.length === 1);
  persistence.prompts[0].response.resolve({ success: true });
  await waitFor(() => persistence.writes.length === 1);
  persistence.state("background");
  persistence.state("active");
  pendingWrite.resolve();
  assert.equal(await savingEnable, true);
  assert.equal(persistence.snapshot().enabled, true);
  assert.equal(
    persistence.snapshot().locked,
    true,
    "An authenticated save completing after leaving does not unlock",
  );
  stopPersistence();

  const recovery = fixture({ stored: "1" });
  const stopRecovery = recovery.start();
  await recovery.api.initializeAppLock();
  recovery.setCapabilities({ hardware: false, enrolled: false, level: 1 });
  await recovery.api.refreshAppLockCapability();
  assert.equal(
    recovery.snapshot().enabled,
    true,
    "Removing biometrics never disables an existing lock",
  );
  const credentialUnlock = recovery.api.unlockApp();
  await waitFor(() => recovery.prompts.length === 1);
  recovery.prompts[0].response.resolve({ success: true });
  assert.equal(await credentialUnlock, true);
  const credentialDisable = recovery.api.setAppLockEnabled(false);
  await waitFor(() => recovery.prompts.length === 2);
  recovery.prompts[1].response.resolve({ success: true });
  assert.equal(await credentialDisable, true);
  assert.equal(recovery.stored, "0");
  stopRecovery();

  for (const error of ["user_cancel", "app_cancel", "system_cancel", "lockout", "not_available"]) {
    const f = fixture({ stored: "1" });
    const stop = f.start();
    await f.api.initializeAppLock();
    const action = f.api.unlockApp();
    await waitFor(() => f.prompts.length === 1);
    f.prompts[0].response.resolve({ success: false, error });
    assert.equal(await action, false);
    assert.equal(f.snapshot().locked, true);
    assert.equal(
      f.snapshot().error,
      error === "lockout" ? "lockout" : error === "not_available" ? "unavailable" : null,
    );
    assert.equal(f.snapshot().busy, false);
    assert.equal(f.prompts.length, 1);
    assert.equal(f.snapshot().needsUnlockAction, true, "Even a silent cancellation offers retry");
    f.state("background");
    f.state("active");
    assert.equal(f.snapshot().needsUnlockAction, false, "The next automatic prompt starts cleanly");
    stop();
  }
  await passcodeTests();
  console.log(
    "PASS app lock: eligible defaults and explicit choices, device-only durability, fail-closed startup/retry, strong enrollment, authenticated enable/disable, single-flight prompts, cancellation/error recovery, inactive privacy, foreground/background/unmount races, stale native results and credential fallback",
  );
}

// Fail if a synthetic clock leaves an awaited operation unresolved.
const watchdog = setTimeout(() => {
  throw Error("App lock selftest did not finish");
}, 30_000);
void main().finally(() => clearTimeout(watchdog));
