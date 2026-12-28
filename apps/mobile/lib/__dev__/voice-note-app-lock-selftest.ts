// A voice note with the app lock on. Runs the real lock, permission and recorder code
// together. Only the phone is synthetic: Android opens a separate window for a
// permission request, which React Native reports as background and then active before
// it hands over the answer (ReactActivityDelegate.onResume).
import assert from "node:assert/strict";
import type { MediaDraft } from "../tally-media";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

type Answer = "granted" | "denied";

/** Each function component keeps its own hooks, so a recorder can come and go. */
function tree() {
  type Instance = ReturnType<typeof uiHooks>;
  let live = new Map<string, Instance>();
  let running: Instance;
  const hook =
    (name: string) =>
    (...args: unknown[]) =>
      (running.react as any)[name](...args);
  const react = Object.fromEntries(
    ["useState", "useRef", "useMemo", "useCallback", "useEffect"].map((n) => [n, hook(n)]),
  ) as Instance["react"];
  function render(root: any): any {
    const seen = new Map<string, Instance>();
    const expand = (node: any, path: string): any => {
      if (Array.isArray(node)) return node.map((n, i) => expand(n, path + "." + i));
      if (!node || typeof node !== "object") return node;
      if (typeof node.type !== "function")
        return { ...node, props: { ...node.props, children: expand(node.props.children, path) } };
      const key = path + "/" + node.type.name;
      const instance = live.get(key) ?? uiHooks();
      seen.set(key, instance);
      const out = instance.render(() => {
        running = instance;
        return node.type(node.props);
      });
      return expand(out, key);
    };
    const out = expand(root, "");
    for (const [key, instance] of live) if (!seen.has(key)) instance.unmount();
    live = seen;
    return out;
  }
  return { react, render, unmount: () => live.forEach((i) => i.unmount()) };
}

