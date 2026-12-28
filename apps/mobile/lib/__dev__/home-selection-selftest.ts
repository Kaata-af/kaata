// Execute the home screen, its real list/filter logic, and selection arithmetic.
// Native presentation and the ordinary list refresh are controlled boundaries.
import assert from "node:assert/strict";
import {
  currencyBalances,
  personCurrencyRows,
  selectedPeopleByCurrency,
} from "../multi-currency-view";
import { colors } from "../colors";
import * as customerList from "../customer-list";
import * as search from "../search";
import * as digits from "../digits";
import * as money from "../money";
import {
  compileUI,
  deferred,
  flattenStyle,
  jsx,
  mockNotificationDropdown,
  nodes,
  settleUI,
  uiHooks,
  type UINode,
} from "./ui-fixture";
import { homeListMocks } from "./home-list-mocks";

const hooks = uiHooks();
let activeReact: any = hooks.react;
const react: any = Object.fromEntries(
  Object.keys(hooks.react).map((name) => [name, (...args: any[]) => activeReact[name](...args)]),
);
// This host fixture treats layout effects as its synchronous commit boundary.
react.useLayoutEffect = react.useEffect;
react.useSyncExternalStore = (
  subscribe: (notify: () => void) => () => void,
  getSnapshot: () => unknown,
) => {
  const [, update] = react.useState(0);
  react.useEffect(() => subscribe(() => update((value: number) => value + 1)), [subscribe]);
  return getSnapshot();
};
let vault: string | null = "vault-a";
let closedBook = false;
let account = "account-a";
let signedIn = true;
let cloudRequests = 0;
let nextRefresh: Promise<string | import("../sync/scheduler").RefreshResult> =
  Promise.resolve("updated");
let homeFocused = true;
let homeFocusEpoch = 0;
let searchOpen = false;
let controllerFocused = true;
let fixtureSearchPage = false;
let searchRemovalPrevented = false;
let appState = "active";
let backClock = 10_000;
const backHandlers = new Set<() => boolean>();
let selectedCurrency = "AFN";
let fixtureRTL = false;
let writeCaps: {
  resolved: boolean;
  canCreate: boolean;
  canAmend: boolean;
  role?: "editor" | "viewer";
  canAddPerson?: boolean;
} = { resolved: false, canCreate: true, canAmend: true };
let archiveGuardReads = 0;
let hapticImpacts = 0;
let enabledCurrencies = ["AFN"];
let reviewPromptOptions: {
  context: { installId: string; accountId: string | null; vaultId: string | null } | null;
  ready: boolean;
} | null = null;
let reviewInteractionCancels = 0;
const scopedCreditPolicies = new Map<string, Record<string, { limit: number }>>();
const currencyListeners = new Set<(code: string) => void>();
type KeyboardPayload = {
  duration: number;
  easing: string;
  endCoordinates: { height: number; screenY: number };
};
const keyboardListeners = new Map<string, Set<(payload: KeyboardPayload) => void>>();
const scheduledKeyboardLayouts: KeyboardPayload[] = [];
const changeCurrency = (code: string) => {
  selectedCurrency = code;
  for (const listener of currencyListeners) listener(code);
};
const emitKeyboard = (event: string) => {
  keyboardOpen = event.includes("Show");
  const payload = {
    duration: 280,
    easing: "keyboard",
    endCoordinates: { height: keyboardOpen ? 300 : 0, screenY: keyboardOpen ? 544 : 844 },
  };
  for (const listener of keyboardListeners.get(event) ?? []) listener(payload);
  return payload;
};
let reload: () => Promise<void> = async () => undefined;
const identityListeners = new Set<() => void>();
const people = [
  {
    id: "a",
    name: "Ahmad",
    balance: 100,
    selection_totals: { debtCount: 2, creditCount: 1, debtMinor: 15000, creditMinor: 5000 },
  },
  {
    id: "b",
    name: "Babar",
    balance: -40,
    selection_totals: { debtCount: 1, creditCount: 1, debtMinor: 1000, creditMinor: 5000 },
  },
  {
    id: "c",
    name: "Cyrus",
    balance: 30,
    selection_totals: { debtCount: 1, creditCount: 0, debtMinor: 3000, creditMinor: 0 },
  },
].map((person) => ({
  ...person,
  phone: null as string | null,
  is_settled: 0,
  last_entry_at: 1,
  last_entry_type: "debt",
  tab_pending: 0,
}));
type People = typeof people;
const storedPeople = people;
const peopleByCurrency = new Map<string, People>();
const listRequests: {
  vault: string | null;
  account: string;
  currency: string;
}[] = [];
const blockedListReads: ReturnType<typeof deferred<People>>[] = [];
const blockNextListRead = () => {
  const pending = deferred<People>();
  blockedListReads.push(pending);
  return pending;
};
const archived: { id: string; scope: { vaultId: string; accountId: string } }[] = [];
let archivePending: ReturnType<typeof deferred<void>> | null = null;
let keyboardDismissals = 0;
let keyboardOpen = false;
let nativeSearchFocused = false;
let nativeSearchBlurCalls = 0;
let searchMatchRuns = 0;
let searchSortRuns = 0;
const scrollToCalls: { ref: any; y: number; animated: boolean }[] = [];
let filterMeasurements = 0;
let deferFilterMeasurement = false;
const pendingFilterMeasurements: (() => void)[] = [];
const homeJsx: typeof jsx = (type, props, key?: string | number) => {
  if (type === "ScrollView" && props.ref && !props.ref.current)
    props.ref.current = {
      scrollTo: (options: { y: number; animated: boolean }) =>
        scrollToCalls.push({ ref: props.ref, ...options }),
    };
  if (props.ref && !props.ref.current && type === "View")
    props.ref.current = {
      measureInWindow: (callback: any) => {
        filterMeasurements++;
        const finish = () => callback(0, 0, 390, 600);
        if (deferFilterMeasurement) pendingFilterMeasurements.push(finish);
        else finish();
      },
    };
  if (props.ref && !props.ref.current && type === "Pressable")
    props.ref.current = {
      measureInWindow: (callback: any) => {
        filterMeasurements++;
        callback(260, 66, 44, 44);
      },
    };
  if (props.ref && !props.ref.current && type === "TextInput")
    props.ref.current = {
      focus: () => {
        nativeSearchFocused = true;
      },
      isFocused: () => nativeSearchFocused,
      blur: () => {
        nativeSearchFocused = false;
        nativeSearchBlurCalls++;
        keyboardOpen = false;
      },
    };
  return Object.assign(jsx(type, props), { key });
};
const noop = () => undefined;
let unsent: number | null = 0;
const asyncNoop = async () => undefined;
let meshImports = 0;
let meshSnapshots = 0,
  meshSubscriptions = 0,
  meshRemovals = 0,
  meshSnapshotPeers = 3;
let meshImportPending: ReturnType<typeof deferred<any>> | null = null;
const meshListeners = new Set<(status: { activePeers: number }) => void>();
const meshCallbacks: ((status: { activePeers: number }) => void)[] = [];
const toasts: { message: string; kind: string }[] = [];
const toast = {
  push: (message: string, kind: string) => toasts.push({ message, kind }),
};
const navigations: unknown[] = [];
const personDrafts: unknown[] = [];
let hasGold = true;
let sponsorMembership: boolean;
let sponsorValidated = true;
const confirmSponsor = async () => "confirmed" as const;
let sponsorContext: Parameters<typeof import("../sponsor-placement").useSponsorPlacement>[1];
let goldAccountOverride: string | undefined;
let goldRefreshes = 0;
let transactionAccess: boolean | null = true;
let directoryEnabled = false;
const customerSearchPushes: string[] = [];
const router = {
  push: (target: unknown) => {
    if (target === "/customer-search") {
      customerSearchPushes.push(target);
      searchOpen = true;
    } else navigations.push(target);
  },
  canGoBack: () => searchOpen,
  back: () => {
    if (!searchRemovalPrevented) searchOpen = false;
  },
  replace: noop,
};
const metadata = new Map<string, string>();
let extraCurrencyBalances: { currency: string; collect: number; pay: number; pending: boolean }[] =
  [];
const native = {
  ActivityIndicator: "ActivityIndicator",
  View: "View",
  Text: "Text",
  TextInput: "TextInput",
  ScrollView: "ScrollView",
  Pressable: "Pressable",
  Image: "Image",
  RefreshControl: "RefreshControl",
  KeyboardAvoidingView: "KeyboardAvoidingView",
  StyleSheet: { create: (styles: any) => styles, hairlineWidth: 1, absoluteFill: {} },
  AppState: {
    get currentState() {
      return appState;
    },
    addEventListener: () => ({ remove: noop }),
  },
  BackHandler: {
    addEventListener: (_event: string, callback: () => boolean) => {
      backHandlers.add(callback);
      return { remove: () => backHandlers.delete(callback) };
    },
  },
  Keyboard: {
    dismiss: () => {
      keyboardDismissals++;
      keyboardOpen = false;
    },
    isVisible: () => keyboardOpen,
    scheduleLayoutAnimation: (event: KeyboardPayload) => scheduledKeyboardLayouts.push(event),
    addListener: (event: string, callback: (payload: KeyboardPayload) => void) => {
      const listeners = keyboardListeners.get(event) ?? new Set();
      listeners.add(callback);
      keyboardListeners.set(event, listeners);
      return { remove: () => listeners.delete(callback) };
    },
  },
  Linking: {},
  Platform: { OS: "ios" },
  useWindowDimensions: () => ({ width: 390, height: 844 }),
  Animated: { View: "AnimatedView" },
};
const contactQueries = compileUI("../contacts-merge", {
  "./phone-match": require("../phone-match"),
  "./digits": digits,
  "./search": search,
});
const selectionSummary = compileUI("../selection-summary", {
  "./money": money,
  "./currency-totals": require("../currency-totals"),
  "./db-tx": {
    getDb: () => assert.fail("Selection must use the displayed list, without a database read"),
  },
});
let sponsorPlacement: ReturnType<
  typeof import("../sponsor-placement").useSponsorPlacement
>["placement"] = null;
const mocks: Record<string, any> = {
  react,
  "react/jsx-runtime": { jsx: homeJsx, jsxs: homeJsx, Fragment: "Fragment" },
  "react-native": native,
  "../lib/background-cycle": compileUI("../background-cycle", { "react-native": native }),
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
    Redirect: "Redirect",
    Stack: { Screen: "StackScreen" },
    useRouter: () => router,
    useIsFocused: () => controllerFocused,
    usePreventRemove: (prevent: boolean) => {
      if (fixtureSearchPage) searchRemovalPrevented = prevent;
      return noop;
    },
    useLocalSearchParams: () => ({}),
    useFocusEffect: (work: () => any) => {
      const focused = controllerFocused;
      react.useEffect(() => (focused ? work() : undefined), [work, focused, homeFocusEpoch]);
    },
  },
  "../lib/use-search-focus-effect": {
    useSearchFocusEffect: (work: () => any) => react.useEffect(work, [work]),
  },
  "expo-haptics": {
    selectionAsync: asyncNoop,
    impactAsync: async () => {
      hapticImpacts++;
    },
    ImpactFeedbackStyle: { Soft: "soft" },
  },
  "@expo/vector-icons": { Ionicons: "Icon" },
  "expo-blur": { BlurTargetView: "BlurTargetView" },
  "react-native-safe-area-context": {
    SafeAreaView: "SafeAreaView",
    useSafeAreaInsets: () => ({ bottom: dockInset, top: 0, left: 0, right: 0 }),
  },
  "../lib/selection-summary": selectionSummary,
  "../lib/multi-currency-view": { currencyBalances, personCurrencyRows, selectedPeopleByCurrency },
  "../lib/tabs/link-status": require("../tabs/link-status"),
  "../lib/tabs/use-invitation-time": { useInvitationTime: () => Date.now() },
  "../components/ProfileSettingsSheet": { ProfileSettingsSheet: "ProfileSettingsSheet" },
  "../components/HomeTabBar": {
    HomeTabBar: "HomeTabBar",
    useHomeTabMotion: () => ({ dockScroll: { onScroll: () => {} } }),
    HomeNotificationButton: "HomeNotificationButton",
    homeTabClearance: (inset: number) => 60 + Math.max(14, inset),
    homeTabCopy: {
      en: {
        home: "Home",
        search: "Search",
        transactions: "Daybook",
        hawala: "Hawala",
        inventory: "Inventory",
        notifications: "Notifications",
        dashboard: "Dashboard",
        profile: "Profile",
      },
    },
  },
  "../lib/person-draft": {
    preparePersonDraft: (value: unknown) => {
      if (!value || (typeof value === "string" && !value.trim())) return;
      personDrafts.push(value);
      return "draft-" + personDrafts.length;
    },
  },
  "../components/DeviceContactResults": { DeviceContactResults: "DeviceContactResults" },
  "../components/inventory/InventoryHome": { InventoryHome: "InventoryHome" },
  "../components/BooksPage": { BooksPage: "BooksPage", HawalaTab: "HawalaTab" },
  "../lib/kaata-use": require("../kaata-use"),
  "../components/NewBillButton": {
    FloatingAddButton: "FloatingAddButton",
    FLOATING_ADD_CLEARANCE: 64,
  },
  "../components/NotificationInbox": {
    FullNotificationInbox: "FullInbox",
    useNotificationInbox: () => ({ count: 3 }),
  },
  "../components/NotificationDropdown": mockNotificationDropdown(react.useState),
  "./summary": { DashboardPage: "DashboardPage" },
  "../components/AllKaataResults": {
    AllKaataResults: "AllKaataResults",
    SearchScope: "SearchScope",
  },
  "../components/Toast": {
    useToast: () => toast,
    ToastHost: "ToastHost",
  },
  "../components/SearchKeyboardMotion": {
    SearchKeyboardFrame: "SearchKeyboardFrame",
    SearchKeyboardFooter: "SearchKeyboardFooter",
  },
  "../lib/app-meta-context": { useAppMeta: () => ({ forceUpdate: false }) },
  "../lib/sponsor-placement": {
    useSponsorPlacement: (_locale: string, context: typeof sponsorContext, membership: boolean) => {
      sponsorContext = context;
      sponsorMembership = membership;
      return {
        placement: context ? sponsorPlacement : null,
        validated: sponsorValidated,
        cut: membership,
        confirm: confirmSponsor,
      };
    },
  },
  "../lib/use-store-review-prompt": {
    useStoreReviewPrompt: (options: NonNullable<typeof reviewPromptOptions>) => {
      reviewPromptOptions = options;
      return () => reviewInteractionCancels++;
    },
  },
  "../lib/colors": { colors },
  "../lib/contacts-merge": contactQueries,
  "../lib/phone": compileUI("../phone", {
    "./db": {},
    "./digits": digits,
    "./phone-countries": require("../phone-countries"),
    "libphonenumber-js/core": require("libphonenumber-js/core"),
    "libphonenumber-js/metadata.min.json": require("libphonenumber-js/metadata.min.json"),
  }),
  "../lib/customer-reference": compileUI("../customer-reference", {
    "./direction": { ltrIsolate: String },
  }),
  "../lib/search": {
    ...search,
    searchCustomerMatches: (...args: Parameters<typeof search.searchCustomerMatches>) => {
      searchMatchRuns++;
      return search.searchCustomerMatches(...args);
    },
  },
  "../lib/currency": {
    applyVaultCurrency: asyncNoop,
    getEnabledCurrencies: async () => [...enabledCurrencies],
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
  "../lib/account-deletion-backup": {
    phoneOnlyWork: async () => {
      if (unsent === null) throw new Error("unavailable");
      return { count: unsent, names: [] };
    },
  },
  "../lib/auth": {
    getSessionUser: async (expected: string | null) =>
      signedIn && expected === account
        ? {
            id: account,
            name: "Self",
            email: account === "account-a" ? " MyEmailAddress@example.com " : "next@example.invalid",
            picture_url: "https://example.invalid/self.jpg",
          }
        : null,
    signOut: asyncNoop,
  },
  "../lib/db": {
    archivePerson: async (id: string, scope: { vaultId: string; accountId: string }) => {
      archived.push({ id, scope });
      await archivePending?.promise;
    },
    getActiveVaultArchivedAt: async () => null,
    getActiveVaultArchivedState: async () => {
      archiveGuardReads++;
      return { archived: false };
    },
    getAppMeta: async (key: string) => metadata.get(key) ?? null,
    getLocalSelf: async () => ({ id: "self", name: "Self", shop_name: vault }),
    listActiveVaults: async () => (vault ? [{ id: vault, name: vault, currency: "AFN" }] : []),
    listRestorableVaults: async () => [],
    listCurrencyBalanceSummaries: async () => [
      {
        currency: selectedCurrency,
        collect: money.sumAmounts(storedPeople.filter((p) => p.balance > 0).map((p) => p.balance)),
        pay: money.sumAmounts(storedPeople.filter((p) => p.balance < 0).map((p) => -p.balance)),
        pending: false,
      },
      ...extraCurrencyBalances,
    ],
    listAllPeopleForSearch: async (requestedVault: string | null, currency = selectedCurrency) => {
      listRequests.push({ vault: requestedVault, account, currency });
      return blockedListReads.shift()?.promise ?? peopleByCurrency.get(currency) ?? storedPeople;
    },
    setAppMeta: async (key: string, value: string) => {
      metadata.set(key, value);
    },
  },
  "../lib/db-tx": {
    getLimitedState: () => ({ books: [] }),
    isLimitedVault: () => closedBook,
    onLimitedAccessChanged: () => () => {},
    clearActiveVaultId: asyncNoop,
    getAccountIdSync: () => account,
    getSessionAccountIdSync: () => (signedIn ? account : null),
    getInstallIdSync: () => "install",
    getActiveVaultId: async () => vault,
    getActiveVaultIdSyncMaybe: () => vault,
    onAccountIdentityChanged: (listener: () => void) => {
      identityListeners.add(listener);
      return () => identityListeners.delete(listener);
    },
    setActiveVaultId: async (next: string) => {
      vault = next;
    },
  },
  "../lib/customer-groups": {
    readCustomerGroups: async () => ({
      groups: [{ id: "g", name: "Group" }],
      groupsByPerson: { c: ["g"] },
    }),
  },
  "../lib/customer-list": {
    ...customerList,
    selectSearchCustomers: (...args: Parameters<typeof customerList.selectSearchCustomers>) => {
      if (args.length >= 5) searchSortRuns++;
      return customerList.selectSearchCustomers(...args);
    },
  },
  "../lib/settled-customers": require("../settled-customers"),
  "../lib/credit-limits": {
    creditStatusForBalance: (policy: { limit: number } | null, balance: number) =>
      policy && balance > policy.limit ? "over" : "none",
    readCreditPoliciesForPeople: async (_vault: string, currency: string) =>
      scopedCreditPolicies.get(currency) ?? {},
    refreshCreditPolicies: asyncNoop,
  },
  "../lib/credit-policy-events": { onCreditPoliciesChanged: () => noop },
  "../lib/ledger-events": {
    useLedgerRefresh: (_vault: string, work: () => Promise<void>, enabled: boolean | "covered" = true) => {
      // Immediate refresh only. person-find exercises the real covered timer.
      reload = enabled === true ? work : async () => {};
    },
  },
  "../lib/sync": {
    syncActiveVaultNow: () => {
      cloudRequests++;
      return nextRefresh;
    },
  },
  "../lib/tabs/sync": { syncAllTabs: asyncNoop },
  "../lib/direction": {
    useIsRTL: () => fixtureRTL,
    bidiIsolate: (value: string) => value,
    rowDir: (rtl: boolean) => ({ flexDirection: rtl ? "row-reverse" : "row" }),
    textDir: () => ({}),
    trackingSafe: () => ({}),
  },
  "../lib/fonts": { fonts: {}, sansLineHeight: (_size: number, height: number) => height },
  "../lib/format": { formatAmount: String },
  "../lib/money": money,
  "../lib/i18n": {
    getLocale: () => "en",
    t: (key: string, params?: { count?: number }) =>
      key === "selection.contactsRemoved" ? `${params?.count} contacts removed` : key,
  },
  "../lib/tokens": { icon: {}, typography: {}, TOUCH_MIN: 44 },
  "../lib/transactions": { useTransactionAccess: () => transactionAccess },
  "../lib/transfer-copy": require("../transfer-copy"),
  "../lib/transfer-fill": require("../transfer-fill"),
  "../lib/pro": {
    usePro: () => ({
      account: signedIn ? (goldAccountOverride ?? account) : null,
      active: hasGold,
      ready: true,
      unavailable: false,
    }),
    hasGold: () => hasGold,
    refreshPro: async () => goldRefreshes++,
  },
  "../lib/pro-copy": { proCopy: () => ({ title: "Kaata Gold" }) },
  "../lib/profile-photo": require("../profile-photo"),
  "../lib/use-session-profile": {
    useSessionProfile: (id: string | null, cached: unknown) => (id ? cached : null),
  },
  "../lib/people-search": {
    usePeopleSearch: (_query: string, enabled: boolean) => {
      directoryEnabled = enabled;
      return {
        visible: false,
        people: [],
        existingPersonIds: {},
        loading: false,
        error: false,
        hasMore: false,
        retry: () => {},
      };
    },
  },
  "../lib/use-kaata-rights": { prepareKaataRights: () => null },
  "../lib/use-vault-role": {
    useActiveVaultWriteCaps: () => ({
      role: writeCaps.canCreate ? "editor" : "viewer",
      canAddPerson: writeCaps.canCreate,
      canEditPerson: writeCaps.canAmend,
      canManageGroups: writeCaps.canAmend,
      ...writeCaps,
    }),
  },
  "../lib/battery-exemption": {},
  "../lib/mesh": {
    onShopModeStatusChange: (listener: (status: { activePeers: number }) => void) => {
      meshSubscriptions++;
      meshListeners.add(listener);
      meshCallbacks.push(listener);
      return () => {
        meshRemovals++;
        meshListeners.delete(listener);
      };
    },
    getShopModeStatus: () => {
      meshSnapshots++;
      return { activePeers: meshSnapshotPeers };
    },
  },
  "../lib/trust/backfill": { ensureChainBackfill: asyncNoop },
  "../lib/vault-api": { retryPendingVaultMaterialize: asyncNoop },
};
for (const [file, exported] of [
  ["BottomSheet", "BottomSheet"],
  ["CustomerListSheet", "CustomerListOptions"],
  ["ConfirmDialog", "ConfirmDialog"],
  ["Button", "Button"],
  ["EmptyState", "EmptyState"],
  ["InitialAvatar", "InitialAvatar"],
  ["HomeBalanceSummary", "HomeBalanceSummary"],
  ["HomeBalanceFilterSwipe", "HomeBalanceFilterSwipe"],
  ["HomePersonalBackupOffer", "HomePersonalBackupOffer"],
  ["HomeFriendsSection", "HomeFriendsSection"],
  ["HomeFilterPopover", "HomeFilterPopover"],
  ["PersonRow", "PersonRow"],
  ["SelectionToolbar", "SelectionToolbar"],
  ["SettledAccountsSection", "SettledAccountsSection"],
  ["PeopleSearchSection", "PeopleSearchSection"],
  ["DiscoveredPersonDialog", "DiscoveredPersonDialog"],
  ["SponsorBanner", "SponsorBanner"],
  ["SponsorButton", "SponsorButton"],
  ["SponsorSlot", "SponsorSlot"],
  ["UpdateBanner", "UpdateBanner"],
  ["RialReview", "RialReview"],
  ["LostHawalas", "LostHawalas"],
  ["HomeSafetyLine", "HomeSafetyLine"],
  ["VaultPickerSheet", "VaultPickerSheet"],
])
  mocks[`../components/${file}`] = { [exported]: exported };
