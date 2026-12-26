// The active sessions of the Security page (components/AccountSessions.tsx)
// against controlled replies, and what each row is called.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AccountDevice } from "../auth";
import * as jalali from "../jalali";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

const i18n: typeof import("../i18n") = compileUI("../i18n", {
  "expo-localization": { getLocales: () => [{ languageTag: "en" }] },
  "./db": { getAppMeta: async () => null },
});
const { t } = i18n;
const { deviceName }: typeof import("../device-names") = compileUI("../device-names", {
  "./i18n": i18n,
  "./jalali": jalali,
});

class EmailAuthError extends Error {
  constructor(public reason: string) {
    super(reason);
  }
}
class SessionChangedError extends Error {}

const row = (rest: Partial<AccountDevice>): AccountDevice => ({
  id: "one",
  platform: "web",
  current: false,
  lastSeenAtMs: 20,
  appVersion: null,
  provider: "google",
  lastSignInAtMs: 10,
  model: null,
  browser: null,
  system: null,
  sessions: 1,
  ...rest,
});
// Its version is from before the update that brought this page.
const here = row({
  id: null,
  platform: "ios",
  current: true,
  provider: "apple",
  appVersion: "3.1.1",
});
const pixel = row({ id: "pixel", platform: "android", model: "Pixel 9", appVersion: "3.1.1" });
const chrome = row({ id: "chrome", browser: "chrome", system: "windows", provider: "email" });

