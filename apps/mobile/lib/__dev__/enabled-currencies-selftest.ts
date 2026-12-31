import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { compileUI, deferred, flattenStyle, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";
import * as scope from "../currency-scope";
import * as settings from "../currency-settings";
import { Mutex } from "../util/mutex";
import { CURRENCIES, searchCurrencies } from "../currency-catalog";
import { ltrIsolate } from "../bidi";
import { ExportScopeError } from "../export/options";

const exportCopy = compileUI("../export-copy", { "./i18n": { getLocale: () => "en" } });
const exportFeedback = compileUI("../export-feedback", {
  "./export/options": { ExportScopeError },
  "./export-copy": exportCopy,
});

function currencyRow(tree: any, code: string) {
  const mounted = nodes(tree).find(
    (node) =>
      node.type === "View" &&
      [node.props.children]
        .flat()
        .some(
          (child: any) =>
            child?.props?.accessibilityRole === "checkbox" &&
            child.props.accessibilityLabel.startsWith(code + " "),
        ),
  );
  if (mounted) return mounted;
  // Native virtualization mounts a requested offscreen item on demand. Keep
  // the normal test tree bounded while exercising that item's real handlers.
  const list = nodes(tree).find((node) => node.type === "FlatList");
  const index = list?.props.data.findIndex((item: any) => item.code === code) ?? -1;
  return index < 0 ? undefined : list!.props.renderItem({ item: list!.props.data[index], index });
}

function currencyCheckbox(tree: any, code: string) {
  return nodes(currencyRow(tree, code)).find((node) => node.props.accessibilityRole === "checkbox");
}

function defaultAction(tree: any, code: string) {
  const row = currencyRow(tree, code);
  return [row?.props.children]
    .flat()
    .find((child: any) => child?.props?.accessibilityRole === "button");
}

function fixture(rialVersion: string | null = null) {
  let exportFailure: Error | null = null;
  const store = new Database(":memory:");
  store.exec(`CREATE TABLE vaults(id TEXT PRIMARY KEY,name TEXT,currency TEXT,legacy_currency TEXT,default_entry_currency TEXT,archived_at INTEGER,updated_at INTEGER,vault_trust_anchor_pubkey TEXT);
    CREATE TABLE vault_settings(vault_id TEXT,key TEXT,value TEXT,hlc_pms INTEGER,hlc_l INTEGER,hlc_did TEXT,updated_at INTEGER,PRIMARY KEY(vault_id,key));
    CREATE TABLE vault_members_mirror(vault_id TEXT,revoked_at INTEGER);
    CREATE TABLE users(id TEXT PRIMARY KEY,display_name TEXT,phone_e164 TEXT);
    CREATE TABLE relationships(vault_id TEXT,user_b_id TEXT,archived_at INTEGER);
    CREATE TABLE entries(id TEXT,currency TEXT,amount_afn REAL);
    INSERT INTO vaults VALUES('v','Shop','AFN','AFN','AFN',NULL,1,'anchor');
    INSERT INTO entries VALUES('old-usd','USD',123.45);`);
  let account: string | null = "owner",
    binding = 1,
    role = "owner",
    clock = 100;
  let beforeApply: (() => void | Promise<void>) | null = null;
  let keyboardDismisses = 0;
  const projectionMutex = new Mutex();
  let afterEnabledRead: (() => void) | null = null;
  let delayRawRead = false;
  let remoteQueued: Promise<void> = Promise.resolve();
  let viewport = { height: 800, top: 24, fontScale: 1 };
  let beforeDiscovery: (() => void) | null = null;
  let discoveryReads = 0;
  const authored: any[] = [],
    toasts: string[] = [];
  const session = () => ({
    accountId: account,
    jwt: account ? `jwt-${account}` : null,
    bindingVersion: binding,
  });
  const auth = {
    captureCurrentSession: async () => session(),
    applyForUnchangedLocalSession: async (expected: any, work: any) => {
      assert.equal(expected.accountId, account, "stale account must not write");
      assert.equal(expected.bindingVersion, binding, "stale binding must not write");
      return work();
    },
  };
  const tx: any = {
    getFirstAsync: async (sql: string, ...args: any[]) => {
      if (
        delayRawRead &&
        sql === "SELECT value FROM vault_settings WHERE vault_id=? AND key='enabled_currencies'"
      ) {
        delayRawRead = false;
        await settleUI();
      }
      return store.prepare(sql).get(...args) ?? null;
    },
    getAllAsync: async (sql: string, ...args: any[]) => store.prepare(sql).all(...args),
    runAsync: async (sql: string, ...args: any[]) => store.prepare(sql).run(...args),
  };
  const dbTx = {
    getDb: async () => tx,
    isLimitedVault: () => false,
    getAccountIdSync: () => account,
    getActiveVaultIdSync: () => "v",
    getActiveVaultIdSyncMaybe: () => "v",
    getInstallIdSync: () => "device",
    getLocalSelfUserIdSync: () => "self",
  };
  const projection = compileUI("../projection/vault_settings", {
    "../hlc": require("../hlc"),
    "../currency-settings": settings,
  });
  const eventLog = compileUI("../event-log", {
    "expo-crypto": { randomUUID },
    "./db-tx": dbTx,
    "./mesh/device-key": {},
    "./event-sig": {},
    "./money": require("../money"),
    "./money-sql": require("../money-sql"),
    "./tabs/errors": require("../tabs/errors"),
    "./tabs/history": require("../tabs/history"),
    "./entry-date": require("../entry-date"),
    "./transaction-model": require("../transaction-model"),
    "./customer-note": require("../customer-note"),
    "./currency-scope": scope,
    "./currency-settings": settings,
    "./projection": {
      AtomicEventRejectionError: class extends Error {},
      applyLocalEventsAtomically: async (events: any[], options: any) =>
        projectionMutex.runExclusive(async () => {
          await beforeApply?.();
          store.exec("SAVEPOINT currency_settings_ui");
          try {
            await options.preflight?.(tx);
            if (role !== "owner") throw new Error("owner permission required");
            for (const event of events) {
              event.hlc = { pms: ++clock, l: 0, did: "device" };
              event.appended_at = clock;
              await projection.applyVaultSettingSet(tx, event);
            }
            store.exec("RELEASE currency_settings_ui");
            authored.push(...events);
          } catch (error) {
            store.exec("ROLLBACK TO currency_settings_ui");
            store.exec("RELEASE currency_settings_ui");
            throw error;
          }
        }),
      applyEvent: async (event: any, options: any) =>
        projectionMutex.runExclusive(async () => {
          await beforeApply?.();
          await options.preflightAbort?.(tx);
          if (role !== "owner")
            return {
              applied: false,
              reason: "role_gate",
              role_gate: {
                reason: "insufficient_role",
                current_role: role,
                required_role: "owner",
              },
            };
          event.hlc = { pms: ++clock, l: 0, did: "device" };
          event.appended_at = clock;
          await projection.applyVaultSettingSet(tx, event);
          authored.push(event);
          return { applied: true };
        }),
    },
  });
  const currency = compileUI("../currency", {
    "./db": {
      getAppMeta: async () => null,
      setAppMeta: async () => {},
      listLedgerCurrencies: async (vaultId: string) => {
        assert.equal(vaultId, "v", "historical choices stay scoped to the requested book");
        discoveryReads++;
        const row = store
          .prepare("SELECT currency,legacy_currency,default_entry_currency FROM vaults WHERE id=?")
          .get(vaultId) as any;
        const used = (
          store.prepare("SELECT DISTINCT currency FROM entries ORDER BY currency").all() as {
            currency: string;
          }[]
        ).map((row) => row.currency);
        beforeDiscovery?.();
        return [...new Set([row.default_entry_currency, row.legacy_currency, ...used])];
      },
    },
    "./db-tx": dbTx,
    "./i18n": { getLocale: () => "en" },
    "./bidi": require("../bidi"),
    react: {},
    "./currency-scope": scope,
    "./currency-settings": settings,
    "./currency-catalog": require("../currency-catalog"),
  }) as typeof import("../currency");
  const router = compileUI("../vault-router", {
    "./auth": auth,
    "./db-tx": dbTx,
    "./effective-account": {},
    "./event-log": eventLog,
    "./vault-api": {},
    "./ownership-transfer-readiness": {},
    "./currency-settings": settings,
    "./currency-scope": scope,
  }) as typeof import("../vault-router");
  const billLinks = compileUI("../bill-link-settings", {
    "./i18n": { getShareLangPref: async () => "auto" },
    "./bill-template": require("../bill-template"),
    "./auth": auth,
    "./db-tx": dbTx,
    "./event-log": eventLog,
    "./projection": { applyEventMutex: projectionMutex },
  }) as typeof import("../bill-link-settings");
  const hooks = uiHooks();
  const sheetHooks = uiHooks();
  const rowRenders = new Map<string, number>();
  const memoCache = new Map<any, Map<string, { props: any; tree: any }>>();
  const memo = (component: (props: any) => any, compare?: (before: any, next: any) => boolean) => ({
    component,
    compare:
      compare ??
      ((before: any, next: any) =>
        Object.keys(before).length === Object.keys(next).length &&
        Object.keys(before).every((key) => Object.is(before[key], next[key]))),
  });
  const renderRow = (element: any, key: string): any => {
    if (!element?.type?.component) return element;
    const descriptor = element.type;
    const cached = memoCache.get(descriptor) ?? new Map();
    memoCache.set(descriptor, cached);
    const previous = cached.get(key);
    if (previous && descriptor.compare(previous.props, element.props)) return previous.tree;
    rowRenders.set(key, (rowRenders.get(key) ?? 0) + 1);
    const result = descriptor.component(element.props);
    cached.set(key, { props: element.props, tree: result });
    return result;
  };
  const nativeScroll = { native: "currency-scroll" };
  let bridgedScroll: unknown;
  const listResets: unknown[] = [];
  const nativeList = {
    getNativeScrollRef: () => nativeScroll,
    scrollToOffset: (options: unknown) => listResets.push(options),
  };
  const dragScrollProps = {
    ref: (value: unknown) => {
      bridgedScroll = value;
    },
  };
  let listRef: ((list: any) => void) | undefined;
  const materializeList = (node: any): any => {
    if (Array.isArray(node)) return node.map(materializeList);
    if (!node?.props) return node;
    if (node.type !== "FlatList")
      return { ...node, props: { ...node.props, children: materializeList(node.props.children) } };
    const props = node.props;
    if (listRef !== props.ref) {
      listRef?.(null);
      listRef = props.ref;
      listRef?.(nativeList);
    }
    const renderItem = (info: any) =>
      renderRow(props.renderItem(info), props.keyExtractor(info.item));
    return {
      ...node,
      props: {
        ...props,
        renderItem,
        children: [
          props.ListHeaderComponent,
          ...(props.data.length
            ? props.data
                .slice(0, props.initialNumToRender)
                .map((item: any, index: number) => renderItem({ item, index }))
            : [props.ListEmptyComponent]),
        ],
      },
    };
  };
  const surfaceModule = compileUI(
    "../../components/SheetSurface",
    {
      "react/jsx-runtime": { jsx, jsxs: jsx },
      "react-native": {
        View: "View",
        Platform: { OS: "ios" },
        StyleSheet: { create: (style: any) => style, flatten: flattenStyle },
        useWindowDimensions: () => viewport,
      },
      "react-native-safe-area-context": {
        SafeAreaView: "SafeAreaView",
        useSafeAreaInsets: () => ({ top: viewport.top, bottom: 12, left: 0, right: 0 }),
      },
    },
    { __DEV__: false },
  );
  const Sheet = compileUI("../../components/EnabledCurrenciesSheet", {
    "../lib/receipt-method": require("../receipt-method"),
    "../lib/currency-settings": settings,
    react: { ...sheetHooks.react, memo },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-native": {
      Animated: { View: "AnimatedView" },
      Modal: "Modal",
      Pressable: "Pressable",
      FlatList: "FlatList",
      StyleSheet: { create: (s: any) => s, absoluteFill: {}, hairlineWidth: 1 },
      Text: "Text",
      TextInput: "TextInput",
      View: "View",
      useWindowDimensions: () => viewport,
    },
    "./SheetSurface": surfaceModule,
    "./SearchKeyboardMotion": { SearchKeyboardFrame: "SearchKeyboardFrame" },
    "./Button": { Button: "Button" },
    "./ProtectedModal": { ProtectedModal: "Modal" },
    "./SheetBackdrop": { SheetBackdrop: "SheetBackdrop" },
    "./SheetHandle": { SheetHandle: "SheetHandle" },
    "../lib/use-overlay-animation": {
      useOverlayAnimation: (visible: boolean) => ({ rendered: visible, opacity: 1, position: {} }),
    },
    "../lib/use-sheet-drag": {
      useSheetDrag: (_visible: boolean, _position: any, onDismiss: any) => ({
        dismiss: onDismiss,
        translateY: 0,
        surfacePanHandlers: {},
        panHandlers: {},
        scrollProps: dragScrollProps,
      }),
    },
    "../lib/colors": require("../colors"),
    "../lib/fonts": { fonts: {} },
    "../lib/direction": { ltrIsolate, rowDir: () => ({}), textDir: () => ({}) },
    "../lib/i18n": { getLocale: () => "en", t: (key: string) => key },
    "../lib/currency-catalog": { searchCurrencies },
    "../lib/tokens": { icon: { row: 22 } },
    "../lib/design-tokens": {
      SETTINGS_ROW_MIN_HEIGHT: 52,
      SETTINGS_ROW_PADDING_X: 20,
      SETTINGS_ROW_PADDING_Y: 12,
      SETTINGS_SHEET_TOP_RADIUS: 20,
    },
  }).EnabledCurrenciesSheet;
  const componentNames = [
    "ExportSheet",
    "Button",
    "ConfirmDialog",
    "CurrencyPickerSheet",
    "FormField",
    "BillMessageEditor",
    "CustomerBillLanguages",
    "OptionSheet",
    "ScreenLoading",
  ];
  const mocks: Record<string, any> = Object.fromEntries(
    componentNames.map((name) => [`../../components/${name}`, { [name]: name }]),
  );
  Object.assign(mocks, {
    "../../lib/credit-policy": { KAATA_DEFAULT_ROUTE_ID: "default" },
    "../../components/RialSettings": { RialSettings: "RialSettings" },
    "../../components/EnabledCurrenciesSheet": { EnabledCurrenciesSheet: Sheet },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "expo-router": {
      useFocusEffect: (effect: any) => hooks.react.useEffect(effect, []),
      useLocalSearchParams: () => ({ id: "v" }),
      useRouter: () => ({ back() {}, push() {}, replace() {} }),
    },
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-native": {
      ActivityIndicator: "ActivityIndicator",
      KeyboardAvoidingView: "KeyboardAvoidingView",
      Platform: { OS: "android" },
      Keyboard: {
        dismiss: () => {
          keyboardDismisses++;
        },
      },
      Pressable: "Pressable",
      ScrollView: "ScrollView",
      StyleSheet: { create: (s: any) => s },
      Text: "Text",
      View: "View",
      Switch: "Switch",
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "../../components/SettingsScreen": Object.fromEntries(
      ["EmptyHint", "NavRow", "ScreenHeader", "SectionGap", "SectionHeader"].map((name) => [
        name,
        name,
      ]),
    ),
    "../../components/Toast": {
      queuePendingToast() {},
      useToast: () => ({ push: (text: string) => toasts.push(text) }),
    },
    "../../lib/event-log": eventLog,
    "../../lib/vault-router": router,
    "../../lib/bill-link-settings": billLinks,
    "../../lib/auth": auth,
    "../../lib/colors": require("../colors"),
    "../../lib/design-tokens": require("../design-tokens"),
    "../../lib/db-tx": { ...dbTx, getActiveVaultId: async () => "v" },
    "../../lib/currency": {
      ...currency,
      getEnabledCurrencies: async (vaultId: string) => {
        const selected = await currency.getEnabledCurrencies(vaultId);
        const callback = afterEnabledRead;
        afterEnabledRead = null;
        callback?.();
        return selected;
      },
    },
    "../../lib/projection": { applyEventMutex: projectionMutex },
    "../../lib/db": {
      getAppMeta: async (key: string) => key === "rial_version:v" ? rialVersion : account,
      countArchivedPeople: async () => 0,
    },
    "../../lib/members-store": { warmMembers: async () => {} },
    "../../lib/home-scope": { customerScope: () => null },
    "../../lib/removed-people": { readRemovedList: async () => null },
    "../../lib/use-leave-kaata": { useLeaveKaata: () => ({ ask() {}, dialogs: null }) },
    "../../lib/export": {
      exportVaultReport: async () => {
        if (exportFailure) throw exportFailure;
        return null;
      },
      savedMessage: () => null,
    },
    "../../lib/export-feedback": exportFeedback,
    "../../lib/direction": {
      bidiIsolate: (s: string) => s,
      rowDir: () => ({}),
      textDir: () => ({}),
      useIsRTL: () => false,
    },
    "../../lib/fonts": { fonts: {} },
    "../../lib/i18n": {
      getLocale: () => "en",
      t: (key: string, args?: Record<string, unknown>) =>
        args ? `${key}:${JSON.stringify(args)}` : key,
    },
    "../../lib/tokens": { icon: { row: 22 } },
    "../../lib/use-vault-role": {
      useVaultRole: () => role,
      readVaultRole: async () => role,
      useVaultPermission: () => role === "owner",
    },
    "../../constants/env": { SOLO_STORE_MODE: true },
  });
  const screen = compileUI("../../app/vault/settings", mocks).default;
  const sheetProps = () => nodes(hooks.tree).find((node) => node.type === Sheet)!.props;
  const renderSheet = (props: any) => {
    const tree = sheetHooks.render(() => Sheet(props));
    if (!tree) {
      listRef?.(null);
      listRef = undefined;
      memoCache.clear();
      return null;
    }
    return materializeList(tree);
  };
  const sheetTree = () => renderSheet(sheetProps());
  const checkbox = (code: string) => currencyCheckbox(sheetTree(), code)!;
  const button = (label: string) =>
    nodes(sheetTree()).find((node) => node.type === "Button" && node.props.label === label)!;
  const field = () =>
    nodes(hooks.tree).find(
      (node) => node.type === "NavRow" && node.props.label === "vaultSettings.currencies.label",
    )!;
  return {
    store,
    tx,
    currency,
    router,
    billLinks,
    projection,
    eventLog,
    authored,
    hooks,
    screen,
    checkbox,
    button,
    field,
    sheetProps,
    sheetMounted: () => nodes(hooks.tree).some((node) => node.type === Sheet),
    sheetTree,
    renderSheet,
    rowRenders,
    listResets,
    nativeScroll,
    bridgedScroll: () => bridgedScroll,
    keyboardDismisses: () => keyboardDismisses,
    setViewport: (height: number, top: number, fontScale: number) => {
      viewport = { height, top, fontScale };
    },
    queueDuringBaseline: (work: () => void) => {
      delayRawRead = true;
      afterEnabledRead = () => {
        remoteQueued = projectionMutex.runExclusive(async () => work());
      };
    },
    remoteQueued: () => remoteQueued,
    session,
    toasts,
    setExportFailure: (error: Error | null) => {
      exportFailure = error;
    },
    setRole: (next: string) => {
      role = next;
    },
    changeSession: () => {
      account = "other";
      binding++;
    },
    beforeApply: (work: (() => void | Promise<void>) | null) => {
      beforeApply = work;
    },
    discoveryReads: () => discoveryReads,
    beforeDiscovery: (work: (() => void) | null) => {
      beforeDiscovery = work;
    },
  };
}

