// Real home + add/find screens and the real device-contacts hook. Storage,
// native controls and navigation are synthetic; no real ledger or phone book.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { toAsciiDigits } from "../digits";
import * as search from "../search";
import { colors } from "../colors";
import { standardPrimary } from "../primary-theme";
import { sumAmounts } from "../money";
import { canPerformAction } from "../vault-roles";
import { homeListMocks } from "./home-list-mocks";
import {
  mockCustomerNumber,
  mockLoadingComponent,
  mockNotificationDropdown,
  mockRates,
  uiHooks,
} from "./ui-fixture";

type Node = { type: any; props: Record<string, any>; key?: string | number };
type Effect = { deps?: unknown[]; cleanup?: () => void };
let slots: any[] = [],
  cursor = 0,
  dirty = false,
  tree: Node;
let effects: (() => void)[] = [];
let pageHooks: { key: string | number; hooks: ReturnType<typeof uiHooks> } | undefined;
const customerRowHooks = new Map<string | number, ReturnType<typeof uiHooks>>();
let activePageReact: ReturnType<typeof uiHooks>["react"] | null = null;
const tParams = new Map<string, Record<string, unknown> | undefined>();
let screen: () => Node;
let homeStackSlots: typeof slots | null = null;
const searchNavigation: string[] = [];
let hasBackHistory = true;
let role: "owner" | "editor" | "clerk" | "viewer" = "viewer";
let rtl = false,
  platform = "android",
  vaultId: string | null = "kaata";
let selectedCurrency = "AFN";
let enabledCurrencies = ["AFN"];
const enabledCurrenciesByVault = new Map<string, string[]>();
const delayedEnabledCurrencies = new Map<string, Promise<string[]>>();
const failedEnabledCurrencies = new Set<string>();
const currencyListeners = new Set<(code: string) => void>();
const changeCurrency = (code: string) => {
  selectedCurrency = code;
  for (const listener of currencyListeners) listener(code);
};
let screenWidth = 390,
  screenFontScale = 1;
let routeParams: { mode?: string; returnTo?: string; draft?: string; menu?: "profile" | "sync" } =
  {};
let keyboardDismissals = 0;
let searchInputBlurs = 0,
  searchInputFocuses = 0,
  searchInputFocused = false;
let filterViewportHeight = 600,
  filterTriggerY = 548,
  delayFilterMeasurements = false;
const pendingFilterMeasurements: (() => void)[] = [];
let reducedMotion = false;
let sponsorContext: Parameters<typeof import("../sponsor-placement").useSponsorPlacement>[1];
let reviewPromptOptions: {
  context: { installId: string; accountId: string | null; vaultId: string | null } | null;
  ready: boolean;
} | null = null;
let reviewInteractionCancels = 0;
const scheduledKeyboardLayouts: unknown[] = [];
const keyboardListeners = new Set<{ event: string; fn: (payload: any) => void }>();
const keyboardEvent = (event: string) => {
  const payload = {
    duration: 250,
    easing: "keyboard",
    endCoordinates: { height: 300, screenY: 544 },
  };
  for (const listener of [...keyboardListeners]) if (listener.event === event) listener.fn(payload);
  return payload;
};
const springTargets: number[] = [];
let groupState = {
  groups: [] as { id: string; name: string; member_count: number }[],
  groupsByPerson: {} as Record<string, string[]>,
};
let transactionAccess = true,
  goldActive = true,
  limitedBook = false;
let archivedState: "active" | "archived" | "none" = "active";
let delayedGuard: Promise<{ state: string }> | null = null;
let delayedRole: Promise<void> | null = null;
let delayedPeople: Promise<void> | null = null;
type FixturePerson = (typeof people)[number] & {
  tab_id?: string;
  tab_unsynced?: 0 | 1;
  tab_closed_at?: number | null;
  tab_other_joined?: 0 | 1;
  tab_invitation_expires_at?: number | null;
  tab_invitation_declined_at?: number | null;
  currency?: string;
  currency_balances?: FixturePerson[];
  selection_totals?: import("../types").PersonWithBalance["selection_totals"];
};
let peopleByVault: Map<string | null, FixturePerson[]>;
let activeVaultsOverride: { id: string; name: string; currency: string }[] | null = null;
let deletedVaults: { id: string; name: string; currency: string; archived_at: number }[] = [];
let vaultSwitchFails = false;
const homeReadScopes: (string | null)[] = [];
const contactReadRequests: unknown[][] = [];
let appState = "active";
let roleReadFails = false,
  focusEpoch = 0;
let homeOwnerFocused = true;
let focusEventPending = false;
let directoryPeople: import("../people-search").DiscoveredPerson[] = [];
let directoryFriendPersonIds: ReadonlySet<string> | undefined;
let directoryQuery = "";
// app_meta.account_id survives sign-out; the in-memory cache does not.
let persistedAccountId: string | null = null,
  cachedAccountId: string | null = null;
const identityListeners = new Set<() => void>();
const routes: any[] = [],
  toasts: any[] = [],
  writes: any[] = [];
const homePreferenceMeta = new Map<string, string>();
const emptyPeople = new Set<string>();
const archivedPeople: { id: string; vaultId: string | null; accountId: string | null }[] = [];
const archiveFailures = new Set<string>();
let delayedArchive: Promise<void> | null = null;
const backListeners = new Set<() => boolean>();
let contactsReads = 0,
  permissionRequests = 0;
let nextTimer = 0;
const timers = new Map<number, () => void>();
const delays = new Map<number, number>();
const appListeners = new Set<(state: string) => void>();
const same = (a?: unknown[], b?: unknown[]) =>
  !!a && !!b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
const react = {
  useState(initial: any) {
    if (activePageReact) return activePageReact.useState(initial);
    const i = cursor++;
    const owner = slots;
    if (!(i in owner)) owner[i] = typeof initial === "function" ? initial() : initial;
    return [
      owner[i],
      (value: any) => {
        const next = typeof value === "function" ? value(owner[i]) : value;
        if (!Object.is(next, owner[i])) {
          owner[i] = next;
          dirty = true;
        }
      },
    ];
  },
  useRef(initial: any) {
    if (activePageReact) return activePageReact.useRef(initial);
    const i = cursor++;
    return (slots[i] ??= { current: initial });
  },
  useMemo(fn: () => any, deps: unknown[]) {
    if (activePageReact) return activePageReact.useMemo(fn, deps);
    const i = cursor++;
    if (!(i in slots) || !same(slots[i].deps, deps)) slots[i] = { deps, value: fn() };
    return slots[i].value;
  },
  useCallback(fn: (...args: any[]) => any, deps: unknown[]) {
    return react.useMemo(() => fn, deps);
  },
  useDeferredValue(value: any) {
    return react.useMemo(() => value, [value]);
  },
  useSyncExternalStore(subscribe: (notify: () => void) => () => void, get: () => unknown) {
    react.useEffect(() => subscribe(() => (dirty = true)), [subscribe]);
    return get();
  },
  useLayoutEffect(fn: () => void | (() => void), deps?: unknown[]) {
    react.useEffect(fn, deps);
  },
  useEffect(fn: () => void | (() => void), deps?: unknown[]) {
    if (activePageReact) return activePageReact.useEffect(fn, deps);
    const i = cursor++;
    const owner = slots;
    const before: Effect | undefined = owner[i];
    if (before && same(before.deps, deps)) return;
    owner[i] = { deps };
    effects.push(() => {
      before?.cleanup?.();
      owner[i].cleanup = fn();
    });
  },
};
const jsx = (type: string, props: any, key?: string | number): Node => {
  if (props?.ref && !props.ref.current && type === "View")
    props.ref.current = {
      measureInWindow: (callback: any) => callback(0, 0, screenWidth, filterViewportHeight),
    };
  if (props?.ref && !props.ref.current && type === "Pressable")
    props.ref.current = {
      measureInWindow: (callback: any) => {
        const x = screenWidth - 130,
          y = filterTriggerY;
        const complete = () => callback(x, y, 52, 52);
        if (delayFilterMeasurements) pendingFilterMeasurements.push(complete);
        else complete();
      },
    };
  if (props?.ref && !props.ref.current && type === "TextInput")
    props.ref.current = {
      blur: () => {
        searchInputBlurs++;
        searchInputFocused = false;
      },
      focus: () => {
        searchInputFocuses++;
        searchInputFocused = true;
      },
      isFocused: () => searchInputFocused,
    };
  return {
    type,
    key,
    props:
      type === "SearchFieldTrigger" ? { ...props, accessibilityLabel: props.placeholder } : props,
  };
};
const nodes = (node: any): Node[] =>
  Array.isArray(node)
    ? node.flatMap(nodes)
    : !node || typeof node !== "object"
      ? []
      : [
          node,
          ...nodes(
            node.type === "SearchSheet"
              ? node.props.visible
                ? [
                    typeof node.props.children === "function"
                      ? node.props.children(0)
                      : node.props.children,
                    node.props.filters,
                    node.props.footer,
                    { type: "ConfirmDialog", props: node.props.confirmation },
                  ]
                : null
              : node.type === "HomeFilterPopover" && (!node.props.visible || !node.props.anchor)
                ? null
                : (node.type === "KeptTab" && !node.props.active) ||
                    (node.type === "SettledAccountsSection" &&
                      (node.props.count <= 0 || !node.props.expanded))
                  ? null
                  : node.type === "SearchControlSlot" && !node.props.visible
                    ? null
                    : node.props?.children,
          ),
        ];
const text = (node: any): string =>
  Array.isArray(node)
    ? node.map(text).join("")
    : typeof node === "string"
      ? node
      : node?.props
        ? text(node.props.children)
        : "";
let homeRenderedNodes: () => Node[] = () => [];
const find = (type: string) =>
  nodes(tree).find((node) => node.type === type) ??
  homeRenderedNodes().find((node) => node.type === type);
const byLabel = (label: string) =>
  nodes(tree).find((node) => node.props.accessibilityLabel === label) ??
  homeRenderedNodes().find((node) => node.props.accessibilityLabel === label);
const flattenStyle = (value: any): any =>
  Array.isArray(value) ? Object.assign({}, ...value.filter(Boolean).map(flattenStyle)) : value;