function names() {
  const name = (rest: Partial<AccountDevice>, locale: "en" | "fa" | "ps" = "en") =>
    deviceName(row(rest), locale);
  assert.equal(name({ browser: "chrome", system: "windows" }), "Chrome on Windows");
  assert.equal(name({ browser: "safari", system: "iphone" }, "fa"), "سفاری در آیفون");
  assert.equal(name({ browser: "safari", system: "iphone" }, "ps"), "سفاري په آیفون کې");
  assert.equal(name({ system: "android" }), "Browser on Android");
  assert.equal(name({ browser: "firefox" }), "Firefox");
  assert.equal(name({}), "Web browser");
  assert.equal(name({ sessions: 12 }), "Other browsers (12)");
  assert.equal(name({ sessions: 12 }, "fa"), "مرورگرهای دیگر (۱۲)");
  assert.equal(name({ platform: "android" }), "Android phone");
  assert.equal(name({ platform: "android", model: "Pixel 9" }, "fa"), "Pixel 9");
  assert.equal(name({ platform: "ios", model: "iPad" }, "fa"), "آیپد");
  assert.equal(name({ platform: "ios" }), "iPhone or iPad");
  assert.equal(name({ platform: "unknown" }), "Unknown device");
  // A word the app does not know is no reason to print it.
  assert.equal(name({ browser: "constructor", system: "toaster" }), "Web browser");

  const server = readFileSync(
    require.resolve("../../../backend/internal/auth/browser_label.go"),
    "utf8",
  );
  const words = new Set([...server.matchAll(/\{"[^"]+", "([a-z]+)"\}/g)].map((match) => match[1]));
  assert.ok(words.size > 20);
  for (const word of words)
    for (const locale of ["en", "fa", "ps"] as const) {
      const written = name({ browser: word }, locale);
      assert.notEqual(written, name({}, locale), `${word} in ${locale}`);
      if (locale !== "en") assert.doesNotMatch(written, /[a-z]/i);
    }
}

async function main() {
  names();

  const hooks = uiHooks();
  const requests: ReturnType<typeof deferred<AccountDevice[]>>[] = [];
  const signOuts: (ReturnType<typeof deferred<AccountDevice[]>> & { target: unknown })[] = [];
  const toasts: string[] = [];
  let sessionAccount = "first";
  let resume: ((state: string) => void) | undefined;
  const { AccountSessions }: typeof import("../../components/AccountSessions") = compileUI(
    "../../components/AccountSessions",
    {
      react: hooks.react,
      "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
      "expo-application": { nativeApplicationVersion: "58.0.0" },
      "expo-constants": {
        __esModule: true,
        default: { executionEnvironment: "storeClient", expoConfig: { version: "3.2.0" } },
      },
      "expo-router": {
        useFocusEffect: (effect: () => void) => hooks.react.useEffect(effect, [effect]),
      },
      "react-native": {
        AppState: {
          addEventListener: (_event: string, fn: (state: string) => void) => {
            resume = fn;
            return { remove: () => (resume = undefined) };
          },
        },
        Platform: { OS: "ios" },
        StyleSheet: { create: (obj: unknown) => obj },
        Text: "Text",
      },
      "./Button": { Button: "Button" },
      "./ConfirmDialog": { ConfirmDialog: "ConfirmDialog" },
      "./SettingsScreen": {
        NavRow: "NavRow",
        SectionHeader: "SectionHeader",
        SettingRow: "SettingRow",
      },
      "./Toast": { useToast: () => ({ push: (text: string) => toasts.push(text) }) },
      "../lib/account-rules": { accountFailureText: (err: Error) => "failed: " + err.message },
      "../lib/auth": {
        EmailAuthError,
        SessionChangedError,
        captureCurrentSession: async () => ({ accountId: sessionAccount, jwt: "fixture" }),
        fetchAccountDevices: (session: { accountId: string }) => {
          assert.equal(session.accountId, "first");
          const request = deferred<AccountDevice[]>();
          requests.push(request);
          return request.promise;
        },
        signOutAccountDevices: (session: { accountId: string }, target: unknown) => {
          assert.equal(session.accountId, "first");
          const request = { ...deferred<AccountDevice[]>(), target };
          signOuts.push(request);
          return request.promise;
        },
      },
      "../lib/colors": { colors: {} },
      "../lib/device-estimate": { deviceModel: () => "iPad" },
      "../lib/device-names": { deviceName },
      "../lib/direction": { textDir: () => ({}), ltrIsolate: String, bidiIsolate: String },
      "../lib/format": { formatRelative: (ms: number) => "relative-" + ms },
      "../lib/i18n": i18n,
      "../lib/jalali": jalali,
      "../lib/tokens": { typography: {}, gutter: {}, space: {} },
    },
  );
  let page = { accountId: "first", changes: 0, twoStep: false, disabled: false, isRTL: false };
  const show = (next: Partial<typeof page> = {}) => {
    page = { ...page, ...next };
    hooks.render(() => AccountSessions(page) as any);
  };
  const find = (type: string) => nodes(hooks.tree).filter((node) => node.type === type);
  const rows = () => find("SettingRow").map(({ props }) => [props.label, props.value]);
  const others = () => find("NavRow").find(({ props }) => props.icon === "log-out-outline")?.props;
  const retry = () => find("NavRow").find(({ props }) => props.icon === "refresh-outline")?.props;
  const dialog = () => find("ConfirmDialog")[0]?.props;
  const texts = () => find("Text").map((node) => node.props.children);
  const settle = async () => {
    await settleUI();
    show();
  };

  show();
  await settle();
  assert.equal(find("LoadingIndicator").length, 1);
  requests[0].resolve([here, pixel, chrome, row({ id: "old", sessions: 4 })]);
  await settle();
  assert.equal(find("LoadingIndicator").length, 0);
  assert.deepEqual(rows(), [
    // The server has not heard from this phone yet, so it says itself what it is.
    ["iPad", "Kaata app 3.2.0 · Apple · Active now"],
    ["Pixel 9", "Kaata app 3.1.1 · Google · Last active relative-20"],
    ["Chrome on Windows", "Email · Last active relative-20"],
    ["Other browsers (4)", "Google · Last active relative-20"],
  ]);
  assert.deepEqual(
    find("SettingRow").map(({ props }) => props.icon),
    ["tablet-portrait-outline", "phone-portrait-outline", "laptop-outline", "globe-outline"],
  );
  assert.equal(find("SettingRow")[3].props.hint, t("security.sessions.browsersHelp"));
  assert.ok(texts().includes("This device"));
  assert.equal(find("Button").length, 3, "this phone is signed out elsewhere, not here");
  assert.equal(find("Button")[0].props.accessibilityLabel, "Sign out, Pixel 9");
  assert.ok(!dialog());

  // One row: asked first, sent once, and the answer is the new list.
  find("Button")[0].props.onPress();
  show();
  assert.equal(dialog().title, "Sign out “Pixel 9”?");
  assert.equal(dialog().description, t("security.sessions.askPhone"));
  dialog().onCancel();
  show();
  assert.equal(dialog().visible, false);
  assert.equal(dialog().title, "Sign out “Pixel 9”?", "the words stay while it fades");
  assert.equal(signOuts.length, 0);
  show({ twoStep: true });
  assert.ok(dialog().description.includes(t("security.oldPhones")), "3.1.1 could not come back");
  find("Button")[1].props.onPress();
  show();
  assert.equal(dialog().description, t("security.sessions.askBrowser"));
  dialog().onConfirm();
  dialog().onConfirm();
  await settle();
  assert.deepEqual(
    signOuts.map((request) => request.target),
    [{ id: "chrome" }],
  );
  assert.deepEqual(
    find("Button").map(({ props }) => [props.loading, props.disabled]),
    [
      [false, true],
      [true, true],
      [false, true],
    ],
  );
  assert.equal(others()!.disabled, true);
  // A list from before the sign-out must not bring the row back.
  resume!("active");
  await settle();
  signOuts[0].resolve([here, pixel]);
  await settle();
  requests[1].resolve([here, pixel, chrome]);
  await settle();
  assert.equal(rows().length, 2);
  assert.deepEqual(toasts, ["“Chrome on Windows” is signed out."]);
  assert.equal(find("Button")[0].props.disabled, false);

  // Another change on the page: nothing here meanwhile, and a new list after it.
  show({ disabled: true });
  assert.equal(find("Button")[0].props.disabled && others()!.disabled, true);
  show({ disabled: false, changes: 1 });
  await settle();
  requests[2].resolve([here, pixel, chrome]);
  await settle();
  assert.equal(rows().length, 3);

  // A failure keeps the list and reads it again. The row that became this very
  // session has nothing to say.
  others()!.onPress();
  show();
  assert.equal(dialog().title, t("security.sessions.askOthers"));
  assert.equal(
    dialog().description,
    t("security.sessions.askOthersBody") + "\n\n" + t("security.oldPhones"),
  );
  dialog().onConfirm();
  await settle();
  assert.deepEqual(signOuts[1].target, { others: true });
  signOuts[1].reject(new Error("offline"));
  await settle();
  assert.equal(rows().length, 3);
  requests[3].resolve([here, pixel, chrome]);
  await settle();
  assert.ok(texts().includes("failed: offline"), "the words outlive the new list");
  find("Button")[0].props.onPress();
  show();
  dialog().onConfirm();
  await settle();
  assert.ok(!texts().includes("failed: offline"));
  signOuts[2].reject(new EmailAuthError("current_session"));
  await settle();
  assert.equal(requests.length, 5, "read again");
  assert.ok(!texts().some((text) => String(text).startsWith("failed")));
  assert.equal(toasts.length, 1);

  // Its own retry. What was read last stays, and an older answer never wins.
  requests[4].reject(new Error("offline"));
  await settle();
  assert.equal(retry()!.hint, t("account.devices.failed"));
  assert.equal(rows().length, 3);
  retry()!.onPress();
  await settle();
  resume!("active");
  await settle();
  requests[6].resolve([here]);
  await settle();
  requests[5].resolve([here, pixel]);
  await settle();
  assert.equal(rows().length, 1);
  assert.ok(!others() && !retry(), "nothing else to sign out");

  // Signing out waits for the session, and that is another account's by now.
  resume!("active");
  await settle();
  const updated = { ...pixel, appVersion: "3.2.0" };
  requests[7].resolve([here, updated, row({ id: null, platform: "unknown" })]);
  await settle();
  assert.equal(find("Button").length, 1, "an older server names no row to sign out");
  others()!.onPress();
  show();
  assert.equal(dialog().description, t("security.sessions.askOthersBody"), "3.2 asks for a code");
  dialog().onCancel();
  find("Button")[0].props.onPress();
  show();
  sessionAccount = "second";
  dialog().onConfirm();
  await settle();
  assert.equal(signOuts.length, 3);
  assert.ok(!texts().some((text) => String(text).startsWith("failed")));
  assert.equal(find("Button")[0].props.disabled, false);
  sessionAccount = "first";

  resume!("active");
  await settle();
  hooks.unmount();
  assert.equal(resume, undefined);
  requests[8].resolve([here]);
  await settleUI();
  assert.equal(hooks.lateWrites, 0);
  console.log("Account sessions UI passed");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