function checkSearchAndLimit() {
  const picker = fixture();
  let selected: readonly string[] = Object.freeze(["AFN", "USD"]);
  const initialSelection = selected;
  const toggles: string[] = [];
  const defaults: string[] = [];
  let saves = 0;
  let props = {
    visible: true,
    options: [
      ...CURRENCIES.map((item) => ({ code: item.code, label: item.name, symbol: item.symbol })),
      { code: "ZZZ", label: "Historical unit", symbol: "old" },
    ],
    selected,
    defaultCurrency: "AFN",
    onSetDefault(code: string) {
      defaults.push(code);
      props = { ...props, defaultCurrency: code };
    },
    onToggle: (code: string) => {
      toggles.push(code);
      selected = selected.includes(code)
        ? selected.filter((item) => item !== code)
        : [...selected, code];
      props = { ...props, selected };
    },
    onSave: () => {
      saves++;
    },
    onDismiss() {},
    saving: false,
    isRTL: false,
  };
  let tree = picker.renderSheet(props);
  const search = (value: string) => {
    nodes(tree)
      .find((node) => node.type === "TextInput")!
      .props.onChangeText(value);
    tree = picker.renderSheet(props);
  };
  const checks = () => nodes(tree).filter((node) => node.props.accessibilityRole === "checkbox");
  const checkbox = (code: string) => currencyCheckbox(tree, code)!;
  const list = () => nodes(tree).find((node) => node.type === "FlatList")!;
  for (const code of ["AFN", "USD", "AUD", "IRT", "IRR"]) {
    const option = props.options.find((item) => item.code === code)!;
    assert.deepEqual(
      nodes(currencyRow(tree, code))
        .filter((node) => node.type === "Text")
        .map((node) => node.props.children),
      [option.label, ltrIsolate(code)],
      `${code} has one currency identifier beside its name, without an extra symbol`,
    );
  }
  assert.equal(
    list().props.data.length,
    CURRENCIES.length + 1,
    "all catalog and existing historical options remain available",
  );
  assert.equal(checks().length, 10, "the initial native window mounts a bounded set of real rows");
  assert.equal(
    picker.bridgedScroll(),
    picker.nativeScroll,
    "sheet dragging tracks the native list host",
  );
  const retainedListRef = list().props.ref;
  assert.equal(nodes(tree).find((node) => node.type === "TextInput")!.props.autoFocus, undefined);
  search("Canada");
  assert.equal(
    list().props.ref,
    retainedListRef,
    "filtering retains the native scroll ref callback",
  );
  assert.ok(
    picker.listResets.length > 0,
    "changing the query returns the native list to its first result",
  );
  assert.ok(checkbox("CAD"), "country aliases find currencies in the enabled-currency list");
  assert.equal(checkbox("AFN"), undefined, "nonmatching default is filtered visually only");
  assert.equal(props.selected, initialSelection);
  assert.equal(saves, 0);
  assert.deepEqual(toggles, [], "search never toggles hidden selections");
  search(CURRENCIES.find((item) => item.code === "CAD")!.nameFa);
  assert.ok(checkbox("CAD"), "Dari catalog names are searchable in the English interface");
  search("ایران");
  assert.ok(checkbox("IRT") && checkbox("IRR"), "both Iranian units are selectable");
  search("تومن");
  assert.ok(checkbox("IRT"));
  assert.equal(checkbox("IRR"), undefined);
  search("troy ounce");
  assert.ok(checkbox("XAU") && checkbox("XAG"), "gold and silver are independently selectable");
  assert.equal(checkbox("XAU").props.disabled, false);
  assert.equal(checkbox("XAG").props.disabled, false);
  search("A$");
  assert.ok(checkbox("AUD"), "Symbol search still finds a currency without displaying it twice");
  search("Historical unit");
  assert.ok(checkbox("ZZZ"), "an existing code outside the catalog remains searchable");
  search("nothing matches this currency");
  assert.equal(checks().length, 0);
  assert.ok(nodes(tree).some((node) => node.props.children === "currency.noMatch"));
  assert.deepEqual(props.selected, ["AFN", "USD"]);
  props = { ...props, visible: false };
  assert.equal(picker.renderSheet(props), null);
  props = { ...props, visible: true };
  tree = picker.renderSheet(props);
  assert.equal(nodes(tree).find((node) => node.type === "TextInput")!.props.value, "");
  assert.equal(
    list().props.data.length,
    CURRENCIES.length + 1,
    "reopening restores the complete choices without changing the draft",
  );
  assert.equal(checks().length, 10);
  assert.equal(
    defaultAction(tree, "EUR"),
    undefined,
    "unchecked currencies have no default action",
  );
  const retainedUsdToggle = checkbox("USD").props.onPress;
  const usdStar = defaultAction(tree, "USD")!;
  assert.equal(usdStar.props.accessibilityState.selected, false);
  assert.ok(flattenStyle(usdStar.props.style).minHeight >= 44);
  assert.ok(flattenStyle(usdStar.props.style).minWidth >= 44);
  usdStar.props.onPress();
  retainedUsdToggle();
  assert.deepEqual(toggles, [], "a new default is protected before the parent rerenders");
  tree = picker.renderSheet(props);
  assert.equal(defaultAction(tree, "USD")!.props.accessibilityState.selected, true);
  defaultAction(tree, "AFN")!.props.onPress();
  tree = picker.renderSheet(props);
  const removedUsdStar = defaultAction(tree, "USD")!.props.onPress;
  checkbox("USD").props.onPress();
  removedUsdStar();
  assert.deepEqual(
    defaults,
    ["USD", "AFN"],
    "a synchronously unchecked currency cannot become default",
  );
  tree = picker.renderSheet(props);
  checkbox("USD").props.onPress();
  tree = picker.renderSheet(props);
  toggles.length = 0;
  selected = Object.freeze(CURRENCIES.slice(0, 63).map((item) => item.code));
  props = { ...props, selected };
  tree = picker.renderSheet(props);
  const add64 = checkbox(CURRENCIES[63].code).props.onPress;
  const add65 = checkbox(CURRENCIES[64].code).props.onPress;
  add64();
  add65();
  assert.equal(props.selected.length, 64);
  assert.deepEqual(
    toggles,
    [CURRENCIES[63].code],
    "rapid taps cannot forward the 65th choice to the parent",
  );
  assert.deepEqual(
    initialSelection,
    ["AFN", "USD"],
    "the component never mutates controlled arrays",
  );
  tree = picker.renderSheet(props);
  assert.equal(checkbox(CURRENCIES[64].code).props.disabled, true);
  assert.ok(nodes(tree).some((node) => node.props.children === "vaultSettings.currencies.limit"));
  const locked = checkbox("AFN");
  assert.equal(locked.props.disabled, true);
  locked.props.onPress();
  assert.equal(toggles.length, 1, "default cannot be removed even by a retained callback");
  checkbox(CURRENCIES[1].code).props.onPress();
  tree = picker.renderSheet(props);
  assert.equal(props.selected.length, 63);
  search(CURRENCIES[64].code);
  assert.equal(checkbox(CURRENCIES[64].code).props.disabled, false);
  checkbox(CURRENCIES[64].code).props.onPress();
  tree = picker.renderSheet(props);
  assert.equal(props.selected.length, 64, "removing a currency frees one slot");
  assert.equal(saves, 0, "all checkbox choices remain draft-only");
  nodes(tree)
    .find((node) => node.type === "Button" && node.props.label === "vaultSettings.name.save")!
    .props.onPress();
  assert.equal(saves, 1, "explicit Save remains available while the list is filtered");
  search("");
  let busy = false;
  const acceptToggle = props.onToggle;
  selected = Object.freeze(CURRENCIES.slice(0, 63).map((item) => item.code));
  props = {
    ...props,
    selected,
    onSave() {
      busy = true;
    },
    onToggle(code: string) {
      if (!busy) acceptToggle(code);
    },
  };
  tree = picker.renderSheet(props);
  const refusedAddition = checkbox(CURRENCIES[63].code).props.onPress;
  nodes(tree)
    .find((node) => node.type === "Button" && node.props.label === "vaultSettings.name.save")!
    .props.onPress();
  refusedAddition();
  assert.equal(props.selected.length, 63, "the busy parent rejects the retained checkbox action");
  busy = false;
  props = { ...props };
  tree = picker.renderSheet(props);
  checkbox(CURRENCIES[64].code).props.onPress();
  assert.ok(
    props.selected.includes(CURRENCIES[64].code),
    "a parent render after failed Save clears an unacknowledged checkbox reservation",
  );
  assert.equal(props.selected.length, 64);
  picker.store.close();
}