const nodePath = (root: any, target: Node): string | undefined => {
  if (root === target) return `${String(root.type)}:${root.key ?? ""}`;
  if (!root || typeof root !== "object") return undefined;
  const children = Array.isArray(root) ? root : root?.props?.children;
  for (const [index, child] of [children].flat().entries()) {
    const path = nodePath(child, target);
    if (path !== undefined) return `${String(root?.type ?? "children")}[${index}]/${path}`;
  }
  return undefined;
};
const router = {
  push: (route: any) => {
    if (route === "/customer-search") {
      searchNavigation.push(route);
      openCustomerSearch();
    } else routes.push(route);
  },
  replace: (route: any) => routes.push(route),
  setParams: (params: typeof routeParams) => {
    routeParams = { ...routeParams, ...params };
    dirty = true;
  },
  canGoBack: () => hasBackHistory,
  back: () => {
    if (screen === customerSearch) {
      searchNavigation.push("back");
      closeCustomerSearch();
    } else routes.push("back");
  },
};
const toast = { push: (...args: any[]) => toasts.push(args) };
const people = [
  {
    id: "ahmad",
    name: "Ahmad Karimi",
    phone: "+93700123456",
    balance: 500,
    last_entry_at: 100,
    created_at: 10,
    direction: "collect",
  },
  {
    id: "fatima",
    name: "فاطمه احمدی",
    phone: "+93700987654",
    balance: 0,
    // A real ledger that has returned to zero is still eligible for Home.
    last_entry_at: 50 as number | null,
    created_at: 20,
    direction: "collect",
  },
];
const deviceContacts = [
  {
    id: "phone-contact",
    name: "Zarif Rahimi",
    firstName: "Zarif",
    lastName: "Rahimi",
    phone: "+93788111111",
  },
];
const native: Record<string, any> = {
  View: "View",
  Text: "Text",
  TextInput: "TextInput",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Image: "Image",
  ActivityIndicator: "Spinner",
  RefreshControl: "RefreshControl",
  KeyboardAvoidingView: "Keyboard",
  Keyboard: {
    isVisible: () => searchInputFocused,
    dismiss: () => {
      keyboardDismissals++;
    },
    scheduleLayoutAnimation: (event: unknown) => scheduledKeyboardLayouts.push(event),
    addListener(event: string, fn: (payload: any) => void) {
      const listener = { event, fn };
      keyboardListeners.add(listener);
      return { remove: () => keyboardListeners.delete(listener) };
    },
  },
  Platform: {
    get OS() {
      return platform;
    },
    select: (values: any) => values[platform],
  },
  StyleSheet: { create: (styles: any) => styles, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: screenWidth, height: 844, fontScale: screenFontScale }),
  BackHandler: {
    addEventListener: (_: string, listener: () => boolean) => {
      backListeners.add(listener);
      return { remove: () => backListeners.delete(listener) };
    },
    exitApp() {},
  },
  Linking: {
    openSettings: async () => {
      permissionRequests++;
    },
  },
  AppState: {
    get currentState() {
      return appState;
    },
    addEventListener: (_: string, listener: any) => {
      appListeners.add(listener);
      return { remove: () => appListeners.delete(listener) };
    },
  },
  Animated: {
    View: "AnimatedView",
    Value: class {
      constructor(public value: number) {}
      setValue(value: number) {
        this.value = value;
      }
    },
    spring: (_value: unknown, options: { toValue: number }) => {
      springTargets.push(options.toValue);
      return { start() {}, stop() {} };
    },
  },
};
const fonts = {
  sansRegular: "Regular",
  sansMedium: "Medium",
  sansSemi: "Semi",
  sansBold: "Bold",
  monoMedium: "Mono",
  monoSemi: "MonoSemi",
  monoBold: "MonoBold",
};
const tokens = {
  TOUCH_MIN: 44,
  radius: { sm: 8, md: 12, pill: 999 },
  icon: { header: 24, row: 20, trailing: 16 },
  typography: {},
};
function compile(file: string, mocks: Record<string, any>) {
  const exports: any = {};
  const js = ts.transpileModule(readFileSync(require.resolve(file), "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  new Function("require", "exports", "setTimeout", "clearTimeout", "__DEV__", js)(
    (name: string) => {
      const loading =
        !(name in mocks) && mockLoadingComponent(name, mocks["react-native"]?.ActivityIndicator);
      if (loading) return loading;
      const rates = !(name in mocks) && mockRates(name);
      if (rates) return rates;
      const number = mockCustomerNumber(name, mocks);
      if (number) return number;
      assert.ok(name in mocks, `${file}: unexpected dependency ${name}`);
      return mocks[name];
    },
    exports,
    (fn: () => void, ms: number) => {
      const id = ++nextTimer;
      delays.set(id, ms);
      timers.set(id, fn);
      return id;
    },
    (id: number) => timers.delete(id),
    false,
  );
  return exports;
}
const contactsHook = compile("../use-device-contacts", {
  react,
  "react-native": native,
  "./contacts-sync": {
    readDeviceContacts: async ({ requestPermission = false } = {}) => {
      contactsReads++;
      if (requestPermission) permissionRequests++;
      return { contacts: deviceContacts, granted: false, canAskAgain: true, limited: false };
    },
  },
});
const merge = compile("../contacts-merge", {
  "./phone-match": require("../phone-match"),
  "./digits": { toAsciiDigits },
  "./search": search,
});
const ledgerEvents = compile("../ledger-events", { react, "react-native": native });
const roleHooks = compile("../use-vault-role", {
  react,
  "react-native": native,
  "./ledger-events": ledgerEvents,
  "expo-router": { useFocusEffect: (fn: any) => react.useEffect(fn, [fn, focusEpoch]) },
  "./db-tx": {
    getAccountIdSync: () => "account",
    onAccountIdentityChanged: () => () => {},
    getDb: async () => ({
      getAllAsync: async () => {
        const capturedRole = role;
        if (delayedRole) await delayedRole;
        if (roleReadFails) throw new Error("fixture role read failed");
        return [{ account_id: "account", role: capturedRole, revoked_at: null }];
      },
    }),
  },
  "./effective-account": { resolveAccountIdCandidates: async () => ["account"] },
  "./keep-same": require("../keep-same"),
  "./projection/role-gate": { invalidateRoleGateCache() {} },
  "./vault-custom-role-policy": {
    customRoleAllowsAction: () => true,
    readCachedCustomRole: async () => null,
  },
  "./tally-note-policy": compile("../tally-note-policy", {
    "./digits": require("../digits"),
    "./effective-account": { resolveAccountIdCandidates: async () => ["account"] },
    "./events": require("../events"),
    "./vault-roles": require("../vault-roles"),
  }),
  "./vault-roles": { canPerformAction },
});
const sharedMocks: Record<string, any> = {
  react,
  "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
  "react-native": native,
  "react-native-gesture-handler": {
    GestureDetector: "GestureDetector",
    useNativeGesture: () => ({ kind: "native" }),
    Gesture: {
      Native: () => {
        const gesture = {
          kind: "native",
          shouldActivateOnStart: (_value: boolean) => gesture,
          disallowInterruption: (_value: boolean) => gesture,
        };
        return gesture;
      },
    },
  },
  "expo-router": {
    Stack: { Screen: "StackScreen" },
    useIsFocused: () => homeOwnerFocused,
    useRouter: () => router,
    useLocalSearchParams: () => routeParams,
    usePreventRemove: () => () => {},
    Redirect: "Redirect",
    useFocusEffect: (fn: any) =>
      react.useEffect(
        () => (homeOwnerFocused && !focusEventPending ? fn() : undefined),
        [fn, focusEpoch, homeOwnerFocused, focusEventPending],
      ),
  },
  "@expo/vector-icons": { Ionicons: "Icon" },
  "expo-blur": { BlurTargetView: "BlurTargetView" },
  "react-native-safe-area-context": {
    SafeAreaView: "SafeArea",
    useSafeAreaInsets: () => ({ top: 0, bottom: dockInset, left: 0, right: 0 }),
  },
};
const libMocks: Record<string, any> = {
  "account-deletion-backup": { phoneOnlyWork: async () => ({ count: 0 }) },
  "people-search": {
    usePeopleSearch: (query: string, enabled: boolean) => {
      directoryQuery = query;
      return {
        visible: enabled && !!cachedAccountId && query.trim().length >= 2,
        people: directoryPeople,
        friendPersonIds: directoryFriendPersonIds,
        existingPersonIds: {},
        vaultId,
        loading: false,
        error: false,
        hasMore: false,
        retry: () => {},
      };
    },
  },
  "customer-note": require("../customer-note"),
  "use-store-review-prompt": {
    useStoreReviewPrompt: (options: NonNullable<typeof reviewPromptOptions>) => {
      reviewPromptOptions = options;
      return () => reviewInteractionCancels++;
    },
  },
  colors: { colors },
  "primary-theme": { usePrimary: () => standardPrimary },
  "tabs/link-status": require("../tabs/link-status"),
  "tabs/use-invitation-time": { useInvitationTime: () => Date.now() },
  currency: {
    applyVaultCurrency: async () => {},
    getEnabledCurrencies: async (id: string) => {
      if (failedEnabledCurrencies.has(id)) throw new Error("fixture currency read failed");
      return (
        delayedEnabledCurrencies.get(id) ?? [
          ...(enabledCurrenciesByVault.get(id) ?? enabledCurrencies),
        ]
      );
    },
    getCurrencyLabel: (code: string) => code,
    getCurrentCurrencySymbol: () => selectedCurrency,
    getCurrentCurrencyCode: () => selectedCurrency,
    setCurrentCurrency: changeCurrency,
    useCurrency: () => {
      const [code, setCode] = react.useState(selectedCurrency);
      react.useEffect(() => {
        currencyListeners.add(setCode);
        return () => currencyListeners.delete(setCode);
      }, []);
      return code;
    },
  },
  direction: {
    useIsRTL: () => rtl,
    rowDir: (value: boolean) => ({ flexDirection: value ? "row-reverse" : "row" }),
    textDir: (value: boolean) => ({ textAlign: value ? "right" : "left" }),
    trackingSafe: () => ({}),
    bidiIsolate: (value: string) => value,
    ltrIsolate: (value: string) => value,
  },
  fonts: { fonts, sansLineHeight: (_: number, height: number) => height },
  format: { formatAmount: String },
  i18n: {
    t: (key: string, params?: Record<string, unknown>) => {
      tParams.set(key, params);
      return key;
    },
    getLocale: () => (rtl ? "fa" : "en"),
  },
  "customer-list": require("../customer-list"),
  "selection-summary": require("../selection-summary"),
  "multi-currency-view": require("../multi-currency-view"),
  "settled-customers": require("../settled-customers"),
  mesh: {},
  "customer-groups": { readCustomerGroups: async () => ({ ...groupState, groupByPerson: {} }) },
  "credit-limits": {
    readCreditPoliciesForPeople: async () => ({}),
    creditStatusForBalance: () => "none",
    refreshCreditPolicies: async () => {},
  },
  "credit-policy-events": { onCreditPoliciesChanged: () => () => {} },
  sync: { syncActiveVaultNow: async () => "updated" },
  "tabs/sync": { syncAllTabs: async () => {} },
  tokens,
  "use-kaata-rights": { prepareKaataRights: () => null },
  "use-vault-role": roleHooks,
  "use-search-focus-effect": {
    useSearchFocusEffect: sharedMocks["expo-router"].useFocusEffect,
  },
  "native-search": { afterNativeSearchClosed: () => false },
  "db-tx": {
    clearActiveVaultId: async () => {
      vaultId = null;
    },
    getAccountIdSync: () => cachedAccountId,
    getSessionAccountIdSync: () => cachedAccountId,
    getInstallIdSync: () => "install",
    onAccountIdentityChanged: (fn: () => void) => {
      identityListeners.add(fn);
      return () => {
        identityListeners.delete(fn);
      };
    },
    getActiveVaultIdSyncMaybe: () => vaultId,
    isLimitedVault: () => limitedBook,
    getLimitedState: () => ({ books: [] }),
    onLimitedAccessChanged: () => () => {},
    getActiveVaultId: async () => vaultId,
    setActiveVaultId: async (id: string | null) => {
      if (vaultSwitchFails) throw new Error("fixture switch failed");
      vaultId = id;
      dirty = true; // The live customer scope publishes the new kaata before its rows arrive.
    },
  },
  db: {
    getLocalSelf: async () => ({ name: "Owner", shop_name: "Shop", phone: null }),
    listAllPeople: async (scope: string | null = vaultId) => {
      homeReadScopes.push(scope);
      return peopleByVault.get(scope) ?? [];
    },
    listCurrencyBalanceSummaries: async () => [
      {
        currency: selectedCurrency,
        collect: sumAmounts(
          (peopleByVault.get(vaultId) ?? []).filter((p) => p.balance > 0).map((p) => p.balance),
        ),
        pay: sumAmounts(
          (peopleByVault.get(vaultId) ?? []).filter((p) => p.balance < 0).map((p) => -p.balance),
        ),
        pending: false,
      },
    ],
    listAllPeopleForSearch: async (
      scope: string | null = vaultId,
      currency?: string,
      options?: { allCurrencies?: boolean },
    ) => {
      if (screen === home) homeReadScopes.push(scope);
      else contactReadRequests.push([scope, currency, options]);
      const rows = peopleByVault.get(scope) ?? [];
      if (delayedPeople) await delayedPeople;
      return rows.map((person) => ({
        ...person,
        selection_totals: {
          debtCount: person.balance > 0 ? 1 : 0,
          creditCount: person.balance < 0 ? 1 : 0,
          debtMinor: Math.round(Math.max(0, person.balance) * 100),
          creditMinor: Math.round(Math.max(0, -person.balance) * 100),
        },
      }));
    },
    getActiveVaultArchivedAt: async () => null,
    getActiveVaultArchivedState: async () => delayedGuard ?? { state: archivedState },
    getAppMeta: async (key: string) =>
      key === "account_id" ? persistedAccountId : (homePreferenceMeta.get(key) ?? null),
    setAppMeta: async (key: string, value: string) => {
      homePreferenceMeta.set(key, value);
    },
    listActiveVaults: async () =>
      activeVaultsOverride ?? (vaultId ? [{ id: vaultId, name: "Shop", currency: "AFN" }] : []),
    listRestorableVaults: async () => deletedVaults,
    archivePerson: async (
      id: string,
      expectedScope?: { vaultId: string; accountId: string | null },
    ) => {
      if (expectedScope) {
        assert.equal(expectedScope.vaultId, vaultId);
        assert.equal(expectedScope.accountId, cachedAccountId);
      }
      const scope = vaultId;
      archivedPeople.push({ id, vaultId: scope, accountId: cachedAccountId });
      if (delayedArchive) await delayedArchive;
      if (archiveFailures.has(id)) throw new Error("fixture archive failed");
      peopleByVault.set(
        scope,
        (peopleByVault.get(scope) ?? []).filter((person) => person.id !== id),
      );
    },
    createPerson: async (...args: any[]) => {
      writes.push(args);
      return { ok: true, id: "created" };
    },
  },
  auth: {
    getSessionUser: async () => null,
    signOut: async () => {},
    captureCurrentSession: async () => ({
      accountId: cachedAccountId,
      jwt: cachedAccountId ? "test-session" : null,
    }),
    applyForUnchangedLocalSession: async (
      session: { accountId: null; jwt: null },
      work: () => Promise<boolean>,
    ) => {
      assert.equal(cachedAccountId, null);
      assert.equal(session.jwt, null);
      assert.equal(session.accountId, null);
      return work();
    },
    applyForCurrentSession: async (
      session: { accountId: string },
      work: () => Promise<boolean>,
    ) => {
      assert.ok(session.accountId);
      assert.equal(session.accountId, cachedAccountId);
      return work();
    },
  },
  "ledger-events": ledgerEvents,
  transactions: { useTransactionAccess: () => transactionAccess },
  pro: {
    hasGold: () => goldActive,
    usePro: () => ({ active: goldActive, ready: true }),
    refreshPro: async () => null,
  },
  "pro-copy": { proCopy: () => ({ title: "Kaata Gold" }) },
  "transfer-copy": require("../transfer-copy"),
  "transfer-fill": require("../transfer-fill"),
  "app-meta-context": { useAppMeta: () => ({ forceUpdate: false }) },
  "kaata-use": require("../kaata-use"),
  "background-cycle": compile("../background-cycle", { "react-native": native }),
  "list-rest": require("../list-rest"),
  "sponsor-placement": {
    useSponsorPlacement: (_locale: string, context: typeof sponsorContext) => {
      sponsorContext = context;
      return { placement: null };
    },
  },
  money: { sumAmounts },
  "battery-exemption": new Proxy({}, { get: () => async () => false }),
  "trust/backfill": { ensureChainBackfill: async () => {} },
  "vault-api": { retryPendingVaultMaterialize: async () => {} },
  "person-new-matches": require("../person-new-matches"),
  "customer-reference": compile("../customer-reference", {
    "./search": require("../search"),
    "./edit-text": require("./edit-words-fixture").editWords("en"),
    "./direction": { ltrIsolate: (value: string) => value },
  }),
  "contacts-merge": merge,
  "contacts-sync": {
    joinName: (first: string, last: string) => [first, last].filter(Boolean).join(" ").trim(),
  },
  digits: { toAsciiDigits },
  "event-log": {
    EventSigningUnavailableError: class extends Error {},
    RoleGateRejectionError: class extends Error {},
  },
  phone: {
    normalizePhone: require("../phone-match").normalizeContactPhone,
    getCountry: () => ({ code: "AF", flag: "AF", dialCode: "+93" }),
    getCurrentDefaultCountryCode: () => "AF",
    inferCountryFromE164: () => "AF",
  },
  "person-save-error": {
    classifyPersonSaveError: () => "unknown",
    recordPersonSaveError: async () => {},
  },
  search,
  "use-device-contacts": contactsHook,
};
const drafts = compile("../person-draft", {
  "expo-crypto": require("node:crypto"),
  "./contacts-merge": merge,
  "./contacts-sync": compile("../contacts-sync", {
    "expo-contacts/legacy": {},
    "./phone-match": require("../phone-match"),
  }),
  "./customer-reference": libMocks["customer-reference"],
  "./db-tx": libMocks["db-tx"],
  "./digits": { toAsciiDigits },
});
libMocks["person-draft"] = drafts;
const { FloatingAddButton } = compile("../../components/NewBillButton", {
  ...sharedMocks,
  "../lib/bill-book-copy": {},
  "../lib/colors": libMocks.colors,
  "../lib/primary-theme": libMocks["primary-theme"],
  "../lib/direction": libMocks.direction,
  "../lib/i18n": libMocks.i18n,
  "../lib/tokens": {
    ...tokens,
    space: { sm: 8, md: 12, lg: 16, xl: 20 },
    lift: {},
  },
});
const componentMocks: Record<string, any> = {
  LoadingSkeleton: { LoadingSkeleton: "LoadingSkeleton" },
  ProfileSettingsSheet: { ProfileSettingsSheet: "ProfileSettingsSheet" },
  DeviceContactResults: { DeviceContactResults: "DeviceContactResults" },
  "inventory/InventoryHome": { InventoryHome: "InventoryHome" },
  PeopleSearchSection: { PeopleSearchSection: "PeopleSearchSection" },
  DiscoveredPersonDialog: { DiscoveredPersonDialog: "DiscoveredPersonDialog" },
  CustomerRows: compile("../../components/CustomerRows", {
    ...sharedMocks,
    "../lib/colors": { colors },
    "../lib/format": { formatRelative: (at: number, now: number) => `${now - at} ms ago` },
    "./PersonRow": { PersonRow: "PersonRow" },
  }),
  CustomerListSheet: {
    CustomerListSheet: "CustomerListSheet",
    CustomerListOptions: "CustomerListOptions",
  },
  SearchSheet: { SearchSheet: "SearchSheet" },
  SearchFieldTrigger: { SearchFieldTrigger: "SearchFieldTrigger" },
  SearchControlSlot: { SearchControlSlot: "SearchControlSlot" },
  SearchKeyboardMotion: {
    SearchKeyboardFrame: "SearchKeyboardFrame",
    SearchKeyboardFooter: "SearchKeyboardFooter",
  },
  SheetBackdrop: { useSheetMotionPreference: () => reducedMotion },
  BottomSheet: { BottomSheet: "BottomSheet" },
  ConfirmDialog: { ConfirmDialog: "ConfirmDialog" },
  Button: { Button: "Button" },
  EmptyState: { EmptyState: "EmptyState" },
  InitialAvatar: { InitialAvatar: "Avatar" },
  PublicPersonAvatar: { PublicPersonAvatar: "PublicPersonAvatar" },
  NotificationInbox: {
    FullNotificationInbox: "FullInbox",
    useNotificationInbox: () => ({ count: 5 }),
  },
  BooksPage: { BooksPage: "BooksPage", HawalaTab: "HawalaTab" },
  NewBillButton: {
    NEW_BILL_CLEARANCE: 64,
    FLOATING_ADD_CLEARANCE: 64,
    FloatingAddButton: "FloatingAddButton",
  },
  PersonRow: { PersonRow: "PersonRow" },
  HomeBalanceSummary: { HomeBalanceSummary: "HomeBalanceSummary" },
  HomeFriendsSection: { HomeFriendsSection: "HomeFriendsSection" },
  HomePersonalBackupOffer: { HomePersonalBackupOffer: "HomePersonalBackupOffer" },
  HomeSafetyLine: { HomeSafetyLine: "HomeSafetyLine" },
  HomeBalanceFilterSwipe: { HomeBalanceFilterSwipe: "HomeBalanceFilterSwipe" },
  HomeFilterPopover: { HomeFilterPopover: "HomeFilterPopover" },
  SettledAccountsSection: { SettledAccountsSection: "SettledAccountsSection" },
  SelectionToolbar: { SelectionToolbar: "SelectionToolbar", SelectionMark: "SelectionMark" },
  SelectionMark: { SelectionMark: "SelectionMark" },
  SponsorBanner: { SponsorBanner: "SponsorBanner", bannerShape: () => "" },
  SponsorSlot: { SponsorSlot: "SponsorSlot" },
  SponsorButton: { SponsorButton: "SponsorButton" },
  Toast: {
    useToast: () => toast,
    ToastHost: "ToastHost",
  },
  UpdateBanner: { UpdateBanner: "UpdateBanner" },
  LostHawalas: { LostHawalas: "LostHawalas" },
  VaultPickerSheet: { VaultPickerSheet: "VaultPicker" },
  CountryPickerSheet: { CountryPickerSheet: "CountryPicker" },
  SettingsScreen: { ScreenHeader: "Header" },
  SharedAccountBadge: { SharedAccountBadge: "SharedBadge" },
};
function screenMocks(prefix: string) {
  return {
    ...sharedMocks,
    ...Object.fromEntries(
      Object.entries(libMocks).map(([name, value]) => [`${prefix}lib/${name}`, value]),
    ),
    ...Object.fromEntries(
      Object.entries(componentMocks).map(([name, value]) => [`${prefix}components/${name}`, value]),
    ),
  };
}
const list = homeListMocks({
  db: libMocks.db,
  dbTx: libMocks["db-tx"],
  currency: libMocks.currency,
  direction: libMocks.direction,
  i18n: libMocks.i18n,
  // The database knows about a note before the list does.
  notEmpty: (ids) => ids.some((id) => !emptyPeople.has(id)),
  canArchive: (ids) => !ids.some((id) => archiveFailures.has(id)),
});
libMocks["home-memory"] = list.modules["../lib/home-memory"];
libMocks["home-scope"] = list.modules["../lib/home-scope"];
const homeModule = compile("../../app/index", {
  "../components/RialReview": { RialReview: () => null },
  ...screenMocks("../"),
  ...list.modules,
  "../components/NotificationDropdown": mockNotificationDropdown(react.useState),
  "../lib/profile-photo": require("../profile-photo"),
  "../lib/hawala-queue": { UnsentHawalaError: class extends Error {} },
  "../lib/use-session-profile": {
    useSessionProfile: (id: string | null, cached: unknown) => (id ? cached : null),
  },
  "../components/HomeTabBar": {
    HomeTabBar: "HomeTabBar",
    useHomeTabMotion: () => ({ dockScroll: { onScroll: () => {} } }),
    HomeNotificationButton: "HomeNotificationButton",
    homeTabClearance: (inset: number) =>
      60 + (platform === "android" ? inset + 14 : Math.max(14, inset)),
    homeTabCopy: {
      en: {
        search: "Search",
        transactions: "Daybook",
        dashboard: "Dashboard",
        inventory: "Inventory",
        profile: "Profile",
        notifications: "Notifications",
      },
      fa: {
        search: "جستجو",
        transactions: "روزنامچه",
        dashboard: "داشبورد",
        inventory: "موجودی",
        profile: "پروفایل",
        notifications: "اعلان‌ها",
      },
    },
  },
  "./summary": { DashboardPage: "DashboardPage" },
  "./transactions": { TransactionsPage: "TransactionsPage" },
  "../components/AllKaataResults": {
    AllKaataResults: "AllKaataResults",
    SearchScope: "SearchScope",
  },
  "expo-haptics": {
    impactAsync: async () => {},
    selectionAsync: async () => {},
    ImpactFeedbackStyle: { Light: "light", Soft: "soft" },
  },
});
const home = homeModule.default;
const nativeSearchRoute = compile("../../app/customer-search", {
  ...sharedMocks,
  "./index": homeModule,
}).default;
const customerSearch = () => {
  const route: Node = nativeSearchRoute();
  return route.type(route.props);
};
const addOrFind = compile("../../app/person/new", screenMocks("../../")).default;
function unmountList() {
  pageHooks?.hooks.unmount();
  pageHooks = undefined;
  for (const rows of customerRowHooks.values()) rows.unmount();
  customerRowHooks.clear();
  activePageReact = null;
}
function settleScreenCommit() {
  for (let turn = 0; turn < 10 && (dirty || effects.length); turn++) {
    if (dirty) {
      dirty = false;
      cursor = 0;
      tree = screen();
    }
    effects.splice(0).forEach((effect) => effect());
  }
}
function openCustomerSearch() {
  assert.equal(screen, home, "Only Home launches a customer Search route");
  assert.equal(homeStackSlots, null);
  homeOwnerFocused = false;
  dirty = true;
  settleScreenCommit();
  unmountList();
  homeStackSlots = slots;
  slots = [];
  screen = customerSearch;
  homeOwnerFocused = true;
  dirty = true;
}
function closeCustomerSearch() {
  assert.ok(homeStackSlots, "Native Back has the mounted Home screen underneath");
  unmountList();
  for (const slot of slots) slot?.cleanup?.();
  slots = homeStackSlots;
  homeStackSlots = null;
  screen = home;
  dirty = true;
}
function unmount() {
  unmountList();
  for (const slot of slots) slot?.cleanup?.();
  for (const slot of homeStackSlots ?? []) slot?.cleanup?.();
  slots = [];
  homeStackSlots = null;
  effects = [];
  timers.clear();
  appListeners.clear();
  identityListeners.clear();
  backListeners.clear();
}
let dockInset = 0;
function fixture(
  component: () => Node,
  nextRole: typeof role,
  nextRtl = false,
  nextPlatform = "android",
) {
  unmount();
  // Every case is a phone that was just started.
  roleHooks.invalidateVaultRoleCache();
  list.forget();
  screen = component;
  transactionAccess = goldActive = true;
  limitedBook = false;
  role = nextRole;
  rtl = nextRtl;
  platform = nextPlatform;
  dockInset = 0;
  vaultId = "kaata";
  archivedState = "active";
  delayedGuard = null;
  delayedRole = null;
  delayedPeople = null;
  peopleByVault = new Map([["kaata", people]]);
  appState = "active";
  roleReadFails = false;
  persistedAccountId = null;
  cachedAccountId = null;
  selectedCurrency = "AFN";
  enabledCurrencies = ["AFN"];
  enabledCurrenciesByVault.clear();
  delayedEnabledCurrencies.clear();
  failedEnabledCurrencies.clear();
  screenWidth = 390;
  screenFontScale = 1;
  routeParams = {};
  keyboardDismissals = 0;
  searchInputBlurs = 0;
  searchInputFocuses = 0;
  searchInputFocused = false;
  filterViewportHeight = 600;
  filterTriggerY = 548;
  delayFilterMeasurements = false;
  pendingFilterMeasurements.length = 0;
  reducedMotion = false;
  sponsorContext = null;
  reviewPromptOptions = null;
  reviewInteractionCancels = 0;
  scheduledKeyboardLayouts.length = 0;
  springTargets.length = 0;
  groupState = { groups: [], groupsByPerson: {} };
  focusEpoch = 0;
  homeOwnerFocused = true;
  focusEventPending = false;
  routes.length = 0;
  searchNavigation.length = 0;
  hasBackHistory = true;
  toasts.length = 0;
  writes.length = 0;
  homePreferenceMeta.clear();
  archivedPeople.length = 0;
  archiveFailures.clear();
  delayedArchive = null;
  contactsReads = 0;
  permissionRequests = 0;
  activeVaultsOverride = null;
  deletedVaults = [];
  vaultSwitchFails = false;
  homeReadScopes.length = 0;
  contactReadRequests.length = 0;
  directoryPeople = [];
  directoryFriendPersonIds = undefined;
  directoryQuery = "";
  dirty = true;
}
async function flush() {
  for (let turn = 0; turn < 30; turn++) {
    if (dirty) {
      dirty = false;
      cursor = 0;
      tree = screen();
    }
    const batch = effects.splice(0);
    batch.forEach((effect) => effect());
    await Promise.resolve();
  }
  assert.equal(dirty, false, "fixture reached a stable render");
}
async function runTimers() {
  const scheduled = [...timers.values()];
  timers.clear();
  scheduled.forEach((fn) => fn());
  await flush();
}
function changeAppState(next: string) {
  appState = next;
  for (const listener of [...appListeners]) listener(next);
}
function applyRole(next: typeof role) {
  role = next;
  roleHooks.invalidateVaultRoleCache(vaultId!);
  ledgerEvents.emitLedgerApplied(vaultId, "remote");
}
const personRows = () =>
  nodes(tree).filter(
    (node) =>
      node.type === "Pressable" &&
      node.props.accessibilityRole === "button" &&
      nodes(node).some(
        (child) =>
          child.type === "Text" &&
          [...peopleByVault.values()].flat().some((person) => child.props.children === person.name),
      ),
  );

async function main() {
  {
    fixture(home, "owner");
    await flush();
    homeOwnerFocused = false;
    dirty = true;
    await flush();
    const reads = homeReadScopes.length;
    const waiting = () => [...timers.keys()].filter((id) => delays.get(id) === 1500);
    ledgerEvents.emitLedgerApplied(vaultId, "local");
    const first = waiting()[0];
    assert.ok(first, "covered Home schedules a delayed read");
    let finishFirst!: () => void;
    const previous = ledgerEvents.trackCustomerRead(new Promise<void>((done) => { finishFirst = done; }));
    ledgerEvents.emitLedgerApplied(vaultId, "local");
    assert.equal(waiting().length, 1);
    assert.ok(!timers.has(first), "the latest change restarts the delay");

    let finish!: () => void;
    const customer = ledgerEvents.trackCustomerRead(new Promise<void>((done) => { finish = done; }));
    await runTimers();
    assert.equal(homeReadScopes.length, reads, "Home waits for the customer's own read");
    finishFirst();
    await previous;
    await runTimers();
    assert.equal(homeReadScopes.length, reads, "finishing the first read cannot release the second");
    finish();
    await customer;
    await runTimers();
    assert.equal(homeReadScopes.length, reads + 1, "one hidden read for the burst");

    ledgerEvents.emitLedgerApplied(vaultId, "local");
    homeOwnerFocused = true;
    dirty = true;
    await flush();
    assert.equal(homeReadScopes.length, reads + 2, "Back reads immediately");
    await runTimers();
    assert.equal(homeReadScopes.length, reads + 2, "no delayed read after Back");
  }
  for (const input of [deviceContacts[0], "Zarif Rahimi", "۰۰۹۳۷۸۸۱۱۱۱۱۱"]) {
    fixture(addOrFind, "owner");
    cachedAccountId = "signed-in";
    const draft = drafts.preparePersonDraft(input);
    routeParams = { mode: "add", draft };
    await flush();
    const numberOnly = typeof input === "string" && input.startsWith("۰");
    const first = byLabel("personEdit.firstName.label")!.props;
    const last = byLabel("personEdit.lastName.label")!.props;
    const phone = byLabel("personEdit.phone.label")!.props;
    assert.equal(first.value, numberOnly ? "" : "Zarif");
    assert.equal(last.value, numberOnly ? "" : "Rahimi");
    assert.equal(phone.value, typeof input === "string" ? (numberOnly ? input : "") : input.phone);
    assert.equal(find("Button")!.props.disabled, numberOnly);
    assert.equal(drafts.getPersonDraft(draft), null, "The mounted form consumes the handoff");
    assert.equal(contactsReads, 0, "No second phone-book scan inside a draft");
    assert.equal(directoryQuery, "", "A contact never becomes a directory lookup");
    assert.ok(!nodes(tree).some((n) => n.props.testID === "person-contact-list"));
    assert.equal(writes.length, 0, "A prefill is never a confirmed customer");
    first.onChangeText("Edited");
    await flush();
    const save = find("Button")!.props.onPress;
    save();
    save();
    await flush();
    assert.deepEqual(writes, [["Edited", last.value || null, phone.value || null, "AF"]]);
  }
  for (const change of ["vault", "account", "role"]) {
    fixture(addOrFind, "owner");
    routeParams = { mode: "add", draft: drafts.preparePersonDraft(deviceContacts[0]) };
    await flush();
    const save = find("Button")!.props.onPress;
    if (change === "vault") vaultId = "new-vault";
    if (change === "account") {
      cachedAccountId = "new-account";
      for (const fn of [...identityListeners]) fn();
    }
    if (change === "role") applyRole("viewer");
    dirty = true;
    await runTimers();
    save();
    await flush();
    assert.equal(writes.length, 0, "No stale draft save after " + change);
    assert.ok(!byLabel("personEdit.firstName.label"), "Hide draft after " + change);
  }
  for (const qrRole of ["owner", "viewer"] as const) {
    fixture(addOrFind, qrRole);
    await flush();
    assert.equal(find("Header")!.props.trailing, null, "signed-out Add/Find hides the QR action");
    cachedAccountId = "qr-account";
    for (const notify of identityListeners) notify();
    await flush();
    const qr = find("Header")!.props.trailing;
    assert.equal(qr.props.accessibilityLabel, "peopleQr.scanCode");
    assert.equal(qr.props.accessibilityRole, "button");
    const beforeDismiss = keyboardDismissals;
    qr.props.onPress();
    qr.props.onPress();
    assert.deepEqual(routes, [{ pathname: "/people/qr", params: { mode: "scan" } }]);
    assert.equal(keyboardDismissals, beforeDismiss + 1, "scanner navigation dismisses inputs");
    assert.equal(writes.length, 0, "opening QR does not create a financial contact");
    homeOwnerFocused = false;
    dirty = true;
    await flush();
    qr.props.onPress();
    assert.equal(routes.length, 1, "the background Add/Find screen cannot reopen the scanner");
    homeOwnerFocused = true;
    dirty = true;
    await flush();
    const restoredQr = find("Header")!.props.trailing;
    const initialVault = vaultId;
    vaultId = "another-vault";
    restoredQr.props.onPress();
    assert.equal(routes.length, 1, "a retained button checks its originating vault");
    vaultId = initialVault;
    cachedAccountId = null;
    for (const notify of identityListeners) notify();
    cachedAccountId = "qr-account";
    for (const notify of identityListeners) notify();
    restoredQr.props.onPress();
    assert.equal(routes.length, 1, "sign-out and same-account return invalidates the old button");
    await flush();
    find("Header")!.props.trailing.props.onPress();
    assert.equal(routes.length, 2, "a fresh focused button opens after an identity refresh");
  }

  fixture(addOrFind, "viewer");
  let resolveInitialRole!: () => void;
  delayedRole = new Promise((resolve) => {
    resolveInitialRole = resolve;
  });
  await flush();
  assert.equal(
    find("Header")?.props.title,
    "personFind.title",
    "role lookup starts in find-only mode",
  );
  assert.equal(find("Button"), undefined);
  assert.equal(contactsReads, 0, "unresolved role never starts a phone-book read");
  resolveInitialRole();
  await flush();
  assert.equal(contactsReads, 0, "resolved viewer never starts a phone-book read");

  for (const nextPlatform of ["android", "ios"])
    for (const nextRtl of [false, true]) {
      const linked: FixturePerson = { ...people[0], tab_id: "link", tab_closed_at: null };
      const statuses: [FixturePerson, boolean, boolean][] = [
        [people[0], false, false],
        [{ ...linked, tab_other_joined: 0 }, false, true],
        [linked, false, true],
        [{ ...linked, tab_other_joined: 1 }, true, false],
        [{ ...linked, tab_other_joined: 1, tab_closed_at: 100 }, false, false],
        [
          {
            ...linked,
            tab_other_joined: 1,
            currency_balances: [
              { ...linked, currency: "AFN", tab_other_joined: 1, tab_closed_at: 100 },
              { ...linked, currency: "USD", tab_other_joined: 0 },
            ],
          },
          false,
          true,
        ],
        [
          {
            ...linked,
            tab_other_joined: 0,
            currency_balances: [
              { ...linked, currency: "AFN", tab_other_joined: 0 },
              { ...linked, currency: "USD", tab_other_joined: 1 },
            ],
          },
          true,
          true,
        ],
      ];
      for (const [person, joined, waiting] of statuses) {
        fixture(addOrFind, "viewer", nextRtl, nextPlatform);
        peopleByVault.set("kaata", [person]);
        await flush();
        assert.deepEqual(
          contactReadRequests[0],
          ["kaata", undefined, { allCurrencies: true }],
          "contact search loads authoritative join state across currencies",
        );
        const row = personRows()[0];
        assert.ok(row);
        assert.equal(
          nodes(row).some((node) => node.type === "SharedBadge"),
          joined,
          "only an open joined account gets a blue badge in contact search",
        );
        const waitingTexts = nodes(row).filter(
          (node) =>
            node.type === "Text" && String(node.props.children).startsWith("tab.chip.waiting"),
        );
        assert.equal(
          waitingTexts.length,
          waiting ? 1 : 0,
          "pending or unknown joins receive one explicit neutral waiting label",
        );
        if (waiting)
          assert.equal(flattenStyle(waitingTexts[0].props.style).color, colors.textSubtle);
        if (waiting && joined) assert.ok(text(row).includes("tab.chip.waiting · AFN"));
        assert.equal(
          text(row).split(person.phone).length - 1,
          1,
          "the phone remains visible once alongside join status",
        );
        row.props.onPress();
        assert.deepEqual(
          routes.at(-1),
          { pathname: "/person/[id]", params: { id: person.id } },
          "status presentation does not change opening the contact",
        );
      }
    }

  for (const otherJoined of [0, 1] as const) {
    fixture(addOrFind, "viewer");
    const preferred: FixturePerson = {
      ...people[0],
      currency: "AFN",
      balance: 0,
      last_entry_at: null,
    };
    const foreign: FixturePerson = {
      ...people[0],
      currency: "USD",
      balance: 50,
      last_entry_at: 100,
      tab_id: "foreign-shared",
      tab_closed_at: null,
      tab_other_joined: otherJoined,
    };
    peopleByVault.set("kaata", [
      { ...preferred, last_entry_at: 100, currency_balances: [preferred, foreign] },
    ]);
    await flush();
    const row = personRows()[0];
    const amount = nodes(row).find(
      (node) => typeof node.type === "function" && node.type.name === "RightAmount",
    )!;
    assert.ok(amount);
    assert.equal(amount.props.balance, 0);
    assert.equal(
      amount.props.hasEntries,
      false,
      "a foreign tally does not invent preferred-currency activity",
    );
    const renderedAmount = amount.type(amount.props);
    assert.ok(text(renderedAmount).includes("personAdd.rightAmount.new"));
    assert.equal(
      text(renderedAmount).includes("personAdd.rightAmount.settled"),
      false,
      "AFN without tallies is not mislabeled settled because USD has activity",
    );
    assert.equal(
      nodes(row).some((node) => node.type === "SharedBadge"),
      otherJoined === 1,
      "join presentation still reads the actual foreign-currency account",
    );
    assert.equal(
      nodes(row).some(
        (node) =>
          node.type === "Text" && String(node.props.children).startsWith("tab.chip.waiting"),
      ),
      otherJoined === 0,
    );
  }

  const homePages = () =>
    nodes(tree).filter((node) => typeof node.type === "function" && node.type.name === "HomePage");
  const renderList = (node: any): any => {
    if (Array.isArray(node)) return node.map(renderList);
    if (!node?.props) return node;
    if (typeof node.type === "function" && node.type.name === "CustomerRows") {
      const key = node.key ?? "active";
      if (!customerRowHooks.has(key)) customerRowHooks.set(key, uiHooks());
      const rowHooks = customerRowHooks.get(key)!;
      const previous = activePageReact;
      let rows: any;
      try {
        activePageReact = rowHooks.react;
        rows = rowHooks.render(() => node.type(node.props));
      } finally {
        activePageReact = previous;
      }
      return renderList(rows);
    }
    if (typeof node.type === "function" && node.type.name === "HomePage") {
      const key = node.key ?? node.props.scrollScope;
      if (pageHooks?.key !== key) {
        pageHooks?.hooks.unmount();
        pageHooks = { key, hooks: uiHooks() };
      }
      const previous = activePageReact;
      let page: any;
      try {
        activePageReact = pageHooks!.hooks.react;
        page = pageHooks!.hooks.render(() => node.type(node.props));
      } finally {
        activePageReact = previous;
      }
      return renderList(page);
    }
    if (typeof node.type === "function") return renderList(node.type(node.props));
    return { ...node, props: { ...node.props, children: renderList(node.props.children) } };
  };
  homeRenderedNodes = () =>
    screen === home || screen === customerSearch ? nodes(renderList(homePages())) : [];
  const homeInput = () => byLabel("customers.search")!;
  const homeOptions = async () => {
    await showSearch();
    if (!find("CustomerListOptions")) {
      byLabel("customers.listOptions")!.props.onPress();
      // The popover measures after its expanded commit in useLayoutEffect.
      // Settle that synchronous commit/effect sequence before inspecting it.
      settleScreenCommit();
    }
    assert.equal(
      find("HomeFilterPopover")!.props.below,
      false,
      "Filters open above the Search footer",
    );
    return find("CustomerListOptions")!;
  };
  const homeRows = () => {
    const rendered = homeRenderedNodes();
    const hidden = new Set(
      rendered
        .filter((node) => flattenStyle(node.props.style)?.display === "none")
        .flatMap((node) => nodes(node).filter((child) => child.type === "PersonRow")),
    );
    return rendered.filter((node) => node.type === "PersonRow" && !hidden.has(node));
  };
  const resultCounts = () =>
    homeRenderedNodes().filter(
      (node) =>
        node.type === "Text" &&
        ["customers.search.result", "customers.search.results"].includes(node.props.children),
    );
  const homeRow = (id: string) => homeRows().find((node) => node.props.person.id === id)!;
  const homeIds = () => homeRows().map((node) => node.props.person.id);
  const summaryPeople = () => find("HomeBalanceSummary")!.props.people;
  const overviewTotals = () => ({
    collect: sumAmounts(
      summaryPeople()
        .filter((person: any) => !person.tab_unsynced && person.balance > 0)
        .map((person: any) => person.balance),
    ),
    pay: sumAmounts(
      summaryPeople()
        .filter((person: any) => !person.tab_unsynced && person.balance < 0)
        .map((person: any) => -person.balance),
    ),
  });
  const selection = () => find("SelectionToolbar");
  const expectBottomDock = (selecting = false) => {
    const keyboard = renderList(find("SearchKeyboardFrame")!);
    assert.equal(find("Keyboard"), undefined, "Home has one native-motion frame and no JS avoider");
    assert.equal(flattenStyle(keyboard.props.style).flex, 1);
    const surface = tree;
    const target = [surface.props.children].flat().find((node) => node?.type === "BlurTargetView")!;
    assert.ok(target, "Home supplies a dedicated content blur target");
    const searching = !!homeInput();
    assert.ok(
      nodes(target).some(
        (node) =>
          node.type === "HomePage" ||
          (typeof node.type === "function" && node.type.name === "HomePage"),
      ),
    );
    assert.equal(!!byLabel("customers.listOptions"), searching, "Only Search offers filters");
    assert.notEqual(target.props.accessible, true);
    assert.equal(
      nodes(target).some((node) => node.type === "HomeFilterPopover"),
      false,
    );
    const children = [keyboard.props.children].flat().filter((node) => node?.props);
    const list = children.find((node) => nodes(node).some((child) => child.type === "ScrollView"));
    assert.ok(list);
    assert.equal(list.type, "View");
    assert.equal(flattenStyle(list.props.style).flex, 1, "Results fill the remaining space");
    const dockHost = nodes(target).find((node) => node.props.testID === "home-tab-dock");
    const dock = find("HomeTabBar");
    assert.equal(!!find("SearchKeyboardFooter"), searching);
    assert.equal(nodes(tree).filter((node) => node.type === "ToastHost").length, 1);
    const host = [list.props.children].flat().filter(Boolean).at(-1);
    assert.equal(host.type, "ToastHost", "Messages sit above the tabs or the Search field");
    const findButton = find("FloatingAddButton");
    const barHeight = 60 + (platform === "android" ? dockInset + 14 : Math.max(14, dockInset));
    if (findButton) {
      assert.equal(findButton.props.testID, "home-find-add");
      assert.equal(findButton.props.bottomClearance, barHeight);
      assert.equal(searching || selecting, false);
    }
    const clearance = searching || !dock ? 0 : barHeight + (findButton ? 64 : 0);
    assert.equal(host.props.bottom, clearance + 12, "Only Search already clears the bottom dock");
    assert.equal(
      nodes(list).some((node) => node.type === "TextInput"),
      false,
    );
    assert.equal(
      nodes(list).some((node) => node.type === "HomeBalanceSummary"),
      !searching,
    );
    const footers = children.filter((node) => node.props.testID === "search-footer");
    assert.equal(footers.length, searching ? 1 : 0);
    if (searching) {
      const footer = footers[0];
      assert.ok(nodes(list).some((node) => node.props.testID === "search-page"));
      assert.ok(
        !nodes(list).includes(footer),
        "The keyboard-aware footer stays outside the scrollable results",
      );
      assert.equal(footer.props.closedPadding, dockInset + 8);
      assert.equal(footer.props.openPadding, 8);
      assert.equal(keyboard.props.iosBottomBar, undefined);
      assert.equal(children.at(-1), footer, "The Search footer follows the flexible results body");
      assert.equal(keyboard.props.avoidAndroidKeyboard, true);
      const field = nodes(footer).find((node) => node.props.testID === "search-page-field")!;
      assert.equal(nodes(field).filter((node) => node.type === "TextInput").length, 1);
      assert.equal(nodes(target).filter((node) => node.type === "TextInput").length, 1);
      const header = nodes(target).find((node) => node.props.testID === "search-page")!;
      assert.equal(
        nodes(header).some((node) => node.type === "TextInput"),
        false,
      );
      assert.equal(flattenStyle(field.props.style).flexDirection, rtl ? "row-reverse" : "row");
      assert.ok(
        nodes(field).some((node) => node.props.accessibilityLabel === "customers.listOptions"),
      );
    } else {
      assert.ok(
        !nodes(keyboard).some((node) => node.props.accessibilityLabel === "customers.listOptions"),
      );
    }
    if (searching || byLabel("common.hideKeyboard")) {
      assert.equal(dockHost, undefined);
      assert.equal(dock, undefined);
    } else {
      assert.ok(dockHost && dock && nodes(dockHost).includes(dock));
      assert.equal(dock.props.active, "home");
      assert.equal(dockHost.type, "View");
      const hostStyle = flattenStyle(dockHost.props.style) ?? {};
      assert.equal(hostStyle.position, "absolute");
      assert.equal(dockHost.props.pointerEvents, "box-none");
      assert.equal(hostStyle.transform, undefined, "Toasts cannot translate the tabs");
      assert.equal(hostStyle.paddingBottom ?? 0, 0);
      assert.equal(hostStyle.marginBottom ?? 0, 0);
      assert.equal(
        nodes(keyboard).some((n) => n.type === "HomeTabBar"),
        false,
      );
    }
    const scrolling = nodes(list).find((node) => node.type === "ScrollView")!;
    const nativeScroll = nodes(list).find(
      (node) => node.type === "GestureDetector" && node.props.children === scrolling,
    )!;
    assert.ok(
      nativeScroll,
      "The existing native vertical scroll participates in gesture arbitration",
    );
    assert.equal(nativeScroll.props.gesture.kind, "native");
    assert.equal(
      nodes(scrolling).find((node) => node.type === "HomeBalanceFilterSwipe")!.props.nativeGesture,
      nativeScroll.props.gesture,
      "The balance filter shares the vertical scroll recognizer",
    );
    assert.equal(
      nodes(scrolling).some((node) => node.type === "HomeBalanceSummary"),
      !searching,
      "Only Home scrolls balance cards above customers",
    );
    const scrollChildren = [scrolling.props.children].flat().filter((node) => node?.props);
    assert.deepEqual(
      scrollChildren.map((node) => node.props.testID),
      ["home-balance-section", "home-nav-divider", "home-customer-content"],
    );
    assert.deepEqual(
      scrolling.props.stickyHeaderIndices,
      [1],
      "Only the divider pins below navigation",
    );
    assert.equal(flattenStyle(scrollChildren[2].props.style).paddingBottom, 24 + clearance);
    const divider = scrollChildren[1];
    assert.equal(divider.props.pointerEvents, "none");
    assert.equal(divider.props.accessible, false);
    assert.equal(flattenStyle(divider.props.style).display, selecting ? "none" : undefined);
    const balanceSection = nodes(list).find(
      (node) => node.props.testID === "home-balance-section",
    )!;
    assert.ok(balanceSection, "balance cards retain a dedicated layout section");
    assert.equal(flattenStyle(balanceSection.props.style).display, selecting ? "none" : undefined);
    assert.equal(balanceSection.props.pointerEvents, selecting ? "none" : "auto");
    assert.equal(balanceSection.props.accessibilityElementsHidden, selecting);
    assert.equal(
      balanceSection.props.importantForAccessibility,
      selecting ? "no-hide-descendants" : "auto",
    );
    assert.equal(
      nodes(balanceSection).some((node) => node.type === "HomeBalanceSummary"),
      !searching,
    );
    if (selecting) {
      const top = nodes(keyboard).find((node) => node.props.testID === "home-selection-toolbar")!;
      assert.ok(top && nodes(top).some((node) => node.type === "SelectionToolbar"));
      assert.equal(
        nodes(tree).some((node) => node.props.testID === "home-selection-toolbar"),
        false,
        "selection belongs to the keyboard-aware page rather than a separate root row",
      );
      assert.equal(flattenStyle(top.props.style).position, "absolute");
      assert.equal(top.props.pointerEvents, "box-none");
      assert.equal(
        flattenStyle(top.props.style).overflow,
        "visible",
        "the toolbar's rounded corners and shadow do not clip scrolling rows",
      );
      assert.equal(
        flattenStyle(top.props.style).backgroundColor,
        undefined,
        "the overlay wrapper leaves the area around the opaque toolbar clear",
      );
      assert.equal(
        nodes(keyboard).some((node) => node.type === "SelectionToolbar"),
        true,
      );
      assert.equal(
        nodes(dock).some((node) => node.type === "SelectionToolbar"),
        false,
      );
      assert.equal(
        nodes(scrolling).some((node) => node.type === "SelectionToolbar"),
        false,
      );
      assert.equal(nodes(keyboard).filter((node) => node.type === "SelectionToolbar").length, 1);
      top.props.onLayout({ nativeEvent: { layout: { height: 148 } } });
      const measured = renderList(find("SearchKeyboardFrame")!);
      const measuredContent = nodes(measured).find(
        (node) => node.props.testID === "home-customer-content",
      )!;
      assert.equal(
        flattenStyle(measuredContent.props.style).paddingTop,
        160,
        "the first customer starts below the measured overlay with a 12pt gap",
      );
      if (!searching) assert.equal(find("HomeBalanceSummary")!.props.active, false);
    } else {
      assert.equal(
        nodes(keyboard).some((node) => node.props.testID === "home-selection-toolbar"),
        false,
      );
      assert.equal(
        flattenStyle(scrollChildren[2].props.style).paddingTop,
        12,
        "ending selection restores ordinary list spacing",
      );
    }
  };
  const balanceTotals = () => {
    const { collect, pay, pending } = selection()!.props.financialSummaries[0].summary;
    return { collect, pay, pending };
  };
  const selectedHomeIds = () =>
    homeRows()
      .filter((row) => row.props.selected)
      .map((row) => row.props.person.id);
  const newCustomer = () =>
    homeRenderedNodes().find((n) => n.props.testID === "search-new-customer");
  const goTo = async (
    tab:
      | "inventory"
      | "home"
      | "search"
      | "transactions"
      | "dashboard"
      | "notifications"
      | "profile",
  ) => {
    if (find("HomeFilterPopover")?.props.visible) {
      find("HomeFilterPopover")!.props.onDismiss();
      settleScreenCommit();
    }
    if (find("FullInbox")) {
      nodes(tree)
        .find((n) => n.props.testID === "home-mode-back")!
        .props.onPress();
      settleScreenCommit();
    }
    if (tab !== "search" && tab !== "notifications" && homeInput()) {
      nodes(tree)
        .find((n) => n.props.testID === "home-mode-back")!
        .props.onPress();
      await flush();
    }
    if (tab === "search") {
      if (homeInput()) return;
      if (find("HomeTabBar")!.props.active !== "home") {
        find("HomeTabBar")!.props.onSelect("home");
        settleScreenCommit();
      }
      const action = find("FloatingAddButton");
      assert.ok(action, "The floating action opens Search");
      assert.equal(action.props.testID, "home-find-add");
      action.props.onPress();
      await flush();
    } else if (tab === "notifications") {
      const heading =
        find("DashboardPage")?.props.header ??
        find("BooksPage")?.props.header ??
        find("InventoryHome")?.props.header ??
        find("ProfileSettingsSheet")?.props.header ??
        tree;
      nodes(heading)
        .find((n) => n.type === "HomeNotificationButton")!
        .props.onPress();
      settleScreenCommit();
      find("NotificationDropdown")!.props.onSeeAll();
    } else {
      const tabs = find("HomeTabBar");
      assert.ok(tabs, "Bottom tabs are available");
      tabs.props.onSelect(tab);
    }
    settleScreenCommit();
    if (tab === "notifications") {
      assert.ok(find("FullInbox"));
      assert.equal(find("HomeTabBar"), undefined);
      return;
    }
    assert.equal(find("HomeTabBar")?.props.active, tab === "search" ? undefined : tab);
    assert.equal(
      nodes(tree).some((node) => node.props.testID === "search-page"),
      tab === "search",
    );
  };
  const showSearch = async () => {
    if (!homeInput()) await goTo("search");
  };
  const expectInlineSearch = async () => {
    await showSearch();
    await flush();
    assert.equal(homeInput().type, "TextInput");
  };
  const changeHomeQuery = async (query: string) => {
    await showSearch();
    homeInput().props.onChangeText(query);
    await flush();
  };
  const resetInlineSearch = async () => {
    selection()?.props.onClose();
    settleScreenCommit();
    homeInput()?.props.onChangeText("");
    (await homeOptions()).props.onChange({ sort: "recent", group: "all" });
    await flush();
  };
  const openSelection = async () => {
    const row = homeRows().find((candidate) => typeof candidate.props.onLongPress === "function");
    assert.ok(row, "eligible members can select contacts");
    row.props.onLongPress(row.props.person);
    await flush();
    if (!selection()) {
      const menu = find("BottomSheet")!;
      assert.equal(menu.props.visible, true);
      const action = menu.props.actions.find((item: any) => item.label === "selection.start");
      assert.ok(action);
      menu.props.onDismiss();
      await flush();
      action.onPress();
      await flush();
    }
    assert.equal(selection()!.props.count, 1);
    if (!homeInput())
      assert.equal(
        find("HomeBalanceSummary")!.props.active,
        false,
        "Contact selection pauses the balance carousel",
      );
    expectBottomDock(true);
    homeRow(row.props.person.id).props.onPress(row.props.person);
    await flush();
    assert.equal(selection()!.props.count, 0);
  };
  const removeSelected = async () => {
    const action = selection()?.props.actions.find((item: any) => item.key === "remove");
    assert.ok(action);
    action.onPress();
    await flush();
    const dialog = nodes(tree).find(
      (node) =>
        node.type === "ConfirmDialog" &&
        node.props.confirmLabel === "removeFromList" &&
        node.props.visible,
    )!;
    assert.ok(dialog, "bulk removal waits for confirmation");
    assert.equal(dialog.props.guarded, true);
    return dialog;
  };

  // Native pop closes the Search route, with Home still mounted beneath it.
  for (const os of ["android", "ios"])
    for (const rightToLeft of [false, true]) {
      fixture(home, "owner", rightToLeft, os);
      activeVaultsOverride = [
        { id: "kaata", name: "First", currency: "AFN" },
        { id: "second-kaata", name: "Second", currency: "USD" },
      ];
      await flush();
      for (const across of [false, true]) {
        await goTo("search");
        assert.equal(searchNavigation.at(-1), "/customer-search");
        assert.equal(homeInput().props.value, "", "Reopening Search starts with a clean query");
        assert.equal(find("SearchScope")!.props.all, false);
        if (!across) {
          await homeOptions();
          assert.equal(find("StackScreen")!.props.options.gestureEnabled, false);
          find("HomeFilterPopover")!.props.onDismiss();
          await flush();
        }
        if (across) find("SearchScope")!.props.onChange(true);
        await flush();
        const field = homeInput().props;
        field.ref.current.focus();
        field.onFocus();
        keyboardEvent(os === "ios" ? "keyboardWillShow" : "keyboardDidShow");
        field.onChangeText("Ahmad");
        await flush();
        assert.equal(find("SearchKeyboardFooter")!.props.keyboardShown, true);
        assert.equal(!!find("AllKaataResults"), across);
        assert.equal(find("StackScreen")!.props.options.gestureEnabled, true);
        const back = nodes(tree).find((node) => node.props.testID === "home-mode-back")!;
        assert.equal(
          nodes(back).find((node) => node.type === "Icon")?.props.name,
          rightToLeft ? "arrow-forward" : "arrow-back",
        );
        const dismissals = keyboardDismissals;
        if (across) {
          const handled = () => [...backListeners].reverse().some((listener) => listener());
          if (os === "android")
            assert.equal(handled(), true, "Android Back dismisses the IME first");
          else field.ref.current.blur();
          if (os === "ios") keyboardEvent("keyboardWillHide");
          keyboardEvent("keyboardDidHide");
          await flush();
          assert.equal(homeInput().props.value, "Ahmad");
          if (os === "android")
            assert.equal(handled(), false, "With a query, Android Back falls through to the stack");
          closeCustomerSearch();
        } else {
          back.props.onPress();
          assert.equal(searchNavigation.at(-1), "back", "The chevron requests a native pop");
          assert.equal(keyboardDismissals, dismissals + 1);
        }
        await flush();
        assert.equal(homeInput(), undefined);
        assert.equal(searchInputFocused, false);
        assert.equal(find("AllKaataResults"), undefined);
        assert.equal(find("HomeTabBar")!.props.active, "home");
        assert.equal(find("HomeBalanceFilterSwipe")!.props.enabled, true);
        const finished = searchNavigation.length;
        back.props.onPress();
        await flush();
        assert.equal(
          searchNavigation.length,
          finished,
          "A retained Search chevron cannot pop Home",
        );
        assert.equal(vaultId, "kaata");
        assert.deepEqual(routes, []);
      }
    }

  fixture(customerSearch, "owner");
  hasBackHistory = false;
  await flush();
  nodes(tree)
    .find((node) => node.props.testID === "home-mode-back")!
    .props.onPress();
  assert.deepEqual(
    [...routes],
    ["/"],
    "A direct Search route can return Home without stack history",
  );

  for (const nextPlatform of ["android", "ios"])
    for (const nextRtl of [false, true]) {
      fixture(home, "owner", nextRtl, nextPlatform);
      goldActive = false;
      await flush();
      assert.deepEqual(reviewPromptOptions?.context, {
        installId: "install",
        accountId: null,
        vaultId: "kaata",
      });
      assert.deepEqual(
        sponsorContext,
        reviewPromptOptions?.context,
        "Only a never-linked local owner requests the guest placement",
      );
      assert.equal(reviewPromptOptions?.ready, true, "Only settled Home can offer an idle review");
      assert.equal(typeof tree.props.onTouchStart, "function");
      tree.props.onTouchStart();
      assert.equal(reviewInteractionCancels, 1, "Any Home touch cancels a pending review");
      assert.equal(find("HomeNotificationButton")!.props.count, 5);
      find("HomeNotificationButton")!.props.onPress();
      await flush();
      assert.equal(
        reviewInteractionCancels,
        2,
        "Opening notifications cancels reviews even without a touch event",
      );
      assert.ok(find("NotificationDropdown"));
      assert.equal(find("HomeTabBar")!.props.active, "home");
      assert.equal(reviewPromptOptions?.ready, false, "The dropdown blocks new review prompts");
      find("NotificationDropdown")!.props.onSeeAll();
      await flush();
      assert.equal(find("FullInbox")!.props.source.count, 5);
      assert.equal(find("FullInbox")!.props.bottomClearance, dockInset);
      await flush();
      assert.equal(
        reviewPromptOptions?.ready,
        false,
        "An already-open notification inbox also blocks newly arriving review opportunities",
      );
      await goTo("home");
      await flush();
      assert.equal(reviewPromptOptions?.ready, true, "Closing the inbox restores Home readiness");
      const beforeCard = reviewInteractionCancels;
      find("HomeBalanceSummary")!.props.onDirectionChange("collect", "AFN");
      await flush();
      assert.equal(reviewInteractionCancels, beforeCard + 1, "Card actions cancel pending reviews");
      find("HomeBalanceSummary")!.props.onDirectionChange("collect", "AFN");
      await flush();
      assert.deepEqual(routes, []);
      assert.deepEqual(writes, []);

      await goTo("search");
      homeInput().props.onFocus();
      keyboardEvent(nextPlatform === "ios" ? "keyboardWillShow" : "keyboardDidShow");
      await flush();
      assert.equal(
        reviewPromptOptions?.ready,
        false,
        "Search keyboard takes priority over reviews",
      );
      homeInput().props.onChangeText("Ahmad");
      keyboardEvent(nextPlatform === "ios" ? "keyboardWillHide" : "keyboardDidHide");
      keyboardEvent("keyboardDidHide");
      await flush();
      assert.equal(reviewPromptOptions?.ready, false, "A search query is an ongoing task");
      homeInput().props.onChangeText("");
      await flush();
      assert.equal(reviewPromptOptions?.ready, false, "Empty Search remains a separate tab");
      await goTo("home");
      assert.equal(reviewPromptOptions?.ready, true);

      await homeOptions();
      await flush();
      assert.equal(reviewPromptOptions?.ready, false, "Open filters prevent a review request");
      find("HomeFilterPopover")!.props.onDismiss();
      keyboardEvent(nextPlatform === "ios" ? "keyboardWillHide" : "keyboardDidHide");
      keyboardEvent("keyboardDidHide");
      await flush();
      assert.equal(reviewPromptOptions?.ready, false, "Closing filters stays on Search");
      await goTo("home");
      assert.equal(reviewPromptOptions?.ready, true);
      await openSelection();
      assert.equal(
        reviewPromptOptions?.ready,
        false,
        "Contact selection prevents a review request",
      );
      selection()!.props.onClose();
      await flush();
      assert.equal(reviewPromptOptions?.ready, true);
      byLabel("menu.title.vaultSwitcher")!.props.onPress();
      await flush();
      assert.equal(reviewPromptOptions?.ready, false, "The Kaata picker blocks review UI");
      assert.equal(routes.length + writes.length, 0);
    }

  for (const nextRtl of [false, true]) {
    fixture(home, "owner", nextRtl);
    enabledCurrencies = ["AFN", "JPY"];
    const amountRow = (
      id: string,
      name: string,
      currency: string,
      balance: number,
    ): FixturePerson => ({
      ...people[0],
      id,
      name,
      currency,
      balance,
      last_entry_at: 100,
      selection_totals: {
        currency,
        debtCount: balance > 0 ? 1 : 0,
        creditCount: balance < 0 ? 1 : 0,
        debtMinor: Math.round(Math.max(0, balance) * 100),
        creditMinor: Math.round(Math.max(0, -balance) * 100),
      },
    });
    const a = amountRow("currency-a", "Alfa", "AFN", 500);
    const b = amountRow("currency-b", "Bravo", "AFN", -70);
    const fullPeople = [
      { ...a, currency_balances: [a, amountRow(a.id, a.name, "USD", -10)] },
      { ...b, currency_balances: [b, amountRow(b.id, b.name, "USD", 50)] },
    ];
    peopleByVault.set("kaata", fullPeople);
    await flush();
    const cards = find("HomeBalanceSummary")!.props.balances;
    const initialReads = homeReadScopes.length;
    assert.deepEqual(
      [...(await homeOptions()).props.currencies].sort(),
      ["AFN", "JPY", "USD"],
      "both locales offer enabled and disabled historical denominations",
    );
    (await homeOptions()).props.onChange({
      ...(await homeOptions()).props.preference,
      currency: "USD",
      sort: "amount_desc",
    });
    await flush();
    assert.deepEqual(
      homeIds(),
      [b.id, a.id],
      "USD amount sorting is independent of opposite AFN balances",
    );
    assert.equal((await homeOptions()).props.amountSortAvailable, true);
    assert.ok(
      homeRows().every(
        (row) =>
          row.props.person.currency === "USD" && row.props.person.currency_balances.length === 1,
      ),
    );
    assert.equal(selectedCurrency, "AFN");
    assert.equal(
      homeReadScopes.length,
      initialReads,
      "local currency choices reuse the loaded snapshot",
    );
    await goTo("home");
    assert.deepEqual(
      find("HomeBalanceSummary")!.props.balances,
      cards,
      "cards stay whole-book when list currency changes",
    );
    (await homeOptions()).props.onChange({
      ...(await homeOptions()).props.preference,
      direction: "collect",
    });
    await flush();
    assert.deepEqual(homeIds(), [b.id]);
    assert.equal(resultCounts().length, 0);
    assert.equal(JSON.parse(homePreferenceMeta.get("customer_home:local:kaata")!).currency, "USD");
    const oldOptions = (await homeOptions()).props;
    vaultId = "other-currency-book";
    peopleByVault.set(vaultId, [amountRow("other", "Other", "AFN", 7)]);
    ledgerEvents.emitLedgerApplied(vaultId, "remote");
    await runTimers();
    assert.equal(
      (await homeOptions()).props.preference.currency,
      undefined,
      "another Kaata starts with its own All-currency preference",
    );
    assert.deepEqual(
      [...(await homeOptions()).props.currencies].sort(),
      ["AFN", "JPY"],
      "historical choices cannot leak between Kaatas",
    );
    oldOptions.onChange({ ...oldOptions.preference, currency: "USD" });
    await flush();
    assert.equal(
      homePreferenceMeta.has("customer_home:local:other-currency-book"),
      false,
      "retained currency options cannot write the next Kaata's preference",
    );
    vaultId = "kaata";
    ledgerEvents.emitLedgerApplied(vaultId, "remote");
    await runTimers();
    assert.equal(
      (await homeOptions()).props.preference.currency,
      "USD",
      "returning to the Kaata restores its persisted currency",
    );
    assert.equal((await homeOptions()).props.preference.direction, "collect");
    assert.deepEqual(homeIds(), [b.id]);
    await changeHomeQuery("Bravo");
    // Chips expose the translated clear action as a hint, not their visible ISO label.
    const currencyChip = homeRenderedNodes().find(
      (node) => node.props.accessibilityHint === "customers.currencyFilter.clear",
    )!;
    assert.ok(currencyChip);
    currencyChip.props.onPress();
    await flush();
    assert.equal(homeInput().props.value, "Bravo");
    assert.equal((await homeOptions()).props.preference.direction, "collect");
    assert.equal((await homeOptions()).props.preference.currency, undefined);
    assert.equal((await homeOptions()).props.preference.sort, "recent");
    assert.equal((await homeOptions()).props.amountSortAvailable, false);
    assert.deepEqual(
      homeIds(),
      [b.id],
      "clearing only USD keeps query/direction and restores every currency row",
    );
    assert.equal(homeRows()[0].props.person.currency_balances.length, 2);
    byLabel("search.clearAll")!.props.onPress();
    await flush();
    (await homeOptions()).props.onChange({
      ...(await homeOptions()).props.preference,
      currency: "JPY",
    });
    await flush();
    assert.deepEqual(
      homeIds(),
      [],
      "an enabled denomination without ledger rows is an honest empty result",
    );
    assert.ok(find("EmptyState")?.props.title === "customers.noResults");
    assert.equal(find("HomeBalanceSummary"), undefined);
    byLabel("search.clearAll")!.props.onPress();
    await flush();
    assert.equal((await homeOptions()).props.preference.currency, undefined);
    assert.deepEqual(homeIds().sort(), [a.id, b.id]);
    assert.equal(homeInput().props.value, "");
    await goTo("home");
    assert.deepEqual(find("HomeBalanceSummary")!.props.balances, cards);
  }

  for (const nextPlatform of ["android", "ios"])
    for (const nextRtl of [false, true]) {
      fixture(home, "owner", nextRtl, nextPlatform);
      enabledCurrencies = ["AFN", "USD"];
      const amountRow = (
        id: string,
        name: string,
        currency: string,
        balance: number,
      ): FixturePerson => ({ ...people[0], id, name, currency, balance });
      const mixed = amountRow("card-mixed", "Card Alfa", "AFN", 100);
      const collecting = amountRow("card-collect", "Card Bravo", "AFN", 40);
      const paying = amountRow("card-pay", "Card Charlie", "AFN", -70);
      const neutral = amountRow("card-neutral", "Card Neutral", "AFN", 0);
      peopleByVault.set("kaata", [
        { ...mixed, currency_balances: [mixed, amountRow(mixed.id, mixed.name, "USD", -20)] },
        {
          ...collecting,
          currency_balances: [collecting, amountRow(collecting.id, collecting.name, "USD", 10)],
        },
        { ...paying, currency_balances: [paying, amountRow(paying.id, paying.name, "USD", -5)] },
        neutral,
      ]);
      groupState = {
        groups: [{ id: "card-members", name: "Card members", member_count: 3 }],
        groupsByPerson: {
          [mixed.id]: ["card-members"],
          [collecting.id]: ["card-members"],
          [paying.id]: ["card-members"],
        },
      };
      await flush();
      const summary = () => find("HomeBalanceSummary")!.props;
      const swipe = () => find("HomeBalanceFilterSwipe")!.props;
      const cards = summary().balances;
      const firstCardChange = summary().onDirectionChange;
      const firstSwipeChange = swipe().onDirectionChange;
      const allIds = [mixed.id, collecting.id, paying.id, neutral.id].sort();
      assert.equal(summary().direction, "all");
      assert.equal(summary().interactionEnabled, true);
      assert.equal(swipe().enabled, true);
      assert.deepEqual(homeIds().sort(), allIds);
      summary().onDirectionChange("collect", "AFN");
      await flush();
      assert.equal(summary().direction, "collect");
      assert.equal(swipe().direction, "collect");
      assert.equal(summary().currencyFilter, "AFN");
      assert.deepEqual(homeIds().sort(), [mixed.id, collecting.id].sort());
      assert.equal(
        JSON.parse(homePreferenceMeta.get("customer_home:local:kaata")!).direction,
        "collect",
        "card selection uses the existing persisted direction preference",
      );
      assert.equal(
        JSON.parse(homePreferenceMeta.get("customer_home:local:kaata")!).currency,
        "AFN",
        "a multi-currency card filters to the tapped denomination",
      );
      summary().onDirectionChange("pay", "AFN");
      await flush();
      assert.deepEqual(homeIds(), [paying.id], "AFN pay excludes a contact who only owes USD");
      summary().onDirectionChange("pay", "USD");
      await flush();
      assert.deepEqual(homeIds().sort(), [mixed.id, paying.id].sort());
      assert.equal(summary().currencyFilter, "USD", "another currency narrows to its own card");
      assert.equal(
        homeIds().filter((id) => id === mixed.id).length,
        1,
        "a contact owing different currencies in both directions appears once on either side",
      );
      summary().onDirectionChange("pay", "USD");
      await flush();
      assert.deepEqual(
        homeIds().sort(),
        allIds,
        "toggling the active card off restores both sides",
      );
      swipe().onDirectionChange("pay");
      await flush();
      assert.equal(summary().direction, "pay", "list swiping controls the same card selection");
      assert.equal(summary().currencyFilter, undefined, "list swipes affect every currency card");
      assert.deepEqual(homeIds().sort(), [mixed.id, paying.id].sort());
      summary().onDirectionChange("pay", "AFN");
      await flush();
      assert.deepEqual(homeIds(), [paying.id], "a same-side tap narrows a global direction");
      assert.equal(summary().currencyFilter, "AFN");
      swipe().onDirectionChange("pay");
      await flush();
      assert.equal(summary().direction, "pay");
      assert.equal(
        summary().currencyFilter,
        undefined,
        "swiping the already-selected side still clears the currency restriction",
      );
      assert.deepEqual(homeIds().sort(), [mixed.id, paying.id].sort());
      swipe().onDirectionChange("all");
      await flush();
      assert.deepEqual(homeIds().sort(), allIds);
      assert.deepEqual(summary().balances, cards, "direction controls keep the whole-book totals");
      assert.equal(
        JSON.parse(homePreferenceMeta.get("customer_home:local:kaata")!).currency,
        undefined,
        "turning off the card filter or using a list swipe restores all currencies",
      );

      (await homeOptions()).props.onChange({
        sort: "recent",
        group: "all",
        direction: "collect",
        currency: ["AFN", "USD"],
      });
      await flush();
      await goTo("home");
      keyboardEvent(nextPlatform === "ios" ? "keyboardWillHide" : "keyboardDidHide");
      keyboardEvent("keyboardDidHide");
      await flush();
      summary().onDirectionChange("collect", "USD");
      await flush();
      assert.deepEqual(homeIds(), [collecting.id]);
      assert.equal(
        summary().currencyFilter,
        "USD",
        "a highlighted card within a multi-selection narrows to that card rather than clearing",
      );
      const narrowedPreference = homePreferenceMeta.get("customer_home:local:kaata");
      summary().onDirectionChange("pay", "EUR");
      await flush();
      assert.equal(
        homePreferenceMeta.get("customer_home:local:kaata"),
        narrowedPreference,
        "retained taps for unavailable currencies cannot change preferences",
      );

      for (const sort of ["amount_asc", "amount_desc"]) {
        (await homeOptions()).props.onChange({
          sort,
          group: "all",
          direction: "collect",
          currency: "USD",
        });
        await flush();
        await goTo("home");
        keyboardEvent(nextPlatform === "ios" ? "keyboardWillHide" : "keyboardDidHide");
        keyboardEvent("keyboardDidHide");
        await flush();
        summary().onDirectionChange("pay", "AFN");
        await flush();
        assert.equal(
          JSON.parse(homePreferenceMeta.get("customer_home:local:kaata")!).sort,
          sort,
          "changing to one other currency retains a valid denomination-specific amount sort",
        );
        swipe().onDirectionChange("pay");
        await flush();
        const global = JSON.parse(homePreferenceMeta.get("customer_home:local:kaata")!);
        assert.equal(global.currency, undefined);
        assert.equal(global.direction, "pay");
        assert.equal(
          global.sort,
          "recent",
          "a list swipe clearing currency never compares unlike amounts",
        );

        (await homeOptions()).props.onChange({
          sort,
          group: "all",
          direction: "pay",
          currency: "USD",
        });
        await flush();
        await goTo("home");
        keyboardEvent(nextPlatform === "ios" ? "keyboardWillHide" : "keyboardDidHide");
        keyboardEvent("keyboardDidHide");
        await flush();
        summary().onDirectionChange("pay", "USD");
        await flush();
        const cleared = JSON.parse(homePreferenceMeta.get("customer_home:local:kaata")!);
        assert.equal(cleared.currency, undefined);
        assert.equal(cleared.direction, "all");
        assert.equal(cleared.sort, "recent", "same-card clearing also restores a valid sort");
      }
      const rapidCardChange = summary().onDirectionChange;
      rapidCardChange("collect", "USD");
      rapidCardChange("collect", "USD");
      await flush();
      assert.equal(summary().direction, "all");
      assert.equal(summary().currencyFilter, undefined);
      assert.deepEqual(
        homeIds().sort(),
        allIds,
        "two rapid card taps read the latest optimistic choice and toggle both filters off",
      );
      assert.deepEqual(summary().balances, cards, "rapid or sorted filtering leaves totals global");

      (await homeOptions()).props.onChange({
        sort: "name_desc",
        group: ["card-members"],
        direction: "all",
        currency: "USD",
      });
      await flush();
      await goTo("home");
      keyboardEvent(nextPlatform === "ios" ? "keyboardWillHide" : "keyboardDidHide");
      keyboardEvent("keyboardDidHide");
      await flush();
      assert.equal(summary().interactionEnabled, true);
      const savedBeforeBack = homePreferenceMeta.get("customer_home:local:kaata");
      firstCardChange("collect", "USD");
      firstSwipeChange("pay");
      assert.equal(homePreferenceMeta.get("customer_home:local:kaata"), savedBeforeBack);
      summary().onDirectionChange("collect", "USD");
      await flush();
      assert.deepEqual(homeIds(), [collecting.id], "card direction respects the chosen currency");
      const preference = JSON.parse(homePreferenceMeta.get("customer_home:local:kaata")!);
      assert.equal(preference.currency, "USD");
      assert.equal(preference.sort, "name_desc");
      assert.deepEqual(preference.group, ["card-members"]);
      assert.equal(preference.direction, "collect");
      assert.deepEqual(summary().balances, cards);
      swipe().onDirectionChange("pay");
      await flush();
      assert.deepEqual(homeIds(), [paying.id, mixed.id]);
      swipe().onDirectionChange("all");
      await flush();
      assert.deepEqual(homeIds(), [paying.id, collecting.id, mixed.id]);

      const retainedCardChange = summary().onDirectionChange;
      const retainedSwipeChange = swipe().onDirectionChange;
      const saved = homePreferenceMeta.get("customer_home:local:kaata");
      await changeHomeQuery("Card");
      homeInput().props.onPress();
      homeInput().props.onFocus();
      keyboardEvent(nextPlatform === "ios" ? "keyboardWillShow" : "keyboardDidShow");
      await flush();
      assert.equal(find("HomeBalanceSummary"), undefined);
      assert.equal(swipe().enabled, false);
      retainedSwipeChange("pay");
      await flush();
      retainedCardChange("pay", "USD");
      await flush();
      assert.equal(
        homePreferenceMeta.get("customer_home:local:kaata"),
        saved,
        "Search blocks retained Home card and swipe actions",
      );
      assert.equal(homeInput().props.value, "Card");
      keyboardEvent(nextPlatform === "ios" ? "keyboardWillHide" : "keyboardDidHide");
      keyboardEvent("keyboardDidHide");
      await flush();
      await goTo("home");
      await flush();
      assert.equal(homePreferenceMeta.get("customer_home:local:kaata"), saved);
      await homeOptions();
      await flush();
      assert.equal(find("HomeFilterPopover")!.props.visible, true);
      retainedCardChange("collect", "USD");
      retainedSwipeChange("collect");
      await flush();
      assert.equal(
        homePreferenceMeta.get("customer_home:local:kaata"),
        saved,
        "open filters block retained direction controls",
      );
      await goTo("home");
      keyboardEvent(nextPlatform === "ios" ? "keyboardWillHide" : "keyboardDidHide");
      keyboardEvent("keyboardDidHide");
      await flush();
      await openSelection();
      assert.equal(summary().interactionEnabled, false);
      assert.equal(swipe().enabled, false);
      retainedCardChange("pay", "USD");
      retainedSwipeChange("pay");
      await flush();
      assert.equal(
        summary().direction,
        "all",
        "contact selection blocks hidden direction controls",
      );
      assert.equal(homePreferenceMeta.get("customer_home:local:kaata"), saved);
      selection()!.props.onClose();
      await flush();
      assert.equal(summary().interactionEnabled, true);
      assert.equal(swipe().enabled, true);
      byLabel("menu.title.vaultSwitcher")!.props.onPress();
      await flush();
      assert.equal(find("VaultPicker")!.props.visible, true);
      assert.equal(summary().interactionEnabled, false);
      retainedCardChange("pay", "USD");
      retainedSwipeChange("pay");
      await flush();
      assert.equal(summary().direction, "all", "the Kaata switcher blocks background controls");
      assert.equal(homePreferenceMeta.get("customer_home:local:kaata"), saved);
      assert.equal(routes.length, 0);
      assert.equal(writes.length, 0, "balance filtering never mutates ledger data");
    }

  fixture(home, "owner");
  activeVaultsOverride = [
    { id: "kaata", name: "Shop", currency: "AFN" },
    { id: "foreign", name: "Other shop", currency: "USD" },
  ];
  enabledCurrenciesByVault.set("kaata", ["USD", "EUR"]);
  enabledCurrenciesByVault.set("foreign", ["USD", "CAD", "AUD"]);
  await flush();
  const pickerCurrencies = () =>
    find("VaultPicker")!.props.vaults.map((book: any) => [book.id, book.currencies]);
  assert.deepEqual(
    pickerCurrencies(),
    [
      ["kaata", ["USD", "EUR"]],
      ["foreign", ["USD", "CAD", "AUD"]],
    ],
    "each switcher row keeps its own enabled list, without adding a disabled legacy currency",
  );
  enabledCurrenciesByVault.set("foreign", ["JPY", "USD"]);
  ledgerEvents.emitLedgerApplied("foreign", "remote");
  await runTimers();
  assert.deepEqual(
    pickerCurrencies()[1],
    ["foreign", ["JPY", "USD"]],
    "other-book settings refresh the switcher",
  );
  failedEnabledCurrencies.add("foreign");
  ledgerEvents.emitLedgerApplied("foreign", "remote");
  await runTimers();
  assert.deepEqual(
    pickerCurrencies(),
    [
      ["kaata", ["USD", "EUR"]],
      ["foreign", ["USD"]],
    ],
    "a failed other-book currency read falls back only that row and keeps switching available",
  );

  for (const invalidation of ["vault", "account", "unmount"]) {
    fixture(home, "owner");
    activeVaultsOverride = [
      { id: "kaata", name: "Shop", currency: "AFN" },
      { id: "foreign", name: "Other shop", currency: "USD" },
    ];
    await flush();
    let finishCurrencyRead!: (codes: string[]) => void;
    delayedEnabledCurrencies.set(
      "foreign",
      new Promise((resolve) => {
        finishCurrencyRead = resolve;
      }),
    );
    ledgerEvents.emitLedgerApplied("foreign", "remote");
    await runTimers();
    delayedEnabledCurrencies.delete("foreign");
    if (invalidation === "unmount") {
      unmount();
      dirty = false;
      finishCurrencyRead(["JPY"]);
      for (let tick = 0; tick < 30; tick++) await Promise.resolve();
      assert.equal(dirty, false, "late switcher currency reads cannot update an unmounted home");
      continue;
    }
    const currentVault = invalidation === "vault" ? "replacement" : "kaata";
    activeVaultsOverride = [{ id: currentVault, name: "Current shop", currency: "GBP" }];
    enabledCurrenciesByVault.set(currentVault, ["GBP", "EUR"]);
    if (invalidation === "vault") {
      vaultId = currentVault;
      peopleByVault.set(currentVault, people);
      ledgerEvents.emitLedgerApplied(currentVault, "remote");
      await runTimers();
    } else {
      cachedAccountId = "replacement-account";
      for (const listener of [...identityListeners]) listener();
      await flush();
    }
    const expected = [[currentVault, ["GBP", "EUR"]]];
    assert.deepEqual(pickerCurrencies(), expected);
    finishCurrencyRead(["JPY"]);
    await flush();
    assert.deepEqual(
      pickerCurrencies(),
      expected,
      `${invalidation}: a late currency list cannot replace the current switcher`,
    );
  }

  for (const nextRole of ["viewer", "editor", "clerk"] as const) {
    fixture(home, nextRole);
    await flush();
    assert.equal(
      find("HomeBalanceSummary")!.props.interactionEnabled,
      true,
      "read-only and restricted roles can filter their visible customer balances",
    );
    find("HomeBalanceSummary")!.props.onDirectionChange("collect", "AFN");
    await flush();
    assert.deepEqual(homeIds(), ["ahmad"]);
    assert.equal(
      find("HomeBalanceSummary")!.props.currencyFilter,
      undefined,
      "single-currency Kaata card taps need no separate currency restriction",
    );
    find("HomeBalanceFilterSwipe")!.props.onDirectionChange("all");
    await flush();
    assert.deepEqual(homeIds(), ["ahmad", "fatima"]);
    assert.equal(writes.length, 0);
  }

  const activityNow = 1_720_000_000_000;
  const recencyPeople = [
    { ...people[0], id: "aa3h", name: "Aa3h", last_entry_at: activityNow - 60 * 60_000 },
    { ...people[0], id: "matee", name: "Matee Saafi", last_entry_at: activityNow - 12 * 60_000 },
    {
      ...people[0],
      id: "zain",
      name: "Zain",
      last_entry_at: activityNow - 30 * 60_000,
      balance: -100,
    },
  ];
  fixture(home, "owner");
  peopleByVault.set("kaata", recencyPeople);
  await flush();
  assert.equal((await homeOptions()).props.preference.sort, "recent");
  assert.deepEqual(
    homeIds(),
    ["matee", "zain", "aa3h"],
    "Fresh Home puts the latest tally ahead of alphabetically earlier customers",
  );
  assert.equal(
    homePreferenceMeta.has("customer_home:local:kaata"),
    false,
    "Loading does not persist a default preference",
  );
  await changeHomeQuery("   ");
  assert.deepEqual(
    homeIds(),
    ["matee", "zain", "aa3h"],
    "Whitespace retains ordinary Home recency",
  );
  assert.equal(resultCounts().length, 0);
  peopleByVault.set(
    "kaata",
    recencyPeople.map((person) =>
      person.id === "aa3h" ? { ...person, last_entry_at: activityNow } : person,
    ),
  );
  ledgerEvents.emitLedgerApplied(vaultId, "remote");
  await runTimers();
  assert.deepEqual(
    homeIds(),
    ["aa3h", "matee", "zain"],
    "Remote tally activity moves the updated customer first",
  );
  peopleByVault.set(
    "kaata",
    recencyPeople.map((person) =>
      person.id === "matee" ? { ...person, last_entry_at: activityNow + 1 } : person,
    ),
  );
  focusEpoch++;
  dirty = true;
  await flush();
  assert.deepEqual(
    homeIds(),
    ["matee", "zain", "aa3h"],
    "Returning Home refreshes recent ordering",
  );
  assert.equal(homePreferenceMeta.has("customer_home:local:kaata"), false);

  fixture(home, "owner");
  peopleByVault.set("kaata", recencyPeople);
  groupState = {
    groups: [{ id: "family", name: "Family", member_count: 2 }],
    groupsByPerson: { aa3h: ["family"], matee: ["family"] },
  };
  const legacyHomePreference = JSON.stringify({ sort: "outstanding_name", group: "family" });
  homePreferenceMeta.set("customer_search:local:kaata", legacyHomePreference);
  await flush();
  assert.deepEqual((await homeOptions()).props.preference, {
    sort: "recent",
    group: ["family"],
    direction: "all",
  });
  assert.deepEqual(
    homeIds(),
    ["matee", "aa3h"],
    "Legacy search default migrates to recency while retaining the group",
  );
  assert.equal(homePreferenceMeta.get("customer_search:local:kaata"), legacyHomePreference);
  assert.equal(
    homePreferenceMeta.has("customer_home:local:kaata"),
    false,
    "Legacy fallback is read without writing either preference",
  );

  fixture(home, "owner");
  peopleByVault.set("kaata", recencyPeople);
  const legacySearchPreference = JSON.stringify({ sort: "amount_asc", group: "all" });
  homePreferenceMeta.set("customer_search:local:kaata", legacySearchPreference);
  homePreferenceMeta.set(
    "customer_home:local:kaata",
    JSON.stringify({ sort: "outstanding_name", group: "all" }),
  );
  await flush();
  assert.equal(
    (await homeOptions()).props.preference.sort,
    "outstanding_name",
    "An explicit new Home choice wins over legacy search preferences",
  );
  assert.deepEqual(homeIds(), ["aa3h", "matee", "zain"]);
  (await homeOptions()).props.onChange({ sort: "name_desc", group: "all" });
  await flush();
  assert.deepEqual(JSON.parse(homePreferenceMeta.get("customer_home:local:kaata")!), {
    sort: "name_desc",
    group: "all",
  });
  assert.equal(
    homePreferenceMeta.get("customer_search:local:kaata"),
    legacySearchPreference,
    "Home choices do not overwrite old search preferences",
  );
  ledgerEvents.emitLedgerApplied(vaultId, "remote");
  await runTimers();
  assert.deepEqual(homeIds(), ["zain", "matee", "aa3h"], "Reload preserves an explicit Home sort");
  assert.equal(byLabel("search.clearAll"), undefined, "A sort choice alone is not a filter");
  await changeHomeQuery("Matee");
  assert.equal(byLabel("search.clearAll"), undefined);
  (await homeOptions()).props.onChange({
    ...(await homeOptions()).props.preference,
    direction: "collect",
  });
  await flush();
  byLabel("search.clearAll")!.props.onPress();
  await flush();
  assert.deepEqual((await homeOptions()).props.preference, {
    sort: "recent",
    group: "all",
    direction: "all",
  });
  assert.deepEqual(
    homeIds(),
    ["matee", "zain", "aa3h"],
    "Clear all restores recent activity instead of A–Z",
  );
  assert.deepEqual(JSON.parse(homePreferenceMeta.get("customer_home:local:kaata")!), {
    sort: "recent",
    group: "all",
    direction: "all",
  });

  for (const nextRtl of [false, true]) {
    fixture(home, "owner", nextRtl);
    const payPerson = { ...people[0], id: "pay-person", name: "Pay Person", balance: -200 };
    peopleByVault.set("kaata", [...people, payPerson]);
    await flush();
    await openSelection();
    assert.equal(selection()!.props.count, 0, "the preselected contact was cleared by the helper");
    assert.equal(
      selection()!.props.total,
      3,
      "both financial sides and no-tally contacts are selectable together",
    );
    assert.ok(
      homeRows().some((row) => row.props.selecting),
      "rows expose selection mode",
    );
    homeRow("ahmad").props.onPress(people[0]);
    await flush();
    assert.equal(routes.length, 0, "selection taps do not navigate into the contact");
    assert.equal(selection()!.props.count, 1);
    assert.deepEqual(selectedHomeIds(), ["ahmad"]);
    homeRow("ahmad").props.onPress(people[0]);
    await flush();
    assert.equal(selection()!.props.count, 0, "a selected row can be deselected");
    selection()!.props.onToggleAll();
    await flush();
    assert.equal(selection()!.props.count, 3, "select-all includes no-tally contacts once");
    assert.deepEqual(selectedHomeIds().sort(), ["ahmad", "fatima", "pay-person"]);
    assert.equal(homePages().length, 1, "Selection uses the same inline list");
    assert.equal(selection()!.props.count, 3, "Both directions retain their inline selections");
    assert.deepEqual(selectedHomeIds().sort(), ["ahmad", "fatima", "pay-person"]);
    selection()!.props.onToggleAll();
    await flush();
    assert.deepEqual(selectedHomeIds(), []);
    assert.deepEqual(selectedHomeIds(), []);
    selection()!.props.onToggleAll();
    await flush();
    selection()!.props.onToggleAll();
    await flush();
    assert.equal(selection()!.props.count, 0, "select-all toggles back to an empty selection");
    selection()!.props.onToggleAll();
    await flush();
    selection()!.props.onClose();
    await flush();
    await expectInlineSearch();
    assert.equal(selection(), undefined, "Done returns the homepage to ordinary search");
    const changeSelectionQuery = homeInput().props.onChangeText;
    await openSelection();
    selection()!.props.onToggleAll();
    await flush();
    changeSelectionQuery("فاطمه");
    await flush();
    assert.equal(
      selection()!.props.count,
      3,
      "search retains selected contacts outside the result",
    );
    assert.deepEqual(selectedHomeIds(), ["fatima"]);
    changeSelectionQuery("nobody");
    await flush();
    assert.equal(selection()!.props.count, 3, "empty search retains existing selected contacts");
    assert.equal(selection()!.props.total, 0);
    changeSelectionQuery("");
    await flush();
    assert.equal(
      selection()!.props.count,
      3,
      "clearing search reveals the same retained selections",
    );
    selection()!.props.onClose();
    await flush();
    assert.equal(selection(), undefined, "Done exits selection mode");
    assert.ok(homeRows().every((row) => !row.props.selecting && !row.props.selected));
    assert.equal(archivedPeople.length, 0, "selecting and closing do not write ledger data");
  }

  // Search can select both financial sides. Keep each side's current balance,
  // including cents, instead of netting debts and credits or summing tallies.
  for (const nextRtl of [false, true]) {
    fixture(home, "owner", nextRtl);
    const creditA = { ...people[0], id: "credit-a", name: "Team Alpha", balance: 0.1 };
    const creditB = { ...people[0], id: "credit-b", name: "Team Beta", balance: 0.2 };
    const payA = { ...people[0], id: "pay-a", name: "Team Gamma", balance: -0.29 };
    const payB = { ...people[0], id: "pay-b", name: "Team Delta", balance: -0.11 };
    const neutral = { ...people[1], id: "neutral", name: "Team Neutral" };
    const outsideSearch = { ...people[0], id: "other", name: "Other", balance: 999 };
    peopleByVault.set("kaata", [creditA, creditB, payA, payB, neutral, outsideSearch]);
    groupState = {
      groups: [{ id: "family", name: "Family", member_count: 2 }],
      groupsByPerson: { "credit-b": ["family"], "pay-b": ["family"] },
    };
    await flush();
    assert.deepEqual(overviewTotals(), { collect: 999.3, pay: 0.4 });
    await expectInlineSearch();
    const changeTotalsQuery = homeInput().props.onChangeText;
    changeTotalsQuery("Team");
    await flush();
    await openSelection();
    assert.deepEqual(balanceTotals(), { collect: 0, pay: 0, pending: false });
    selection()!.props.onToggleAll();
    await flush();
    assert.equal(selection()!.props.count, 5, "mixed search selects both sides and neutral once");
    assert.deepEqual(
      balanceTotals(),
      { collect: 0.3, pay: 0.4, pending: false },
      "selected debt and credit balances sum independently with exact cents",
    );
    homeRow("credit-b").props.onPress(creditB);
    await flush();
    assert.deepEqual(balanceTotals(), { collect: 0.1, pay: 0.4, pending: false });
    selection()!.props.onToggleAll();
    await flush();
    assert.deepEqual(balanceTotals(), { collect: 0.3, pay: 0.4, pending: false });
    selection()!.props.onToggleAll();
    await flush();
    assert.deepEqual(
      balanceTotals(),
      { collect: 0, pay: 0, pending: false },
      "deselect-all immediately clears both amounts",
    );
    homeRow("credit-a").props.onPress(creditA);
    homeRow("pay-a").props.onPress(payA);
    await flush();
    assert.deepEqual(balanceTotals(), { collect: 0.1, pay: 0.29, pending: false });
    (await homeOptions()).props.onChange({ sort: "recent", group: "family" });
    await flush();
    assert.equal(selection()!.props.count, 2, "a group filter retains both hidden selections");
    assert.deepEqual(balanceTotals(), { collect: 0.1, pay: 0.29, pending: false });
    selection()!.props.onToggleAll();
    await flush();
    assert.deepEqual(balanceTotals(), { collect: 0.3, pay: 0.4, pending: false });
    (await homeOptions()).props.onChange({ sort: "recent", group: "all" });
    await flush();
    assert.deepEqual(
      balanceTotals(),
      { collect: 0.3, pay: 0.4, pending: false },
      "clearing a filter never adds the newly visible contacts to the sums",
    );

    const changedCredit = { ...creditB, balance: -10.01 };
    peopleByVault.set("kaata", [creditA, changedCredit, payA, payB, neutral, outsideSearch]);
    ledgerEvents.emitLedgerApplied(vaultId, "remote");
    await runTimers();
    assert.equal(selection()!.props.count, 4);
    assert.deepEqual(
      balanceTotals(),
      { collect: 0.1, pay: 10.41, pending: false },
      "live balance changes move a selected contact between debt and credit totals",
    );
    peopleByVault.set("kaata", [creditA, payA, payB, neutral, outsideSearch]);
    ledgerEvents.emitLedgerApplied(vaultId, "remote");
    await runTimers();
    assert.deepEqual(
      balanceTotals(),
      { collect: 0.1, pay: 0.4, pending: false },
      "a remotely removed contact leaves the sum together with the selection",
    );
    changeTotalsQuery("Team Alpha");
    await flush();
    assert.deepEqual(balanceTotals(), { collect: 0.1, pay: 0.4, pending: false });
    assert.equal(selection()!.props.count, 3, "narrowing search retains all selected balances");

    selection()!.props.onClose();
    changeTotalsQuery("Team");
    const unknown: FixturePerson = {
      ...people[0],
      id: "unknown",
      name: "Team Unsynced",
      balance: 500,
      tab_id: "shared-ledger",
      tab_unsynced: 1,
    };
    peopleByVault.set("kaata", [creditA, creditB, payA, payB, neutral, unknown]);
    ledgerEvents.emitLedgerApplied(vaultId, "remote");
    await runTimers();
    await goTo("home");
    assert.ok(
      summaryPeople().some((person: any) => person.tab_unsynced === 1),
      "The cards receive unknown shared state",
    );
    await openSelection();
    selection()!.props.onToggleAll();
    await flush();
    assert.equal(selection()!.props.count, 6, "an unsynced shared contact remains selectable");
    assert.deepEqual(
      balanceTotals(),
      { collect: 0.3, pay: 0.4, pending: true },
      "an unknown shared balance marks totals pending and excludes its stale amount",
    );
    homeRow("unknown").props.onPress(unknown);
    await flush();
    assert.deepEqual(
      balanceTotals(),
      { collect: 0.3, pay: 0.4, pending: false },
      "deselecting the unknown contact restores precise selected totals",
    );
    homeRow("unknown").props.onPress(unknown);
    await flush();
    peopleByVault.set("kaata", [
      creditA,
      creditB,
      payA,
      payB,
      neutral,
      { ...unknown, balance: -2.25, tab_unsynced: 0 },
    ]);
    ledgerEvents.emitLedgerApplied(vaultId, "remote");
    await runTimers();
    assert.deepEqual(overviewTotals(), { collect: 0.3, pay: 2.65 });
    assert.deepEqual(
      balanceTotals(),
      { collect: 0.3, pay: 2.65, pending: false },
      "the first shared sync replaces pending state with the current signed balance",
    );
    assert.equal(archivedPeople.length, 0, "selection totals never write financial data");
  }

  fixture(home, "owner");
  groupState = {
    groups: [{ id: "family", name: "Family", member_count: 1 }],
    groupsByPerson: { ahmad: ["family"] },
  };
  await flush();
  await expectInlineSearch();
  await openSelection();
  selection()!.props.onToggleAll();
  await flush();
  (await homeOptions()).props.onChange({ sort: "recent", group: "family" });
  await flush();
  assert.equal(selection()!.props.count, 2, "group filtering retains hidden selected contacts");
  assert.deepEqual(selectedHomeIds(), ["ahmad"]);
  selection()!.props.onToggleAll();
  await flush();
  assert.equal(selection()!.props.count, 1, "clear visible keeps the hidden selected contact");
  selection()!.props.onToggleAll();
  await flush();
  assert.equal(selection()!.props.count, 2, "select-all adds only the visible group to selection");
  applyRole("viewer");
  await flush();
  await runTimers();
  assert.equal(selection(), undefined, "a role downgrade closes contact selection");
  assert.equal(byLabel("selection.contacts"), undefined);
  assert.deepEqual(selectedHomeIds(), []);

  fixture(home, "owner");
  await flush();
  await openSelection();
  selection()!.props.onToggleAll();
  await flush();
  peopleByVault.set("kaata", [people[1]]);
  ledgerEvents.emitLedgerApplied(vaultId, "remote");
  await runTimers();
  assert.equal(selection()!.props.count, 1, "a remotely removed contact leaves the selection");
  assert.deepEqual(selectedHomeIds(), ["fatima"]);

  fixture(home, "owner");
  persistedAccountId = cachedAccountId = "first-account";
  await flush();
  await openSelection();
  selection()!.props.onToggleAll();
  await flush();
  cachedAccountId = "next-account";
  for (const listener of [...identityListeners]) listener();
  await flush();
  assert.equal(selection(), undefined, "switching account clears contact selection");
  assert.deepEqual(selectedHomeIds(), []);

  fixture(home, "owner");
  await flush();
  await openSelection();
  homeRow("ahmad").props.onPress(people[0]);
  await flush();
  // Done clears the inline selection before the ordinary home Back behavior.
  await resetInlineSearch();
  assert.equal(
    selection(),
    undefined,
    "resetting inline search ends selection before leaving home",
  );
  assert.equal(
    toasts.some((message) => message[0] === "home.exit.hint"),
    false,
  );

  fixture(home, "owner");
  await flush();
  await goTo("search");
  await openSelection();
  selection()!.props.onToggleAll();
  await flush();
  const retainedSearchPress = homeInput().props.onPress;
  const cancelRemoval = await removeSelected();
  assert.equal(tParams.get("selection.removeContactsTitle")?.count, 2);
  assert.equal(homeInput().props.editable, false);
  retainedSearchPress();
  homeInput().props.onPress();
  homeInput().props.onFocus();
  await flush();
  assert.equal(
    find("SearchKeyboardFooter")!.props.keyboardShown,
    false,
    "Confirmation blocks retained and disabled search taps/focus",
  );
  assert.equal(byLabel("common.hideKeyboard"), undefined);
  cancelRemoval.props.onCancel();
  await flush();
  assert.equal(archivedPeople.length, 0, "cancelling bulk confirmation never removes contacts");
  assert.equal(selection()!.props.count, 2, "cancel keeps the selection available");
  const staleRemoval = await removeSelected();
  vaultId = "second-kaata";
  peopleByVault.set(vaultId, [{ ...people[0], id: "second-person" }]);
  ledgerEvents.emitLedgerApplied(vaultId, "remote");
  await runTimers();
  assert.equal(selection(), undefined, "switching kaata clears selection and its toolbar");
  await staleRemoval.props.onConfirm();
  await flush();
  assert.equal(archivedPeople.length, 0, "a stale confirmation cannot mutate the next kaata");

  fixture(home, "owner");
  await flush();
  await goTo("search");
  await openSelection();
  selection()!.props.onToggleAll();
  await flush();
  let finishArchive!: () => void;
  delayedArchive = new Promise((resolve) => {
    finishArchive = resolve;
  });
  const doubleRemoval = await removeSelected();
  const firstRemoval = doubleRemoval.props.onConfirm();
  const secondRemoval = doubleRemoval.props.onConfirm();
  await flush();
  assert.equal(archivedPeople.length, 1, "a double confirmation starts only one batch");
  assert.equal(selection()!.props.busy, true, "the toolbar locks while a batch is in flight");
  assert.equal(homeInput().props.editable, false);
  homeInput().props.onPress();
  homeInput().props.onFocus();
  await flush();
  assert.equal(
    find("SearchKeyboardFooter")!.props.keyboardShown,
    false,
    "An in-flight batch blocks disabled search preparation",
  );
  assert.equal(byLabel("common.hideKeyboard"), undefined);
  finishArchive();
  await Promise.all([firstRemoval, secondRemoval]);
  await flush();
  assert.deepEqual(archivedPeople.map((person) => person.id).sort(), ["ahmad", "fatima"]);
  assert.ok(archivedPeople.every((person) => person.vaultId === "kaata"));
  assert.deepEqual(homeIds(), [], "completed removals refresh the visible contact list");
  assert.deepEqual(
    list.said.map((message) => message.text),
    ["removedMany(2)"],
    "success counts completed writes",
  );

  fixture(home, "owner");
  await flush();
  await openSelection();
  selection()!.props.onToggleAll();
  await flush();
  let finishScopedArchive!: () => void;
  delayedArchive = new Promise((resolve) => {
    finishScopedArchive = resolve;
  });
  const scopedRemoval = await removeSelected();
  scopedRemoval.props.onConfirm();
  await flush();
  assert.equal(archivedPeople.length, 1);
  vaultId = "next-kaata";
  peopleByVault.set(vaultId, [{ ...people[0], id: "next-person" }]);
  ledgerEvents.emitLedgerApplied(vaultId, "remote");
  await runTimers();
  finishScopedArchive();
  await flush();
  assert.equal(archivedPeople.length, 1, "a scope switch during a batch stops remaining writes");
  assert.equal(archivedPeople[0].vaultId, "kaata");
  assert.deepEqual(
    homeIds(),
    ["next-person"],
    "the finished old write cannot replace the new kaata",
  );

  fixture(home, "owner");
  archiveFailures.add("fatima");
  await flush();
  await openSelection();
  selection()!.props.onToggleAll();
  await flush();
  const refusedRemoval = await removeSelected();
  await refusedRemoval.props.onConfirm();
  await flush();
  assert.equal(archivedPeople.length, 0, "a refused batch must not archive anybody");
  assert.deepEqual(homeIds().sort(), ["ahmad", "fatima"]);
  assert.equal(selection()!.props.count, 2, "the entire selection stays available for retry");
  assert.equal(selection()!.props.busy, false, "a failed batch releases its busy guard");
  assert.deepEqual(selectedHomeIds().sort(), ["ahmad", "fatima"]);
  assert.ok(
    toasts.some((message) => message[1] === "error"),
    "a refused batch is reported",
  );
  assert.equal(list.said.length, 0, "a failed operation offers no Undo");
  archiveFailures.clear();
  const retryRemoval = await removeSelected();
  retryRemoval.props.onConfirm();
  await flush();
  assert.deepEqual(
    archivedPeople.map((person) => person.id),
    ["ahmad", "fatima"],
    "retry writes both contacts together",
  );
  assert.deepEqual(homeIds(), []);

  fixture(home, "owner");
  await flush();
  await changeHomeQuery("Ahmad");
  await openSelection();
  homeRow("ahmad").props.onPress(people[0]);
  await flush();
  await homeOptions();
  await flush();
  const lockedRemoval = await removeSelected();
  let finishLockedRemoval!: () => void;
  delayedArchive = new Promise((resolve) => {
    finishLockedRemoval = resolve;
  });
  lockedRemoval.props.onConfirm();
  await flush();
  assert.equal(selection()!.props.busy, true);
  assert.equal(homeInput().props.editable, false);
  homeInput().props.onChangeText("queued query");
  (await homeOptions()).props.onChange({ sort: "name_desc", group: "all" });
  selection()!.props.onClose();
  await flush();
  assert.equal(homeInput().props.value, "Ahmad", "Queued input cannot change a removal in flight");
  assert.equal((await homeOptions()).props.preference.sort, "recent");
  assert.equal(selection()!.props.busy, true);
  finishLockedRemoval();
  await flush();
  assert.equal(selection(), undefined);

  // What this account keeps out of its own list, and in it.
  const settledPerson = {
    ...people[1],
    id: "settled",
    name: "Nabi Settled",
    phone: "+93700111222",
    last_entry_at: 40,
    is_settled: 1,
    customer_is_settled: true,
  };
  const blank = (id: string, name: string) => ({
    ...people[1],
    id,
    name,
    phone: null as unknown as string,
    last_entry_at: null,
  });
  // The fold draws nothing for nobody.
  const fold = () => {
    const section = find("HiddenCustomersSection");
    return section?.props.people.length ? section : undefined;
  };
  const menuLabels = () => find("BottomSheet")!.props.actions.map((action: any) => action.label);
  {
    fixture(home, "owner");
    const linked = { ...people[0], tab_id: "tab", tab_closed_at: null };
    peopleByVault.set("kaata", [linked, people[1], settledPerson]);
    await flush();
    assert.equal(fold(), undefined, "No fold while nobody is hidden");
    homeRow("ahmad").props.onLongPress(homeRow("ahmad").props.person);
    await flush();
    assert.ok(!menuLabels().includes("removeFromList"), "A shared account is not removed");
    const hide = find("BottomSheet")!.props.actions.find((action: any) => action.label === "hide");
    assert.equal(hide.step, undefined);
    find("BottomSheet")!.props.onDismiss();
    hide.onPress();
    await flush();
    assert.deepEqual(homeIds(), ["fatima"]);
    assert.equal(list.said.at(-1)!.text, "hidden(Ahmad Karimi)");
    assert.equal(archivedPeople.length, 0);
    const shownFold = fold()!;
    assert.deepEqual(
      shownFold.props.people.map((person: any) => person.id),
      ["ahmad"],
    );
    assert.equal(find("HomeBalanceSummary")!.props.people.length, 3, "The totals still count them");
    // The search finds everybody, and offers the way back there too.
    await changeHomeQuery("Ahmad");
    assert.deepEqual(homeIds(), ["ahmad"]);
    homeRow("ahmad").props.onLongPress(homeRow("ahmad").props.person);
    await flush();
    assert.ok(menuLabels().includes("showAgain") && !menuLabels().includes("hide"));
    find("BottomSheet")!.props.onDismiss();
    await flush();
    await goTo("home");
    await flush();
    fold()!.props.onShow(fold()!.props.people[0]);
    await flush();
    assert.deepEqual(homeIds(), ["ahmad", "fatima"]);
    assert.equal(fold(), undefined);
    assert.equal(toasts.at(-1)![1], "success");

    // Settled customers go below. One who is kept stays where the others are.
    assert.ok(!homeIds().includes("settled"));
    list.changeChoice("keep", "settled", true);
    await flush();
    assert.deepEqual(homeIds(), ["ahmad", "fatima", "settled"]);
    list.changeChoice("keep", "settled", false);
    await flush();
    assert.deepEqual(homeIds(), ["ahmad", "fatima"]);

    // The edit page gets everything about them, also while one currency is filtered.
    homeRow("ahmad").props.onLongPress(homeRow("ahmad").props.person);
    await flush();
    find("BottomSheet")!
      .props.actions.find((action: any) => action.label === "person.sheet.edit")
      .onPress();
    assert.deepEqual(routes.at(-1), { pathname: "/person/[id]/edit", params: { id: "ahmad" } });
    assert.equal(list.remembered.at(-1)!.id, "ahmad");
  }
  {
    // Several who were added by mistake: found by name, taken off together without a
    // question, and one Undo brings all of them back.
    fixture(home, "owner");
    const mistakes = ["Test One", "Test Two", "Test Three"].map((name, i) => blank(`m${i}`, name));
    peopleByVault.set("kaata", [...people, ...mistakes]);
    mistakes.forEach(({ id }) => emptyPeople.add(id));
    await flush();
    await changeHomeQuery("Test");
    assert.deepEqual([...homeIds()].sort(), ["m0", "m1", "m2"]);
    await openSelection();
    if (!selection()!.props.allSelected) selection()!.props.onToggleAll();
    await flush();
    assert.equal(selection()!.props.count, 3);
    selection()!.props.actions[0].onPress();
    peopleByVault.set("kaata", people);
    await flush();
    assert.ok(!nodes(tree).some((node) => node.type === "ConfirmDialog" && node.props.visible));
    assert.deepEqual(
      list.emptied.map((ids) => [...ids].sort()),
      [["m0", "m1", "m2"]],
    );
    assert.deepEqual(
      list.said.map((message) => message.text),
      ["removedMany(3)"],
    );
    assert.equal(selection(), undefined);
    peopleByVault.set("kaata", [...people, ...mistakes]);
    assert.equal(await list.said[0].undo.run(), true);
    await flush();
    assert.equal(list.restored[0].length, 3);
    assert.deepEqual([...homeIds()].sort(), ["m0", "m1", "m2"]);

    // With one who has tallies among them there is one question for all, and it names
    // who still has money open.
    peopleByVault.set("kaata", [...people, ...mistakes]);
    await changeHomeQuery("");
    await openSelection();
    if (!selection()!.props.allSelected) selection()!.props.onToggleAll();
    await flush();
    const mixed = await removeSelected();
    assert.equal(mixed.props.title, "selection.removeContactsTitle");
    assert.equal(
      mixed.props.description,
      "Ahmad Karimi\nremoveOwed(500 AFN)\nفاطمه احمدی\nTest One\nTest Two\nTest Three\nselection.removeContactsDescription\nremovePhone",
    );
    mixed.props.onCancel();
    emptyPeople.clear();
  }
  {
    // The search page is there with the customers on it, before anything is read. What is
    // typed meanwhile counts.
    fixture(home, "owner");
    await flush();
    assert.deepEqual(homeIds(), ["ahmad", "fatima"]);
    let peopleArrive!: () => void;
    delayedPeople = new Promise((resolve) => (peopleArrive = resolve));
    find("FloatingAddButton")!.props.onPress();
    settleScreenCommit();
    assert.ok(homeInput(), "The search page is open");
    assert.ok(!nodes(tree).some((node) => node.type === "LoadingSkeleton"));
    assert.deepEqual(homeIds(), ["ahmad", "fatima"], "Nothing grey comes first");
    assert.equal(homeInput().props.editable, true);
    homeInput().props.onChangeText("Ahmad");
    settleScreenCommit();
    assert.deepEqual(homeIds(), ["ahmad"]);
    peopleArrive();
    await flush();
    assert.equal(homeInput().props.value, "Ahmad");
    assert.deepEqual(homeIds(), ["ahmad"]);
    delayedPeople = null;
  }
  {
    // Even without that, the field takes letters while the list is still being read.
    fixture(home, "owner");
    list.memory.homePicture.forget();
    let peopleArrive!: () => void;
    await flush();
    delayedPeople = new Promise((resolve) => (peopleArrive = resolve));
    list.memory.homePicture.forget();
    find("FloatingAddButton")!.props.onPress();
    settleScreenCommit();
    const field = homeInput();
    assert.ok(field, "The field is there before the list");
    assert.equal(field.props.editable, true, "The keyboard is never locked by a search");
    field.props.onChangeText("ahmad");
    settleScreenCommit();
    assert.equal(homeInput().props.value, "ahmad");
    peopleArrive();
    await flush();
    assert.equal(homeInput().props.value, "ahmad", "What was typed searches as soon as it can");
    assert.deepEqual(homeIds(), ["ahmad"]);
    delayedPeople = null;
  }

  for (const changedScope of ["vault", "account"]) {
    fixture(home, "owner");
    await flush();
    homeRow("ahmad").props.onLongPress(people[0]);
    await flush();
    const menu = find("BottomSheet")!;
    const staleEdit = menu.props.actions.find(
      (action: any) => action.label === "person.sheet.edit",
    ).onPress;
    // The question stands in the same sheet, and its answer is the only way to write.
    const takeOff = () => find("BottomSheet")!.props.actions.find(
      (action: any) => action.label === "removeFromList",
    );
    takeOff().onPress();
    await flush();
    const remove = takeOff();
    assert.match(remove.step.title, /^removeTitle\(/);
    assert.deepEqual(
      remove.step.actions.map((action: any) => action.label),
      ["removeFromList", "keep"],
    );
    const staleRemove = remove.step.actions[0].onPress;
    const stalePin = menu.props.actions.find(
      (action: any) => action.label === "home.pinCustomer",
    ).onPress;
    if (changedScope === "vault") {
      vaultId = "replacement-kaata";
      peopleByVault.set(vaultId, [{ ...people[0], name: "Replacement with same ID" }]);
      ledgerEvents.emitLedgerApplied(vaultId, "remote");
      await runTimers();
    } else {
      cachedAccountId = "replacement-account";
      for (const listener of [...identityListeners]) listener();
      await flush();
    }
    staleEdit();
    staleRemove();
    await stalePin();
    assert.ok(![...homePreferenceMeta.keys()].some((key) => key.startsWith("customer_pins:")));
    await flush();
    assert.equal(
      routes.length,
      0,
      changedScope + ": retained Edit cannot open a same-ID customer in another scope",
    );
    assert.equal(
      archivedPeople.length,
      0,
      changedScope + ": retained confirmation cannot remove a same-ID customer in another scope",
    );
  }

  for (const nextPlatform of ["android", "ios"])
    for (const nextRtl of [false, true]) {
      fixture(home, "owner", nextRtl, nextPlatform);
      await flush();
      const dockHost = () => nodes(tree).find((node) => node.props.testID === "home-tab-dock")!;
      expectBottomDock();
      dockInset = 34;
      dirty = true;
      await flush();
      expectBottomDock();
      for (const tab of ["inventory", "transactions", "dashboard"] as const) {
        await goTo(tab);
        const hosts = nodes(tree).filter((node) => node.type === "ToastHost");
        assert.equal(hosts.length, 1);
        assert.equal(
          hosts[0].props.bottom,
          (nextPlatform === "android" ? 120 : 106) + (tab === "dashboard" ? 0 : 64),
          "Toasts clear the floating bar and action button",
        );
        assert.equal(dockHost().type, "View");
        assert.equal(flattenStyle(dockHost().props.style)?.transform, undefined);
        assert.ok(!nodes(dockHost()).includes(hosts[0]));
      }
      await goTo("home");
      assert.equal(byLabel("customers.listOptions"), undefined);
      assert.equal(find("ProfileSettingsSheet"), undefined);
      await goTo("profile");
      await goTo("profile");
      assert.deepEqual(routes, [], "The Profile tab opens without stacking a route");
      await flush();
      const source = find("ProfileSettingsSheet")!.props;
      assert.equal(source.focused, true);
      source.onManageCurrentKaata();
      assert.deepEqual(routes, ["/vault/settings"]);
      // Native pushes and pops can draw the tab screen while it is blurred.
      for (const focused of [false, true]) {
        homeOwnerFocused = focused;
        dirty = true;
        await flush();
        const profile = find("ProfileSettingsSheet")!;
        assert.equal(profile.props.visible, true);
        assert.equal(profile.props.focused, focused);
        assert.equal(find("HomeTabBar")!.props.active, "profile");
        assert.equal(flattenStyle(dockHost().props.style)?.position, "absolute");
        assert.equal(flattenStyle(dockHost().props.style)?.bottom, 0);
        assert.equal(profile.props.bottomClearance, nextPlatform === "android" ? 108 : 94);
        if (!focused) {
          source.onDismiss();
          source.onManageCurrentKaata();
          source.onNavigate("/guide");
          settleScreenCommit();
          assert.equal(find("HomeTabBar")!.props.active, "profile");
          assert.deepEqual(routes, ["/vault/settings"], "Blurred Profile ignores stale taps");
          routes.length = 0;
        }
      }
      await goTo("notifications");
      nodes(tree)
        .find((n) => n.props.testID === "home-mode-back")!
        .props.onPress();
      settleScreenCommit();
      assert.equal(find("HomeTabBar")!.props.active, "profile", "Inbox Back restores Profile");
      assert.ok(find("ProfileSettingsSheet")?.props.focused);
      await goTo("dashboard");
      assert.equal(find("ProfileSettingsSheet"), undefined);
      await goTo("search");
      const nativeInput = homeInput().props.ref.current;
      const ids = homeIds();
      const reads = homeReadScopes.length;
      dockInset = 22;
      dirty = true;
      await flush();
      expectBottomDock();
      assert.equal(dockHost(), undefined, "No tab dock in customer search");
      assert.equal(
        homeInput().props.ref.current,
        nativeInput,
        "Safe area resize preserves the native input",
      );
      assert.deepEqual(homeIds(), ids);
      assert.equal(
        homeReadScopes.length,
        reads,
        "Safe area resize never reloads the customer snapshot",
      );

      homeInput().props.onPress();
      homeInput().props.onFocus();
      keyboardEvent(nextPlatform === "ios" ? "keyboardWillShow" : "keyboardDidShow");
      await flush();
      assert.equal(dockHost(), undefined, "The tabs yield to the keyboard");
      expectBottomDock();
      byLabel("customers.listOptions")!.props.onPress();
      await flush();
      keyboardEvent(nextPlatform === "ios" ? "keyboardWillHide" : "keyboardDidHide");
      keyboardEvent("keyboardDidHide");
      await flush();
      assert.equal(find("HomeFilterPopover")!.props.visible, true);
      expectBottomDock();
      find("HomeFilterPopover")!.props.onDismiss();
      await flush();
      expectBottomDock();
      assert.equal(homeInput().props.ref.current, nativeInput);
      assert.equal(find("HomeTabBar"), undefined);
      await goTo("dashboard");
      assert.equal(
        find("ToastHost")!.props.bottom,
        nextPlatform === "android" ? 108 : 94,
        "Resizing the tab bar updates clearance",
      );
    }

  for (const nextPlatform of ["android", "ios"])
    for (const nextRtl of [false, true]) {
      fixture(home, "owner", nextRtl, nextPlatform);
      await flush();
      await changeHomeQuery("Ahmad");
      searchInputFocused = true;
      homeInput().props.onPress();
      homeInput().props.onFocus();
      keyboardEvent(nextPlatform === "ios" ? "keyboardWillShow" : "keyboardDidShow");
      await flush();

      const blursBeforeOpen = searchInputBlurs,
        dismissalsBeforeOpen = keyboardDismissals;
      byLabel("customers.listOptions")!.props.onPress();
      await flush();
      assert.equal(searchInputBlurs, blursBeforeOpen + 1, "Opening filters blurs the search input");
      assert.equal(
        keyboardDismissals,
        dismissalsBeforeOpen + 1,
        "Opening filters requests native keyboard dismissal",
      );
      assert.equal(searchInputFocused, false);
      assert.equal(find("HomeFilterPopover")!.props.visible, true);
      assert.equal(find("HomeFilterPopover")!.props.keyboardVisible, true);
      assert.equal(
        find("HomeFilterPopover")!.props.below,
        false,
        "Filters open above the Search field",
      );
      assert.equal(find("HomeFilterPopover")!.props.anchor.y, 548);
      assert.equal(find("CustomerListOptions")!.props.compact, true);

      // Native dismissal is asynchronous: the existing popup must survive the
      // keyboard event and remeasure the available screen space.
      filterViewportHeight = 844;
      filterTriggerY = 728;
      keyboardEvent(nextPlatform === "ios" ? "keyboardWillHide" : "keyboardDidHide");
      keyboardEvent("keyboardDidHide");
      await flush();
      const popup = find("HomeFilterPopover")!;
      assert.equal(popup.props.visible, true, "Hiding the keyboard does not close filters");
      assert.equal(popup.props.keyboardVisible, false);
      assert.ok(find("CustomerListOptions"), "Filter choices remain usable after keyboard hide");
      assert.equal(
        popup.props.anchor.y,
        728,
        "The popup follows the filter anchor after keyboard hide",
      );
      assert.equal(popup.props.viewport.height, 844);
      assert.ok(byLabel("customers.listOptions"), "An open popup retains its anchor button");
      assert.equal(byLabel("common.hideKeyboard"), undefined);
      assert.equal(homeInput().props.value, "Ahmad");
      expectBottomDock();

      // Focus/show callbacks already in the native queue can arrive after the
      // popup opens. They must dismiss again instead of restoring editable search.
      searchInputFocused = true;
      const dismissalsBeforeLateFocus = keyboardDismissals;
      homeInput().props.onFocus();
      await flush();
      assert.equal(searchInputFocused, false, "A late focus cannot reclaim the popup's keyboard");
      assert.ok(keyboardDismissals > dismissalsBeforeLateFocus);
      assert.equal(find("SearchKeyboardFooter")!.props.keyboardShown, false);
      const dismissalsBeforeLateShow = keyboardDismissals;
      keyboardEvent(nextPlatform === "ios" ? "keyboardWillShow" : "keyboardDidShow");
      if (nextPlatform === "ios") keyboardEvent("keyboardDidShow");
      await flush();
      assert.ok(
        keyboardDismissals > dismissalsBeforeLateShow,
        "Late show events are dismissed again",
      );
      assert.equal(find("HomeFilterPopover")!.props.visible, true);
      keyboardEvent(nextPlatform === "ios" ? "keyboardWillHide" : "keyboardDidHide");
      keyboardEvent("keyboardDidHide");
      await flush();
      assert.equal(find("HomeFilterPopover")!.props.visible, true);
      assert.equal(find("HomeFilterPopover")!.props.keyboardVisible, false);
      assert.equal(homeInput().props.value, "Ahmad");

      const options = find("CustomerListOptions")!;
      options.props.onChange({ ...options.props.preference, sort: "name_desc" });
      await flush();
      assert.equal(find("HomeFilterPopover")!.props.visible, true);
      assert.equal(find("CustomerListOptions")!.props.preference.sort, "name_desc");
      assert.equal(homeInput().props.value, "Ahmad");
      assert.equal(searchInputFocused, false, "Choosing a filter does not reopen the keyboard");

      // An outstanding native anchor measurement must not revive a popup after
      // it closes, even if the anchor is still visible in the Search footer.
      delayFilterMeasurements = true;
      byLabel("customers.listOptions")!.props.onLayout();
      assert.ok(pendingFilterMeasurements.length > 0);
      const focusesBeforeClose = searchInputFocuses;
      find("HomeFilterPopover")!.props.onDismiss();
      await flush();
      for (const complete of pendingFilterMeasurements.splice(0)) complete();
      await flush();
      assert.equal(find("HomeFilterPopover")!.props.visible, false);
      assert.equal(find("HomeFilterPopover")!.props.anchor, null);
      assert.equal(find("CustomerListOptions"), undefined);
      assert.ok(byLabel("customers.listOptions"), "The filter button remains in the Search footer");
      assert.equal(
        searchInputFocuses,
        focusesBeforeClose,
        "Closing filters does not refocus search",
      );
      assert.equal(searchInputFocused, false);
      assert.equal(homeInput().props.value, "Ahmad");
      assert.equal(
        JSON.parse(homePreferenceMeta.get("customer_home:local:kaata")!).sort,
        "name_desc",
        "Closing filters preserves the chosen sort",
      );
      assert.equal(routes.length, 0);
      assert.equal(writes.length, 0);
    }

  // One switcher and picker on every tab. A deliberate switch stays in
  // context but cannot preserve a search query or bypass a new wallet grant.
  for (const nextRtl of [false, true]) {
    fixture(home, "owner", nextRtl);
    activeVaultsOverride = [
      { id: "kaata", name: "First", currency: "AFN" },
      { id: "second-kaata", name: "Second", currency: "AFN" },
    ];
    peopleByVault.set("second-kaata", []);
    await flush();
    for (const tab of [
      "home",
      "inventory",
      "dashboard",
      "profile",
      "notifications",
      "transactions",
      "search",
    ] as const) {
      await goTo(tab);
      await flush();
      const heading = () =>
        nodes(
          find("DashboardPage")?.props.header ??
            find("BooksPage")?.props.header ??
            find("InventoryHome")?.props.header ??
            find("ProfileSettingsSheet")?.props.header ??
            tree,
        ).find((n) => n.props.testID === "kaata-page-header")!;
      const button = () => nodes(heading()).find((n) => n.props.testID === "kaata-switcher")!;
      assert.equal(
        flattenStyle(heading().props.style).flexDirection,
        nextRtl ? "row-reverse" : "row",
      );
      const children = heading().props.children.filter(Boolean);
      const title = children.find((n: Node) => n.props.testID === "kaata-page-title");
      if (tab === "search") assert.equal(title, undefined, "Search leaves the header to controls");
      else {
        assert.ok(title?.props.children, "Each main tab has a visible heading");
        if (tab === "home") assert.equal(title.props.children, "home.title");
        if (tab === "profile") assert.equal(title.props.children, nextRtl ? "پروفایل" : "Profile");
      }
      if (tab !== "notifications") assert.equal(children.at(-2).type, "HomeNotificationButton");
      assert.equal(children.at(-1), button(), "The picker occupies the trailing edge");
      const from: string | null = vaultId;
      const to: string = from === "kaata" ? "second-kaata" : "kaata";
      assert.equal(button().props.accessibilityValue.text, from === "kaata" ? "First" : "Second");
      if (tab === "search") {
        await changeHomeQuery("Ahmad");
        nodes(heading())
          .find((n) => n.type === "HomeNotificationButton")!
          .props.onPress();
        await flush();
        assert.equal(homeInput().props.value, "Ahmad", "The notification preview keeps the search");
        find("NotificationDropdown")!.props.onDismiss();
        await flush();
        assert.equal(homeInput().props.value, "Ahmad");
      }
      button().props.onPress();
      await flush();
      const picker = find("VaultPicker")!.props;
      assert.ok(picker.visible, tab);
      assert.equal(picker.activeVaultId, from);
      picker.onDismiss();
      await picker.onSelectVault(to);
      await flush();
      assert.equal(vaultId, to);
      if (tab === "notifications") assert.ok(find("FullInbox"));
      else assert.equal(find("HomeTabBar")?.props.active, tab === "search" ? undefined : tab);
      assert.equal(button().props.accessibilityValue.text, to === "kaata" ? "First" : "Second");
      if (tab === "search") assert.equal(homeInput().props.value, "");
    }
    await goTo("transactions");
    nodes(find("BooksPage")!.props.header)
      .find((n) => n.props.testID === "kaata-switcher")!
      .props.onPress();
    await flush();
    const picker = find("VaultPicker")!.props;
    picker.onDismiss();
    transactionAccess = false;
    const target: string = vaultId === "kaata" ? "second-kaata" : "kaata";
    await picker.onSelectVault(target);
    await flush();
    assert.equal(vaultId, target);
    assert.equal(find("HomeTabBar")!.props.active, "home");
    assert.ok(!find("BooksPage"));
    assert.ok(!find("HomeTabBar")!.props.showTransactions);
  }

  // The settings page always shows the open kaata, so Edit in the switcher opens
  // the chosen one first and goes nowhere when that did not happen.
  const switcher = () => find("VaultPicker")!.props;
  const twoKaatas = async () => {
    fixture(home, "owner");
    activeVaultsOverride = [
      { id: "kaata", name: "First", currency: "AFN" },
      { id: "second-kaata", name: "Second", currency: "AFN" },
    ];
    peopleByVault.set("second-kaata", []);
    await flush();
  };
  await twoKaatas();
  await switcher().onEdit("kaata");
  assert.deepEqual([...routes], ["/vault/settings"], "the open kaata's settings open at once");
  assert.equal(toasts.length, 0, "nothing was switched");
  routes.length = 0;
  await switcher().onEdit("second-kaata");
  await flush();
  assert.equal(vaultId, "second-kaata");
  assert.deepEqual([...routes], ["/vault/settings"]);

  await twoKaatas();
  vaultSwitchFails = true;
  await switcher().onEdit("second-kaata");
  await flush();
  assert.equal(vaultId, "kaata");
  assert.deepEqual([...routes], [], "a failed switch never opens the other kaata's settings");
  assert.equal(toasts.at(-1)[0], "menu.allKaatas.switchFailed");
  await switcher().onEdit("no-longer-listed");
  assert.deepEqual([...routes], []);

  await twoKaatas();
  let peopleArrive!: () => void;
  delayedPeople = new Promise((resolve) => (peopleArrive = resolve));
  const editing = switcher().onEdit("second-kaata");
  await flush();
  assert.deepEqual([...routes], [], "the settings wait until Home shows the kaata");
  assert.ok(nodes(tree).some((node) => node.type === "LoadingSkeleton"), "Show the loading list");
  assert.ok(nodes(tree).some((node) => node.props.children === "Second"), "Name the new kaata");
  assert.equal(homePages().length, 0, "The previous read cannot prove the new kaata empty");
  homeOwnerFocused = false;
  dirty = true;
  await flush();
  peopleArrive();
  await editing;
  await flush();
  assert.deepEqual(
    [...routes],
    [],
    "a person who left Home meanwhile is not taken to the settings",
  );

  // The switcher deletes on its own and then asks Home to read again.
  await twoKaatas();
  assert.deepEqual(switcher().deleted, []);
  assert.equal(homeRows().length, people.length);
  const [first, second] = activeVaultsOverride!;
  deletedVaults = [{ ...first, archived_at: 1_790_000_000_000 }];
  activeVaultsOverride = [second];
  vaultId = "second-kaata";
  await switcher().onChanged();
  await flush();
  assert.equal(switcher().activeVaultId, "second-kaata");
  assert.equal(homeRows().length, 0, "no customer of the deleted kaata stays on Home");
  assert.deepEqual(
    switcher().deleted.map((v: any) => [v.id, v.name, v.archived_at]),
    [["kaata", "First", 1_790_000_000_000]],
    "the switcher can tell how long a deleted kaata can still come back",
  );
  deletedVaults = [...deletedVaults, { ...second, archived_at: 1_790_000_000_000 }];
  activeVaultsOverride = [];
  vaultId = null;
  await switcher().onChanged();
  await flush();
  assert.equal(switcher().activeVaultId, null);
  assert.equal(byLabel("customers.search"), undefined, "the last kaata leaves an empty Home");

  // Existing links and sync notifications select the tab once, never pushing a child route.
  for (const menu of ["profile", "sync"] as const) {
    fixture(home, "owner");
    if (menu === "sync") {
      await flush();
      homeOwnerFocused = false;
      dirty = true;
    }
    routeParams = { menu };
    await flush();
    if (menu === "sync") {
      assert.equal(find("ProfileSettingsSheet"), undefined);
      assert.equal(routeParams.menu, "sync", "Background Home defers a notification intent");
      homeOwnerFocused = true;
      dirty = true;
      await flush();
    }
    assert.equal(find("HomeTabBar")!.props.active, "profile");
    assert.ok(find("ProfileSettingsSheet")?.props.focused);
    assert.equal(routeParams.menu, undefined);
    find("ProfileSettingsSheet")!.props.onDismiss();
    await flush();
    assert.equal(find("HomeTabBar")!.props.active, "home");
    assert.equal(find("ProfileSettingsSheet"), undefined);
    assert.deepEqual(routes, []);
  }

  // Selecting a Kaata in Profile returns to Home in the selected book.
  // A callback retained after a tab switch, blur or scope change is inert.
  for (const sourceChanged of ["none", "kaata", "account", "tab", "blur"]) {
    fixture(home, "owner");
    activeVaultsOverride = [
      { id: "kaata", name: "First", currency: "AFN" },
      { id: "second-kaata", name: "Second", currency: "AFN" },
      { id: "other-kaata", name: "Third", currency: "AFN" },
    ];
    peopleByVault.set("second-kaata", []);
    peopleByVault.set("other-kaata", []);
    await flush();
    await goTo("profile");
    const profile = find("ProfileSettingsSheet")!.props;
    if (sourceChanged === "tab") await goTo("dashboard");
    if (sourceChanged === "blur") {
      homeOwnerFocused = false;
      dirty = true;
      await flush();
    }
    if (sourceChanged === "kaata") vaultId = "other-kaata";
    if (sourceChanged === "account") cachedAccountId = "another-account";
    const expectedVault: string | null = sourceChanged === "none" ? "second-kaata" : vaultId;
    profile.onSelectVault("second-kaata");
    await flush();
    assert.equal(vaultId, expectedVault, sourceChanged);
    assert.deepEqual(routes, [], "Switching Kaata in the tab never pushes or pops a route");
    if (sourceChanged === "none") {
      assert.equal(find("HomeTabBar")!.props.active, "home");
      assert.equal(find("ProfileSettingsSheet"), undefined);
      assert.deepEqual(homeIds(), []);
    }
    if (sourceChanged === "tab") assert.equal(find("HomeTabBar")!.props.active, "dashboard");
    if (sourceChanged === "blur") {
      homeOwnerFocused = true;
      focusEventPending = true;
      dirty = true;
      await flush();
      focusEventPending = false;
      dirty = true;
      await flush();
      assert.equal(vaultId, "kaata", "No hidden Profile selection is replayed on refocus");
      assert.equal(find("HomeTabBar")!.props.active, "profile");
    }
  }

  // A notice can switch the active Kaata before its guarded route opens.
  fixture(home, "owner");
  await flush();
  await goTo("notifications");
  vaultId = "second-kaata";
  dirty = true;
  await flush();
  assert.ok(find("FullInbox"), "Changing the vault cannot cancel a pending notification link");
  ledgerEvents.emitLedgerApplied(vaultId, "remote");
  await runTimers();
  await flush();
  assert.ok(find("FullInbox"));
  assert.equal(find("HomeTabBar"), undefined);

  // Search is free for guests and signed-in members. Only an explicit tap
  // on a revalidated result can switch books.
  for (const account of [null, "first-account"]) {
    fixture(home, account ? "viewer" : "owner");
    cachedAccountId = persistedAccountId = account;
    activeVaultsOverride = [
      { id: "kaata", name: "First", currency: "AFN" },
      { id: "second-kaata", name: "Second", currency: "USD" },
    ];
    peopleByVault.set("second-kaata", people);
    goldActive = false;
    await flush();
    await changeHomeQuery("Ahmad");
    const scopeSwitch = () => find("SearchScope")!.props;
    const allResults = () => find("AllKaataResults");
    assert.equal(scopeSwitch().gold, undefined);
    const inputBefore = homeInput().props.ref;
    scopeSwitch().onChange(true);
    await flush();
    assert.equal(homeInput().props.ref, inputBefore);
    assert.equal(routes.length, 0, "Free search never opens the paywall");
    assert.equal(allResults()!.props.query, "Ahmad");
    assert.equal(directoryQuery, "");
    await changeHomeQuery("private term");
    assert.equal(allResults()!.props.query, "private term");
    assert.equal(directoryQuery, "");
    assert.equal(find("DeviceContactResults"), undefined);
    assert.equal(newCustomer(), undefined);
    assert.equal(vaultId, "kaata");
    const staleResult = allResults()!.props.onOpen;
    const result = {
      key: "second-kaata/ahmad",
      personId: "ahmad",
      vaultId: "second-kaata",
      name: "Ahmad",
      vaultName: "Second",
      phone: null,
    };
    limitedBook = true;
    dirty = true;
    await flush();
    assert.ok(!allResults());
    assert.equal(homeInput().props.value, "");
    await staleResult(result);
    assert.equal(vaultId, "kaata");
    assert.equal(routes.length, 0);
    limitedBook = false;
    dirty = true;
    await flush();
    scopeSwitch().onChange(true);
    await changeHomeQuery("Ahmad");
    await allResults()!.props.onOpen(result);
    assert.equal(vaultId, "second-kaata");
    assert.deepEqual(routes.pop(), { pathname: "/person/[id]", params: { id: "ahmad" } });
    await flush();
  }

  // Sign-out clears the cache immediately. A relaunch primes the cache again
  // from the binding, but neither state qualifies as a never-linked device.
  for (const cache of [null, "linked-account"]) {
    fixture(home, "owner");
    const readSession = libMocks["db-tx"].getSessionAccountIdSync;
    libMocks["db-tx"].getSessionAccountIdSync = () => null;
    cachedAccountId = cache;
    persistedAccountId = "linked-account";
    activeVaultsOverride = [
      { id: "kaata", name: "First", currency: "AFN" },
      { id: "second-kaata", name: "Second", currency: "USD" },
    ];
    goldActive = false;
    await flush();
    await changeHomeQuery("Ahmad");
    find("SearchScope")!.props.onChange(true);
    await flush();
    assert.equal(find("AllKaataResults"), undefined);
    assert.equal(find("HomeTabBar"), undefined);
    const signIn = find("EmptyState")!.props;
    assert.equal(signIn.title, "search.signInAgain");
    signIn.action.props.onPress();
    assert.deepEqual(routes, ["/sign-in"]);
    find("SearchScope")!.props.onChange(false);
    await flush();
    assert.deepEqual(homeIds(), ["ahmad"]);
    libMocks["db-tx"].getSessionAccountIdSync = readSession;
  }

  // New customer and phone-book suggestions share the same private handoff.
  fixture(home, "owner");
  await flush();
  await changeHomeQuery("Zarif");
  const contacts = find("DeviceContactResults")!.props;
  assert.equal(contacts.enabled, true);
  assert.equal(contacts.query, "Zarif");
  assert.deepEqual(contacts.people.map((p: { id: string }) => p.id).sort(), ["ahmad", "fatima"]);
  assert.equal(
    contacts.shownPersonIds.size,
    0,
    "The deduplication list is independent of filtering",
  );
  contacts.onExisting("ahmad");
  assert.deepEqual(routes.pop(), { pathname: "/person/[id]", params: { id: "ahmad" } });
  for (const fromPhone of [true, false]) {
    const open = fromPhone
      ? () => contacts.onPick(deviceContacts[0])
      : newCustomer()!.props.onPress;
    open();
    open();
    await flush();
    assert.equal(routes.length, 1, "Repeated taps while checking the Kaata open one form");
    const route = routes.pop();
    assert.deepEqual(route, {
      pathname: "/person/new",
      params: { mode: "add", draft: route.params.draft },
    });
    assert.match(route.params.draft, /^[a-f0-9-]{36}$/i, "No contact data in route params");
    const draft = drafts.getPersonDraft(route.params.draft);
    assert.equal(draft.firstName, "Zarif");
    assert.equal(draft.phone, fromPhone ? deviceContacts[0].phone : null);
    drafts.clearPersonDraft(route.params.draft);
    assert.equal(writes.length, 0);
  }
  await goTo("home");
  contacts.onExisting("ahmad");
  contacts.onPick(deviceContacts[0]);
  await flush();
  assert.equal(routes.length, 0, "Retained suggestions are inert after leaving search");

  // Permission and membership changes must also invalidate handlers retained
  // by a native control or an archive check that has not settled yet.
  fixture(home, "owner");
  await flush();
  const retainedTab = find("HomeTabBar")!.props.onSelect;
  transactionAccess = goldActive = false;
  dirty = true;
  await flush();
  retainedTab("transactions");
  settleScreenCommit();
  assert.equal(find("HomeTabBar")!.props.showTransactions, false);
  assert.equal(find("HomeTabBar")!.props.active, "home");
  retainedTab("inventory");
  settleScreenCommit();
  assert.equal(find("HomeTabBar")!.props.active, "inventory");
  assert.ok(find("InventoryHome"), "Inventory stays available without Gold or Cash book access");
  assert.equal(routes.length, 0, "A retained tab action opens the preview without a redirect");
  await goTo("search");
  const add = newCustomer()!.props.onPress;
  const pick = find("DeviceContactResults")!.props.onPick;
  archivedState = "archived";
  add();
  await flush();
  assert.equal(toasts.at(-1)?.[0], "home.fab.blockedArchived");
  let finishAddGuard!: (state: { state: string }) => void;
  delayedGuard = new Promise((resolve) => {
    finishAddGuard = resolve;
  });
  add();
  applyRole("viewer");
  await runTimers();
  finishAddGuard({ state: "active" });
  await flush();
  assert.equal(newCustomer(), undefined);
  assert.equal(find("DeviceContactResults"), undefined);
  add();
  pick(deviceContacts[0]);
  await flush();
  assert.equal(
    routes.length,
    0,
    "A role downgrade cancels stale writes including an in-flight Add",
  );

  for (const gold of [false, true]) {
    fixture(home, "owner");
    goldActive = gold;
    limitedBook = true;
    await flush();
    assert.equal(find("HomeTabBar")!.props.showDashboard, false);
    assert.equal(find("HomeTabBar")!.props.showTransactions, false);
    find("HomeTabBar")!.props.onSelect("inventory");
    settleScreenCommit();
    assert.equal(
      find("InventoryHome"),
      undefined,
      "Limited books cannot open either Inventory view",
    );
    assert.equal(find("HomeTabBar")!.props.active, "home");
    assert.equal(routes.length, 0);
  }

  fixture(home, "owner");
  await flush();
  await goTo("dashboard");
  assert.equal(find("DashboardPage")!.props.embedded, true);
  assert.equal(find("FloatingAddButton"), undefined);
  await goTo("home");
  assert.ok(find("FloatingAddButton"));
  assert.ok(find("HomeBalanceSummary"));
  // The Home launcher is navigation, not a direct add action. A routine
  // resume recheck leaves the same copy and layout while permissions settle.
  for (const nextPlatform of ["android", "ios"]) {
    fixture(home, "owner", false, nextPlatform);
    await flush();
    const launcher = () => find("FloatingAddButton")?.props;
    const initialLabel = launcher()?.label;
    const initialClearance = launcher()?.bottomClearance;
    assert.equal(launcher()?.iconName, "add");
    let finishResumeRead!: () => void;
    delayedRole = new Promise((resolve) => {
      finishResumeRead = resolve;
    });
    changeAppState("background");
    changeAppState("active");
    await flush();
    assert.equal(launcher()?.iconName, "add", "A pending resume read cannot flash Search");
    assert.equal(launcher()?.label, initialLabel);
    assert.equal(launcher()?.bottomClearance, initialClearance);
    finishResumeRead();
    await flush();
    assert.equal(launcher()?.iconName, "add");

    let finishDowngrade!: () => void;
    delayedRole = new Promise((resolve) => {
      finishDowngrade = resolve;
    });
    changeAppState("background");
    applyRole("viewer");
    changeAppState("active");
    await flush();
    assert.equal(
      launcher()?.iconName,
      "search-outline",
      "An actual role invalidation discards the previous launcher copy",
    );
    await goTo("search");
    assert.equal(newCustomer(), undefined, "The pending role cannot grant a write action");
    assert.equal(find("DeviceContactResults"), undefined);
    finishDowngrade();
    await flush();
    assert.equal(newCustomer(), undefined);
  }
  for (const [nextWidth, nextScale, nextRtl, stacked] of [
    [393, 1, false, false],
    [320, 1, false, false],
    [320, 1.8, false, true],
    [320, 1.8, true, true],
  ] as const) {
    fixture(home, "owner", nextRtl, "android");
    screenWidth = nextWidth;
    screenFontScale = nextScale;
    cachedAccountId = persistedAccountId = "account-a";
    // Keep an Arabic-script name even when the workspace UI is English.
    const name = "فروشگاه مواد خوراکه و لوازم خانه در کابل";
    activeVaultsOverride = [{ id: "kaata", name, currency: "AFN" }];
    await flush();
    await goTo("inventory");
    const inventoryHeader = find("InventoryHome")!.props.header;
    const inventoryNodes = nodes(inventoryHeader);
    const inventoryTitle = inventoryNodes.find((node) => node.props.testID === "kaata-page-title")!;
    assert.equal(inventoryTitle.props.numberOfLines, 1);
    assert.notEqual(inventoryTitle.props.allowFontScaling, false);
    if (!nextRtl) assert.equal(inventoryTitle.props.children, "Inventory");
    const inventorySwitcher = inventoryNodes.find(
      (node) => node.props.testID === "kaata-switcher",
    )!;
    assert.equal(inventorySwitcher.props.accessibilityValue.text, name);
    const primaryRow = inventoryNodes.find((node) => node.props.testID === "kaata-page-header-row");
    assert.equal(!!primaryRow, stacked);
    if (primaryRow) assert.ok(!nodes(primaryRow).includes(inventorySwitcher));
    const mainRow = primaryRow ?? inventoryHeader;
    assert.equal(flattenStyle(mainRow.props.style).flexDirection, nextRtl ? "row-reverse" : "row");
    assert.equal(
      nodes(mainRow).find((node) => node.type === "HomeNotificationButton")?.props.count,
      5,
    );

    await goTo("search");
    const header = nodes(tree).find((node) => node.props.testID === "kaata-page-header")!;
    const headerNodes = nodes(header);
    const children = header.props.children.filter(Boolean);
    assert.ok(!headerNodes.some((node) => node.props.testID === "kaata-page-title"));
    assert.notEqual(flattenStyle(header.props.style).flexWrap, "wrap");
    assert.equal(children[0].props.testID, "home-mode-back");
    assert.equal(children.at(-2).type, "HomeNotificationButton");
    assert.equal(children.at(-1).props.testID, "kaata-switcher");
    assert.equal(children.at(-1).props.accessibilityValue.text, name);
    assert.ok(!headerNodes.some((node) => node.props.testID === "search-qr"));
    const row = homeRenderedNodes().find((node) => node.props.testID === "search-actions")!;
    assert.equal(flattenStyle(row.props.style).flexDirection, nextRtl ? "row-reverse" : "row");
    assert.deepEqual(
      row.props.children.map((node: Node) => node.props.testID),
      ["search-new-customer", "search-qr"],
    );
    assert.equal(
      nodes(newCustomer()).find((node) => node.type === "Text")?.props.numberOfLines,
      undefined,
      "The standard New customer label also wraps at large font sizes",
    );
  }
  for (const nextRole of ["viewer", "owner", "editor", "clerk"] as const)
    for (const nextPlatform of ["android", "ios"])
      for (const nextRtl of [false, true]) {
        fixture(home, nextRole, nextRtl, nextPlatform);
        screenWidth = 320;
        const pay = {
          ...people[0],
          id: "pay",
          name: "Babar",
          phone: "+93700177777",
          balance: -200,
        };
        peopleByVault.set("kaata", [...people, pay]);
        await flush();
        assert.equal(homePages().length, 1);
        expectBottomDock();
        assert.equal(homeInput(), undefined, "Home opens one inline query field on demand");
        const launcher = find("FloatingAddButton")!;
        const canAdd = nextRole !== "viewer";
        const rendered = FloatingAddButton(launcher.props);
        assert.equal(
          rendered.props.accessibilityLabel,
          canAdd ? "home.findAdd.accessibility" : launcher.props.label,
        );
        const controls = nodes(rendered);
        assert.equal(controls.filter((node) => node.type === "Pressable").length, 1);
        const icon = controls.find((node) => node.type === "Icon")!;
        assert.equal(icon.props.name, canAdd ? "add" : "search-outline");
        assert.equal(icon.props.color, colors.textInverted);
        const style = flattenStyle(rendered.props.style({ pressed: false }));
        assert.equal(style.backgroundColor, colors.actionPrimary);
        assert.equal(style.borderRadius, tokens.radius.pill);
        assert.equal(style.flexDirection, nextRtl ? "row-reverse" : "row");
        if (canAdd) assert.equal(launcher.props.label, "home.findAdd");
        assert.equal(byLabel("personAdd.new"), undefined);
        assert.equal(byLabel("customers.listOptions"), undefined);
        await goTo("search");
        assert.ok(!nodes(tree).some((node) => node.props.testID === "kaata-page-title"));
        assert.deepEqual(
          searchNavigation,
          ["/customer-search"],
          "Both affordances open the same Search route",
        );
        assert.equal(homeInput().props.autoFocus, true);
        const customer = newCustomer();
        assert.equal(!!customer, nextRole !== "viewer");
        assert.equal(!!find("DeviceContactResults"), nextRole !== "viewer");
        if (customer) {
          customer.props.onPress();
          await flush();
          const form = routes.pop();
          assert.ok(form, "New customer opens an empty draft for review");
          assert.equal(form.pathname, "/person/new");
          assert.equal(form.params.mode, "add");
          assert.equal(drafts.getPersonDraft(form.params.draft)?.firstName, "");
          drafts.clearPersonDraft(form.params.draft);
          await goTo("home");
          customer.props.onPress();
          await flush();
          assert.equal(routes.length, 0, "A stale Search add action cannot navigate from Home");
          await goTo("search");
        }
        expectBottomDock();
        assert.equal(homeInput().type, "TextInput");
        assert.equal(typeof homeInput().props.onChangeText, "function");
        assert.equal(find("SearchSheet"), undefined, "Search uses the page footer");
        const layoutsBeforeFocus = scheduledKeyboardLayouts.length;
        assert.equal(homeInput().props.onPress, homeInput().props.onFocus);
        assert.equal(
          homeInput().props.onPressIn,
          undefined,
          "native iOS movement needs no separate press-in layout mutation",
        );
        homeInput().props.onPress();
        await flush();
        assert.equal(
          find("SearchKeyboardFooter")!.props.keyboardShown,
          nextPlatform === "android",
          "Android prepares on tap while iOS waits for the native keyboard",
        );
        assert.equal(byLabel("common.hideKeyboard") != null, nextPlatform === "android");
        homeInput().props.onFocus();
        await flush();
        assert.equal(
          find("SearchKeyboardFooter")!.props.keyboardShown,
          nextPlatform === "android",
          "focus preserves Android preparation without starting a second iOS layout clock",
        );
        assert.equal(byLabel("common.hideKeyboard") != null, nextPlatform === "android");
        assert.equal(
          scheduledKeyboardLayouts.length,
          layoutsBeforeFocus,
          "Focus does not invent a keyboard animation",
        );
        keyboardEvent(nextPlatform === "ios" ? "keyboardWillShow" : "keyboardDidShow");
        await flush();
        assert.equal(
          scheduledKeyboardLayouts.length,
          layoutsBeforeFocus,
          "the native motion frame owns movement without scheduling a JS layout animation",
        );
        assert.equal(
          find("SearchKeyboardFooter")!.props.keyboardShown,
          true,
          "Every role and platform marks the search session open while typing",
        );
        assert.ok(byLabel("common.hideKeyboard"), "Every role can dismiss the keyboard");
        assert.equal(
          (await homeOptions()).props.compact,
          true,
          "Open search exposes compact filters",
        );
        find("HomeFilterPopover")!.props.onDismiss();
        await flush();
        assert.equal(byLabel("personAdd.new"), undefined);
        homeInput().props.onBlur();
        await flush();
        assert.equal(
          find("SearchKeyboardFooter")!.props.keyboardShown,
          true,
          "Blur retains search state until the native hide event",
        );
        byLabel("common.hideKeyboard")!.props.onPress();
        await flush();
        assert.equal(
          find("SearchKeyboardFooter")!.props.keyboardShown,
          true,
          "Explicit dismissal retains search state until the native hide event",
        );
        keyboardEvent(nextPlatform === "ios" ? "keyboardWillHide" : "keyboardDidHide");
        keyboardEvent("keyboardDidHide");
        await flush();
        assert.equal(find("SearchKeyboardFooter")!.props.keyboardShown, false);
        assert.equal(byLabel("common.hideKeyboard"), undefined);
        assert.equal(find("HomeTabBar"), undefined, "No tabs after dismissing the keyboard");
        if (nextPlatform === "android") {
          homeInput().props.onFocus();
          await flush();
          assert.equal(find("SearchKeyboardFooter")!.props.keyboardShown, true);
          keyboardEvent("keyboardDidShow");
          // Android may consume hardware Back without first blurring TextInput.
          keyboardEvent("keyboardDidHide");
          await flush();
          assert.equal(find("SearchKeyboardFooter")!.props.keyboardShown, false);
          assert.equal(
            byLabel("common.hideKeyboard"),
            undefined,
            "Hardware Back cannot leave a stuck arrow or open search state",
          );
          homeInput().props.onFocus();
          await flush();
          assert.equal(
            find("SearchKeyboardFooter")!.props.keyboardShown,
            true,
            "A second keyboard cycle prepares on focus again",
          );
          byLabel("common.hideKeyboard")!.props.onPress();
          await flush();
          assert.equal(
            find("SearchKeyboardFooter")!.props.keyboardShown,
            false,
            "Dismissing before did-show clears the focus intent",
          );
        }
        await goTo("home");
        const customerAction = async (label: string) => {
          const row = homeRow("fatima");
          row.props.onLongPress(row.props.person);
          await flush();
          const menu = find("BottomSheet")!;
          assert.equal(menu.props.visible, true);
          const actions = menu.props.actions;
          if (nextRole === "viewer" || nextRole === "clerk") {
            assert.deepEqual(
              actions.map((item: any) => item.label),
              [label],
            );
          }
          const action = actions.find((item: any) => item.label === label);
          assert.ok(action);
          menu.props.onDismiss();
          await flush();
          await action.onPress();
          await flush();
        };
        await customerAction("home.pinCustomer");
        assert.deepEqual(homeIds(), ["fatima", "ahmad", "pay"]);
        assert.equal(homeRow("fatima").props.pinned, true);
        assert.deepEqual(JSON.parse(homePreferenceMeta.get("customer_pins:local:kaata")!), [
          "fatima",
        ]);
        assert.deepEqual(overviewTotals(), { collect: 500, pay: 200 });
        await changeHomeQuery("Ahmad");
        assert.deepEqual(homeIds(), ["ahmad"], "A pin cannot bring back a filtered customer");
        await changeHomeQuery("");
        assert.equal(homeIds()[0], "fatima");
        await goTo("home");
        await customerAction("home.unpinCustomer");
        assert.equal(homeRow("fatima").props.pinned, undefined);
        assert.deepEqual(homeIds(), ["ahmad", "pay", "fatima"]);
        assert.equal(
          resultCounts().length,
          0,
          "The ordinary homepage has no matching-customer count",
        );
        homeRow("ahmad").props.onPress(people[0]);
        assert.deepEqual(
          routes.pop(),
          { pathname: "/person/[id]", params: { id: "ahmad" } },
          "The first tap after cold load opens immediately before changing the query",
        );
        assert.ok(homeRows().every((row) => row.props.showDirection === true));
        assert.deepEqual(overviewTotals(), { collect: 500, pay: 200 });
        const summaryIds = summaryPeople().map((person: any) => person.id);
        const scrolls = homeRenderedNodes().filter((node) => node.type === "ScrollView");
        assert.equal(scrolls.length, 1);
        assert.equal(scrolls[0].props.refreshControl.type, "RefreshControl");
        assert.equal(scrolls[0].props.refreshControl.props.refreshing, false);
        assert.equal(scrolls[0].props.bounces, true);
        assert.equal(scrolls[0].props.alwaysBounceVertical, true);
        assert.equal(scrolls[0].props.overScrollMode, "always");
        assert.equal(scrolls[0].props.keyboardShouldPersistTaps, "always");
        await changeHomeQuery("فاطمه");
        assert.deepEqual(homeIds(), ["fatima"]);
        assert.equal(resultCounts().length, 0, "No redundant count in unfiltered results");
        assert.equal(find("HomeBalanceSummary"), undefined);
        await goTo("home");
        assert.deepEqual(
          summaryPeople().map((person: any) => person.id),
          summaryIds,
          "Returning Home restores the full summary",
        );
        await changeHomeQuery("۰۷۰۰۱۲۳۴۵۶");
        assert.deepEqual(homeIds(), ["ahmad"]);
        assert.equal(newCustomer(), undefined, "An exact saved number has only one destination");
        keyboardEvent("keyboardDidShow");
        homeInput().props.onFocus?.();
        const timersBefore = timers.size;
        const dismissalsBefore = keyboardDismissals;
        homeRow("ahmad").props.onPress(people[0]);
        assert.deepEqual(
          routes.at(-1),
          { pathname: "/person/[id]", params: { id: "ahmad" } },
          "The first row tap navigates synchronously while the keyboard is open",
        );
        assert.equal(
          timers.size,
          timersBefore,
          "Navigation has no close delay or deferred callback",
        );
        assert.equal(keyboardDismissals, dismissalsBefore + 1);
        const staleFilteredRow = homeRow("ahmad");
        await changeHomeQuery("nobody");
        assert.equal(resultCounts().length, 0, "No empty count above suggestions");
        const routeCount: number = routes.length;
        staleFilteredRow.props.onPress(people[0]);
        await flush();
        assert.equal(routes.length, routeCount, "A filtered-out row cannot navigate later");
        assert.equal(homeIds().length, 0);
        assert.equal(
          homeRenderedNodes().filter((node) => node.type === "EmptyState").length,
          newCustomer() ? 0 : 1,
        );
        await resetInlineSearch();
        assert.equal(homeInput().props.value, "");
        assert.equal(resultCounts().length, 0, "Reset removes the visible query count");
        await changeHomeQuery("   ");
        assert.equal(resultCounts().length, 0, "Whitespace is not a query");
        await changeHomeQuery("");
        assert.deepEqual(homeIds(), ["ahmad", "pay", "fatima"]);
        assert.equal(contactsReads, 0);
        assert.equal(permissionRequests, 0);
        assert.equal(writes.length, 0);
      }

  for (const nextPlatform of ["android", "ios"]) {
    fixture(home, "viewer", false, nextPlatform);
    await flush();
    await changeHomeQuery("RemoteMatch");
    assert.deepEqual(homeIds(), []);
    const remote = { ...people[0], id: "remote", name: "RemoteMatch", balance: -75 };
    peopleByVault.set("kaata", [...people, remote]);
    ledgerEvents.emitLedgerApplied(vaultId, "remote");
    await runTimers();
    assert.deepEqual(homeIds(), ["remote"], "Remote changes refresh the current inline query");
    changeAppState("background");
    peopleByVault.set("kaata", [
      ...people,
      remote,
      { ...remote, id: "resume", name: "RemoteMatch Resume" },
    ]);
    changeAppState("active");
    await flush();
    assert.deepEqual(homeIds(), ["remote", "resume"], "Resume refreshes without a manual pull");
    assert.equal(homeInput().props.value, "RemoteMatch");
  }

  for (const invalidation of ["vault", "account", "blur", "unmount"]) {
    fixture(home, "owner");
    await flush();
    const row = homeRow("ahmad");
    const directionChange = find("HomeBalanceSummary")!.props.onDirectionChange;
    const swipeDirectionChange = find("HomeBalanceFilterSwipe")!.props.onDirectionChange;
    await goTo("search");
    const query = homeInput().props.onChangeText;
    const focusSearch = homeInput().props.onFocus;
    const pressSearch = homeInput().props.onPress;
    const blurSearch = homeInput().props.onBlur;
    const retainedKeyboardCallbacks = [...keyboardListeners].map((listener) => listener.fn);
    const preference = (await homeOptions()).props.onChange;
    find("HomeFilterPopover")!.props.onDismiss();
    keyboardEvent(platform === "ios" ? "keyboardWillHide" : "keyboardDidHide");
    keyboardEvent("keyboardDidHide");
    await flush();
    if (invalidation === "vault") vaultId = "replacement";
    if (invalidation === "account") cachedAccountId = "replacement";
    if (invalidation === "blur") {
      homeOwnerFocused = false;
      dirty = true;
      await flush();
    }
    if (invalidation === "unmount") unmount();
    const routeCount: number = routes.length;
    dirty = false;
    row.props.onPress(people[0]);
    row.props.onLongPress(people[0]);
    query("stale");
    focusSearch();
    pressSearch();
    blurSearch();
    directionChange("collect", "AFN");
    swipeDirectionChange("pay");
    const layoutsBeforeStaleKeyboard = scheduledKeyboardLayouts.length;
    for (const callback of retainedKeyboardCallbacks)
      callback({
        duration: 250,
        easing: "keyboard",
        endCoordinates: { height: 300, screenY: 544 },
      });
    assert.equal(scheduledKeyboardLayouts.length, layoutsBeforeStaleKeyboard);
    preference({ sort: "name_desc", group: "all" });
    assert.equal(routes.length, routeCount, invalidation + ": retained row cannot navigate");
    assert.equal(
      dirty,
      false,
      invalidation + ": retained controls cannot update the departed page",
    );
  }
  fixture(home, "owner");
  await flush();
  const removedRow = homeRow("ahmad");
  peopleByVault.set("kaata", [people[1]]);
  ledgerEvents.emitLedgerApplied(vaultId, "remote");
  await runTimers();
  removedRow.props.onPress(people[0]);
  removedRow.props.onLongPress(people[0]);
  await flush();
  assert.equal(routes.length, 0);

  fixture(home, "owner");
  persistedAccountId = cachedAccountId = "first-account";
  groupState = {
    groups: [{ id: "family", name: "Family", member_count: 1 }],
    groupsByPerson: { ahmad: ["family"] },
  };
  homePreferenceMeta.set(
    "customer_search:first-account:kaata",
    JSON.stringify({ sort: "amount_asc", group: "family" }),
  );
  homePreferenceMeta.set(
    "customer_pins:first-account:kaata",
    JSON.stringify(["fatima", "ahmad", "ahmad", "removed"]),
  );
  await flush();
  assert.equal(homeRow("ahmad").props.pinned, true);
  assert.deepEqual(
    homeIds(),
    ["ahmad"],
    "Remembered inline filters apply to their current account and kaata",
  );
  assert.equal(
    (await homeOptions()).props.preference.sort,
    "amount_asc",
    "A legacy nondefault sort remains available",
  );
  (await homeOptions()).props.onChange({ sort: "name_desc", group: "family" });
  await flush();
  assert.deepEqual(JSON.parse(homePreferenceMeta.get("customer_home:first-account:kaata")!), {
    sort: "name_desc",
    group: "family",
  });
  await goTo("search");
  const previousQuery = homeInput().props.onChangeText;
  const previousPreference = (await homeOptions()).props.onChange;
  cachedAccountId = "second-account";
  for (const listener of [...identityListeners]) listener();
  await flush();
  previousQuery("stale");
  previousPreference({ sort: "name_desc", group: "all" });
  await flush();
  await showSearch();
  assert.equal(homeInput().props.value, "");
  assert.equal((await homeOptions()).props.preference.sort, "recent");
  assert.equal(
    homePreferenceMeta.has("customer_home:second-account:kaata"),
    false,
    "The second account does not inherit or write the first account's choice",
  );
  assert.deepEqual(homeIds(), ["ahmad", "fatima"]);
  assert.ok(
    homeRows().every((row) => !row.props.pinned),
    "Pins belong to the current account",
  );
  vaultId = "next-kaata";
  peopleByVault.set(vaultId, [{ ...people[0], id: "next-person" }]);
  homePreferenceMeta.set(
    "customer_home:second-account:next-kaata",
    JSON.stringify({ sort: "name_asc", group: "all" }),
  );
  ledgerEvents.emitLedgerApplied(vaultId, "remote");
  await runTimers();
  assert.deepEqual(homeIds(), ["next-person"]);
  assert.equal(
    (await homeOptions()).props.preference.sort,
    "name_asc",
    "A different kaata loads only its own Home choice",
  );
  assert.deepEqual(JSON.parse(homePreferenceMeta.get("customer_home:first-account:kaata")!), {
    sort: "name_desc",
    group: "family",
  });

  fixture(home, "viewer");
  const low = { ...people[0], id: "low", name: "Ahmad Amini", balance: 100 };
  const high = { ...people[0], id: "high", name: "Ahmad Zia", balance: 900 };
  const other = { ...people[0], id: "other", name: "Ahmad Hamidi", balance: -700 };
  peopleByVault.set("kaata", [people[0], low, high, other]);
  groupState = {
    groups: [
      { id: "family", name: "Family", member_count: 2 },
      { id: "shop", name: "Shop", member_count: 1 },
    ],
    groupsByPerson: { ahmad: ["family"], high: ["family", "shop"], other: ["shop"] },
  };
  await flush();
  assert.deepEqual(overviewTotals(), { collect: 1500, pay: 700 });
  await changeHomeQuery("Ahmad");
  (await homeOptions()).props.onChange({ sort: "amount_asc", group: ["family", "shop"] });
  await flush();
  assert.deepEqual(
    homeIds(),
    ["ahmad", "other", "high"],
    "Inline search composes multi-group OR with mixed balance sorting",
  );
  assert.equal(new Set(homeIds()).size, 3, "Contacts in multiple groups appear once");
  assert.equal(find("HomeBalanceSummary"), undefined);
  (await homeOptions()).props.onChange({ sort: "name_desc", group: "all" });
  await flush();
  assert.deepEqual(homeIds(), ["high", "ahmad", "other", "low"]);
  await changeHomeQuery("Hamidi");
  assert.deepEqual(homeIds(), ["other"]);

  for (const nextPlatform of ["android", "ios"])
    for (const nextRtl of [false, true]) {
      fixture(home, "viewer", nextRtl, nextPlatform);
      const ranked = [
        { ...people[0], id: "fuzzy", name: "اکبر حامد", last_entry_at: 1000 },
        { ...people[0], id: "literal-collect", name: "محمد شفیق احمد آباد", last_entry_at: 10 },
        { ...people[0], id: "literal-pay", name: "احمد یوسف", balance: -50, last_entry_at: 20 },
        { ...people[1], id: "literal-zero", name: "احمدی", last_entry_at: null },
      ];
      peopleByVault.set("kaata", ranked);
      await flush();
      await changeHomeQuery("احمد");
      assert.deepEqual(
        new Set(homeIds().slice(0, 3)),
        new Set(["literal-collect", "literal-pay", "literal-zero"]),
        "Literal name matches rank ahead of recent scattered-letter matches in either script",
      );
      assert.equal(homeIds().at(-1), "fuzzy");
    }

  fixture(home, "owner");
  await flush();
  const fresh = {
    ...people[1],
    id: "new-person",
    name: "Zarif New",
    phone: "+93700987698",
    created_at: 200,
    last_entry_at: null,
  };
  peopleByVault.set("kaata", [...people, fresh]);
  focusEpoch++;
  dirty = true;
  await flush();
  assert.deepEqual(homeIds(), ["ahmad", "fatima"], "An unused contact stays off Home");
  await changeHomeQuery("Zarif");
  assert.deepEqual(homeIds(), ["new-person"]);
  homeRow(fresh.id).props.onLongPress(fresh);
  await flush();
  const contactMenu = find("BottomSheet")!;
  assert.ok(contactMenu.props.actions.some((a: any) => a.label === "person.sheet.edit"));
  // With a note or a shared account the usual question comes first.
  const removeContact = contactMenu.props.actions.find((a: any) => a.label === "removeFromList");
  assert.equal(removeContact.step, undefined, "Nothing was written, so nothing is asked");
  const removeQuestion = () =>
    nodes(tree).find((node) => node.type === "ConfirmDialog" && node.props.visible);
  removeContact.onPress();
  await flush();
  assert.equal(removeQuestion()!.props.title, "removeTitle(Zarif New)");
  assert.equal(removeQuestion()!.props.guarded, true);
  assert.equal(list.emptied.length, 0);
  removeQuestion()!.props.onCancel();
  await flush();
  // Without any history the contact goes at once, and Undo reads the list again.
  emptyPeople.add(fresh.id);
  removeContact.onPress();
  peopleByVault.set("kaata", people);
  await flush();
  assert.equal(removeQuestion(), undefined);
  assert.deepEqual(list.emptied, [[fresh.id]]);
  assert.equal(list.said.at(-1)!.text, "removed(Zarif New)");
  assert.ok(!homeIds().includes(fresh.id));
  peopleByVault.set("kaata", [...people, fresh]);
  assert.equal(await list.said.at(-1)!.undo.run(), true);
  assert.deepEqual(list.restored, [[fresh.id]]);
  await flush();
  assert.deepEqual(homeIds(), ["new-person"]);
  emptyPeople.clear();
  contactMenu.props.onDismiss();
  await flush();
  await goTo("home");
  await openSelection();
  selection()!.props.onToggleAll();
  await flush();
  assert.deepEqual(selectedHomeIds().sort(), ["ahmad", "fatima"]);
  selection()!.props.onClose();
  await flush();
  peopleByVault.set("kaata", [...people, { ...fresh, balance: -250, last_entry_at: 300 }]);
  ledgerEvents.emitLedgerApplied(vaultId, "remote");
  await runTimers();
  assert.deepEqual(homeIds(), ["new-person", "ahmad", "fatima"]);
  assert.equal(
    homeRow("new-person").props.person.balance,
    -250,
    "First activity updates the same row without duplication",
  );
  peopleByVault.set("kaata", [...people, fresh]);
  ledgerEvents.emitLedgerApplied(vaultId, "remote");
  await runTimers();
  assert.deepEqual(homeIds(), ["ahmad", "fatima"], "Last tally removed without an archive");
  assert.equal(archivedPeople.length, 0);
  assert.ok(!nodes(tree).some((n) => n.type === "ConfirmDialog" && n.props.visible));
  await changeHomeQuery(fresh.phone);
  assert.deepEqual(homeIds(), [fresh.id], "Original number still resolves to one contact");

  for (const isRTL of [false, true]) {
    fixture(home, "owner", isRTL);
    const invited = {
      ...fresh,
      tab_id: "invite",
      tab_closed_at: null,
      tab_other_joined: 0 as const,
    };
    peopleByVault.set("kaata", [invited]);
    await flush();
    assert.deepEqual(homeIds(), [], "An invitation alone is not a tally");
    await changeHomeQuery(fresh.name);
    assert.deepEqual(homeIds(), [fresh.id]);
    assert.equal(homeRow(fresh.id).props.inviteHint, "tab.chip.waiting");
    homeRow(fresh.id).props.onPress(invited);
    assert.deepEqual(routes.pop(), { pathname: "/person/[id]", params: { id: fresh.id } });
    (await homeOptions()).props.onChange({ sort: "recent", direction: "collect", group: "all" });
    await flush();
    await goTo("search");
    const shortcut = () =>
      homeRenderedNodes().find((n) => n.props.testID === "search-existing-customer-" + fresh.id);
    assert.deepEqual(homeIds(), [], "A hidden contact never contributes to filtered totals");
    assert.ok(text(shortcut()!).includes("tab.chip.waiting"));
    assert.equal(resultCounts()[0]?.props.children, "customers.search.result");
    assert.ok(newCustomer(), "A name can still belong to another customer");
    const old = shortcut()!.props.onPress;
    await changeHomeQuery(fresh.phone);
    old();
    assert.equal(routes.length, 0, "A superseded shortcut cannot navigate");
    assert.equal(newCustomer(), undefined);
    assert.equal(find("DeviceContactResults")!.props.shownPersonIds.has(fresh.id), true);
    shortcut()!.props.onPress();
    assert.deepEqual(routes.pop(), { pathname: "/person/[id]", params: { id: fresh.id } });

    const expired = { ...invited, tab_invitation_expires_at: 1 };
    peopleByVault.set("kaata", [expired]);
    ledgerEvents.emitLedgerApplied(vaultId, "remote");
    await runTimers();
    assert.ok(text(shortcut()!).includes("tab.chip.expired"));
    const closed = { ...expired, tab_closed_at: 2 };
    peopleByVault.set("kaata", [closed]);
    ledgerEvents.emitLedgerApplied(vaultId, "remote");
    await runTimers();
    assert.ok(!text(shortcut()!).includes("tab.chip"));
    assert.equal(archivedPeople.length, 0);
    assert.equal(writes.length, 0);
    assert.equal(newCustomer(), undefined);

    fixture(addOrFind, "owner", isRTL);
    peopleByVault.set("kaata", [expired]);
    await flush();
    assert.ok(text(personRows()[0]).includes("tab.chip.expired"));
  }

  for (const nextRole of ["owner", "clerk"] as const) {
    fixture(addOrFind, nextRole);
    routeParams = { mode: "add" };
    deviceContacts.push({
      id: "duplicate-ahmad",
      name: "Ahmad Karimi",
      firstName: "Ahmad",
      lastName: "Karimi",
      phone: "+93700123456",
    });
    await flush();
    assert.equal(find("Header")!.props.title, "home.newCustomer");
    assert.equal(personRows().length, 0, "add mode hides existing-person find results");
    assert.equal(contactsReads, 0, "The form never requests the address book a second time");
    assert.ok(!text(tree).includes("Zarif Rahimi"));
    assert.ok(!find("PeopleSearchSection"));
    const match = (id: string) => nodes(tree).find((n) => n.props.testID === id);
    byLabel("personEdit.firstName.label")!.props.onChangeText("Ahmad");
    await flush();
    assert.equal(match("person-same-name"), undefined, "Partial names are not duplicates");
    byLabel("personEdit.lastName.label")!.props.onChangeText("Karimi");
    await flush();
    assert.ok(match("person-same-name"));
    assert.ok(text(match("person-same-name")!).includes("+93700123456"));
    assert.equal(find("Button")!.props.disabled, false, "Namesakes are allowed");
    byLabel("personEdit.phone.label")!.props.onChangeText("۰۷۰۰۱۲۳۴۵۶");
    await flush();
    assert.ok(match("person-same-phone"));
    assert.equal(
      find("Button")!.props.disabled,
      true,
      "The saved number must open the existing customer",
    );
    find("Button")!.props.onPress();
    await flush();
    assert.equal(writes.length, 0, "A duplicate phone cannot be submitted");
    personRows()[0].props.onPress();
    assert.deepEqual(routes.pop(), { pathname: "/person/[id]", params: { id: "ahmad" } });
    byLabel("personEdit.phone.label")!.props.onChangeText("");
    byLabel("personEdit.lastName.label")!.props.onChangeText("");
    byLabel("personEdit.firstName.label")!.props.onChangeText("");
    await flush();
    assert.equal(match("person-same-name"), undefined);
    assert.equal(find("Button")!.props.label, "personAdd.new");
    byLabel("personEdit.firstName.label")!.props.onChangeText("Nadia");
    await flush();
    find("Button")!.props.onPress();
    await flush();
    assert.equal(writes.length, 1, "add-only mode still creates authorized people");
    deviceContacts.pop();
  }
  fixture(addOrFind, "owner");
  routeParams = { mode: "add", returnTo: "transfer" };
  await flush();
  byLabel("personEdit.firstName.label")!.props.onChangeText("Nadia");
  await flush();
  find("Button")!.props.onPress();
  await flush();
  assert.deepEqual(routes, ["back"], "Customer creation returns to the open transfer");
  fixture(addOrFind, "viewer");
  routeParams = { mode: "add" };
  await flush();
  assert.equal(
    find("Header")!.props.title,
    "personFind.title",
    "direct add link remains read-only for viewer",
  );
  assert.equal(find("Button"), undefined);
  assert.equal(contactsReads, 0);
  assert.equal(personRows().length, 2);

  // A single viewport lets a short keyboard-open screen scroll the entire
  // form, note toggle and Add button instead of shrinking the form between
  // a fixed action dock and a second contacts scroller. Native geometry is
  // still subject to phone checks; these assertions catch competing scroll owners.
  for (const nextPlatform of ["android", "ios"])
    for (const nextRtl of [false, true])
      for (const mode of [undefined, "add"] as const) {
        fixture(addOrFind, "owner", nextRtl, nextPlatform);
        routeParams = { mode };
        screenWidth = 320;
        screenFontScale = 1.8;
        await flush();
        const scroll = nodes(tree).find((node) => node.props.testID === "person-add-scroll")!;
        assert.ok(scroll, "the add form has one bounded scrolling viewport");
        assert.equal(scroll.type, "ScrollView");
        assert.equal(flattenStyle(scroll.props.style).flex, 1);
        assert.equal(nodes(tree).filter((node) => node.type === "ScrollView").length, 1);
        assert.equal(scroll.props.keyboardShouldPersistTaps, "handled");
        const form = nodes(scroll).find((node) => node.props.testID === "person-add-form")!;
        const actions = nodes(scroll).find((node) => node.props.testID === "person-add-actions")!;
        const contacts = nodes(scroll).find((node) => node.props.testID === "person-contact-list")!;
        const noteToggle = nodes(form).find((node) => node.props.testID === "person-note-toggle")!;
        assert.ok(form && actions && noteToggle);
        assert.equal(!!contacts, mode !== "add");
        assert.equal(form.type, "View");
        for (const section of [form, actions]) {
          const style = flattenStyle(section.props.style);
          assert.equal(style.height, undefined);
          assert.equal(style.maxHeight, undefined);
          assert.notEqual(style.overflow, "hidden");
        }
        assert.ok(nodes(scroll).indexOf(form) < nodes(scroll).indexOf(actions));
        if (contacts) assert.ok(nodes(scroll).indexOf(actions) < nodes(scroll).indexOf(contacts));
        assert.ok(nodes(form).includes(noteToggle), "the note toggle scrolls with the name fields");
        const noteLabel = nodes(noteToggle).find((node) => node.type === "Text")!;
        assert.equal(flattenStyle(noteLabel.props.style).flex, 1);
        assert.equal(noteLabel.props.numberOfLines, undefined, "long note labels can wrap");
        const labels = [
          "personEdit.firstName.label",
          "personEdit.lastName.label",
          "personEdit.phone.label",
        ];
        const inputs = labels.map((label) => ({
          label,
          ref: byLabel(label)!.props.ref,
          path: nodePath(tree, byLabel(label)!),
        }));
        inputs[0].ref.current.focus();
        keyboardEvent(nextPlatform === "ios" ? "keyboardWillShow" : "keyboardDidShow");
        for (const [index, value] of ["Zarif", "Draft", "788111111"].entries())
          byLabel(labels[index])!.props.onChangeText(value);
        await flush();
        nodes(tree)
          .find((node) => node.props.testID === "person-note-toggle")!
          .props.onPress();
        await flush();
        const noteInput = byLabel("customerNote.label")!;
        const expandedScroll = nodes(tree).find(
          (node) => node.props.testID === "person-add-scroll",
        )!;
        assert.ok(
          nodes(expandedScroll).includes(noteInput),
          "the note editor uses the same viewport",
        );
        assert.equal(nodes(tree).filter((node) => node.type === "ScrollView").length, 1);
        assert.equal(
          nodes(tree).find((node) => node.props.testID === "person-contact-list"),
          undefined,
          "editing a note keeps the contacts shortcuts out of that draft",
        );
        assert.ok(noteInput);
        noteInput.props.onChangeText("Remember Friday\nKeep this draft");
        await flush();
        nodes(tree)
          .find((node) => node.props.testID === "person-note-toggle")!
          .props.onPress();
        await flush();
        nodes(tree)
          .find((node) => node.props.testID === "person-note-toggle")!
          .props.onPress();
        await flush();
        assert.equal(
          byLabel("customerNote.label")!.props.value,
          "Remember Friday\nKeep this draft",
        );
        for (const [index, input] of inputs.entries()) {
          const current = byLabel(input.label)!;
          assert.equal(current.props.ref, input.ref);
          assert.equal(
            nodePath(tree, current),
            input.path,
            "filtering and notes retain input hosts",
          );
          assert.equal(current.props.value, ["Zarif", "Draft", "788111111"][index]);
        }
        assert.equal(searchInputFocused, true, "expanding the note does not remount a name field");
        assert.equal(writes.length, 0, "layout changes and draft edits do not create a customer");
      }
  fixture(home, "viewer");
  vaultId = "archived-kaata";
  const replacementPerson = { ...people[0], id: "replacement", name: "Replacement" };
  peopleByVault.set("archived-kaata", people);
  peopleByVault.set("surviving-kaata", [replacementPerson]);
  activeVaultsOverride = [{ id: "surviving-kaata", name: "Second", currency: "AFN" }];
  await flush();
  assert.equal(vaultId, "surviving-kaata");
  assert.equal(
    homeReadScopes.at(-1),
    "surviving-kaata",
    "archive fallback reloads the replacement kaata's complete list",
  );
  const renderedPeople = nodes(tree).flatMap((node) =>
    Array.isArray(node.props.people) ? node.props.people : [],
  );
  assert.ok(renderedPeople.some((person) => person.id === "replacement"));
  assert.ok(
    renderedPeople.every((person) => person.id === "replacement"),
    "old kaata customers cannot remain beneath the replacement header",
  );
  assert.equal(find("ActivityIndicator"), undefined, "fallback load reaches a stable, usable home");

  fixture(home, "viewer");
  activeVaultsOverride = [];
  await flush();
  assert.equal(vaultId, null, "archiving the final kaata clears the active cache");
  assert.equal(sponsorContext, null, "Ad requests stop when the last book is archived");
  assert.equal(byLabel("customers.search"), undefined);
  assert.equal(find("ActivityIndicator"), undefined);

  fixture(home, "viewer");
  vaultId = null;
  await flush();
  assert.equal(sponsorContext, null, "No ad checks before the user has a book");
  assert.equal(
    byLabel("customers.search"),
    undefined,
    "no search destination without an active kaata",
  );

  for (const nextPlatform of ["android", "ios"])
    for (const nextRtl of [false, true]) {
      fixture(addOrFind, "viewer", nextRtl, nextPlatform);
      await flush();
      assert.equal(find("Header")?.props.title, "personFind.title");
      const input = byLabel("personFind.placeholder")!;
      assert.ok(input);
      assert.ok(
        !nodes(find("ScrollView")).includes(input),
        "read-only search stays available above the scrolling results",
      );
      assert.equal(
        nodes(tree).filter((node) => node.type === "TextInput").length,
        1,
        "viewers get one search field",
      );
      assert.equal(find("Button"), undefined, "viewers have no Add action");
      assert.equal(find("CountryPicker"), undefined);
      assert.equal(contactsReads, 0, "read-only lookup does not read the phone book");
      assert.equal(permissionRequests, 0);
      assert.equal(personRows().length, 2, "zero-tally people remain findable");
      assert.equal(
        find("Keyboard")?.props.behavior,
        nextPlatform === "android" ? "height" : "padding",
      );
      assert.equal(flattenStyle(input.props.style).textAlign, nextRtl ? "right" : "left");
      input.props.onChangeText("احمدی");
      await flush();
      assert.equal(personRows().length, 1);
      assert.ok(text(personRows()[0]).includes("فاطمه احمدی"));
      byLabel("personFind.placeholder")!.props.onChangeText("۷۰۰۱۲۳۴۵۶");
      await flush();
      assert.equal(personRows().length, 1, "Persian-digit phone search finds an existing person");
      personRows()[0].props.onPress();
      assert.deepEqual(routes.at(-1), { pathname: "/person/[id]", params: { id: "ahmad" } });
      assert.equal(writes.length, 0);
      byLabel("personFind.placeholder")!.props.onSubmitEditing();
      assert.equal(writes.length, 0, "keyboard Search never submits a create");
    }

  fixture(addOrFind, "clerk");
  await flush();
  assert.equal(find("Header")?.props.title, "personAdd.title");
  assert.ok(find("Button"), "append-only clerks retain creation");
  assert.equal(contactsReads, 1, "writable flow still loads phone contacts silently");
  byLabel("personEdit.firstName.label")!.props.onChangeText("Nadia");
  await flush();
  const staleAdd = find("Button")!.props.onPress;
  const staleAccess = byLabel("personAdd.contacts.allow")!.props.onPress;
  const listenersWithContacts = appListeners.size;
  applyRole("viewer");
  await flush();
  staleAdd();
  staleAccess();
  await flush();
  assert.equal(writes.length, 0, "stale writable controls cannot create after a role downgrade");
  assert.equal(permissionRequests, 0, "stale contacts button cannot prompt after a downgrade");
  assert.equal(
    appListeners.size,
    listenersWithContacts - 1,
    "disabled contacts hook removes its resume listener",
  );
  assert.equal(find("Button"), undefined);
  assert.equal(focusEpoch, 0, "the synced downgrade does not depend on navigation focus");
  await runTimers();
  assert.equal(find("Button"), undefined, "committed role re-read preserves viewer gates");

  fixture(addOrFind, "owner");
  await flush();
  byLabel("personEdit.firstName.label")!.props.onChangeText("Nadia");
  await flush();
  let finishGuard!: (value: { state: string }) => void;
  delayedGuard = new Promise((resolve) => {
    finishGuard = resolve;
  });
  find("Button")!.props.onPress();
  await flush();
  applyRole("viewer");
  await flush();
  finishGuard({ state: "active" });
  await flush();
  assert.equal(writes.length, 0, "downgrade during an awaited archive check prevents creation");
  assert.equal(find("Header")?.props.title, "personFind.title");

  fixture(addOrFind, "owner");
  await flush();
  const staleOwnerAdd = find("Button")!.props.onPress;
  const ownerReads = contactsReads;
  let resolveNextVault!: () => void;
  delayedRole = new Promise((resolve) => {
    resolveNextVault = resolve;
  });
  vaultId = "view-only-kaata";
  role = "viewer";
  ledgerEvents.emitLedgerApplied(vaultId, "remote");
  await runTimers();
  await flush();
  assert.equal(
    find("Header")?.props.title,
    "personFind.title",
    "previous vault's owner role cannot authorize the next vault while its role is loading",
  );
  assert.equal(find("Button"), undefined);
  staleOwnerAdd();
  await flush();
  assert.equal(writes.length, 0);
  assert.equal(
    contactsReads,
    ownerReads,
    "vault switch does not fetch phone contacts with stale owner caps",
  );
  resolveNextVault();
  await flush();
  assert.equal(find("Button"), undefined);

  fixture(addOrFind, "owner");
  let finishOldOwner!: () => void;
  delayedRole = new Promise((resolve) => {
    finishOldOwner = resolve;
  });
  await flush();
  assert.equal(find("Button"), undefined);
  delayedRole = null;
  applyRole("viewer");
  await flush();
  assert.equal(find("Header")?.props.title, "personFind.title");
  finishOldOwner();
  await flush();
  assert.equal(find("Button"), undefined, "late owner query cannot overwrite a newer downgrade");
  assert.equal(contactsReads, 0);

  fixture(addOrFind, "owner");
  await flush();
  const readsBeforeBackground = contactsReads;
  const backgroundAdd = find("Button")!.props.onPress;
  const backgroundAccess = byLabel("personAdd.contacts.allow")!.props.onPress;
  changeAppState("background");
  applyRole("viewer");
  await flush();
  assert.equal(
    find("Button"),
    undefined,
    "background invalidation immediately clears resolved write caps",
  );
  changeAppState("active");
  await flush();
  await runTimers();
  backgroundAdd();
  backgroundAccess();
  await flush();
  assert.equal(find("Header")?.props.title, "personFind.title");
  assert.equal(
    contactsReads,
    readsBeforeBackground,
    "resuming a downgraded kaata never reads the phone book",
  );
  assert.equal(permissionRequests, 0);
  assert.equal(writes.length, 0);
  assert.equal(focusEpoch, 0);

  fixture(addOrFind, "owner");
  await flush();
  const readsBeforeTally = contactsReads;
  byLabel("personEdit.firstName.label")!.props.onChangeText("Nadia");
  await flush();
  let finishTallyRoleRead!: () => void;
  delayedRole = new Promise((resolve) => {
    finishTallyRoleRead = resolve;
  });
  ledgerEvents.emitLedgerApplied(vaultId, "remote");
  await runTimers();
  assert.equal(
    find("Header")?.props.title,
    "personAdd.title",
    "ordinary tally refresh does not switch Add to Find",
  );
  assert.equal(byLabel("personEdit.firstName.label")?.props.value, "Nadia");
  assert.ok(find("Button"));
  assert.equal(
    contactsReads,
    readsBeforeTally,
    "ordinary tally refresh leaves the contacts hook enabled",
  );
  finishTallyRoleRead();
  await flush();
  assert.equal(find("Header")?.props.title, "personAdd.title");

  fixture(addOrFind, "viewer");
  await flush();
  const nadia = { ...people[0], id: "nadia", name: "Nadia", last_entry_at: null };
  peopleByVault.set("kaata", [...people, nadia]);
  ledgerEvents.emitLedgerApplied("kaata", "remote");
  await runTimers();
  assert.equal(
    personRows().length,
    3,
    "a person added by another member appears without navigation",
  );
  const zarif = { ...people[0], id: "zarif", name: "Zarif" };
  changeAppState("background");
  peopleByVault.set("kaata", [...people, nadia, zarif]);
  ledgerEvents.emitLedgerApplied("kaata", "remote");
  await flush();
  assert.equal(personRows().length, 3, "background applies wait for the visible list to resume");
  changeAppState("active");
  await flush();
  await runTimers();
  assert.equal(
    personRows().length,
    4,
    "foreground catches up while navigation focus stays unchanged",
  );
  assert.equal(focusEpoch, 0);

  fixture(addOrFind, "viewer");
  await flush();
  const oldPersonTap = personRows()[0].props.onPress;
  let finishOldPeople!: () => void;
  delayedPeople = new Promise((resolve) => {
    finishOldPeople = resolve;
  });
  ledgerEvents.emitLedgerApplied("kaata", "remote");
  await runTimers();
  vaultId = "second-kaata";
  peopleByVault.set(vaultId, [nadia]);
  ledgerEvents.emitLedgerApplied(vaultId, "remote");
  await runTimers();
  assert.equal(
    personRows().length,
    0,
    "the old kaata's rows disappear while the next scoped read waits",
  );
  oldPersonTap();
  assert.equal(routes.length, 0, "a stale person tap cannot open another kaata's person");
  delayedPeople = null;
  ledgerEvents.emitLedgerApplied(vaultId, "remote");
  await runTimers();
  assert.equal(personRows().length, 1);
  assert.ok(text(personRows()[0]).includes("Nadia"));
  finishOldPeople();
  await flush();
  assert.equal(
    personRows().length,
    1,
    "old-vault and superseded list reads cannot replace current rows",
  );
  assert.ok(text(personRows()[0]).includes("Nadia"));
  assert.equal(contactsReads, 0);

  fixture(addOrFind, "viewer");
  let finishUnmountedRole!: () => void;
  let finishUnmountedPeople!: () => void;
  delayedRole = new Promise((resolve) => {
    finishUnmountedRole = resolve;
  });
  delayedPeople = new Promise((resolve) => {
    finishUnmountedPeople = resolve;
  });
  await flush();
  ledgerEvents.emitLedgerApplied(vaultId, "remote");
  await runTimers();
  unmount();
  dirty = false;
  finishUnmountedRole();
  finishUnmountedPeople();
  for (let tick = 0; tick < 30; tick++) await Promise.resolve();
  assert.equal(dirty, false, "pending role/list reads do not set state after unmount");
  assert.equal(appListeners.size, 0);
  assert.equal(timers.size, 0);

  fixture(addOrFind, "owner");
  roleReadFails = true;
  await flush();
  assert.equal(find("Button"), undefined, "failed role lookup remains search-only");
  assert.equal(contactsReads, 0);
  roleReadFails = false;
  focusEpoch++;
  dirty = true;
  await flush();
  assert.ok(find("Button"), "a successful focus refresh recovers the writable role");
  assert.equal(contactsReads, 1);

  // Sign-out keeps app_meta.account_id (only the next sign-in overwrites it)
  // and clears the in-memory account. Home must scope itself to the in-memory
  // value: comparing the two hid the add button and blocked row taps until a
  // relaunch (35/55).
  const openFirstRow = () => {
    const page = nodes(tree).find(
      (node) =>
        typeof node.type === "function" &&
        (node.type as Function).name === "HomePage" &&
        node.props.people.length > 0,
    )!;
    page.props.onPersonPress(page.props.people[0]);
  };
  fixture(home, "owner");
  persistedAccountId = "acc-1";
  await flush();
  const guestAds = { installId: "install", accountId: null, vaultId: "kaata" };
  assert.deepEqual(sponsorContext, guestAds, "A signed-out phone asks for ads as a guest");
  await goTo("search");
  assert.ok(newCustomer(), "A signed-out owner can add customers");
  await goTo("home");
  openFirstRow();
  assert.deepEqual(
    routes.at(-1),
    { pathname: "/person/[id]", params: { id: "ahmad" } },
    "a signed-out owner can open a customer",
  );
  fixture(home, "owner");
  persistedAccountId = cachedAccountId = "acc-1";
  await flush();
  assert.deepEqual(
    sponsorContext,
    { installId: "install", accountId: "acc-1", vaultId: "kaata" },
    "A signed-in session uses its own account",
  );
  await goTo("search");
  assert.ok(newCustomer(), "A signed-in owner can add customers");
  cachedAccountId = null; // signOut() or a 401 clears the cache in place
  for (const listener of [...identityListeners]) listener();
  await flush();
  await goTo("search");
  assert.ok(newCustomer(), "Adding customers survives sign-out");
  await goTo("home");
  assert.deepEqual(sponsorContext, guestAds, "An in-session sign-out also turns to guest ads");
  routes.length = 0;
  openFirstRow();
  assert.deepEqual(
    routes.at(-1),
    { pathname: "/person/[id]", params: { id: "ahmad" } },
    "rows still open after an in-session sign-out",
  );

  fixture(addOrFind, "owner");
  await flush();
  byLabel("personEdit.firstName.label")!.props.onChangeText("Nadia");
  await flush();
  find("Button")!.props.onPress();
  await flush();
  assert.equal(writes.length, 1, "authorized writable flow still creates");
  assert.deepEqual(routes.at(-1), { pathname: "/person/[id]", params: { id: "created" } });

  fixture(addOrFind, "owner");
  await flush();
  byLabel("personEdit.firstName.label")!.props.onChangeText("Nadia");
  nodes(tree)
    .find((node) => node.props.testID === "person-note-toggle")!
    .props.onPress();
  await flush();
  byLabel("customerNote.label")!.props.onChangeText("  Call after Friday\nAsk for her son  ");
  await flush();
  find("Button")!.props.onPress();
  await flush();
  assert.equal(writes[0][4].note, "Call after Friday\nAsk for her son");

  fixture(addOrFind, "clerk");
  await flush();
  assert.equal(
    nodes(tree).find((node) => node.props.testID === "person-note-toggle"),
    undefined,
  );
  byLabel("personEdit.firstName.label")!.props.onChangeText("Clerk's customer");
  await flush();
  find("Button")!.props.onPress();
  await flush();
  assert.equal(writes[0].length, 4, "Clerks retain customer creation without authoring notes");

  // A malformed national number must keep its known native country even if
  // the form's current default would make those digits usable elsewhere.
  deviceContacts.push({
    id: "native-country-short",
    name: "Short AF",
    firstName: "Short",
    lastName: "AF",
    phone: "1234",
    countryCode: "AF",
  } as (typeof deviceContacts)[number]);
  fixture(addOrFind, "owner");
  await flush();
  nodes(tree)
    .find((node) => node.props.testID === "person-note-toggle")!
    .props.onPress();
  await flush();
  byLabel("customerNote.label")!.props.onChangeText("Unrelated manual customer's note");
  await flush();
  assert.equal(
    nodes(tree).find((node) => node.type === "Pressable" && text(node).includes("Short AF")),
    undefined,
    "Writing a customer note dedicates the form space to that draft",
  );
  nodes(tree)
    .find((node) => node.props.testID === "person-note-toggle")!
    .props.onPress();
  await flush();
  find("CountryPicker")!.props.onSelect("AC");
  await flush();
  const shortNativeRow = nodes(tree).find(
    (node) => node.type === "Pressable" && text(node).includes("Short AF"),
  );
  assert(shortNativeRow);
  shortNativeRow.props.onPress();
  await flush();
  assert.equal(writes[0][2], "1234", "native phone text reaches validation unchanged");
  assert.equal(writes[0][3], "AF", "a native AF number is not silently reinterpreted as AC");
  assert.equal(writes[0].length, 4, "Phone-book shortcuts never inherit a different draft's note");
  deviceContacts.pop();

  // Directory discovery shares each existing scroll owner, follows local
  // matches, and opens a public profile; searching never changes a book.
  const remotePerson = { account_id: "remote-account", name: "Ahmad Saafi", username: "ahmad" };
  fixture(home, "owner");
  cachedAccountId = persistedAccountId = "account-a";
  directoryPeople = [remotePerson];
  directoryFriendPersonIds = new Set(["ahmad"]);
  await flush();
  const homeAhmad = () =>
    homeRenderedNodes().find(
      (node) => node.type === "PersonRow" && node.props.person.id === "ahmad",
    );
  assert.equal(homeAhmad()!.props.isFriend, undefined, "regular Home rows have no friend label");
  const expectLocalHome = () => {
    assert.equal(find("HomeFriendsSection"), undefined);
    assert.equal(find("PeopleSearchSection"), undefined);
    assert.equal(byLabel("peopleQr.title"), undefined);
  };
  expectLocalHome();
  await goTo("search");
  assert.ok(find("HomeFriendsSection"));
  assert.equal(byLabel("peopleQr.title")?.props.testID, "search-qr");
  const actionRow = homeRenderedNodes().find((node) => node.props.testID === "search-actions")!;
  assert.deepEqual(
    actionRow.props.children.map((node: Node) => node.props.testID),
    ["search-new-customer", "search-qr"],
  );
  homeInput().props.onChangeText("Ahmad");
  await flush();
  let remoteSection = find("PeopleSearchSection")!;
  assert.equal(remoteSection.props.search.visible, true);
  assert.equal(directoryQuery, "Ahmad");
  assert.equal(remoteSection.props.visiblePeople.length, 1);
  assert.equal(
    homeAhmad()?.props.isFriend,
    true,
    "the linked Home search row keeps the friend label",
  );
  let ordered = homeRenderedNodes();
  assert.ok(
    ordered.findIndex((node) => node.type === "PersonRow") <
      ordered.findIndex((node) => node.type === "PeopleSearchSection"),
    "Home keeps its own people above directory matches",
  );
  homeInput().props.onChangeText("@unmatched");
  await flush();
  remoteSection = find("PeopleSearchSection")!;
  assert.equal(remoteSection.props.visiblePeople.length, 0);
  assert.equal(
    remoteSection.props.search.visible,
    true,
    "directory remains available when local results are empty",
  );
  assert.equal(
    homeRenderedNodes().some((node) => node.type === "EmptyState"),
    false,
    "an empty local book does not push directory results below a large empty-state illustration",
  );
  remoteSection.props.onSelect(remotePerson);
  await flush();
  assert.deepEqual(routes.at(-1), {
    pathname: "/people/[accountId]",
    params: { accountId: remotePerson.account_id },
  });
  assert.equal(remoteSection.props.opensProfile, true);
  assert.equal(writes.length, 0, "selecting a directory result creates no financial contact");
  await goTo("home");
  expectLocalHome();
  const routeCount = routes.length;
  remoteSection.props.onSelect(remotePerson);
  assert.equal(routes.length, routeCount, "An old directory callback cannot navigate from Home");

  fixture(addOrFind, "owner");
  cachedAccountId = persistedAccountId = "account-a";
  directoryPeople = [remotePerson];
  directoryFriendPersonIds = new Set(["ahmad"]);
  deviceContacts.push({
    id: "another-ahmad",
    name: "Ahmad Phone",
    firstName: "Ahmad",
    lastName: "Phone",
    phone: "+93777111111",
  });
  await flush();
  assert.doesNotMatch(
    text(tree),
    /peopleSearch\.friend/,
    "the contact list shows no friend label before searching",
  );
  byLabel("personEdit.firstName.label")!.props.onChangeText("Ahmad");
  await flush();
  assert.match(
    text(tree),
    /peopleSearch\.friend/,
    "the linked Add contact result keeps the friend label",
  );
  ordered = nodes(tree);
  const localIndex = ordered.findIndex(
    (node) => node.type === "Text" && node.props.children === "Ahmad Karimi",
  );
  const remoteIndex = ordered.findIndex((node) => node.type === "PeopleSearchSection");
  const deviceIndex = ordered.findIndex(
    (node) => node.type === "Text" && node.props.children === "Ahmad Phone",
  );
  assert.ok(
    localIndex < deviceIndex && deviceIndex < remoteIndex,
    "Add contact puts saved and phone-book contacts before Kaata user matches",
  );
  remoteSection = find("PeopleSearchSection")!;
  assert.equal(remoteSection.props.search.visible, true);
  remoteSection.props.onSelect(remotePerson);
  await flush();
  assert.deepEqual(routes.at(-1), {
    pathname: "/people/[accountId]",
    params: { accountId: remotePerson.account_id },
  });
  assert.equal(writes.length, 0);
  applyRole("viewer");
  await runTimers();
  remoteSection.props.onSelect(remotePerson);
  await flush();
  assert.deepEqual(
    routes.at(-1),
    {
      pathname: "/people/[accountId]",
      params: { accountId: remotePerson.account_id },
    },
    "viewers may read a profile independently from financial permissions",
  );
  assert.equal(writes.length, 0, "viewing a profile after role downgrade cannot create a contact");
  deviceContacts.pop();
  unmount();
  console.log(
    "PASS: contact action-sheet entry into inline multi-select, exact selected debt/credit totals and pending shared balances, visible-result select-all, search/group retention and remote pruning, role/account/vault clearing, Done/cancel, guarded bulk removal and whole-batch retry; one mixed Home list with simultaneous independent totals, unique financial/neutral rows, direction labels, one scroll owner, filtered/scope/blur/unmount row guards; keyboard-aware Search footer and bottom tab navigation, compact inline groups/sort, query-only counts, unfiltered balance card inputs, direct keyboard-open navigation, native pull-to-refresh, combined collect/pay results, no balance tabs/swipe rail, EN/FA and 320px access, zero-tally/phone searches, multi-group/sort composition, scoped live/resume reloads, in-place role downgrades, late-read and unmount guards, no viewer phone-book reads/prompts or writes, stable writable tally refresh and authorized creation",
  );
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