function phone({ stored = null as string | null, fingerprint = true, sdk = 34, shortcut = false, bill = false }) {
  const ui = tree();
  const os = { currentState: "active" };
  const listeners = new Set<(state: string) => void>();
  const emit = (state: string) => {
    os.currentState = state;
    [...listeners].forEach((fn) => fn(state));
  };
  const AppState = {
    get currentState() {
      return os.currentState;
    },
    addEventListener: (_: string, fn: (state: string) => void) => {
      listeners.add(fn);
      return { remove: () => listeners.delete(fn) };
    },
  };
  const Platform = { OS: "android", Version: sdk };
  const prompts: ReturnType<typeof deferred<any>>[] = [];
  const lock = compileUI("../app-lock", {
    react: {},
    "react-native": { AppState, Platform },
    "expo-secure-store": {
      getItemAsync: async () => stored,
      setItemAsync: async (_: string, value: string) => void (stored = value),
    },
    "./i18n": { t: String },
    "./device-passcode": { supportsDevicePasscode: () => false },
    "expo-local-authentication": {
      hasHardwareAsync: async () => true,
      isEnrolledAsync: async () => fingerprint,
      getEnrolledLevelAsync: async () => (fingerprint ? 3 : 1),
      authenticateAsync: () => {
        const prompt = deferred<any>();
        prompts.push(prompt);
        return prompt.promise;
      },
      cancelAuthenticate: async () =>
        prompts.at(-1)?.resolve({ success: false, error: "user_cancel" }),
    },
  }) as typeof import("../app-lock");
  // What AppLockGate does: one prompt by itself whenever the app is in front and locked.
  let asked = -1;
  lock.subscribeAppLock(() => {
    const s = lock.getAppLockSnapshot();
    if (!s.locked) asked = -1;
    else if (
      s.initialized &&
      s.enabled &&
      s.appState === "active" &&
      !s.busy &&
      !s.needsUnlockAction &&
      asked !== s.foregroundVersion
    ) {
      asked = s.foregroundVersion;
      void lock.unlockApp();
    }
  });
  let granted = false;
  let answer: Answer = "granted";
  let windows = 0;
  let recorders = 0;
  const audio = {
    RecordingPresets: { HIGH_QUALITY: {} },
    getRecordingPermissionsAsync: async () => ({ granted }),
    requestRecordingPermissionsAsync: async () => {
      // Android before the shortcut opens its window for a granted permission too.
      if (granted && shortcut) return { granted };
      windows++;
      emit("background");
      await settleUI();
      granted ||= answer === "granted";
      emit("active");
      return { granted };
    },
    setAudioModeAsync: async () => {},
    useAudioRecorder: () =>
      ui.react.useMemo(
        () => ({
          uri: null as string | null,
          prepareToRecordAsync: async () => {},
          record() {
            recorders++;
          },
          async stop() {
            this.uri = "file:///cache/voice.m4a";
          },
        }),
        [],
      ),
    useAudioRecorderState: () => ({ durationMillis: 0 }),
  };
  const file = class {
    exists = true;
    size = 9;
    constructor(public uri: string) {}
    delete() {}
  };
  const native = { requireOptionalNativeModule: () => ({}) };
  const timers = new Map<number, () => void>();
  const clock = {
    setTimeout: (fn: () => void) => (timers.set(timers.size + 1, fn), timers.size),
    clearTimeout: (id: number) => void timers.set(id, () => {}),
  };
  const privacy = compileUI(
    "../app-lock-privacy",
    {
      react: { useSyncExternalStore: (_: unknown, get: () => unknown) => get() },
      "./app-lock": lock,
    },
    clock,
  );
  const window = async () => {
    windows++;
    emit("background");
    await settleUI();
    emit("active");
  };
  const capture = compileUI("../tally-media-capture", {
    "expo-image-picker": {
      requestCameraPermissionsAsync: async () => (await window(), { granted: true }),
      launchCameraAsync: async () => (
        await window(),
        { canceled: false, assets: [{ uri: "file:///cache/camera.jpg" }] }
      ),
    },
    "expo-image-manipulator": {
      SaveFormat: {},
      ImageManipulator: {
        manipulate: () => ({
          release() {},
          renderAsync: async () => ({
            release() {},
            saveAsync: async () => ({ uri: "file:///cache/photo.jpg" }),
          }),
        }),
      },
    },
    "expo-crypto": { randomUUID: () => "voice" },
    "expo-file-system": { File: file, Paths: { cache: { uri: "file:///cache/" } } },
    "expo-modules-core": native,
    "react-native": { Platform },
    "./expo-go": { IS_EXPO_GO: false },
    "./foreground-notification-cue": { setTallyVoiceActive() {} },
    "./tally-media-format": require("../tally-media-format"),
    "expo-audio": audio,
  });
  const { TallyMediaPicker, useMediaFilePicker } = compileUI("../../components/TallyMediaPicker", {
    react: ui.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-native": {
      AppState,
      Platform,
      Keyboard: { dismiss() {} },
      Linking: { openSettings: async () => {} },
      Pressable: "Pressable",
      Text: "Text",
      View: "View",
      Image: "Image",
      StyleSheet: { create: (s: unknown) => s },
    },
    "react-native-safe-area-context": {},
    "react-native-gesture-handler": {},
    "react-native-reanimated": {},
    "react-native-worklets": {},
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "expo-file-system": { File: file },
    "expo-modules-core": native,
    "expo-router": {
      useRouter: () => ({}),
      useFocusEffect: (fn: () => void) => ui.react.useEffect(fn, [fn]),
    },
    "../lib/pro": { usePro: () => ({ active: true, ready: true }) },
    "../lib/gold-checkout-intent": {},
    "../lib/pro-copy": {},
    "../lib/colors": require("../colors"),
    "../lib/direction": { rowDir: () => ({}), textDir: () => ({}), useIsRTL: () => false },
    "../lib/i18n": { getLocale: () => "en", t: String },
    "../lib/tokens": { radius: {}, typography: {} },
    "../lib/reduced-motion": { useReducedMotion: () => false },
    "../lib/app-lock-privacy": privacy,
    "../lib/tally-media-capture": capture,
    "./ProtectedModal": {},
    "./GoldFeatureButton": {},
  });
  let drafts: MediaDraft[] = [];
  let busy = false;
  let key = "bill";
  // BillEditor keeps useBillAttachments above ProtectedModal. Only the
  // controls below it disappear while the permission window locks Kaata.
  function BillOwner(props: any) {
    const filePicker = useMediaFilePicker(props, key);
    return privacy.getAppLockPrivacy() ? null :
      jsx(TallyMediaPicker, { ...props, filePicker, billBook: true, disabled: busy });
  }
  const screen = async () => {
    let out: any;
    for (let i = 0; i < 6; i++) {
      out = ui.render(
        jsx(bill ? BillOwner : TallyMediaPicker, {
          drafts,
          onChange: (next: MediaDraft[]) => void (drafts = next),
          onBusyChange(value: boolean) { busy = value; },
        }),
      );
      await settleUI();
    }
    return nodes(out);
  };
  const press = async (label: string) => {
    const button = (await screen()).find((n) => n.props.accessibilityLabel === label);
    assert.ok(button, `${label} is on the screen`);
    assert.ok(!button.props.disabled, `${label} can be pressed`);
    button.props.onPress();
    await screen();
  };
  return {
    lock,
    emit,
    press,
    screen,
    ui,
    get busy() { return busy; },
    switchBill() { key = "another"; },
    get locked() {
      return lock.getAppLockSnapshot().locked;
    },
    get enabled() {
      return lock.getAppLockSnapshot().enabled;
    },
    get drafts() {
      return drafts;
    },
    get windows() {
      return windows;
    },
    get recorders() {
      return recorders;
    },
    answer: (next: Answer) => void (answer = next),
    runTimers: () => [...timers.values()].forEach((fn) => fn()),
    unlock: async ({ gone = false } = {}) => {
      assert.ok(prompts.length, "the phone asked for a fingerprint or its code");
      prompts.at(-1)!.resolve({ success: true });
      await (gone ? settleUI() : screen());
      assert.equal(lock.getAppLockSnapshot().locked, false, "unlocked");
    },
    recording: async () => (await screen()).some((n) => n.props.accessibilityLabel === "Stop"),
    message: async () =>
      (await screen()).find((n) => n.props.accessibilityRole === "alert")?.props.children,
  };
}