async function checkBillLinkSettings() {
  type SettingsFixture = ReturnType<typeof fixture>;
  const toggle = (f: SettingsFixture) =>
    nodes(f.hooks.tree).find(
      (node) => node.type === "Switch" && node.props.testID === "vault-bill-links",
    )!;
  const settle = async (f: SettingsFixture) => {
    for (let i = 0; i < 3; i++) {
      await settleUI();
      f.hooks.render();
    }
  };
  const load = async (f: SettingsFixture) => {
    const read = f.tx.getFirstAsync;
    f.tx.getFirstAsync = async (sql: string, ...args: any[]) =>
      sql.includes("COUNT(*)") ? { n: 1 } : read(sql, ...args);
    f.hooks.render(f.screen);
    await settle(f);
  };
  const close = (f: SettingsFixture) => {
    f.hooks.unmount();
    f.store.close();
  };

  {
    const f = fixture();
    await load(f);
    const row = (label: string) =>
      nodes(f.hooks.tree).find((n) => n.type === "NavRow" && n.props.label === label)!.props;
    const languageRow = () => row("settings.messageLang.label");
    const messageRow = () => row("vaultSettings.billMessage.label");
    assert.ok(nodes(f.hooks.tree).some((n) => n.props.label === "vaultSettings.section.bills"));
    assert.equal(languageRow().trailing, "settings.messageLang.option.auto");
    languageRow().onPress();
    f.hooks.render();
    const picker = nodes(f.hooks.tree).find((n) => n.type === "OptionSheet" && n.props.visible)!;
    assert.deepEqual(picker.props.options.map((o: any) => o.key), ["auto", "ask", "fa", "ps", "en"]);
    picker.props.onSelect("ps");
    picker.props.onSelect("en");
    await settle(f);
    assert.equal(languageRow().trailing, "settings.language.option.ps");
    assert.equal(f.authored.length, 1);
    assert.deepEqual(f.authored[0].payload, { key: "bill_language", value: "ps" });
    messageRow().onPress();
    f.hooks.render();
    const editor = nodes(f.hooks.tree).find((n) => n.type === "BillMessageEditor")!.props;
    assert.equal(editor.initialLanguage, "ps");
    await editor.onSave("ps", "سلام {name}", "");
    editor.onSaved();
    await settle(f);
    assert.deepEqual(await f.billLinks.getBillPreferences("v"), {
      language: "ps",
      messages: { ps: "سلام {name}" },
    });
    assert.equal(f.toasts.at(-1), "vaultSettings.billMessage.saved");
    assert.equal(nodes(f.hooks.tree).some((n) => n.type === "BillMessageEditor"), false);
    f.store.exec(`INSERT INTO users VALUES ('a','Sara',NULL),('b','Sara','+93700000000');
      INSERT INTO relationships VALUES ('v','a',NULL),('v','b',NULL);`);
    row("vaultSettings.billCustomers.label").onPress();
    f.hooks.render();
    const customers = nodes(f.hooks.tree).find((n) => n.type === "CustomerBillLanguages")!.props;
    assert.equal(customers.vaultId, "v");
    assert.equal(customers.defaultLabel, "settings.language.option.ps");
    const [, sara] = await f.billLinks.getBillCustomers("v");
    await customers.onSave(sara, "fa");
    assert.deepEqual(f.authored.at(-1).payload, { key: "bill_language:b", value: "fa" });
    assert.equal((await f.billLinks.getBillPreferences("v", "a")).language, "ps");
    assert.equal((await f.billLinks.getBillPreferences("v", "b")).language, "fa");
    assert.equal(languageRow().trailing, "settings.language.option.ps");
    f.setRole("viewer");
    f.hooks.render();
    await assert.rejects(customers.onSave({ ...sara, language: "fa" }, "en"));
    assert.equal((await f.billLinks.getBillPreferences("v", "b")).language, "fa");
    close(f);
  }

  {
    const f = fixture();
    await load(f);
    assert.equal(await f.billLinks.getBillLinksEnabled("v"), true);
    assert.equal(
      toggle(f).props.value,
      true,
      "An existing Kaata without a preference keeps bill links on",
    );
    assert.equal(toggle(f).props.accessibilityRole, "switch");
    assert.equal(toggle(f).props.accessibilityLabel, "vaultSettings.billLinks.label");
    assert.equal(toggle(f).props.accessibilityHint, "vaultSettings.billLinks.hint");
    assert.equal(toggle(f).props.accessibilityState.checked, true);
    assert.equal(toggle(f).props.disabled, false);
    assert.equal(f.authored.length, 0, "Loading the default does not author a setting");
    const pending = deferred<void>();
    let attempts = 0;
    f.beforeApply(() => {
      attempts++;
      return pending.promise;
    });
    const retainedChange = toggle(f).props.onValueChange;
    retainedChange(false);
    retainedChange(false);
    retainedChange(true);
    f.hooks.render();
    assert.equal(toggle(f).props.value, false, "The switch immediately shows its pending value");
    assert.equal(toggle(f).props.disabled, true);
    assert.equal(toggle(f).props.accessibilityState.busy, true);
    await settle(f);
    assert.equal(attempts, 1, "Rapid toggles reserve one signed-setting operation before rerender");
    assert.equal(
      (
        f.store
          .prepare("SELECT value FROM vault_settings WHERE vault_id='v' AND key='share_bill_links'")
          .get() as { value: string } | undefined
      )?.value,
      undefined,
      "Pending optimistic UI does not persist early",
    );
    assert.equal(f.authored.length, 0);
    pending.resolve();
    await settle(f);
    assert.equal(await f.billLinks.getBillLinksEnabled("v"), false);
    assert.equal(toggle(f).props.value, false);
    assert.equal(toggle(f).props.disabled, false);
    assert.equal(toggle(f).props.accessibilityState.busy, false);
    assert.equal(f.authored.length, 1);
    assert.equal(f.authored[0].vault_id, "v");
    assert.deepEqual(f.authored[0].payload, { key: "share_bill_links", value: "false" });
    assert.equal(f.toasts.at(-1), "vaultSettings.billLinks.saved");
    f.beforeApply(null);
    toggle(f).props.onValueChange(false);
    await settle(f);
    assert.equal(f.authored.length, 1, "Repeating the committed value is a no-op");
    toggle(f).props.onValueChange(true);
    await settle(f);
    assert.equal(await f.billLinks.getBillLinksEnabled("v"), true);
    assert.equal(f.authored.length, 2, "A completed save releases the switch for its next change");
    assert.ok(f.authored.every((event) => event.payload.key === "share_bill_links"));
    close(f);
  }

  {
    const f = fixture();
    f.store
      .prepare("INSERT INTO vault_settings(vault_id,key,value) VALUES(?,?,?)")
      .run("v", "share_bill_links", "false");
    await load(f);
    assert.equal(toggle(f).props.value, false, "Settings loads the persisted OFF preference");
    assert.equal(toggle(f).props.accessibilityState.checked, false);
    assert.equal(f.authored.length, 0);
    close(f);
  }

  {
    const f = fixture();
    await load(f);
    f.beforeApply(() => {
      throw Error("Synthetic bill-link setting failure");
    });
    toggle(f).props.onValueChange(false);
    f.hooks.render();
    assert.equal(toggle(f).props.value, false);
    await settle(f);
    assert.equal(toggle(f).props.value, true, "A refused save restores the previous switch value");
    assert.equal(toggle(f).props.disabled, false);
    assert.equal(await f.billLinks.getBillLinksEnabled("v"), true);
    assert.equal(f.authored.length, 0);
    assert.equal(f.toasts.at(-1), "vaultSettings.billLinks.saveFailed");
    f.beforeApply(null);
    toggle(f).props.onValueChange(false);
    await settle(f);
    assert.equal(toggle(f).props.value, false);
    assert.equal(await f.billLinks.getBillLinksEnabled("v"), false);
    assert.equal(f.authored.length, 1, "Failure releases the immediate guard for a retry");
    close(f);
  }

  {
    const f = fixture();
    await load(f);
    const retainedChange = toggle(f).props.onValueChange;
    f.setRole("viewer");
    f.hooks.render();
    assert.equal(toggle(f).props.disabled, true);
    for (const label of [
      "settings.messageLang.label",
      "vaultSettings.billCustomers.label",
      "vaultSettings.billMessage.label",
    ]) {
      assert.equal(nodes(f.hooks.tree).find((n) => n.props.label === label)!.props.disabled, true);
    }
    assert.equal(toggle(f).props.accessibilityState.disabled, true);
    retainedChange(false);
    await settle(f);
    assert.equal(toggle(f).props.value, true);
    assert.equal(await f.billLinks.getBillLinksEnabled("v"), true);
    assert.equal(f.authored.length, 0, "A retained callback cannot bypass a live read-only role");
    close(f);
  }

  {
    const f = fixture();
    await load(f);
    const pending = deferred<void>();
    let attempts = 0;
    f.beforeApply(() => {
      attempts++;
      return pending.promise;
    });
    const retainedChange = toggle(f).props.onValueChange;
    retainedChange(false);
    await settle(f);
    assert.equal(attempts, 1);
    assert.equal(toggle(f).props.value, false);
    f.hooks.unmount();
    const lateWrites = f.hooks.lateWrites;
    pending.resolve();
    await settleUI();
    await settleUI();
    retainedChange(false);
    await settleUI();
    assert.equal(await f.billLinks.getBillLinksEnabled("v"), true);
    assert.equal(
      f.authored.length,
      0,
      "The transaction preflight refuses a departed Settings screen",
    );
    assert.deepEqual(f.toasts, [], "A departed save does not publish success or failure feedback");
    assert.equal(
      f.hooks.lateWrites,
      lateWrites,
      "Pending completion cannot update unmounted Settings",
    );
    assert.equal(lateWrites, 0);
    f.store.close();
  }
  console.log(
    "PASS bill-link settings: default/persisted value, one signed rapid-toggle save, rollback/retry, read-only and departed transaction guards",
  );
}