mocks["../components/SponsorBanner"].bannerShape = (slides: { aspect_ratio: number }[]) => ({
  ratio: slides[0].aspect_ratio,
  header: true,
});
mocks["../components/CustomerRows"] = compileUI("../../components/CustomerRows", {
  react,
  "react/jsx-runtime": mocks["react/jsx-runtime"],
  "react-native": native,
  "../lib/colors": { colors },
  "../lib/format": { formatRelative: (at: number, now: number) => `${now - at} ms ago` },
  "./PersonRow": { PersonRow: "PersonRow" },
});
const meshMock = mocks["../lib/mesh"];
Object.defineProperty(mocks, "../lib/mesh", {
  enumerable: true,
  get: () => {
    meshImports++;
    return meshImportPending?.promise ?? meshMock;
  },
});
mocks["../lib/hawala-queue"] = { UnsentHawalaError: class extends Error {} };
mocks["../lib/list-rest"] = require("../list-rest");
const list = homeListMocks({
  db: mocks["../lib/db"],
  dbTx: mocks["../lib/db-tx"],
  currency: mocks["../lib/currency"],
  direction: mocks["../lib/direction"],
  i18n: mocks["../lib/i18n"],
});
const { choices, emptied, unarchived, said } = list;
Object.assign(mocks, list.modules);
const Home = compileUI("../../app/index", mocks, {
  __DEV__: false,
  Date: { now: () => backClock },
}).default;

// Home-local list components are real; imported visual components remain opaque.
let pageHooks: { key: string | undefined; hooks: ReturnType<typeof uiHooks> } | undefined;
const customerRowHooks = new Map<string, ReturnType<typeof uiHooks>>();
function expand(value: any): any {
  if (Array.isArray(value)) return value.map(expand);
  if (!value?.props) return value;
  if (value.type === "KeptTab") {
    // The key that tells one page from another is on the frame around it.
    const page = value.props.active ? expand(value.props.children) : null;
    return page?.props ? { ...page, key: page.key ?? value.key } : page;
  }
  if (value.type === "HomeFilterPopover" && (!value.props.visible || !value.props.anchor))
    return null;
  if (value.type === "SettledAccountsSection") {
    if (value.props.count <= 0) return null;
    return {
      ...value,
      props: {
        ...value.props,
        children: value.props.expanded ? expand(value.props.children) : null,
      },
    };
  }
  if (typeof value.type === "function") {
    if (value.type.name === "CustomerRows") {
      const key = value.key ?? "active";
      if (!customerRowHooks.has(key)) customerRowHooks.set(key, uiHooks());
      const rowHooks = customerRowHooks.get(key)!;
      const previousReact = activeReact;
      let rows: UINode;
      try {
        activeReact = rowHooks.react;
        rows = rowHooks.render(() => value.type(value.props));
      } finally {
        activeReact = previousReact;
      }
      return expand(rows);
    }
    if (value.type.name === "HomePage") {
      // Model this page's actual keyed lifetime independently of Home's hooks.
      if (!pageHooks) pageHooks = { key: value.key, hooks: uiHooks() };
      const previousReact = activeReact;
      let page: UINode;
      try {
        activeReact = pageHooks.hooks.react;
        page = pageHooks.hooks.render(() => value.type(value.props));
      } finally {
        activeReact = previousReact;
      }
      return expand(page);
    }
    return expand(value.type(value.props));
  }
  return { ...value, props: { ...value.props, children: expand(value.props.children) } };
}
let tree: UINode;
let renderedPage: (UINode & { key?: string }) | undefined;
// A push leaves Home mounted, but Search owns its own state and Back listener.
let searchHooks: ReturnType<typeof uiHooks> | undefined;
const renderController = (controller: ReturnType<typeof uiHooks>, searchPage: boolean) => {
  const previousReact = activeReact;
  activeReact = controller.react;
  controllerFocused = homeFocused && searchPage === searchOpen;
  fixtureSearchPage = searchPage;
  try {
    return controller.render(() => Home({ searchPage }));
  } finally {
    activeReact = previousReact;
  }
};
const render = () => {
  if (searchOpen && !searchHooks) {
    renderController(hooks, false);
    searchHooks = uiHooks();
  } else if (!searchOpen && searchHooks) {
    searchHooks.unmount();
    searchHooks = undefined;
    searchRemovalPrevented = false;
  }
  const screen = renderController(searchHooks ?? hooks, searchOpen);
  const pages = nodes(screen).filter(
    (node) => typeof node.type === "function" && node.type.name === "HomePage",
  );
  assert.ok(pages.length <= 1, "Home mounts at most one customer page");
  renderedPage = pages[0];
  if (pageHooks && renderedPage?.key !== pageHooks.key) {
    pageHooks.hooks.unmount();
    pageHooks = undefined;
    for (const rows of customerRowHooks.values()) rows.unmount();
    customerRowHooks.clear();
  }
  return (tree = expand(screen));
};
const flush = async () => {
  await settleUI();
  render();
  await settleUI();
  render();
};
const homeNodes = () => nodes(tree);
const resultCounts = () =>
  homeNodes().filter(
    (node) =>
      node.type === "Text" &&
      ["customers.search.result", "customers.search.results"].includes(node.props.children),
  );
const filterCount = () =>
  homeNodes().find((node) => node.type === "Text" && node.props.testID === "customer-filter-count");
const filterCountHeader = () =>
  homeNodes().find(
    (node) =>
      node.type === "View" &&
      [node.props.children]
        .flat()
        .some((child) => child?.props?.testID === "customer-filter-count"),
  )!;
const bar = () => homeNodes().find((node) => node.type === "HomeTabBar");
let dockInset = 0;
const tabDock = () => homeNodes().find((node) => node.props.testID === "home-tab-dock")!;
const expectStationaryTabs = () => {
  const dock = tabDock();
  assert.equal(dock.type, "View", "The tab bar is outside the toast animation");
  const style = flattenStyle(dock.props.style) ?? {};
  assert.equal(style.transform, undefined);
  assert.equal(style.paddingBottom ?? 0, 0);
  assert.equal(style.marginBottom ?? 0, 0);
  assert.ok(nodes(dock).includes(bar()!));
  assert.ok(!nodes(dock).some((node) => node.type === "ToastHost"));
};
const findAndAdd = () =>
  homeNodes().find(
    (node) => node.type === "FloatingAddButton" && node.props.testID === "home-find-add",
  );
const bell = (page: UINode = tree) =>
  nodes(page).find((node) => node.type === "HomeNotificationButton");
const modeBack = () => homeNodes().find((node) => node.props.testID === "home-mode-back")!;
const searchGestureEnabled = () =>
  homeNodes().find((node) => node.type === "StackScreen")?.props.options.gestureEnabled;
const showTab = (
  name: "home" | "dashboard" | "inventory" | "hawala" | "transactions" | "profile",
) => {
  if (rawInput()) {
    assert.equal(bar(), undefined, "Search has no bottom tabs");
    modeBack().props.onPress();
    render();
    if (bar()?.props.active === name) return;
  }
  const nav = bar();
  assert.ok(nav, "The bottom bar is available to switch to " + name);
  nav.props.onSelect(name);
  render();
  assert.equal(bar()?.props.active, name);
  assert.equal(rawInput(), undefined);
};
const closeOptions = () => {
  homeNodes()
    .find((node) => node.type === "HomeFilterPopover")
    ?.props.onDismiss();
  render();
};
const rawInput = () =>
  homeNodes().find(
    (node) => node.type === "TextInput" && node.props.accessibilityLabel === "customers.search",
  );
const enterSearch = async () => {
  if (!rawInput()) {
    closeOptions();
    const action = findAndAdd();
    assert.ok(action, "The floating search action is available on Home");
    const before = customerSearchPushes.length;
    action.props.onPress();
    render();
    await flush();
    assert.deepEqual(customerSearchPushes.slice(before), ["/customer-search"]);
    assert.ok(rawInput(), "The floating action pushes customer search");
    assert.equal(bar(), undefined, "Search opens without bottom tabs");
    assert.equal(tabDock(), undefined, "Search reserves no space for a tab dock");
  }
};
const input = () => {
  const field = rawInput();
  assert.ok(field, "The test must enter the Search route before interacting with its field");
  return field;
};
const addCustomer = () =>
  homeNodes().find(
    (node) => node.type === "Pressable" && node.props.testID === "search-new-customer",
  )?.props.onPress;
const deviceContacts = () => homeNodes().find((node) => node.type === "DeviceContactResults");
const friend = { account_id: "friend-account", name: "My Friend" };
const friendsSection = () => homeNodes().find((node) => node.type === "HomeFriendsSection");
const expectNoHomeDiscovery = () => {
  assert.equal(bar()!.props.active, "home");
  assert.equal(directoryEnabled, false, "Home never requests directory results");
  assert.equal(friendsSection(), undefined, "Home never mounts the Friends feed");
  assert.equal(
    homeNodes().some(
      (node) =>
        node.type === "PeopleSearchSection" ||
        node.props.accessibilityLabel === "peopleQr.title" ||
        node.props.testID === "search-qr",
    ),
    false,
    "Home has no directory or QR shortcut",
  );
};
const qrAction = () => {
  assert.ok(rawInput(), "QR belongs to Search");
  const section = friendsSection()!;
  const buttons = homeNodes().filter((node) => node.props.accessibilityLabel === "peopleQr.title");
  const header = homeNodes().find((node) => node.props.testID === "kaata-page-header")!;
  const actions = homeNodes().find((node) => node.props.testID === "search-actions")!;
  assert.equal(buttons.length, 1, "Search has one QR action");
  assert.equal(buttons[0].props.testID, "search-qr");
  assert.equal(buttons[0].props.accessibilityRole, "button");
  assert.ok(!nodes(header).includes(buttons[0]), "The QR action leaves space for the Search title");
  assert.equal(actions.props.children.filter(Boolean).at(-1), buttons[0]);
  assert.equal(flattenStyle(actions.props.style).flexDirection, fixtureRTL ? "row-reverse" : "row");
  if (addCustomer()) assert.equal(actions.props.children[0].props.testID, "search-new-customer");
  assert.equal(section.props.onScanQr, undefined, "Search results do not repeat the QR action");
  assert.equal(buttons[0].props.disabled, section.props.disabled);
  return buttons[0].props.onPress;
};
const expectFriendsUnavailable = () => {
  if (!rawInput()) return expectNoHomeDiscovery();
  const section = friendsSection()!;
  assert.equal(section.props.disabled, true, "Friends waits while contact selection is active");
  const count = navigations.length;
  section.props.onSelect(friend);
  const openQr = qrAction();
  openQr();
  assert.equal(navigations.length, count, "disabled friend and QR callbacks cannot navigate");
};
const toolbar = () => homeNodes().find((node) => node.type === "SelectionToolbar")!;
// One question for the selection and one for a single customer. Never both at once.
const removalDialog = () => {
  const questions = homeNodes().filter(
    (node) => node.type === "ConfirmDialog" && node.props.confirmLabel === "removeFromList",
  );
  assert.ok(questions.filter((node) => node.props.visible).length <= 1);
  return questions.find((node) => node.props.visible) ?? questions[0]!;
};
const hiddenIds = (): string[] =>
  homeNodes()
    .find((node) => node.type === "HiddenCustomersSection")
    ?.props.people.map((person: any) => person.id) ?? [];
const filterTrigger = () =>
  homeNodes().find((node) => node.props.accessibilityLabel === "customers.listOptions");