/** Opens Kaata on a phone that never chose the lock: a fingerprint alone switches it on. */
async function open(options: Parameters<typeof phone>[0] = {}) {
  const p = phone(options);
  await p.screen();
  if (p.locked) await p.unlock();
  return p;
}

async function main() {
  for (const [name, options] of [
    ["Android 14", {}],
    ["Android 10", { sdk: 29 }],
    ["Android 16", { sdk: 36, shortcut: true }],
  ] as const) {
    const p = await open(options);
    assert.equal(p.enabled, true, `${name}: a fingerprint switches the lock on by default`);
    await p.press("Audio");
    assert.equal(p.locked, true, `${name}: the first permission window locks Kaata`);
    assert.equal(p.recorders, 0, `${name}: never record behind the lock`);
    await p.unlock();
    assert.equal(await p.recording(), true, `${name}: the recording starts once Kaata is open`);
    await p.press("Stop");
    assert.deepEqual(
      p.drafts.map((d) => d.kind),
      ["voice"],
      `${name}: the voice note is kept`,
    );
    await p.press("common.remove");

    await p.press("Audio");
    assert.equal(p.locked, false, `${name}: an allowed microphone opens no window and no lock`);
    assert.equal(p.windows, 1, `${name}: Android was asked once`);
    assert.equal(await p.recording(), true, `${name}: the next voice note records at once`);
    p.emit("background");
    await p.screen();
    assert.equal(p.locked, true, `${name}: the screen going dark still locks Kaata`);
    assert.deepEqual(
      p.drafts.map((d) => d.kind),
      ["voice"],
      `${name}: what was said is kept`,
    );
    p.ui.unmount();
  }

  const bill = await open({ bill: true });
  await bill.press("Audio");
  assert.ok(bill.locked && bill.busy, "the bill keeps its pending request while controls unmount");
  assert.equal(bill.recorders, 0);
  await bill.unlock();
  assert.equal(await bill.recording(), true, "the first tap starts the recorder after unlock");
  assert.equal(bill.recorders, 1);
  assert.ok(bill.busy);
  await bill.press("Stop");
  assert.deepEqual(bill.drafts.map((draft) => draft.kind), ["voice"]);
  assert.equal(bill.busy, false);
  await bill.press("common.remove");
  await bill.press("Audio");
  assert.equal(bill.recorders, 2);
  bill.emit("background");
  await bill.screen();
  bill.emit("active");
  await bill.screen();
  await bill.unlock();
  assert.equal(bill.recorders, 2, "a second unlock never restarts a recording");
  assert.equal(bill.busy, false);
  bill.ui.unmount();

  const refusedBill = await open({ bill: true });
  refusedBill.answer("denied");
  await refusedBill.press("Audio");
  await refusedBill.unlock();
  assert.match(String(await refusedBill.message()), /Allow microphone access/);
  assert.equal(refusedBill.busy, false);
  refusedBill.ui.unmount();

  const switched = await open({ bill: true });
  await switched.press("Audio");
  switched.switchBill();
  await switched.screen();
  await switched.unlock();
  assert.equal(switched.recorders, 0, "an old request never records for a different bill");
  switched.ui.unmount();

  // Nothing starts by itself when the owner comes back much later.
  const late = await open();
  await late.press("Audio");
  late.runTimers();
  await late.unlock();
  assert.equal(await late.recording(), false, "a late unlock doesn't start the microphone");
  await late.press("Audio");
  assert.equal(await late.recording(), true, "and the button works again");

  // Leaving the page while Kaata is locked gives the request up.
  const left = await open();
  await left.press("Audio");
  left.ui.unmount();
  await left.unlock({ gone: true });
  assert.equal(left.recorders, 0, "no recording for a page that is gone");

  const denied = await open();
  denied.answer("denied");
  await denied.press("Audio");
  await denied.unlock();
  assert.match(String(await denied.message()), /Allow microphone access/);
  assert.equal(denied.recorders, 0);
  denied.answer("granted");
  await denied.press("Audio");
  await denied.unlock();
  assert.equal(await denied.recording(), true, "allowing it later is enough");

  const unlocked = await open({ fingerprint: false });
  assert.equal(unlocked.enabled, false);
  await unlocked.press("Audio");
  assert.equal(await unlocked.recording(), true, "without the lock nothing waits");

  // The camera locks Kaata too, but its photo was never lost.
  const camera = await open();
  await camera.press("Camera");
  assert.equal(camera.locked, true);
  await camera.unlock();
  assert.deepEqual(
    camera.drafts.map((d) => d.kind),
    ["image"],
  );
  console.log("voice notes and the app lock: ok");
}
void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