async function main() {
  {
    const f = fixture();
    f.hooks.render(f.screen);
    for (let i = 0; i < 12; i++) {
      await settleUI();
      f.hooks.render();
    }
    const sheet = () => nodes(f.hooks.tree).find((node) => node.type === "ExportSheet")!;
    assert.equal(f.toasts.length, 0, "The Kaata loads successfully before exporting");
    f.setExportFailure(new ExportScopeError("beforeSharedOpening"));
    sheet().props.onExport("pdf", "share", { period: { startMs: 1, endMs: 2 } });
    await settleUI();
    f.hooks.render();
    assert.equal(
      f.toasts.at(-1),
      exportCopy.tExport("beforeSharedOpening", {
        all: exportCopy.tExport("all"),
        detailed: exportCopy.tExport("detailed"),
      }),
    );
    f.setExportFailure(new Error("private diagnostic path"));
    sheet().props.onExport("pdf", "share", {});
    await settleUI();
    f.hooks.render();
    assert.equal(f.toasts.at(-1), "vaultSettings.toast.exportFailed");
    f.setExportFailure(null);
    const notifications = f.toasts.length;
    sheet().props.onExport("pdf", "share", { detail: "detailed" });
    await settleUI();
    f.hooks.render();
    assert.equal(f.toasts.length, notifications);
    f.hooks.unmount();
    f.store.close();
    console.log(
      "PASS Kaata export scope feedback: actionable date guidance, generic fallback and corrected retry",
    );
  }
  await checkBillLinkSettings();
  {
    const f = fixture("24");
    f.store.exec("UPDATE vaults SET currency='IRT', legacy_currency='IRT', default_entry_currency='IRT'; DELETE FROM entries");
    const settle = async () => {
      for (let i = 0; i < 4; i++) {
        await settleUI();
        f.hooks.render();
      }
    };
    const card = () => nodes(f.hooks.tree).find(node => node.type === "RialSettings");
    f.hooks.render(f.screen);
    await settle();
    assert.equal(card()?.props.changed, true);
    f.field().props.onPress();
    await settle();
    assert.equal(f.checkbox("IRT").props.accessibilityState.checked, true);
    f.checkbox("IRR").props.onPress();
    await settle();
    f.button("vaultSettings.name.save").props.onPress();
    await settle();
    assert.deepEqual((await f.currency.getEnabledCurrencies("v")).sort(), ["IRR", "IRT"]);
    f.setRole("editor");
    f.hooks.render();
    assert.equal(card(), undefined);
    f.hooks.unmount();
    f.store.close();
  }
  {
    const virtual = fixture();
    let selected = ["AFN", "USD"];
    let props = {
      visible: true,
      options: CURRENCIES.map((item) => ({
        code: item.code,
        label: item.name,
        symbol: item.symbol,
      })),
      selected,
      defaultCurrency: "AFN",
      saving: false,
      isRTL: false,
      onSetDefault() {},
      onSave() {},
      onDismiss() {},
      onToggle(code: string) {
        selected = selected.filter((item) => item !== code);
        props = { ...props, selected };
      },
    };
    let tree = virtual.renderSheet(props);
    assert.equal(
      nodes(tree).filter((node) => node.props.accessibilityRole === "checkbox").length,
      10,
    );
    const before = new Map(virtual.rowRenders);
    currencyCheckbox(tree, "USD")!.props.onPress();
    tree = virtual.renderSheet(props);
    assert.deepEqual(
      [...virtual.rowRenders]
        .filter(([code, count]) => count !== before.get(code))
        .map(([code]) => code),
      ["USD"],
      "toggling one mounted currency skips work for every unchanged memoized row",
    );
    assert.equal(currencyCheckbox(tree, "USD")!.props.accessibilityState.checked, false);
    assert.equal(
      nodes(tree).find((node) => node.type === "FlatList")!.props.data.length,
      CURRENCIES.length,
    );
    virtual.store.close();
  }
  checkSearchAndLimit();
  for (const value of [null, "[]", '["AFN","AFN"]', '["usd"]', "[1]", "{}", '"USD"'])
    assert.equal(settings.parseEnabledCurrencies(value), null);
  const compat = fixture();
  assert.deepEqual(
    await compat.currency.getEnabledCurrencies("v"),
    ["AFN", "USD"],
    "before any explicit setting, real USD history stays available",
  );
  await compat.router.changeVaultEnabledCurrencies("v", ["AFN"]);
  const reads = compat.discoveryReads();
  assert.deepEqual(
    await compat.currency.getEnabledCurrencies("v"),
    ["AFN"],
    "explicitly disabled USD history is not forced back into choices",
  );
  assert.equal(compat.discoveryReads(), reads, "an explicit valid list skips historical discovery");
  assert.equal(
    (compat.store.prepare("SELECT amount_afn FROM entries WHERE id='old-usd'").get() as any)
      .amount_afn,
    123.45,
  );
  compat.store.close();
  const racing = fixture();
  racing.beforeDiscovery(() =>
    racing.store
      .prepare(
        "INSERT OR REPLACE INTO vault_settings(vault_id,key,value) VALUES('v','enabled_currencies','[\"AFN\"]')",
      )
      .run(),
  );
  assert.deepEqual(
    await racing.currency.getEnabledCurrencies("v"),
    ["AFN"],
    "a synced explicit choice arriving during discovery wins",
  );
  racing.store.close();
  const f = fixture();
  assert.deepEqual(await f.currency.getEnabledCurrencies("v"), ["AFN", "USD"]);
  f.store.prepare("UPDATE vaults SET default_entry_currency='USD' WHERE id='v'").run();
  assert.deepEqual(
    await f.currency.getEnabledCurrencies("v"),
    ["AFN", "USD"],
    "old book keeps original and default choices",
  );
  await f.router.changeVaultEnabledCurrencies("v", ["USD", "EUR"]);
  assert.deepEqual(await f.currency.getEnabledCurrencies("v"), ["USD", "EUR"]);
  assert.equal(f.authored.at(-1).payload.value, '["USD","EUR"]');
  await assert.rejects(f.router.changeVaultEnabledCurrencies("v", ["EUR"]), /default currency/);
  await assert.rejects(f.router.changeVaultEnabledCurrencies("v", []), /Invalid enabled/);
  await assert.rejects(
    f.eventLog.appendVaultSettingSet({
      targetVaultId: "v",
      key: "enabled_currencies",
      value: "[]",
    }),
    /Invalid enabled/,
  );
  await assert.rejects(
    f.projection.applyVaultSettingSet(f.tx, {
      ...f.authored[0],
      payload: { key: "enabled_currencies", value: "[]" },
    }),
    /Invalid enabled/,
  );
  f.beforeApply(() => {
    f.store.prepare("UPDATE vaults SET default_entry_currency='GBP' WHERE id='v'").run();
  });
  await assert.rejects(
    f.router.changeVaultEnabledCurrencies("v", ["USD", "EUR"]),
    /default currency/,
  );
  f.beforeApply(null);
  assert.deepEqual(
    await f.currency.getEnabledCurrencies("v"),
    ["USD", "EUR", "GBP"],
    "a concurrent default always remains enabled",
  );
  const event = f.authored[0];
  await f.projection.applyVaultSettingSet(f.tx, {
    ...event,
    hlc: { ...event.hlc, pms: 1 },
    payload: { key: "enabled_currencies", value: '["AFN"]' },
  });
  assert.deepEqual(
    await f.currency.getEnabledCurrencies("v"),
    ["USD", "EUR", "GBP"],
    "older synced setting cannot overwrite list",
  );
  assert.deepEqual(f.store.prepare("SELECT * FROM entries").all(), [
    { id: "old-usd", currency: "USD", amount_afn: 123.45 },
  ]);
  const oldSession = f.session();
  f.changeSession();
  await assert.rejects(
    f.router.changeVaultEnabledCurrencies("v", ["GBP"], { session: oldSession }),
  );
  f.store.close();

  const ui = fixture();
  // Counts are read-only UI metadata; no member rows need to be created.
  const originalRead = ui.tx.getFirstAsync;
  ui.tx.getFirstAsync = async (sql: string, ...args: any[]) =>
    sql.includes("COUNT(*)") ? { n: 1 } : originalRead(sql, ...args);
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await settleUI();
      ui.hooks.render();
      if (ui.sheetMounted()) ui.sheetTree();
    }
  };
  ui.hooks.render(ui.screen);
  await settle();
  assert.equal(
    nodes(ui.hooks.tree).filter((node) => node.props.accessibilityRole === "checkbox").length,
    0,
    "settings stays a compact select field",
  );
  assert.equal(
    nodes(ui.hooks.tree).filter(
      (node) => node.type === "NavRow" && node.props.label === "vaultSettings.currency.label",
    ).length,
    0,
    "settings has one combined currency field",
  );
  assert.equal(
    nodes(ui.hooks.tree).some((node) => node.type === "CurrencyPickerSheet"),
    false,
  );
  assert.match(ui.field().props.trailing, /selectedCount.*2/);
  assert.match(ui.field().props.hint, /defaultSummary.*AFN/);
  assert.ok(
    ui.field().props.accessibilityLabel.includes("AFN") &&
      ui.field().props.accessibilityLabel.includes("USD"),
    "screen readers retain the selected codes and default",
  );
  const open = async () => {
    ui.field().props.onPress();
    await settle();
    assert.equal(ui.sheetProps().visible, true);
  };
  await open();
  assert.equal(ui.keyboardDismisses(), 1, "opening the picker dismisses the name keyboard");
  const rejectedStar = defaultAction(ui.sheetTree(), "USD")!.props.onPress;
  ui.beforeApply(() => {
    throw new Error("synthetic failed Save before currency edits");
  });
  ui.button("vaultSettings.name.save").props.onPress();
  rejectedStar();
  await settle();
  assert.equal(ui.sheetProps().error, "vaultSettings.toast.currencyFailed");
  assert.equal(ui.sheetProps().defaultCurrency, "AFN", "the busy parent rejects the retained star");
  assert.equal(ui.checkbox("USD").props.disabled, false);
  ui.beforeApply(null);
  ui.checkbox("USD").props.onPress();
  await settle();
  assert.deepEqual(
    ui.sheetProps().selected,
    ["AFN"],
    "USD remains usable after Save fails instead of being internally protected as an unacknowledged default",
  );
  ui.checkbox("USD").props.onPress();
  await settle();
  assert.deepEqual(ui.sheetProps().selected, ["AFN", "USD"]);
  assert.equal(ui.authored.length, 0, "the failed Save and rejected star persist neither setting");
  const choicesScroll = nodes(ui.sheetTree()).find((node) => node.type === "FlatList")!;
  assert.equal(
    nodes(choicesScroll).some((node) => node.type === "Button"),
    false,
    "Save and Cancel remain outside checkbox scrolling",
  );
  assert.equal(ui.checkbox("AFN").props.accessibilityState.checked, true);
  assert.equal(ui.checkbox("AFN").props.disabled, true, "default cannot be unchecked");
  const cancelledDefault = ui.sheetProps().onSetDefault;
  ui.sheetProps().onSetDefault("JPY");
  await settle();
  assert.equal(
    ui.sheetProps().defaultCurrency,
    "AFN",
    "an unchecked currency cannot become the default",
  );
  defaultAction(ui.sheetTree(), "USD")!.props.onPress();
  await settle();
  assert.equal(ui.sheetProps().defaultCurrency, "USD");
  assert.equal(ui.checkbox("USD").props.disabled, true);
  assert.equal(
    ui.checkbox("AFN").props.disabled,
    false,
    "the old default becomes removable in the draft",
  );
  ui.checkbox("AFN").props.onPress();
  await settle();
  assert.deepEqual(ui.sheetProps().selected, ["USD"]);
  assert.equal(await ui.currency.getDefaultEntryCurrency("v"), "AFN");
  ui.button("common.cancel").props.onPress();
  await settle();
  await open();
  cancelledDefault("USD");
  await settle();
  assert.equal(
    ui.sheetProps().defaultCurrency,
    "AFN",
    "Cancel restores the default and rejects retained star actions",
  );
  assert.deepEqual(ui.sheetProps().selected, ["AFN", "USD"]);
  ui.checkbox("USD").props.onPress();
  ui.checkbox("EUR").props.onPress();
  await settle();
  assert.equal(ui.authored.length, 0, "draft checkbox changes never persist");
  assert.deepEqual(await ui.currency.getEnabledCurrencies("v"), ["AFN", "USD"]);
  assert.equal(ui.checkbox("USD").props.accessibilityState.checked, false);
  const retainedSave = ui.button("vaultSettings.name.save").props.onPress;
  ui.button("common.cancel").props.onPress();
  await settle();
  retainedSave();
  await settle();
  assert.equal(ui.sheetProps().visible, false);
  assert.equal(ui.authored.length, 0, "dismissed Save callbacks cannot persist a draft");
  await open();
  assert.equal(ui.checkbox("USD").props.accessibilityState.checked, true);
  assert.equal(
    ui.checkbox("EUR").props.accessibilityState.checked,
    false,
    "Cancel discards draft choices",
  );
  ui.checkbox("USD").props.onPress();
  await settle();
  nodes(ui.sheetTree())
    .find((node) => node.type === "Modal")!
    .props.onRequestClose();
  await settle();
  await open();
  assert.equal(
    ui.checkbox("USD").props.accessibilityState.checked,
    true,
    "Android back discards draft",
  );
  ui.checkbox("EUR").props.onPress();
  await settle();
  nodes(ui.sheetTree())
    .find((node) => node.type === "SheetBackdrop")!
    .props.onDismiss();
  await settle();
  await open();
  assert.equal(
    ui.checkbox("EUR").props.accessibilityState.checked,
    false,
    "backdrop discards draft",
  );
  ui.checkbox("USD").props.onPress();
  ui.checkbox("EUR").props.onPress();
  await settle();
  const save = ui.button("vaultSettings.name.save").props.onPress;
  save();
  save();
  await settle();
  assert.equal(ui.authored.length, 2, "duplicate Save commits one atomic pair of settings");
  assert.deepEqual(await ui.currency.getEnabledCurrencies("v"), ["AFN", "EUR"]);
  assert.equal(ui.sheetProps().visible, false);
  assert.equal(
    (ui.store.prepare("SELECT amount_afn FROM entries").get() as any).amount_afn,
    123.45,
  );
  await open();
  defaultAction(ui.sheetTree(), "EUR")!.props.onPress();
  await settle();
  ui.checkbox("AFN").props.onPress();
  ui.checkbox("USD").props.onPress();
  await settle();
  assert.equal(ui.sheetProps().defaultCurrency, "EUR", "default selection stays in the open draft");
  assert.equal(await ui.currency.getDefaultEntryCurrency("v"), "AFN");
  assert.equal(ui.authored.length, 2, "a draft default never saves immediately");
  ui.button("vaultSettings.name.save").props.onPress();
  await settle();
  assert.equal(ui.authored.length, 4, "a default and its enabled set commit together");
  assert.deepEqual(
    ui.authored.slice(-2).map((event) => event.payload),
    [
      { key: "default_entry_currency", value: "EUR" },
      { key: "enabled_currencies", value: '["EUR","USD"]' },
    ],
  );
  assert.equal(
    await ui.currency.getDefaultEntryCurrency("v"),
    "EUR",
    "the original AFN baseline does not conflict with the new EUR draft",
  );
  await open();
  assert.equal(ui.checkbox("EUR").props.disabled, true, "fresh default stays enabled");
  ui.checkbox("AFN").props.onPress();
  await settle();
  ui.store
    .prepare(
      'UPDATE vault_settings SET value=\'["AFN","EUR","USD"]\' WHERE key=\'enabled_currencies\'',
    )
    .run();
  ui.button("vaultSettings.name.save").props.onPress();
  await settle();
  assert.equal(ui.authored.length, 4, "remote enabled choices cannot be silently overwritten");
  assert.equal(ui.sheetProps().conflicted, true);
  assert.equal(ui.button("vaultSettings.name.save").props.disabled, true);
  assert.equal(ui.sheetProps().error, "vaultSettings.currencies.changed");
  assert.deepEqual(await ui.currency.getEnabledCurrencies("v"), ["AFN", "EUR", "USD"]);
  ui.button("common.cancel").props.onPress();
  await settle();
  await open();
  assert.equal(
    ui.checkbox("USD").props.accessibilityState.checked,
    true,
    "reopen reads latest live choices",
  );
  ui.beforeApply(() => {
    ui.store
      .prepare("UPDATE vault_settings SET value='USD' WHERE key='default_entry_currency'")
      .run();
    ui.store.prepare("UPDATE vaults SET default_entry_currency='USD' WHERE id='v'").run();
  });
  ui.button("vaultSettings.name.save").props.onPress();
  await settle();
  assert.equal(
    ui.sheetProps().conflicted,
    true,
    "a default changing at the transaction boundary blocks the stale save",
  );
  assert.equal(ui.authored.length, 4);
  ui.beforeApply(null);
  ui.button("common.cancel").props.onPress();
  await settle();
  await open();
  assert.equal(ui.checkbox("USD").props.disabled, true);
  ui.checkbox("EUR").props.onPress();
  ui.sheetProps().onSetDefault("AFN");
  await settle();
  ui.store.prepare("INSERT INTO entries VALUES('unrelated','JPY',4)").run();
  ui.beforeApply(() => {
    throw new Error("synthetic persistence failure");
  });
  ui.button("vaultSettings.name.save").props.onPress();
  await settle();
  assert.equal(ui.sheetProps().error, "vaultSettings.toast.currencyFailed");
  assert.equal(
    ui.sheetProps().defaultCurrency,
    "AFN",
    "failed Save retains the draft default for retry",
  );
  assert.equal(
    await ui.currency.getDefaultEntryCurrency("v"),
    "USD",
    "failure never changes the committed default",
  );
  assert.equal(
    ui.checkbox("EUR").props.accessibilityState.checked,
    false,
    "failed save retains draft for retry",
  );
  assert.equal(ui.authored.length, 4);
  ui.beforeApply(null);
  ui.button("vaultSettings.name.save").props.onPress();
  await settle();
  assert.equal(
    ui.authored.length,
    6,
    "unrelated ledger changes do not conflict with currency settings",
  );
  assert.deepEqual(await ui.currency.getEnabledCurrencies("v"), ["AFN", "USD"]);
  await open();
  ui.checkbox("EUR").props.onPress();
  await settle();
  const pending = deferred<void>();
  ui.beforeApply(() => pending.promise);
  ui.button("vaultSettings.name.save").props.onPress();
  await settle();
  assert.equal(ui.button("common.cancel").props.disabled, true);
  const frozenDraft = {
    selected: [...ui.sheetProps().selected],
    defaultCurrency: ui.sheetProps().defaultCurrency,
  };
  ui.sheetProps().onSetDefault("USD");
  ui.sheetProps().onToggle("USD");
  await settle();
  assert.deepEqual(
    { selected: ui.sheetProps().selected, defaultCurrency: ui.sheetProps().defaultCurrency },
    frozenDraft,
    "an in-flight atomic Save freezes both checkbox and default actions",
  );
  nodes(ui.sheetTree())
    .find((node) => node.type === "Modal")!
    .props.onRequestClose();
  assert.equal(
    ui.sheetProps().visible,
    true,
    "in-flight Save cannot pretend to cancel a committed preference",
  );
  pending.resolve();
  await settle();
  ui.beforeApply(null);
  assert.equal(ui.authored.length, 8);
  ui.queueDuringBaseline(() =>
    ui.store
      .prepare("UPDATE vault_settings SET value='[\"AFN\",\"USD\"]' WHERE key='enabled_currencies'")
      .run(),
  );
  await open();
  await ui.remoteQueued();
  assert.ok(
    ui.sheetProps().selected.includes("EUR"),
    "baseline choices precede queued remote apply",
  );
  ui.button("vaultSettings.name.save").props.onPress();
  await settle();
  assert.equal(
    ui.authored.length,
    8,
    "one coherent opening baseline prevents a selected-old/raw-new overwrite",
  );
  assert.equal(ui.sheetProps().conflicted, true);
  ui.setViewport(280, 48, 2.6);
  const shortTree = ui.sheetTree();
  const shortScroll = nodes(shortTree).find((node) => node.type === "FlatList")!;
  const surface = nodes(shortTree).find((node) => node.type?.name === "SheetSurface")!;
  assert.equal(surface.props.maxHeightRatio, 0.82);
  assert.equal(surface.props.edges, undefined);
  const safe = surface.type(surface.props);
  assert.equal(safe.type, "View", "the native sheet body uses ordinary context-padded layout");
  assert.equal(
    shortTree.props.navigationBarTranslucent,
    undefined,
    "the modal keeps Android's native navigation-bar protection",
  );
  assert.equal(
    flattenStyle(safe.props.style).maxHeight,
    220,
    "short landscape respects the top safe-area gap",
  );
  assert.equal(
    flattenStyle(safe.props.style).paddingBottom,
    12,
    "the iOS context bottom inset is inside the capped surface",
  );
  const keyboardFrame = nodes(shortTree).find((node) => node.type === "SearchKeyboardFrame")!;
  assert.ok(keyboardFrame, "native keyboard progress keeps the modal footer above the keyboard");
  assert.equal(flattenStyle(keyboardFrame.props.style).flex, 1);
  assert.equal(flattenStyle(keyboardFrame.props.style).minHeight, 0);
  assert.equal(flattenStyle(keyboardFrame.props.style).justifyContent, "flex-end");
  const movingSheet = nodes(keyboardFrame).find(
    (node) => node.type === "AnimatedView" && flattenStyle(node.props.style)?.maxHeight === "100%",
  )!;
  assert.equal(
    flattenStyle(movingSheet.props.style).position,
    undefined,
    "the sheet stays in keyboard frame layout flow",
  );
  assert.equal(flattenStyle(movingSheet.props.style).flexShrink, 1);
  assert.equal(
    flattenStyle(movingSheet.props.style).maxHeight,
    "100%",
    "the surface also fits the shrinking keyboard viewport",
  );
  assert.equal(shortScroll.props.style.flexShrink, 1);
  assert.equal(shortScroll.props.style.minHeight, 0);
  assert.ok(
    nodes(shortScroll).some((node) => node.props.children === "vaultSettings.currencies.hint"),
    "large explanatory copy scrolls instead of consuming fixed footer height",
  );
  assert.ok(
    nodes(shortScroll).some((node) => node.props.accessibilityRole === "alert"),
    "long conflict copy remains inside scrolling body",
  );
  assert.equal(
    nodes(shortScroll).some((node) => node.type === "Button"),
    false,
  );
  assert.equal(
    nodes(shortTree).filter((node) => node.type === "Button").length,
    2,
    "both fixed footer actions remain present at short height and large font scale",
  );
  assert.equal(ui.button("common.cancel").props.disabled, false);
  ui.setViewport(800, 24, 1);
  ui.button("common.cancel").props.onPress();
  await settle();
  await open();
  assert.deepEqual(ui.sheetProps().selected, ["AFN", "USD"]);
  const staleRoleSave = ui.button("vaultSettings.name.save").props.onPress;
  ui.setRole("editor");
  ui.hooks.render();
  assert.equal(ui.field().props.disabled, true);
  assert.equal(ui.sheetProps().visible, false);
  staleRoleSave();
  await settle();
  assert.equal(ui.authored.length, 8, "live role loss rejects retained Save callbacks");
  ui.setRole("owner");
  ui.hooks.render();
  await open();
  const retained = ui.button("vaultSettings.name.save").props.onPress;
  const departedDefault = ui.sheetProps().onSetDefault;
  ui.hooks.unmount();
  retained();
  departedDefault("USD");
  assert.equal(ui.authored.length, 8, "dismissed settings cannot write");
  assert.equal(ui.hooks.lateWrites, 0);
  ui.store.close();
  console.log(
    "PASS enabled currencies: compact field, explicit draft Save/Cancel/back/backdrop, default and remote conflict checks, retry/duplicate/stale guards, keyboard dismissal and unchanged historical money",
  );
}
const watchdog = setTimeout(() => {
  console.error("Enabled-currencies UI checks did not finish within 30 seconds");
  process.exitCode = 1;
}, 30_000);
void main().then(
  () => clearTimeout(watchdog),
  (error) => {
    clearTimeout(watchdog);
    console.error(error);
    process.exitCode = 1;
  },
);
