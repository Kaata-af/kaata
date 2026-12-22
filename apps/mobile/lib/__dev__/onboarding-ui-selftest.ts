// The real onboarding presentation and final handoff, with native/storage
// boundaries only. No account, database, network or build is touched.
import assert from "node:assert/strict";
import { colors } from "../colors";
import { CURRENCIES } from "../currency-catalog";
import type { KaataUse } from "../kaata-use";
import { compileUI, deferred, flattenStyle, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

const uses = ["personal", "hawala", "inventory"] as const;
const phone = compileUI("../phone", {
  "./db": { getAppMeta: async () => null },
  "./digits": require("../digits"),
  "./phone-countries": require("../phone-countries"),
  "libphonenumber-js/core": require("libphonenumber-js/core"),
  "libphonenumber-js/metadata.min.json": require("libphonenumber-js/metadata.min.json"),
}) as typeof import("../phone");

const native = {
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
  StyleSheet: { create: (value: any) => value, hairlineWidth: 1 },
};
const tokens = compileUI("../tokens", {
  "./fonts": {
    fonts: {},
    sansLineHeight: (_size: number, height: number) => height,
    monoLineHeight: (_size: number, height: number) => height,
  },
});
const renderJSX = (type: any, props: any): any =>
  typeof type === "function" ? type(props) : jsx(type, props);
const jsxRuntime = { jsx: renderJSX, jsxs: renderJSX, Fragment: "Fragment" };

function presentation(rtl: boolean) {
  const direction = {
    useIsRTL: () => rtl,
    rowDir: (value: boolean) => ({ flexDirection: value ? "row-reverse" : "row" }),
    textDir: (value: boolean) => ({
      textAlign: value ? "right" : "left",
      writingDirection: value ? "rtl" : "ltr",
    }),
  };
  const i18n = {
    t: (key: string) => (key === "common.back" ? (rtl ? "برگشت" : "Back") : key),
  };
  return {
    direction,
    i18n,
    ui: compileUI("../../components/Onboarding", {
      "react/jsx-runtime": jsxRuntime,
      "@expo/vector-icons": { Ionicons: "Icon" },
      "react-native": native,
      "../lib/colors": { colors },
      "../lib/direction": direction,
      "../lib/i18n": i18n,
      "../lib/tokens": tokens,
      "./LoadingIndicator": { LoadingIndicator: "LoadingIndicator" },
    }),
  };
}

function controls() {
  for (const rtl of [false, true]) {
    const { ui } = presentation(rtl);
    let returns = 0;
    const header = ui.OnboardingHeader({ onBack: () => returns++ });
    const back = nodes(header).find((node) => node.type === "Pressable")!;
    const style = flattenStyle(back.props.style({ pressed: false }));
    const icon = nodes(back).find((node) => node.type === "Icon")!;
    assert.equal(flattenStyle(header.props.style).flexDirection, rtl ? "row-reverse" : "row");
    assert.equal(style.flexDirection, rtl ? "row-reverse" : "row", "Back mirrors its own content");
    assert.equal(icon.props.name, rtl ? "chevron-forward" : "chevron-back");
    assert.ok(style.minWidth >= 44 && style.minHeight >= 44, "Back has a complete touch target");
    assert.equal(back.props.accessibilityLabel, rtl ? "برگشت" : "Back");
    assert.equal(back.props.accessibilityRole, "button");
    back.props.onPress();
    assert.equal(returns, 1);

    const disabled = nodes(ui.OnboardingHeader({ onBack: () => {}, disabled: true })).find(
      (node) => node.type === "Pressable",
    )!;
    assert.equal(disabled.props.disabled, true);
    assert.equal(disabled.props.accessibilityState.disabled, true);
    assert.ok(!nodes(ui.OnboardingHeader({})).some((node) => node.type === "Pressable"));

    for (const variant of ["primary", "outline", "ghost"]) {
      for (const loading of [false, true]) {
        const action = ui.OnboardingAction({
          label: "Continue",
          onPress: () => {},
          variant,
          loading,
        });
        const actionStyle = flattenStyle(action.props.style({ pressed: false }));
        assert.ok(actionStyle.minHeight >= 44, "Every action clears the touch floor");
        assert.equal(action.props.accessibilityState.busy, loading);
        assert.equal(action.props.disabled, loading);
        assert.equal(action.props.accessibilityState.disabled, loading);
        const label = nodes(action).find((node) => node.type === "Text")!;
        const indicator = nodes(action).find((node) => node.type === "LoadingIndicator");
        assert.equal(label.props.children, "Continue", "Loading retains the label and its height");
        assert.equal(label.props.numberOfLines, undefined, "Long translations can wrap");
        if (loading) {
          assert.equal(indicator?.props.decorative, true);
          const style = flattenStyle(indicator?.props.style);
          assert.equal(style.position, "absolute");
          assert.equal(style[rtl ? "right" : "left"], 16);
        } else assert.equal(indicator, undefined);
        if (variant !== "ghost") {
          assert.notEqual(flattenStyle(label.props.style).color, actionStyle.backgroundColor);
        }
      }
    }
    const disabledAction = ui.OnboardingAction({
      label: "Continue",
      onPress: () => {},
      disabled: true,
    });
    assert.equal(disabledAction.props.disabled, true);
  }
}

async function backupSetupConsent() {
  const hooks = uiHooks();
  const { direction, i18n } = presentation(true);
  const requests: unknown[][] = [];
  let statuses = {};
  let refresh: (() => void) | undefined;
  const Setup = compileUI("../../components/PersonalBackupSetup", {
    "react/jsx-runtime": jsxRuntime,
    "@expo/vector-icons": { Ionicons: "Icon" },
    react: hooks.react,
    "expo-router": {
      useFocusEffect: (effect: () => void | (() => void)) => hooks.react.useEffect(effect, [effect]),
    },
    "react-native": { ...native, AppState: { currentState: "active" }, Platform: { OS: "ios" } },
    "../lib/colors": { colors },
    "../lib/db-tx": { getAccountIdSync: () => null, onAccountIdentityChanged: () => () => {} },
    "../lib/direction": direction,
    "../lib/format": { formatTimestamp: String },
    "../lib/i18n": i18n,
    "../lib/tokens": tokens,
    "../lib/personal-cloud-backup": {
      isPersonalCloudBackupSupported: () => true,
      shouldOfferPersonalCloudBackup: async () => true,
      readPersonalCloudBackupStatuses: async () => statuses,
      subscribePersonalCloudBackup: (listener: () => void) => {
        refresh = listener;
        return () => { refresh = undefined; };
      },
      enablePersonalCloudBackup: async (destination: string, accountId: string | null) => {
        requests.push([destination, accountId]);
        if (destination === "googleDrive") return false;
        statuses = { icloudDrive: { connection: { id: "icloud" }, pending: true, savedAt: 100 } };
        refresh?.();
        return true;
      },
    },
    "./Button": { Button: "BackupProviderButton" },
    "./Toast": { useToast: () => ({ push: () => assert.fail("Onboarding uses inline backup status") }) },
  }).PersonalBackupSetup;
  const render = () => hooks.render(() => Setup({ placement: "onboarding" }));
  const providerButton = (icon: string) => nodes(hooks.tree).find((node) =>
    node.type === "BackupProviderButton" && node.props.icon === icon,
  )!;
  render();
  await settleUI();
  render();
  assert.deepEqual(requests, [], "showing the offer in Ninja never connects a provider");
  providerButton("logo-google").props.onPress();
  await settleUI();
  render();
  assert.ok(providerButton("logo-google"), "cancelled consent leaves the offer available");
  providerButton("logo-apple").props.onPress();
  await settleUI();
  render();
  assert.deepEqual(requests, [["googleDrive", null], ["icloudDrive", null]]);
  assert.ok(nodes(hooks.tree).some((node) => node.props.children === "backups.backupQueued"));
  assert.ok(!nodes(hooks.tree).some((node) => node.props.children === "backups.backupSaved"));
  hooks.unmount();
}

function successFixture(
  options: {
    rtl?: boolean;
    name?: string;
    storedName?: string;
    pending?: string;
    failRead?: boolean;
    failBackupDismiss?: boolean;
    accountId?: string;
    waitForToken?: Promise<void>;
  } = {},
) {
  const hooks = uiHooks();
  const { ui, direction, i18n } = presentation(options.rtl ?? false);
  const meta = new Map<string, string>([
    ["pending_tab_token", options.pending ?? ""],
    ["pending_tab_currency", "USD"],
  ]);
  const writes: [string, string][] = [];
  const routes: unknown[] = [];
  const backupDismissals: (string | null)[] = [];
  let tokenReads = 0;
  let vaultCreations = 0;
  const Screen = compileUI("../../app/onboarding/success", {
    "react/jsx-runtime": jsxRuntime,
    react: hooks.react,
    "@expo/vector-icons": { Ionicons: "Icon" },
    "expo-router": {
      useRouter: () => ({ replace: (value: unknown) => routes.push(value) }),
      useLocalSearchParams: () => ({ name: options.name }),
    },
    "react-native": native,
    "react-native-safe-area-context": { SafeAreaView: "SafeArea" },
    "../../components/Onboarding": ui,
    "../../components/PersonalBackupSetup": { PersonalBackupSetup: "PersonalBackupSetup" },
    "../../lib/auth": {
      captureCurrentSession: async () => ({ accountId: options.accountId ?? null, jwt: "session" }),
      applyForCurrentSession: async (_session: unknown, run: () => Promise<unknown>) => run(),
    },
    "../../lib/sign-in-destination": require("../sign-in-destination"),
    "../../lib/db-tx": { getAccountIdSync: () => options.accountId ?? null },
    "../../lib/personal-cloud-backup": {
      dismissPersonalCloudBackupOffer: async (accountId: string | null) => {
        backupDismissals.push(accountId);
        if (options.failBackupDismiss) throw new Error("Synthetic backup preference failure");
      },
    },
    "../../lib/colors": { colors },
    "../../lib/direction": direction,
    "../../lib/i18n": i18n,
    "../../lib/tokens": tokens,
    "../../lib/db": {
      getLocalSelf: async () => ({ shop_name: options.storedName }),
      getAppMeta: async (key: string) => {
        if (key === "pending_tab_token") {
          tokenReads++;
          if (options.waitForToken) await options.waitForToken;
          if (options.failRead) throw new Error("Synthetic read failure");
        }
        return meta.get(key) ?? null;
      },
      setAppMeta: async (key: string, value: string) => {
        writes.push([key, value]);
        meta.set(key, value);
      },
      createSelfProfile: async () => vaultCreations++,
    },
  }).default;
  const render = () => hooks.render(Screen);
  render();
  return {
    hooks,
    meta,
    writes,
    routes,
    backupDismissals,
    render,
    backupSetup: () => nodes(hooks.tree).find((node) => node.type === "PersonalBackupSetup")!,
    action: (label = "onboardingSuccess.cta") =>
      nodes(hooks.tree).find((node) => node.props.accessibilityLabel === label)!,
    get tokenReads() {
      return tokenReads;
    },
    get vaultCreations() {
      return vaultCreations;
    },
    flush: async () => {
      await settleUI();
      render();
    },
  };
}

function kaataFixture(
  options: {
    rtl?: boolean;
    pending?: string;
    stashedCurrency?: string;
    preview?: Promise<{ tab: { currency: string } }>;
    groupCurrencies?: string[];
    fullName?: string;
    phone?: string | null;
    identityReady?: Promise<void>;
  } = {},
) {
  const hooks = uiHooks();
  const { ui, direction } = presentation(options.rtl ?? false);
  const i18n = {
    getLocale: () => (options.rtl ? "fa" : "en"),
    t: (key: string, values?: Record<string, string | number>) =>
      values ? `${key} ${Object.values(values).join(" ")}` : key,
  };
  const handlers = new Set<() => boolean>();
  const routes: unknown[] = [];
  const creations: unknown[][] = [];
  const meta = new Map<string, string>([
    ["onboarding_self_name", options.fullName ?? "Ahmad"],
    [
      "onboarding_self_phone",
      options.phone === undefined ? "+93700000001" : (options.phone ?? ""),
    ],
    ["pending_tab_token", options.pending ?? ""],
    ["pending_tab_currency", options.stashedCurrency ?? ""],
  ]);
  if (options.phone === null) meta.delete("onboarding_self_phone");
  let createGate: Promise<void> | null = null;
  const accountPhones: unknown[] = [];
  let failBack = false;
  const router = { replace: (route: unknown) => routes.push(route) };
  const currency = {
    CURRENCIES,
    DEFAULT_CURRENCY: "AFN",
    getCurrencyName: (code: string) => code,
    getCurrencyLabel: (code: string) => code,
    currencyNeedsPrecisionHint: (code: string) => code === "KWD",
  };
  const Screen = compileUI("../../app/onboarding/kaata", {
    "react/jsx-runtime": jsxRuntime,
    react: hooks.react,
    "@expo/vector-icons": { Ionicons: "Icon" },
    "expo-router": {
      useRouter: () => router,
      useFocusEffect: (effect: () => any) => hooks.react.useEffect(effect, [effect]),
    },
    "react-native": {
      ...native,
      Keyboard: { dismiss: () => {} },
      KeyboardAvoidingView: "KeyboardAvoidingView",
      TextInput: "TextInput",
      Platform: { OS: "android" },
      BackHandler: {
        addEventListener: (_event: string, handler: () => boolean) => {
          handlers.add(handler);
          return { remove: () => handlers.delete(handler) };
        },
      },
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeArea" },
    "../../components/Onboarding": ui,
    "../../components/FormField": { FormField: "FormField" },
    "../../components/EnabledCurrenciesSheet": { EnabledCurrenciesSheet: "EnabledCurrenciesSheet" },
    "../../lib/kaata-use": { KAATA_USES: uses },
    "../../lib/colors": { colors },
    "../../lib/direction": { ...direction, bidiIsolate: (value: string) => `\u2068${value}\u2069` },
    "../../lib/i18n": i18n,
    "../../lib/tokens": tokens,
    "../../lib/auth": {
      getSessionJWT: async () => (options.pending ? "jwt" : null),
      updateAccountPhone: async (value: unknown) => {
        accountPhones.push(value);
      },
    },
    "../../lib/currency": currency,
    "../../lib/use-initial-currencies": compileUI("../use-initial-currencies", {
      "./pro": { hasGold: () => false },
      "./receipt-method": require("../receipt-method"),
      react: hooks.react,
      "./currency": currency,
      "./i18n": i18n,
      "./currency-settings": require("../currency-settings"),
    }),
    "../../lib/db": {
      getAppMeta: async (key: string) => {
        if (key === "onboarding_self_name" || key === "onboarding_self_phone")
          await options.identityReady;
        return meta.get(key) ?? null;
      },
      setAppMeta: async (key: string, value: string) => {
        if (failBack && key === "onboarding_step" && value === "profile")
          throw new Error("Synthetic Back failure");
        meta.set(key, value);
      },
      createSelfProfile: async (...args: unknown[]) => {
        creations.push(args);
        if (createGate) await createGate;
      },
    },
    "../../lib/phone": phone,
    "../../lib/event-log": { EventSigningUnavailableError: class extends Error {} },
    "../../lib/tabs/link": {
      fetchSharedInvitation: async () => {
        if (options.groupCurrencies)
          return { kind: "group", group: { currencies: options.groupCurrencies }, tabs: [] };
        if (options.preview) return { kind: "tab", ...(await options.preview) };
        throw new Error("No invitation");
      },
    },
    "../../lib/use-onboarding-keyboard-scroll": {
      useOnboardingKeyboardScroll: () => ({
        scrollProps: {},
        focusInput: () => {},
        blurInput: () => {},
      }),
    },
  }).default;
  const render = () => hooks.render(Screen);
  const useChoice = (value: KaataUse) =>
    nodes(hooks.tree).find(
      (node) =>
        node.props.accessibilityRole === "radio" &&
        node.props.accessibilityLabel === `kaataUse.${value}`,
    )!;
  render();
  return {
    hooks,
    routes,
    creations,
    accountPhones,
    meta,
    handlers,
    render,
    useChoice,
    chooseUseCase: (value: KaataUse) => {
      useChoice(value).props.onPress();
      render();
    },
    back: () => nodes(hooks.tree).find((node) => node.props.accessibilityLabel === "Back")!,
    create: () =>
      nodes(hooks.tree).find((node) => node.props.accessibilityLabel === "onboardingKaata.submit")!,
    field: () => nodes(hooks.tree).find((node) => node.type === "FormField")!,
    currencySheet: () => nodes(hooks.tree).find((node) => node.type === "EnabledCurrenciesSheet")!,
    currencyField: () =>
      nodes(hooks.tree).find(
        (node) =>
          node.type === "Pressable" &&
          node.props.accessibilityLabel?.startsWith("vaultSettings.currencies.label"),
      )!,
    gate: (promise: Promise<void>) => {
      createGate = promise;
    },
    failBack: (value: boolean) => {
      failBack = value;
    },
    flush: async () => {
      await settleUI();
      render();
    },
  };
}

async function main() {
  controls();
  await backupSetupConsent();
  for (const rtl of [false, true]) {
    const success = successFixture({ rtl, name: "Ahmad Grocery" });
    await success.flush();
    const icon = nodes(success.hooks.tree).find(
      (node) => node.props.name === "checkmark-circle-outline",
    )!;
    assert.ok(icon, "Success renders a recognizable outlined confirmation");
    assert.notEqual(icon.props.color, colors.bgDefault, "The confirmation contrasts with the page");
    assert.ok(nodes(success.hooks.tree).some((node) => node.props.children === "Ahmad Grocery"));
    success.action().props.onPress();
    await success.flush();
    assert.deepEqual(success.routes, ["/"]);
    assert.deepEqual(success.backupDismissals, [null], "continuing before the offer loads also finishes setup");
    assert.deepEqual(success.writes, [], "Confirmation does not create or rewrite a kaata");
    assert.equal(success.vaultCreations, 0);
  }

  const skippedBackup = successFixture({ pending: "shared-ledger" });
  assert.equal(skippedBackup.backupSetup().props.placement, "onboarding");
  skippedBackup.backupSetup().props.onOfferChange(true);
  skippedBackup.render();
  assert.deepEqual(skippedBackup.backupDismissals, [], "the offer waits for the user's choice");
  const skip = skippedBackup.action("common.notNow");
  skippedBackup.backupSetup().props.onConnectingChange(true);
  skip.props.onPress();
  skippedBackup.render();
  assert.deepEqual(skippedBackup.routes, [], "a queued skip cannot race provider authorization");
  assert.equal(skippedBackup.action("common.notNow").props.disabled, true);
  skippedBackup.backupSetup().props.onConnectingChange(false);
  skippedBackup.render();
  skippedBackup.action("common.notNow").props.onPress();
  await skippedBackup.flush();
  assert.deepEqual(skippedBackup.backupDismissals, [null], "Ninja skipping suppresses the Home offer");
  assert.deepEqual(skippedBackup.routes, [{ pathname: "/t/[token]", params: { token: "shared-ledger" } }]);

  const backupPreferenceFailure = successFixture({ failBackupDismiss: true, accountId: "account-a" });
  backupPreferenceFailure.backupSetup().props.onOfferChange(true);
  backupPreferenceFailure.render();
  backupPreferenceFailure.action("common.notNow").props.onPress();
  await backupPreferenceFailure.flush();
  assert.deepEqual(backupPreferenceFailure.backupDismissals, ["account-a"]);
  assert.deepEqual(backupPreferenceFailure.routes, ["/"], "a preference write cannot block access to the new kaata");

  const { rememberGoldSignInReturn, hasGoldSignInReturn } = require("../sign-in-destination");
  for (const account of ["account-a", "account-b"]) {
    const gold = successFixture({ accountId: account });
    await rememberGoldSignInReturn(async (key: string, value: string) => { gold.meta.set(key, value); }, "account-a");
    gold.action().props.onPress();
    await gold.flush();
    assert.deepEqual(gold.routes, [account === "account-a" ? "/pro" : "/"]);
    assert.equal(
      await hasGoldSignInReturn(async (key: string) => gold.meta.get(key) ?? null, "account-a"),
      account !== "account-a",
    );
    gold.hooks.unmount();
  }

  const pendingRead = deferred<void>();
  const linked = successFixture({ pending: "shared-ledger", waitForToken: pendingRead.promise });
  const continueButton = linked.action();
  continueButton.props.onPress();
  continueButton.props.onPress();
  linked.render();
  assert.equal(linked.tokenReads, 1, "Repeated taps consume an invitation only once");
  assert.equal(linked.action().props.disabled, true);
  pendingRead.resolve();
  await linked.flush();
  assert.deepEqual(linked.routes, [{ pathname: "/t/[token]", params: { token: "shared-ledger" } }]);
  assert.deepEqual(linked.writes, [
    ["pending_tab_token", ""],
    ["pending_tab_currency", ""],
  ]);
  assert.equal(linked.vaultCreations, 0);

  const restoredName = successFixture({ name: "  ", storedName: "نام دکان" });
  await restoredName.flush();
  assert.ok(nodes(restoredName.hooks.tree).some((node) => node.props.children === "نام دکان"));

  const fallback = successFixture({ failRead: true });
  fallback.action().props.onPress();
  await fallback.flush();
  assert.deepEqual(fallback.routes, ["/"], "A missing optional invitation never traps setup");
  assert.equal(fallback.vaultCreations, 0);

  const lateRead = deferred<void>();
  const abandoned = successFixture({ name: "Ready kaata", waitForToken: lateRead.promise });
  abandoned.action().props.onPress();
  abandoned.hooks.unmount();
  lateRead.resolve();
  await settleUI();
  assert.deepEqual(
    abandoned.routes,
    [],
    "A completed old callback cannot reopen a departed screen",
  );
  assert.equal(abandoned.hooks.lateWrites, 0);

  for (const raw of [
    null,
    "",
    "+9312345",
    "+9991234567",
    "call +93700123456",
    "0412345678",
  ]) {
    const ready = deferred<void>();
    const invalid = kaataFixture({
      phone: raw,
      identityReady: ready.promise,
      pending: "keep-invitation",
      preview: Promise.resolve({ tab: { currency: "AFN" } }),
    });
    invalid.chooseUseCase("personal");
    await invalid.create().props.onPress();
    assert.deepEqual(
      invalid.creations,
      [],
      "creation waits for the saved identity to load",
    );
    ready.resolve();
    await invalid.flush();
    await invalid.flush();
    assert.deepEqual(
      invalid.routes,
      ["/onboarding/profile"],
      `draft ${raw} returns for correction`,
    );
    assert.equal(invalid.meta.get("onboarding_step"), "profile");
    await invalid.create().props.onPress();
    await invalid.flush();
    assert.deepEqual(
      invalid.creations,
      [],
      "invalid required phone never creates a self or ledger",
    );
    assert.deepEqual(
      invalid.accountPhones,
      [],
      "no invalid or empty phone is sent to the account",
    );
    assert.equal(invalid.meta.get("onboarding_self_name"), "Ahmad");
    assert.equal(
      invalid.meta.get("onboarding_self_phone") ?? null,
      raw,
      "the draft is preserved for correction",
    );
    assert.equal(invalid.meta.get("pending_tab_token"), "keep-invitation");
    invalid.hooks.unmount();
  }
  for (const validPhone of ["+93700000001", "+61412345678", "+390236601832"]) {
    const valid = kaataFixture({ phone: validPhone });
    await valid.flush();
    assert.deepEqual(
      valid.routes,
      [],
      "a valid saved international identity is ready to finish",
    );
    valid.chooseUseCase("inventory");
    valid.field().props.onChangeText("Resumed shop");
    valid.render();
    await valid.create().props.onPress();
    assert.deepEqual(valid.creations, [
      ["Ahmad", "Resumed shop", validPhone, "AFN", ["AFN"], "inventory"],
    ]);
    assert.deepEqual(valid.accountPhones, [validPhone]);
    assert.equal(valid.meta.get("onboarding_step"), "done");
    assert.deepEqual(valid.routes, [
      { pathname: "/onboarding/success", params: { name: "Resumed shop" } },
    ]);
    valid.hooks.unmount();
  }

  for (const fullName of ["ژ", "نعمت", "Ahmad Farid Saafi"]) {
    const personal = kaataFixture({ fullName });
    personal.meta.set("onboarding_pending_name", "Old provider name");
    await personal.flush();
    personal.chooseUseCase("personal");
    assert.equal(personal.field(), undefined);
    await personal.create().props.onPress();
    assert.deepEqual(
      personal.creations,
      [[fullName, fullName, "+93700000001", "AFN", ["AFN"], "personal"]],
      "Personal uses the confirmed profile verbatim, including a single name",
    );
    personal.hooks.unmount();
  }

  for (const rtl of [false, true]) {
    const fullName = rtl ? "احمد فرید صافی" : "Ahmad Farid Saafi";
    const personal = kaataFixture({
      rtl,
      fullName: `  ${fullName}  `,
      pending: "g_shared",
      groupCurrencies: ["USD", "AFN"],
    });
    await personal.flush();
    const group = nodes(personal.hooks.tree).find(
      (node) => node.props.accessibilityRole === "radiogroup",
    )!;
    assert.equal(group.props.accessibilityLabel, "onboardingKaata.title");
    assert.deepEqual(
      nodes(group)
        .filter((node) => node.props.accessibilityRole === "radio")
        .map((node) => node.props.accessibilityLabel),
      uses.map((value) => `kaataUse.${value}`),
    );
    for (const value of uses) {
      const choice = personal.useChoice(value);
      const style = flattenStyle(choice.props.style({ pressed: false }));
      assert.equal(style.flexDirection, rtl ? "row-reverse" : "row");
      assert.ok(style.minHeight >= 44);
      assert.equal(choice.props.accessibilityState.checked, false);
      assert.equal(choice.props.accessibilityHint, `kaataUse.${value}.hint`);
      assert.ok(
        nodes(choice).some((node) => node.props.children === choice.props.accessibilityHint),
      );
    }
    assert.equal(personal.field(), undefined, "the business name waits for a business choice");
    assert.equal(personal.create().props.disabled, true);
    await personal.create().props.onPress();
    assert.deepEqual(personal.creations, [], "an answer is required");

    personal.chooseUseCase("inventory");
    assert.equal(personal.useChoice("inventory").props.accessibilityState.checked, true);
    assert.equal(personal.field().props.required, true);
    personal.field().props.onChangeText("   ");
    personal.render();
    assert.equal(personal.create().props.disabled, true);
    await personal.create().props.onPress();
    personal.render();
    assert.equal(personal.field().props.error, "onboardingKaata.name.required");
    personal.field().props.onChangeText("Shop draft");
    personal.render();
    const staleBusinessSubmit = personal.create().props.onPress;
    personal.chooseUseCase("personal");
    await staleBusinessSubmit();
    assert.deepEqual(personal.creations, [], "a stale Create tap cannot save a hidden shop name");
    assert.equal(personal.useChoice("personal").props.accessibilityState.checked, true);
    assert.equal(personal.useChoice("inventory").props.accessibilityState.checked, false);
    assert.equal(personal.field(), undefined, "Personal hides the business field");
    assert.ok(
      nodes(personal.hooks.tree).some((node) => node.props.children === `\u2068${fullName}\u2069`),
      "the full personal name appears as a read-only preview",
    );
    assert.equal(personal.create().props.disabled, false);
    assert.deepEqual(personal.creations, [], "users can still change currencies before creation");
    await personal.create().props.onPress();
    assert.deepEqual(
      personal.creations,
      [[fullName, fullName, "+93700000001", "USD", ["USD", "AFN"], "personal"]],
      "the saved name replaces any hidden draft and keeps the invitation currencies",
    );
    assert.deepEqual(personal.routes, [
      { pathname: "/onboarding/success", params: { name: fullName } },
    ]);
    assert.equal(personal.meta.get("pending_tab_token"), "g_shared");
    assert.equal(personal.meta.get("onboarding_step"), "done");
    personal.hooks.unmount();
  }

  for (const rtl of [false, true]) {
    const draft = kaataFixture({ rtl });
    await draft.flush();
    draft.chooseUseCase("inventory");
    draft.field().props.onChangeText("Shop");
    draft.render();
    assert.equal(
      nodes(draft.hooks.tree).filter((node) => node.type === "EnabledCurrenciesSheet").length,
      1,
      "the enabled currencies and default share one settings sheet",
    );
    assert.ok(!nodes(draft.hooks.tree).some((node) => node.type === "CurrencyPickerSheet"));
    const submit = draft.create().props.onPress;
    draft.currencyField().props.onPress();
    draft.render();
    const cancelledDraft = draft.currencySheet().props;
    assert.equal(cancelledDraft.visible, true);
    assert.equal(draft.currencyField().props.accessibilityState.expanded, true);
    assert.equal(cancelledDraft.saving, false);
    assert.equal(cancelledDraft.isRTL, rtl);
    assert.equal(cancelledDraft.options.length, CURRENCIES.length);
    assert.equal(cancelledDraft.defaultCurrency, "AFN");
    assert.deepEqual(cancelledDraft.selected, ["AFN"]);
    cancelledDraft.onToggle("INVALID");
    cancelledDraft.onToggle("AFN");
    cancelledDraft.onSetDefault("USD");
    draft.render();
    assert.equal(
      draft.currencySheet().props.defaultCurrency,
      "AFN",
      "only selected codes can be starred",
    );
    assert.deepEqual(draft.currencySheet().props.selected, ["AFN"], "the default cannot be removed");
    cancelledDraft.onToggle("USD");
    cancelledDraft.onSetDefault("USD");
    draft.render();
    assert.equal(draft.currencySheet().props.defaultCurrency, "USD");
    assert.ok(!draft.currencyField().props.accessibilityLabel.includes("USD"));
    await submit();
    assert.equal(draft.creations.length, 0, "Create cannot skip an open currency draft");
    cancelledDraft.onDismiss();
    draft.render();
    assert.equal(draft.currencySheet().props.visible, false);
    draft.currencyField().props.onPress();
    draft.render();
    cancelledDraft.onToggle("EUR");
    cancelledDraft.onSetDefault("EUR");
    cancelledDraft.onSave();
    cancelledDraft.onDismiss();
    draft.render();
    const reopened = draft.currencySheet().props;
    assert.equal(reopened.visible, true, "callbacks from an old sheet cannot close a new one");
    assert.equal(reopened.defaultCurrency, "AFN");
    assert.deepEqual(
      reopened.selected,
      ["AFN"],
      "cancel discards edits and old callbacks are ignored",
    );
    reopened.onToggle("USD");
    reopened.onSetDefault("USD");
    reopened.onToggle("USD");
    reopened.onToggle("AFN");
    reopened.onToggle("EUR");
    draft.render();
    assert.deepEqual(
      draft.currencySheet().props.selected,
      ["USD", "EUR"],
      "same-frame taps can remove the old default but cannot remove the new one",
    );
    draft.currencySheet().props.onSave();
    draft.render();
    assert.equal(draft.currencySheet().props.visible, false);
    const savedLabel = draft.currencyField().props.accessibilityLabel;
    assert.ok(savedLabel.includes("vaultSettings.currencies.selectedCount 2"));
    assert.ok(savedLabel.includes("vaultSettings.currencies.defaultSummary \u2068USD\u2069"));
    assert.ok(savedLabel.includes("\u2068EUR\u2069"));
    assert.ok(!savedLabel.includes("AFN"));
    draft.currencyField().props.onPress();
    draft.render();
    draft.currencySheet().props.onSetDefault("EUR");
    draft.currencySheet().props.onToggle("USD");
    draft.render();
    assert.equal([...draft.handlers][0](), true);
    draft.render();
    assert.equal(draft.currencySheet().props.visible, false);
    assert.deepEqual(draft.routes, [], "Back dismisses the currency picker before leaving setup");
    assert.equal(draft.currencySheet().props.defaultCurrency, "USD");
    assert.deepEqual(draft.currencySheet().props.selected, ["USD", "EUR"]);
    draft.currencyField().props.onPress();
    draft.render();
    draft.currencySheet().props.onToggle("KWD");
    draft.currencySheet().props.onSave();
    draft.render();
    assert.ok(
      nodes(draft.hooks.tree).some((node) => node.props.children === "currency.precisionHint"),
      "a nondefault three-decimal currency still shows Kaata’s two-decimal limit",
    );
    draft.hooks.unmount();
  }

  const preset = kaataFixture({
    pending: "shared",
    stashedCurrency: "USD",
    preview: Promise.resolve({ tab: { currency: "EUR" } }),
  });
  await preset.flush();
  await preset.flush();
  assert.equal(preset.currencySheet().props.defaultCurrency, "EUR");
  assert.deepEqual(preset.currencySheet().props.selected, ["EUR"]);
  assert.ok(
    preset.currencyField().props.accessibilityLabel.includes("EUR"),
    "the latest preview replaces the stashed currency before editing",
  );
  preset.hooks.unmount();
  const groupPreset = kaataFixture({ pending: "g_shared", groupCurrencies: ["USD", "AFN"] });
  await groupPreset.flush();
  await groupPreset.flush();
  assert.equal(groupPreset.currencySheet().props.defaultCurrency, "USD");
  assert.deepEqual(groupPreset.currencySheet().props.selected, ["USD", "AFN"]);
  groupPreset.chooseUseCase("inventory");
  groupPreset.field().props.onChangeText("Shared shop");
  groupPreset.render();
  const staleCreate = groupPreset.create().props.onPress;
  groupPreset.chooseUseCase("hawala");
  await staleCreate();
  assert.deepEqual(groupPreset.creations, [], "a queued tap cannot save the old tab layout");
  assert.equal(groupPreset.useChoice("hawala").props.accessibilityState.checked, true);
  assert.equal(groupPreset.useChoice("inventory").props.accessibilityState.checked, false);
  assert.equal(groupPreset.field().props.required, true);
  assert.equal(groupPreset.field().props.value, "Shared shop");
  await groupPreset.create().props.onPress();
  assert.deepEqual(groupPreset.creations, [
    ["Ahmad", "Shared shop", "+93700000001", "USD", ["USD", "AFN"], "hawala"],
  ]);
  groupPreset.hooks.unmount();
  {
    const codes = CURRENCIES.slice(0, 69).map(({ code }) => code);
    const largeGroup = kaataFixture({
      pending: "g_large",
      groupCurrencies: ["ZZZ", ...codes],
    });
    await largeGroup.flush();
    await largeGroup.flush();
    assert.equal(largeGroup.currencySheet().props.defaultCurrency, codes[0]);
    assert.equal(largeGroup.meta.get("pending_tab_currency"), codes[0]);
    assert.deepEqual(
      largeGroup.currencySheet().props.selected,
      codes.filter((code) => !["XAU", "XAG", "AUM", "AGM"].includes(code)).slice(0, 64),
      "only supported free invitation codes use a slot in the 64-currency limit",
    );
    largeGroup.hooks.unmount();
  }
  {
    const latePreset = deferred<{ tab: { currency: string } }>();
    const editing = kaataFixture({ pending: "shared", preview: latePreset.promise });
    await editing.flush();
    editing.currencyField().props.onPress();
    editing.render();
    editing.currencySheet().props.onToggle("EUR");
    latePreset.resolve({ tab: { currency: "USD" } });
    await editing.flush();
    assert.equal(
      editing.currencySheet().props.defaultCurrency,
      "AFN",
      "opening the currency picker takes ownership before a late preset resolves",
    );
    assert.deepEqual(editing.currencySheet().props.selected, ["AFN", "EUR"]);
    assert.equal(editing.currencySheet().props.visible, true);
    editing.currencySheet().props.onDismiss();
    await editing.flush();
    assert.equal(
      editing.currencySheet().props.defaultCurrency,
      "AFN",
      "dismissing still preserves the user's currency intent",
    );
    assert.deepEqual(editing.currencySheet().props.selected, ["AFN"]);
    editing.hooks.unmount();
  }

  const saved = kaataFixture();
  await saved.flush();
  saved.chooseUseCase("inventory");
  saved.field().props.onChangeText("  Family kaata  ");
  saved.render();
  saved.currencyField().props.onPress();
  saved.render();
  const sheet = saved.currencySheet().props;
  sheet.onToggle("USD");
  sheet.onSetDefault("USD");
  sheet.onToggle("IRT");
  sheet.onSave();
  const committing = deferred<void>();
  saved.gate(committing.promise);
  const create = saved.create(),
    staleBack = saved.back(),
    staleCurrencyField = saved.currencyField(),
    staleNameChange = saved.field().props.onChangeText;
  const created = create.props.onPress();
  create.props.onPress();
  await staleBack.props.onPress();
  assert.equal([...saved.handlers][0](), true);
  saved.render();
  assert.equal(saved.back().props.disabled, true);
  sheet.onToggle("EUR");
  sheet.onSetDefault("EUR");
  sheet.onSave();
  staleCurrencyField.props.onPress();
  saved.chooseUseCase("personal");
  assert.equal(saved.useChoice("inventory").props.accessibilityState.checked, true);
  for (const value of uses) assert.equal(saved.useChoice(value).props.disabled, true);
  staleNameChange("Changed while saving");
  saved.render();
  assert.equal(saved.currencySheet().props.visible, false);
  assert.equal(saved.currencyField().props.disabled, true);
  assert.equal(saved.field().props.value, "  Family kaata  ");
  assert.deepEqual(
    saved.creations,
    [["Ahmad", "Family kaata", "+93700000001", "USD", ["AFN", "USD", "IRT"], "inventory"]],
    "Create immediately after Save keeps all selected currencies and the starred default",
  );
  assert.deepEqual(
    saved.routes,
    [],
    "Create and either Back path cannot navigate against each other",
  );
  committing.resolve();
  await created;
  assert.deepEqual(saved.routes, [
    { pathname: "/onboarding/success", params: { name: "Family kaata" } },
  ]);
  assert.equal(saved.meta.get("onboarding_step"), "done");

  const pendingSubmission = deferred<{ tab: { currency: string } }>();
  const submittedPreset = kaataFixture({ pending: "shared", preview: pendingSubmission.promise });
  await submittedPreset.flush();
  submittedPreset.chooseUseCase("personal");
  const submission = deferred<void>();
  submittedPreset.gate(submission.promise);
  const pendingCreation = submittedPreset.create().props.onPress();
  pendingSubmission.resolve({ tab: { currency: "USD" } });
  await submittedPreset.flush();
  assert.equal(
    submittedPreset.currencySheet().props.defaultCurrency,
    "AFN",
    "a late preset cannot change a submitted form",
  );
  assert.deepEqual(submittedPreset.creations[0].slice(3), ["AFN", ["AFN"], "personal"]);
  const afterUnmountCreate = submittedPreset.create().props.onPress;
  const afterUnmountSheet = submittedPreset.currencySheet().props;
  submittedPreset.hooks.unmount();
  afterUnmountCreate();
  afterUnmountSheet.onToggle("USD");
  afterUnmountSheet.onSave();
  afterUnmountSheet.onDismiss();
  submission.resolve();
  await pendingCreation;
  await settleUI();
  assert.deepEqual(
    submittedPreset.routes,
    [],
    "an unmounted creation cannot redirect another screen",
  );
  assert.equal(submittedPreset.hooks.lateWrites, 0);

  const retryBack = kaataFixture();
  await retryBack.flush();
  retryBack.chooseUseCase("personal");
  retryBack.failBack(true);
  await retryBack.back().props.onPress();
  retryBack.render();
  assert.equal(retryBack.back().props.disabled, false);
  assert.ok(nodes(retryBack.hooks.tree).some((node) => node.props.children === "entry.saveFailed"));
  retryBack.failBack(false);
  assert.equal([...retryBack.handlers][0](), true);
  await retryBack.flush();
  assert.deepEqual(retryBack.routes, ["/onboarding/profile"]);
  assert.equal(retryBack.meta.get("onboarding_self_name"), "Ahmad");
  console.log(
    "PASS onboarding in both scripts, personal, hawala and inventory choices, accessible actions, stable loading, multi-currency drafts and creation, visible success and single-use shared-ledger handoff",
  );
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
