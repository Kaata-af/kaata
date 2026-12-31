import { onboardingJSX, onboardingMock } from "./onboarding-fixture";
// Run the real auth screen with synthetic provider/recovery adapters.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript";
import { standardPrimary } from "../primary-theme";
import { redirectSystemPath } from "../../app/+native-intent";
import type { RecoveryResult } from "../recovery";
import { hasGoldSignInReturn } from "../sign-in-destination";
import { compileUI, flattenStyle, mockLoadingComponent, mockRates } from "./ui-fixture";

let slots: any[] = [],
  cursor = 0,
  self: any = { name: "Matee" };
let recoveries = 0;
let recovery: RecoveryResult = { recovered: [], failed: [], activeVaultId: null };
let routes: any[] = [],
  authCalls = 0,
  activeVault = "current-vault",
  currencyVault = "",
  blankSetupVault = false,
  preferAnotherVault: string | undefined,
  inviteDuringRecovery = false,
  googleAvailable = true,
  appleAvailable = true,
  focused = true,
  codeWanted = false,
  rtl = false;
let toasts: unknown[][] = [];
const meta = new Map<string, string>();
const jsx = onboardingJSX;
class SecondStepError extends Error {}
const mocks: Record<string, any> = {
  "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
  react: {
    useState: (v: any) => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof v === "function" ? v() : v;
      return [
        slots[i],
        (n: any) => {
          slots[i] = n;
        },
      ];
    },
    useRef: (v: any) => {
      const i = cursor++;
      return (slots[i] ??= { current: v });
    },
    useEffect: () => {},
    useCallback: (fn: any) => fn,
  },
  "react-native": {
    View: "View",
    Text: "Text",
    Pressable: "Pressable",
    ActivityIndicator: "Spinner",
    BackHandler: { addEventListener: () => ({ remove: () => {} }) },
    Keyboard: { dismiss: () => {} },
    KeyboardAvoidingView: "KeyboardAvoidingView",
    ScrollView: "ScrollView",
    Platform: { OS: "android", select: (x: any) => x.android },
    StyleSheet: { create: (x: any) => x },
  },
  "../../components/Onboarding": onboardingMock,
  "react-native-safe-area-context": { SafeAreaView: "Safe" },
  "@expo/vector-icons": { Ionicons: "Icon" },
  "expo-constants": { default: { executionEnvironment: "standalone" } },
  "expo-router": {
    Stack: { Screen: "StackScreen" },
    useIsFocused: () => focused,
    useFocusEffect: () => {},
    useRouter: () => ({
      replace: (r: any) => routes.push(r),
      push: (r: any) => routes.push(r),
      dismissTo: (r: any) => routes.push({ dismissTo: r }),
      canGoBack: () => false,
    }),
  },
  "../../components/EmailAuthFlow": { EmailAuthFlow: "EmailAuthFlow" },
  "../../components/SecondStep": { SecondStep: "SecondStep" },
  "../../components/RestoreProgress": {
    RestoreProgress: "RestoreProgress",
    restoreProgressLabel: () => "progress",
  },
  "../../components/Toast": {
    useToast: () => ({ push: (...args: unknown[]) => toasts.push(args) }),
  },
  "../../lib/use-onboarding-keyboard-scroll": {
    useOnboardingKeyboardScroll: () => ({
      scrollProps: {},
      focusInput: () => {},
      blurInput: () => {},
    }),
  },
  "../../components/GoogleGIcon": { GoogleGIcon: "Google" },
  "../../components/NinjaIcon": { NinjaIcon: "Ninja" },
  "../../components/ConfirmDialog": { ConfirmDialog: "Dialog" },
  "../../lib/sign-in-destination": require("../sign-in-destination"),
  "../../lib/recovery": {
    recoverAllVaults: async (options: { preferAnotherVault?: string }) => {
      recoveries++;
      preferAnotherVault = options.preferAnotherVault;
      if (recovery.activeVaultId) activeVault = recovery.activeVaultId;
      if (inviteDuringRecovery) meta.set("pending_invite_token", "member");
      return recovery;
    },
  },
  "../../lib/sync/reconcile": { reconcileVaultRegistrations: async () => {} },
  "../../lib/auth": {
    captureCurrentSession: async () => ({ accountId: meta.get("account_id"), jwt: "session" }),
    applyForCurrentSession: async (_session: unknown, run: () => Promise<void>) => run(),
    isGoogleSignInAvailable: () => googleAvailable,
    isAppleSignInAvailable: () => appleAvailable,
    refreshAppleSignInAvailability: async () => appleAvailable,
    isCancellation: () => false,
    SignInFailedError: class extends Error {},
    InstallRetiredError: class extends Error {},
    SecondStepError,
    readEmailFlowPending: async () => null,
    signInWithGoogle: async (guard: any) => {
      assert.equal(typeof guard, "function");
      authCalls++;
      if (codeWanted) throw new SecondStepError();
      blankSetupVault = false; // The auth response can register the book.
      return { name: "Matee", email: "test@example.com" };
    },
    signInWithApple: async (guard: any) => {
      assert.equal(typeof guard, "function");
      authCalls++;
      if (codeWanted) throw new SecondStepError();
      blankSetupVault = false;
      return { name: "Matee" };
    },
  },
  "../../lib/crash-report": { queueCrashReport: async () => {} },
  // Connection wording is exercised with the real helper in email-auth-selftest.
  "../../lib/account-rules": { connectionFailureText: () => null },
  "../../lib/colors": { colors: {} },
  "../../lib/primary-theme": { usePrimary: () => standardPrimary },
  "../../lib/db": {
    getAppMeta: async (k: string) => meta.get(k),
    setAppMeta: async (k: string, v: string) => {
      meta.set(k, v);
    },
    getLocalSelf: async () => self,
    isUnregisteredSetupVaultEmpty: async () => blankSetupVault,
  },
  "../../lib/db-tx": {
    getActiveVaultIdSyncMaybe: () => (self ? activeVault : null),
    setActiveVaultId: async (id: string) => {
      activeVault = id;
    },
  },
  "../../lib/currency": {
    applyVaultCurrency: async (id: string) => {
      currencyVault = id;
    },
  },
  "../../lib/direction": {
    ltrIsolate: (value: string) => value,
    rowDir: (isRTL: boolean) => ({ flexDirection: isRTL ? "row-reverse" : "row" }),
    textDir: (isRTL: boolean) => ({
      textAlign: isRTL ? "right" : "left",
      writingDirection: isRTL ? "rtl" : "ltr",
    }),
    trackingSafe: () => ({}),
    useIsRTL: () => rtl,
  },
  "../../lib/fonts": { fonts: {}, sansLineHeight: (_: number, h: number) => h },
  "../../lib/i18n": { t: (k: string) => k },
  "../../lib/tokens": { icon: {}, radius: {}, typography: {} },
};
const out: any = {};
new Function(
  "require",
  "exports",
  ts.transpileModule(readFileSync(require.resolve("../../app/onboarding/auth"), "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText,
)((k: string) => {
  const loading = mockLoadingComponent(k, mocks["react-native"].ActivityIndicator);
  if (loading) return loading;
  const rates = !(k in mocks) && mockRates(k);
  if (rates) return rates;
  assert.ok(k in mocks, k);
  if (k === "react") return { ...mocks.react, useEffect: (run: () => void) => run() };
  return mocks[k];
}, out);
function nodes(n: any): any[] {
  return Array.isArray(n) ? n.flatMap(nodes) : n?.props ? [n, ...nodes(n.props.children)] : [];
}
function render(
  redirected = true,
  emailRoute = false,
  profileAccountId?: string,
  returnTo?: string,
) {
  cursor = 0;
  return out.AuthScreen({ redirected, emailRoute, profileAccountId, returnTo });
}
async function renderEmail(redirected: boolean, profileAccountId?: string, returnTo?: string) {
  render(redirected, true, profileAccountId, returnTo);
  await Promise.resolve();
  return render(redirected, true, profileAccountId, returnTo);
}
function reset() {
  slots = [];
  routes = [];
  meta.clear();
  authCalls = 0;
  recoveries = 0;
  self = { name: "Matee" };
  recovery = { recovered: [], failed: [], activeVaultId: null };
  activeVault = "current-vault";
  currencyVault = "";
  blankSetupVault = false;
  preferAnotherVault = undefined;
  inviteDuringRecovery = false;
  googleAvailable = true;
  appleAvailable = true;
  focused = true;
  codeWanted = false;
  toasts = [];
  rtl = false;
}
function settingsSignIn() {
  // Sign in should open once above the Profile tab.
  let ratesOn = false;
  let vault: string | null = null;
  const sheetMocks: Record<string, any> = {
    ...mocks,
    "../lib/exchange-rates-store": { useRates: () => ({ on: ratesOn }) },
    "../lib/debts-after-copy": require("../debts-after-copy"),
    "../lib/debts-after-store": { useDebtsAfter: () => ({ value: { name: "" } }) },
    "../lib/rates-copy": require("../rates-copy"),
    "./SheetBackdrop": { SheetBackdrop: "SheetBackdrop" },
    "./SheetHandle": { SheetHandle: "SheetHandle" },
    "../lib/use-overlay-animation": {
      useOverlayAnimation: (visible: boolean) => ({ rendered: visible, opacity: 1, position: 0 }),
    },
    "../lib/use-sheet-drag": {
      useSheetDrag: (_visible: boolean, entrance: unknown, onDismiss: () => void) => ({
        translateY: entrance,
        panHandlers: {},
        dismiss: onDismiss,
      }),
    },
    react: { ...mocks.react, useMemo: (fn: any) => fn() },
    "react-native": {
      ...mocks["react-native"],
      Modal: "Modal",
      Image: "Image",
      Switch: "Switch",
      Dimensions: { get: () => ({ height: 800 }) },
      useWindowDimensions: () => ({ width: 390, height: 800 }),
      Animated: { View: "AnimatedView", Value: class {} },
    },
    "react-native-safe-area-context": {
      SafeAreaView: "Safe",
      useSafeAreaInsets: () => ({ bottom: 0 }),
    },
    "expo-blur": { BlurView: "Blur" },
    "../lib/colors": mocks["../../lib/colors"],
    "../lib/primary-theme": mocks["../../lib/primary-theme"],
    "../lib/pro": { usePro: () => ({ active: false }) },
    "../lib/pro-copy": { proCopy: () => ({ title: "Kaata Gold" }) },
    "../lib/gold-checkout-intent": { goldCheckoutRoute: () => ({ pathname: "/pro" }) },
    "../lib/blur": { SHEET_BLUR_METHOD: "none" },
    "../lib/db-tx": { getAccountIdSync: () => null, getActiveVaultIdSyncMaybe: () => vault },
    "../lib/design-tokens": {},
    "../lib/currency": { getCurrencySymbol: (code: string) => code },
    "../lib/direction": mocks["../../lib/direction"],
    "../lib/fonts": mocks["../../lib/fonts"],
    "../constants/env": { SOLO_STORE_MODE: true },
    "../lib/i18n": { ...mocks["../../lib/i18n"], getLocale: () => "en" },
    "../lib/kaata-use": require("../kaata-use"),
    "../lib/tokens": { radius: {} },
    "../lib/use-vault-summary": { useMembersCount: () => 1 },
    "./GoldIcon": { GoldIcon: "GoldIcon" },
    "./OptionSheet": { OptionSheet: "OptionSheet" },
    "./ProfileActivity": { MyProfileActivity: "MyProfileActivity" },
    "./ProfileIdentity": {
      ProfileIdentity: "Identity",
      profileStyles: { content: { paddingBottom: 24 } },
    },
    "./SettingsScreen": {
      ScreenHeader: "ScreenHeader",
      NavRow: "NavRow",
      SectionHeader: "SectionHeader",
      SectionGap: "SectionGap",
    },
  };
  let dismissed = 0;
  let timers = 0;
  let queued: { callback: () => void; delay: number } | null = null;
  const sheet: any = {};
  new Function(
    "require",
    "exports",
    "setTimeout",
    ts.transpileModule(
      readFileSync(require.resolve("../../components/ProfileSettingsSheet"), "utf8"),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          jsx: ts.JsxEmit.ReactJSX,
          target: ts.ScriptTarget.ES2022,
        },
      },
    ).outputText,
  )(
    (k: string) => {
      assert.ok(k in sheetMocks, k);
      return sheetMocks[k];
    },
    sheet,
    (callback: () => void, delay: number) => {
      timers++;
      queued = { callback, delay };
    },
  );
  for (const platform of ["android", "ios"]) {
    mocks["react-native"].Platform.OS = platform;
    for (const isRTL of [false, true]) {
      reset();
      rtl = isRTL;
      // Profile is the active tab.
      slots = [];
      cursor = 0;
      queued = null;
      dismissed = 0;
      timers = 0;
      const props = {
        visible: true,
        focused: true,
        bottomClearance: 94,
        useCase: "inventory",
        onChangeUseCase: () => {},
        onNavigate: (path: string) => routes.push(path),
        signedInUser: null,
        activeAccountId: null,
        activeVaultId: null,
        vaults: [],
        shopModeEnabled: false,
        onDismiss: () => dismissed++,
      };
      const tree = sheet.ProfileSettingsSheet(props);
      const signInRows = nodes(tree).filter((n) =>
        n.props.label?.startsWith("menu.account.signIn"),
      );
      assert.deepEqual(
        signInRows.map((n) => n.props.label),
        ["menu.account.signIn.choose"],
      );
      assert.equal(signInRows[0].props.icon, "log-in-outline");
      signInRows[0].props.onPress();
      signInRows[0].props.onPress();
      assert.equal(dismissed, 0, "Sign in leaves Profile selected underneath");
      assert.equal(timers, 0, "native navigation needs no animation timer");
      assert.deepEqual(routes, ["/sign-in"], "open all providers, not the email-only mode");
      assert.equal(authCalls, 0, "choosing Sign in does not start a provider handshake");
      // The Rates row is only there for a kaata that switched rates on.
      routes = [];
      vault = "shop";
      for (ratesOn of [true, false]) {
        slots = [];
        cursor = 0;
        const row: any = nodes(
          sheet.ProfileSettingsSheet({
            ...props,
            activeVaultId: vault,
            vaults: [{ id: vault, name: "Shop" }],
          }),
        ).find((n) => n.props.icon === "swap-horizontal-outline");
        assert.equal(!!row, ratesOn);
        row?.props.onPress();
      }
      assert.deepEqual(routes, ["/rates"]);
      vault = null;
    }
  }
  mocks["react-native"].Platform.OS = "android";
  console.log(
    "PASS: one settings Sign in row in EN/FA on Android/iOS, single push to provider page",
  );
}
async function signIn(profileAccountId?: string, provider = "google", returnTo?: string) {
  const tree = render(true, false, profileAccountId, returnTo);
  await nodes(tree)
    .find((n) => n.props.accessibilityLabel === `onboardingMode.${provider}.title`)
    .props.onPress();
}
async function ninjaMode() {
  // Render the real translated catalog so the warning and CTA cannot silently
  // fall back to an English key on the two RTL onboarding paths.
  const catalog = compileUI("../i18n", {
    "expo-localization": { getLocales: () => [{ languageCode: "en" }] },
    "./db": { getAppMeta: async () => null },
  });
  const originalTranslate = mocks["../../lib/i18n"].t;
  try {
    for (const [locale, title, lossWarning] of [
      ["en", "Continue in ninja mode", /lose this phone.*need a backup.*choose a personal backup/],
      ["fa", "ادامه در حالت نینجا", /این تلفون را گم کنید.*نسخۀ پشتیبان.*پشتیبان‌گیری شخصی/],
      ["ps", "د نینجا په حالت کې دوام ورکړئ", /ټیلیفون ورک کړئ.*شاتړ ته اړتیا.*شخصي شاتړ/],
    ] as const) {
      reset();
      rtl = locale !== "en";
      mocks["../../lib/i18n"].t = (key: string) => catalog.tIn(locale, key);
      const tree = render(false);
      const visible = nodes(tree);
      const action = visible.find((node) => node.props.accessibilityLabel === title)!;
      assert.ok(action, `${locale}: ninja CTA is translated`);
      assert.ok(nodes(action).some((node) => node.type === "Ninja" && node.props.size === 30));
      assert.ok(!nodes(action).some((node) => node.props.name === "phone-portrait-outline"));
      assert.equal(action.props.accessibilityRole, "button");
      assert.equal(action.props.disabled, false);
      const warningText = catalog.tIn(locale, "onboardingMode.offline.warning");
      const warning = visible.find((node) => node.props.children === warningText)!;
      assert.ok(warning, `${locale}: phone loss warning is visible before continuing`);
      assert.match(warningText, lossWarning);
      assert.ok(visible.indexOf(warning) > visible.indexOf(action), "warning is below the CTA");
      assert.equal(warning.props.numberOfLines, undefined, "the full warning can wrap");
      assert.equal(flattenStyle(warning.props.style).fontSize, 13);
      assert.equal(flattenStyle(warning.props.style).writingDirection, rtl ? "rtl" : "ltr");
      assert.ok(visible.some((node) => node.props.name === "warning-outline"));
      for (const key of [
        "onboardingMode.offline.label",
        "onboardingMode.offline.body",
        "onboardingMode.offline.title",
        "onboardingMode.expoGoHint",
      ]) {
        assert.notEqual(catalog.tIn(locale, key), key, `${locale}: ${key} is present`);
        assert.doesNotMatch(
          catalog.tIn(locale, key),
          /continue offline|continue without internet|بدون ای?نترنت|پرته له انټرنېټه/i,
        );
      }
      const redirected = nodes(render(true));
      assert.ok(!redirected.some((node) => node.type === "Ninja"));
      assert.ok(!redirected.some((node) => node.props.children === warningText));
      assert.ok(!redirected.some((node) => node.props.accessibilityLabel === title));

      // Existing stored enum and identity clearing stay compatible. A fast
      // second tap, or a provider tap during the write, cannot start another path.
      reset();
      rtl = locale !== "en";
      meta.set("onboarding_pending_name", "Old provider");
      meta.set("onboarding_pending_email", "old@example.com");
      meta.set("onboarding_pending_phone", "+93700000000");
      const ready = nodes(render(false));
      const start = ready.find((node) => node.props.accessibilityLabel === title)!;
      const continuing = start.props.onPress();
      const busyTree = nodes(render(false));
      const busyAction = busyTree.find((node) => node.props.accessibilityLabel === title)!;
      assert.equal(busyAction.props.accessibilityState.busy, true);
      assert.ok(nodes(busyAction).some((node) => node.type === "Spinner"));
      assert.ok(
        busyTree.filter((node) => node.type === "Pressable").every((node) => node.props.disabled),
      );
      assert.ok(busyTree.some((node) => node.props.children === warningText));
      await start.props.onPress();
      await ready
        .find(
          (node) =>
            node.props.accessibilityLabel === catalog.tIn(locale, "onboardingMode.google.title"),
        )!
        .props.onPress();
      await continuing;
      assert.equal(authCalls, 0, "ninja continuation blocks competing provider calls");
      assert.equal(meta.get("onboarding_auth_method"), "offline");
      for (const key of [
        "onboarding_pending_name",
        "onboarding_pending_email",
        "onboarding_pending_phone",
      ]) {
        assert.equal(meta.get(key), "");
      }
      assert.equal(meta.get("onboarding_step"), "profile");
      assert.deepEqual(routes, ["/onboarding/profile"], "a double tap only continues once");
    }
  } finally {
    mocks["../../lib/i18n"].t = originalTranslate;
    reset();
  }
  console.log(
    "PASS: original ninja icon, translated CTA/loss warning below it, RTL, busy guard and sign-in-only exclusion in EN/FA/PS",
  );
}
function appleComesBack() {
  const open = (path: string) => redirectSystemPath({ path, initial: false });
  assert.equal(open("kaata://apple-auth#id_token=x&state=y"), null, "expo-web-browser has it");
  assert.equal(open("kaata://apple-auth#error=user_cancelled_authorize"), null);
  for (const link of ["kaata://invite/abc", "kaata://t/abc", "kaata://", "/"]) {
    assert.equal(open(link), link, `${link} still opens`);
  }
  console.log("PASS: Apple's way back opens no screen, every other link does");
}
// The code after signing in changes nothing about where the sign-in leads.
async function secondStep() {
  const accountId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  for (const provider of ["google", "apple", "email"]) {
    reset();
    blankSetupVault = true;
    recovery = { recovered: ["cloud-vault"], failed: [], activeVaultId: "cloud-vault" };
    codeWanted = true;
    if (provider === "email") {
      nodes(await renderEmail(true, accountId))
        .find((n) => n.type === "EmailAuthFlow")
        .props.onFailure(new SecondStepError());
    } else {
      await signIn(accountId, provider);
    }
    const step = nodes(render(true, provider === "email", accountId)).find(
      (n) => n.type === "SecondStep",
    );
    assert.ok(step, provider);
    assert.deepEqual([routes, [...meta], recoveries, toasts], [[], [], 0, []], "nobody is in yet");
    await step.props.run(async () => {
      blankSetupVault = false; // The auth response can register the book.
      await step.props.onSignedIn({ name: "Matee" });
    });
    assert.deepEqual(routes, [
      ...(provider === "email"
        ? [{ dismissTo: { pathname: "/sign-in", params: { profileAccountId: accountId } } }]
        : []),
      { dismissTo: { pathname: "/people/[accountId]", params: { accountId } } },
    ]);
    assert.equal(meta.get("onboarding_auth_method"), provider);
    assert.equal(recoveries, 1, "the account's kaatas come back");
    assert.deepEqual(toasts, [["menu.account.signIn.toast", "success"]]);
  }
  reset();
  console.log("PASS: a second step leads where its sign-in would have led");
}
async function main() {
  appleComesBack();
  await secondStep();
  await ninjaMode();
  settingsSignIn();
  // Apply actions to the installed SDK's actual stack router, including the
  // native GO_BACK action fired by an iOS edge swipe. The selector must remain
  // beneath the email form instead of returning all the way to Home.
  const { StackRouter } = require(
    join(
      dirname(require.resolve("expo-router/package.json")),
      "build/react-navigation/routers/StackRouter.js",
    ),
  );
  const installedStackRouter = StackRouter({ initialRouteName: "index" });
  const stackRouter = {
    // SDK 58's navigator creates the initial state; its router reduces actions.
    getInitialState: (config: { routeNames: string[] }) => ({
      stale: false,
      type: "stack",
      key: "fixture-stack",
      routeKeySeq: 1,
      index: 0,
      routeNames: config.routeNames,
      routes: [{ key: "index-0", name: "index" }],
    }),
    getStateForAction: (state: any, action: any, config: any) => {
      const result = installedStackRouter.getStateForAction(state, action, config);
      return result && typeof result === "object" ? result.state : state;
    },
  };
  const stackOptions = {
    routeNames: [
      "index",
      "sign-in",
      "onboarding/auth",
      "auth/email",
      "person/[id]",
      "people/[accountId]",
      "pro",
    ],
    routeParamList: {},
    routeGetIdList: {},
  };
  for (const redirected of [true, false]) {
    reset();
    let state = stackRouter.getInitialState(stackOptions);
    const provider = redirected ? "sign-in" : "onboarding/auth";
    state = stackRouter.getStateForAction(
      state,
      {
        type: "PUSH",
        payload: { name: provider },
      },
      stackOptions,
    );
    nodes(render(redirected))
      .find((n) => n.props.accessibilityLabel === "onboardingMode.email.title")
      .props.onPress();
    assert.deepEqual(routes, [
      {
        pathname: "/auth/email",
        params: { redirected: redirected ? "1" : "0" },
      },
    ]);
    state = stackRouter.getStateForAction(
      state,
      {
        type: "PUSH",
        payload: { name: "auth/email", params: routes[0].params },
      },
      stackOptions,
    );
    state = stackRouter.getStateForAction(state, { type: "GO_BACK" }, stackOptions);
    assert.equal(
      state.routes[state.index].name,
      provider,
      "a native swipe lands on the auth-method selector in either context",
    );
  }
  let wrapperState: any;
  let wrapperRedirected = "1";
  let wrapperProfileAccountId: string | undefined;
  let wrapperReturnTo: string | undefined;
  const emailRouteModule: any = {};
  new Function(
    "require",
    "exports",
    ts.transpileModule(readFileSync(require.resolve("../../app/auth/email"), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
  )((name: string) => {
    if (name === "../onboarding/auth")
      return {
        AuthScreen: "AuthScreen",
        parseProfileSignInAccountId: out.parseProfileSignInAccountId,
      };
    if (name === "react") return { ...mocks.react, useEffect: (run: () => void) => run() };
    if (name === "expo-router")
      return {
        ...mocks[name],
        useLocalSearchParams: () => ({
          redirected: wrapperRedirected,
          profileAccountId: wrapperProfileAccountId,
          returnTo: wrapperReturnTo,
        }),
        // The real hook returns expo-router's outer slot navigator, whose only
        // route is "__root" with the root Stack nested inside it. Faking the
        // Stack here once hid that the swipe could never be enabled.
        useRootNavigationState: () => ({
          key: "slot",
          index: 0,
          routes: [{ name: "__root", state: wrapperState }],
        }),
        useNavigation: () => ({ getState: () => wrapperState, addListener: () => () => {} }),
      };
    assert.ok(name in mocks, name);
    return mocks[name];
  }, emailRouteModule);
  for (const redirected of [true, false]) {
    wrapperRedirected = redirected ? "1" : "0";
    const provider = redirected ? "sign-in" : "onboarding/auth";
    for (const entry of ["direct", "normal", "already-left"]) {
      reset();
      wrapperState = stackRouter.getInitialState(stackOptions);
      if (entry !== "direct")
        wrapperState = stackRouter.getStateForAction(
          wrapperState,
          {
            type: "PUSH",
            payload: { name: provider },
          },
          stackOptions,
        );
      if (entry !== "already-left")
        wrapperState = stackRouter.getStateForAction(
          wrapperState,
          {
            type: "PUSH",
            payload: { name: "auth/email" },
          },
          stackOptions,
        );
      const tree = emailRouteModule.default();
      assert.equal(tree.props.redirected, redirected);
      assert.equal(tree.props.providerReady, entry === "normal");
      if (entry !== "direct") {
        assert.deepEqual(routes, [], "existing history and a departed route are left alone");
        continue;
      }
      assert.deepEqual(
        routes,
        [`/${provider}`, { pathname: "/auth/email", params: { redirected: wrapperRedirected } }],
        "direct/cold entry rebuilds its provider underneath before enabling gestures",
      );
      wrapperState = stackRouter.getStateForAction(
        wrapperState,
        {
          type: "REPLACE",
          payload: { name: provider },
        },
        stackOptions,
      );
      wrapperState = stackRouter.getStateForAction(
        wrapperState,
        {
          type: "PUSH",
          payload: { name: "auth/email" },
        },
        stackOptions,
      );
      wrapperState = stackRouter.getStateForAction(wrapperState, { type: "GO_BACK" }, stackOptions);
      assert.equal(wrapperState.routes[wrapperState.index].name, provider);
    }
  }
  reset();
  wrapperRedirected = "1";
  wrapperReturnTo = "/pro";
  wrapperState = stackRouter.getStateForAction(
    stackRouter.getInitialState(stackOptions),
    { type: "PUSH", payload: { name: "auth/email" } },
    stackOptions,
  );
  assert.equal(emailRouteModule.default().props.returnTo, "/pro");
  const goldProvider = { pathname: "/sign-in", params: { returnTo: "/pro" } };
  assert.deepEqual(routes, [
    goldProvider,
    { pathname: "/auth/email", params: { redirected: "1", returnTo: "/pro" } },
  ]);
  wrapperReturnTo = undefined;
  for (const openedFromGold of [true, false]) {
    reset();
    const actions = nodes(await renderEmail(true, undefined, "/pro")).find(
      (n) => n.type === "EmailAuthFlow",
    );
    await actions.props.onSignedIn({});
    assert.deepEqual(routes, [{ dismissTo: goldProvider }, { dismissTo: "/pro" }]);
    let state = stackRouter.getInitialState(stackOptions);
    for (const name of [...(openedFromGold ? ["pro"] : []), "sign-in", "auth/email"]) {
      state = stackRouter.getStateForAction(
        state,
        { type: "PUSH", payload: { name } },
        stackOptions,
      );
    }
    for (const { dismissTo } of routes) {
      const pathname = typeof dismissTo === "string" ? dismissTo : dismissTo.pathname;
      state = stackRouter.getStateForAction(
        state,
        { type: "POP_TO", payload: { name: pathname.slice(1) } },
        stackOptions,
      );
    }
    assert.deepEqual(
      state.routes.map((route: { name: string }) => route.name),
      ["index", "pro"],
    );
  }
  const profileAccountId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const profileSignIn = { pathname: "/sign-in", params: { profileAccountId } };
  const profileEmail = {
    pathname: "/auth/email",
    params: { redirected: "1", profileAccountId },
  };
  const profile = { pathname: "/people/[accountId]", params: { accountId: profileAccountId } };
  reset();
  wrapperRedirected = "1";
  wrapperProfileAccountId = profileAccountId;
  wrapperState = stackRouter.getStateForAction(
    stackRouter.getInitialState(stackOptions),
    { type: "PUSH", payload: { name: "auth/email" } },
    stackOptions,
  );
  assert.equal(emailRouteModule.default().props.profileAccountId, profileAccountId);
  assert.deepEqual(
    routes,
    [profileSignIn, profileEmail],
    "the repaired email stack keeps the target",
  );

  for (const provider of ["google", "apple"]) {
    reset();
    await signIn(profileAccountId, provider);
    assert.deepEqual(routes, [{ dismissTo: profile }]);
    assert.equal(meta.get("onboarding_step"), "done");
  }
  reset();
  nodes(render(true, false, profileAccountId))
    .find((node) => node.props.accessibilityLabel === "onboardingMode.email.title")
    .props.onPress();
  assert.deepEqual(routes, [profileEmail]);
  reset();
  nodes(await renderEmail(true, profileAccountId))
    .find((node) => node.props.accessibilityLabel === "common.back")
    .props.onPress();
  assert.deepEqual(routes, [{ dismissTo: profileSignIn }], "email back keeps the profile target");
  reset();
  await nodes(await renderEmail(true, profileAccountId))
    .find((node) => node.type === "EmailAuthFlow")
    .props.onSignedIn({ email: "test@example.com" });
  assert.deepEqual(routes, [{ dismissTo: profileSignIn }, { dismissTo: profile }]);
  let profileStack = stackRouter.getInitialState(stackOptions);
  for (const href of [profile, profileSignIn, profileEmail]) {
    profileStack = stackRouter.getStateForAction(
      profileStack,
      { type: "PUSH", payload: { name: href.pathname.slice(1), params: href.params } },
      stackOptions,
    );
  }
  for (const { dismissTo } of routes) {
    profileStack = stackRouter.getStateForAction(
      profileStack,
      { type: "POP_TO", payload: { name: dismissTo.pathname.slice(1), params: dismissTo.params } },
      stackOptions,
    );
  }
  assert.deepEqual(
    profileStack.routes.map((route: { name: string }) => route.name),
    ["index", "people/[accountId]"],
  );
  reset();
  await signIn("/vault/members");
  assert.deepEqual(routes, [{ dismissTo: "/" }], "arbitrary paths cannot become a return target");
  reset();
  meta.set("pending_invite_token", "member");
  await signIn(profileAccountId);
  assert.deepEqual(routes, [{ pathname: "/invite/[token]", params: { token: "member" } }]);

  // A successful email sign-in removes both auth pages before handing off an
  // existing action, exactly as the single provider route previously did.
  for (const [key, destination] of [
    ["pending_tab_person", { pathname: "/person/[id]", params: { id: "person" } }],
    ["pending_tab_token", { pathname: "/t/[token]", params: { token: "person" } }],
    ["pending_invite_token", { pathname: "/invite/[token]", params: { token: "person" } }],
  ] as const) {
    reset();
    meta.set(key, "person");
    await nodes(await renderEmail(true))
      .find((n) => n.type === "EmailAuthFlow")
      .props.onSignedIn({ email: "test@example.com" });
    assert.deepEqual(routes, [{ dismissTo: "/sign-in" }, destination]);
    assert.equal(meta.get("onboarding_step"), "done");
  }
  reset();
  await nodes(await renderEmail(false))
    .find((n) => n.type === "EmailAuthFlow")
    .props.onSignedIn({ email: "test@example.com" });
  assert.deepEqual(routes, [{ dismissTo: "/onboarding/auth" }, "/onboarding/restore"]);
  for (const redirected of [true, false]) {
    for (const email of [true, false]) {
      reset();
      meta.set("account_id", "account-a");
      meta.set("account_deletion_cancelled", "account-a");
      meta.set("pending_tab_token", "kept-intent");
      if (email) {
        await nodes(await renderEmail(redirected))
          .find((n) => n.type === "EmailAuthFlow")
          .props.onSignedIn({ email: "test@example.com" });
      } else {
        nodes(render(redirected))
          .find((n) => n.props.accessibilityLabel === "onboardingMode.google.title")
          .props.onPress();
        for (let i = 0; i < 20; i++) await Promise.resolve();
      }
      assert.deepEqual(
        routes,
        [
          ...(email ? [{ dismissTo: redirected ? "/sign-in" : "/onboarding/auth" }] : []),
          "/onboarding/restore",
        ],
        "cancelled deletion uses recovery from existing Settings and onboarding auth",
      );
      assert.equal(
        meta.get("pending_tab_token"),
        "kept-intent",
        "recovery does not discard the original action",
      );
      assert.equal(meta.get("onboarding_step"), undefined);
    }
  }
  reset();
  meta.set("account_id", "account-a");
  meta.set("account_deletion_cancelled", "account-b");
  await signIn();
  assert.deepEqual(
    routes,
    [{ dismissTo: "/" }],
    "another account's marker leaves the ordinary existing-account route intact",
  );
  assert.equal(meta.get("account_deletion_cancelled"), "account-b");
  console.log(
    "PASS: native email Back preserves selector, including direct/cold entry; email success replaces both auth routes",
  );
  for (const platform of ["android", "ios"]) {
    mocks["react-native"].Platform.OS = platform;
    for (const available of [true, false]) {
      reset();
      googleAvailable = available;
      appleAvailable = true;
      const providerLabels = nodes(render())
        .filter((n) =>
          /onboardingMode\.(google|apple|email)\.title/.test(n.props.accessibilityLabel),
        )
        .map((n) => n.props.accessibilityLabel);
      assert.deepEqual(
        providerLabels,
        [
          ...(platform === "ios"
            ? ["onboardingMode.apple.title", ...(available ? ["onboardingMode.google.title"] : [])]
            : [
                ...(available ? ["onboardingMode.google.title"] : []),
                "onboardingMode.apple.title",
              ]),
          "onboardingMode.email.title",
        ],
        "the destination retains email, Apple and available Google with platform ordering",
      );
    }
  }
  mocks["react-native"].Platform.OS = "android";
  reset();
  assert.equal(
    nodes(render()).some((n) => n.props.accessibilityLabel === "onboardingMode.offline.title"),
    false,
  );
  assert.equal(
    nodes(render(false)).some((n) => n.props.accessibilityLabel === "onboardingMode.offline.title"),
    true,
  );
  reset();
  blankSetupVault = true;
  recovery = { recovered: ["cloud-vault"], failed: [], activeVaultId: "cloud-vault" };
  meta.set("pending_tab_person", "person");
  await signIn();
  assert.deepEqual(routes, [{ pathname: "/person/[id]", params: { id: "person" } }]);
  assert.equal(meta.get("onboarding_step"), "done");
  assert.equal(preferAnotherVault, undefined);
  assert.equal(
    activeVault,
    "current-vault",
    "recovery must not open this contact in the default book",
  );
  reset();
  self = null;
  meta.set("account_id", "account-a");
  meta.set("pending_tab_token", "invite");
  await signIn();
  assert.deepEqual(routes, ["/onboarding/restore"]);
  assert.equal(meta.get("pending_tab_token"), "invite");
  assert.equal(recoveries, 0, "only the required restore screen starts recovery");
  reset();
  meta.set("pending_invite_token", "member");
  await signIn();
  assert.deepEqual(routes, [{ pathname: "/invite/[token]", params: { token: "member" } }]);
  reset();
  await signIn();
  // Back DOWN to the home screen the sign-in was opened from, never a second
  // home on top of it.
  assert.deepEqual(routes, [{ dismissTo: "/" }]);
  assert.deepEqual(
    toasts,
    [["menu.account.signIn.toast", "success"]],
    "Settings sign-in says it worked",
  );
  for (const provider of ["google", "apple", "email"]) {
    reset();
    blankSetupVault = true;
    recovery = { recovered: ["cloud-vault"], failed: [], activeVaultId: "cloud-vault" };
    if (provider === "email") {
      const flow = nodes(await renderEmail(true)).find((n) => n.type === "EmailAuthFlow");
      await flow.props.run(async () => {
        blankSetupVault = false;
        await flow.props.onSignedIn({});
      });
    } else {
      await nodes(render())
        .find((n) => n.props.accessibilityLabel === `onboardingMode.${provider}.title`)
        .props.onPress();
    }
    assert.equal(preferAnotherVault, "current-vault", `${provider} remembers the blank setup book`);
    assert.equal(activeVault, "cloud-vault", `${provider} opens the recovered book`);
    assert.equal(currencyVault, "cloud-vault");
  }
  reset();
  recovery = { recovered: ["cloud-vault"], failed: [], activeVaultId: "cloud-vault" };
  await signIn();
  assert.equal(preferAnotherVault, undefined);
  assert.equal(activeVault, "current-vault", "an existing book keeps its selection");
  reset();
  blankSetupVault = true;
  inviteDuringRecovery = true;
  recovery = { recovered: ["cloud-vault"], failed: [], activeVaultId: "cloud-vault" };
  await signIn();
  assert.equal(activeVault, "current-vault", "a link received during recovery keeps its context");
  assert.deepEqual(routes, [{ pathname: "/invite/[token]", params: { token: "member" } }]);
  // Some kaatas did not come back: said, not silent (audit #2).
  reset();
  recovery.recovered = ["cloud-vault"];
  recovery.failed = [{ vaultId: "other", error: "timeout" }];
  await signIn();
  assert.deepEqual(toasts, [["restore.toast.partialVaults", "error"]]);
  reset();
  recovery.failed = [{ vaultId: "*", error: "timeout" }];
  await signIn();
  assert.deepEqual(toasts, [["menu.account.signIn.partialToast", "error"]]);
  // Left the page while the kaatas restored: no late jump to another screen.
  reset();
  focused = false;
  await signIn();
  assert.deepEqual(routes, [], "a finish after leaving never navigates");
  assert.equal(meta.get("onboarding_step"), "done", "the restore itself still completes");
  // Apple on Android only when the server's web sign-in is configured.
  reset();
  mocks["react-native"].Platform.OS = "android";
  appleAvailable = false;
  assert.equal(
    nodes(render()).some((n) => n.props.accessibilityLabel === "onboardingMode.apple.title"),
    false,
    "an Apple card that cannot finish is not offered",
  );
  // Fresh /sign-in, onboarding and resumed partial restores share one gate.
  for (const redirected of [true, false]) {
    for (const provider of ["google", "apple", "email"]) {
      for (const pending of [true, false]) {
        reset();
        meta.set("account_id", "account-a");
        if (pending) meta.set("onboarding_restore_account", "account-a");
        else self = null;
        meta.set("pending_invite_token", "first-member");
        if (provider === "email") {
          await nodes(await renderEmail(redirected))
            .find((n) => n.type === "EmailAuthFlow")
            .props.onSignedIn({});
        } else {
          await nodes(render(redirected))
            .find((n) => n.props.accessibilityLabel === `onboardingMode.${provider}.title`)
            .props.onPress();
        }
        assert.deepEqual(routes, [
          ...(provider === "email"
            ? [{ dismissTo: redirected ? "/sign-in" : "/onboarding/auth" }]
            : []),
          "/onboarding/restore",
        ]);
        assert.equal(meta.get("pending_invite_token"), "first-member", "restore owns the handoff");
        assert.equal(meta.get("onboarding_step"), undefined);
        assert.equal(recoveries, 0);
      }
    }
  }
  reset();
  self = null;
  await signIn(profileAccountId);
  assert.deepEqual(routes, [{ pathname: "/onboarding/restore", params: { profileAccountId } }]);
  reset();
  meta.set("account_id", "account-b");
  meta.set("onboarding_restore_account", "account-a");
  await signIn();
  assert.deepEqual(
    routes,
    [{ dismissTo: "/" }],
    "an unrelated marker cannot block an existing account",
  );
  reset();
  const offline = nodes(render(false)).find(
    (n) => n.props.accessibilityLabel === "onboardingMode.offline.title",
  );
  meta.set("account_id", "account-a");
  meta.set("onboarding_restore_account", "account-a");
  await offline.props.onPress();
  assert.deepEqual(routes, ["/onboarding/restore"]);
  assert.equal(meta.get("onboarding_auth_method"), undefined);
  assert.equal(meta.get("onboarding_step"), undefined);
  reset();
  nodes(render(true, false, undefined, "/pro"))
    .find((n) => n.props.accessibilityLabel === "onboardingMode.email.title")
    .props.onPress();
  assert.deepEqual(routes, [
    { pathname: "/auth/email", params: { redirected: "1", returnTo: "/pro" } },
  ]);
  reset();
  const goldEmail = nodes(await renderEmail(true, undefined, "/pro")).find(
    (n) => n.type === "EmailAuthFlow",
  );
  assert.equal(goldEmail.props.returnTo, "/pro");
  await goldEmail.props.onSignedIn({});
  assert.deepEqual(routes, [
    { dismissTo: { pathname: "/sign-in", params: { returnTo: "/pro" } } },
    { dismissTo: "/pro" },
  ]);
  for (const provider of ["google", "apple"]) {
    reset();
    await signIn(undefined, provider, "/pro");
    assert.deepEqual(routes, [{ dismissTo: "/pro" }]);
  }
  reset();
  await signIn(undefined, "google", "https://outside.example/pro");
  assert.deepEqual(routes, [{ dismissTo: "/" }]);
  reset();
  self = null;
  meta.set("account_id", "account-a");
  await signIn(undefined, "google", "/pro");
  assert.deepEqual(routes, ["/onboarding/restore"]);
  assert.equal(await hasGoldSignInReturn(async (key) => meta.get(key) ?? null, "account-a"), true);
  assert.equal(await hasGoldSignInReturn(async (key) => meta.get(key) ?? null, "account-b"), false);
  console.log(
    "PASS: redirect-only sign-in, provider guard, existing and fresh accounts, required recovery, preserved intent and active vault",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