const openSearch = async () => {
  await enterSearch();
  input().props.ref.current.focus();
  input().props.onFocus();
  emitKeyboard(native.Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow");
  render();
};
const options = () => {
  assert.ok(filterTrigger(), "Filters belong to the Search route");
  if (!homeNodes().some((node) => node.type === "CustomerListOptions")) {
    filterTrigger()!.props.onPress();
    render();
  }
  return homeNodes().find((node) => node.type === "CustomerListOptions")!;
};
const returnToFilteredHome = async () => {
  closeOptions();
  showTab("home");
  await flush();
  assert.equal(filterTrigger(), undefined);
};
const askRemove = async () => {
  toolbar().props.actions[0].onPress();
  await flush();
  const question = removalDialog().props;
  assert.equal(question.visible, true);
  assert.equal(question.guarded, true, "A second tap on the bar can't answer the question");
  assert.ok(!question.destructive, "It can be brought back, so nothing is red");
  assert.equal(question.cancelLabel, "keep");
  const { count, financialSummaries } = toolbar().props;
  assert.match(question.title, count > 1 ? /^selection.removeContactsTitle$/ : /^removeTitle\(/);
  assert.match(question.description, /(selection.removeContactsDescription|removeBody\(.*\))$/);
  if (financialSummaries.some((row: any) => row.summary.net !== 0))
    assert.match(question.description, /remove(Owed|YouOwe)\(/, "Open money is said first");
  assert.equal(toolbar().type, "SelectionToolbar", "Confirmation keeps the summary card mounted");
  return removalDialog().props;
};
const searchContent = () => tree;
const searchRows = () => homeNodes().filter((node) => node.type === "PersonRow");
const searchIds = () => searchRows().map((node) => node.props.person.id);
const homeRows = searchRows;
const expectBottomDock = (selecting = false) => {
  const keyboard = homeNodes().find((n) => n.type === "SearchKeyboardFrame")!;
  const nav = bar()!;
  expectNoHomeDiscovery();
  assert.equal(nav.props.showDashboard, true);
  assert.equal(rawInput(), undefined, "Home has no idle search field");
  assert.equal(filterTrigger(), undefined, "List options belong to Search");
  if (!selecting) {
    const header = homeNodes().find((node) => node.props.testID === "kaata-page-header")!;
    assert.ok(nodes(header).includes(bell()!), "Notifications belong in the Home header");
    assert.equal(bell()!.props.count, 3);
    assert.equal(nav.props.profileName, "Self");
    assert.equal(nav.props.picture, "https://example.invalid/self.jpg");
    assert.ok(findAndAdd());
  } else {
    assert.equal(findAndAdd(), undefined, "Selection hides the floating search action");
    assert.equal(bell()!.props.disabled, true);
  }
  assert.equal(
    homeNodes().some((n) => n.props.testID === "search-footer"),
    false,
  );
  assert.equal(nodes(keyboard).includes(nav), false, "The bar stays outside the scrolling list");
  assert.ok(nodes(keyboard).includes(homeScroll()));
  assert.equal(homeNodes().filter((n) => n.type === "HomeTabBar").length, 1);
  assert.equal(!!toolbar(), selecting);
  assert.equal(nav.props.notificationCount, undefined);
};
const rowKeys = (value: any) =>
  nodes(value)
    .filter(
      (node) =>
        node.type === "View" &&
        [node.props.children].flat().some((child) => child?.type === "PersonRow"),
    )
    .map((node) => (node as UINode & { key?: string | number }).key);
const homeScroll = () =>
  nodes(tree).find(
    (node) => node.type === "ScrollView" && node.props.ref === renderedPage!.props.scrollRef,
  )!;
const homeSwipe = () => homeNodes().find((node) => node.props.testID === "home-customer-content")!;
const customerContentTop = () =>
  flattenStyle(
    homeNodes().find((node) => node.props.testID === "home-customer-content")!.props.style,
  ).paddingTop;
const scrollHome = (y: number) =>
  homeScroll().props.onScroll({ nativeEvent: { contentOffset: { y } } });
const homeScrollCalls = () =>
  scrollToCalls.filter((call) => call.ref === renderedPage!.props.scrollRef);
const expectPage = (active = true) => {
  assert.ok(renderedPage, "Loaded Home has one customer list");
  assert.equal(
    renderedPage.props.active,
    active,
    "The home list is interactive in its current scope",
  );
  assert.equal(renderedPage.props.direction, "all", "Default Home shows both balance directions");
  assert.deepEqual(
    homeRows().map((row) => row.props.person.id),
    ["a", "b", "c"],
  );
  assert.ok(
    homeRows().every((row) => row.props.showDirection === true),
    "Mixed financial rows identify whether to collect or pay",
  );
  assert.deepEqual(rowKeys(tree), ["a", "b", "c"], "Home rows preserve customer identity");
  const summary = homeNodes().find((node) => node.type === "HomeBalanceSummary")!;
  assert.deepEqual(
    summary.props.people.map((person: any) => person.id),
    ["a", "b", "c"],
    "Cards receive the full scoped snapshot independently of the visible results",
  );
  assert.equal(
    nodes(tree).some((node) => node.type === "Tabs"),
    false,
    "One ordinary list needs no direction tabs",
  );
  assert.equal(
    nodes(expand(renderedPage)).some((node) => node.type === "AnimatedView"),
    false,
    "The single customer list has no duplicate page-level animation wrapper",
  );
};
const startFromContactMenu = () => {
  const pageKey = renderedPage?.key;
  const scrollKey = (homeScroll() as UINode & { key?: string }).key;
  const row = nodes(tree).find(
    (node) => node.type === "PersonRow" && node.props.person.id === "a",
  )!;
  assert.ok(row, "Homepage contact remains available");
  row.props.onLongPress(row.props.person);
  render();
  const menu = nodes(tree).find((node) => node.type === "BottomSheet" && node.props.visible)!;
  const select = menu.props.actions.find((action: any) => action.label === "selection.start");
  assert.ok(select, "Select is available from the contact action sheet");
  menu.props.onDismiss();
  select.onPress();
  render();
  assert.ok(
    !homeNodes().find((node) => node.type === "HomeBalanceSummary")?.props.active,
    "Selecting contacts pauses automatic balance-page changes",
  );
  const topSelection = homeNodes().find((node) => node.props.testID === "home-selection-toolbar")!;
  const balances = homeNodes().find((node) => node.props.testID === "home-balance-section")!;
  const frame = homeNodes().find((node) => node.type === "SearchKeyboardFrame")!;
  const footer = bar()!;
  assert.ok(topSelection, "Selection controls are mounted at the top");
  assert.equal(homeNodes().filter((node) => node.type === "SelectionToolbar").length, 1);
  assert.ok(
    nodes(frame).includes(topSelection),
    "The selection panel floats within the list viewport",
  );
  const selectionStyle = flattenStyle(topSelection.props.style);
  assert.equal(selectionStyle.position, "absolute");
  assert.equal(selectionStyle.overflow, "visible", "Selection shadows remain unclipped over rows");
  assert.ok(selectionStyle.zIndex > 0);
  assert.equal(selectionStyle.backgroundColor, undefined, "Only the rounded card paints a surface");
  assert.equal(topSelection.props.pointerEvents, "box-none");
  assert.equal(nodes(homeScroll()).includes(toolbar()), false, "Selection controls stay fixed");
  assert.equal(
    !!footer && nodes(footer).includes(toolbar()),
    false,
    "Navigation does not overlap the selection panel",
  );
  assert.equal(flattenStyle(balances.props.style).display, "none");
  assert.equal(balances.props.pointerEvents, "none");
  assert.equal(balances.props.accessibilityElementsHidden, true);
  assert.equal(balances.props.importantForAccessibility, "no-hide-descendants");
  assert.equal(renderedPage?.key, pageKey, "Selection preserves the customer page lifetime");
  assert.equal(
    (homeScroll() as UINode & { key?: string }).key,
    scrollKey,
    "Selection preserves the scoped customer list",
  );
  topSelection.props.onLayout({ nativeEvent: { layout: { height: 224 } } });
  render();
  assert.equal(
    customerContentTop(),
    236,
    "The initial 12px gap belongs to scroll content below the measured floating panel",
  );
};
const expectSummary = (
  count: number,
  expected: {
    debtCount: number;
    creditCount: number;
    debt: number;
    credit: number;
    collect: number;
    pay: number;
    net: number;
  },
) => {
  assert.equal(toolbar().props.count, count, "Selection count updates in the same render");
  assert.deepEqual(
    toolbar().props.financialSummaries[0].summary,
    { ...expected, pending: false },
    "Every amount updates with its selected rows, without waiting for storage or effects",
  );
};
const firstSummary = {
  debtCount: 2,
  creditCount: 1,
  debt: 150,
  credit: 50,
  collect: 100,
  pay: 0,
  net: 100,
};
const pairSummary = {
  debtCount: 3,
  creditCount: 2,
  debt: 160,
  credit: 100,
  collect: 100,
  pay: 40,
  net: 60,
};

async function settledHomeAccounts() {
  const cleared = {
    ...people[0],
    id: "settled",
    name: "Settled account",
    currency: "AFN",
    balance: 0,
    is_settled: 1,
    selection_totals: { debtCount: 1, creditCount: 1, debtMinor: 50000, creditMinor: 50000 },
  };
  const ordinaryZero = { ...people[1], id: "zero", name: "Zero account", balance: 0 };
  const pending = { ...cleared, id: "pending", name: "Pending account", tab_pending_count: 1 };
  const mixed = {
    ...cleared,
    id: "mixed",
    name: "Mixed account",
    currency_balances: [
      { ...cleared, currency: "AFN" },
      { ...cleared, currency: "USD", balance: 12, is_settled: 0 },
    ],
  };
  const fixturePeople = [...people, cleared, ordinaryZero, pending, mixed];
  const disclosure = () => homeNodes().find((node) => node.type === "SettledAccountsSection")!;
  const ids = () => searchIds().sort();
  const activeIds = ["a", "b", "c", "mixed", "pending", "zero"];
  peopleByCurrency.set("AFN", fixturePeople);
  enabledCurrencies = ["AFN", "USD"];
  await reload();
  await flush();
  assert.equal(disclosure().props.expanded, false, "Settled accounts start collapsed");
  assert.equal(disclosure().props.count, 1);
  assert.deepEqual(ids(), activeIds, "Zero, pending, and partially settled accounts stay visible");
  const completeBalances = homeNodes().find((node) => node.type === "HomeBalanceSummary")!.props;
  assert.equal(completeBalances.people.length, fixturePeople.length);
  const initialToggle = disclosure().props.onToggle;
  initialToggle();
  render();
  assert.deepEqual(ids(), [...activeIds, "settled"].sort());
  assert.deepEqual(
    homeNodes().find((node) => node.type === "HomeBalanceSummary")!.props.balances,
    completeBalances.balances,
    "Disclosure never changes the account totals",
  );
  list.setOutdated(true);
  render();
  assert.deepEqual(
    homeNodes().find((node) => node.type === "HomeBalanceSummary")!.props.balances,
    completeBalances.balances,
    "An entry that just arrived keeps the last totals on screen until they are read again",
  );
  assert.deepEqual(ids(), [...activeIds, "settled"].sort());
  assert.ok(homeRows().every((row) => row.props.amountsKnown !== false));
  list.setOutdated(false);
  render();
  const swipeRows = nodes(homeSwipe()).filter((node) => node.type === "PersonRow");
  assert.equal(swipeRows.at(-1)!.props.person.id, "settled", "Settled accounts follow active rows");
  const pinAction = async (label: string) => {
    const row = homeRows().find((item) => item.props.person.id === "settled")!;
    row.props.onLongPress(row.props.person);
    render();
    const menu = homeNodes().find((item) => item.type === "BottomSheet" && item.props.visible)!;
    const action = menu.props.actions.find((item: any) => item.label === label);
    assert.ok(action);
    menu.props.onDismiss();
    render();
    await action.onPress();
    await flush();
  };
  const beforePinToasts = toasts.length;
  await pinAction("home.pinCustomer");
  assert.equal(searchIds()[0], "settled");
  assert.equal(disclosure(), undefined, "A pinned settled customer is listed only once");
  assert.deepEqual(ids(), [...activeIds, "settled"].sort());
  await reload();
  await flush();
  assert.equal(searchIds()[0], "settled", "Pins survive a full Home refresh");
  assert.equal(homeRows()[0].props.pinned, true);
  assert.deepEqual(
    homeNodes().find((node) => node.type === "HomeBalanceSummary")!.props.balances,
    completeBalances.balances,
    "Pinning never moves money between sections or changes totals",
  );
  await pinAction("home.unpinCustomer");
  assert.deepEqual(toasts.splice(beforePinToasts), [
    { message: "home.customerPinned", kind: "success" },
    { message: "home.customerUnpinned", kind: "success" },
  ]);
  assert.equal(disclosure().props.count, 1);
  assert.equal(searchIds().at(-1), "settled");
  disclosure().props.onToggle();
  render();

  // Currency projections must not hide an unsettled balance in another currency.
  await enterSearch();
  options().props.onChange({ ...customerList.DEFAULT_CUSTOMER_LIST, currency: "AFN" });
  render();
  assert.ok(ids().includes("mixed"), "An AFN filter cannot settle a contact who still owes USD");
  assert.equal(disclosure().props.count, 1);
  options().props.onChange(customerList.DEFAULT_CUSTOMER_LIST);
  render();
  homeNodes()
    .find((node) => node.type === "HomeFilterPopover")!
    .props.onDismiss();
  render();

  input().props.onChangeText("Settled account");
  render();
  assert.equal(
    disclosure().props.expanded,
    true,
    "Direct search reveals matching settled accounts",
  );
  assert.deepEqual(ids(), ["settled"]);
  const oldQueryToggle = disclosure().props.onToggle;
  oldQueryToggle();
  render();
  assert.deepEqual(ids(), [], "A searched settled section can still be collapsed manually");
  assert.equal(
    homeNodes().some(
      (node) => node.type === "EmptyState" && node.props.title === "customers.noResults",
    ),
    false,
    "A collapsed match is not reported as an empty search",
  );
  input().props.onChangeText("");
  render();
  assert.equal(disclosure().props.expanded, false, "Leaving search returns to collapsed accounts");
  oldQueryToggle();
  render();
  assert.equal(
    disclosure().props.expanded,
    false,
    "A previous query's toggle cannot reopen accounts",
  );
  input().props.onChangeText("Settled account");
  render();
  oldQueryToggle();
  render();
  assert.equal(disclosure().props.expanded, true, "A reused query cannot revive its old toggle");
  input().props.onChangeText("");
  render();

  const originalAccount = account;
  const originalVault = vault;
  for (const scope of ["account", "vault"] as const) {
    disclosure().props.onToggle();
    render();
    const previousScopeToggle = disclosure().props.onToggle;
    if (scope === "account") account = "settled-other-account";
    else vault = "settled-other-vault";
    render();
    identityListeners.forEach((listener) => listener());
    await reload();
    await flush();
    assert.equal(disclosure().props.expanded, false, `A new ${scope} starts collapsed`);
    previousScopeToggle();
    render();
    assert.equal(
      disclosure().props.expanded,
      false,
      `Old ${scope} toggles cannot affect the new scope`,
    );
    account = originalAccount;
    vault = originalVault;
    render();
    identityListeners.forEach((listener) => listener());
    await reload();
    await flush();
    previousScopeToggle();
    render();
    assert.equal(
      disclosure().props.expanded,
      false,
      `Returning to a ${scope} cannot revive stale expansion`,
    );
  }

  startFromContactMenu();
  toolbar().props.onToggleAll();
  render();
  assert.equal(toolbar().props.total, activeIds.length);
  assert.equal(toolbar().props.count, activeIds.length, "Select all excludes collapsed accounts");
  assert.equal(disclosure().props.disabled, true);
  initialToggle();
  render();
  assert.equal(
    disclosure().props.expanded,
    false,
    "Retained toggles cannot change selection scope",
  );
  toolbar().props.onClose();
  render();
  disclosure().props.onToggle();
  render();
  const expandedToggle = disclosure().props.onToggle;
  startFromContactMenu();
  toolbar().props.onToggleAll();
  render();
  assert.equal(toolbar().props.total, fixturePeople.length);
  assert.equal(
    toolbar().props.count,
    fixturePeople.length,
    "Select all includes expanded accounts",
  );
  expandedToggle();
  render();
  assert.equal(disclosure().props.expanded, true, "Selection cannot hide its settled rows");
  toolbar().props.onClose();
  render();
  disclosure().props.onToggle();
  render();

  startFromContactMenu();
  peopleByCurrency.set(
    "AFN",
    fixturePeople.map((person) =>
      person.id === "a" ? { ...person, balance: 0, is_settled: 1 } : person,
    ),
  );
  await reload();
  await flush();
  assert.equal(toolbar().props.count, 1, "A remote settlement retains the selected contact");
  assert.equal(disclosure().props.expanded, true, "A newly settled selection remains visible");
  assert.ok(homeRows().some((row) => row.props.person.id === "a" && row.props.selected));
  toolbar().props.onClose();
  render();
  assert.equal(disclosure().props.expanded, false);

  peopleByCurrency.set(
    "AFN",
    fixturePeople.map((person) =>
      person.id === "settled" ? { ...person, balance: 5, is_settled: 0 } : person,
    ),
  );
  await reload();
  await flush();
  assert.equal(
    disclosure(),
    undefined,
    "No stale disclosure remains after the last settled account reopens",
  );
  assert.ok(ids().includes("settled"), "A new balance returns its contact to the main list");
  peopleByCurrency.delete("AFN");
  enabledCurrencies = ["AFN"];
  await reload();
  await flush();
  assert.deepEqual(ids(), ["a", "b", "c"]);
  await returnToFilteredHome();
}

async function homeBackSearch() {
  const oldPlatform = native.Platform.OS;
  native.Platform.OS = "android";
  modeBack().props.onPress();
  render();
  await flush();
  assert.equal(bar()?.props.active, "home");
  const focusHome = async (focused: boolean) => {
    homeFocused = focused;
    homeFocusEpoch++;
    render();
    await flush();
  };
  await focusHome(false);
  assert.equal(backHandlers.size, 0, "Home releases Back while another screen is focused");
  const before = listRequests.length;
  await reload();
  await reload();
  assert.equal(listRequests.length, before, "hidden Home defers both local and remote changes");
  await focusHome(true);
  assert.equal(listRequests.length, before + 1, "one fresh snapshot on focus");
  assert.equal(backHandlers.size, 1);
  const back = () => [...backHandlers][0]();
  const setQuery = (query: string) => {
    input().props.onChangeText(query);
    render();
  };
  const closeFilters = () => {
    homeNodes()
      .find((node) => node.type === "HomeFilterPopover")
      ?.props.onDismiss();
    render();
  };
  await enterSearch();
  assert.equal(backHandlers.size, 1, "Only the visible Search route handles Back");
  const previousPreference = { ...options().props.preference };
  options().props.onChange({
    ...previousPreference,
    sort: "name_desc",
    group: ["g"],
    direction: "collect",
  });
  render();
  closeFilters();
  const preferenceKey = `customer_home:${account}:${vault}`;
  await settleUI();
  const savedPreference = metadata.get(preferenceKey);
  const beforeBackNavigation = navigations.length;
  const beforeBackToasts = toasts.length;
  const retainedBack = [...backHandlers][0];
  setQuery("Cyrus");
  await openSearch();
  const beforeBackDismissal = keyboardDismissals;
  const searchResults = searchIds();
  assert.equal(retainedBack(), true, "Search consumes Back to dismiss the keyboard");
  render();
  assert.equal(input().props.value, "Cyrus");
  assert.equal(nativeSearchFocused, false);
  assert.ok(keyboardDismissals > beforeBackDismissal);
  emitKeyboard("keyboardDidHide");
  render();
  assert.equal(input().props.value, "Cyrus");
  assert.deepEqual(searchIds(), searchResults, "hiding the keyboard keeps the search results");
  assert.equal(retainedBack(), false, "Back with a hidden keyboard reaches the native stack");
  router.back();
  render();
  assert.equal(rawInput(), undefined, "Default Back pops the Search route even with text");
  assert.equal(bar()?.props.active, "home");
  assert.equal(toasts.length, beforeBackToasts, "Popping Search does not show the exit hint");
  assert.equal(navigations.length, beforeBackNavigation);
  assert.equal(metadata.get(preferenceKey), savedPreference, "Popping Search retains its saved filters");

  assert.equal(back(), true);
  assert.equal(toasts.at(-1)?.message, "home.exit.hint");
  const exitHints = toasts.length;
  backClock += 100;
  await enterSearch();
  assert.equal(input().props.value, "", "Reopening Search starts with a fresh query");
  assert.equal(searchGestureEnabled(), true);
  setQuery("   ");
  assert.equal(back(), false, "Whitespace does not consume Back either");
  router.back();
  render();
  assert.equal(bar()?.props.active, "home");
  assert.equal(toasts.length, exitHints);
  assert.equal(back(), true, "Opening Search resets the earlier double-back exit window");
  backClock += 100;
  assert.equal(back(), false, "Empty Home exits on a second Back within the window");

  await enterSearch();
  setQuery("Cyrus");
  const closeBeforeFilters = modeBack().props.onPress;
  options();
  assert.equal(searchGestureEnabled(), false);
  assert.equal(searchRemovalPrevented, true);
  closeBeforeFilters();
  router.back();
  render();
  assert.equal(rawInput()?.props.value, "Cyrus", "Native Back cannot exit behind filters");
  const beforeFiltersBack = toasts.length;
  assert.equal(back(), false, "The filter popup handles Back before the stack can pop Search");
  render();
  assert.equal(input().props.value, "Cyrus");
  assert.equal(toasts.length, beforeFiltersBack);
  closeFilters();
  emitKeyboard("keyboardDidHide");
  render();

  // Android can consume Back inside the IME before JavaScript receives Back.
  await openSearch();
  const beforeImeBack = toasts.length;
  assert.equal(nativeSearchFocused, true);
  emitKeyboard("keyboardDidHide");
  render();
  assert.equal(
    input().props.value,
    "Cyrus",
    "Android IME Back hides the keyboard and keeps the Home search",
  );
  assert.equal(nativeSearchFocused, false);
  assert.equal(toasts.length, beforeImeBack);
  assert.equal(navigations.length, beforeBackNavigation);
  for (const method of ["hide", "submit"] as const) {
    setQuery("Cyrus");
    await openSearch();
    if (method === "hide")
      homeNodes()
        .find((node) => node.props.accessibilityLabel === "common.hideKeyboard")!
        .props.onPress();
    else input().props.onSubmitEditing();
    assert.equal(nativeSearchFocused, false);
    emitKeyboard("keyboardDidHide");
    render();
    assert.equal(
      input().props.value,
      "Cyrus",
      `${method} explicitly hides the keyboard without clearing search`,
    );
  }
  await openSearch();
  input().props.onSubmitEditing();
  input().props.ref.current.focus();
  input().props.onFocus();
  render();
  emitKeyboard("keyboardDidHide");
  render();
  assert.equal(
    input().props.value,
    "Cyrus",
    "a delayed explicit hide does not clear a refocused query",
  );
  await openSearch();
  appState = "background";
  emitKeyboard("keyboardDidHide");
  render();
  assert.equal(
    input().props.value,
    "Cyrus",
    "background keyboard dismissal is not a search Back action",
  );
  appState = "active";

  options().props.onChange({ ...customerList.DEFAULT_CUSTOMER_LIST });
  render();
  closeFilters();
  emitKeyboard("keyboardDidHide");
  render();
  setQuery("");
  const closeBeforeSelection = modeBack().props.onPress;
  startFromContactMenu();
  setQuery("Ahmad");
  assert.equal(searchGestureEnabled(), false);
  assert.equal(searchRemovalPrevented, true);
  closeBeforeSelection();
  router.back();
  render();
  assert.equal(rawInput()?.props.value, "Ahmad", "Search stays open while selecting contacts");
  assert.ok(toolbar());
  const confirmation = await askRemove();
  assert.equal(searchGestureEnabled(), false);
  assert.equal(searchRemovalPrevented, true);
  const beforeConfirmationBack = toasts.length;
  back();
  render();
  assert.equal(
    input().props.value,
    "Ahmad",
    "Back cannot dismiss Search behind a removal confirmation",
  );
  assert.equal(toasts.length, beforeConfirmationBack);
  confirmation.onCancel();
  render();
  assert.equal(back(), true, "Back closes selection before popping Search");
  render();
  assert.equal(toolbar(), undefined);
  assert.equal(input().props.value, "Ahmad");

  assert.equal(searchGestureEnabled(), true);
  assert.equal(searchRemovalPrevented, false);
  const closeBeforeBlur = modeBack().props.onPress;
  await focusHome(false);
  assert.equal(backHandlers.size, 0, "A covered Search releases Android Back");
  closeBeforeBlur();
  render();
  assert.equal(rawInput()?.props.value, "Ahmad", "A covered Search ignores a late arrow press");
  await focusHome(true);
  assert.equal(searchGestureEnabled(), true);
  assert.equal(input().props.value, "Ahmad", "an unrelated focus return does not discard search");
  const contact = homeRows()[0];
  contact.props.onPress(contact.props.person);
  assert.deepEqual(navigations.at(-1), {
    pathname: "/person/[id]",
    params: { id: contact.props.person.id },
  });
  await focusHome(false);
  await focusHome(true);
  assert.equal(
    input().props.value,
    "Ahmad",
    "returning from a searched local contact keeps the Home query",
  );
  setQuery("John");
  homeNodes()
    .find((node) => node.type === "PeopleSearchSection")!
    .props.onSelect({ account_id: "directory-account", name: "John" });
  assert.deepEqual(navigations.at(-1), {
    pathname: "/people/[accountId]",
    params: { accountId: "directory-account" },
  });
  await focusHome(false);
  await focusHome(true);
  assert.equal(
    input().props.value,
    "John",
    "returning from a searched Kaata profile keeps the Home query",
  );
  assert.equal(back(), false);
  router.back();
  render();
  await enterSearch();
  assert.equal(input().props.value, "");
  options().props.onChange(previousPreference);
  render();
  closeFilters();
  input().props.onSubmitEditing();
  emitKeyboard("keyboardDidHide");
  render();
  native.Platform.OS = oldPlatform;
  await focusHome(false);
  await focusHome(true);
}

async function main() {
  transactionAccess = null;
  render();
  await flush();
  assert.ok(findAndAdd(), "Home has loaded while Cash Book access is pending");
  assert.equal(bar(), undefined, "The first dock waits for its tab layout");
  transactionAccess = true;
  render();
  assert.equal(bar()?.props.showTransactions, true, "The first dock already includes Cash Book");
  const initialCustomers = homeRows().map((row) => row.props.person.id);
  const sponsorFixture = {
    button: { enabled: true, label: "" },
    banner: {
      enabled: true,
      rotation_seconds: 6,
      slides: [
        {
          image_url: "https://api.example.invalid/ad",
          destination_url: "https://example.invalid",
          aspect_ratio: 6.4,
        },
      ],
    },
  };
  backClock += 5000;
  sponsorPlacement = sponsorFixture;
  hasGold = false;
  render();
  assert.equal(homeNodes().some((node) => node.type === "SponsorSlot"), false,
    "An answer five seconds after the customers cannot take space");
  showTab("transactions");
  showTab("home");
  const customerCard = homeNodes().find(
    (node) => node.props.testID === "home-active-customer-rows",
  )!;
  const cardStyle = flattenStyle(customerCard.props.style);
  assert.equal(cardStyle.borderWidth, 1);
  assert.equal(cardStyle.overflow, "hidden");
  const customerNodes = nodes(customerCard);
  const adPosition = customerNodes.findIndex((node) => node.type === "SponsorBanner");
  const firstCustomer = customerNodes.findIndex((node) => node.type === "PersonRow");
  assert.ok(
    adPosition >= 0 && adPosition < firstCustomer,
    "The ad and customers share the same bordered card, with the ad first",
  );
  assert.equal(customerNodes[adPosition].props.separated, true);
  assert.equal(nodes(homeSwipe()).filter((node) => node.type === "SponsorBanner").length, 1);
  assert.deepEqual(
    homeRows().map((row) => row.props.person.id),
    initialCustomers,
  );
  const sponsorAd = () => homeNodes().find((node) => node.type === "SponsorBanner");
  const sponsorButton = () => homeNodes().find((node) => node.type === "SponsorButton");
  const expectSponsorInteraction = (interactive: boolean) => {
    assert.equal(sponsorAd()?.props.interactive, interactive);
    assert.equal(sponsorAd()?.props.slides, sponsorFixture.banner.slides);
    assert.equal(sponsorButton()?.props.interactive, interactive);
  };
  assert.deepEqual(reviewPromptOptions?.context, {
    installId: "install",
    accountId: "account-a",
    vaultId: "vault-a",
  });
  assert.equal(reviewPromptOptions?.ready, true, "A loaded Home supplies the idle review context");
  assert.equal(typeof tree.props.onTouchStart, "function");
  tree.props.onTouchStart();
  assert.equal(reviewInteractionCancels, 1, "The review coordinator sees Home interactions");
  expectSponsorInteraction(true);
  const homeSponsorContext = sponsorContext;
  assert.ok(homeSponsorContext, "The loaded Home has an approved placement scope");
  showTab("transactions");
  assert.equal(sponsorContext, homeSponsorContext, "Cash Book keeps the same ad decision scope");
  assert.equal(sponsorAd(), undefined, "Cash Book does not display the Home banner");
  assert.equal(sponsorButton(), undefined);
  showTab("home");
  assert.equal(sponsorContext, homeSponsorContext, "Returning Home does not restart ad delivery");
  expectSponsorInteraction(true);
  assert.equal(sponsorAd()?.props.confirmed, true);
  sponsorValidated = false;
  render();
  expectSponsorInteraction(true);
  assert.equal(sponsorAd()?.props.confirmed, false, "The banner itself waits for the server");
  assert.equal(sponsorAd()?.props.confirm, confirmSponsor);
  assert.equal(sponsorAd()?.props.key, undefined, "A changed answer never remounts the banner");
  sponsorValidated = true;
  render();
  const sponsorSlots = () => homeNodes().filter((node) => node.type === "SponsorSlot");
  assert.deepEqual(
    sponsorSlots().map((slot) => slot.props.cut),
    [false, false],
  );

  const expectNoSponsors = () => {
    render();
    assert.equal(sponsorAd(), undefined);
    assert.equal(sponsorButton(), undefined);
    assert.deepEqual(
      homeRows().map((row) => row.props.person.id),
      initialCustomers,
      "Waiting on an ad decision never blocks the customer list",
    );
  };
  sponsorPlacement = {
    ...sponsorFixture,
    banner: {
      ...sponsorFixture.banner,
      slides: [{ ...sponsorFixture.banner.slides[0], aspect_ratio: 2 }],
    },
  };
  render();
  assert.equal(sponsorAd(), undefined, "A taller replacement waits for the next visit");
  assert.equal(sponsorSlots().length, 2);
  sponsorPlacement = null;
  expectNoSponsors();
  assert.equal(sponsorSlots().length, 2, "Withdrawal never pulls the rows up");
  hasGold = true;
  expectNoSponsors();
  assert.equal(sponsorMembership, true, "A membership change invalidates the previous decision");
  assert.deepEqual(
    sponsorSlots().map((slot) => slot.props.cut),
    [true, true],
    "Gold takes both out of sight at once",
  );
  hasGold = false;
  sponsorPlacement = sponsorFixture;
  render();
  assert.equal(sponsorMembership, false);
  expectSponsorInteraction(true);

  homeNodes()
    .find((node) => node.props.accessibilityLabel === "menu.title.vaultSwitcher")!
    .props.onPress();
  render();
  expectSponsorInteraction(false);
  homeNodes()
    .find((node) => node.type === "VaultPickerSheet")!
    .props.onDismiss();
  await flush();
  expectSponsorInteraction(true);
  await openSearch();
  assert.equal(sponsorContext, null, "The separate Search route does not request an ad decision");
  assert.equal(sponsorAd(), undefined, "The keyboard still frees the banner space for search");
  assert.equal(sponsorButton(), undefined);
  input().props.ref.current.blur();
  input().props.onBlur();
  if (native.Platform.OS === "ios") emitKeyboard("keyboardWillHide");
  emitKeyboard("keyboardDidHide");
  render();
  assert.equal(sponsorAd(), undefined, "Search never displays the Home sponsor");
  showTab("home");
  expectSponsorInteraction(true);

  const firstBook = vault;
  vault = "new-empty-book";
  peopleByCurrency.set(selectedCurrency, []);
  await reload();
  await flush();
  assert.equal(homeRows().length, 0);
  assert.equal(sponsorSlots().length, 0, "A new empty book keeps its invitation clear");
  peopleByCurrency.delete(selectedCurrency);
  await reload();
  await flush();
  assert.ok(homeRows().length);
  assert.equal(sponsorSlots().length, 0, "First customers do not create a new ad slot");
  vault = firstBook;
  await reload();
  await flush();
  expectSponsorInteraction(true);
  sponsorPlacement = null;
  hasGold = true;
  render();
  assert.equal(findAndAdd()?.props.iconName, "search-outline");
  await enterSearch();
  assert.equal(addCustomer(), undefined, "Unresolved permissions never invent a writer action");
  assert.ok(!deviceContacts()?.props.enabled);
  modeBack().props.onPress();
  render();
  assert.equal(rawInput(), undefined, "The search back arrow returns to Home");
  assert.ok(bell());
  bell()!.props.onPress();
  render();
  const notificationDropdown = homeNodes().find((node) => node.type === "NotificationDropdown");
  assert.ok(notificationDropdown);
  assert.equal(bar()?.props.active, "home", "The dropdown stays over the current tab");
  assert.ok(!homeNodes().some((node) => node.type === "FullInbox"));
  notificationDropdown.props.onSeeAll();
  render();
  assert.ok(homeNodes().some((node) => node.type === "FullInbox"));
  assert.equal(bar(), undefined, "The inbox has no bottom tabs");
  assert.equal(bell(), undefined, "The inbox header has no duplicate notification action");
  assert.equal(findAndAdd(), undefined);
  modeBack().props.onPress();
  render();
  assert.equal(bar()?.props.active, "home", "Back from notifications restores Home");
  const expectNoHomeShortcuts = () => {
    assert.equal(bar()?.props.active, "home");
    assert.equal(bar()?.props.showDashboard, true, "Dashboard stays in the tab bar");
    const content = homeNodes();
    const balance = content.find((node) => node.type === "HomeBalanceSummary");
    assert.ok(balance, "Home keeps the balance cards");
    assert.equal(balance.props.renderFooter, undefined, "No Dashboard shortcut under balances");
    for (const node of content) {
      assert.ok(!["HomeCollections", "InventoryHome", "BooksPage"].includes(node.type));
      if (node.type === "DashboardPage") assert.equal(node.props.enabled, false);
      assert.doesNotMatch(
        node.props.testID ?? "",
        /^home-(inventory|transactions|dashboard|summary|transfer)$/,
      );
      if (node.type === "Pressable") {
        assert.doesNotMatch(
          node.props.accessibilityLabel ?? "",
          /^(Inventory|Income & expenses|Dashboard|Collected today)$/,
          "Business shortcuts must stay out of Home content",
        );
      }
    }
  };
  expectNoHomeShortcuts();
  writeCaps = { resolved: true, canCreate: true, canAmend: true };
  render();
  assert.equal(findAndAdd()!.props.iconName, "add");
  peopleByCurrency.set("AFN", [
    { ...people[0], phone: "+93701234567" },
    { ...people[1], name: "AHMAD", is_settled: 1, balance: 0 },
    people[2],
  ]);
  await reload();
  await flush();
  assert.deepEqual(searchIds(), ["a", "c"]);
  assert.equal(homeRows()[0].props.showReference, true, "A collapsed namesake still counts");
  assert.ok(!homeRows()[1].props.showReference, "Unique names keep the normal Home subtitle");
  await enterSearch();
  input().props.onChangeText("Ahmad");
  render();
  assert.deepEqual(searchIds(), ["a", "b"]);
  assert.ok(searchRows().every((row) => row.props.showReference));
  assert.ok(addCustomer(), "A matching name allows a separate customer");
  for (const number of ["۰۷۰۱۲۳۴۵۶۷", "+93 701 234 567"]) {
    input().props.onChangeText(number);
    render();
    assert.deepEqual(searchIds(), ["a"]);
    assert.equal(addCustomer(), undefined, "A matching number only offers the existing customer");
  }
  peopleByCurrency.delete("AFN");
  await reload();
  await flush();
  input().props.onChangeText("Zara Kabuli");
  render();
  const confirmedAdd = addCustomer();
  assert.ok(confirmedAdd, "Confirmed writer permissions reveal New customer");
  assert.equal(findAndAdd(), undefined, "Inline search has no duplicate floating button");
  await confirmedAdd();
  await flush();
  assert.equal(personDrafts.at(-1), "Zara Kabuli");
  assert.deepEqual(navigations.pop(), {
    pathname: "/person/new",
    params: { mode: "add", draft: "draft-1" },
  });
  const contact = {
    id: "contact-1",
    name: "Sara Ahmadi",
    firstName: "Sara",
    lastName: "Ahmadi",
    phone: "+93700123456",
    countryCode: "AF",
  };
  input().props.onChangeText("Sara");
  render();
  assert.ok(deviceContacts()?.props.enabled);
  assert.equal(deviceContacts()!.props.query, "Sara");
  const openExisting = deviceContacts()!.props.onExisting;
  openExisting("missing");
  assert.equal(navigations.length, 0, "A device result cannot open an unknown customer");
  openExisting("a");
  assert.deepEqual(
    navigations.pop(),
    {
      pathname: "/person/[id]",
      params: { id: "a" },
    },
    "A matching phone opens the existing customer without a new draft",
  );
  await deviceContacts()!.props.onPick(contact);
  await flush();
  assert.deepEqual(personDrafts.at(-1), contact);
  assert.deepEqual(
    navigations.pop(),
    {
      pathname: "/person/new",
      params: { mode: "add", draft: "draft-2" },
    },
    "Device contact fields stay out of navigation state",
  );
  showTab("dashboard");
  openExisting("a");
  assert.equal(navigations.length, 0, "Device results expire on leaving search");
  assert.equal(homeNodes().find((node) => node.type === "DashboardPage")?.props.embedded, true);
  assert.equal(homeRows().length, 0);
  showTab("home");
  expectNoHomeShortcuts();
  assert.equal(homeNodes().find((node) => node.type === "DashboardPage")?.props.enabled, false);
  const transferAction = () => {
    const row = homeRows().find((node) => !node.props.person.tab_id)!;
    row.props.onLongPress(row.props.person);
    render();
    const menu = homeNodes().find((node) => node.type === "BottomSheet" && node.props.visible)!;
    const action = menu.props.actions.find((item: any) => item.label.startsWith("Transfer"));
    menu.props.onDismiss();
    render();
    return { action, person: row.props.person };
  };
  assert.equal(bar()?.props.profileGold, true);
  const balanceOnHome = () => homeNodes().find((node) => node.type === "HomeBalanceSummary")!;
  assert.ok(balanceOnHome().props.gold, "The current Gold account gets the Gold balance cards");
  goldAccountOverride = "other-gold-account";
  render();
  assert.ok(!balanceOnHome().props.gold, "A different account's Gold status cannot style Home");
  goldAccountOverride = undefined;
  render();
  assert.ok(balanceOnHome().props.gold, "Gold styling returns with the current account's status");
  // The action a customer asked for again: it opens with this customer and the currency
  // of their balance, and the page asks for the other customer.
  {
    const { action, person } = transferAction();
    assert.equal(action.label, "Transfer balance");
    action.onPress();
    assert.deepEqual(navigations.pop(), {
      pathname: "/transfer",
      params: { move: person.id, currency: person.currency || selectedCurrency },
    });
    writeCaps = { ...writeCaps, canCreate: false, canAddPerson: true };
    render();
    assert.equal(transferAction().action, undefined, "A role that can't record can't transfer");
    action.onPress();
    assert.equal(navigations.length, 0, "A role that changed while the menu closed stops it");
    writeCaps = { ...writeCaps, canCreate: true };
    render();
    assert.ok(transferAction().action);
  }
  hasGold = false;
  render();
  assert.equal(bar()?.props.profileGold, false);
  assert.ok(!balanceOnHome().props.gold, "Free accounts keep the standard balance cards");
  assert.equal(transferAction().action?.icon, "swap-horizontal-outline", "Free, as before");
  expectNoHomeShortcuts();
  const tabSponsorContext = sponsorContext;
  assert.ok(tabSponsorContext, "The ad decision is scoped to the loaded workspace");
  showTab("dashboard");
  assert.equal(sponsorContext, tabSponsorContext, "Dashboard keeps the same ad decision scope");
  assert.equal(
    homeNodes().find((node) => node.type === "DashboardPage")?.props.embedded,
    true,
    "The single-Kaata dashboard remains available without Gold",
  );
  const pane = (type: "DashboardPage" | "BooksPage" | "InventoryHome") =>
    homeNodes().find((node) => node.type === type);
  const paneKey = (node: UINode | undefined) => {
    assert.ok(node);
    // JSX passes the React key separately from props.
    const { key } = node as UINode & { key?: unknown };
    assert.ok(typeof key === "string" && key.length > 0);
    return key;
  };
  const dashboardKey = paneKey(pane("DashboardPage"));
  const expectDistinctPane = (type: "BooksPage" | "InventoryHome") => {
    const retainedDashboard = pane("DashboardPage");
    assert.equal(retainedDashboard?.props.enabled, false);
    assert.equal(paneKey(retainedDashboard), dashboardKey, "Tab switches retain the Dashboard");
    const key = paneKey(pane(type));
    assert.notEqual(key, dashboardKey, `${type} and the retained Dashboard need distinct keys`);
    return key;
  };
  const expectInventory = () => {
    assert.equal(bar()?.props.active, "inventory");
    const page = homeNodes().find((n) => n.type === "InventoryHome");
    assert.ok(page, "Both sample and live inventory use the same embedded tab");
    assert.equal(page.props.bottomClearance, 74);
    assert.ok(nodes(page.props.header).some((n) => n.props.testID === "kaata-switcher"));
    assert.equal(navigations.length, 0, "Opening Inventory never pushes an upgrade screen");
    return page;
  };
  showTab("inventory");
  assert.equal(sponsorContext, tabSponsorContext, "Inventory keeps the same ad decision scope");
  const preview = expectInventory();
  const inventoryKey = expectDistinctPane("InventoryHome");
  bell(preview.props.header)!.props.onPress();
  render();
  expectInventory();
  homeNodes().find((n) => n.type === "NotificationDropdown")!.props.onDismiss();
  render();
  expectInventory();
  assert.equal(bar()!.props.showTransactions, true);
  showTab("transactions");
  assert.equal(sponsorContext, tabSponsorContext, "Transactions keep the same ad decision scope");
  const booksKey = expectDistinctPane("BooksPage");
  assert.notEqual(booksKey, inventoryKey);
  assert.ok(
    nodes(homeNodes().find((n) => n.type === "BooksPage")?.props.header).some(
      (n) => n.props.testID === "kaata-switcher",
    ),
    "The wallet and its Kaata picker remain free",
  );
  hasGold = true;
  transactionAccess = null;
  render();
  assert.equal(bar()?.props.transactionsPending, true, "A same-Kaata recheck preserves the slot");
  assert.equal(bar()?.props.showTransactions, false);
  assert.equal(bar()?.props.active, "transactions");
  assert.ok(!homeNodes().some((n) => n.type === "BooksPage"), "A recheck hides protected data");
  transactionAccess = true;
  render();
  assert.equal(bar()?.props.transactionsPending, false);
  assert.ok(homeNodes().some((n) => n.type === "BooksPage"));
  assert.equal(expectDistinctPane("BooksPage"), booksKey, "Same-book access refresh keeps the key");
  transactionAccess = false;
  render();
  assert.equal(
    bar()!.props.showTransactions,
    false,
    "Gold cannot grant access to income and expenses",
  );
  assert.equal(
    bar()!.props.active,
    "home",
    "Losing a grant immediately closes the transaction tab",
  );
  assert.ok(!homeNodes().some((n) => n.type === "BooksPage"));
  showTab("inventory");
  const inventory = expectInventory();
  assert.equal(
    expectDistinctPane("InventoryHome"),
    inventoryKey,
    "Returning to Inventory keeps its key",
  );
  bell(inventory.props.header)!.props.onPress();
  render();
  homeNodes().find((n) => n.type === "NotificationDropdown")!.props.onSeeAll();
  render();
  assert.equal(bar(), undefined);
  assert.ok(homeNodes().some((n) => n.type === "FullInbox"));
  const hardwareBack = () => [...backHandlers][0]();
  assert.equal(hardwareBack(), true, "Back restores the tab that opened the inbox");
  render();
  expectInventory();
  hasGold = false;
  render();
  expectInventory();
  assert.equal(bar()!.props.showTransactions, false, "The preview respects Cash book permissions");
  assert.equal(hardwareBack(), true, "Back closes the Inventory preview");
  render();
  assert.equal(bar()?.props.active, "home");
  assert.equal(navigations.length, 0);
  hasGold = true;
  transactionAccess = true;
  render();
  const retainedIncome = bar()!.props.onSelect;
  await enterSearch();
  const activeCustomerAction = addCustomer();
  const retainedContact = deviceContacts()!.props.onPick;
  transactionAccess = false;
  render();
  assert.equal(bar(), undefined);
  retainedIncome("transactions");
  render();
  assert.equal(bar(), undefined);
  assert.ok(rawInput(), "A rejected switch keeps inline search open");
  transactionAccess = true;
  render();
  assert.equal(navigations.length, 0, "Grant removal invalidates the prior action");
  const guardReadsBeforeRefresh = archiveGuardReads;
  const impactsBeforeRefresh = hapticImpacts;
  const navigationsBeforeRefresh = navigations.length;
  // Native modal dismissal refocuses Home while its role is re-read.
  writeCaps = { ...writeCaps, resolved: false };
  render();
  assert.equal(addCustomer(), undefined);
  assert.ok(!deviceContacts()?.props.enabled);
  await activeCustomerAction();
  await confirmedAdd();
  await retainedContact(contact);
  assert.equal(personDrafts.length, 2, "Retained contact actions cannot prefill a stale customer");
  assert.equal(
    archiveGuardReads,
    guardReadsBeforeRefresh,
    "A retained or current disabled callback cannot query write guards",
  );
  assert.equal(
    hapticImpacts,
    impactsBeforeRefresh,
    "A pending role refresh cannot haptic-confirm a write action",
  );
  assert.equal(
    navigations.length,
    navigationsBeforeRefresh,
    "A pending role refresh cannot open Add customer",
  );
  writeCaps = { ...writeCaps, resolved: true };
  render();
  assert.ok(addCustomer());
  writeCaps = {
    resolved: true,
    role: "editor",
    canCreate: false,
    canAmend: false,
    canAddPerson: true,
  };
  render();
  assert.ok(addCustomer(), "Customer permission is independent of tally writes");
  showTab("home");
  assert.equal(
    homeNodes().some((node) => node.props.children === "vaultSettings.role.viewer"),
    false,
    "an editor with restricted tally access is not labeled a viewer",
  );
  writeCaps = { resolved: true, canCreate: false, canAmend: false };
  render();
  assert.equal(findAndAdd()?.props.iconName, "search-outline");
  await enterSearch();
  assert.equal(addCustomer(), undefined, "A confirmed viewer role removes the writer action");
  assert.ok(!deviceContacts()?.props.enabled);
  showTab("home");
  assert.equal(transferAction().action, undefined, "Viewers cannot start a transfer");
  await enterSearch();
  writeCaps = { ...writeCaps, resolved: false };
  render();
  assert.equal(
    addCustomer(),
    undefined,
    "An unresolved viewer refresh never revives the old writer action",
  );
  writeCaps = { resolved: true, canCreate: true, canAmend: true };
  render();
  const originalPermissionVault = vault;
  const originalPermissionAccount = account;
  writeCaps = { ...writeCaps, resolved: false };
  vault = "vault-permission-refresh";
  render();
  assert.equal(
    addCustomer(),
    undefined,
    "A different live vault cannot reuse the prior vault's writer footprint",
  );
  await reload();
  await flush();
  assert.equal(
    addCustomer(),
    undefined,
    "Loading the new vault cannot authorize its unresolved writer action",
  );
  writeCaps = { ...writeCaps, resolved: true };
  render();
  await enterSearch();
  assert.ok(addCustomer());
  writeCaps = { ...writeCaps, resolved: false };
  account = "account-permission-refresh";
  render();
  assert.equal(
    addCustomer(),
    undefined,
    "A different live account cannot reuse the prior account's writer footprint",
  );
  await reload();
  await flush();
  assert.equal(
    addCustomer(),
    undefined,
    "Loading the new account does not revive another account's permissions",
  );
  vault = originalPermissionVault;
  account = originalPermissionAccount;
  await reload();
  await flush();
  writeCaps = { resolved: true, canCreate: true, canAmend: true };
  render();
  assert.ok(searchSortRuns > 0, "Customer results are sorted");
  showTab("home");
  await flush();
  expectPage();
  expectBottomDock();
  const sortRunsBeforeToast = searchSortRuns;
  const matchesBeforeToast = searchMatchRuns;
  const rowsBeforeToast = homeRows().map((row) => row.props.person);
  expectStationaryTabs();
  dockInset = 34;
  render();
  expectStationaryTabs();
  const host = homeNodes().find((node) => node.type === "ToastHost")!;
  assert.equal(findAndAdd()?.props.bottomClearance, 94);
  assert.equal(host.props.bottom, 94 + 64 + 12);
  assert.equal(renderedPage!.props.bottomClearance, 94 + 64);
  assert.equal(flattenStyle(tabDock().props.style).position, "absolute");
  const glassTarget = homeNodes().find(
    (node) => node.type === "BlurTargetView" && node.props.ref === bar()!.props.blurTarget,
  );
  assert.ok(
    glassTarget && !nodes(glassTarget).includes(tabDock()),
    "The tab glass never captures itself",
  );
  assert.equal(nodes(homeScroll()).includes(host), false, "Toasts stay outside the scrolling list");
  assert.equal(rawInput(), undefined);
  assert.deepEqual(
    homeRows().map((row) => row.props.person),
    rowsBeforeToast,
  );
  assert.equal(
    searchSortRuns,
    sortRunsBeforeToast,
    "Safe-area changes do not rerun customer sorting",
  );
  assert.equal(
    searchMatchRuns,
    matchesBeforeToast,
    "Safe-area changes do not rerun customer matching",
  );
  assert.equal(filterTrigger(), undefined, "Safe-area changes keep Home free of list options");
  assert.equal(
    homeNodes().some((node) => node.type === "HomeFilterPopover"),
    false,
  );
  const canvas = homeNodes().find((node) => node.props.edges?.includes("top"))!;
  assert.equal(
    flattenStyle(canvas.props.style).backgroundColor,
    colors.bgDefault,
    "the homepage keeps its white canvas",
  );
  const kaataButton = homeNodes().find(
    (node) => node.props.accessibilityLabel === "menu.title.vaultSwitcher",
  )!;
  const idleKaata = flattenStyle(kaataButton.props.style({ pressed: false }));
  const pressedKaata = flattenStyle(kaataButton.props.style({ pressed: true }));
  assert.equal(idleKaata.borderWidth, 1);
  assert.ok(idleKaata.borderRadius > 0 && idleKaata.minHeight >= 44);
  assert.equal(idleKaata.backgroundColor, colors.bgDefault);
  assert.notEqual(pressedKaata.backgroundColor, idleKaata.backgroundColor);
  assert.equal(kaataButton.props.accessibilityState.expanded, false);
  assert.ok(kaataButton.props.accessibilityValue.text.length > 0);
  const initialSummary = () => homeNodes().find((node) => node.type === "HomeBalanceSummary")!;
  assert.equal(
    nodes(homeScroll()).some((node) => node.type === "HomeBalanceSummary"),
    true,
    "The summary scrolls away with the customer list",
  );
  assert.equal(initialSummary().props.currency, "AFN");
  assert.equal(initialSummary().props.active, true, "The current idle home may advance balances");
  const backupOffer = () => homeNodes().find((node) => node.type === "HomePersonalBackupOffer");
  assert.equal(
    backupOffer()?.props.visible,
    true,
    "An idle Home can display the eligible backup offer",
  );
  assert.equal(
    backupOffer()?.props.accountId,
    account,
    "The offer is scoped to the visible account",
  );
  assert.equal(
    metadata.has("customer_home:account-a:vault-a"),
    false,
    "Home does not save defaults during load",
  );
  writeCaps = { resolved: true, canCreate: false, canAmend: false };
  render();
  assert.equal(homeSwipe().props.enabled, true, "View-only members retain list filtering");
  homeSwipe().props.onDirectionChange("collect");
  render();
  assert.equal(renderedPage!.props.direction, "collect");
  homeSwipe().props.onDirectionChange("all");
  render();
  assert.equal(
    renderedPage!.props.direction,
    "all",
    "A repeated-side swipe can clear viewer filters",
  );
  assert.equal(addCustomer(), undefined, "Filtering never grants write controls");
  writeCaps = { resolved: true, canCreate: true, canAmend: true };
  render();
  assert.equal(
    initialSummary().props.onCurrencyChange,
    undefined,
    "Totals have no currency view switch",
  );
  const retainedSwipe = homeSwipe().props.onDirectionChange;
  await enterSearch();
  const footerKeyboardShown = () => {
    assert.equal(bar(), undefined, "Search never shows bottom tabs");
    assert.equal(tabDock(), undefined, "Search has no tab dock");
    const frame = homeNodes().find((node) => node.type === "SearchKeyboardFrame")!;
    assert.equal(frame.props.iosBottomBar, undefined);
    const field = nodes(frame).find((node) => node.type === "SearchKeyboardFooter")!;
    assert.equal(field.props.closedPadding, dockInset + 8);
    assert.equal(field.props.openPadding, 8);
    return field.props.keyboardShown;
  };
  assert.equal(footerKeyboardShown(), false);
  assert.equal(renderedPage!.props.bottomClearance, 0);
  assert.equal(initialSummary(), undefined, "Search hides the balance cards");
  assert.equal(homeSwipe().props.enabled, false);
  retainedSwipe("pay");
  render();
  assert.equal(renderedPage!.props.direction, "all");
  const inputRef = input().props.ref;
  const inputInstance = inputRef.current;
  const expectSameInput = () => {
    assert.equal(homeNodes().filter((node) => node.type === "TextInput").length, 1);
    assert.equal(input().props.ref, inputRef, "keyboard preparation keeps the same input ref");
    assert.equal(
      input().props.ref.current,
      inputInstance,
      "keyboard preparation retains the native input instance",
    );
  };
  const layoutsBeforePreparation = scheduledKeyboardLayouts.length;
  assert.equal(input().props.onPressIn, undefined, "iOS adds no premature layout intent");
  input().props.onPress();
  render();
  assert.equal(footerKeyboardShown(), false, "iOS tap leaves keyboard motion to the native frame");
  input().props.onFocus();
  render();
  assert.equal(
    footerKeyboardShown(),
    false,
    "iOS focus does not run an independent keyboard animation",
  );
  expectSameInput();
  assert.equal(
    scheduledKeyboardLayouts.length,
    layoutsBeforePreparation,
    "early preparation adds no invented keyboard animation",
  );
  const showEvent = emitKeyboard("keyboardWillShow");
  assert.equal(
    scheduledKeyboardLayouts.length,
    layoutsBeforePreparation,
    "semantic will-show adds no JavaScript layout clock",
  );
  render();
  assert.equal(backupOffer(), undefined, "Search never mounts the backup offer");
  assert.equal(footerKeyboardShown(), true, "Opening the keyboard moves the search field above it");
  assert.equal(homeNodes().find((node) => node.type === "ToastHost")?.props.bottom, 12);
  assert.ok(homeNodes().some((node) => node.props.accessibilityLabel === "common.hideKeyboard"));
  assert.equal(
    homeNodes().some((node) => node.props.accessibilityLabel === "personAdd.new"),
    false,
  );
  input().props.onBlur();
  render();
  assert.equal(
    footerKeyboardShown(),
    true,
    "blur retains the search state while the native keyboard remains shown",
  );
  input().props.onFocus();
  render();
  expectSameInput();
  const hideEvent = emitKeyboard("keyboardWillHide");
  assert.equal(scheduledKeyboardLayouts.length, layoutsBeforePreparation);
  render();
  assert.equal(
    footerKeyboardShown(),
    false,
    "interactive will-hide clears search state even while the input remains focused",
  );
  const layoutsBeforeCancelledHide = scheduledKeyboardLayouts.length;
  emitKeyboard("keyboardDidShow");
  render();
  assert.equal(
    footerKeyboardShown(),
    true,
    "A cancelled interactive hide restores the search state",
  );
  assert.equal(
    scheduledKeyboardLayouts.length,
    layoutsBeforeCancelledHide,
    "Did-show reconciliation adds no second animation",
  );
  homeNodes()
    .find((node) => node.props.accessibilityLabel === "common.hideKeyboard")!
    .props.onPress();
  render();
  assert.equal(
    footerKeyboardShown(),
    true,
    "explicit dismissal waits for will-hide before clearing the search state",
  );
  expectSameInput();
  emitKeyboard("keyboardWillHide");
  emitKeyboard("keyboardDidHide");
  render();
  assert.equal(footerKeyboardShown(), false);
  assert.ok(rawInput());
  emitKeyboard("keyboardWillShow");
  render();
  assert.equal(
    footerKeyboardShown(),
    true,
    "a later native opening still updates semantic controls",
  );
  assert.equal(scheduledKeyboardLayouts.length, layoutsBeforePreparation);
  homeNodes()
    .find((node) => node.props.accessibilityLabel === "common.hideKeyboard")!
    .props.onPress();
  emitKeyboard("keyboardWillHide");
  render();
  inputInstance.focus();
  const blurCallsBeforeOldHide = nativeSearchBlurCalls;
  emitKeyboard("keyboardDidHide");
  render();
  assert.equal(
    inputInstance.isFocused(),
    true,
    "an old did-hide preserves refocus before the new native onFocus event",
  );
  assert.equal(
    nativeSearchBlurCalls,
    blurCallsBeforeOldHide,
    "old hide completion cannot issue a blur against the newly focused input",
  );
  input().props.onFocus();
  emitKeyboard("keyboardWillShow");
  render();
  assert.equal(footerKeyboardShown(), true, "the new keyboard session remains usable");
  expectSameInput();
  inputInstance.blur();
  emitKeyboard("keyboardWillHide");
  emitKeyboard("keyboardDidHide");
  render();
  assert.equal(footerKeyboardShown(), false);
  const closedMeasures = filterMeasurements;
  filterTrigger()!.props.onLayout();
  assert.ok(filterTrigger(), "Search keeps its filter button after keyboard dismissal");
  const footer = homeNodes().find((node) => node.props.testID === "search-footer")!;
  assert.ok(nodes(footer).includes(filterTrigger()!), "List options stay with the Search field");
  assert.equal(findAndAdd(), undefined, "The floating button is absent from Search");
  assert.equal(
    filterMeasurements,
    closedMeasures,
    "closed search does not measure filters during keyboard layout",
  );
  await openSearch();
  assert.equal(filterTrigger()!.props.accessibilityState.expanded, false);
  filterTrigger()!.props.onLayout();
  assert.equal(filterMeasurements, closedMeasures, "A closed popup needs no anchor measurement");
  const beforePopupScroll = homeScrollCalls().length;
  filterTrigger()!.props.onPress();
  render();
  const popup = homeNodes().find((node) => node.type === "HomeFilterPopover")!;
  assert.ok(popup.props.visible && popup.props.anchor);
  assert.ok(
    filterMeasurements > closedMeasures,
    "opening filters measures after the committed state",
  );
  assert.equal(
    popup.props.blurTarget,
    homeNodes().find((node) => node.type === "BlurTargetView")!.props.ref,
  );
  const blurredPage = homeNodes().find((node) => node.type === "BlurTargetView")!;
  assert.equal(blurredPage.props.accessibilityElementsHidden, true);
  assert.equal(blurredPage.props.importantForAccessibility, "no-hide-descendants");
  assert.equal(popup.props.viewport.topInset, 0);
  assert.equal(popup.props.below, false, "Search filters open above the bottom field");
  assert.equal(
    nodes(popup.props.children).find((node) => node.type === "CustomerListOptions")!.props
      .preference.sort,
    "recent",
    "Search controls expose the recent-activity default",
  );
  assert.notEqual(
    popup.props.children.type,
    "View",
    "Search adds no second filter content container",
  );
  assert.equal(
    nodes(popup.props.children).find((node) => node.type === "CustomerListOptions")!.props.embedded,
    true,
    "Search embeds the controls in the popup card",
  );
  assert.equal(popup.props.disabled, false, "the popup owns the controls' interaction gate");
  const sharpToggle = popup.props.renderToggle({
    onPress: popup.props.onDismiss,
    disabled: popup.props.disabled,
  });
  assert.equal(sharpToggle.props.testID, "home-filter-close-toggle");
  assert.equal(sharpToggle.props.accessibilityRole, "button");
  assert.equal(sharpToggle.props.accessibilityLabel, "customers.listOptions");
  assert.equal(sharpToggle.props.accessibilityState.expanded, true);
  assert.equal(
    sharpToggle.props.accessibilityState.selected,
    filterTrigger()!.props.accessibilityState.selected,
  );
  assert.equal(sharpToggle.props.disabled, false);
  assert.equal(
    sharpToggle.props.ref,
    undefined,
    "Only the original trigger owns anchor measurement",
  );
  assert.equal(sharpToggle.props.onLayout, undefined);
  const sharpStyle = flattenStyle(sharpToggle.props.style);
  assert.equal(sharpStyle.width, "100%");
  assert.equal(sharpStyle.height, "100%");
  assert.equal(sharpStyle.backgroundColor, colors.actionPrimary);
  assert.equal(
    homeScrollCalls().length,
    beforePopupScroll,
    "The filter popup never scrolls or reflows the list",
  );
  sharpToggle.props.onPress();
  render();
  assert.equal(
    homeNodes().find((node) => node.type === "BlurTargetView")!.props.importantForAccessibility,
    "auto",
    "closing filters restores navigation and customer accessibility",
  );
  assert.equal(initialSummary(), undefined, "Closing filters stays on Search");
  assert.equal(
    homeNodes().some((node) => node.type === "HomeFilterPopover"),
    false,
  );
  const persistedOptions = options();
  persistedOptions.props.onChange({ ...persistedOptions.props.preference, group: ["g"] });
  input().props.onChangeText("Cyrus");
  render();
  const retainedTrigger = filterTrigger()!;
  deferFilterMeasurement = true;
  filterTrigger()!.props.onLayout();
  assert.equal(pendingFilterMeasurements.length, 1);
  homeNodes()
    .find((node) => node.props.accessibilityLabel === "common.hideKeyboard")!
    .props.onPress();
  emitKeyboard("keyboardWillHide");
  emitKeyboard("keyboardDidHide");
  render();
  assert.ok(filterTrigger(), "Open filters retain their trigger after the keyboard hides");
  assert.equal(
    homeNodes().some((node) => node.type === "HomeFilterPopover"),
    true,
    "Hiding the keyboard leaves the filters open",
  );
  homeNodes()
    .find((node) => node.type === "HomeFilterPopover")!
    .props.onDismiss();
  render();
  assert.ok(filterTrigger());
  const measurementsAfterClose = filterMeasurements;
  retainedTrigger.props.onLayout();
  render();
  assert.equal(
    filterMeasurements,
    measurementsAfterClose,
    "Closed filters ignore retained measurements",
  );
  assert.equal(
    homeNodes().some((node) => node.type === "HomeFilterPopover"),
    false,
  );
  await openSearch();
  assert.equal(filterTrigger()!.props.accessibilityState.expanded, false);
  assert.equal(
    homeNodes().some((node) => node.type === "HomeFilterPopover"),
    false,
    "Reopening search starts with its popup closed",
  );
  deferFilterMeasurement = false;
  for (const complete of pendingFilterMeasurements.splice(0)) complete();
  render();
  assert.equal(
    homeNodes().some((node) => node.type === "HomeFilterPopover"),
    false,
    "An old native measurement cannot reopen filters in the next search session",
  );
  assert.equal(input().props.value, "Cyrus", "Closing search preserves its query");
  assert.deepEqual(
    options().props.preference.group,
    ["g"],
    "Chosen filters survive search closure",
  );
  assert.deepEqual(searchIds(), ["c"]);
  options().props.onChange(customerList.DEFAULT_CUSTOMER_LIST);
  input().props.onChangeText("");
  render();
  homeNodes()
    .find((node) => node.type === "HomeFilterPopover")!
    .props.onDismiss();
  render();
  deferFilterMeasurement = true;
  filterTrigger()!.props.onPress();
  render();
  assert.equal(pendingFilterMeasurements.length, 1);
  filterTrigger()!.props.onPress();
  render();
  deferFilterMeasurement = false;
  pendingFilterMeasurements.shift()!();
  render();
  assert.equal(
    homeNodes().some((node) => node.type === "HomeFilterPopover"),
    false,
    "a delayed native measurement cannot reopen dismissed filters",
  );
  assert.equal(options().props.amountSortAvailable, true);
  options().props.onChange({ ...options().props.preference, sort: "amount_desc" });
  render();
  const clearFilters = () =>
    homeNodes().find((node) => node.props.accessibilityLabel === "search.clearAll");
  for (const sort of [
    "name_asc",
    "name_desc",
    "date_asc",
    "outstanding_name",
    "amount_asc",
    "amount_desc",
  ] as const) {
    options().props.onChange({ ...options().props.preference, sort });
    render();
    assert.equal(clearFilters(), undefined, "Sorting alone is not a clearable filter");
    assert.deepEqual(
      renderedPage!.props.controls.props.children
        .filter(Boolean)
        .map((node: UINode) => node.props.testID),
      ["search-actions"],
      "Sort-only lists show New customer with no empty filter gap",
    );
    assert.equal(filterCount(), undefined, "Sorting alone adds no customer count");
    assert.equal(options().props.preference.sort, sort);
  }
  input().props.onChangeText("Cyrus");
  render();
  assert.equal(clearFilters(), undefined, "A query alone has no duplicate Clear all control");
  homeNodes()
    .find((node) => node.props.accessibilityLabel === "search.clearQuery")!
    .props.onPress();
  render();
  assert.equal(input().props.value, "");
  assert.equal(options().props.preference.sort, "amount_desc", "Clearing a query preserves sort");
  input().props.onChangeText("  ");
  render();
  assert.equal(clearFilters(), undefined, "Whitespace does not make sort-only lists filtered");
  input().props.onChangeText("");
  options().props.onChange({ ...options().props.preference, group: ["g"] });
  render();
  const retainedClearFilters = clearFilters()!.props.onPress;
  assert.ok(clearFilters(), "Actual group filters remain clearable with a custom sort");
  assert.equal(filterCount(), undefined, "A group alone adds no balance-filter count");
  options().props.onChange({ ...options().props.preference, group: "all" });
  render();
  assert.equal(clearFilters(), undefined);
  retainedClearFilters();
  render();
  assert.equal(
    options().props.preference.sort,
    "amount_desc",
    "A removed Clear control cannot reset a sort-only preference",
  );
  homeNodes()
    .find((node) => node.type === "HomeFilterPopover")!
    .props.onDismiss();
  emitKeyboard("keyboardDidHide");
  render();
  showTab("home");
  const savedAmountOrder = metadata.get("customer_home:account-a:vault-a");
  const mixedCurrencyPeople = people.map((person) =>
    person.id === "a"
      ? {
          ...person,
          currency_balances: [
            { ...person, currency: "AFN" },
            { ...person, currency: "USD", balance: -100 },
          ],
        }
      : person,
  );
  peopleByCurrency.set("AFN", mixedCurrencyPeople);
  await reload();
  await flush();
  const fullBookBalances = initialSummary().props.balances;
  await enterSearch();
  assert.equal(options().props.amountSortAvailable, false);
  assert.equal(
    options().props.preference.sort,
    "recent",
    "A saved amount order has a safe fallback",
  );
  assert.equal(
    metadata.get("customer_home:account-a:vault-a"),
    savedAmountOrder,
    "Loading another currency does not rewrite saved preferences",
  );
  let filterListReads = listRequests.length;
  scrollHome(240);
  const directionOptions = options();
  directionOptions.props.onChange({ ...directionOptions.props.preference, direction: "collect" });
  render();
  assert.deepEqual(searchIds(), ["a", "c"], "Collect matches a positive balance in any currency");
  assert.equal(homeScrollCalls().at(-1)!.y, 0, "Changing balance direction resets the list scroll");
  scrollHome(0); // Native scrollTo reports its new position through onScroll.
  assert.equal(resultCounts().length, 0, "A balance filter alone adds no search-result count");
  assert.equal(filterCount()!.props.children, 2, "Collect counts each matching customer once");
  assert.equal(flattenStyle(filterCount()!.props.style).fontSize, 12);
  assert.equal(filterCount()!.props.accessibilityLabel, "customers.filteredCount.other");
  assert.equal(flattenStyle(filterCountHeader().props.style).flexDirection, "row");
  assert.equal(flattenStyle(filterCountHeader().props.style).justifyContent, "space-between");
  let headingChildren = [filterCountHeader().props.children].flat().filter(Boolean);
  assert.equal(headingChildren[0].props.accessibilityLabel, "search.clearAll");
  assert.equal(headingChildren.at(-1)!.props.testID, "customer-filter-count");
  fixtureRTL = true;
  render();
  assert.equal(flattenStyle(filterCountHeader().props.style).flexDirection, "row-reverse");
  headingChildren = [filterCountHeader().props.children].flat().filter(Boolean);
  assert.equal(headingChildren[0].props.accessibilityLabel, "search.clearAll");
  assert.equal(headingChildren.at(-1)!.props.testID, "customer-filter-count");
  fixtureRTL = false;
  render();
  assert.equal(listRequests.length, filterListReads, "Filtering Search needs no extra storage reads");
  await returnToFilteredHome();
  assert.deepEqual(searchIds(), ["a", "c"], "Home uses the direction selected in Search");
  assert.deepEqual(
    initialSummary().props.balances,
    fullBookBalances,
    "Cards retain full-book totals",
  );
  await enterSearch();
  filterListReads = listRequests.length;
  options().props.onChange({ ...options().props.preference, direction: "pay" });
  render();
  assert.deepEqual(searchIds(), ["a", "b"], "A mixed-currency customer also matches To pay");
  assert.equal(
    filterCount()!.props.children,
    2,
    "Pay counts unique customers across currency rows",
  );
  assert.equal(
    searchRows()[0].props.person.currency_balances.length,
    2,
    "Direction filters preserve all the customer's currency balances",
  );
  assert.equal(JSON.parse(metadata.get("customer_home:account-a:vault-a")!).direction, "pay");
  input().props.onChangeText("Ahmad");
  render();
  assert.deepEqual(searchIds(), ["a"], "Search and direction filters compose");
  assert.equal(filterCount(), undefined, "A direction filter does not duplicate the search count");
  assert.equal(resultCounts().length, 1);
  assert.equal(
    options().props.amountSortAvailable,
    false,
    "Search cannot enable cross-currency sorting",
  );
  input().props.onChangeText("");
  options().props.onChange({ ...options().props.preference, group: ["g"] });
  render();
  assert.deepEqual(searchIds(), []);
  assert.equal(
    filterCount()!.props.children,
    0,
    "An empty direction/group match shows zero customers",
  );
  assert.equal(filterCount()!.props.accessibilityLabel, "customers.filteredCount.other");
  assert.equal(renderedPage!.props.filtered, true);
  assert.ok(
    homeNodes().some(
      (node) => node.type === "EmptyState" && node.props.title === "customers.noResults",
    ),
    "An empty balance/group match shows filtered results rather than the new-book welcome",
  );
  const balanceChip = homeNodes().find(
    (node) => node.props.accessibilityHint === "customers.balanceFilter.clear",
  )!;
  assert.equal(balanceChip.props.accessibilityLabel, "customers.balanceFilter.pay");
  balanceChip.props.onPress();
  render();
  assert.deepEqual(searchIds(), ["c"], "Clearing direction retains the chosen group");
  assert.equal(options().props.preference.direction, "all");
  assert.equal(
    filterCount(),
    undefined,
    "Clearing direction hides the count while keeping its group",
  );
  assert.equal(
    listRequests.length,
    filterListReads,
    "Direction changes need no extra storage reads",
  );
  options().props.onChange({ ...options().props.preference, group: "all", direction: "pay" });
  render();
  await reload();
  await flush();
  assert.deepEqual(searchIds(), ["a", "b"], "Reload retains this account/book's balance filter");
  homeNodes()
    .find((node) => node.props.accessibilityLabel === "search.clearAll")!
    .props.onPress();
  render();
  assert.deepEqual(searchIds(), ["a", "b", "c"]);
  assert.deepEqual(options().props.preference, customerList.DEFAULT_CUSTOMER_LIST);
  assert.equal(filterCount(), undefined, "Clear all removes the filtered-customer count");
  // The popup filters the existing all-currency snapshot; it does not change
  // the default currency, top cards, or whole-contact selection/removal scope.
  await returnToFilteredHome();
  const currencyRichPeople = people.map((person) => {
    const afn = { ...person, currency: "AFN" };
    if (person.id === "a")
      return {
        ...afn,
        currency_balances: [
          { ...afn, tab_id: "joined-afn", tab_closed_at: null, tab_other_joined: 1 },
          {
            ...person,
            currency: "USD",
            balance: -100,
            selection_totals: {
              currency: "USD",
              debtCount: 0,
              creditCount: 1,
              debtMinor: 0,
              creditMinor: 10000,
            },
          },
        ],
      };
    if (person.id === "c")
      return {
        ...afn,
        currency_balances: [
          afn,
          {
            ...person,
            currency: "USD",
            balance: 5,
            selection_totals: {
              currency: "USD",
              debtCount: 1,
              creditCount: 0,
              debtMinor: 500,
              creditMinor: 0,
            },
          },
        ],
      };
    return {
      ...afn,
      currency_balances: [
        afn,
        {
          ...person,
          currency: "GBP",
          balance: 0,
          selection_totals: {
            currency: "GBP",
            debtCount: 1,
            creditCount: 1,
            debtMinor: 4000,
            creditMinor: 4000,
          },
        },
      ],
    };
  });
  enabledCurrencies = ["AFN", "JPY"];
  scopedCreditPolicies.set("AFN", { c: { limit: 10 } });
  scopedCreditPolicies.set("USD", { c: { limit: 10 } });
  peopleByCurrency.set("AFN", currencyRichPeople);
  await reload();
  await flush();
  const fullCurrencyCards = initialSummary().props.balances;
  const fullCurrencyPeople = initialSummary().props.people;
  await enterSearch();
  assert.deepEqual(
    [...options().props.currencies].sort(),
    ["AFN", "GBP", "JPY", "USD"],
    "choices include unused enabled and disabled historical currencies",
  );
  assert.equal(searchRows().find((row) => row.props.person.id === "c")!.props.creditStatus, "over");
  options().props.onChange({ ...options().props.preference, direction: "collect" });
  render();
  assert.deepEqual(searchIds(), ["a", "c"]);
  assert.equal(
    filterCount()!.props.children,
    2,
    "A customer with two collectible currency rows contributes one customer to the count",
  );
  options().props.onChange({ ...options().props.preference, currency: "JPY" });
  render();
  assert.deepEqual(searchIds(), []);
  assert.equal(
    filterCount()!.props.children,
    0,
    "A collect filter with no currency matches shows zero",
  );
  options().props.onChange(customerList.DEFAULT_CUSTOMER_LIST);
  render();
  options().props.onChange({
    ...options().props.preference,
    currency: "USD",
    direction: "pay",
    sort: "name_asc",
    group: ["g"],
  });
  render();
  await returnToFilteredHome();
  assert.equal(homeSwipe().props.direction, "pay");
  assert.equal(homeSwipe().props.enabled, true);
  // The shared gesture resolves a repeated-side drag to "all" before calling Home.
  homeSwipe().props.onDirectionChange("all");
  render();
  assert.equal(renderedPage!.props.direction, "all");
  assert.equal(renderedPage!.props.directionCurrencyKey, "[]");

  assert.equal(
    JSON.parse(metadata.get("customer_home:account-a:vault-a")!).sort,
    "name_asc",
    "Swipe reset preserves a compatible sort",
  );
  assert.deepEqual(JSON.parse(metadata.get("customer_home:account-a:vault-a")!).group, ["g"]);
  assert.deepEqual(searchIds(), ["c"]);
  assert.deepEqual(initialSummary().props.balances, fullCurrencyCards);
  assert.deepEqual(initialSummary().props.people, fullCurrencyPeople);
  homeSwipe().props.onDirectionChange("collect");
  render();
  assert.equal(renderedPage!.props.direction, "collect");
  homeSwipe().props.onDirectionChange("all");
  render();
  assert.equal(renderedPage!.props.direction, "all", "Both repeated sides restore all directions");

  await enterSearch();
  options().props.onChange(customerList.DEFAULT_CUSTOMER_LIST);
  render();
  const currencyReadCount = listRequests.length;
  const currencyBar = bar()?.props.active;
  options().props.onChange({ ...options().props.preference, currency: "USD", sort: "amount_desc" });
  render();
  assert.equal(
    selectedCurrency,
    "AFN",
    "a currency filter does not change the book default/view scope",
  );
  assert.equal(bar()?.props.active, currencyBar);
  assert.deepEqual(searchIds(), ["a", "c"], "USD amount order compares only actual USD rows");
  assert.equal(filterCount(), undefined, "A currency filter alone adds no balance-filter count");
  assert.deepEqual(
    searchRows().map((row) => row.props.person.balance),
    [-100, 5],
  );
  assert.ok(
    searchRows().every(
      (row) =>
        row.props.person.currency_balances.length === 1 &&
        row.props.person.currency_balances[0].currency === "USD",
    ),
  );
  assert.equal(
    searchRows()[0].props.sharedStatus,
    "joined",
    "an AFN shared identity remains visible beside private USD amounts",
  );
  assert.equal(
    searchRows()[1].props.creditStatus,
    "none",
    "USD credit status does not inherit an AFN excess",
  );
  assert.equal(options().props.amountSortAvailable, true);
  assert.equal(listRequests.length, currencyReadCount, "Currency filtering needs no extra people read");
  await returnToFilteredHome();
  assert.deepEqual(initialSummary().props.balances, fullCurrencyCards);
  assert.deepEqual(
    initialSummary().props.people,
    fullCurrencyPeople,
    "top cards retain the unfiltered snapshot",
  );
  await enterSearch();
  options().props.onChange({ ...options().props.preference, direction: "collect" });
  render();
  assert.deepEqual(searchIds(), ["c"], "AFN collect cannot make a USD payable match collect");
  assert.equal(filterCount()!.props.children, 1);
  assert.equal(filterCount()!.props.accessibilityLabel, "customers.filteredCount.one");
  options().props.onChange({ ...options().props.preference, direction: "pay" });
  render();
  assert.deepEqual(searchIds(), ["a"]);
  assert.equal(
    filterCount()!.props.children,
    1,
    "The count updates with combined currency/direction filters",
  );
  assert.equal(
    resultCounts().length,
    0,
    "currency and direction alone add no matching-query count",
  );
  options().props.onChange({ ...options().props.preference, direction: "all" });
  render();
  await returnToFilteredHome();
  const selectionReadCount = listRequests.length;
  const beforeSelectionSwipe = homeSwipe().props.onDirectionChange;
  startFromContactMenu();
  const selectedCurrencyPreference = JSON.parse(metadata.get("customer_home:account-a:vault-a")!);
  beforeSelectionSwipe("all");
  render();
  assert.equal(homeSwipe().props.enabled, false);
  assert.equal(toolbar().props.count, 1, "A retained list swipe preserves contact selection");
  assert.deepEqual(
    JSON.parse(metadata.get("customer_home:account-a:vault-a")!),
    selectedCurrencyPreference,
    "Selection rejects a retained swipe that would remove its currency filter",
  );
  assert.deepEqual(
    toolbar().props.financialSummaries.map((row: any) => [
      row.currency,
      row.summary.collect,
      row.summary.pay,
    ]),
    [
      ["AFN", 100, 0],
      ["USD", 0, 100],
    ],
    "selection still reports every currency on the selected whole contact",
  );
  const cyrus = searchRows().find((row) => row.props.person.id === "c")!;
  cyrus.props.onPress(cyrus.props.person);
  render();
  const currencyRemoval = await askRemove();
  assert.equal(
    currencyRemoval.description,
    "Ahmad\nremoveOwed(100 AFN)\nremoveYouOwe(100 USD)\nreviewHidden\n" +
      "Cyrus\nremoveOwed(30 AFN)\nremoveOwed(5 USD)\nselection.removeContactsDescription",
    "removal remains whole-contact, not a currency-specific ledger deletion",
  );
  list.changeReview(777);
  currencyRemoval.onConfirm();
  await flush();
  const changedReview = removalDialog().props;
  assert.ok(changedReview.visible && changedReview.scrollable);
  assert.match(changedReview.description, /^reviewChanged\nAhmad\nremoveOwed\(777 AFN\)/);
  assert.match(changedReview.description, /Cyrus/);
  assert.deepEqual([archived, emptied, [...choices.hidden]], [[], [], []]);
  currencyRemoval.onConfirm();
  await flush();
  assert.ok(removalDialog().props.visible, "An earlier answer cannot approve new money");
  changedReview.onCancel();
  render();
  toolbar().props.onClose();
  render();
  assert.equal(
    listRequests.length,
    selectionReadCount,
    "Selection needs no extra people read",
  );
  // An account with the other side can't be removed: it leaves this list only, without
  // a question, and Undo brings it back.
  startFromContactMenu();
  toolbar().props.actions[0].onPress();
  await flush();
  assert.deepEqual([archived, emptied, [...choices.hidden]], [[], [], ["a"]]);
  assert.deepEqual(
    said.map((message) => message.text),
    ["hidden(Ahmad)"],
  );
  assert.equal(toolbar(), undefined);
  assert.ok(!searchIds().includes("a"));
  assert.deepEqual(hiddenIds(), ["a"], "The fold at the end has it at once");
  assert.equal(await said.pop()!.undo.run(), true);
  await flush();
  assert.ok(searchIds().includes("a"));
  assert.deepEqual(hiddenIds(), []);
  assert.equal(JSON.parse(metadata.get("customer_home:account-a:vault-a")!).currency, "USD");
  await reload();
  await flush();
  await enterSearch();
  assert.equal(
    options().props.preference.currency,
    "USD",
    "the per-Kaata currency choice survives refresh",
  );
  options().props.onChange({
    ...options().props.preference,
    currency: ["USD", "GBP"],
    sort: "amount_asc",
  });
  render();
  assert.deepEqual(options().props.preference.currency, ["GBP", "USD"]);
  assert.equal(
    options().props.preference.sort,
    "recent",
    "selecting several currencies cannot compare unlike amounts",
  );
  assert.equal(options().props.amountSortAvailable, false);
  assert.deepEqual(new Set(searchIds()), new Set(["a", "b", "c"]));
  assert.equal(searchIds().length, 3, "customers matching several currencies appear only once");
  assert.ok(
    searchRows().every((row) =>
      row.props.person.currency_balances.every((balance: any) =>
        ["GBP", "USD"].includes(balance.currency),
      ),
    ),
  );
  assert.equal(
    searchRows().find((row) => row.props.person.id === "c")!.props.creditStatus,
    "none",
    "unselected AFN cannot contribute a credit warning",
  );
  await returnToFilteredHome();
  assert.deepEqual(initialSummary().props.balances, fullCurrencyCards);
  assert.ok(
    homeNodes().some(
      (node) =>
        node.props.accessibilityHint === "customers.currencyFilter.clear" &&
        node.props.accessibilityLabel.includes("GBP") &&
        node.props.accessibilityLabel.includes("USD"),
    ),
  );
  await enterSearch();
  options().props.onChange({ ...options().props.preference, direction: "collect" });
  render();
  assert.deepEqual(searchIds(), ["c"]);
  options().props.onChange({ ...options().props.preference, direction: "pay" });
  render();
  assert.deepEqual(searchIds(), ["a"]);
  options().props.onChange({ ...options().props.preference, direction: "all" });
  render();
  await reload();
  await flush();
  assert.deepEqual(
    options().props.preference.currency,
    ["GBP", "USD"],
    "several selected currencies survive refresh without becoming All",
  );
  options().props.onChange({ ...options().props.preference, currency: "USD", sort: "amount_asc" });
  render();
  assert.equal(
    options().props.amountSortAvailable,
    true,
    "returning to a single selected currency enables amount order",
  );
  assert.deepEqual(searchIds(), ["c", "a"]);
  options().props.onChange({ ...options().props.preference, direction: "collect", group: ["g"] });
  render();
  homeNodes()
    .find((node) => node.props.accessibilityHint === "customers.currencyFilter.clear")!
    .props.onPress();
  render();
  assert.equal(options().props.preference.currency, undefined);
  assert.deepEqual(options().props.preference.group, ["g"]);
  assert.equal(
    options().props.preference.direction,
    "collect",
    "clearing only currency preserves other filters",
  );
  assert.equal(options().props.amountSortAvailable, false);
  assert.equal(
    options().props.preference.sort,
    "recent",
    "All currencies safely falls back from amount order",
  );
  options().props.onChange({
    ...options().props.preference,
    currency: "JPY",
    group: "all",
    direction: "all",
  });
  render();
  assert.deepEqual(searchIds(), [], "unused enabled currency never manufactures zero balances");
  assert.ok(
    homeNodes().some(
      (node) => node.type === "EmptyState" && node.props.title === "customers.noResults",
    ),
  );
  homeNodes()
    .find((node) => node.props.accessibilityLabel === "search.clearAll")!
    .props.onPress();
  render();
  assert.deepEqual(options().props.preference, customerList.DEFAULT_CUSTOMER_LIST);
  await returnToFilteredHome();
  assert.deepEqual(initialSummary().props.balances, fullCurrencyCards);
  const unknownCreditPeople = currencyRichPeople.map((person) =>
    person.id === "c"
      ? {
          ...person,
          currency_balances: person.currency_balances.map((row) =>
            row.currency === "USD"
              ? {
                  ...row,
                  balance: 999,
                  tab_unsynced: 1,
                  tab_id: "unknown-usd",
                  tab_closed_at: null,
                  tab_other_joined: 1,
                }
              : row,
          ),
        }
      : person,
  );
  peopleByCurrency.set("AFN", unknownCreditPeople);
  await reload();
  await flush();
  await enterSearch();
  options().props.onChange({ ...options().props.preference, currency: "USD" });
  render();
  const unknownCreditRow = searchRows().find((row) => row.props.person.id === "c")!;
  assert.equal(unknownCreditRow.props.person.tab_unsynced, 1);
  assert.equal(
    unknownCreditRow.props.creditStatus,
    "none",
    "an unknown shared USD balance cannot trigger a stale over-limit warning",
  );
  options().props.onChange(customerList.DEFAULT_CUSTOMER_LIST);
  render();
  enabledCurrencies = ["AFN"];
  scopedCreditPolicies.clear();
  await returnToFilteredHome();
  peopleByCurrency.delete("AFN");
  await reload();
  await flush();
  await settledHomeAccounts();
  extraCurrencyBalances = [{ currency: "USD", collect: 20, pay: 0, pending: false }];
  await reload();
  await flush();
  assert.deepEqual(
    initialSummary().props.balances,
    currencyBalances(initialSummary().props.people, "AFN"),
    "Totals use the same unfiltered customer snapshot without a second set of currency reads",
  );
  assert.equal(initialSummary().props.onCurrencyChange, undefined);
  assert.equal(resultCounts().length, 0, "An empty homepage query has no matching-customer count");
  assert.equal(filterCount(), undefined, "The unfiltered home has no customer count");
  const homeKey = renderedPage!.key;
  const homeRef = renderedPage!.props.scrollRef;
  const refresh = () => homeScroll().props.refreshControl.props;
  assert.equal(refresh().refreshing, false);
  const beforeRefresh = listRequests.length;
  const beforeGold = goldRefreshes;
  const refreshGate = deferred<string>();
  nextRefresh = refreshGate.promise;
  const firstPull = refresh().onRefresh();
  void refresh().onRefresh();
  render();
  assert.equal(refresh().refreshing, true);
  assert.equal(cloudRequests, 1, "Repeated pulls share one refresh");
  assert.equal(goldRefreshes, beforeGold + 1, "one membership refresh per pull");
  refreshGate.resolve("updated");
  await firstPull;
  await flush();
  assert.equal(refresh().refreshing, false);
  assert.equal(listRequests.length, beforeRefresh + 1, "Read the ledger after the cloud cycle");
  nextRefresh = Promise.resolve("offline");
  const visibleBeforeOffline = searchIds();
  await refresh().onRefresh();
  await flush();
  assert.deepEqual(toasts.pop(), { message: "menu.sync.offline", kind: "info" });
  assert.deepEqual(searchIds(), visibleBeforeOffline);
  let queued = 0;
  const missing = () =>
    homeNodes().find(
      (node) => node.type === "ConfirmDialog" && node.props.title === "home.missingBooksTitle",
    )!.props;
  nextRefresh = Promise.resolve({
    status: "updated",
    offer: {
      accountId: account,
      count: 1,
      queue: async () => {
        queued++;
      },
    },
  });
  await refresh().onRefresh();
  await flush();
  const cancelledOffer = missing();
  assert.equal(cancelledOffer.visible, true);
  cancelledOffer.onCancel();
  cancelledOffer.onConfirm();
  await flush();
  assert.equal(queued, 0, "a cancelled download stays cancelled");
  await refresh().onRefresh();
  await flush();
  nextRefresh = Promise.resolve("updated");
  const acceptedOffer = missing();
  acceptedOffer.onConfirm();
  acceptedOffer.onConfirm();
  await flush();
  assert.equal(queued, 1, "only one download for a double tap");
  assert.equal(missing().visible, false);
  assert.equal(homeScroll().props.bounces, true);
  assert.equal(homeScroll().props.alwaysBounceVertical, true);
  assert.equal(homeScroll().props.overScrollMode, "always");
  assert.equal(homeScroll().props.keyboardShouldPersistTaps, "always");
  const originalScopeScroll = renderedPage!.props.onScrollOffset;
  assert.equal(renderedPage!.props.initialScrollY, 0);
  assert.deepEqual(homeScrollCalls().at(-1), { ref: homeRef, y: 0, animated: false });
  scrollHome(128);
  const beforeOrdinaryScroll = homeScrollCalls().length;
  render();
  assert.equal(
    homeScrollCalls().length,
    beforeOrdinaryScroll,
    "Ordinary layout never restores an old offset",
  );
  assert.equal(renderedPage!.props.initialScrollY, 128);
  homeRows()
    .find((row) => row.props.person.id === "b")!
    .props.onPress(people[1]);
  assert.deepEqual(
    navigations,
    [{ pathname: "/person/[id]", params: { id: "b" } }],
    "A pay contact opens directly beside collect contacts",
  );
  navigations.length = 0;
  await enterSearch();
  input().props.onChangeText("   ");
  render();
  assert.equal(resultCounts().length, 0, "Whitespace has no matching-customer count");
  assert.equal(filterCount(), undefined, "Whitespace without a balance direction has no count");
  input().props.onChangeText("Cyrus");
  render();
  assert.deepEqual(searchIds(), ["c"]);
  assert.equal(resultCounts().length, 0, "A query alone has no extra filter heading");
  input().props.onChangeText("");
  render();
  assert.equal(resultCounts().length, 0, "Clearing the query removes its result count");
  await reload();
  await flush();
  assert.deepEqual(searchIds(), ["a", "b", "c"], "Background refresh preserves the inline results");
  assert.equal(meshImports, 0, "Closed settings never imports the mesh status module");
  assert.equal(meshSubscriptions, 0, "Closed settings owns no peer listener");
  assert.equal(meshSnapshots, 0, "Closed settings reads no peer snapshot");
  showTab("home");
  const settings = () => homeNodes().find((n) => n.type === "ProfileSettingsSheet");
  const expectProfile = (focused: boolean) => {
    const screen = settings();
    assert.ok(screen);
    assert.equal(homeNodes().filter((n) => n.type === "ProfileSettingsSheet").length, 1);
    assert.equal(screen.props.visible, true);
    assert.equal(screen.props.focused, focused);
    assert.equal(screen.props.bottomClearance, 94);
    assert.equal(bar()?.props.active, "profile");
    assert.match(
      screen.props.gravatar,
      /^https:\/\/gravatar\.com\/avatar\/84059b07d4be67b806386c0aad8070a23f18836bbaae342275dc0a83414c32ee\?/,
      "The signed-in address is trimmed and lowercased before hashing",
    );
    assert.equal(screen.props.gravatar, bar()?.props.gravatar);
    assert.equal(screen.props.signedInUser.picture_url, bar()?.props.picture);
    assert.equal(findAndAdd(), undefined);
    assert.equal(homeRows().length, 0);
    assert.equal(sponsorAd(), undefined);
    return screen.props;
  };
  const openSettings = () => {
    assert.equal(settings(), undefined);
    const before = navigations.length;
    const open = bar()!.props.onSelect;
    open("profile");
    open("profile");
    render();
    showTab("profile");
    assert.equal(navigations.length, before, "Repeated Profile taps never push a route");
    return expectProfile(true);
  };
  const closeSettings = () => {
    settings()!.props.onDismiss();
    render();
    assert.equal(settings(), undefined);
    assert.equal(bar()?.props.active, "home");
  };
  backClock += 5000;
  sponsorPlacement = sponsorFixture;
  hasGold = false;
  render();
  assert.equal(homeNodes().some((node) => node.type === "SponsorSlot"), false,
    "An answer five seconds after the customers cannot take space");
  showTab("transactions");
  showTab("home");
  expectSponsorInteraction(true);
  const profileSponsorContext = sponsorContext;
  assert.ok(profileSponsorContext);
  openSettings();
  await flush();
  assert.equal(sponsorContext, profileSponsorContext, "Profile keeps the same ad decision scope");
  assert.equal(sponsorButton(), undefined, "Profile does not display the Home sponsor button");
  assert.equal(meshImports, 1);
  assert.equal(meshSubscriptions, 1);
  assert.equal(meshListeners.size, 1);
  assert.equal(meshSnapshots, 1);
  assert.equal(expectProfile(true).activePeers, 3);
  const firstPeerCallback = meshCallbacks[0];
  firstPeerCallback({ activePeers: 9 });
  render();
  const activeProfile = expectProfile(true);
  assert.equal(activeProfile.activePeers, 9, "Open Profile receives live peer status");
  activeProfile.onNavigate("/guide");
  assert.deepEqual(navigations, ["/guide"], "Only the child page opens on the stack");
  homeFocused = false;
  homeFocusEpoch++;
  await flush();
  expectProfile(false);
  assert.equal(
    sponsorContext,
    profileSponsorContext,
    "Behind another screen the ads stay in place; the hook stops asking by itself",
  );
  assert.equal(meshRemovals, 1);
  assert.equal(meshListeners.size, 0, "Profile suspends its peer listener behind child screens");
  firstPeerCallback({ activePeers: 77 });
  activeProfile.onDismiss();
  activeProfile.onManageCurrentKaata();
  activeProfile.onNavigate("/guide");
  render();
  assert.notEqual(expectProfile(false).activePeers, 77);
  assert.deepEqual(navigations, ["/guide"], "Blurred Profile ignores retained navigation");
  navigations.length = 0;
  meshSnapshotPeers = 4;
  homeFocused = true;
  homeFocusEpoch++;
  await flush();
  assert.equal(expectProfile(true).activePeers, 4, "Returning refreshes the Profile snapshot");
  assert.equal(meshSubscriptions, 2);
  assert.equal(meshListeners.size, 1);
  assert.equal(meshSnapshots, 2);
  closeSettings();
  expectSponsorInteraction(true);
  sponsorPlacement = null;
  hasGold = true;
  render();
  assert.equal(meshListeners.size, 0, "Leaving Profile removes its peer listener immediately");
  assert.equal(meshRemovals, 2);
  firstPeerCallback({ activePeers: 77 });
  await flush();
  assert.equal(settings(), undefined);
  assert.equal(meshImports, 2, "Home never reimports the peer status module");

  const lateMesh = deferred<any>();
  meshImportPending = lateMesh;
  const staleProfile = openSettings();
  await settleUI();
  assert.equal(meshImports, 3);
  assert.equal(meshSubscriptions, 2, "An unresolved import cannot subscribe early");
  showTab("dashboard");
  assert.equal(settings(), undefined);
  staleProfile.onDismiss();
  staleProfile.onNavigate("/sign-in");
  staleProfile.onManageCurrentKaata();
  render();
  assert.equal(bar()!.props.active, "dashboard");
  assert.deepEqual(navigations, [], "Old Profile callbacks cannot navigate from another tab");
  lateMesh.resolve(meshMock);
  meshImportPending = null;
  await flush();
  assert.equal(meshSubscriptions, 2, "An import resolving after close never subscribes");
  assert.equal(meshSnapshots, 2, "An import resolving after close never reads a stale snapshot");
  assert.equal(meshListeners.size, 0);

  meshSnapshotPeers = 5;
  openSettings();
  await flush();
  assert.equal(meshImports, 4);
  assert.equal(meshSubscriptions, 3);
  assert.equal(meshSnapshots, 3);
  assert.equal(meshListeners.size, 1);
  assert.equal(expectProfile(true).activePeers, 5);
  firstPeerCallback({ activePeers: 88 });
  render();
  assert.equal(
    expectProfile(true).activePeers,
    5,
    "An old listener cannot overwrite reopened Profile",
  );
  meshCallbacks.at(-1)!({ activePeers: 8 });
  render();
  assert.equal(expectProfile(true).activePeers, 8);
  assert.equal([...backHandlers][0](), true, "Android Back leaves Profile without exiting Home");
  render();
  assert.equal(bar()!.props.active, "home");
  assert.equal(settings(), undefined);
  assert.equal(meshListeners.size, 0);
  assert.equal(meshRemovals, 3);
  assert.equal(toolbar(), undefined);
  for (const row of nodes(tree).filter((node) => node.type === "PersonRow"))
    assert.ok(!row.props.selecting, "Homepage rows have no selection checkboxes");
  assert.equal(bar()?.props.useCase, "inventory", "Existing installs keep the same dock");
  {
    const profile = () => homeNodes().find((node) => node.type === "ProfileSettingsSheet")!;
    showTab("profile");
    for (unsent of [2, null, 0]) {
      await profile().props.onSignOut();
      render();
      const dialog = homeNodes().find((node) =>
        node.type === "ConfirmDialog" && node.props.title === "menu.account.signOut.confirm.title")!;
      assert.equal(dialog.props.visible, true);
      assert.equal(dialog.props.description.includes("menu.account.signOut.confirm.unsent"), unsent === 2);
      assert.equal(dialog.props.description.includes("account.differentAccount.unchecked"), unsent === null);
      dialog.props.onCancel();
      render();
    }
    const choose = async (next: string) => {
      showTab("profile");
      await profile().props.onChangeUseCase(next);
      render();
      assert.equal(bar()?.props.active, "profile");
      assert.equal(bar()?.props.useCase, next);
      assert.equal(profile().props.useCase, next);
      assert.equal(metadata.get("kaata_use"), next);
    };
    const oldBar = bar()!;
    const staleRead = blockNextListRead();
    const refresh = reload();
    await choose("personal");
    staleRead.resolve(storedPeople);
    await refresh;
    render();
    assert.equal(bar()?.props.useCase, "personal", "A late refresh cannot revert a saved choice");
    oldBar.props.onSelect("inventory");
    render();
    assert.equal(bar()?.props.active, "profile", "A stale Inventory tap cannot open a hidden tab");
    const db = mocks["../lib/db"];
    const save = db.setAppMeta;
    db.setAppMeta = async () => {
      throw new Error("Write failed");
    };
    try {
      await profile().props.onChangeUseCase("hawala");
      render();
      assert.equal(bar()?.props.useCase, "personal", "A failed save preserves the old tabs");
      assert.equal(toasts.pop()?.kind, "error");
    } finally {
      db.setAppMeta = save;
    }
    const holdPreference = deferred<void>();
    const writes: string[] = [];
    db.setAppMeta = async (key: string, value: string) => {
      writes.push(value);
      await holdPreference.promise;
      await save(key, value);
    };
    try {
      const saving = profile().props.onChangeUseCase("inventory");
      render();
      assert.equal(profile().props.useCaseBusy, true, "Settings disables the pending layout choice");
      assert.equal(bar()?.props.useCase, "personal", "The dock waits for a confirmed layout");
      await profile().props.onChangeUseCase("hawala");
      assert.deepEqual(writes, ["inventory"]);
      holdPreference.resolve();
      await saving;
      render();
      assert.equal(profile().props.useCaseBusy, false);
      assert.equal(bar()?.props.useCase, "inventory");
    } finally {
      holdPreference.resolve();
      db.setAppMeta = save;
    }
    await choose("personal");
    showTab("transactions");
    assert.equal(homeNodes().find((node) => node.type === "BooksPage")!.props.hawalaPinned, false);
    await choose("hawala");
    await reload();
    render();
    assert.equal(bar()?.props.useCase, "hawala");
    showTab("transactions");
    assert.equal(homeNodes().find((node) => node.type === "BooksPage")!.props.hawalaPinned, true);
    showTab("hawala");
    const journal = () => homeNodes().find((node) => node.type === "HawalaTab");
    assert.ok(journal());
    assert.ok(bell(journal()!.props.header), "The journal keeps shared notifications");
    transactionAccess = null;
    render();
    assert.equal(bar()?.props.transactionsPending, true);
    assert.equal(journal(), undefined, "A recheck hides the journal");
    transactionAccess = true;
    render();
    assert.ok(journal());
    transactionAccess = false;
    render();
    assert.equal(bar()?.props.active, "home");
    bar()!.props.onSelect("hawala");
    render();
    assert.equal(journal(), undefined, "A layout cannot grant transaction access");
    transactionAccess = true;
    render();
    await choose("inventory");
    showTab("home");
    metadata.set("kaata_use", "personal");
    await reload();
    render();
    assert.equal(bar()?.props.useCase, "personal", "Home picks up a restored preference");
    metadata.delete("kaata_use");
    await reload();
    render();
    assert.equal(bar()?.props.useCase, "inventory");
  }
  const retainedTab = bar()!.props.onSelect;
  const retainedProfile = () => retainedTab("profile");
  await enterSearch();
  const beforeProfile = navigations.length;
  retainedProfile();
  render();
  assert.equal(settings(), undefined);
  assert.ok(rawInput());
  assert.equal(
    navigations.length,
    beforeProfile,
    "A stale Home tab callback cannot open Profile from Search",
  );
  const friendsBeforeSelection = friendsSection()!.props.onSelect;
  const qrBeforeSelection = qrAction();
  showTab("home");
  await flush();
  expectNoHomeDiscovery();
  const beforeRetainedFriends = navigations.length;
  friendsBeforeSelection(friend);
  qrBeforeSelection();
  assert.equal(
    navigations.length,
    beforeRetainedFriends,
    "Search actions expire on returning Home",
  );
  const homeSelectionReads = listRequests.length;
  startFromContactMenu();
  retainedProfile();
  render();
  assert.equal(settings(), undefined);
  assert.equal(navigations.length, beforeProfile, "Selection blocks Profile navigation");
  expectFriendsUnavailable();
  friendsBeforeSelection(friend);
  assert.equal(
    navigations.length,
    beforeRetainedFriends,
    "an earlier Friends callback respects current selection",
  );
  expectBottomDock(true);
  assert.equal(
    homeNodes().some((node) => node.type === "SearchSheet"),
    false,
    "Selection stays directly on the homepage",
  );
  assert.deepEqual(searchIds(), ["a", "b", "c"], "Both money directions share one selectable list");
  assert.deepEqual(
    rowKeys(searchContent()),
    ["a", "b", "c"],
    "Search and selection retain customer-ID keys",
  );
  assert.equal(toolbar().type, "SelectionToolbar");
  expectSummary(1, firstSummary);
  searchRows()
    .find((row) => row.props.person.id === "a")!
    .props.onPress(people[0]);
  render();
  expectSummary(0, {
    debtCount: 0,
    creditCount: 0,
    debt: 0,
    credit: 0,
    collect: 0,
    pay: 0,
    net: 0,
  });
  searchRows()
    .find((row) => row.props.person.id === "a")!
    .props.onPress(people[0]);
  render();
  expectSummary(1, firstSummary);
  searchRows()
    .find((row) => row.props.person.id === "b")!
    .props.onPress(people[1]);
  render();
  expectSummary(2, pairSummary);
  assert.equal(listRequests.length, homeSelectionReads, "Selecting a contact never reloads the list");
  searchRows()
    .find((row) => row.props.person.id === "b")!
    .props.onPress(people[1]);
  render();
  expectSummary(1, firstSummary);
  searchRows()
    .find((row) => row.props.person.id === "b")!
    .props.onPress(people[1]);
  render();
  expectSummary(2, pairSummary);
  const keyboardBeforeRemove = keyboardDismissals;
  const cancelledConfirmation = await askRemove();
  assert.equal(keyboardDismissals, keyboardBeforeRemove + 1);
  cancelledConfirmation.onCancel();
  cancelledConfirmation.onConfirm();
  render();
  assert.equal(removalDialog().props.visible, false);
  assert.equal(toolbar().props.count, 2, "Cancel preserves the selected contacts");
  expectSummary(2, pairSummary);
  assert.deepEqual(archived, [], "A canceled confirmation cannot later remove contacts");
  assert.deepEqual(toasts, [], "Cancel never reports a removal");

  // Search is entered from the floating action, which stays hidden during selection.
  toolbar().props.onClose();
  render();
  await enterSearch();
  const searchSelectionReads = listRequests.length;
  startFromContactMenu();
  assert.equal(addCustomer(), undefined);
  assert.equal(deviceContacts(), undefined);
  searchRows()
    .find((row) => row.props.person.id === "b")!
    .props.onPress(people[1]);
  render();
  expectSummary(2, pairSummary);
  input().props.onChangeText("Cyrus");
  render();
  assert.deepEqual(searchIds(), ["c"]);
  assert.deepEqual(
    rowKeys(searchContent()),
    ["c"],
    "Filtering search preserves the remaining customer identity",
  );
  assert.equal(
    toolbar().props.count,
    2,
    "Searching retains selected customers hidden by the query",
  );
  assert.equal(toolbar().props.allSelected, false);
  expectSummary(2, pairSummary);
  toolbar().props.onToggleAll();
  render();
  assert.equal(toolbar().props.count, 3, "Select all adds only the visible subset");
  assert.equal(toolbar().props.allSelected, true);
  expectSummary(3, {
    debtCount: 4,
    creditCount: 2,
    debt: 190,
    credit: 100,
    collect: 130,
    pay: 40,
    net: 90,
  });
  toolbar().props.onToggleAll();
  render();
  assert.equal(
    toolbar().props.count,
    2,
    "Clear visible selection retains selections outside the query",
  );
  expectSummary(2, pairSummary);
  input().props.onChangeText("");
  render();
  options().props.onChange({ ...options().props.preference, group: ["g"] });
  render();
  assert.deepEqual(JSON.parse(metadata.get("customer_home:account-a:vault-a")!), {
    sort: "recent",
    group: ["g"],
    direction: "all",
  });
  assert.equal(
    metadata.has("customer_search:account-a:vault-a"),
    false,
    "Home filters use their own account/book preference",
  );
  assert.equal(resultCounts().length, 0, "A group filter alone does not add a query-result count");
  assert.deepEqual(searchIds(), ["c"]);
  assert.equal(toolbar().props.count, 2, "Changing groups also retains hidden selections");
  expectSummary(2, pairSummary);
  assert.equal(
    listRequests.length,
    searchSelectionReads,
    "Toggling, select all, searching, and changing filters perform no extra database reads",
  );
  assert.equal(toolbar().type, "SelectionToolbar", "Selection actions remain on the homepage");

  // A ledger refresh updates each row and its preloaded totals as one snapshot.
  // While that read is pending, the existing snapshot remains interactive.
  const updatedPeople = people.map((person) =>
    person.id === "a"
      ? {
          ...person,
          balance: 200,
          selection_totals: { debtCount: 3, creditCount: 1, debtMinor: 25000, creditMinor: 5000 },
        }
      : person,
  );
  const backgroundRead = blockNextListRead();
  const backgroundRefresh = reload();
  await settleUI();
  render();
  expectSummary(2, pairSummary);
  input().props.onChangeText("");
  render();
  const clearOptions = options();
  clearOptions.props.onChange({ ...clearOptions.props.preference, group: [] });
  render();
  assert.equal(searchRows()[0].props.person.balance, 100);
  searchRows()
    .find((row) => row.props.person.id === "b")!
    .props.onPress(people[1]);
  render();
  expectSummary(1, firstSummary);
  searchRows()
    .find((row) => row.props.person.id === "b")!
    .props.onPress(people[1]);
  render();
  expectSummary(2, pairSummary);
  assert.equal(listRequests.length, searchSelectionReads + 1);
  backgroundRead.resolve(updatedPeople);
  await backgroundRefresh;
  await flush();
  assert.equal(searchRows()[0].props.person.balance, 200);
  expectSummary(2, {
    debtCount: 4,
    creditCount: 2,
    debt: 260,
    credit: 100,
    collect: 200,
    pay: 40,
    net: 160,
  });

  const staleConfirmation = await askRemove();
  const staleSelectionLayout = homeNodes().find(
    (node) => node.props.testID === "home-selection-toolbar",
  )!.props.onLayout;
  toolbar().props.onClose();
  staleConfirmation.onConfirm();
  render();
  assert.equal(toolbar(), undefined);
  const restoredBalances = homeNodes().find(
    (node) => node.props.testID === "home-balance-section",
  )!;
  assert.notEqual(flattenStyle(restoredBalances.props.style).display, "none");
  assert.equal(restoredBalances.props.pointerEvents, "auto");
  assert.equal(restoredBalances.props.accessibilityElementsHidden, false);
  assert.equal(customerContentTop(), 12);
  assert.equal(
    homeNodes().some((node) => node.props.testID === "home-selection-toolbar"),
    false,
  );
  const remainingFilters = homeNodes().find((node) => node.type === "HomeFilterPopover");
  if (remainingFilters) {
    assert.equal(
      !!initialSummary()?.props.active,
      false,
      "Open filters keep balances paused after selection ends",
    );
    remainingFilters.props.onDismiss();
    render();
  }
  peopleByCurrency.set("AFN", updatedPeople);
  showTab("home");
  await flush();
  assert.equal(initialSummary().props.active, true, "Ending selection permits balance advancement");
  assert.equal(toolbar(), undefined);
  startFromContactMenu();
  staleSelectionLayout({ nativeEvent: { layout: { height: 500 } } });
  render();
  assert.equal(
    customerContentTop(),
    236,
    "An old selection measurement cannot move a newly opened list",
  );
  staleConfirmation.onConfirm();
  assert.deepEqual(
    archived,
    [],
    "A completed selection's confirmation cannot affect a new selection",
  );
  assert.deepEqual(
    searchIds(),
    ["a", "b", "c"],
    "Starting a fresh selection uses the current inline results",
  );
  assert.equal(toolbar().props.count, 1, "Done discards the previous selection");
  expectSummary(1, {
    debtCount: 3,
    creditCount: 1,
    debt: 250,
    credit: 50,
    collect: 200,
    pay: 0,
    net: 200,
  });

  const previousVault = blockNextListRead();
  const previousVaultRefresh = reload();
  await settleUI();
  peopleByCurrency.delete("AFN");
  vault = "vault-b";
  render();
  assert.equal(toolbar(), undefined, "A vault switch immediately hides old selection data");
  assert.equal(initialSummary(), undefined, "The previous kaata's balances leave with its list");
  assert.equal(renderedPage, undefined, "A pending kaata has no empty invitation");
  await reload();
  await flush();
  expectPage();
  assert.equal(initialSummary().props.active, true, "A fresh vault snapshot may advance again");
  assert.notEqual(renderedPage!.key, homeKey, "A new vault remounts the scoped page");
  assert.equal(
    renderedPage!.props.initialScrollY,
    0,
    "A new vault does not inherit old scroll offsets",
  );
  assert.equal(
    homeScrollCalls().at(-1)!.y,
    0,
    "The newly scoped page restores its own initial offset",
  );
  originalScopeScroll(999);
  render();
  assert.equal(
    renderedPage!.props.initialScrollY,
    0,
    "A retained prior-scope scroll callback cannot alter the new vault",
  );
  sponsorPlacement = sponsorFixture;
  hasGold = false;
  render();
  assert.equal(sponsorSlots().length, 0, "A late decision after a book change waits");
  sponsorPlacement = null;
  hasGold = true;
  const secondVaultPageKey = renderedPage!.key;
  startFromContactMenu();
  expectSummary(1, firstSummary);
  previousVault.resolve(updatedPeople);
  await previousVaultRefresh;
  await flush();
  expectSummary(1, firstSummary);
  assert.equal(searchRows()[0].props.person.balance, 100, "A stale vault list cannot paint");
  assert.equal(listRequests.at(-1)!.vault, "vault-b");

  const previousAccount = blockNextListRead();
  const previousAccountRefresh = reload();
  await settleUI();
  account = "account-b";
  transactionAccess = null;
  render();
  assert.equal(toolbar() != null, false, "An account switch immediately hides old selection data");
  assert.equal(bar(), undefined, "An account switch immediately hides the previous dock");
  identityListeners.forEach((listener) => listener());
  await flush();
  assert.equal(bar(), undefined, "A new account cannot reserve the previous account's Cash Book slot");
  transactionAccess = true;
  render();
  expectPage();
  assert.notEqual(renderedPage!.key, secondVaultPageKey, "A new account remounts the scoped page");
  sponsorPlacement = sponsorFixture;
  hasGold = false;
  render();
  assert.equal(sponsorSlots().length, 0, "A late answer after login cannot move visible rows");
  sponsorPlacement = null;
  hasGold = true;
  assert.equal(
    renderedPage!.props.initialScrollY,
    0,
    "A new account does not inherit old scroll offsets",
  );
  assert.equal(homeScrollCalls().at(-1)!.y, 0, "The new account restores its own initial offset");
  startFromContactMenu();
  expectSummary(1, firstSummary);
  previousAccount.resolve(updatedPeople);
  await previousAccountRefresh;
  await flush();
  expectSummary(1, firstSummary);
  assert.equal(searchRows()[0].props.person.balance, 100, "A stale account list cannot paint");
  assert.equal(listRequests.at(-1)!.account, "account-b");

  toolbar().props.onClose();
  render();
  await enterSearch();
  const liveRow = homeRows()[0];
  keyboardOpen = true;
  input().props.onFocus?.();
  const navigationCount = navigations.length;
  liveRow.props.onPress(liveRow.props.person);
  assert.equal(
    navigations.length,
    navigationCount + 1,
    "A row opens immediately while the inline keyboard is focused",
  );
  assert.deepEqual(navigations.at(-1), {
    pathname: "/person/[id]",
    params: { id: liveRow.props.person.id },
  });
  assert.equal(keyboardOpen, false, "The same row tap dismisses the open keyboard");
  assert.equal(
    homeNodes().some((node) => node.type === "SearchSheet"),
    false,
  );
  input().props.onChangeText("");
  options().props.onChange({ ...options().props.preference, group: [] });
  render();
  startFromContactMenu();
  searchRows()
    .find((row) => row.props.person.id === "b")!
    .props.onPress(people[1]);
  render();
  archivePending = deferred<void>();
  const confirmation = await askRemove();
  expectFriendsUnavailable();
  confirmation.onConfirm();
  confirmation.onConfirm();
  render();
  assert.equal(removalDialog().props.visible, true, "The reviewed question stays while its answer is checked");
  assert.equal(removalDialog().props.confirmDisabled, true);
  assert.equal(toolbar().props.busy, true);
  expectFriendsUnavailable();
  assert.deepEqual(toasts, [], "Success waits for customer removal to finish");
  toolbar().props.onClose();
  confirmation.onCancel();
  render();
  assert.equal(toolbar().props.busy, true, "In-flight removal keeps the homepage selection locked");
  assert.deepEqual(
    archived,
    [{ id: "a", scope: { vaultId: "vault-b", accountId: "account-b" } }],
    "Repeated confirm starts one removal batch in the current scope",
  );
  const afterRemoval = blockNextListRead();
  archivePending.resolve();
  await flush();
  assert.equal(said.length, 0, "No removal success while the previous rows are still on screen");
  afterRemoval.resolve(storedPeople.filter((person) => !["a", "b"].includes(person.id)));
  await flush();
  assert.equal(toolbar(), undefined);
  assert.deepEqual(archived, [
    { id: "a", scope: { vaultId: "vault-b", accountId: "account-b" } },
    { id: "b", scope: { vaultId: "vault-b", accountId: "account-b" } },
  ]);
  assert.deepEqual(toasts, []);
  assert.deepEqual(
    said.map((message) => message.text),
    ["removedMany(2)"],
  );
  assert.equal(await said[0].undo.run(), true);
  assert.deepEqual(unarchived, ["a", "b"], "One Undo brings all of them back");
  await flush();
  assert.equal(input().type, "TextInput", "Success leaves inline search available");
  render();
  // A late currency read and retained callbacks cannot cross denominations, even for the same ID.
  input().props.onChangeText("");
  options().props.onChange({ ...options().props.preference, group: "all" });
  render();
  startFromContactMenu();
  const oldCurrencyConfirmation = await askRemove();
  const oldCurrencyRow = homeRows()[0];
  const oldCurrencyInput = input().props.onChangeText;
  const staleCurrencyRead = blockNextListRead();
  const staleCurrencyRefresh = reload();
  await settleUI();
  peopleByCurrency.set("USD", [
    {
      ...people[0],
      balance: 7,
      selection_totals: { debtCount: 1, creditCount: 0, debtMinor: 700, creditMinor: 0 },
    },
  ]);
  const writesBeforeCurrency = archived.length;
  const navBeforeCurrency = navigations.length;
  changeCurrency("USD");
  await flush();
  assert.equal(
    toolbar(),
    undefined,
    "Changing currency clears selection before the new snapshot paints",
  );
  assert.deepEqual(
    homeRows().map((row) => [row.props.person.id, row.props.person.balance]),
    [["a", 7]],
  );
  oldCurrencyRow.props.onPress(oldCurrencyRow.props.person);
  oldCurrencyInput("stale other-currency query");
  oldCurrencyConfirmation.onConfirm();
  render();
  assert.equal(
    navigations.length,
    navBeforeCurrency,
    "A retained AFN row cannot open a same-ID USD row",
  );
  assert.equal(archived.length, writesBeforeCurrency, "An old-currency confirmation cannot write");
  assert.equal(input().props.value, "");
  staleCurrencyRead.resolve(updatedPeople);
  await staleCurrencyRefresh;
  await flush();
  assert.equal(
    homeRows()[0].props.person.balance,
    7,
    "A late AFN load cannot replace the USD snapshot",
  );
  assert.equal(listRequests.at(-1)!.currency, "USD");
  changeCurrency("AFN");
  await flush();
  // Friends live below contacts, before directory discovery, independently of financial roles.
  const originalVault = vault;
  const originalCaps = writeCaps;
  await enterSearch();
  const initialFriends = friendsSection()!;
  assert.equal(directoryEnabled, true, "Search enables directory results");
  assert.ok(initialFriends, "signed-in Search shows inline friends without another page");
  const initialQr = qrAction();
  assert.equal(initialFriends.props.disabled, false);
  const inlineNodes = homeNodes();
  const friendIndex = inlineNodes.indexOf(initialFriends);
  const contactsIndex = inlineNodes.findIndex((node) => node.type === "DeviceContactResults");
  assert.ok(contactsIndex >= 0 && contactsIndex < friendIndex, "Phone contacts precede friends");
  assert.ok(
    inlineNodes
      .filter((node) => node.type === "PersonRow")
      .every((node) => inlineNodes.indexOf(node) < contactsIndex),
    "Saved customers come before phone contacts",
  );
  assert.ok(
    friendIndex < inlineNodes.findIndex((node) => node.type === "PeopleSearchSection"),
    "Friends come before global Kaata directory results",
  );
  assert.equal(
    inlineNodes.some(
      (node) => node.type === "Pressable" && node.props.accessibilityLabel === "friends.title",
    ),
    false,
    "The separate navbar Friends shortcut is removed",
  );
  const beforeStaleFriends = navigations.length;
  signedIn = false;
  initialFriends.props.onSelect(friend);
  initialQr();
  assert.equal(
    navigations.length,
    beforeStaleFriends,
    "retained friend/QR callbacks cannot navigate after sign-out before repaint",
  );
  identityListeners.forEach((listener) => listener());
  render();
  assert.equal(friendsSection(), undefined, "signed-out Home hides Friends immediately");
  await enterSearch();
  assert.equal(
    homeNodes().some((node) => node.props.testID === "search-qr"),
    false,
    "Signed-out Search hides the QR action",
  );
  showTab("home");
  await flush();
  const signedOutAds = sponsorContext;
  assert.deepEqual(
    signedOutAds,
    { installId: "install", accountId: null, vaultId: vault },
    "A signed-out phone asks for ads as a guest and never names its last account",
  );
  render();
  assert.equal(sponsorContext, signedOutAds, "Repainting doesn't restart the ad request");
  await enterSearch();
  await flush();
  signedIn = true;
  identityListeners.forEach((listener) => listener());
  await flush();
  const currentFriends = friendsSection()!;
  const currentQr = qrAction();
  const originalAccount = account;
  account = "shortcut-other-account";
  currentFriends.props.onSelect(friend);
  currentQr();
  assert.equal(
    navigations.length,
    beforeStaleFriends,
    "a retained callback cannot navigate for a different account",
  );
  account = originalAccount;
  input().props.onChangeText("friend search");
  render();
  assert.equal(
    friendsSection()!.props.query,
    "friend search",
    "Friends use the existing home search field",
  );
  const blurredFriends = friendsSection()!;
  const blurredQr = qrAction();
  homeFocused = false;
  homeFocusEpoch++;
  render();
  assert.equal(
    homeNodes().some((node) => node.type === "ToastHost"),
    false,
    "Blurred Home releases the toast viewport to the focused screen",
  );
  blurredFriends.props.onSelect(friend);
  blurredQr();
  assert.equal(
    navigations.length,
    beforeStaleFriends,
    "Friend/QR actions stop when Home loses focus",
  );
  homeFocused = true;
  homeFocusEpoch++;
  await flush();
  const filtersFriends = friendsSection()!;
  const filtersQr = qrAction();
  options();
  filtersFriends.props.onSelect(friend);
  filtersQr();
  assert.equal(
    navigations.length,
    beforeStaleFriends,
    "An open filter sheet owns navigation interaction",
  );
  homeNodes()
    .find((node) => node.type === "HomeFilterPopover")!
    .props.onDismiss();
  render();
  const searchFriends = friendsSection()!;
  searchFriends.props.onSelect(friend);
  searchFriends.props.onSelect(friend);
  assert.deepEqual(
    navigations.slice(beforeStaleFriends),
    [{ pathname: "/people/[accountId]", params: { accountId: friend.account_id } }],
    "A friend row opens its profile once, without navigating to a friends list",
  );
  assert.equal(input().props.value, "friend search", "Opening a friend retains the search query");
  homeFocused = false;
  homeFocusEpoch++;
  render();
  homeFocused = true;
  homeFocusEpoch++;
  await flush();
  const searchQr = qrAction();
  const beforeScan = navigations.length;
  searchQr();
  searchQr();
  assert.deepEqual(navigations.slice(beforeScan), ["/people/qr"], "Search opens the QR page once");
  homeFocused = false;
  homeFocusEpoch++;
  render();
  homeFocused = true;
  homeFocusEpoch++;
  await flush();
  assert.equal(input().props.value, "friend search", "Returning from QR preserves the search");
  input().props.onChangeText("");
  render();
  vault = null;
  writeCaps = { resolved: true, canCreate: false, canAmend: false };
  await reload();
  await flush();
  modeBack().props.onPress();
  render();
  await flush();
  expectNoHomeDiscovery();
  await enterSearch();
  const noBookFriends = friendsSection()!;
  assert.ok(noBookFriends, "Search keeps Friends without an active Kaata");
  assert.equal(
    noBookFriends.props.disabled,
    false,
    "read-only permissions do not gate friendship navigation",
  );
  keyboardOpen = true;
  const beforeFriendsDismiss = keyboardDismissals;
  const beforeFriendsReview = reviewInteractionCancels;
  const beforeQr = navigations.length;
  const noBookQr = qrAction();
  noBookQr();
  noBookQr();
  assert.deepEqual(
    navigations.slice(beforeQr),
    ["/people/qr"],
    "The trailing Search QR stays accessible and repeated taps cannot stack pages",
  );
  assert.equal(keyboardOpen, false);
  assert.ok(keyboardDismissals > beforeFriendsDismiss, "opening QR dismisses the keyboard");
  assert.ok(
    reviewInteractionCancels > beforeFriendsReview,
    "opening QR cancels an idle review prompt",
  );
  vault = originalVault;
  writeCaps = originalCaps;
  await reload();
  await flush();
  // 3.2.0 said "Loading…" for ever when this kaata could not be shown.
  closedBook = true;
  await reload();
  await flush();
  const says = (words: string) =>
    nodes(tree).some((node) => node.type === "Text" && node.props.children === words);
  assert.ok(says("home.loadFailed") && says("common.tryAgain"), "Home says it and offers a retry");
  assert.equal(homeRows().length, 0);
  closedBook = false;
  await reload();
  await flush();
  assert.ok(!says("home.loadFailed") && homeRows().length > 0, "and is back once it can");
  await homeBackSearch();
  const oldRow = homeRows()[0];
  const unmountedFriends = friendsSection()!;
  const unmountedQr = qrAction();
  const lateRead = blockNextListRead();
  const lateRefresh = reload();
  await settleUI();
  const unmountedShow = [...keyboardListeners.get("keyboardWillShow")!][0];
  const unmountedHide = [...keyboardListeners.get("keyboardDidHide")!][0];
  const closedController = searchHooks ?? hooks;
  searchHooks?.unmount();
  hooks.unmount();
  assert.equal(backHandlers.size, 0, "unmounted Home removes its hardware Back listener");
  const writesAfterCleanup = closedController.lateWrites;
  const navigationsAfterCleanup = navigations.length;
  oldRow.props.onPress(oldRow.props.person);
  oldRow.props.onLongPress(oldRow.props.person);
  unmountedFriends.props.onSelect(friend);
  unmountedQr();
  const layoutsAfterCleanup = scheduledKeyboardLayouts.length;
  unmountedShow(showEvent);
  unmountedHide(hideEvent);
  assert.equal(
    scheduledKeyboardLayouts.length,
    layoutsAfterCleanup,
    "Unmounted keyboard callbacks cannot schedule animations",
  );
  lateRead.resolve(updatedPeople);
  await lateRefresh;
  assert.equal(navigations.length, navigationsAfterCleanup, "Unmounted Home rows cannot navigate");
  assert.equal(
    closedController.lateWrites,
    writesAfterCleanup,
    "Late row callbacks and reads cannot update unmounted Home",
  );
  console.log(
    "PASS home selection: keyboard-first Back, native Search pop, searched-contact/profile return and exit timer guards, inline Friends ordering and search, account/blur/filter/selection/duplicate guards, no-book QR access, one mixed list and simultaneous totals, settled accounts disclosure/search/scoped selection, full-source currency classification, direction labels, stable customer keys, native pull-to-refresh, scoped scroll restoration, instant financial totals without per-tap reads, coherent background snapshots, stale vault/account reads, settings-only mesh leases, tab and inbox returns, sample and Gold Inventory, Cash book access, Search navigation, customer drafts, device contact matching, compact filters, query counts and unique direction-filter counts opposite Clear in LTR/RTL, scoped select-all, search/group preservation, confirmation, duplicate/stale guards, cleanup",
  );
}
void main();
