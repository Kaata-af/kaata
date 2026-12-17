// Exercise the actual Devices screen against controlled, account-specific replies.
import assert from "node:assert/strict";
import type { AccountDevice } from "../auth";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

class EmailAuthError extends Error {
  constructor(public reason: string) {
    super(reason);
  }
}

const here: AccountDevice = {
  current: true,
  platform: "unknown",
  provider: "apple",
  lastSeenAtMs: 22,
  lastSignInAtMs: 21,
  appVersion: null,
};
const other: AccountDevice = {
  current: false,
  platform: "android",
  provider: "google",
  lastSeenAtMs: 20,
  lastSignInAtMs: 10,
  appVersion: "2.1.0",
};

async function main() {
  const hooks = uiHooks();
  const requests: ReturnType<typeof deferred<AccountDevice[]>>[] = [];
  let accountId: string | null = "first";
  let resume: ((state: string) => void) | undefined;
  const routes: string[] = [];
  const render = (type: any, props: any) =>
    typeof type === "function" ? type(props) : jsx(type, props);
  const screen = compileUI("../../app/account-devices", {
    react: {
      ...hooks.react,
      useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
    },
    "react/jsx-runtime": { jsx: render, jsxs: render, Fragment: "Fragment" },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "expo-application": { nativeApplicationVersion: "58.0.0" },
    "expo-constants": {
      __esModule: true,
      default: { executionEnvironment: "storeClient", expoConfig: { version: "2.3.0" } },
    },
    "expo-router": {
      useRouter: () => ({ replace: (path: string) => routes.push(path) }),
      useFocusEffect: (effect: () => void) => hooks.react.useEffect(effect, [effect]),
    },
    "react-native": {
      AppState: {
        addEventListener: (_event: string, fn: (state: string) => void) => {
          resume = fn;
          return {
            remove: () => {
              resume = undefined;
            },
          };
        },
      },
      Platform: { OS: "ios", isPad: true, Version: "26.1" },
      Pressable: "Pressable",
      ActivityIndicator: "ActivityIndicator",
      RefreshControl: "RefreshControl",
      ScrollView: "ScrollView",
      View: "View",
      Text: "Text",
      StyleSheet: { create: (obj: unknown) => obj, hairlineWidth: 1 },
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "../components/SettingsScreen": {
      NavRow: "NavRow",
      ScreenHeader: "ScreenHeader",
      SectionHeader: "SectionHeader",
      SectionGap: "SectionGap",
    },
    "../lib/auth": {
      EmailAuthError,
      captureCurrentSession: async () => ({ accountId, jwt: accountId ? "fixture" : null }),
      fetchAccountDevices: (session: { accountId: string }) => {
        assert.equal(session.accountId, accountId);
        const request = deferred<AccountDevice[]>();
        requests.push(request);
        return request.promise;
      },
    },
    "../lib/db-tx": { getSessionAccountIdSync: () => accountId },
    "../lib/colors": { colors: {} },
    "../lib/tokens": { typography: {}, gutter: {}, space: {}, icon: {}, TOUCH_MIN: 44 },
    "../lib/direction": {
      rowDir: () => ({}),
      textDir: () => ({}),
      useIsRTL: () => false,
      ltrIsolate: String,
    },
    "../lib/i18n": {
      t: (key: string, vars?: { time: string }) => (vars ? key + " " + vars.time : key),
    },
    "../lib/jalali": { faDigits: String },
    "../lib/format": {
      formatTimestamp: (ms: number) => "exact-" + ms,
      formatRelative: (ms: number) => "relative-" + ms,
    },
  }).default;
  const find = (type: string) => nodes(hooks.tree).filter((node) => node.type === type);
  const text = () => find("Text").map((node) => node.props.children);
  const action = () => find("NavRow")[0]?.props;
  const settle = async () => {
    await settleUI();
    hooks.render();
  };

  hooks.render(screen);
  await settle();
  assert.equal(find("ActivityIndicator").length, 1);
  assert.ok(
    text().includes("iPadOS 26.1 · Kaata 2.3.0"),
    "show local details even before first check-in",
  );
  assert.equal(find("Pressable")[0].props.disabled, true);
  requests[0].resolve([here, other]);
  await settle();
  assert.equal(find("SectionHeader")[1].props.trailing, "1");
  assert.ok(text().includes("account.devices.seen relative-20"));
  assert.ok(!text().includes("exact-10"));
  find("Pressable")[1].props.onPress();
  hooks.render();
  for (const value of ["Google", "2.1.0", "exact-10", "exact-20"])
    assert.ok(text().includes(value));
  find("Pressable")[0].props.onPress();
  hooks.render();
  assert.ok(text().includes("Apple") && !text().includes("Google"));

  // Overlapping refreshes must never allow a late reply to replace newer data.
  void find("ScrollView")[0].props.refreshControl.props.onRefresh();
  await settle();
  resume!("active");
  await settle();
  requests[2].resolve([here]);
  await settle();
  requests[1].resolve([here, other]);
  await settle();
  assert.ok(text().includes("account.devices.empty"));
  assert.ok(!text().includes("Android"));

  resume!("active");
  await settle();
  requests[3].reject(new Error("offline"));
  await settle();
  assert.equal(action().label, "common.retry");
  assert.ok(text().includes("iPad") && !text().includes("account.devices.empty"));
  void action().onPress();
  await settle();
  requests[4].resolve([here, other]);
  await settle();
  assert.ok(text().includes("Android"));

  resume!("active");
  await settle();
  accountId = "second";
  hooks.render();
  assert.ok(!text().includes("Android"), "clear previous account synchronously");
  await settle();
  requests[5].resolve([here, other]);
  requests[6].reject(new EmailAuthError("session_expired"));
  await settle();
  assert.ok(!text().includes("Android"));
  action().onPress();
  assert.deepEqual(routes, ["/sign-in"]);
  accountId = null;
  hooks.render();
  await settle();
  assert.equal(requests.length, 7, "no request for signed-out visits");
  accountId = "third";
  hooks.render();
  await settle();
  hooks.unmount();
  assert.equal(resume, undefined);
  requests[7].resolve([here]);
  await settleUI();
  assert.equal(hooks.lateWrites, 0);
  console.log("Account devices UI passed");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
