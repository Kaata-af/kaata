// Render the real person screen with synthetic native/storage/network edges.
// This exercises its event handlers and hooks, not Yoga or an actual WhatsApp
// launch. Fixtures are local and synthetic; no account, phone or backend is used.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import type { TallyNote } from "../tally-notes";
import { filterTallies, filterTalliesByNote, noteSearchTerms } from "../tally-search";
import {
  filterTalliesByDate,
  dateRangeBetween,
  customDateRange,
  formatDateRangeLabel,
} from "../tally-date-filter";
import { summarizeTallyFlows } from "../tally-summary";
import * as tallyListFilter from "../tally-list-filter";
import type { Calendar } from "../calendar";
import { toJalali, toQamari } from "../jalali";
import { afterSharedSettlement, sharedHistory, visibleTally } from "../tabs/chapters";
import { sumAmounts } from "../money";
import * as money from "../money";
import type { EntryActionPreset } from "../entry-action-labels";
import { entryRecordedAt } from "../entry-date";
import { openedScrollTarget, tallyScrollTarget } from "../tally-viewport";
import { compareTallyReviews } from "../tally-review-feedback";
import { entryTypeFor } from "../tabs/direction";
import { standardPrimary } from "../primary-theme";
import {
  NO_FACTS,
  notSentView,
  recordView,
  type EntryFacts,
  type RecordAction,
  type RecordButton,
} from "../record-view";
import { editWords, plain } from "./edit-words-fixture";
import { compileUI, deferred, mockLoadingComponent, mockRates } from "./ui-fixture";
import { ExportScopeError } from "../export/options";

const { summarizeSelectionEntries } = compileUI("../selection-summary", {
  "./currency-totals": require("../currency-totals"),
  "./money": money,
  "./db-tx": { getDb: () => assert.fail("Tally selection totals are already loaded") },
}) as typeof import("../selection-summary");
const multiCurrencyView = compileUI("../multi-currency-view", {
  "./money": money,
  "./selection-summary": { summarizeSelectionEntries },
  "./settled-customers": require("../settled-customers"),
});
const translations = compileUI("../i18n", {
  "expo-localization": { getLocales: () => [{ languageCode: "en" }] },
  "./db": { getAppMeta: async () => null },
}) as typeof import("../i18n");

type Node = { type: string; props: Record<string, any>; key?: string };
type Effect = { deps?: unknown[]; cleanup?: () => void };
let slots: any[] = [],
  cursor = 0,
  dirty = false,
  tree: any;
let systemFontScale = 1;
let pendingEffects: (() => void)[] = [];
const same = (a?: unknown[], b?: unknown[]) =>
  !!a && !!b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
const hiddenRelationships = new Set<string>();
let limitedBook = false;
let roleKnown = true;
let failComparisonRead = false;
const react = {
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
  useState(initial: any) {
    const i = cursor++;
    if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
    return [
      slots[i],
      (value: any) => {
        const next = typeof value === "function" ? value(slots[i]) : value;
        if (!Object.is(next, slots[i])) {
          slots[i] = next;
          dirty = true;
        }
      },
    ];
  },
  useRef(initial: any) {
    const i = cursor++;
    return (slots[i] ??= { current: initial });
  },
  useMemo(factory: () => any, deps: unknown[]) {
    const i = cursor++;
    if (!(i in slots) || !same(slots[i].deps, deps)) slots[i] = { deps, value: factory() };
    return slots[i].value;
  },
  useCallback(fn: (...args: any[]) => any, deps: unknown[]) {
    return react.useMemo(() => fn, deps);
  },
  useEffect(fn: () => void | (() => void), deps?: unknown[]) {
    const i = cursor++;
    const before: Effect | undefined = slots[i];
    if (before && same(before.deps, deps)) return;
    slots[i] = { deps };
    pendingEffects.push(() => {
      before?.cleanup?.();
      slots[i].cleanup = fn();
    });
  },
  useLayoutEffect(fn: () => void | (() => void), deps?: unknown[]) {
    react.useEffect(fn, deps);
  },
};
let carouselInteractions = 0;
const jsx = (type: string | ((props: any) => Node), props: any, key?: string): Node => {
  if (typeof type === "function") return { ...type(props), key };
  return {
    type,
    key,
    props:
      type === "CustomerBalanceCarousel" && typeof props.children === "function"
        ? { ...props, children: props.children(() => carouselInteractions++) }
        : props,
  };
};
const nodes = (n: any): Node[] =>
  Array.isArray(n)
    ? n.flatMap(nodes)
    : n?.props
      ? [n, ...nodes(n.type === "SearchControlSlot" && !n.props.visible ? null : n.props.children)]
      : [];
const kids = (n: any): Node[] => [n?.props?.children].flat(Infinity).filter((v) => v?.props);
const words = (n: any): string =>
  Array.isArray(n)
    ? n.map(words).join("")
    : typeof n === "string"
      ? n
      : n?.props
        ? words(n.props.children)
        : "";
const find = (type: string) => nodes(tree).find((n) => n.type === type);
// Mounted Android rows can be retained without occupying space in the list.
const visibleNodes = (n: any): Node[] =>
  Array.isArray(n)
    ? n.flatMap(visibleNodes)
    : n?.props && flattenStyle(n.props.style)?.display !== "none"
      ? [n, ...visibleNodes(n.props.children)]
      : [];
const tallies = () => visibleNodes(tree).filter((n) => n.type === "EntryRow");
const rowIds = () => tallies().map((n) => n.props.entry.id);
const historyRows = (kind: "current" | "settled") =>
  nodes(tree).find((node) => node.props.testID === `customer-${kind}-tallies`);
const historyRowIds = (kind: "current" | "settled") =>
  visibleNodes(historyRows(kind))
    .filter((node) => node.type === "EntryRow")
    .map((node) => node.props.entry.id);
const query = (value: string) => find("TextInput")!.props.onChangeText(value);
const dateControl = () => find("TallyDateFilterSheet")!;
const searchFooter = () => find("SearchKeyboardFooter")!;
const pingButton = () => nodes(tree).find((n) => n.props.testID === "whatsapp-reminder")!;
const takeBill = () => {
  const sheet = find("LiveLinkSheet")!.props;
  assert.equal(sheet.open, "choose");
  assert.equal(sheet.target.relationshipId, "relationship");
  sheet.onDismiss();
  return sheet.onSendBill;
};
const chooseBill = () => {
  pingButton().props.onPress();
  render();
  return takeBill();
};
const sendBill = () => {
  if (pingButton().props.disabled) {
    pingButton().props.onPress();
    return;
  }
  chooseBill()();
};
const byTestId = (id: string) => nodes(tree).find((node) => node.props.testID === id);

const flattenStyle = (value: any): any =>
  Array.isArray(value) ? Object.assign({}, ...value.filter(Boolean).map(flattenStyle)) : value;
function contrastOverWhite(foreground: string, background: string, opacity = 1): number {
  const luminance = (hex: string) => {
    assert.match(hex, /^#[\da-f]{6}$/i, "action colors are opaque RGB values");
    return [1, 3, 5]
      .map((at) => (parseInt(hex.slice(at, at + 2), 16) / 255) * opacity + 1 - opacity)
      .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4))
      .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
  };
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

let params: Record<string, string> = { id: "person" };
let selectedCurrency = "AFN";
let justSaved: string | null = null;
let platform = "android",
  rtl = false,
  appState = "active";
let calendar: Calendar = "gregorian";
let canCreate = true,
  canAmend = true;
let enabledEntryCurrencies = ["AFN", "USD"];
const deletedEntries: string[] = [];
const deletionScopes: unknown[] = [];
let deleteEntryImpl: (id: string) => Promise<void> = async () => {};
// Private tallies that are deleted together, with one Undo for all of them.
const deletedTogether: { ids: string[]; personId: string; scope: unknown }[] = [];
let deleteTogetherImpl: (ids: string[]) => Promise<any> = async () => null;
let openDeletions: any[] = [];
const dismissedNotSent: string[] = [];
const closedRefusals: string[] = [];
const saidDeleted: any[] = [];
const broughtBack: string[] = [];
// What hangs on the tallies, and which of the Not sent ones can still be deleted.
const NOTHING_HANGS: EntryFacts = { ...NO_FACTS, photos: 0 };
let factsById = new Map<string, EntryFacts>();
let notSentCodes: Map<string, string> | null = null;
let photoCounts = new Map<string, number>();
let signedOut = false;
let hintWanted = true;
let hintDays = 0;
const backListeners = new Set<() => boolean>();
let ledgerRefresh = async () => {};
let person: any, entries: any[], preLink: any[], failed: any[], link: any;
let unfinishedInvite: string | null = null;
const abandonedInvitations: { id: string; requestId: string }[] = [];
let staffNote: string | null = null;
let timelineNotes: TallyNote[] = [];
let openedNoteComposer = 0;
let noteToOpen: string | null = null;
let noteToDelete: string | null = null;
let staffNoteHistory: import("../person-note").PersonNoteRevision[] = [];
let noteReadGate: Promise<string | null> | null = null;
const currencyPeriods = new Map<
  string,
  {
    settlement?: any;
    boundaries?: number[];
    tab?: any;
    financialTab?: any;
    markers?: any[];
    preLink?: any[];
  }
>();
const personReads: any[][] = [],
  entryReads: any[][] = [],
  settledWrites: any[] = [];
let settlementWriteImpl: (args: any) => Promise<void> = async () => {};
let sharedSettlementImpl: (target: any) => Promise<void> = async () => {};
let priorPeriods: any[] = [],
  historyReadGate: Promise<any[]> | null = null;
let accountId = "account",
  vaultId = "vault";
let balanceLabelLocale: "en" | "fa" | "ps" | null = null;
const tabLinksById = new Map<string, any>();
const alternateEntryLabels = { incoming: "Incoming tally", outgoing: "Outgoing tally" };
let entryActionPreset: EntryActionPreset = "default";
let tabLinkReadGate: Promise<any> | null = null;
const sharedActions: Array<{ name: string; link: any; entryId: string }> = [];
const removalCalls: Array<{
  link: any;
  entryId: string;
  action: string;
  requestId: string;
  rev?: number;
}> = [];
let removalImpl = async () => {};
let removeDirectImpl: (id: string) => Promise<{ requestId: string; status: "done" | "waiting" }> =
  async (id) => {
    entries = entries.filter((entry) => entry.id !== id);
    return { requestId: "direct", status: "done" };
  };
const identityListeners = new Set<() => void>();
let reminderRows: any[] = [],
  reminderReadGate: Promise<any[]> | null = null;
let intentSequence = 0;
const intents = compileUI("../reminder-ping-intent", {
  "expo-crypto": { randomUUID: () => `trusted-reminder-${++intentSequence}` },
});
const reminderOwner = () => `account:${accountId}`;
let settlement: any, markers: any[], boundaries: number[];
let scopedMarkers: any[] | null = null;
let preference = "en",
  preferenceReads = 0;
let billMessages: Record<string, string> = {};
let customerLanguage: string | undefined;
let billLinksEnabled = true,
  billLinksReadGate: Promise<boolean> | null = null;
const billLinksReads: { vault: string; account: string }[] = [];
const shares: any[] = [],
  seen: any[] = [],
  exports: any[] = [],
  routes: any[] = [],
  toasts: any[] = [];
let exportFailure: Error | null = null;
const tabListeners = new Set<(event: any) => void>();
const appListeners = new Set<(state: string) => void>();
// Tabs the screen keeps on the sync loop's 5 s backstop (watchTab refcounts).
const watched = new Map<string, number>();
const focusEffects = new Set<{
  start: () => void | (() => void);
  cleanup?: () => void;
  active: boolean;
}>();
let pageFocused = true;
const ledgerListeners = new Set<(vault: string) => void>();
function blur() {
  pageFocused = false;
  dirty = true;
  for (const effect of focusEffects) {
    effect.cleanup?.();
    effect.cleanup = undefined;
    effect.active = false;
  }
}
function refocus() {
  pageFocused = true;
  dirty = true;
  for (const effect of focusEffects)
    if (!effect.active) {
      effect.cleanup = effect.start() || undefined;
      effect.active = true;
    }
}
let timerId = 0,
  now = 0;
const timers = new Map<number, { at: number; fn: () => void }>();
const frames = new Map<number, () => void>();
const timeout = (fn: () => void, ms: number) => {
  const id = ++timerId;
  timers.set(id, { at: now + ms, fn });
  return id;
};
const frame = (fn: () => void) => {
  const id = ++timerId;
  frames.set(id, fn);
  return id;
};
function runFrames() {
  for (const [id, work] of [...frames]) {
    frames.delete(id);
    work();
  }
}
function advance(ms: number) {
  now += ms;
  for (const [id, timer] of timers)
    if (timer.at <= now) {
      timers.delete(id);
      timer.fn();
    }
}
let reducedMotion = false;
const scheduledKeyboardLayouts: unknown[] = [];
const keyboardListeners = new Set<{ event: string; fn: (payload: any) => void }>();
let keyboardDismissals = 0;
const keyboardEvent = (event: string) => {
  const payload = {
    duration: 250,
    easing: "keyboard",
    endCoordinates: { height: 300, screenY: 544 },
  };
  for (const listener of [...keyboardListeners]) if (listener.event === event) listener.fn(payload);
};
const dummyError = class extends Error {};
const router = {
  push: (route: any) => routes.push(route),
  back: () => routes.push("back"),
};
const showNotes = () => {};
let uuids = 0;
/** Sees every frame that is drawn, not only the last one. */
let onFrame: (() => void) | null = null;
/** For a test that counts milliseconds. Otherwise the real clock. */
let pageClock: (() => number) | null = null;
const native: any = {
  View: "View",
  Text: "Text",
  Pressable: "Pressable",
  TextInput: "TextInput",
  ScrollView: "ScrollView",
  ActivityIndicator: "Spinner",
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: systemFontScale, scale: 3 }),
  KeyboardAvoidingView: "Keyboard",
  BackHandler: {
    addEventListener: (_: string, fn: () => boolean) => {
      backListeners.add(fn);
      return { remove: () => backListeners.delete(fn) };
    },
  },
  Keyboard: {
    dismiss() {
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
  StyleSheet: { create: (value: any) => value, hairlineWidth: 1 },
  AppState: {
    get currentState() {
      return appState;
    },
    addEventListener: (_: string, fn: (state: string) => void) => {
      appListeners.add(fn);
      return { remove: () => appListeners.delete(fn) };
    },
  },
};
const components = Object.fromEntries(
  [
    "BottomSheet",
    "ExportSheet",
    "LiveLinkSheet",
    "Button",
    "TallyDateFilterSheet",
    "SearchControlSlot",
    "Chip",
    "ConfirmDialog",
    "EmptyState",
    "TallyHighlight",
    "TallyFlowSummary",
    "CustomerBalanceCarousel",
    "BalanceCheck",
    "CustomerNoteCard",
    "BalanceCardGlass",
    "HomeBalanceFilterSwipe",
    "CreditIntentList",
    "CreditStatusBadge",
    "EntryRow",
    "SelectionToolbar",
    "SettledHistoryToggle",
    "SharedAccountBadge",
    "LinkAccountDialog",
    "OverflowMenu",
    "OptionSheet",
    "WhatsAppMessageEditor",
    "CombinedTotal",
    "DockNudge",
    "EmptyCustomer",
    "SignedOutLine",
    "SignInHere",
    "TallyHint",
  ].map((name) => [`../../components/${name}`, { [name]: name }]),
);
const mocks: Record<string, any> = {
  "../../lib/use-tally-attachments": {
    useTallyPhotos: () => (entry: any) => photoCounts.get(entry.id) ?? null,
  },
  "../../lib/bill-media": {
    reviewBillMedia: async (vault: string, statements: unknown[], current: () => boolean) => {
      assert.equal(vault, "vault");
      assert.equal(current(), true);
      assert.equal(statements, shares.at(-1).args[2]);
      return { state: "ready", count: 1, approve: async () => "reviewed file" };
    },
  },
  ...components,
  "../../components/ConfirmDialog": { ConfirmDialog: "ConfirmDialog", DESTRUCTIVE_ARM_MS: 0 },
  "../../components/SharedDueNotificationNotice": { SharedDueSetupNudge: "SharedDueSetupNudge" },
  "../../components/TallyNotes": {
    TallyNoteRow: "TallyNoteRow",
    useTallyNotes: ({ vaultId: noteVault, personId }: any) => ({
      notes: noteVault === vaultId && personId === person.id ? timelineNotes : [],
      deleted: new Map(),
      failed: false,
      busy: false,
      working: null,
      rowKey: (id: string) => id,
      reload: async () => {},
      show: showNotes,
      openEditor: (id: string) => (noteToOpen = id),
      dialogs: null,
      openComposer: () => openedNoteComposer++,
      openDetails: (id: string) => (noteToOpen = id),
      openDelete: (id: string) => (noteToDelete = id),
    }),
  },
  "../../components/SearchKeyboardMotion": {
    SearchKeyboardFrame: "SearchKeyboardFrame",
    SearchKeyboardFooter: "SearchKeyboardFooter",
  },
  "../../components/SheetBackdrop": { useSheetMotionPreference: () => reducedMotion },
  "../../lib/reduced-motion": {
    getReducedMotion: () => reducedMotion,
  },
  "../../lib/entry-date": { entryRecordedAt },
  "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
  react,
  "react-native": native,
  "@expo/vector-icons": { Ionicons: "Icon" },
  // "uuid", then "uuid-2" and so on: a request that is sent again keeps its own.
  "expo-crypto": { randomUUID: () => (++uuids === 1 ? "uuid" : `uuid-${uuids}`) },
  "expo-haptics": { impactAsync: async () => {}, ImpactFeedbackStyle: { Soft: "soft" } },
  "react-native-gesture-handler": {
    GestureDetector: "GestureDetector",
    Gesture: {
      Native: () => {
        const gesture: any = {};
        for (const key of ["shouldActivateOnStart", "disallowInterruption"])
          gesture[key] = () => gesture;
        return gesture;
      },
    },
  },
  "expo-router": {
    useIsFocused: () => pageFocused,
    useLocalSearchParams: () => params,
    useRouter: () => router,
    useFocusEffect: (fn: () => void | (() => void)) =>
      react.useEffect(() => {
        const effect = { start: fn, cleanup: fn() || undefined, active: true };
        focusEffects.add(effect);
        return () => {
          effect.cleanup?.();
          focusEffects.delete(effect);
        };
      }, [fn]),
  },
  "react-native-safe-area-context": {
    SafeAreaView: "Safe",
    useSafeAreaInsets: () => ({ bottom: 0 }),
  },
  "../../components/Toast": {
    useToast: () => ({ push: (...args: any[]) => toasts.push(args) }),
    ToastHost: "ToastHost",
  },
  "../../lib/attribution": { loadRelationshipAttribution: async () => new Map() },
  "../../lib/colors": require("../colors"),
  "../../lib/currency-lines": { currencyLine: (row: unknown) => row },
  "../../lib/customer-list": require("../customer-list"),
  "../../lib/settled-customers": require("../settled-customers"),
  "../../lib/primary-theme": { usePrimary: () => standardPrimary },
  "../../lib/person-note": {
    getPersonNote: async (vault: string, customer: string) =>
      vault === "vault" && customer === "person" ? (noteReadGate ?? staffNote) : null,
    getPersonNoteDetails: (vault: string, customer: string) => {
      const details = (note: string | null) => ({
        note,
        author: null,
        updated: staffNoteHistory[0] ?? null,
        history: staffNoteHistory,
        hasMoreHistory: false,
        historyCursor: null,
      });
      if (vault !== "vault" || customer !== "person")
        return { ...details(null), updated: null, history: [] };
      return noteReadGate ? noteReadGate.then(details) : details(staffNote);
    },
    getPersonNoteHistory: async () => ({ entries: [], hasMore: false, nextCursor: null }),
  },
  "../../components/CurrencySelector": { CurrencySelector: "CurrencySelector" },
  "../../lib/currency": {
    getCurrentCurrencySymbol: () => "AFN",
    getCurrentCurrencyCode: () => selectedCurrency,
    getCurrencyLabel: (code: string) => code,
    getCurrencySymbol: (code: string) =>
      (({ AFN: "؋", USD: "$" }) as Record<string, string>)[code] ?? code,
    getEnabledCurrencies: async () => enabledEntryCurrencies,
    useCurrency: () => selectedCurrency,
    setCurrentCurrency: (code: string) => {
      selectedCurrency = code;
    },
  },
  "../../lib/person-currency": {
    getPersonEnabledCurrencies: async () => [
      ...new Set([
        ...enabledEntryCurrencies,
        ...[...currencyPeriods.values()].flatMap((period) =>
          period.tab?.group_id && period.tab.closed_at == null ? [period.tab.currency] : [],
        ),
      ]),
    ],
  },
  "../../lib/db": {
    customerLedgerRead: (id: string) => ({
      allCurrencies: true,
      latestLink: (code: string) => mocks["../../lib/tabs/db"].getLatestTabLinkForPerson(id, code),
    }),
    getActiveRelationshipIdForPerson: async () => "relationship",
    getAppMeta: async () => null,
    getPerson: async (...args: any[]) => {
      if (failComparisonRead) throw new Error("unavailable");
      personReads.push(args);
      return person;
    },
    listEntries: async (...args: any[]) => {
      entryReads.push(args);
      return [...entries];
    },
    listArchivedSharedPeriodsForExport: async () => historyReadGate ?? priorPeriods,
    getLocalSelf: async () => ({ name: "Synthetic owner", shop_name: "Synthetic shop" }),
    getSettlementSummary: async (_: string, code: string) =>
      currencyPeriods.get(code)?.settlement ?? settlement,
    listSettlementBoundaries: async (_: string, code: string) =>
      currencyPeriods.get(code)?.boundaries ?? boundaries,
    setAppMeta: async () => {},
    softDeleteEntry: async (id: string, scope?: unknown) => {
      deletedEntries.push(id);
      deletionScopes.push(scope);
      await deleteEntryImpl(id);
      entries = entries.filter((entry) => entry.id !== id);
      return { ok: true };
    },
    SettledChapterError: dummyError,
  },
  "../../lib/transfer-copy": require("../transfer-copy"),
  "../../lib/balance-check": require("../balance-check"),
  "../../lib/hidden-shared-customers": {
    subscribeHiddenSharedCustomers: () => () => {},
    readHiddenSharedCustomers: () => hiddenRelationships,
    hideSharedCustomer: async (vault: string, rel: string) => {
      assert.equal(vault, "vault");
      hiddenRelationships.add(rel);
      dirty = true;
    },
    showSharedCustomer: async (_vault: string, rel: string) => {
      hiddenRelationships.delete(rel);
      dirty = true;
    },
  },
  "../../lib/db-tx": {
    isLimitedVault: () => limitedBook,
    getSessionAccountIdSync: () => signedOut ? null : accountId,
    getAccountIdSync: () => accountId,
    getActiveVaultIdSyncMaybe: () => vaultId,
    onAccountIdentityChanged: (fn: () => void) => {
      identityListeners.add(fn);
      return () => identityListeners.delete(fn);
    },
    isSessionEnded: () => signedOut,
    // Only for the balance that stands alone on the first frame.
    getFirstRowSync: () => ({ note: staffNote }),
  },
  "../../lib/effective-account": { resolveAccountIdCandidates: async () => ["account"] },
  "../../lib/event-log": {
    appendEntrySettled: async (args: any) => {
      settledWrites.push(args);
      await settlementWriteImpl(args);
    },
    RoleGateRejectionError: dummyError,
    SettleNotZeroError: dummyError,
  },
  "../../lib/export": {
    exportPersonStatement: async (...args: any[]) => {
      exports.push(args);
      if (exportFailure) throw exportFailure;
      return null;
    },
    savedMessage: () => null,
  },
  "../../lib/export-feedback": compileUI("../export-feedback", {
    "./export/options": { ExportScopeError },
    "./export-copy": compileUI("../export-copy", {
      "./i18n": { getLocale: () => balanceLabelLocale ?? (rtl ? "fa" : "en") },
    }),
  }),
  "../../lib/export/shared-record": require("../export/shared-record"),
  "../../lib/ledger-events": {
    trackCustomerRead: (reading: Promise<unknown>) => reading,
    onLedgerApplied(fn: (vault: string) => void) {
      ledgerListeners.add(fn);
      return () => ledgerListeners.delete(fn);
    },
    useLedgerRefresh(_: string, load: () => Promise<void>) {
      ledgerRefresh = load;
    },
  },
  "../../lib/direction": {
    bidiIsolate: (value: string) => value,
    ltrIsolate: (value: string) => value,
    rowDir: (r: boolean) => ({ flexDirection: r ? "row-reverse" : "row" }),
    textDir: (r: boolean) => ({ textAlign: r ? "right" : "left" }),
    trackingSafe: () => ({}),
    useIsRTL: () => rtl,
  },
  "../../lib/fonts": { fonts: {}, sansLineHeight: (_: number, h: number) => h },
  "../../lib/format": {
    formatAmount: (amount: number) => `amount:${Math.abs(amount)}`,
    formatDate: () => "fixture date",
  },
  "../../lib/money": require("../money"),
  "../../lib/running-balance": require("../running-balance"),
  "../../lib/entry-action-labels": {
    useEntryActionPreset: () => entryActionPreset,
    getEntryActionLabels: (preset: EntryActionPreset) =>
      preset === "default"
        ? { incoming: "person.action.iReceived", outgoing: "person.action.iGave" }
        : alternateEntryLabels,
  },
  "../../lib/live-link-copy": require("../live-link-copy"),
  "../../lib/i18n": {
    getLocale: () => balanceLabelLocale ?? (rtl ? "fa" : "en"),
    resolveShareLang: (value: string) => value,
    t: (key: string, values?: Record<string, any>) =>
      balanceLabelLocale &&
      (key === "tab.balance.confirmed" ||
        key === "tab.balance.recorded" ||
        key === "tab.balance.pending")
        ? translations.tIn(balanceLabelLocale, key, values)
        : key === "tab.recordingMode.fixed"
          ? `${key}:${values?.mode}`
          : key + (values?.count == null ? "" : `:${values.count}`),
  },
  "../../lib/jalali": { formatSettlementDate: () => "fixture date" },
  "../../lib/calendar": { useCalendar: () => calendar },
  "../../lib/share": {
    BillMediaShareError: class extends Error {},
    billSenderName: (self: any) => self?.kaata_name ?? self?.shop_name ?? self?.name ?? "Kaata",
    shareKaataCurrenciesViaWhatsApp: (...args: any[]) => {
      const call: any = { args };
      shares.push(call);
      args[4]?.("preparing");
      return new Promise<boolean>((resolve, reject) => {
        call.resolve = resolve;
        call.reject = reject;
      });
    },
  },
  "../../lib/bill-link-settings": {
    getBillPreferences: async (vault: string, customerId?: string) => {
      preferenceReads++;
      const override = vault === "vault" && customerId === "person" ? customerLanguage : undefined;
      return { language: override ?? preference, messages: { ...billMessages } };
    },
    getBillLinksEnabled: async (vault: string) => {
      billLinksReads.push({ vault, account: accountId });
      return billLinksReadGate ?? billLinksEnabled;
    },
  },
  "../../lib/tally-search": { filterTallies, filterTalliesByNote, noteSearchTerms },
  "../../lib/tally-date-filter": { filterTalliesByDate, formatDateRangeLabel },
  "../../lib/tally-summary": { summarizeTallyFlows },
  "../../lib/tally-list-filter": tallyListFilter,
  "../../lib/selection-summary": { summarizeSelectionEntries },
  "../../lib/multi-currency-view": multiCurrencyView,
  "../../lib/tabs/link-status": require("../tabs/link-status"),
  "../../lib/tabs/use-invitation-time": { useInvitationTime: () => Date.now() },
  "../../lib/tabs/recording-mode": require("../tabs/recording-mode"),
  "../../lib/tabs/due-reminder": {
    ...compileUI("../tabs/due-reminder", {
      "../auth": {},
      "../db-tx": {},
      "./api": {},
      "./recording-mode": require("../tabs/recording-mode"),
    }),
    claimSharedDueOffer: async () => true,
  },
  "../../lib/recent-entry": {
    onCustomerSaved: require("../recent-entry").onCustomerSaved,
    peekSavedEntry: () => justSaved,
    takeSavedEntry: () => {
      const taken = justSaved;
      justSaved = null;
      return taken;
    },
  },
  "../../lib/use-customer-groups": {
    useCustomerGroups: () => ({
      groups: [{ id: "family", name: "Family", member_count: 1 }],
      groupsByPerson: { [params.id]: ["family"] },
      loaded: true,
      failed: false,
    }),
  },
  "../../lib/tabs/db": {
    listOpenTabLinksForPerson: async () => [
      ...(link?.closed_at == null && link ? [link] : []),
      ...[...currencyPeriods.values()].flatMap((period) =>
        period.tab?.closed_at == null && period.tab ? [period.tab] : [],
      ),
    ],
    getTabLink: async (id: string) => {
      if (tabLinkReadGate) return tabLinkReadGate;
      const target = tabLinksById.get(id) ?? (link?.tab_id === id ? link : null);
      return target ? { ...target } : null;
    },
    getLatestTabLinkForPerson: async (_: string, code: string) =>
      currencyPeriods.has(code)
        ? (currencyPeriods.get(code)!.tab ?? null)
        : link && (link.currency ?? "AFN") === code
          ? { ...link }
          : null,
    getFinancialTabLinkForPerson: async (_: string, code: string) =>
      currencyPeriods.get(code)?.financialTab,
    listPreLinkEntries: async (tab: any) => [
      ...(currencyPeriods.get(tab.currency)?.preLink ?? preLink),
    ],
    listFailedTabEntries: async () => [...failed],
    listTabSettlements: async (tabId: string) => [
      ...([...currencyPeriods.values()].find((period) => period.tab?.tab_id === tabId)?.markers ??
        markers),
    ],
    listScopedTabSettlements: async (tabId: string) => {
      if (scopedMarkers) {
        const known = [
          link,
          ...tabLinksById.values(),
          ...[...currencyPeriods.values()].map((period) => period.tab),
        ].filter(Boolean);
        const anchor = known.find((candidate) => candidate.tab_id === tabId);
        return scopedMarkers.filter((marker) =>
          known.some(
            (source) =>
              source.tab_id === marker.tab_id &&
              source.currency === anchor?.currency &&
              source.vault_id === anchor?.vault_id &&
              source.relationship_id === anchor?.relationship_id,
          ),
        );
      }
      const scoped = [...currencyPeriods.values()].find((period) => period.tab?.tab_id === tabId);
      return (scoped?.markers ?? markers).map((marker) => ({ ...marker, tab_id: tabId }));
    },
  },
  "../../lib/tabs/inbox-reads": {
    markTabNoticesSeen: (value: any, context: any) => seen.push({ rev: value.rev, ...context }),
  },
  "../../lib/tabs/link": {
    getPendingContactGroupSettings: async () =>
      unfinishedInvite ? { requestId: unfinishedInvite } : null,
    cancelPendingContactInvitation: async (id: string, _session: unknown, requestId: string) => {
      abandonedInvitations.push({ id, requestId });
      if (unfinishedInvite !== requestId) return false;
      unfinishedInvite = null;
      return true;
    },
    changeTallyRemoval: async (
      target: any,
      entryId: string,
      action: string,
      requestId: string,
      rev?: number,
    ) => {
      removalCalls.push({ link: { ...target }, entryId, action, requestId, rev });
      await removalImpl();
    },
    ...Object.fromEntries(
      [
        "acceptEntry",
        "disputeEntry",
        "regenerateInviteLink",
        "cancelContactInvitation",
        "unlinkContact",
        "removeTallyDirect",
        "decideCorrection",
        "withdrawProposal",
        "withdrawDirectChange",
        "settleSharedTab",
      ].map((name) => [
        name,
        async (target: any, entryId: string) => {
          sharedActions.push({ name, link: { ...target }, entryId });
          if (name === "settleSharedTab") await sharedSettlementImpl(target);
          if (name === "removeTallyDirect") return removeDirectImpl(entryId);
          if (name === "withdrawDirectChange") return { ok: true };
        },
      ]),
    ),
    TabAuthUnavailableError: dummyError,
    TabClosedError: dummyError,
    TabPermissionError: dummyError,
  },
  "../../lib/tabs/sync": {
    requestTabSync() {},
    watchTab(tabId: string) {
      watched.set(tabId, (watched.get(tabId) ?? 0) + 1);
      return () => watched.set(tabId, (watched.get(tabId) ?? 1) - 1);
    },
    onTabApplied: (fn: (event: any) => void) => {
      tabListeners.add(fn);
      return () => tabListeners.delete(fn);
    },
  },
  "../../lib/tabs/errors": {
    TabApiError: dummyError,
    TabInputError: dummyError,
    TabReviewFinalError: dummyError,
  },
  "../../lib/projection": { applyEventMutex: { runExclusive: (fn: () => any) => fn() } },
  "../../lib/tabs/chapters": { afterSharedSettlement, sharedHistory, visibleTally },
  "../../lib/tokens": {
    icon: {},
    radius: {},
    TOUCH_MIN: 44,
    typography: { heading: { fontSize: 20 }, title: { fontSize: 16 } },
  },
  "../../lib/use-vault-role": {
    useVaultPermission: () => true,
    useActiveVaultWriteCaps: () => ({
      canCreate,
      canAmend,
      canDelete: canAmend,
      canCreateShared: canCreate,
      canAmendShared: canAmend,
      canEditPerson: canAmend,
      canManageGroups: canAmend,
      canConfigureCredit: true,
      resolved: roleKnown,
    }),
    useTallyNoteAccess: () => ({ canAddTallyNote: true, canRemoveTallyNote: canAmend }),
    peekVaultAction: (_vault: string, _account: string, action: string) =>
      action === "tally_note.add" || (action === "entry.create" ? canCreate : canAmend),
  },
  "../../lib/use-vault-summary": { useMembersCount: () => 1 },
  "../../lib/tally-viewport": { openedScrollTarget, tallyScrollTarget },
  "../../lib/tally-review-feedback": { compareTallyReviews },
  "../../lib/customer-reminders": { reminderOwnerScope: reminderOwner },
  "../../lib/recurring-copy": require("../recurring-copy"),
};
mocks["../../lib/use-slow"] = compileUI("../use-slow", { react: mocks.react }, {
  setTimeout: timeout,
  clearTimeout: (id: number) => timers.delete(id),
});
mocks["../../components/BalanceCard"] = compileUI("../../components/BalanceCard", {
  "react/jsx-runtime": mocks["react/jsx-runtime"],
  "react-native": native,
  "../lib/direction": mocks["../../lib/direction"],
  "../lib/tokens": mocks["../../lib/tokens"],
  "./CustomerBalanceCarousel": { useCustomerBalancePageMotion: () => true },
  "./MoneyPaper": { MoneyPaper: "MoneyPaper" },
  "./RollingNumber": {
    MoneyFigure: (props: any) =>
      jsx("MoneyFigure", {
        children: [
          jsx("Text", { testID: props.testID, children: props.value }),
          props.unit && jsx("Text", { testID: props.unitTestID, children: props.unit }),
        ],
      }),
  },
});
mocks["../../components/EntryActionPair"] = compileUI("../../components/EntryActionPair", {
  "react/jsx-runtime": mocks["react/jsx-runtime"],
  "react-native": native,
  "@expo/vector-icons": mocks["@expo/vector-icons"],
  "../lib/colors": mocks["../../lib/colors"],
  "../lib/direction": mocks["../../lib/direction"],
  "../lib/fonts": mocks["../../lib/fonts"],
  "../lib/tokens": mocks["../../lib/tokens"],
});
// Execute the real automatic handoff hook inside the actual person screen.
mocks["../../lib/use-search-focus-effect"] = {
  useSearchFocusEffect: mocks["expo-router"].useFocusEffect,
};
// The buttons of a tally are the real ones: what may be done (lib/record-view.ts and the
// rules of the data layer), the words, the questions and what a press does. Only the
// writes themselves are played here.
const recordParts = require("../record-view");
/** Everything a file imports is empty, except what is named. For its pure functions. */
const onlyPure = (file: string, real: Record<string, unknown> = {}) =>
  compileUI(file, new Proxy(real, { has: () => true, get: (own, name: string) => own[name] ?? {} }));
const editTexts = new Proxy(
  {},
  {
    get:
      (_, name: string) =>
      (...args: unknown[]) =>
        (editWords(balanceLabelLocale ?? (rtl ? "fa" : "en")) as any)[name](...args),
  },
);
const customerAccounts = compileUI("../customer-accounts", {
  "./entry-date": require("../entry-date"),
  "./money": money,
  "./record-view": recordParts,
  "./tabs/recording-mode": require("../tabs/recording-mode"),
  "./tally-change": require("../tally-change"),
});
const firstFrame = compileUI("../first-frame", { "./db-tx": mocks["../../lib/db-tx"] });
const customerVisit = compileUI("../customer-visit", { "./db-tx": mocks["../../lib/db-tx"] });
Object.assign(mocks, {
  "../../lib/record-view": recordParts,
  "../../lib/edit-text": editTexts,
  "../../lib/customer-accounts": customerAccounts,
  "../../lib/customer-credit": { prepareCustomerCredit: async () => {} },
  "../../lib/customer-details": {
    rightsOf: onlyPure("../customer-details", { "./record-view": recordParts }).rightsOf,
    readCustomerDetails: async ({ scope, entries: read }: any) => ({
      scope,
      access: {
        role: "owner",
        canCreate,
        canAmend,
        canDelete: canAmend,
        canEditPerson: canAmend,
        canAddNote: true,
        canRemoveNote: canAmend,
      },
      books: true,
      owner: null,
      facts: new Map(read.map(({ id }: any) => [id, factsById.get(id) ?? NOTHING_HANGS])),
      attribution: new Map(),
      notSent: notSentCodes,
    }),
  },
  "../../lib/customer-visit": customerVisit,
  "../../lib/first-frame": firstFrame,
  "../../lib/tally-hint": { wantsTallyHint: () => hintWanted },
  "../../lib/tally-notes": { listTallyNotes: async () => timelineNotes },
  "../../lib/tally-place": require("../tally-place"),
  "../../lib/use-signed-out": { useSignedOut: () => signedOut },
  "../../lib/use-tally-places": compileUI("../use-tally-places", {
    react,
    "./customer-accounts": customerAccounts,
    "./edit-text": editTexts,
    "./entry-facts": { withPhotos: onlyPure("../entry-facts").withPhotos },
    "./record-view": recordParts,
  }),
  "../../components/CustomerLine": compileUI("../../components/CustomerLine", {
    "react/jsx-runtime": mocks["react/jsx-runtime"],
    "react-native": native,
    "@expo/vector-icons": mocks["@expo/vector-icons"],
    "../lib/bidi": { ltrIsolate: (value: string) => value },
    "../lib/colors": mocks["../../lib/colors"],
    "../lib/customer-reference": compileUI("../customer-reference", {
      "./direction": mocks["../../lib/direction"],
    }),
    "../lib/direction": mocks["../../lib/direction"],
    "../lib/edit-text": editTexts,
    "../lib/phone": { formatPhoneForDisplay: (value: string) => value },
    "../lib/fonts": mocks["../../lib/fonts"],
    "../lib/tokens": mocks["../../lib/tokens"],
  }),
  "../../components/RecordActions": compileUI("../../components/RecordActions", {
    react,
    "react/jsx-runtime": mocks["react/jsx-runtime"],
    "react-native": { ...native, AccessibilityInfo: {} },
    "@expo/vector-icons": mocks["@expo/vector-icons"],
    "../lib/colors": mocks["../../lib/colors"],
    "../lib/direction": mocks["../../lib/direction"],
    "../lib/edit-text": editTexts,
    "../lib/record-view": recordParts,
    "../lib/tokens": { ...mocks["../../lib/tokens"], space: {} },
  }),
  "../../components/useTallyActions": compileUI("../../components/useTallyActions", {
    react,
    "react/jsx-runtime": mocks["react/jsx-runtime"],
    "expo-crypto": mocks["expo-crypto"],
    "expo-router": mocks["expo-router"],
    "./RecordQuestion": compileUI("../../components/RecordQuestion", {
      react,
      "react/jsx-runtime": mocks["react/jsx-runtime"],
      "../lib/edit-text": editTexts,
      "./ConfirmDialog": { ConfirmDialog: "ConfirmDialog" },
    }),
    "./Toast": mocks["../../components/Toast"],
    "../lib/db-tx": mocks["../../lib/db-tx"],
    "../lib/db": { ...mocks["../../lib/db"], unarchivePerson: async () => {} },
    "../lib/deletions": {
      deleteTallies: async (rows: any[], personId: string) => {
        const ids = rows.map(({ id }) => id);
        const scope = { vaultId, accountId };
        deletedTogether.push({ ids, personId, scope });
        const refused = await deleteTogetherImpl(ids);
        if (refused) return refused;
        entries = entries.filter(({ id }) => !ids.includes(id));
        const deletion = {
          token: { groupId: `group-${deletedTogether.length}`, ...scope, installId: "phone" },
          until: Date.now() + 15_000,
          personId,
          entries: rows,
        };
        openDeletions.push(deletion);
        return { ok: true, pending: false, deletion };
      },
      openDeletions: () => openDeletions,
      bringBack: async (deletion: any) => {
        broughtBack.push(deletion.token.groupId);
        openDeletions = openDeletions.filter((one) => one !== deletion);
        entries = [...entries, ...deletion.entries].sort((a, b) => b.created_at - a.created_at);
        return true;
      },
      sayDeleted: (message: unknown) => saidDeleted.push(message),
      undoable: (deletion: any) => ({ until: deletion.until }),
    },
    "../lib/edit-text": editTexts,
    "../lib/entry-corrections": { undoTransfer: async () => ({ ok: true }) },
    "../lib/first-frame": firstFrame,
    "../lib/i18n": mocks["../../lib/i18n"],
    "../lib/record-view": recordParts,
    "../lib/shared-deletion": compileUI("../shared-deletion", {
      "./tabs/link": mocks["../../lib/tabs/link"],
    }),
    "../lib/tabs/link": mocks["../../lib/tabs/link"],
    "../lib/tabs/db": {
      dismissFailedCorrection: async (target: any, requestId: string) => {
        closedRefusals.push(`${target.tab_id}:${requestId}`);
        for (const [id, facts] of factsById)
          if (facts.refusedId === requestId) factsById.set(id, NOTHING_HANGS);
      },
    },
    "../lib/tabs/not-sent": {
      dismissNotSentTallies: async (_: unknown, id: string) => {
        dismissedNotSent.push(id);
        notSentCodes = new Map([...(notSentCodes ?? [])].filter(([one]) => one !== id));
        return { ok: true, value: 1 };
      },
    },
    "../lib/tally-refusal": compileUI("../tally-refusal", {
      "./auth": { SessionChangedError: class extends Error {} },
      "./db-tx": mocks["../../lib/db-tx"],
      "./db": mocks["../../lib/db"],
      "./edit-text": editTexts,
      "./entry-corrections": { EntryCorrectionError: class extends Error {} },
      "./event-log": { RoleGateRejectionError: class extends Error {} },
      "./i18n": mocks["../../lib/i18n"],
      "./record-view": recordParts,
      "./tabs/errors": {
        TabApiError: dummyError,
        TabAuthUnavailableError: class extends Error {},
        TabClosedError: class extends Error {},
        TabLinkedEntryError: class extends Error {},
        TabPermissionError: class extends Error {},
        TabReviewFinalError: class extends Error {},
      },
    }),
    "../lib/tally-hint": { noteTallyChanged: async () => void hintDays++ },
    "../lib/transfer-fill": require("../transfer-fill"),
  }),
});
mocks["../../lib/hawala-queue"] = { UnsentHawalaError: class extends Error {} };
mocks["../../lib/native-search"] = { afterNativeSearchClosed: () => false };
mocks["../../lib/use-reminder-ping"] = compileUI("../use-reminder-ping", {
  react,
  "react-native": native,
  "expo-router": mocks["expo-router"],
  "./db-tx": mocks["../../lib/db-tx"],
  "./customer-reminders": {
    reminderOwnerScope: reminderOwner,
    reminderTimezone: () => "Asia/Kabul",
    listCustomerReminders: async () => reminderReadGate ?? reminderRows,
  },
  "./reminder-ping-intent": intents,
});
const out: any = {};
new Function(
  "require",
  "exports",
  "setTimeout",
  "clearTimeout",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "__DEV__",
  "Date",
  ts.transpileModule(readFileSync(require.resolve("../../app/person/[id]"), "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText,
)(
  (name: string) => {
    const loading = mockLoadingComponent(name, native.ActivityIndicator);
    if (loading) return loading;
    const rates = !(name in mocks) && mockRates(name);
    if (rates) return rates;
    assert.ok(name in mocks, name);
    return mocks[name];
  },
  out,
  timeout,
  (id: number) => timers.delete(id),
  frame,
  (id: number) => frames.delete(id),
  false,
  class extends Date {
    static now() {
      return pageClock ? pageClock() : super.now();
    }
  },
);
function render() {
  cursor = 0;
  dirty = false;
  tree = out.default();
  onFrame?.();
}
async function flush() {
  // Loads use real async ordering (mutex/Promise.all/focus continuation).
  // Re-render changed state and apply effects until those microtasks settle.
  // What hangs on the tallies is read after them, so a load takes two rounds.
  for (let i = 0; i < 60; i++) {
    if (dirty || !tree) render();
    const effects = pendingEffects;
    pendingEffects = [];
    effects.forEach((effect) => effect());
    await Promise.resolve();
  }
  if (dirty) render();
}
function unmount() {
  for (const slot of slots) if (slot?.cleanup) slot.cleanup();
  tree = null;
  slots = [];
  cursor = 0;
  pendingEffects = [];
  frames.clear();
}
/** What an opened row of this tally shows: worked out from what the page gave the row,
 *  with the same function the row uses. */
const viewOfRow = (row: Node) =>
  row.props.refusalCode !== undefined
    ? notSentView(row.props.refusalCode, row.props.rights, row.props.account)
    : recordView(
        row.props.entry,
        row.props.facts ?? NO_FACTS,
        row.props.rights,
        row.props.settled ?? null,
        row.props.account,
      );
const buttonsOf = (row: Node): RecordButton[] => {
  const view = viewOfRow(row);
  return view.pills
    ? [{ action: "accept" }, { action: "reject" }]
    : [view.start, view.end].filter((button): button is RecordButton => !!button);
};
const offered = (row: Node) => buttonsOf(row).map(({ action }) => action);
/** Presses a button that really stands there. */
const press = (row: Node, action: RecordAction) => {
  const button = buttonsOf(row).find((one) => one.action === action);
  assert.ok(button, `${row.props.entry.id} offers ${action}, not only ${offered(row)}`);
  return row.props.onAction(row.props.entry, button);
};
/** The one question before something is deleted or asked for. */
const question = () =>
  nodes(tree).find((node) => node.type === "ConfirmDialog" && node.props.visible && node.props.guarded);
const tally = (
  id: string,
  note: string,
  amount: number,
  date: number,
  tab?: any,
  type = "debt",
) => ({
  id,
  relationship_id: "relationship",
  type,
  amount_afn: amount,
  created_at: date,
  note,
  tab,
});
function fixture(shared = false) {
  pageFocused = true;
  entryActionPreset = "default";
  staffNote = null;
  timelineNotes = [];
  openedNoteComposer = 0;
  noteToOpen = null;
  noteToDelete = null;
  staffNoteHistory = [];
  noteReadGate = null;
  carouselInteractions = 0;
  currencyPeriods.clear();
  personReads.length = 0;
  entryReads.length = 0;
  settledWrites.length = 0;
  settlementWriteImpl = async () => {};
  sharedSettlementImpl = async () => {};
  selectedCurrency = "AFN";
  unmount();
  reminderRows = [];
  reminderReadGate = null;
  reducedMotion = false;
  scheduledKeyboardLayouts.length = 0;
  params = { id: "person" };
  appState = "active";
  preference = "en";
  calendar = "gregorian";
  canCreate = true;
  canAmend = true;
  enabledEntryCurrencies = ["AFN", "USD"];
  deletedEntries.length = 0;
  deletionScopes.length = 0;
  deletedTogether.length = 0;
  deleteTogetherImpl = async () => null;
  openDeletions = [];
  dismissedNotSent.length = 0;
  closedRefusals.length = 0;
  saidDeleted.length = 0;
  broughtBack.length = 0;
  factsById = new Map();
  notSentCodes = null;
  photoCounts = new Map();
  signedOut = false;
  hintWanted = true;
  hintDays = 0;
  uuids = 0;
  firstFrame.forgetFirstFrames();
  customerVisit.forgetVisits();
  deleteEntryImpl = async () => {};
  preferenceReads = 0;
  billMessages = {};
  customerLanguage = undefined;
  billLinksEnabled = true;
  billLinksReadGate = null;
  billLinksReads.length = 0;
  shares.length = 0;
  seen.length = 0;
  exports.length = 0;
  exportFailure = null;
  routes.length = 0;
  toasts.length = 0;
  now = 0;
  timers.clear();
  tabListeners.clear();
  appListeners.clear();
  person = {
    id: "person",
    name: "Synthetic person",
    phone: "+93700000001",
    balance: shared ? 5 : 3,
  };
  settlement = { count: 1, lastSettledAtMs: 200 };
  boundaries = [200];
  preLink = [];
  priorPeriods = [];
  historyReadGate = null;
  accountId = "account";
  vaultId = "vault";
  balanceLabelLocale = null;
  tabLinksById.clear();
  tabLinkReadGate = null;
  sharedActions.length = 0;
  removalCalls.length = 0;
  removalImpl = async () => {};
  failed = [];
  markers = [];
  scopedMarkers = null;
  link = null;
  unfinishedInvite = null;
  abandonedInvitations.length = 0;
  entries = [
    tally("new-rice", "rice bought", 2, 400, undefined, "payment"),
    tally("new-tea", "tea", 5, 300),
    tally("old-cash", "cash returned", 10, 150, undefined, "payment"),
    tally("old-rice", "rice old", 10, 100),
  ];
  if (shared) {
    const meta = (seq: number, status = "accepted", voided = false) => ({
      tab_id: "tab",
      seq,
      rev: seq,
      status,
      kind: "entry",
      by: "them",
      created_by: "b",
      voided,
    });
    link = {
      currency: "AFN",
      tab_id: "tab",
      role: "a",
      recording_mode: "review",
      relationship_id: "relationship",
      vault_id: "vault",
      closed_at: null,
      other_joined_at: 1,
      rev: 5,
    };
    entries = [
      tally("rejected-rice", "rice wrong", 99, 500, meta(5, "disputed")),
      tally("voided-rice", "rice cancelled", 99, 400, meta(4, "pending", true)),
      tally("new-tea", "tea", 5, 300, meta(3, "pending")),
      tally("old-cash", "cash returned", 10, 150, meta(2), "payment"),
      tally("old-rice", "rice old", 10, 100, meta(1)),
    ];
    preLink = [
      tally("pre-rice", "rice before link", 500, 50),
      tally("pre-tea", "tea before link", 1, 60),
    ];
    failed = [tally("failed-rice", "rice refused", 7, 600)];
    markers = [
      { id: "settlement", through_seq: 2, settled_at_ms: 200, actor_name: "Synthetic owner" },
    ];
  }
  dirty = true;
}

const reminderId = "12345678-1234-1234-1234-123456789abc";
function queueNotificationReminder(notificationKey: string) {
  const row = { id: reminderId, updated_at: 1, schedule_json: "{}" };
  reminderRows = [row];
  const key = intents.queueReminderPing({
    reminderId,
    personId: "person",
    vaultId,
    ownerScope: reminderOwner(),
    notificationKey,
    fingerprint: `${row.updated_at}:${row.schedule_json}:Asia/Kabul`,
  });
  params = { id: "person", reminderId, reminderActionKey: key };
  dirty = true;
  return key;
}

async function notificationReminderFlowTests() {
  for (const os of ["ios", "android"])
    for (const locale of [false, true]) {
      accountId = "account";
      vaultId = "vault";
      fixture();
      platform = os;
      rtl = locale;
      queueNotificationReminder(`native:${os}:${locale}`);
      assert.equal(shares.length, 0, "notification can't share before the ledger loads");
      await flush();
      await flush();
      assert.equal(
        shares.length,
        1,
        "native reminder intent automatically starts the real WhatsApp flow",
      );
      assert.deepEqual(
        shares[0].args[2].flatMap((section: any) => section.entries.map((e: any) => e.id)),
        entries.map((e) => e.id),
      );
      assert.ok(nodes(pingButton()).some((n) => n.type === "Spinner"));
      shares[0].resolve(true);
      await flush();
      blur();
      refocus();
      await flush();
      assert.equal(shares.length, 1, "returning to the customer doesn't prepare another draft");
    }
  fixture();
  params = { id: "person", reminderId, reminderActionKey: "made-up-url-flag" };
  await flush();
  await flush();
  assert.equal(shares.length, 0, "an arbitrary deep link can't automatically upload a statement");
  fixture();
  params = { id: "person", reminderId };
  await flush();
  await flush();
  assert.equal(shares.length, 0, "in-app reminder View keeps its normal manual flow");

  fixture();
  preference = "ask";
  queueNotificationReminder("native:ask");
  await flush();
  await flush();
  assert.equal(shares.length, 0);
  assert.equal(find("OptionSheet")?.props.visible, true, "Ask language opens automatically");
  find("OptionSheet")!.props.onSelect("fa");
  advance(220);
  await flush();
  assert.equal(shares.length, 1);
  assert.equal(shares[0].args[3], "fa");
  shares[0].resolve(true);
  await flush();

  fixture();
  appState = "background";
  queueNotificationReminder("native:foreground");
  await flush();
  await flush();
  assert.equal(shares.length, 0);
  appState = "active";
  appListeners.forEach((fn) => fn(appState));
  await flush();
  await flush();
  assert.equal(shares.length, 1, "cold launch waits for foreground");
  appState = "background";
  appListeners.forEach((fn) => fn(appState));
  assert.equal(shares[0].args[5].aborted, true, "leaving during automatic preparation aborts it");
  shares[0].resolve(false);
  await flush();
  appState = "active";
  appListeners.forEach((fn) => fn(appState));
  await flush();
  assert.equal(shares.length, 1, "aborted work doesn't replay on resume");

  fixture();
  queueNotificationReminder("native:changed-reminder");
  reminderRows[0].updated_at = 2;
  await flush();
  await flush();
  assert.equal(shares.length, 0, "edited/marked-done reminders don't auto-run stale notices");
  fixture();
  queueNotificationReminder("native:deleted-reminder");
  reminderRows = [];
  await flush();
  await flush();
  assert.equal(shares.length, 0);
  fixture();
  queueNotificationReminder("native:no-tallies");
  entries = [];
  await flush();
  await flush();
  assert.equal(shares.length, 0, "an empty ledger doesn't prepare a bogus statement");

  fixture();
  queueNotificationReminder("native:account-aba");
  let release!: (rows: any[]) => void;
  reminderReadGate = new Promise((resolve) => {
    release = resolve;
  });
  await flush();
  accountId = "other";
  identityListeners.forEach((fn) => fn());
  accountId = "account";
  identityListeners.forEach((fn) => fn());
  reminderReadGate = null;
  release(reminderRows);
  await flush();
  await flush();
  assert.equal(shares.length, 0, "account ABA invalidates an in-flight handoff");

  fixture();
  const key = queueNotificationReminder("native:leave-before-ready");
  await flush(); // if preparation starts, the normal blur abort still protects it
  blur();
  await flush();
  refocus();
  await flush();
  assert.equal(
    intents.hasReminderPing(key, {
      reminderId,
      personId: "person",
      vaultId,
      ownerScope: reminderOwner(),
    }),
    false,
  );
  assert.ok(shares.length <= 1, "leaving/revisiting can never prepare twice");
  unmount();
  assert.equal(identityListeners.size, 0, "all handoff identity listeners are removed");
  console.log(
    "PASS: real notification handoff auto-prepares once, respects Ask language, loading/foreground, deep-link isolation, reminder versions and account ABA",
  );
}

async function tallySelectionTests() {
  const start = () => {
    find("OverflowMenu")!
      .props.actions.find((action: any) => action.label === "selection.start")
      .onPress();
  };
  const toolbar = () => find("SelectionToolbar")!;
  const chooseAll = async () => {
    toolbar().props.onToggleAll();
    await flush();
  };
  const askDelete = async () => {
    toolbar().props.actions[0].onPress();
    await flush();
  };
  const nativeDialog = () => question()!;
  const dialog = () => {
    const confirmation = nativeDialog().props;
    assert.equal(confirmation.visible, true);
    assert.equal(confirmation.destructive, true);
    assert.equal(confirmation.confirmLabel, rtl ? "حذف" : "Delete");
    assert.ok(toolbar(), "The inline summary remains mounted behind confirmation");
    return { props: confirmation };
  };
  // A tally with a photo can't be brought back, so these are deleted one by one.
  const withPhotos = () => {
    factsById = new Map(entries.map(({ id }) => [id, { ...NO_FACTS, photos: 1 }]));
  };
  for (const direction of [false, true]) {
    rtl = direction;
    fixture();
    await flush();
    start();
    await flush();
    assert.equal(toolbar().props.count, 0);
    assert.equal(toolbar().props.total, 2, "select all includes only current, private tallies");
    assert.equal(find("SearchSheet"), undefined, "Tally search and selection remain on the page");
    assert.equal(
      nodes(tree).some((node) => node.type === "SelectionToolbar"),
      true,
    );
    assert.deepEqual(
      tallies().map((node) => [node.props.entry.id, !!node.props.selecting]),
      [
        ["new-rice", true],
        ["new-tea", true],
      ],
      "settled rows stay folded outside the editable selection",
    );
    assert.equal(
      nodes(tree).some((node) => node.props.testID === "select-tallies"),
      false,
    );
    assert.equal(words(tree).includes("selection.tallies"), false);
    const selectionTop = nodes(tree).find(
      (node) => node.props.testID === "customer-selection-controls",
    )!;
    assert.ok(selectionTop, "selection controls remain fixed over the scrolling list");
    const screenChildren = kids(kids(find("Safe"))[0]);
    assert.ok(
      nodes(screenChildren[0]).some((node) => node.props.accessibilityLabel === "common.back"),
    );
    assert.equal(
      screenChildren[1].type,
      "SearchKeyboardFrame",
      "selection does not move the keyboard-aware viewport below the header",
    );
    const frameContent = kids(find("SearchKeyboardFrame"))[0];
    const frameSiblings = kids(frameContent).slice(0, 2);
    assert.equal(frameSiblings[0], selectionTop);
    assert.ok(
      nodes(frameSiblings[1]).includes(find("ScrollView")!),
      "selection controls precede their gesture-wrapped scrolling sibling for accessibility",
    );
    assert.ok(kids(selectionTop).includes(toolbar()));
    const overlayStyle = flattenStyle(selectionTop.props.style);
    assert.equal(overlayStyle.position, "absolute");
    assert.equal(overlayStyle.top, 0);
    assert.equal(selectionTop.props.pointerEvents, "box-none");
    assert.ok(overlayStyle.zIndex > 0);
    assert.equal(overlayStyle.elevation, undefined, "the toolbar owns its existing shadow");
    assert.equal(overlayStyle.overflow, "visible", "the card's shadow is not clipped");
    assert.equal(overlayStyle.backgroundColor, undefined, "rounded margins reveal the list below");
    assert.equal(nodes(tree).filter((node) => node.type === "SelectionToolbar").length, 1);
    assert.equal(
      nodes(find("SearchKeyboardFrame")).includes(toolbar()),
      true,
      "the overlay shares the list's stable keyboard-aware frame",
    );
    assert.equal(
      nodes(find("ScrollView")).includes(toolbar()),
      false,
      "selection controls do not scroll away",
    );
    assert.ok(find("TextInput"), "Search remains available while selecting tallies");
    assert.ok(nodes(searchFooter()).includes(find("TextInput")!));
    assert.equal(
      nodes(searchFooter()).includes(toolbar()),
      false,
      "bottom search has no duplicate selection toolbar",
    );
    const bottomInset = flattenStyle(byTestId("customer-tally-content")!.props.style).paddingBottom;
    assert.equal(
      flattenStyle(find("ScrollView")!.props.contentContainerStyle).paddingTop,
      12,
      "the initial gap belongs to scroll content, outside the floating panel",
    );
    const retainedSelectionLayout = selectionTop.props.onLayout;
    retainedSelectionLayout({ nativeEvent: { layout: { height: 220 } } });
    await flush();
    assert.equal(
      flattenStyle(find("ScrollView")!.props.contentContainerStyle).paddingTop,
      232,
      "the first tally starts below the measured controls plus breathing room",
    );
    find("ScrollView")!.props.onScroll({ nativeEvent: { contentOffset: { y: 300 } } });
    retainedSelectionLayout({ nativeEvent: { layout: { height: 220 } } });
    await flush();
    assert.equal(flattenStyle(find("ScrollView")!.props.contentContainerStyle).paddingTop, 232);
    assert.equal(
      flattenStyle(byTestId("customer-tally-content")!.props.style).paddingBottom,
      bottomInset,
      "selection spacing leaves the search dock's bottom reservation unchanged",
    );
    const balances = nodes(tree).find((node) => node.props.testID === "customer-balances")!;
    assert.equal(
      flattenStyle(balances.props.style).display,
      "none",
      "selection removes the whole balance section from layout",
    );
    assert.equal(balances.props.pointerEvents, "none");
    assert.equal(balances.props.accessibilityElementsHidden, true);
    assert.equal(balances.props.importantForAccessibility, "no-hide-descendants");
    assert.ok(
      nodes(balances).includes(find("CustomerBalanceCarousel")!),
      "the retained carousel preserves the visit's page and manual-stop state",
    );
    assert.equal(
      find("CustomerBalanceCarousel")!.props.active,
      false,
      "hidden balance cards cannot advance automatically",
    );
    assert.ok(
      nodes(balances).some((node) => flattenStyle(node.props.style)?.height === 16),
      "the hidden section includes its leading spacer",
    );
    assert.equal(toolbar().props.actions[0].disabled, true);
    const first = tallies().find((row) => row.props.entry.id === "new-rice")!;
    first.props.onToggleSelection(first.props.entry);
    await flush();
    assert.equal(toolbar().props.count, 1);
    assert.equal(tallies()[0].props.selected, true);
    assert.deepEqual(toolbar().props.financialSummary, {
      debtCount: 0,
      creditCount: 1,
      debt: 0,
      credit: 2,
      collect: 0,
      pay: 2,
      net: -2,
      pending: false,
    });
    await chooseAll();
    assert.equal(toolbar().props.count, 2);
    assert.deepEqual(
      toolbar().props.financialSummary,
      {
        debtCount: 1,
        creditCount: 1,
        debt: 5,
        credit: 2,
        collect: 3,
        pay: 0,
        net: 3,
        pending: false,
      },
      "Selected tally totals pair each direction's transaction count and amount, with a separate remaining balance",
    );
    await chooseAll();
    assert.equal(toolbar().props.count, 0);
    assert.ok(
      [...backListeners].some((back) => back()),
      "Android back clears selection before leaving the contact",
    );
    await flush();
    assert.equal(toolbar(), undefined);
    assert.equal(
      nodes(tree).find((node) => node.props.testID === "customer-selection-controls"),
      undefined,
    );
    assert.equal(flattenStyle(find("ScrollView")!.props.contentContainerStyle).paddingTop, 0);
    retainedSelectionLayout({ nativeEvent: { layout: { height: 480 } } });
    await flush();
    assert.equal(
      flattenStyle(find("ScrollView")!.props.contentContainerStyle).paddingTop,
      0,
      "a late closed-panel measurement cannot retain blank space",
    );
    assert.equal(find("CustomerBalanceCarousel")!.props.active, true);
    const restoredBalances = nodes(tree).find((node) => node.props.testID === "customer-balances")!;
    assert.equal(flattenStyle(restoredBalances.props.style)?.display, undefined);
    assert.equal(restoredBalances.props.pointerEvents, "auto");
    assert.equal(restoredBalances.props.accessibilityElementsHidden, false);
    tallies()[0].props.onLongPress(tallies()[0].props.entry);
    await flush();
    const sheet = nodes(tree).find((node) => node.type === "BottomSheet" && node.props.visible)!;
    sheet.props.actions.find((action: any) => action.label === "selection.start").onPress();
    await flush();
    assert.equal(toolbar().props.count, 1, "selecting from a tally's options seeds that tally");
    retainedSelectionLayout({ nativeEvent: { layout: { height: 480 } } });
    await flush();
    assert.equal(
      flattenStyle(find("ScrollView")!.props.contentContainerStyle).paddingTop,
      232,
      "a reopened selection rejects the previous panel's late layout event",
    );
    nodes(tree)
      .find((node) => node.props.testID === "customer-selection-controls")!
      .props.onLayout({ nativeEvent: { layout: { height: 260 } } });
    await flush();
    assert.equal(
      flattenStyle(find("ScrollView")!.props.contentContainerStyle).paddingTop,
      272,
      "current controls can grow for wrapping content without obscuring the first row",
    );
    const selectedSummary = toolbar().props.financialSummary;
    const keyboardBeforeDelete = keyboardDismissals;
    await askDelete();
    assert.equal(keyboardDismissals, keyboardBeforeDelete + 1);
    const cancelled = dialog().props;
    cancelled.onCancel();
    cancelled.onConfirm();
    await flush();
    assert.equal(nativeDialog(), undefined);
    assert.equal(toolbar().props.count, 1, "Cancel preserves the selected tally");
    assert.deepEqual(toolbar().props.financialSummary, selectedSummary, "Cancel preserves totals");
    assert.deepEqual(deletedTogether, [], "cancel is non-destructive");
    await chooseAll();
    await askDelete();
    const visibleConfirmation = dialog().props;
    assert.equal(
      plain(visibleConfirmation.title),
      direction ? "2 ثبت حذف شود؟" : "Delete 2 tallies?",
    );
    assert.ok(
      visibleConfirmation.description.endsWith(
        editWords(direction ? "fa" : "en").editText("canUndo"),
      ),
      `the question says that they can come back: ${visibleConfirmation.description}`,
    );
    const confirm = visibleConfirmation.onConfirm;
    const pendingBalance = deferred<string | null>();
    noteReadGate = pendingBalance.promise;
    confirm();
    confirm();
    await flush();
    assert.equal(saidDeleted.length, 0, "no success over the old balance");
    assert.ok(toolbar(), "selection remains until the new rows arrive");
    noteReadGate = null;
    pendingBalance.resolve(null);
    await flush();
    assert.deepEqual(
      deletedTogether,
      [
        {
          ids: ["new-rice", "new-tea"],
          personId: "person",
          scope: { vaultId: "vault", accountId: "account" },
        },
      ],
      "double confirmation deletes the selected tallies once, together",
    );
    assert.deepEqual(deletedEntries, [], "nothing is deleted a second time one by one");
    assert.equal(toolbar(), undefined);
    assert.deepEqual(
      tallies()
        .filter((row) => row.props.deleted)
        .map((row) => row.props.entry.id),
      ["new-rice", "new-tea"],
      "both keep their place, struck through",
    );
    assert.equal(saidDeleted.length, 1, "one message for all of them");
    assert.ok(saidDeleted[0].undo, "with one Undo");
    const closingConfirmation = nodes(tree).find(
      (node) => node.type === "ConfirmDialog" && node.props.guarded,
    )!;
    assert.equal(closingConfirmation.props.visible, false);
    assert.equal(
      closingConfirmation.props.title,
      visibleConfirmation.title,
      "Fast deletion retains the last visible count throughout the dialog's closing animation",
    );
    assert.equal(closingConfirmation.props.description, visibleConfirmation.description);
    assert.ok(
      entries.some((entry) => entry.id === "old-rice"),
      "settled history remains intact",
    );
  }

  fixture();
  await flush();
  query("tea");
  await flush();
  start();
  await flush();
  await chooseAll();
  query("rice");
  await flush();
  assert.equal(
    toolbar().props.count,
    1,
    "Changing search preserves selected tallies outside its results",
  );
  assert.equal(toolbar().props.total, 1, "Only one current matching tally is selectable");
  assert.equal(toolbar().props.allSelected, false);
  await chooseAll();
  assert.equal(
    toolbar().props.count,
    2,
    "Select all adds current results to the existing selection",
  );
  assert.equal(toolbar().props.allSelected, true);
  await chooseAll();
  assert.equal(toolbar().props.count, 1, "Clear all only removes current search results");
  assert.equal(
    toolbar().props.financialSummary.net,
    5,
    "Hidden selected tallies remain in the totals",
  );
  assert.equal(toolbar().props.financialSummary.debtCount, 1);
  assert.equal(toolbar().props.financialSummary.creditCount, 0);
  dateControl().props.onChange({ start: 1000, end: 2000 });
  await flush();
  assert.equal(toolbar().props.count, 1, "Date filtering also preserves selected tallies");
  assert.equal(toolbar().props.total, 0);

  fixture();
  await flush();
  start();
  await flush();
  await chooseAll();
  // Together means all or none.
  deleteTogetherImpl = async () => ({ ok: false, reason: "changed" });
  await askDelete();
  dialog().props.onConfirm();
  await flush();
  assert.equal(toolbar().props.count, 2, "a refused deletion keeps the whole selection");
  assert.equal(tallies().some((row) => row.props.deleted), false, "and strikes nothing through");
  assert.equal(saidDeleted.length, 0, "and never says deleted");
  assert.equal(toasts.at(-1)?.[0], "selection.partialFailure:2");

  fixture();
  withPhotos();
  await flush();
  start();
  await flush();
  await chooseAll();
  deleteEntryImpl = async (id) => {
    if (id === "new-tea") throw new Error("synthetic failure");
  };
  await askDelete();
  dialog().props.onConfirm();
  await flush();
  assert.equal(toolbar().props.count, 1, "successful rows leave selection after a partial failure");
  assert.equal(tallies().find((row) => row.props.entry.id === "new-tea")?.props.selected, true);
  assert.ok(toasts.some((toast) => toast[0].startsWith("selection.partialFailure")));
  assert.equal(saidDeleted.at(-1)?.undo, null, "no Undo is promised where there is none");
  deleteEntryImpl = async () => {};
  await askDelete();
  dialog().props.onConfirm();
  await flush();
  assert.deepEqual(
    deletedEntries,
    ["new-rice", "new-tea", "new-tea"],
    "retry excludes an already deleted tally",
  );

  fixture();
  withPhotos();
  await flush();
  start();
  await flush();
  await chooseAll();
  let release!: () => void;
  deleteEntryImpl = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  await askDelete();
  dialog().props.onConfirm();
  await flush();
  assert.equal(toolbar().props.busy, true);
  toolbar().props.onClose();
  toolbar().props.onToggleAll();
  assert.ok([...backListeners].some((back) => back()));
  await flush();
  assert.equal(toolbar().props.count, 2, "in-flight controls cannot change the batch");
  vaultId = "another-vault";
  dirty = true;
  await flush();
  release();
  await flush();
  assert.deepEqual(
    deletedEntries,
    ["new-rice"],
    "vault change stops the batch before its next write",
  );
  assert.equal(toolbar(), undefined);
  assert.equal(toasts.length, 0, "old-scope completion does not notify the new vault");

  fixture();
  await flush();
  start();
  await flush();
  await chooseAll();
  canAmend = false;
  dirty = true;
  await flush();
  assert.equal(toolbar(), undefined, "role demotion clears selection immediately");
  assert.equal(
    nodes(tree).find((node) => node.props.testID === "select-tallies"),
    undefined,
  );

  fixture();
  await flush();
  start();
  await flush();
  await chooseAll();
  settlement = { count: 2, lastSettledAtMs: 1000 };
  boundaries = [200, 1000];
  await ledgerRefresh();
  await flush();
  assert.equal(toolbar(), undefined, "remote settlement removes all selection eligibility");

  fixture();
  await flush();
  query("tea");
  await flush();
  const pendingQuery = find("TextInput")!.props.onChangeText;
  const pendingDate = dateControl().props.onChange;
  start();
  await flush();
  await chooseAll();
  let finishSearchDelete!: () => void;
  deleteTogetherImpl = () =>
    new Promise((resolve) => {
      finishSearchDelete = () => resolve(null);
    });
  await askDelete();
  dialog().props.onConfirm();
  await flush();
  assert.equal(toolbar().props.busy, true);
  pendingQuery("rice");
  pendingDate(dateRangeBetween(0, 0));
  toolbar().props.onClose();
  nodes(tree)
    .find((node) => node.props.accessibilityLabel === "common.back")!
    .props.onPress();
  await flush();
  assert.equal(
    find("TextInput")!.props.value,
    "tea",
    "in-flight selection keeps query eligibility fixed",
  );
  assert.equal(dateControl().props.range, null);
  assert.ok(toolbar(), "In-flight removal prevents leaving selection");
  assert.deepEqual(routes, [], "Busy header back cannot navigate away from removal");
  finishSearchDelete();
  await flush();
  assert.equal(toolbar(), undefined);
  assert.deepEqual(
    deletedTogether.map(({ ids }) => ids),
    [["new-tea"]],
  );
  fixture();
  await flush();
  query("tea");
  await flush();
  start();
  await flush();
  assert.equal(
    toolbar().props.total,
    1,
    "filtered select all is limited to matching amendable tallies",
  );
  await chooseAll();
  await askDelete();
  assert.ok(nativeDialog(), "The page owns a standalone removal confirmation");
  const staleConfirmation = dialog().props;
  nodes(tree)
    .find((node) => node.props.accessibilityLabel === "common.back")!
    .props.onPress();
  staleConfirmation.onConfirm();
  await flush();
  assert.equal(toolbar(), undefined, "Header back ends selection and its pending confirmation");
  assert.equal(find("TextInput")!.props.value, "tea");
  assert.deepEqual(routes, [], "Header back clears selection before navigating");
  start();
  await flush();
  staleConfirmation.onConfirm();
  await flush();
  assert.deepEqual(deletedTogether, [], "A closed confirmation cannot delete a new selection");
  params = { id: "another-person" };
  dirty = true;
  await flush();
  assert.equal(toolbar(), undefined, "route changes never retain selection");

  fixture(true);
  await flush();
  assert.equal(
    find("OverflowMenu")!.props.actions.find((action: any) => action.label === "selection.start"),
    undefined,
    "pending, rejected and settled shared rows do not enter financial selection",
  );
  unmount();
  assert.equal(backListeners.size, 0);
  console.log(
    "PASS: tally selection, scoped select all, cancel/back, duplicate guards, partial retries, remote settlement and route/vault/role isolation in EN/FA",
  );
}

/** Edit and Delete on the page: right on the first frame, and nothing moves after it. */
async function tallyButtonsTests() {
  const row = (id: string) => tallies().find((node) => node.props.entry.id === id)!;
  const moneyButtons = () => words(tree).includes("person.action.iGave");
  const shown = () => ({
    rows: tallies().map((node) => ({
      id: node.props.entry.id,
      buttons: offered(node),
      photos: node.props.facts?.photos,
      open: node.props.openRequestKey,
      left: node.props.leftMinor,
    })),
    hint: !!find("TallyHint"),
    header: words(byTestId("customer-header")),
    money: moneyButtons(),
    search: !!find("TextInput"),
  });
  /** Every frame that has tallies on it says the same as the last one. */
  const steady = async (because: string) => {
    const drawn: string[] = [];
    onFrame = () => {
      if (tallies().length) drawn.push(JSON.stringify(shown()));
    };
    await flush();
    onFrame = null;
    assert.ok(drawn.length > 0, because);
    assert.deepEqual([...new Set(drawn)], [drawn.at(-1)], because);
  };
  const shared = (mode: string, by: "a" | "b", more: any = {}) => ({
    tab_id: "tab",
    seq: 1,
    rev: 3,
    status: "recorded",
    kind: "entry",
    by: by === "a" ? "me" : "them",
    created_by: by,
    recording_mode: mode,
    recording_mode_known: 1,
    ...more,
  });
  const plainShared = (mode: string, list: any[]) => {
    fixture(true);
    link = { ...link, recording_mode: mode, recording_mode_known: 1 };
    markers = [];
    preLink = [];
    failed = [];
    entries = list;
  };

  // Saving starts a single read before navigation. Back must retain the
  // scroll view whether that read has finished yet or not.
  const recent = require("../recent-entry") as typeof import("../recent-entry");
  for (const when of ["early", "quick", "late", "failed", "failed-covered", "newer"] as const) {
    fixture();
    const written = entries.shift()!;
    await flush();
    const scroll = find("ScrollView")!.props.ref;
    const scrolled: number[] = [];
    scroll.current = { scrollTo: ({ y }: { y: number }) => scrolled.push(y) };
    find("ScrollView")!.props.onLayout({ nativeEvent: { layout: { height: 400 } } });
    find("ScrollView")!.props.onScroll({ nativeEvent: { contentOffset: { y: 500 } } });
    const old = row("new-tea");
    const add = nodes(tree).find((n) => n.type === "Pressable" && words(n) === "person.action.iGave")!;
    blur();
    await flush();
    const before = entryReads.length;
    await recent.noteSavedEntry(params.id, written.id, { accountId, vaultId: "another" });
    await flush();
    assert.equal(entryReads.length, before, "another kaata cannot refresh the page");

    const gate = deferred<string | null>();
    noteReadGate = gate.promise;
    entries.unshift(written);
    justSaved = written.id;
    void recent.noteSavedEntry(params.id, written.id, { accountId, vaultId });
    await flush();
    assert.equal(entryReads.length, before + 1, "read starts behind the form");
    assert.equal(find("ScrollView")!.props.ref, scroll);
    assert.ok(row("new-tea") && !row(written.id), "keep the covered page in place");
    if (when === "early" || when === "newer") {
      gate.resolve(null);
      await flush();
      assert.ok(row(written.id)?.props.openRequestKey);
      assert.equal(justSaved, written.id, "only a visible page takes the offer");
      if (when === "early") {
        // Android may deliver the only layout of this row while still covered.
        byTestId("customer-tally-content")!.props.onLayout({ nativeEvent: { layout: { y: 200 } } });
        historyRows("current")!.props.onLayout({ nativeEvent: { layout: { y: 100 } } });
        byTestId("customer-tally-row-" + written.id)!.props.onLayout({
          nativeEvent: { layout: { y: 0, height: 60 } },
        });
        runFrames();
        assert.deepEqual(scrolled, [], "never scroll the covered page");
      }
      ledgerListeners.forEach((fn) => fn("other"));
      if (when === "newer") {
        entries.unshift(tally("remote", "later", 1, 500));
        ledgerListeners.forEach((fn) => fn(vaultId));
      }
    }
    if (when === "failed-covered") {
      noteReadGate = null;
      gate.reject(new Error("Synthetic covered refresh failure"));
      await flush();
    }
    const body = () => byTestId("customer-ledger-content")!.props;
    if (when === "early") onFrame = () => {
      assert.equal(find("ScrollView")?.props.ref, scroll, "no blank frame on return");
      assert.equal(body().pointerEvents, "auto", "already read, no blocked rows on return");
    };
    refocus();
    await flush();
    onFrame = null;
    runFrames();
    if (when === "early") {
      assert.equal(scrolled.length, 1);
      assert.ok(scrolled[0] > 0 && scrolled[0] < 300, "reveal the new row without resetting to the top");
    }
    if (when === "quick") {
      advance(140);
      find("ScrollView")!.props.onScrollBeginDrag?.();
      gate.resolve(null);
      await flush();
      byTestId("customer-tally-content")!.props.onLayout({ nativeEvent: { layout: { y: 200 } } });
      historyRows("current")!.props.onLayout({ nativeEvent: { layout: { y: 100 } } });
      byTestId("customer-tally-row-" + written.id)!.props.onLayout({
        nativeEvent: { layout: { y: 0, height: 60 } },
      });
      runFrames();
      assert.deepEqual(scrolled, [], "the user's drag takes priority over a pending reveal");
      advance(20);
      await flush();
      assert.equal(find("TallyFlowSummary")!.props.amountsPending, false, "no flash after a quick read");
    }
    if (when === "late" || when === "failed") {
      assert.equal(body().pointerEvents, "none");
      assert.equal(byTestId("customer-tally-content")!.props.blocked, true);
      assert.equal(body().collapsable, false);
      assert.equal(body().importantForAccessibility, "no-hide-descendants");
      const ledger = byTestId("customer-ledger")!.props;
      assert.equal(flattenStyle(ledger.style).opacity ?? 1, 1);
      assert.notEqual(ledger.pointerEvents, "none");
      assert.notEqual(byTestId("customer-header-actions")!.props.pointerEvents, "none");
      const amountOpacity = () =>
        flattenStyle(byTestId("customer-balance-amount-AFN")!.props.style).opacity ?? 1;
      advance(149);
      await flush();
      assert.equal(amountOpacity(), 1);
      assert.ok(!find("TallyFlowSummary")!.props.amountsPending);
      advance(1);
      await flush();
      assert.equal(amountOpacity(), 0.25);
      assert.ok(find("TallyFlowSummary")!.props.amountsPending);
      assert.equal(find("ScrollView")!.props.ref, scroll);
      old.props.onAction(old.props.entry, { action: "edit" });
      const menu = find("OverflowMenu")!.props.actions;
      const action = (label: string) => menu.find((item: any) => item.label === label);
      assert.ok(action("personEdit.export").disabled);
      assert.ok(action("selection.start").disabled);
      assert.ok(!action("notificationSettings.contact.title").disabled);
      assert.deepEqual(routes, [], "retained row presses cannot act on the old snapshot");
      if (when === "late") {
        add.props.onPress();
        assert.equal(routes.length, 1, "the very first press starts another tally");
        query("tea");
        await flush();
        assert.equal(find("TextInput")!.props.value, "tea");
      }
      if (when === "failed") gate.reject(new Error("Synthetic refresh failure"));
      else gate.resolve(null);
      await flush();
    }
    const retry = when === "newer" || when === "failed-covered";
    assert.equal(entryReads.length, before + (retry ? 2 : 1), "reuse only a successful, current read");
    if (when === "failed") {
      assert.ok(words(tree).includes("home.loadFailed"));
      assert.equal(find("CustomerBalanceCarousel"), undefined);
      assert.equal(byTestId("customer-actions"), undefined);
      assert.equal(justSaved, written.id, "a later successful read can still reveal it");
      add.props.onPress();
      assert.deepEqual(routes, [], "a failed refresh does not offer another entry");
    } else {
      assert.equal(body().pointerEvents, "auto");
      assert.equal(find("ScrollView")!.props.ref, scroll);
      if (when === "late") {
        assert.equal(find("TextInput")!.props.value, "tea", "keep a new search across the read");
        assert.equal(flattenStyle(byTestId("customer-balance-amount-AFN")!.props.style).opacity ?? 1, 1);
        assert.ok(!find("TallyFlowSummary")!.props.amountsPending);
        query("");
        await flush();
      }
      assert.ok(row(written.id)?.props.openRequestKey);
      assert.equal(justSaved, null);
      assert.equal(find("CustomerBalanceCarousel")!.props.saved.currency, "AFN");
      if (when === "newer") assert.ok(row("remote"), "a newer server write invalidates the read");
    }
    unmount();
    justSaved = null;
  }

  // The first read can finish with the second save already on its way.
  {
    fixture();
    await flush();
    const before = entryReads.length;
    const save = async (id: string) => {
      blur();
      await flush();
      const gate = deferred<string | null>();
      noteReadGate = gate.promise;
      entries.unshift(tally(id, id, 1, 600));
      justSaved = id;
      ledgerListeners.forEach((fn) => fn(vaultId));
      await recent.noteSavedEntry(params.id, id, { accountId, vaultId });
      await flush();
      refocus();
      await flush();
      return gate;
    };
    const first = await save("first-save");
    advance(180);
    await flush();
    const receive = nodes(tree).find((n) => n.type === "Pressable" && words(n) === "person.action.iReceived")!;
    receive.props.onPress();
    assert.equal(routes.length, 1);
    const second = await save("second-save");
    assert.equal(find("TallyFlowSummary")!.props.amountsPending, false, "each return gets its own delay");
    first.resolve(null);
    await flush();
    assert.equal(byTestId("customer-ledger-content")!.props.pointerEvents, "none");
    assert.equal(justSaved, "second-save");
    second.resolve(null);
    await flush();
    assert.equal(entryReads.length, before + 2);
    assert.ok(row("first-save") && row("second-save")?.props.openRequestKey, "show both and open the latest");
    assert.equal(byTestId("customer-ledger-content")!.props.pointerEvents, "auto");
    unmount();
  }

  for (const sharedChange of [true, false]) {
    fixture(sharedChange);
    await flush();
    blur();
    await flush();
    const before = entryReads.length;
    const gate = deferred<string | null>();
    noteReadGate = gate.promise;
    entries = entries.map((entry) => entry.id === "new-tea" ? { ...entry, amount_afn: 9 } : entry);
    if (sharedChange)
      tabListeners.forEach((fn) => fn({ relationshipId: "relationship", origin: "pull" }));
    else ledgerListeners.forEach((fn) => fn(vaultId));
    await flush();
    assert.equal(entryReads.length, before);
    refocus();
    await flush();
    assert.equal(byTestId("customer-ledger-content")!.props.pointerEvents, "none", "a covered change blocks stale actions");
    gate.resolve(null);
    await flush();
    assert.equal(row("new-tea").props.entry.amount_afn, 9);
    assert.equal(byTestId("customer-ledger-content")!.props.pointerEvents, "auto");
    assert.equal(entryReads.length, before + 1);
    unmount();
  }

  for (const covered of [true, false]) {
    fixture();
    await flush();
    blur();
    await flush();
    const before = entryReads.length;
    const gate = deferred<string | null>();
    noteReadGate = gate.promise;
    justSaved = "new-tea";
    void recent.noteSavedEntry(params.id, justSaved, { accountId, vaultId });
    await flush();
    if (!covered) refocus();
    await flush();
    accountId = "another-account";
    justSaved = null;
    identityListeners.forEach((notify) => notify());
    gate.resolve(null);
    await flush();
    if (covered) refocus();
    await flush();
    assert.equal(byTestId("customer-ledger-content")!.props.pointerEvents, "auto", "account change releases the ledger");
    assert.equal(entryReads.length, before + 2, "read again under the new account");
    assert.ok(row("new-tea"));
    unmount();
  }

  for (const os of ["android", "ios"] as const)
    for (const direction of [false, true]) {
      // The newest tally was just saved. Its row is drawn open, with its number of photos.
      fixture();
      platform = os;
      rtl = direction;
      factsById.set("new-rice", { ...NO_FACTS, photos: 2 });
      justSaved = "new-rice";
      await steady("nothing pops in after the tallies are there");
      assert.ok(row("new-rice").props.openRequestKey, "the tally that was just saved is open");
      assert.equal(row("new-tea").props.openRequestKey, undefined, "only that one");
      assert.deepEqual(offered(row("new-rice")), ["edit", "delete"]);
      assert.equal(row("new-rice").props.facts.photos, 2);
      assert.equal(find("TallyHighlight"), undefined, "without a flash");
      // The hint stands right above the first tally and is decided once.
      const order = nodes(tree);
      const hint = order.findIndex((node) => node.type === "TallyHint");
      const first = order.findIndex((node) => node.type === "EntryRow");
      assert.ok(hint > 0 && hint < first, "the hint stands above the first tally");
      hintWanted = false;
      dirty = true;
      await flush();
      assert.ok(find("TallyHint"), "it never leaves while one looks");
      unmount();
      dirty = true;
      await steady("a later visit without the hint");
      assert.equal(find("TallyHint"), undefined, "and is gone on the next visit");
      assert.equal(row("new-rice").props.openRequestKey, undefined, "every row is closed again");
      unmount();
    }

  // Home hands its row over: name and balance stand on the very first frame.
  fixture();
  firstFrame.rememberPerson(person);
  render();
  assert.equal(find("LoadingSkeleton")?.props.variant, "list", "only the tallies are still read");
  assert.ok(words(tree).includes("Synthetic person"));
  assert.ok(moneyButtons(), "and both money buttons");
  await flush();
  unmount();
  // A second visit has the tallies on its first frame too.
  firstFrame.rememberPerson(person);
  dirty = true;
  render();
  assert.deepEqual(rowIds(), ["new-rice", "new-tea"], "what the page showed the last time");
  assert.deepEqual(offered(row("new-tea")), ["edit", "delete"], "with their buttons");
  await flush();
  unmount();
  // Unless the customer changed on Home in the meantime.
  person = { ...person, balance: 99 };
  firstFrame.rememberPerson(person);
  dirty = true;
  render();
  assert.deepEqual(rowIds(), [], "an old page never stands under a new amount");
  await flush();
  unmount();
  console.log("PASS: newest tally open, hint, photos and buttons stand from the first frame");

  // A deleted tally keeps its place, says so, and Undo brings it back.
  for (const direction of [false, true]) {
    fixture();
    rtl = direction;
    deleteTogetherImpl = async () => {
      person = { ...person, balance: -2 };
      return null;
    };
    await flush();
    const before = rowIds();
    press(row("new-tea"), "delete");
    await flush();
    assert.ok(question(), "it asks first");
    question()!.props.onConfirm();
    await flush();
    assert.deepEqual(deletedTogether.map(({ ids }) => ids), [["new-tea"]]);
    assert.deepEqual(rowIds(), before, "the row keeps its place");
    const gone = row("new-tea");
    assert.ok(gone.props.deleted?.deletion, "crossed out, with Undo");
    assert.equal(gone.props.onToggleSelection, undefined, "it can't be selected any more");
    person = { ...person, balance: 3 };
    gone.props.onAction(gone.props.entry, { action: "undo" });
    gone.props.onAction(gone.props.entry, { action: "undo" });
    await flush();
    assert.deepEqual(broughtBack, ["group-1"], "one Undo, however often it is tapped");
    assert.deepEqual(rowIds(), before);
    assert.equal(row("new-tea").props.deleted, undefined);
    assert.deepEqual(offered(row("new-tea")), ["edit", "delete"]);
    // Deleted again, then the page is left and opened: gone, but for as long as Undo works.
    press(row("new-tea"), "delete");
    await flush();
    question()!.props.onConfirm();
    await flush();
    openDeletions = [];
    unmount();
    dirty = true;
    await flush();
    assert.deepEqual(rowIds(), ["new-rice"], "it leaves on the next visit");
    unmount();
  }
  console.log("PASS: a deleted tally keeps its place with Undo and leaves on the next visit");

  // Whoever wrote a tally may change it alone. The other one reads why, in both roles.
  for (const role of ["a", "b"] as const) {
    plainShared("notify", [
      tally("mine", "mine", 5, 400, shared("notify", role, { by: "me", seq: 2 })),
      tally("theirs", "theirs", 6, 300, shared("notify", role === "a" ? "b" : "a", { by: "them" })),
    ]);
    link = { ...link, role };
    await flush();
    assert.deepEqual(offered(row("mine")), ["edit", "delete"], `${role}: my own tally`);
    // Never the other side's. A correction of my own is the way that works.
    assert.deepEqual(offered(row("theirs")), ["recordCorrection"], `${role}: not theirs`);
    assert.ok(viewOfRow(row("theirs")).reasons.length > 0, "with the reason");
    assert.equal(typeof row("mine").props.onToggleSelection, "function");
    assert.equal(row("theirs").props.onToggleSelection, undefined);
    row("theirs").props.onAction(row("theirs").props.entry, { action: "delete" });
    row("theirs").props.onAction(row("theirs").props.entry, { action: "edit" });
    await flush();
    assert.equal(question(), undefined, "an old press can't get around it");
    assert.equal(routes.length, 0);
    unmount();
  }

  // Without internet: the tally says that its deletion waits. It never says "deleted".
  plainShared("notify", [tally("mine", "mine", 5, 400, shared("notify", "a"))]);
  const direct = removeDirectImpl;
  removeDirectImpl = async (id) => {
    entries = entries.map((entry) =>
      entry.id === id
        ? {
            ...entry,
            tab: {
              ...entry.tab,
              direct_change: { action: "remove", request_id: "later", replacement: null },
            },
          }
        : entry,
    );
    return { requestId: "later", status: "waiting" };
  };
  await flush();
  press(row("mine"), "delete");
  await flush();
  question()!.props.onConfirm();
  await flush();
  assert.deepEqual(rowIds(), ["mine"]);
  assert.equal(row("mine").props.deleted, undefined, "nothing says deleted while it only waits");
  assert.equal(saidDeleted.length, 0);
  assert.equal(toasts.length, 0);
  assert.equal(viewOfRow(row("mine")).pill, "sending", "the row says that it was not sent yet");
  const [back] = offered(row("mine")).slice(-1);
  assert.ok(back === "undo" || back === "takeBack", "and it can be taken back");
  press(row("mine"), back);
  await flush();
  assert.deepEqual(
    sharedActions.map(({ name }) => name),
    ["removeTallyDirect", "withdrawDirectChange"],
  );
  assert.deepEqual(toasts, [], "it went well, so nothing is said on top");
  removeDirectImpl = direct;
  unmount();
  console.log("PASS: own and foreign tallies of a notify account; a deletion that waits says so");

  // A change that was refused stands on the row until it is closed.
  plainShared("notify", [tally("mine", "mine", 5, 400, shared("notify", "a"))]);
  factsById.set("mine", {
    ...NOTHING_HANGS,
    refused: "entry_settled",
    refusedDirect: "remove",
    refusedId: "lost",
  });
  await steady("a refusal is there from the first frame");
  const refused = viewOfRow(row("mine"));
  assert.ok(refused.reasons.length > 0);
  assert.equal(refused.close?.action, "close");
  row("mine").props.onAction(row("mine").props.entry, refused.close);
  await flush();
  assert.deepEqual(closedRefusals, ["tab:lost"]);
  assert.equal(viewOfRow(row("mine")).close ?? null, null, "read once, then gone");
  assert.deepEqual(offered(row("mine")), ["edit", "delete"]);
  unmount();

  // Never sent: written once more, or taken off this list.
  fixture(true);
  notSentCodes = new Map([["failed-rice", "entry_invalid"]]);
  await flush();
  nodes(tree)
    .find((node) => node.type === "Pressable" && words(node).startsWith("tab.notSent"))!
    .props.onPress();
  await flush();
  const lostRow = () => row("failed-rice");
  assert.equal(lostRow().props.refusalCode, "entry_invalid");
  assert.deepEqual(offered(lostRow()), ["recordAgain", "delete"]);
  press(lostRow(), "recordAgain");
  assert.equal(routes.at(-1).params.mode, "again");
  press(lostRow(), "delete");
  await flush();
  question()!.props.onConfirm();
  await flush();
  assert.deepEqual(dismissedNotSent, ["failed-rice"]);
  assert.deepEqual(sharedActions, [], "nothing goes to the other side");
  unmount();
  console.log("PASS: a refused change and a tally that was never sent");

  // Signed out: one line with Sign in stands where the money buttons were.
  fixture(true);
  signedOut = true;
  await steady("signed out from the first frame");
  assert.ok(find("SignedOutLine"));
  assert.equal(moneyButtons(), false, "no button that can't work");
  for (const node of tallies())
    assert.deepEqual(
      offered(node).filter((action) => action !== "signIn"),
      [],
      "a shared tally offers signing in and nothing that would fail",
    );
  assert.equal(find("SignInHere"), undefined);
  find("SignedOutLine")!.props.onSignIn();
  await flush();
  assert.ok(find("SignInHere"), "without leaving the page");
  assert.equal(routes.length, 0);
  unmount();

  // Nobody wrote anything yet: the empty page itself offers Edit and Remove.
  fixture();
  entries = [];
  boundaries = [];
  settlement = { count: 0, lastSettledAtMs: null };
  person = { ...person, balance: 0 };
  await flush();
  const empty = find("EmptyCustomer")!;
  const content = byTestId("customer-tally-content")!;
  assert.ok(kids(find("ScrollView")).includes(content), "empty tallies must grow into the remaining viewport");
  assert.ok(nodes(content).includes(empty), "the empty state stays in the growing tally area");
  assert.equal(empty.props.removable, true);
  assert.equal(find("TallyHint"), undefined, "nothing to tap yet");
  empty.props.onEdit();
  assert.equal(routes.at(-1).pathname, "/person/[id]/edit");
  canAmend = false;
  unmount();
  dirty = true;
  await flush();
  assert.equal(find("EmptyCustomer")!.props.onEdit, undefined, "not for a clerk who may only add");
  unmount();
  // The invitation was taken back before anybody joined: private again, as on Home.
  for (const shared of [0, 1]) {
    fixture();
    entries = [];
    boundaries = [];
    settlement = { count: 0, lastSettledAtMs: null };
    person = { ...person, balance: 0, tab_id: "withdrawn", shared_for_list: shared };
    await flush();
    assert.equal(find("EmptyCustomer")!.props.removable, !shared);
    unmount();
  }
  // The hint would be wrong where only the other side writes, or for a clerk.
  fixture();
  canAmend = false;
  await flush();
  assert.equal(find("TallyHint"), undefined);
  unmount();
  plainShared("notify_one_way", [tally("theirs", "t", 5, 400, shared("notify_one_way", "a", { by: "them" }))]);
  link = { ...link, role: "b" };
  await flush();
  assert.deepEqual(rowIds(), ["theirs"]);
  assert.equal(find("TallyHint"), undefined, "nothing there can be edited or deleted");
  unmount();
  console.log("PASS: signed out, an empty customer and where the hint would be wrong");

  // A long account: what happens to one tally draws one row again, not all of them.
  fixture();
  entries = Array.from({ length: 400 }, (_, index) => tally(`t${index}`, "tea", 1, 100_000 - index));
  boundaries = [];
  settlement = { count: 0, lastSettledAtMs: null };
  person = { ...person, balance: 400 };
  await flush();
  const propsOf = () => new Map(tallies().map((node) => [node.props.entry.id, node.props]));
  const earlier = propsOf();
  assert.ok(earlier.size > 0);
  let release = () => {};
  deleteTogetherImpl = () => new Promise((resolve) => (release = () => resolve("changed")));
  press(row("t3"), "delete");
  await flush();
  question()!.props.onConfirm();
  await flush();
  const drawnAgain = [...propsOf()].filter(([id, props]) => {
    const before: any = earlier.get(id);
    return Object.keys({ ...before, ...props }).some((key) => before[key] !== props[key]);
  });
  assert.deepEqual(
    drawnAgain.map(([id]) => id),
    ["t3"],
    "only the tally that is being deleted is drawn again",
  );
  assert.equal(row("t3").props.busyAction, "delete");
  release();
  await flush();
  assert.equal(row("t3").props.busyAction, undefined);
  assert.equal(row("t3").props.deleted, undefined);
  unmount();
  console.log("PASS: 400 tallies: one row is drawn again, not all of them");
}

async function sharedListTests() {
  const action = (icon: string) => find("OverflowMenu")!.props.actions.find((a: any) => a.icon === icon);
  for (const permissions of ["editor", "clerk", "viewer"]) {
    fixture(true);
    canCreate = permissions !== "viewer";
    canAmend = permissions === "editor";
    await flush();
    const hide = action("eye-off-outline");
    assert.ok(hide, permissions + " can hide an open shared account without editing it");
    const before = JSON.stringify(entries);
    await hide.onPress();
    await flush();
    assert.deepEqual([...hiddenRelationships], ["relationship"]);
    await action("eye-outline").onPress();
    await flush();
    assert.equal(hiddenRelationships.size, 0);
    assert.equal(JSON.stringify(entries), before);
    assert.equal(removalCalls.length, 0);
    assert.equal(sharedActions.length, 0);
    accountId = "changed";
    await hide.onPress();
    assert.equal(hiddenRelationships.size, 0);
    unmount();
  }
  for (const state of ["limited", "signed-out", "private"]) {
    fixture(state !== "private");
    limitedBook = state === "limited";
    signedOut = state === "signed-out";
    await flush();
    assert.equal(action("eye-off-outline"), undefined, state);
    limitedBook = false;
    unmount();
  }
}

async function sharedRemovalTests() {
  const prepare = () => {
    fixture(true);
    rtl = false;
    markers = [];
    boundaries = [];
    settlement = { count: 0, lastSettledAtMs: null };
    link = { ...link, role: "a", recording_mode: "review", recording_mode_known: 1 };
    person.name = "Ahmad";
    entries = [
      tally("agreed", "Agreed rice", 20, 500, {
        tab_id: "tab",
        seq: 3,
        rev: 7,
        status: "accepted",
        kind: "entry",
        by: "me",
        created_by: "a",
        local_pending: false,
        voided: false,
        recording_mode: "review",
        recording_mode_known: 1,
      }),
    ];
    entries[0].currency = "AFN";
    preLink = [];
    failed = [];
  };
  const row = () => tallies().find((node) => node.props.entry.id === "agreed")!;
  const confirmation = () =>
    nodes(tree).find(
      (node) =>
        node.type === "ConfirmDialog" &&
        node.props.visible &&
        node.props.title.startsWith("tab.removal."),
    )!;
  for (const os of ["android", "ios"]) {
    prepare();
    platform = os;
    await flush();
    assert.equal(
      typeof row().props.onLongPress,
      "function",
      "shared tallies open existing actions",
    );
    row().props.onLongPress(row().props.entry);
    await flush();
    const menu = nodes(tree).find((node) => node.type === "BottomSheet" && node.props.visible)!;
    assert.deepEqual(
      menu.props.actions.map((action: any) => action.label),
      ["Ask to correct", "Ask to delete", "selection.start"],
      "holding a tally shows its own two buttons once more, and Select",
    );
    menu.props.actions[2].onPress();
    await flush();
    const toolbar = find("SelectionToolbar")!;
    assert.equal(toolbar.props.count, 1);
    assert.equal(toolbar.props.financialSummary.net, 20);
    assert.deepEqual(
      toolbar.props.actions.map((action: any) => action.key),
      ["request-removal"],
    );
    toolbar.props.actions[0].onPress();
    await flush();
    assert.equal(removalCalls.length, 0, "selecting a command requires a separate confirmation");
    const confirm = confirmation().props.onConfirm;
    confirm();
    confirm();
    await flush();
    assert.equal(removalCalls.length, 1, "double confirmation sends once");
    assert.deepEqual(removalCalls[0], {
      link,
      entryId: "agreed",
      action: "request",
      requestId: "uuid",
      rev: 7,
    });
    assert.deepEqual(deletedEntries, [], "shared selection never calls local soft delete");
    assert.equal(entries[0].tab.status, "accepted");
    assert.equal(entries[0].amount_afn, 20, "a removal request does not change agreed money");
  }
  for (const action of ["approve", "decline"] as const) {
    prepare();
    params = { id: "person", entryId: "agreed", notificationKey: "removal-notice" };
    entries[0].tab = {
      ...entries[0].tab,
      removal_state: "pending",
      removal_request_by: "them",
      removal_request_id: "pending-request",
    };
    await flush();
    assert.equal(
      row().props.openRequestKey,
      "person:agreed:removal-notice",
      "incoming notices open the exact row",
    );
    assert.deepEqual(offered(row()), ["keep", "yesDelete"], "a request is answered, not repeated");
    press(row(), action === "approve" ? "yesDelete" : "keep");
    await flush();
    if (action === "approve") {
      assert.equal(removalCalls.length, 0, "saying yes to a deletion asks once more");
      assert.equal(question()!.props.destructive, true);
      question()!.props.onConfirm();
      await flush();
    } else assert.equal(question(), undefined, "keeping it changes nothing, so nothing is asked");
    assert.equal(removalCalls.length, 1);
    assert.equal(removalCalls[0].action, action);
    assert.equal(removalCalls[0].requestId, "pending-request", "decisions name the exact request");
    assert.deepEqual(deletedEntries, []);
  }
  prepare();
  await flush();
  removalImpl = async () => {
    throw new Error("response lost");
  };
  press(row(), "askDelete");
  await flush();
  assert.equal(plain(question()!.props.title), "Ask Ahmad to delete 20 AFN?");
  question()!.props.onConfirm();
  await flush();
  assert.equal(toasts.at(-1)?.[1], "error", "a lost answer is never called sent");
  press(row(), "askDelete");
  await flush();
  question()!.props.onConfirm();
  await flush();
  assert.equal(removalCalls.length, 2);
  assert.equal(
    removalCalls[1].requestId,
    removalCalls[0].requestId,
    "deliberate retry keeps the request identity",
  );
  assert.equal(removalCalls[1].rev, removalCalls[0].rev);
  prepare();
  entries[0].tab = {
    ...entries[0].tab,
    removal_state: "pending",
    removal_request_by: "them",
    removal_request_id: "credit-blocked-request",
  };
  removalImpl = async () => {
    throw Object.assign(new dummyError("Credit limit"), { code: "credit_limit_exceeded" });
  };
  await flush();
  press(row(), "yesDelete");
  await flush();
  question()!.props.onConfirm();
  await flush();
  assert.equal(
    plain(toasts.at(-1)![0]),
    plain(editWords("en").editText("overLimit", { name: "Ahmad" })),
    "single-approval credit denial explains the existing limit restriction",
  );
  assert.equal(row().props.deleted, undefined, "and nothing is struck through");
  for (const restriction of ["role", "account", "blur"] as const) {
    prepare();
    await flush();
    press(row(), "askDelete");
    await flush();
    const confirm = question()!.props.onConfirm;
    if (restriction === "role") canAmend = false;
    if (restriction === "account") {
      accountId = "other-account";
      identityListeners.forEach((notify) => notify());
    }
    if (restriction === "blur") blur();
    dirty = true;
    await flush();
    confirm();
    await flush();
    assert.equal(removalCalls.length, 0, `${restriction} invalidates a retained confirmation`);
    assert.deepEqual(deletedEntries, []);
  }
  prepare();
  entries[0].tab = {
    ...entries[0].tab,
    removal_state: "pending",
    removal_request_by: "me",
    removal_request_id: "my-request",
  };
  await flush();
  assert.deepEqual(
    offered(row()),
    ["takeBack"],
    "requesters cannot approve their own removal, only take it back",
  );
  press(row(), "takeBack");
  await flush();
  assert.deepEqual(
    sharedActions.map(({ name, entryId }) => [name, entryId]),
    [["withdrawProposal", "agreed"]],
  );
  link = { ...link, closed_at: 900 };
  await ledgerRefresh();
  await flush();
  assert.deepEqual(
    offered(row()).filter((action) => action !== "recordCorrection"),
    [],
    "closed history does not demand an unavailable approval",
  );

  prepare();
  const afn = { ...person, currency: "AFN", balance: 20 };
  const usd = { ...person, currency: "USD", balance: 3, tab_id: undefined };
  person = { ...afn, currency_balances: [afn, usd] };
  entries = [
    { ...entries[0], currency: "AFN" },
    { ...tally("private-usd", "Private dollars", 3, 600), currency: "USD" },
  ];
  currencyPeriods.set("USD", { settlement: { count: 0, lastSettledAtMs: null }, boundaries: [] });
  await flush();
  find("OverflowMenu")!
    .props.actions.find((action: any) => action.label === "selection.start")
    .onPress();
  await flush();
  find("SelectionToolbar")!.props.onToggleAll();
  await flush();
  let mixed = find("SelectionToolbar")!;
  assert.equal(mixed.props.count, 2);
  assert.deepEqual(
    mixed.props.actions.map((action: any) => [action.key, action.label]),
    [
      ["delete", "Delete (1)"],
      ["request-removal", "tab.removal.requestCount:1"],
    ],
  );
  mixed.props.actions.find((action: any) => action.key === "delete").onPress();
  await flush();
  assert.ok(
    plain(question()!.props.description).includes("1 of them can’t be deleted here and stay."),
    question()!.props.description,
  );
  question()!.props.onConfirm();
  await flush();
  assert.deepEqual(
    deletedTogether.map(({ ids }) => ids),
    [["private-usd"]],
  );
  assert.equal(removalCalls.length, 0);
  mixed = find("SelectionToolbar")!;
  assert.equal(mixed.props.count, 1, "private deletion preserves the shared selection");
  mixed.props.actions.find((action: any) => action.key === "request-removal").onPress();
  await flush();
  confirmation().props.onConfirm();
  await flush();
  assert.equal(removalCalls[0].entryId, "agreed");

  prepare();
  entries.push({ ...entries[0], id: "second-agreed", tab: { ...entries[0].tab, seq: 4, rev: 8 } });
  removalImpl = async () => {
    if (removalCalls.at(-1)!.entryId === "second-agreed") throw new Error("offline");
    entries[0] = {
      ...entries[0],
      tab: {
        ...entries[0].tab,
        removal_state: "pending",
        removal_request_by: "me",
        removal_request_id: "uuid",
      },
    };
  };
  await flush();
  find("OverflowMenu")!
    .props.actions.find((action: any) => action.label === "selection.start")
    .onPress();
  await flush();
  find("SelectionToolbar")!.props.onToggleAll();
  await flush();
  find("SelectionToolbar")!
    .props.actions.find((action: any) => action.key === "request-removal")
    .onPress();
  await flush();
  confirmation().props.onConfirm();
  await flush();
  assert.equal(removalCalls.length, 2);
  assert.equal(
    find("SelectionToolbar")!.props.count,
    1,
    "failed requests stay selected for review and retry",
  );
  assert.deepEqual(deletedEntries, []);
  assert.ok(toasts.some((toast) => String(toast[0]).startsWith("tab.removal.partial")));

  prepare();
  person.balance = 0;
  entries.push({
    ...entries[0],
    id: "agreed-payment",
    type: "payment",
    tab: { ...entries[0].tab, seq: 4 },
  });
  await flush();
  assert.ok(
    nodes(tree).some(
      (node) => node.type === "Pressable" && node.props.accessibilityLabel === "person.settle.row",
    ),
  );
  entries[0].tab = {
    ...entries[0].tab,
    removal_state: "pending",
    removal_request_by: "them",
    removal_request_id: "pending",
  };
  await ledgerRefresh();
  await flush();
  assert.equal(
    nodes(tree).some(
      (node) => node.type === "Pressable" && node.props.accessibilityLabel === "person.settle.row",
    ),
    false,
    "pending removals block settlement UI",
  );
  console.log(
    "PASS shared tally removal: existing selection/menu, explicit requests and decisions, immutable pending amounts, stable retries, role/account/focus guards and no local deletion",
  );
}

async function comparisonScopeTests() {
  for (const change of ["read", "role", "empty"]) {
    fixture();
    await flush();
    find("OverflowMenu")!.props.actions.find((a: any) => a.icon === "calculator-outline").onPress();
    await flush();
    assert.ok(find("BalanceCheck"));
    const previous = { entries, person, settlement };
    roleKnown = change !== "role";
    failComparisonRead = change === "read";
    if (change === "empty") {
      entries = [];
      person = { ...person, balance: 0, last_entry_at: null, is_settled: 0 };
      settlement = { ...settlement, count: 0 };
    }
    dirty = true;
    if (roleKnown) await ledgerRefresh();
    await flush();
    assert.equal(find("BalanceCheck"), undefined);
    if (failComparisonRead) {
      const flow = find("TallyFlowSummary")!.props;
      assert.ok(flow.interactionEnabled, "filters work as soon as the comparison goes away");
      flow.onDirectionChange("received");
      await flush();
      assert.equal(find("TallyFlowSummary")!.props.filter, "received");
    }
    roleKnown = true;
    failComparisonRead = false;
    ({ entries, person, settlement } = previous);
    dirty = true;
    if (change !== "role") await ledgerRefresh();
    await flush();
    assert.equal(find("BalanceCheck"), undefined, change + " recovery must not reopen the comparison");
    unmount();
  }
}

async function inlineSearchScopeTests() {
  fixture();
  canCreate = canAmend = false;
  await flush();
  query("tea");
  await flush();
  const check = find("OverflowMenu")!.props.actions.find((action: any) => action.icon === "calculator-outline");
  assert.equal(find("BalanceCheck"), undefined);
  check.onPress();
  await flush();
  const comparison = find("BalanceCheck")!;
  assert.equal(comparison.props.personId, "person");
  assert.equal(comparison.props.vault, "vault");
  assert.equal(comparison.props.entries, undefined, "a search cannot supply partial entries");
  const exportAction = find("OverflowMenu")!.props.actions.find((a: any) => a.icon === "document-text-outline");
  exportAction.onPress();
  await flush();
  assert.equal(find("BalanceCheck"), undefined, "a second sheet must not strand a comparison behind it");
  check.onPress();
  await flush();
  find("ExportSheet")!.props.onDismiss();
  await flush();
  assert.equal(find("BalanceCheck"), undefined, "a delayed menu action cannot reopen it");
  check.onPress();
  await flush();
  assert.ok(find("BalanceCheck"));
  comparison.props.onClose();
  await flush();
  assert.equal(find("BalanceCheck"), undefined);
  assert.equal(shares.length, 0);
  assert.equal(settledWrites.length, 0);
  const convertBalance = () =>
    find("OverflowMenu")!.props.actions.find((action: any) => action.icon === "swap-horizontal-outline");
  fixture();
  entries[0].transfer_id = "paired";
  await flush();
  const paired = tallies().find((row) => row.props.entry.id === "new-rice")!;
  assert.deepEqual(offered(paired), ["undoTransfer"], "Transfer halves are never edited or deleted alone");
  assert.equal(paired.props.onToggleSelection, undefined, "Bulk deletion excludes transfer halves");
  fixture();
  entries[0].hawala_id = "hawala";
  factsById.set("new-rice", {
    ...NOTHING_HANGS,
    source: { kind: "hawala", id: "hawala", number: null },
  });
  await flush();
  const hawala = tallies().find((row) => row.props.entry.id === "new-rice")!;
  assert.deepEqual(offered(hawala), ["openHawala"], "A hawala is changed where it was written");
  press(hawala, "openHawala");
  assert.deepEqual(routes.at(-1), {
    pathname: "/hawala",
    params: { id: "hawala", vault: "vault", account: "account" },
  });
  assert.equal(hawala.props.onToggleSelection, undefined, "Bulk deletion excludes hawalas");
  convertBalance().onPress();
  assert.deepEqual(routes.at(-1), {
    pathname: "/transfer",
    params: { convert: "person", returnTo: "person", currency: selectedCurrency },
  }, "the customer menu opens a conversion for this balance");
  fixture(true);
  link.group_id = "shared-group";
  await flush();
  assert.equal(convertBalance(), undefined, "Shared customers cannot initiate private conversions");

  const actionSheet = () =>
    nodes(tree).find((node) => node.type === "BottomSheet" && node.props.visible);
  fixture();
  await flush();
  query("tea");
  await flush();
  tallies()[0].props.onLongPress(tallies()[0].props.entry);
  await flush();
  assert.ok(actionSheet(), "A tally long press opens its action menu");
  assert.equal(find("SelectionToolbar"), undefined, "Selection begins from the action menu");
  const select = actionSheet()!.props.actions.find(
    (action: any) => action.label === "selection.start",
  );
  actionSheet()!.props.onDismiss();
  select.onPress();
  await flush();
  assert.equal(find("SelectionToolbar")!.props.count, 1);
  assert.equal(tallies()[0].props.selected, true);

  for (const depart of ["person", "vault", "account", "blur"] as const) {
    fixture();
    await flush();
    query("tea");
    await flush();
    const staleRow = tallies()[0];
    const staleQuery = find("TextInput")!.props.onChangeText;
    const staleDate = dateControl().props.onChange;
    if (depart === "person") params = { id: "another-person" };
    else if (depart === "vault") vaultId = "another-vault";
    else if (depart === "account") accountId = "another-account";
    else blur();
    dirty = true;
    await flush();
    const beforeQuery = find("TextInput")?.props.value;
    const beforeRange = dateControl()?.props.range;
    staleRow.props.onLongPress(staleRow.props.entry);
    staleQuery("stale text");
    staleDate(dateRangeBetween(0, 0));
    await flush();
    assert.equal(actionSheet(), undefined, `${depart} invalidates the old tally gesture`);
    assert.equal(find("SelectionToolbar"), undefined);
    assert.equal(find("TextInput")?.props.value, beforeQuery, `${depart} rejects stale input`);
    assert.deepEqual(dateControl()?.props.range, beforeRange, `${depart} rejects stale dates`);
  }
}

async function sharedClosureReviewTests() {
  const entryRow = (id: string) => {
    const row = tallies().find((node) => node.props.entry.id === id);
    assert.ok(row, `shared tally ${id} is visible`);
    return row;
  };
  const prepareClosed = (reason: "account_deleted" | null) => {
    fixture(true);
    markers = [];
    boundaries = [];
    settlement = { count: 0, lastSettledAtMs: null };
    link = { ...link, closed_at: 10_000, closed_reason: reason };
    let seq = 0;
    const meta = (by: string, status = "pending") => ({
      tab_id: link.tab_id,
      seq: ++seq,
      rev: seq,
      kind: "entry",
      by,
      created_by: by === "me" ? "a" : "b",
      status,
      voided: false,
    });
    entries = [
      tally("incoming", "awaiting my review", 10, 600, meta("them")),
      tally("mine", "awaiting their review", 20, 500, meta("me")),
      tally("accepted", "accepted permanently", 30, 400, meta("me", "accepted")),
      tally("rejected", "rejected permanently", 40, 300, meta("me", "disputed")),
    ];
  };
  for (const os of ["ios", "android"])
    for (const reason of [null, "account_deleted"] as const) {
      platform = os;
      prepareClosed(reason);
      await flush();
      assert.equal(watched.get("tab"), 1, `${os}: closed history keeps live sync while focused`);
      const incoming = entryRow("incoming");
      const mine = entryRow("mine");
      assert.deepEqual(offered(incoming), ["accept", "reject"]);
      press(incoming, "accept");
      press(incoming, "reject");
      await flush();
      assert.equal(sharedActions.length, 1, "a double tap on both answers sends one of them");
      press(entryRow("incoming"), "reject");
      await flush();
      // My own tally that nobody has answered leaves without asking them.
      press(mine, "delete");
      await flush();
      assert.equal(sharedActions.length, 2, "deleting asks once");
      question()!.props.onConfirm();
      await flush();
      assert.deepEqual(
        sharedActions.map(({ name, link: target, entryId }) => [
          name,
          target.tab_id,
          target.closed_at,
          entryId,
        ]),
        [
          ["acceptEntry", "tab", 10_000, "incoming"],
          ["disputeEntry", "tab", 10_000, "incoming"],
          ["removeTallyDirect", "tab", 10_000, "mine"],
        ],
        "the screen dispatches final decisions without reopening sharing",
      );
      sharedActions.length = 0;
      assert.equal(entryRow("mine").props.deleted?.again, true, "and it keeps its place");
      for (const id of ["accepted", "rejected", "incoming"]) {
        const row = entryRow(id);
        assert.ok(!offered(row).includes("delete") && !offered(row).includes("edit"), id);
        // A button of the past, pressed after all.
        row.props.onAction(row.props.entry, { action: "delete" });
        await flush();
        assert.equal(question(), undefined);
      }
      assert.deepEqual(
        sharedActions,
        [],
        "reviewed tallies and another party's tally cannot be deleted without asking",
      );
      blur();
      assert.equal(watched.get("tab"), 0);
      refocus();
      await flush();
      assert.equal(watched.get("tab"), 1);
    }

  prepareClosed(null);
  const old = { ...link, tab_id: "old-period" };
  link = { ...link, tab_id: "latest-period", closed_at: null };
  tabLinksById.set(old.tab_id, old);
  entries[0].tab.tab_id = old.tab_id;
  await flush();
  press(entryRow("incoming"), "accept");
  await flush();
  press(entryRow("incoming"), "reject");
  await flush();
  assert.deepEqual(
    sharedActions.map(({ link: target }) => target.tab_id),
    ["old-period", "old-period"],
    "entry metadata selects the original period instead of the newest link",
  );

  prepareClosed(null);
  delete entries[0].tab.tab_id;
  await flush();
  press(entryRow("incoming"), "accept");
  await flush();
  assert.equal(
    sharedActions[0]?.link.tab_id,
    "tab",
    "old cached rows without a period ID use their displayed history link",
  );

  const warn = console.warn;
  console.warn = () => {};
  try {
    for (const mismatch of ["missing", "vault", "relationship"] as const) {
      prepareClosed(null);
      entries[0].tab.tab_id = "foreign-period";
      if (mismatch !== "missing")
        tabLinksById.set("foreign-period", {
          ...link,
          tab_id: "foreign-period",
          ...(mismatch === "vault"
            ? { vault_id: "other-vault" }
            : { relationship_id: "other-person" }),
        });
      await flush();
      press(entryRow("incoming"), "accept");
      await flush();
      press(entryRow("incoming"), "reject");
      await flush();
      assert.deepEqual(
        sharedActions,
        [],
        `${mismatch}: a row cannot review an unknown or out-of-scope period`,
      );
      assert.equal(toasts.length, 2, "scope failures give feedback without dispatching mutations");
    }
    for (const depart of ["account", "vault", "blur"] as const) {
      prepareClosed(null);
      await flush();
      const incoming = entryRow("incoming");
      let release!: (target: any) => void;
      const target = { ...link };
      tabLinkReadGate = new Promise((resolve) => {
        release = resolve;
      });
      press(incoming, "accept");
      if (depart === "account") accountId = "another-account";
      else if (depart === "vault") vaultId = "another-vault";
      else blur();
      release(target);
      await flush();
      assert.deepEqual(
        sharedActions,
        [],
        `${depart}: a lookup finishing after departure cannot submit a stale review`,
      );
    }
  } finally {
    console.warn = warn;
    tabLinkReadGate = null;
  }
  console.log(
    "PASS: closed-period reviews stay available, resolve the exact tally period, preserve finality, and reject wrong or departed scopes",
  );

  for (const locale of ["en", "fa", "ps"] as const) {
    prepareClosed(null);
    rtl = locale !== "en";
    balanceLabelLocale = locale;
    person = {
      ...person,
      balance: 30,
      tab_confirmed_balance: 30,
      tab_pending_count: 2,
      tab_pending_balance: 10,
    };
    await flush();
    const confirmed = translations.tIn(locale, "tab.balance.confirmed", {
      amount: "+amount:30",
      currency: "AFN",
    });
    const pending = translations.tIn(locale, "tab.balance.pending", {
      count: 2,
      amount: "+amount:10",
      currency: "AFN",
    });
    assert.ok(
      words(tree).includes("amount:30"),
      `${locale}: the confirmed headline remains visible`,
    );
    assert.ok(
      words(tree).includes(confirmed),
      `${locale}: confirmed money has its own localized label`,
    );
    assert.ok(
      words(tree).includes(pending),
      `${locale}: pending transaction count and signed net change remain explicit`,
    );
    assert.notEqual(confirmed, "tab.balance.confirmed");
    assert.notEqual(pending, "tab.balance.pending");
    person = { ...person, balance: 0, tab_confirmed_balance: -30, tab_pending_balance: -10 };
    await ledgerRefresh();
    await flush();
    for (const [key, amount] of [
      ["tab.balance.confirmed", "−amount:30"],
      ["tab.balance.pending", "−amount:10"],
    ] as const)
      assert.ok(
        words(tree).includes(translations.tIn(locale, key, { count: 2, amount, currency: "AFN" })),
        `${locale}: negative shared balances and pending repayments retain their direction`,
      );
    person = { ...person, tab_pending_balance: 0 };
    await ledgerRefresh();
    await flush();
    assert.ok(
      words(tree).includes(
        translations.tIn(locale, "tab.balance.pending", {
          count: 2,
          amount: "amount:0",
          currency: "AFN",
        }),
      ),
      "opposite pending tallies remain visible even when their net is zero",
    );
    person = { ...person, tab_pending_count: 0 };
    await ledgerRefresh();
    await flush();
    assert.ok(
      !words(tree).includes(
        translations.tIn(locale, "tab.balance.pending", {
          count: 0,
          amount: "amount:0",
          currency: "AFN",
        }),
      ),
      "no empty pending label after the last review",
    );
  }
  balanceLabelLocale = null;
  console.log(
    "PASS: the real person screen labels confirmed balance and pending count/net separately in English, Dari and Pashto",
  );
}

async function whatsappEditorTests() {
  for (const links of [true, false]) {
    fixture();
    preference = "ask";
    customerLanguage = "ps";
    billLinksEnabled = links;
    billMessages = { ps: "سلام {name}", en: "Hello {name}" };
    await flush();
    sendBill();
    await flush();
    const share = shares[0];
    assert.equal(share.args[3], "ps", "a saved customer language takes precedence over ask");
    assert.equal(share.args[6].messageTemplate, billMessages.ps);
    const edited = share.args[6].editMessage("سلام");
    await flush();
    const editor = find("WhatsAppMessageEditor")!.props;
    assert.equal(editor.lang, "ps");
    assert.equal(editor.includeBillLink, links);
    if (links) customerLanguage = "fa";
    editor.onConfirm("سلام");
    assert.equal(await edited, links ? null : "سلام", "recheck the same customer before sending");
    if (links) assert.equal(toasts.at(-1)?.[0], "share.edit.changed");
    share.resolve(!links);
    await flush();
    unmount();
  }
  for (const action of ["confirm", "cancel", "blur", "balance", "phone", "links", "language", "template"] as const) {
    fixture();
    preference = "fa";
    billMessages = { fa: "سلام {name}", en: "Hello {name}" };
    await flush();
    sendBill();
    await flush();
    const share = shares[0];
    assert.equal(share.args[6].messageTemplate, billMessages.fa);
    const edited = share.args[6].editMessage("سلام");
    await flush();
    const editor = find("WhatsAppMessageEditor")!.props;
    assert.equal(editor.initialMessage, "سلام");
    assert.equal(editor.lang, "fa");
    assert.equal(editor.includeBillLink, true);
    assert.equal(billLinksReads.length, 1);
    const review = await editor.loadMedia(false);
    assert.equal(await share.args[6].billMedia(), null, "discovery is not consent");
    if (action === "balance" || action === "phone") {
      person = action === "balance" ? { ...person, balance: 8 } : { ...person, phone: null };
      await ledgerRefresh();
      await flush();
    }
    if (action === "language") preference = "en";
    if (action === "template") billMessages.fa = "Updated";
    if (action === "links") billLinksEnabled = false;
    if (action === "cancel") editor.onCancel();
    if (action === "blur") blur();
    editor.onConfirm("سلام، تشکر", review.approve);
    assert.equal(await edited, action === "confirm" ? "سلام، تشکر" : null, action);
    if (action === "confirm") assert.equal(await share.args[6].billMedia(), "reviewed file");
    else await assert.rejects(share.args[6].billMedia());
    assert.equal(share.args[5].aborted, action !== "confirm");
    share.resolve(action === "confirm");
    await flush();
    assert.equal(find("WhatsAppMessageEditor"), undefined);
    assert.equal(
      toasts.at(-1)?.[0],
      ["balance", "phone", "links", "language", "template"].includes(action)
        ? "share.edit.changed"
        : undefined,
      "cancelling or leaving is silent, a stale reminder asks for review",
    );
    unmount();
  }
  fixture();
  await flush();
  sendBill();
  await flush();
  const share = shares[0];
  const message = share.args[6].editMessage("Hi");
  await flush();
  const editor = find("WhatsAppMessageEditor")!.props;
  await editor.loadMedia(false);
  editor.onConfirm("Hi");
  assert.equal(await message, "Hi");
  assert.equal(await share.args[6].billMedia(), null, "the sender can exclude files");
  share.resolve(true);
  await flush();
  sendBill();
  await flush();
  shares[1].reject(new mocks["../../lib/share"].BillMediaShareError());
  await flush();
  assert.equal(toasts.at(-1)?.[0], "share.media.sendFailed");
  unmount();
}

async function billLinkPreferenceTests() {
  fixture(true);
  link = { ...link, closed_at: 1000 };
  const earlier = {
    link: { tab_id: "unrestored-earlier-book", last_synced_at: null },
    entries: [tally("earlier-private-note", "Historical private note", 999, 1)],
  };
  priorPeriods = [earlier];
  await flush();
  assert.deepEqual(
    billLinksReads,
    [],
    "Loading a customer does not cache the send-time preference",
  );
  sendBill();
  await flush();
  assert.equal(
    shares.length,
    0,
    "Bill links retain the complete-history readiness check by default",
  );
  assert.equal(toasts.at(-1)?.[0], "tab.notDownloaded");
  let historicalReadAttempts = 0;
  Object.defineProperty(earlier.link, "last_synced_at", {
    get: () => {
      historicalReadAttempts++;
      throw Error("A plain reminder must not inspect an earlier bill cache");
    },
  });
  billLinksEnabled = false;
  sendBill();
  await flush();
  assert.equal(
    shares.length,
    1,
    "Known current balances can be sent without downloading old bill history",
  );
  assert.equal(shares[0].args[6].includeBillLink, false);
  assert.equal(shares[0].args[6].billMedia, undefined);
  assert.deepEqual(shares[0].args[2], [{ currency: "AFN", balance: 5, entries: [] }]);
  assert.equal(historicalReadAttempts, 0, "Link-free sends never inspect historical readiness");
  assert.deepEqual(billLinksReads, [
    { vault: "vault", account: "account" },
    { vault: "vault", account: "account" },
  ]);
  shares[0].resolve(true);
  await flush();
  person = { ...person, tab_unsynced: 1 };
  await ledgerRefresh();
  await flush();
  sendBill();
  await flush();
  assert.equal(
    shares.length,
    1,
    "An unknown current balance remains blocked with bill links disabled",
  );
  assert.equal(toasts.at(-1)?.[0], "tab.notDownloaded");
  assert.equal(historicalReadAttempts, 0);
  unmount();

  fixture();
  billLinksEnabled = false;
  const base = { ...person };
  person = {
    ...base,
    currency: "AFN",
    currency_balances: [
      { ...base, currency: "AFN", balance: 3 },
      { ...base, currency: "USD", balance: -7.25 },
      { ...base, currency: "EUR", balance: 0 },
    ],
  };
  await flush();
  query("no matching tally");
  dateControl().props.onChange(dateRangeBetween(Date.UTC(2026, 9, 26), Date.UTC(2026, 9, 26)));
  await flush();
  sendBill();
  await flush();
  assert.deepEqual(
    shares[0].args[2],
    [
      { currency: "AFN", balance: 3, entries: [] },
      { currency: "USD", balance: -7.25, entries: [] },
      { currency: "EUR", balance: 0, entries: [] },
    ],
    "Plain reminders preserve every separate current balance, including zero, without serializing rows or histories",
  );
  assert.equal(shares[0].args[6].includeBillLink, false);
  shares[0].resolve(true);
  await flush();
  unmount();

  fixture();
  await flush();
  const pendingSetting = deferred<boolean>();
  billLinksReadGate = pendingSetting.promise;
  const firstTap = chooseBill();
  firstTap();
  firstTap();
  await flush();
  assert.equal(
    billLinksReads.length,
    1,
    "The preference read is covered by the same-frame share lock",
  );
  assert.equal(preferenceReads, 0);
  assert.equal(shares.length, 0);
  assert.equal(pingButton().props.accessibilityState.busy, true);
  pendingSetting.resolve(false);
  billLinksReadGate = null;
  await flush();
  assert.equal(shares[0].args[6].includeBillLink, false);
  shares[0].resolve(true);
  await flush();
  sendBill();
  await flush();
  assert.equal(
    billLinksReads.length,
    2,
    "Each later send rereads the setting rather than reusing the previous result",
  );
  assert.equal(shares[1].args[6].includeBillLink, true);
  shares[1].resolve(true);
  await flush();
  unmount();

  fixture();
  await flush();
  const failedSetting = deferred<boolean>();
  billLinksReadGate = failedSetting.promise;
  sendBill();
  failedSetting.reject(Error("Synthetic preference read failure"));
  await flush();
  assert.equal(shares.length, 0, "A failed preference read cannot silently publish a bill link");
  assert.equal(toasts.at(-1)?.[0], "share.whatsappUnavailable");
  assert.equal(pingButton().props.accessibilityState.busy, false);
  billLinksReadGate = null;
  billLinksEnabled = false;
  sendBill();
  await flush();
  assert.equal(
    shares[0].args[6].includeBillLink,
    false,
    "Preference failures release the guard for a fresh retry",
  );
  shares[0].resolve(true);
  await flush();
  unmount();

  fixture();
  preference = "ask";
  await flush();
  sendBill();
  await flush();
  const picker = find("OptionSheet")!;
  assert.equal(picker.props.visible, true);
  billLinksEnabled = false;
  picker.props.onSelect("fa");
  advance(220);
  await flush();
  assert.equal(
    billLinksReads.length,
    2,
    "The deferred language choice also gets the latest bill-link preference",
  );
  assert.equal(shares[0].args[3], "fa");
  assert.equal(shares[0].args[6].includeBillLink, false);
  shares[0].resolve(true);
  await flush();
  unmount();

  for (const departure of ["vault", "account", "person", "currency", "blur", "unmount"] as const) {
    fixture();
    await flush();
    const pending = deferred<boolean>();
    billLinksReadGate = pending.promise;
    const retainedTap = chooseBill();
    retainedTap();
    await flush();
    assert.deepEqual(billLinksReads, [{ vault: "vault", account: "account" }]);
    if (departure === "vault") vaultId = "other-vault";
    else if (departure === "account") accountId = "other-account";
    else if (departure === "person") {
      params = { id: "other-person" };
      dirty = true;
      await flush();
    } else if (departure === "currency") {
      selectedCurrency = "USD";
      dirty = true;
      await flush();
    } else if (departure === "blur") blur();
    else unmount();
    pending.resolve(false);
    if (departure === "unmount") for (let i = 0; i < 20; i++) await Promise.resolve();
    else await flush();
    retainedTap();
    for (let i = 0; i < 4; i++) await Promise.resolve();
    assert.equal(shares.length, 0, `${departure}: an old preference result cannot open WhatsApp`);
    assert.equal(
      preferenceReads,
      0,
      `${departure}: stale work stops before opening a language picker`,
    );
    assert.equal(
      billLinksReads.length,
      1,
      `${departure}: retained taps cannot read a different Kaata's setting`,
    );
    assert.equal(toasts.length, 0, `${departure}: departed requests stay silent`);
    if (departure === "unmount") assert.equal(slots.length, 0);
    else unmount();
  }
  console.log(
    "PASS: fresh per-Kaata bill-link preference, history-free all-currency reminders, current-cache guard, duplicate/language and stale-setting isolation",
  );
}

async function singleCurrencyBalanceTests() {
  const byId = (id: string) => nodes(tree).find((node) => node.props.testID === id);
  const materialTone = (code: string) => {
    const card = nodes(tree).find(
      (node) => node.type === "MoneyPaper" && node.props.name === code,
    );
    assert.ok(card, `The ${code} balance owns its own paper`);
    return card.props.tone;
  };
  for (const direction of [false, true]) {
    fixture();
    rtl = direction;
    await flush();
    assert.equal(materialTone("AFN"), "collect", "Positive balances retain the collect material");
    person = { ...person, balance: -3 };
    await ledgerRefresh();
    await flush();
    assert.equal(materialTone("AFN"), "pay", "A balance crossing direction updates its material");
    person = { ...person, balance: 0 };
    await ledgerRefresh();
    await flush();
    assert.equal(materialTone("AFN"), "neutral", "Clearing the balance removes directional light");
    unmount();

    fixture();
    rtl = direction;
    person = { ...person, currency: "USD", balance: -9_999_999_999.99 };
    await flush();
    assert.equal(byId("customer-balance-header-USD"), undefined);
    const status = byId("customer-balance-status-USD")!;
    assert.equal(
      flattenStyle(status.props.style).backgroundColor,
      undefined,
      "Balance status shares the card surface",
    );
    assert.equal(
      nodes(status).find((node) => node.type === "Chip")!.props.label,
      "person.balance.youOwe",
      "Removing the currency strip retains the balance direction",
    );
    const amount = byId("customer-balance-amount-USD")!;
    assert.equal(flattenStyle(amount.props.style).direction, "ltr");
    assert.equal(words(byId("customer-balance-value-USD")), "amount:9999999999.99");
    assert.equal(words(byId("customer-balance-symbol-USD")), "$");
    assert.equal(amount.props.accessibilityLabel, "amount:9999999999.99 USD");
    assert.equal(amount.props.accessible, true);
    assert.equal(materialTone("USD"), "pay");
    for (const scale of [1.5, 2, 3]) {
      systemFontScale = scale;
      dirty = true;
      await flush();
      assert.equal(
        words(byId("customer-balance-value-USD")),
        "amount:9999999999.99",
        "large text preserves every digit",
      );
      assert.equal(flattenStyle(byId("customer-balance-status-USD")!.props.style).maxWidth, "100%");
      assert.equal(byId("customer-header-name")!.props.numberOfLines, 2);
    }
    systemFontScale = 1;
    dirty = true;
    await flush();
    unmount();
  }
  rtl = false;

  fixture();
  person = { ...person, currency: "ZZZ", balance: 0 };
  entries = [];
  settlement = { count: 0, lastSettledAtMs: null };
  await flush();
  assert.equal(byId("customer-balance-header-ZZZ"), undefined);
  find("OverflowMenu")!.props.actions.find((a: any) => a.icon === "sync-outline").onPress();
  await flush();
  assert.equal(find("LiveLinkSheet")!.props.open, "link");
  assert.equal(find("LiveLinkSheet")!.props.target.relationshipId, "relationship",
    "The owner can stop a link even after the last tally is gone");
  assert.equal(materialTone("ZZZ"), "neutral");
  assert.equal(
    byId("customer-balance-status-ZZZ"),
    undefined,
    "An empty account has no empty header gap",
  );
  assert.equal(
    byId("customer-balance-symbol-ZZZ"),
    undefined,
    "empty zero summaries have no redundant currency",
  );
  unmount();

  fixture();
  person = { ...person, balance: 0 };
  entries = [];
  await flush();
  assert.equal(
    nodes(byId("customer-balance-status-AFN")).find((node) => node.type === "Chip")!.props.label,
    "person.balance.settled",
    "A real clearance keeps its settled status on the white card",
  );
  assert.equal(byId("customer-balance-symbol-AFN"), undefined);
  assert.equal(
    byId("customer-balance-value-AFN"),
    undefined,
    "a settled summary replaces zero with one checkmark",
  );
  assert.ok(byId("customer-balance-settled-check"));
  assert.equal(materialTone("AFN"), "neutral");
  unmount();

  fixture(true);
  link.role = "a";
  link.other_joined_at = null;
  person.tab_other_joined = 1; // A stale wrapper cannot certify the live invitation.
  await flush();
  assert.equal(find("SharedAccountBadge"), undefined, "an invitation alone has no blue check");
  assert.equal(words(byId("customer-link-waiting")), "tab.chip.waiting");
  const beforeJoinMoney = words(byId("customer-balance-value-AFN"));
  const beforeJoinEntries = JSON.stringify(entries);
  const waiting = nodes(byId("customer-balance-status-AFN")).find(
    (node) => node.type === "Pressable" && words(node).includes("tab.chip.waiting"),
  )!;
  assert.ok(waiting);
  waiting.props.onPress();
  await flush();
  assert.equal(
    nodes(tree).find((node) => node.type === "BottomSheet" && node.props.visible)?.props.title,
    "Synthetic person · AFN",
    "Waiting invitation management remains reachable",
  );
  link.other_joined_at = 900;
  tabListeners.forEach((fn) => fn({ relationshipId: "relationship", origin: "pull" }));
  await flush();
  assert.ok(find("SharedAccountBadge"), "join metadata alone enables the blue check");
  assert.equal(byId("customer-link-waiting"), undefined);
  assert.equal(
    nodes(byId("customer-balance-status-AFN")).some(
      (node) => node.type === "Pressable" && words(node).includes("tab.chip.waiting"),
    ),
    false,
    "the per-currency waiting cue disappears after joining",
  );
  assert.equal(words(byId("customer-balance-value-AFN")), beforeJoinMoney);
  assert.equal(JSON.stringify(entries), beforeJoinEntries, "joining does not review any tally");
  link.other_joined_at = undefined;
  await ledgerRefresh();
  await flush();
  assert.equal(find("SharedAccountBadge"), undefined, "unknown join state cannot show blue");
  assert.ok(byId("customer-link-waiting"));
  link.invite_url = "https://kaata.af/t/old";
  link.invitation_declined_at = 950;
  tabListeners.forEach((fn) => fn({ relationshipId: "relationship", origin: "pull" }));
  await flush();
  assert.equal(byId("customer-link-waiting"), undefined);
  assert.equal(words(byId("customer-link-declined")), "tab.chip.declined");
  const declinedManagement = nodes(tree).find(
    (node) => node.type === "BottomSheet" && node.props.visible,
  );
  assert.ok(declinedManagement);
  assert.deepEqual(
    declinedManagement.props.actions.map((action: { label: string }) => action.label),
    ["Take back invitation"],
    "the old invitation can be cleared but cannot be resent or regenerated",
  );
  assert.equal(words(byId("customer-balance-value-AFN")), beforeJoinMoney);
  assert.equal(JSON.stringify(entries), beforeJoinEntries, "rejection does not touch tallies");
  link.other_joined_at = 900;
  link.closed_at = 1000;
  await ledgerRefresh();
  await flush();
  assert.equal(find("SharedAccountBadge"), undefined, "closed history has no blue check");
  assert.equal(byId("customer-link-waiting"), undefined);
  unmount();

  fixture(true);
  person = { ...person, balance: 999, tab_unsynced: 1 };
  await flush();
  assert.equal(words(byId("customer-balance-value-AFN")), "…");
  assert.equal(
    materialTone("AFN"),
    "neutral",
    "An unsynced balance cannot inherit the directional light of its stale 999 amount",
  );
  assert.equal(words(byId("customer-balance-symbol-AFN")), "؋");
  assert.equal(byId("customer-balance-status-AFN"), undefined);
  assert.equal(
    byId("customer-balance-amount-AFN")!.props.accessibilityLabel,
    "AFN tab.notDownloaded",
  );
  unmount();
  for (const direction of [false, true]) {
    fixture();
    rtl = direction;
    const base = { ...person };
    person = {
      ...base,
      currency: "AFN",
      currency_balances: [
        { ...base, currency: "AFN", balance: 3 },
        { ...base, currency: "USD", balance: -7.25 },
        { ...base, currency: "EUR", balance: 0 },
        { ...base, currency: "GBP", balance: 999, tab_unsynced: 1 },
      ],
    };
    await flush();
    assert.deepEqual(
      ["AFN", "USD", "GBP"].map((code) => [code, materialTone(code)]),
      [
        ["AFN", "collect"],
        ["USD", "pay"],
        ["GBP", "neutral"],
      ],
      "Every currency uses its own current balance and known/unknown state in LTR and RTL",
    );
    assert.equal(
      byId("customer-balance-value-EUR"),
      undefined,
      "known zero currencies do not add cards beside outstanding balances",
    );
    unmount();
  }
  rtl = false;
  console.log(
    "PASS customer balances: per-currency collect/pay/neutral light and live sign changes, unknown-state safety, retained symbol/status layout and LTR/RTL accessibility",
  );
}

async function aggregateCurrencyBalanceTests() {
  const byId = (id: string) => nodes(tree).find((node) => node.props.testID === id);
  const checks = () =>
    nodes(tree).filter((node) => node.props.testID === "customer-balance-settled-check");
  const amounts = () =>
    nodes(tree).filter((node) => /^customer-balance-value-/.test(node.props.testID ?? ""));
  const settleActions = () =>
    nodes(tree).filter((node) => node.props.accessibilityLabel?.startsWith("person.settle.row"));
  for (const os of ["android", "ios"])
    for (const direction of [false, true]) {
      fixture(true);
      platform = os;
      rtl = direction;
      preLink = [];
      failed = [];
      const afnLink = { ...link, currency: "AFN", tab_id: "unused-afn", group_id: "group" };
      const usdLink = { ...link, currency: "USD", tab_id: "settled-usd", group_id: "group" };
      const afn = {
        ...person,
        currency: "AFN",
        balance: 0,
        tab_id: afnLink.tab_id,
        last_entry_at: null,
      };
      const usd = {
        ...person,
        currency: "USD",
        balance: 0,
        tab_id: usdLink.tab_id,
        last_entry_at: 150,
      };
      person = { ...afn, currency_balances: [afn, usd] };
      link = afnLink;
      const pair = (code: string, tabId: string, start: number, status = "accepted") => [
        {
          ...tally(
            `${code}-gave-${start}`,
            "given",
            10,
            100 + start,
            {
              tab_id: tabId,
              seq: start,
              kind: "entry",
              status,
              by: "them",
              recording_mode: "review",
              rev: start,
            },
            "debt",
          ),
          currency: code,
        },
        {
          ...tally(
            `${code}-received-${start}`,
            "returned",
            10,
            150 + start,
            {
              tab_id: tabId,
              seq: start + 1,
              kind: "entry",
              status,
              by: "them",
              recording_mode: "review",
              rev: start + 1,
            },
            "payment",
          ),
          currency: code,
        },
      ];
      entries = pair("USD", usdLink.tab_id, 1);
      const emptySettlement = { count: 0, lastSettledAtMs: null };
      const usdMarker = {
        id: "usd-marker",
        through_seq: 2,
        settled_at_ms: 200,
        actor_name: "Owner",
      };
      currencyPeriods.set("AFN", {
        tab: afnLink,
        financialTab: afnLink,
        settlement: emptySettlement,
        boundaries: [],
        markers: [],
      });
      currencyPeriods.set("USD", {
        tab: usdLink,
        financialTab: usdLink,
        settlement: emptySettlement,
        boundaries: [],
        markers: [usdMarker],
      });
      await flush();
      assert.equal(checks().length, 1, "unused AFN does not veto a real USD settlement");
      assert.equal(amounts().length, 0, "one settled check replaces every zero/currency headline");
      assert.deepEqual(find("CustomerBalanceCarousel")!.props.currencies, ["USD"]);
      assert.equal(
        byId("customer-balance-status-AFN"),
        undefined,
        "USD activity never gives unused AFN a Not settled badge",
      );
      assert.ok((watched.get(afnLink.tab_id) ?? 0) > 0, "hidden empty links remain watched");
      assert.ok((watched.get(usdLink.tab_id) ?? 0) > 0);

      entries.push(...pair("AFN", afnLink.tab_id, 1));
      await ledgerRefresh();
      await flush();
      assert.equal(
        checks().length,
        0,
        "a balanced but uncleared currency prevents an overall settled check",
      );
      assert.equal(amounts().length, 1);
      assert.equal(words(amounts()[0]), "amount:0");
      assert.equal(
        nodes(tree).filter((node) =>
          /^customer-balance-(symbol|currency)-/.test(node.props.testID ?? ""),
        ).length,
        0,
      );
      assert.equal(
        settleActions().length,
        1,
        "the hidden zero currency still has its explicit settlement action",
      );
      assert.match(settleActions()[0].props.accessibilityLabel, /AFN/);
      assert.deepEqual(
        nodes(tree)
          .filter((node) => node.type === "TallyFlowSummary")
          .map((node) => node.props.currency),
        ["AFN", "USD"],
        "one zero summary preserves each meaningful currency's flow controls",
      );
      sharedSettlementImpl = async (target) => {
        assert.equal(target.tab_id, afnLink.tab_id);
        currencyPeriods.get("AFN")!.markers = [
          { id: "afn-marker", through_seq: 2, settled_at_ms: 200, actor_name: "Owner" },
        ];
      };
      settleActions()[0].props.onPress();
      await flush();
      const confirmation = nodes(tree).find(
        (node) =>
          node.type === "ConfirmDialog" &&
          node.props.visible &&
          node.props.title === "person.settle.confirm.title",
      )!;
      await confirmation.props.onConfirm();
      await flush();
      assert.equal(checks().length, 1, "two settled currencies still show only one check");
      assert.equal(amounts().length, 0);
      assert.equal(settleActions().length, 0);

      // Two opposite pending tallies are unresolved even when their net is zero,
      // including when another currency is first or has an outstanding balance.
      entries.push(...pair("USD", usdLink.tab_id, 3, "pending"));
      usd.tab_pending_count = 2;
      usd.tab_pending_balance = 0;
      await ledgerRefresh();
      await flush();
      assert.equal(checks().length, 0);
      assert.equal(amounts().length, 1);
      assert.ok(words(byId("customer-balance-pending-USD")).includes("USD"));
      const pendingRow = tallies().find((node) => node.props.entry.id === "USD-gave-3")!;
      assert.deepEqual(
        offered(pendingRow),
        ["accept", "reject"],
        "zero-net USD review remains actionable",
      );
      afn.balance = 5;
      await ledgerRefresh();
      await flush();
      assert.deepEqual(find("CustomerBalanceCarousel")!.props.currencies, ["AFN"]);
      assert.ok(
        byId("customer-balance-pending-USD"),
        "hidden zero USD keeps its pending notice beside outstanding AFN",
      );

      afn.balance = 0;
      usd.tab_pending_count = 0;
      entries = entries.filter((entry) => (entry.tab?.seq ?? 0) <= 2);
      const oldUsd = entries.find((entry) => entry.id === "USD-gave-1")!;
      oldUsd.tab = {
        ...oldUsd.tab,
        removal_state: "pending",
        removal_request_by: "them",
        removal_request_id: "request",
        local_pending: false,
      };
      await ledgerRefresh();
      await flush();
      assert.equal(checks().length, 0, "a synced removal request also vetoes settled status");
      assert.ok(
        tallies().some((node) => node.props.entry.id === oldUsd.id),
        "a pending removal beneath the settlement boundary is never folded away",
      );
      assert.ok(byId("customer-balance-pending-USD"));
      oldUsd.tab = { ...oldUsd.tab, removal_state: "declined" };
      await ledgerRefresh();
      await flush();
      assert.equal(
        checks().length,
        1,
        "declining removal restores the existing settlement without a new marker",
      );
      usd.tab_close_pending = 1;
      await ledgerRefresh();
      await flush();
      assert.equal(checks().length, 0);
      assert.ok(words(byId("customer-balance-pending-USD")).includes("tab.unlink.pending"));
      usd.tab_close_pending = 0;
      usd.tab_unsynced = 1;
      await ledgerRefresh();
      await flush();
      assert.equal(checks().length, 0);
      assert.equal(
        words(byId("customer-balance-value-USD")),
        "…",
        "unknown zero currencies remain explicit, never settled",
      );
      unmount();
    }
  rtl = false;
  console.log(
    "PASS aggregate customer balances: one check/zero, unused shared currency suppression, per-currency settlement/flows/sync retained, nondefault pending reviews/removals/close and unknown vetoes in Android/iOS LTR/RTL",
  );
}

async function relinkedSettlementHistoryTests() {
  const check = () =>
    nodes(tree).find((node) => node.props.testID === "customer-balance-settled-check");
  const settleActions = () =>
    nodes(tree).filter((node) => node.props.accessibilityLabel?.startsWith("person.settle.row"));
  const rowIds = () => tallies().map((node) => node.props.entry.id);
  const history = () => find("SettledHistoryToggle")!;
  for (const os of ["android", "ios"])
    for (const direction of [false, true]) {
      fixture(true);
      platform = os;
      rtl = direction;
      preLink = [];
      failed = [];
      const oldLink = {
        ...link,
        tab_id: "recorded-source",
        role: "a",
        recording_mode: "notify",
        recording_mode_known: 1,
        history_order: "1",
        linked_at: 10,
        closed_at: 300,
        last_synced_at: 300,
      };
      link = {
        ...link,
        tab_id: "mutual-relink",
        role: "a",
        recording_mode: "review",
        recording_mode_known: 1,
        history_order: "2",
        linked_at: 400,
        last_synced_at: 450,
      };
      tabLinksById.set(oldLink.tab_id, oldLink);
      const sourceMarker = {
        id: "original-clearance",
        tab_id: oldLink.tab_id,
        rev: 4,
        through_seq: 2,
        settled_at_ms: 250,
        actor_name: "Original owner",
      };
      scopedMarkers = [sourceMarker];
      markers = [];
      person = { ...person, currency: "AFN", balance: 0, is_settled: 1 };
      const pair = (source: any, prefix: string, start: number, status: string) => [
        {
          ...tally(
            `${prefix}-gave`,
            "given",
            5000,
            100,
            {
              tab_id: source.tab_id,
              seq: start,
              kind: "entry",
              status,
              by: "me",
              recording_mode: source.recording_mode,
              recording_mode_known: 1,
            },
            "debt",
          ),
          currency: "AFN",
        },
        {
          ...tally(
            `${prefix}-received`,
            "returned",
            5000,
            150,
            {
              tab_id: source.tab_id,
              seq: start + 1,
              kind: "entry",
              status,
              by: "them",
              recording_mode: source.recording_mode,
              recording_mode_known: 1,
            },
            "payment",
          ),
          currency: "AFN",
        },
      ];
      const oldRows = pair(oldLink, "source", 1, "recorded");
      entries = [...oldRows];
      await flush();
      assert.ok(
        check(),
        "switching a settled notification-only book to an empty mutual link preserves its clearance",
      );
      assert.deepEqual(rowIds(), [], "old settled source rows remain folded after relinking");
      assert.equal(history().props.count, 2);
      assert.equal(
        watched.get(oldLink.tab_id) ?? 0,
        0,
        "a cached closed source receipt does not keep polling",
      );
      history().props.onToggle();
      await flush();
      assert.deepEqual(rowIds(), ["source-received", "source-gave"]);
      assert.equal(
        nodes(tree).filter(
          (node) => node.type === "Text" && words(node).startsWith("tab.settle.history"),
        ).length,
        1,
        "full history retains exactly the original receipt",
      );
      for (const row of tallies())
        assert.equal(
          row.props.onCancel,
          undefined,
          "settled recorded source rows cannot be cancelled under the new link",
        );
      history().props.onToggle();
      await flush();

      oldRows[0].tab.removal_state = "pending";
      person.is_settled = 0;
      blur();
      refocus();
      await flush();
      assert.ok(
        (watched.get(oldLink.tab_id) ?? 0) > 0,
        "a historical source with an unresolved removal stays subscribed",
      );
      assert.ok(
        rowIds().includes("source-gave"),
        "pending removal cannot disappear behind its source settlement",
      );
      delete oldRows[0].tab.removal_state;
      person.is_settled = 1;
      oldLink.last_synced_at = null;
      blur();
      refocus();
      await flush();
      assert.ok(
        (watched.get(oldLink.tab_id) ?? 0) > 0,
        "a source without a confirmed cache requests a refresh",
      );
      oldLink.last_synced_at = 300;
      blur();
      refocus();
      await flush();
      assert.equal(
        watched.get(oldLink.tab_id) ?? 0,
        0,
        "a resolved cached historical source releases the fast backstop",
      );

      const zeroOpening = {
        ...tally("zero-handover", "zero opening", 0, 50, {
          tab_id: link.tab_id,
          seq: 1,
          kind: "opening",
          status: "accepted",
          by: "me",
          recording_mode: "review",
          recording_mode_known: 1,
        }),
        currency: "AFN",
      };
      entries.push(zeroOpening);
      await ledgerRefresh();
      await flush();
      assert.ok(
        check(),
        "a legacy acknowledged zero handover does not reopen a proven source clearance",
      );
      assert.deepEqual(rowIds(), []);
      const middleLink = { ...link, closed_at: 500 };
      tabLinksById.set(middleLink.tab_id, middleLink);
      link = { ...link, tab_id: "third-empty-link", history_order: "3", linked_at: 600 };
      await ledgerRefresh();
      await flush();
      assert.ok(check(), "a retained zero handover stays neutral across another empty relink");
      assert.deepEqual(rowIds(), []);

      entries = [...oldRows, ...pair(link, "new-backdated", 1, "accepted")];
      person.is_settled = 0;
      await ledgerRefresh();
      await flush();
      assert.equal(check(), undefined);
      assert.deepEqual(
        new Set(rowIds()),
        new Set(["new-backdated-gave", "new-backdated-received"]),
        "the old source seq2 marker cannot hide new seq1/2 or their backdated dates",
      );
      assert.equal(
        settleActions().length,
        1,
        "only genuinely new balanced activity can be settled on the new tab",
      );
      const newestMarker = {
        ...sourceMarker,
        id: "new-clearance",
        tab_id: link.tab_id,
        through_seq: 2,
        settled_at_ms: 800,
      };
      markers = [newestMarker];
      scopedMarkers = [newestMarker];
      await ledgerRefresh();
      await flush();
      assert.equal(
        check(),
        undefined,
        "a newest-period marker cannot clear an unmarked older zero pair",
      );
      assert.deepEqual(new Set(rowIds()), new Set(["source-gave", "source-received"]));
      assert.equal(
        settleActions().length,
        0,
        "carried old activity never offers settlement on an empty/current-cleared tab",
      );

      markers = [];
      scopedMarkers = [sourceMarker];
      entries = [
        ...oldRows,
        {
          ...zeroOpening,
          tab: { ...zeroOpening.tab, tab_id: link.tab_id, status: "pending", by: "them" },
        },
      ];
      person.tab_pending_count = 1;
      await ledgerRefresh();
      await flush();
      assert.equal(check(), undefined);
      assert.ok(rowIds().includes("zero-handover"), "a pending zero opening stays visible");
      assert.deepEqual(
        offered(tallies().find((node) => node.props.entry.id === "zero-handover")!),
        ["accept", "reject"],
      );
      person.tab_pending_count = 0;
      entries = oldRows.map((entry) => ({ ...entry, tab: { ...entry.tab, voided: true } }));
      person.is_settled = 1;
      await ledgerRefresh();
      await flush();
      assert.ok(check(), "an all-void source keeps its explicit historical clearance");
      assert.equal(history().props.count, 0);
      assert.equal(
        history().props.hasHistory,
        true,
        "marker-only history is reachable without an invented tally count",
      );
      history().props.onToggle();
      await flush();
      assert.deepEqual(rowIds(), []);
      assert.equal(
        nodes(tree).filter(
          (node) => node.type === "Text" && words(node).startsWith("tab.settle.history"),
        ).length,
        1,
      );

      person.is_settled = 0;
      preLink = [
        tally("private-new-gave", "private after close", 20, 350),
        tally("private-new-received", "private after close", 20, 351, undefined, "payment"),
      ];
      await ledgerRefresh();
      await flush();
      assert.equal(
        check(),
        undefined,
        "canonical private-source veto prevents inheriting clearance over an unmarked post-close private pair",
      );
      assert.equal(settleActions().length, 0);
      person.tab_unsynced = 1;
      await ledgerRefresh();
      await flush();
      assert.equal(check(), undefined);
      assert.ok(
        nodes(tree).some(
          (node) => node.props.testID === "customer-balance-value-AFN" && words(node) === "…",
        ),
      );
      unmount();
    }
  rtl = false;
  console.log(
    "PASS relinked settlements: original per-tab receipts/folds, neutral zero/repeated handovers, backdated and unmarked source safety, pending/private/unknown vetoes, marker-only access and source subscriptions in Android/iOS LTR/RTL",
  );
}

async function unjoinedInvitationLedgerTests() {
  const untouchedInvite = (closedAt: number | null = null) => ({
    currency: "AFN",
    tab_id: "unused-invitation",
    relationship_id: "relationship",
    vault_id: "vault",
    role: "a",
    other_joined_at: null,
    unjoined_invitation: 1,
    closed_at: closedAt,
    rev: 1,
  });
  const balanceValue = () =>
    words(nodes(tree).find((node) => node.props.testID === "customer-balance-value-AFN"));
  const settleControl = () =>
    nodes(tree).find((node) => node.props.accessibilityLabel === "person.settle.row");

  const keepPrivate = () =>
    nodes(tree).find((node) => node.props.testID === "customer-keep-private");
  const manage = () =>
    nodes(tree).find((node) => node.props.testID === "customer-manage-invitation");
  const confirmation = () =>
    nodes(tree).find(
      (node) =>
        node.type === "ConfirmDialog" &&
        node.props.visible &&
        node.props.title === "tab.invite.cancel",
    );
  fixture();
  unfinishedInvite = "lost-create-reply";
  await flush();
  assert.ok(nodes(tree).some((node) => node.props.testID === "customer-link-unfinished"));
  const privateTallies = JSON.stringify(entries);
  keepPrivate()!.props.onPress();
  await flush();
  unfinishedInvite = "different-invitation";
  await ledgerRefresh();
  await flush();
  confirmation()!.props.onConfirm();
  await flush();
  assert.deepEqual(abandonedInvitations, [{ id: "person", requestId: "lost-create-reply" }]);
  assert.equal(unfinishedInvite, "different-invitation");
  keepPrivate()!.props.onPress();
  await flush();
  confirmation()!.props.onConfirm();
  await flush();
  assert.equal(unfinishedInvite, null);
  assert.equal(keepPrivate(), undefined);
  assert.equal(JSON.stringify(entries), privateTallies);
  assert.deepEqual(routes, [], "the same private customer stays open");
  unmount();

  for (const status of ["waiting", "declined", "expired"]) {
    fixture();
    link = {
      ...untouchedInvite(),
      group_id: "invited",
      invite_url: "https://kaata.af/t/fixture",
      invitation_declined_at: status === "declined" ? 1 : null,
      invitation_expires_at: status === "expired" ? -1 : null,
    };
    currencyPeriods.set("AFN", { tab: link, financialTab: null });
    if (status === "waiting") entries = [];
    const originals = JSON.stringify(entries);
    await flush();
    if (status === "declined") {
      assert.equal(manage(), undefined, "A declined invite only needs the path back to private");
    } else {
      manage()!.props.onPress();
      await flush();
      const sheet = nodes(tree).find((node) => node.type === "BottomSheet" && node.props.visible)!;
      assert.equal(
        sheet.props.actions.some((action: any) => action.label === "tab.share.again"),
        status === "waiting",
      );
      assert.ok(sheet.props.actions.some((action: any) => action.label === "tab.regenerate"));
      sheet.props.onDismiss();
      await flush();
    }
    keepPrivate()!.props.onPress();
    await flush();
    assert.equal(confirmation()!.props.confirmLabel, "Take back invitation");
    confirmation()!.props.onCancel();
    await flush();
    assert.equal(sharedActions.length, 0, "Backing out of confirmation keeps the invitation");
    keepPrivate()!.props.onPress();
    await flush();
    const confirm = confirmation()!.props.onConfirm;
    confirm();
    confirm();
    await flush();
    assert.deepEqual(
      sharedActions.map((action) => action.name),
      ["cancelContactInvitation"],
    );
    assert.equal(sharedActions[0].link.group_id, "invited");
    link.closed_at = 1000;
    await ledgerRefresh();
    await flush();
    assert.equal(keepPrivate(), undefined);
    assert.equal(
      words(tree).includes("tab.closedNote"),
      false,
      "No shared banner for unused invites",
    );
    assert.equal(JSON.stringify(entries), originals);
    assert.equal(routes.length, 0, "the same customer stays open after cancellation");
    unmount();
  }
  fixture();
  link = untouchedInvite();
  canAmend = false;
  await flush();
  assert.equal(keepPrivate(), undefined, "viewers cannot cancel an invitation");
  assert.equal(manage(), undefined, "viewers cannot manage an invitation");
  unmount();

  fixture();
  link = untouchedInvite();
  await flush();
  keepPrivate()!.props.onPress();
  await flush();
  link = { ...link, other_joined_at: 300, unjoined_invitation: 0 };
  await ledgerRefresh();
  await flush();
  assert.equal(keepPrivate(), undefined);
  confirmation()!.props.onConfirm();
  await flush();
  assert.deepEqual(
    sharedActions.map((action) => action.name),
    ["cancelContactInvitation"],
    "a join during confirmation cannot turn cancellation into a regular unlink",
  );
  unmount();

  for (const closedAt of [null, 1000]) {
    fixture();
    link = untouchedInvite(closedAt);
    currencyPeriods.set("AFN", { tab: link, financialTab: null });
    const originals = JSON.stringify(entries);
    await flush();
    assert.deepEqual(
      rowIds(),
      ["new-rice", "new-tea"],
      "an unused invitation preserves the private current-chapter view",
    );
    assert.equal(balanceValue(), "amount:3");
    assert.equal(words(tree).includes("tab.beforeLinking"), false);
    assert.equal(words(tree).includes("tab.balance.confirmed"), false);
    const original = () => tallies().find((row) => row.props.entry.id === "new-tea")!;
    assert.deepEqual(
      offered(original()),
      closedAt == null ? ["recordCorrection"] : ["edit", "delete"],
      "private originals stay immutable during an invitation and become editable after cancellation",
    );
    assert.equal(
      !!nodes(tree).find((node) => node.props.testID === "customer-link-waiting"),
      closedAt === null,
      "the invitation cue still follows the actual invitation",
    );
    if (closedAt != null) {
      person.tab_close_pending = 1;
      await ledgerRefresh();
      await flush();
      assert.deepEqual(
        rowIds(),
        ["new-rice", "new-tea", "old-cash", "old-rice"],
        "unacknowledged closure keeps its complete source visible",
      );
      assert.equal(balanceValue(), "amount:3");
      assert.deepEqual(
        offered(original()),
        ["recordCorrection"],
        "an optimistic close cannot unlock individual edits before its server acknowledgement",
      );
      assert.equal(
        find("OverflowMenu")!.props.actions.find(
          (action: any) => action.label === "selection.start",
        ),
        undefined,
        "an optimistic close cannot unlock private bulk deletion",
      );
      person.tab_close_pending = 0;
      await ledgerRefresh();
      await flush();
      assert.deepEqual(
        offered(original()),
        ["edit", "delete"],
        "confirmed unused cancellation unlocks individual edits",
      );
    }
    query("rice");
    await flush();
    assert.deepEqual(rowIds(), ["new-rice", "old-rice"]);
    assert.deepEqual(
      visibleNodes(tree).flatMap((node) =>
        node.type === "EntryRow"
          ? [node.props.entry.id]
          : node.type === "Text" && words(node) === "person.history.settledOn"
            ? ["settled-line"]
            : [],
      ),
      ["new-rice", "settled-line", "old-rice"],
      "search retains the dated private settlement line while waiting and after cancellation",
    );
    assert.deepEqual(
      offered(tallies().find((row) => row.props.entry.id === "old-rice")!),
      ["recordCorrection"],
      "a settled original can't be edited or deleted",
    );
    assert.equal(
      JSON.stringify(entries),
      originals,
      "notes, dates and private review state remain original",
    );
    query("");
    await flush();
    const selectAction = find("OverflowMenu")!.props.actions.find(
      (action: any) => action.label === "selection.start",
    );
    if (closedAt == null) {
      assert.equal(
        selectAction,
        undefined,
        "an active invitation cannot bulk-delete private originals",
      );
    } else {
      assert.ok(selectAction, "canceled unused invitations restore private selection");
      selectAction.onPress();
      await flush();
      find("SelectionToolbar")!.props.onToggleAll();
      await flush();
      assert.equal(find("SelectionToolbar")!.props.count, 2);
      find("SelectionToolbar")!.props.onClose();
      await flush();
    }

    person.balance = 0;
    entries[1] = { ...entries[1], amount_afn: 2 };
    await ledgerRefresh();
    await flush();
    if (closedAt != null) {
      person.tab_close_pending = 1;
      await ledgerRefresh();
      await flush();
      assert.equal(
        settleControl(),
        undefined,
        "local settlement waits for cancellation acknowledgement",
      );
      person.tab_close_pending = 0;
      await ledgerRefresh();
      await flush();
    }
    assert.ok(settleControl(), "private zero-balance settlement with no opening remains available");
    settleControl()!.props.onPress();
    await flush();
    const confirm = nodes(tree).find(
      (node) =>
        node.type === "ConfirmDialog" &&
        node.props.visible &&
        node.props.title === "person.settle.confirm.title",
    )!;
    assert.ok(confirm.props.description.includes("person.settle.confirm.body"));
    await confirm.props.onConfirm();
    await flush();
    assert.equal(settledWrites[0]?.currency, "AFN");
    assert.equal(
      sharedActions.some((action) => action.name === "settleSharedTab"),
      false,
    );
    entries.unshift(
      tally("ordinary-pending", "awaiting review", 10, 700, {
        tab_id: link.tab_id,
        seq: 1,
        status: "pending",
        kind: "entry",
        by: "me",
        voided: false,
      }),
    );
    person.tab_pending_count = 1;
    await ledgerRefresh();
    await flush();
    assert.equal(settleControl(), undefined, "an ordinary shared intent blocks private settlement");
    unmount();
  }

  fixture();
  link = untouchedInvite();
  const afn = { ...person, currency: "AFN" };
  const usd = { ...person, currency: "USD", balance: 7 };
  person = { ...afn, currency_balances: [afn, usd] };
  entries.push({ ...tally("usd-current", "dollar", 7, 350), currency: "USD" });
  currencyPeriods.set("AFN", { tab: link, financialTab: null });
  currencyPeriods.set("USD", { settlement: { count: 0, lastSettledAtMs: null }, boundaries: [] });
  await flush();
  assert.deepEqual(rowIds(), ["new-rice", "usd-current", "new-tea"]);
  query("rice");
  await flush();
  assert.deepEqual(rowIds(), ["new-rice", "old-rice"]);
  assert.ok(words(tree).includes("person.history.settledOn · AFN"));
  unmount();

  fixture(true);
  const retainedShared = { ...link, tab_id: "retained-shared", closed_at: 1000 };
  tabLinksById.set(retainedShared.tab_id, retainedShared);
  for (const entry of entries) entry.tab.tab_id = retainedShared.tab_id;
  link = untouchedInvite();
  person.balance = 0;
  currencyPeriods.set("AFN", { tab: link, financialTab: retainedShared });
  await flush();
  assert.deepEqual(
    rowIds(),
    ["rejected-rice", "new-tea", "old-cash", "old-rice"],
    "a replacement invitation retains the complete real shared history",
  );
  assert.equal(watched.get("retained-shared"), 1);
  assert.equal(watched.get("unused-invitation"), 1);
  press(tallies().find((row) => row.props.entry.id === "new-tea")!, "accept");
  await flush();
  assert.equal(
    sharedActions[0]?.link.tab_id,
    "retained-shared",
    "legacy review rows resolve their real retained shared period",
  );
  query("rice");
  await flush();
  assert.ok(words(tree).includes("tab.settle.history"));
  unmount();
  console.log(
    "PASS unused invitations: private chapters, original records, selection and local settlement survive waiting/cancellation; currencies and retained shared reviews keep their own periods",
  );
}

async function oneWayAccountUITests() {
  for (const os of ["android", "ios"])
    for (const role of ["a", "b"] as const) {
      fixture(true);
      platform = os;
      rtl = os === "android";
      enabledEntryCurrencies = ["AFN"];
      link = { ...link, role, recording_mode: "notify_one_way", recording_mode_known: 1 };
      person.balance = 0;
      person.tab_pending_count = 0;
      markers = [];
      entries = [
        tally("gave", "ordinary tally", 10, 400, {
          tab_id: link.tab_id,
          seq: 1,
          rev: 1,
          status: "recorded",
          kind: "entry",
          by: role === "a" ? "me" : "them",
          created_by: "a",
          recording_mode: "notify_one_way",
        }),
        tally(
          "received",
          "ordinary payment",
          10,
          300,
          {
            tab_id: link.tab_id,
            seq: 2,
            rev: 2,
            status: "recorded",
            kind: "entry",
            by: role === "a" ? "me" : "them",
            created_by: "a",
            recording_mode: "notify_one_way",
          },
          "payment",
        ),
      ];
      await flush();
      assert.equal(
        words(tree).includes("person.action.iGave"),
        role === "a",
        "only the creator gets add controls",
      );
      assert.equal(
        words(tree).includes("tab.balance.recorded"),
        false,
        "a balanced one-way ledger does not repeat zero in a recorded-balance caption",
      );
      assert.ok(
        !words(tree).includes("tab.balance.confirmed"),
        "one-way books never imply peer confirmation",
      );
      assert.ok(
        nodes(tree).some(
          (node) =>
            node.type === "BottomSheet" &&
            node.props.description === "tab.recordingMode.fixed:tab.recordingMode.oneWayFixed",
        ),
        "management names the creator-only contract rather than the approval mode",
      );
      assert.equal(
        words(tree).includes("tab.recordingMode.oneWayReadOnly"),
        false,
        "the customer page omits the creator-only tally message",
      );
      assert.equal(
        nodes(tree).some((node) => node.props.accessibilityLabel?.startsWith("person.settle.row")),
        role === "a",
      );
      assert.equal(tallies().length, 2);
      for (const row of tallies()) {
        assert.deepEqual(
          offered(row),
          role === "a" ? ["edit", "delete"] : [],
          "only the side that writes the account may change it",
        );
        assert.equal(typeof row.props.onToggleSelection, role === "a" ? "function" : "undefined");
        if (role === "b")
          assert.ok(viewOfRow(row).reasons.length > 0, "the other side reads why it can't");
      }
      assert.ok(find("TextInput"), "view-only recipients keep search");
      const actions = find("OverflowMenu")!.props.actions;
      for (const label of [
        "reminders.title",
        "personEdit.export",
        "notificationSettings.contact.title",
      ])
        assert.ok(
          actions.some((action: any) => action.label === label),
          `view-only recipients keep ${label}`,
        );
      assert.equal(pingButton(), undefined, "One-way shared accounts hide the bill button");
      unmount();
    }
  for (const locale of ["en", "fa", "ps"] as const) {
    fixture(true);
    balanceLabelLocale = locale;
    link = { ...link, role: "b", recording_mode: "notify_one_way", recording_mode_known: 1 };
    person = { ...person, balance: 30, tab_confirmed_balance: 999, tab_pending_count: 0 };
    await flush();
    assert.ok(
      words(tree).includes(
        translations.tIn(locale, "tab.balance.recorded", {
          amount: "+amount:30",
          currency: "AFN",
        }),
      ),
      `${locale}: the recorded balance uses current money, not the peer-approved balance`,
    );
    assert.ok(!words(tree).includes("999"));
    unmount();
  }
  fixture(true);
  link = { ...link, role: "b", recording_mode: "notify_one_way", recording_mode_known: 1 };
  enabledEntryCurrencies = ["AFN", "USD"];
  const afn = { ...person, currency: "AFN" },
    usd = { ...person, currency: "USD", balance: 3 };
  person = { ...afn, currency_balances: [afn, usd] };
  currencyPeriods.set("AFN", { tab: link, financialTab: link });
  currencyPeriods.set("USD", {
    tab: null,
    financialTab: null,
    settlement: { count: 0, lastSettledAtMs: null },
  });
  await flush();
  assert.equal(
    words(tree).includes("person.action.iGave"),
    true,
    "a read-only AFN link does not block the unlinked USD account",
  );
  enabledEntryCurrencies = ["AFN"];
  await ledgerRefresh();
  await flush();
  assert.equal(
    words(tree).includes("person.action.iGave"),
    false,
    "disabled foreign currencies cannot reopen tally creation",
  );
  unmount();
  console.log(
    "PASS: one-way creator/recipient monetary controls, retained search/reminder/export and per-currency permissions on Android/iOS",
  );
}

async function settledTallyHistoryTests() {
  const originalIds = ["new-rice", "new-tea", "old-cash", "old-rice"];
  const historyToggle = () => find("SettledHistoryToggle")!;
  const toggleHistory = async () => {
    historyToggle().props.onToggle();
    await flush();
  };
  const clearCurrentChapter = async () => {
    const action = nodes(tree).find((node) =>
      node.props.accessibilityLabel?.startsWith("person.settle.row"),
    );
    assert.ok(action, "a coherent zero chapter has the existing explicit settlement action");
    action.props.onPress();
    await flush();
    const confirm = nodes(tree).find(
      (node) =>
        node.type === "ConfirmDialog" &&
        node.props.visible &&
        node.props.title === "person.settle.confirm.title",
    );
    assert.ok(confirm);
    await confirm.props.onConfirm();
    await flush();
  };
  for (const os of ["ios", "android"]) {
    platform = os;
    fixture();
    person.balance = 0;
    entries[1] = { ...entries[1], amount_afn: 2 };
    await flush();
    assert.deepEqual(historyRowIds("current"), ["new-rice", "new-tea"]);
    assert.equal(historyRows("settled"), undefined, "all tallies share one chronological timeline");
    assert.equal(historyToggle().props.kind, "tallies");
    assert.equal(
      historyToggle().props.horizontalInset,
      16,
      "history toggle aligns with tally cards",
    );
    assert.equal(historyToggle().props.count, 2);
    assert.equal(historyToggle().props.expanded, false);
    await toggleHistory();
    assert.deepEqual(historyRowIds("current"), originalIds);
    const settledRow = tallies().find((row) => row.props.entry.id === "old-rice")!;
    assert.equal(settledRow.props.settled, 200, "a settled tally knows the day it was settled");
    assert.deepEqual(
      offered(settledRow),
      ["recordCorrection"],
      "expanded settled history can't be edited or deleted, and says what works instead",
    );
    assert.equal(settledRow.props.onToggleSelection, undefined, "or selected");
    const heldToggle = historyToggle().props.onToggle;
    find("OverflowMenu")!
      .props.actions.find((action: any) => action.label === "selection.start")
      .onPress();
    await flush();
    assert.equal(historyToggle().props.disabled, true);
    heldToggle();
    await flush();
    assert.equal(historyToggle().props.expanded, true, "selection blocks retained history toggles");
    find("SelectionToolbar")!.props.onClose();
    await flush();
    await toggleHistory();
    settlementWriteImpl = async (args) => {
      settlement = { count: 2, lastSettledAtMs: args.settledAtMs };
      boundaries = [200, args.settledAtMs];
    };
    await clearCurrentChapter();
    assert.equal(settledWrites.length, 1, "the existing settlement command is used once");
    assert.deepEqual(historyRowIds("current"), [], "settling starts a fresh visible chapter");
    assert.equal(historyToggle().props.count, 4, "settlement keeps a path to every source tally");
    assert.equal(words(tree).includes("person.freshChapter.title"), false);
    await ledgerRefresh();
    await flush();
    assert.deepEqual(
      historyRowIds("current"),
      [],
      "refresh preserves the collapsed settled chapter",
    );
    entries.unshift(tally("next-chapter", "new cash", 7, settlement.lastSettledAtMs + 1));
    person.balance = 7;
    await ledgerRefresh();
    await flush();
    assert.deepEqual(historyRowIds("current"), ["next-chapter"]);
    await toggleHistory();
    assert.deepEqual(historyRowIds("current"), ["next-chapter", ...originalIds]);
    assert.ok(
      words(tree).includes("amount:7"),
      "showing history never changes the displayed balance",
    );
    unmount();
  }

  fixture(true);
  person.balance = 0;
  entries = entries.map((entry) =>
    entry.id === "new-tea" ? { ...entry, tab: { ...entry.tab, status: "accepted" } } : entry,
  );
  entries.unshift(
    tally(
      "backdated-new",
      "recent sequence, old day",
      5,
      50,
      { tab_id: "tab", seq: 6, status: "accepted", kind: "entry", by: "them", voided: false },
      "payment",
    ),
  );
  await flush();
  const sharedIds = new Set(["rejected-rice", "new-tea", "old-cash", "old-rice", "backdated-new"]);
  assert.deepEqual(
    new Set(historyRowIds("current")),
    new Set(["rejected-rice", "new-tea", "backdated-new"]),
    "recent server sequences stay in the current chapter even with old business dates",
  );
  sharedSettlementImpl = async () => {
    markers.push({ id: "new-clearance", through_seq: 6, settled_at_ms: 1000, actor_name: "Actor" });
    link = { ...link, rev: 7 };
  };
  await clearCurrentChapter();
  assert.equal(sharedActions.filter((action) => action.name === "settleSharedTab").length, 1);
  assert.deepEqual(
    new Set(historyRowIds("current")),
    new Set(),
    "shared clearance folds the completed sequence range",
  );
  assert.equal(historyToggle().props.count, sharedIds.size);
  await toggleHistory();
  assert.deepEqual(new Set(historyRowIds("current")), sharedIds);
  await toggleHistory();
  entries.unshift(
    tally("unsent", "not confirmed", 999, 1, {
      tab_id: "tab",
      seq: 1,
      status: "pending",
      kind: "entry",
      by: "me",
      local_pending: true,
      voided: false,
    }),
    tally("pending", "needs review", 5, 2, {
      tab_id: "tab",
      seq: 7,
      status: "pending",
      kind: "entry",
      by: "them",
      voided: false,
    }),
    tally("foreign-period", "unabsorbed earlier book", 3, 3, {
      tab_id: "older-tab",
      seq: 1,
      status: "accepted",
      kind: "entry",
      by: "them",
      voided: false,
    }),
  );
  person.balance = 3;
  await ledgerRefresh();
  await flush();
  assert.deepEqual(
    new Set(historyRowIds("current")),
    new Set([...sharedIds, "foreign-period", "pending", "unsent"]),
    "pending, unsent and foreign-period records remain visible beside recorded history",
  );
  unmount();

  fixture(true);
  person.balance = 0;
  link = { ...link, role: "b", recording_mode: "notify_one_way", recording_mode_known: 1 };
  entries = entries
    .filter((entry) => entry.id !== "rejected-rice" && entry.id !== "voided-rice")
    .map((entry) => ({ ...entry, tab: { ...entry.tab, tab_id: "tab", status: "recorded" } }));
  entries.unshift(
    tally(
      "remote-repayment",
      "publisher recorded repayment",
      5,
      500,
      { tab_id: "tab", seq: 4, status: "recorded", kind: "entry", by: "them", voided: false },
      "payment",
    ),
  );
  await flush();
  assert.equal(rowIds().length, 2);
  await toggleHistory();
  const recipientIds = rowIds();
  assert.equal(recipientIds.length, 4);
  await toggleHistory();
  assert.equal(
    nodes(tree).some((node) => node.props.accessibilityLabel?.startsWith("person.settle.row")),
    false,
    "a one-way recipient observes settlement without gaining a monetary action",
  );
  markers.push({
    id: "remote-clearance",
    through_seq: 4,
    settled_at_ms: 1000,
    actor_name: "Publisher",
  });
  link = { ...link, rev: 6 };
  tabListeners.forEach((listener) => listener({ relationshipId: "relationship", origin: "pull" }));
  await flush();
  assert.deepEqual(
    new Set(rowIds()),
    new Set(),
    "remote clearance folds the recipient's settled chapter",
  );
  await toggleHistory();
  assert.deepEqual(new Set(rowIds()), new Set(recipientIds));
  assert.equal(sharedActions.length, 0, "observing a clearance never posts a financial action");
  unmount();

  // What was left after each tally ends at the balance on top of the page, and
  // it is zero where the account was settled.
  const leftRows = () =>
    Object.fromEntries(
      tallies().map((row) => [
        row.props.entry.id,
        row.props.leftMinor === undefined ? null : row.props.leftMinor / 100,
      ]),
    );
  fixture();
  await flush();
  assert.deepEqual(leftRows(), { "new-rice": 3, "new-tea": 5 });
  await toggleHistory();
  assert.deepEqual(leftRows(), { "new-rice": 3, "new-tea": 5, "old-cash": 0, "old-rice": 10 });
  query("rice");
  await flush();
  assert.deepEqual(leftRows(), { "new-rice": 3, "old-rice": 10 }, "a search changes no figure");
  unmount();
  fixture();
  person.balance = 4;
  await flush();
  assert.ok(
    Object.values(leftRows()).every((left) => left === null),
    "no figure when the tallies do not add up to the balance",
  );
  unmount();
  fixture();
  person = {
    ...person,
    currency: "AFN",
    currency_balances: [
      { ...person, currency: "AFN" },
      { ...person, currency: "USD", balance: -4 },
    ],
  };
  entries.push(
    { ...tally("usd-paid", "paid back", 7, 350, undefined, "payment"), currency: "USD" },
    { ...tally("usd-first", "dollars", 3, 90), currency: "USD" },
  );
  currencyPeriods.set("USD", { settlement: { count: 0, lastSettledAtMs: null }, boundaries: [] });
  await flush();
  const mixed = leftRows();
  assert.deepEqual(
    [mixed["new-rice"], mixed["new-tea"], mixed["usd-paid"], mixed["usd-first"]],
    [3, 5, -4, 3],
    "every currency has its own figures",
  );
  unmount();
  fixture(true);
  person.balance = 0;
  await flush();
  assert.deepEqual(
    leftRows(),
    { "rejected-rice": null, "new-tea": null, "old-cash": 0, "old-rice": 10 },
    "a tally that does not count yet has no figure",
  );
  unmount();

  fixture();
  const afn = { ...person, currency: "AFN", balance: 3 };
  const usd = { ...person, currency: "USD", balance: 9 };
  person = { ...afn, currency_balances: [afn, usd] };
  entries.push({ ...tally("usd-old-unpaid", "dollars still owed", 9, 90), currency: "USD" });
  currencyPeriods.set("USD", { settlement: { count: 1, lastSettledAtMs: 200 }, boundaries: [200] });
  await flush();
  const allCurrencies = new Set([...originalIds, "usd-old-unpaid"]);
  assert.deepEqual(new Set(historyRowIds("current")), allCurrencies);
  entries = entries.map((entry) =>
    entry.id === "old-rice" ? { ...entry, amount_afn: 11 } : entry,
  );
  person = { ...afn, balance: 4, currency_balances: [{ ...afn, balance: 4 }, usd] };
  await ledgerRefresh();
  await flush();
  assert.deepEqual(
    new Set(historyRowIds("current")),
    allCurrencies,
    "a late edit or incoherent currency boundary cannot hide its source records",
  );
  unmount();

  for (const unknownFlag of [
    "tab_unsynced",
    "tab_close_pending",
    "tab_pending",
    "tab_pending_count",
    "tab_pending_balance",
  ]) {
    fixture();
    person[unknownFlag] = 1;
    await flush();
    assert.deepEqual(historyRowIds("current"), originalIds);
    unmount();
  }

  fixture();
  await flush();
  const retainedSearchToggle = historyToggle().props.onToggle;
  query("rice");
  await flush();
  assert.equal(historyToggle(), undefined, "search has no competing settled toggle");
  retainedSearchToggle();
  await flush();
  assert.deepEqual(historyRowIds("current"), ["new-rice", "old-rice"]);
  query("");
  await flush();
  assert.deepEqual(
    historyRowIds("current"),
    ["new-rice", "new-tea"],
    "clearing search restores the collapsed chapter",
  );
  query("tea");
  await flush();
  assert.deepEqual(historyRowIds("current"), ["new-tea"]);
  query("");
  await flush();
  assert.deepEqual(historyRowIds("current"), ["new-rice", "new-tea"]);
  await toggleHistory();
  query("rice");
  await flush();
  query("");
  await flush();
  assert.deepEqual(historyRowIds("current"), originalIds, "search preserves an explicit full view");
  unmount();

  for (const scope of ["person", "account", "vault", "currency", "blur"] as const) {
    fixture();
    await flush();
    const heldToggle = historyToggle().props.onToggle;
    if (scope === "person") params = { id: "another-person" };
    else if (scope === "account") accountId = "another-account";
    else if (scope === "vault") vaultId = "another-vault";
    else if (scope === "currency") selectedCurrency = "USD";
    else blur();
    dirty = true;
    await flush();
    heldToggle();
    await flush();
    params = { id: "person" };
    accountId = "account";
    vaultId = "vault";
    selectedCurrency = "AFN";
    if (scope === "blur") refocus();
    dirty = true;
    await flush();
    heldToggle();
    await flush();
    assert.equal(historyToggle().props.expanded, false, `${scope} return rejects stale toggles`);
    assert.deepEqual(historyRowIds("current"), ["new-rice", "new-tea"]);
    unmount();
  }

  fixture();
  params = { id: "person", entryId: "old-rice", notificationKey: "settled-notice" };
  await flush();
  assert.deepEqual(historyRowIds("current"), originalIds);
  const scrolled: any[] = [];
  const scroll = find("ScrollView")!;
  scroll.props.ref.current = { scrollTo: (position: any) => scrolled.push(position) };
  scroll.props.onLayout({ nativeEvent: { layout: { height: 400 } } });
  byTestId("customer-tally-content")!.props.onLayout({ nativeEvent: { layout: { y: 312 } } });
  const target = tallies().find((row) => row.props.entry.id === "old-rice")!;
  const targetRow = nodes(tree).find((node) => node.props.onLayout && kids(node).includes(target))!;
  historyRows("current")!.props.onLayout({ nativeEvent: { layout: { y: 1000 } } });
  targetRow.props.onLayout({ nativeEvent: { layout: { y: 90, height: 60 } } });
  await flush();
  assert.ok(scrolled.length > 0);
  assert.equal(scrolled.at(-1).animated, true, "normal motion animates the notification reveal");
  assert.equal(
    scrolled.at(-1).y,
    tallyScrollTarget({ top: 1402, height: 60, offset: 0, viewport: 400, bottomInset: 100 }),
    "a settled notification includes both the wrapper and the complete history card offset",
  );
  const highlighted = tallies().find((row) => row.props.entry.id === "old-rice")!;
  const highlightedRow = nodes(tree).find(
    (node) => node.props.onLayout && kids(node).includes(highlighted),
  )!;
  assert.ok(nodes(highlightedRow).some((node) => node.type === "TallyHighlight"));
  assert.equal(kids(find("ScrollView"))[1], byTestId("customer-tally-content"), "measure tallies in scroll content space");
  highlighted.props.onOpened(highlighted.props.entry);
  highlightedRow.props.onLayout({ nativeEvent: { layout: { y: 90, height: 125 } } });
  assert.equal(
    scrolled.at(-1).y,
    openedScrollTarget({ top: 1402, height: 125, offset: 0, viewport: 400, bottomInset: 100 }),
    "an opened row uses the same offsets as a notification jump",
  );
  const oldCardLayout = historyRows("current")!.props.onLayout;
  const oldRowLayout = targetRow.props.onLayout;
  const oldContentLayout = byTestId("customer-tally-content")!.props.onLayout;
  entries.unshift(tally("active-growth", "new tallies above the old history", 4, 700));
  person.balance = 7;
  await ledgerRefresh();
  await flush();
  params = { id: "person", entryId: "old-rice", notificationKey: "settled-notice-after-growth" };
  dirty = true;
  await flush();
  scrolled.length = 0;
  runFrames();
  find("ScrollView")!.props.onContentSizeChange();
  await flush();
  assert.equal(scrolled.length, 0, "a new notification waits for fresh history measurements");
  byTestId("customer-tally-content")!.props.onLayout({ nativeEvent: { layout: { y: 420 } } });
  oldContentLayout({ nativeEvent: { layout: { y: 9999 } } });
  oldCardLayout({ nativeEvent: { layout: { y: 1000 } } });
  oldRowLayout({ nativeEvent: { layout: { y: 90, height: 60 } } });
  runFrames();
  find("ScrollView")!.props.onContentSizeChange();
  await flush();
  assert.equal(
    scrolled.length,
    0,
    "callbacks from an earlier notification presentation stay invalid",
  );
  const refreshedTarget = tallies().find((row) => row.props.entry.id === "old-rice")!;
  const refreshedRow = nodes(tree).find(
    (node) => node.props.onLayout && kids(node).includes(refreshedTarget),
  )!;
  historyRows("current")!.props.onLayout({ nativeEvent: { layout: { y: 1800 } } });
  await flush();
  assert.equal(scrolled.length, 0, "a fresh card cannot combine with a stale row position");
  oldRowLayout({ nativeEvent: { layout: { y: 90, height: 60 } } });
  await flush();
  assert.equal(scrolled.length, 0);
  reducedMotion = true;
  refreshedRow.props.onLayout({ nativeEvent: { layout: { y: 90, height: 60 } } });
  await flush();
  assert.equal(scrolled.length, 1);
  assert.equal(
    scrolled[0].animated,
    false,
    "notification layout callbacks use the latest reduced-motion policy without another render",
  );
  assert.equal(
    scrolled[0].y,
    tallyScrollTarget({ top: 2310, height: 60, offset: 0, viewport: 400, bottomInset: 100 }),
    "a new notification uses the grown timeline's current position",
  );
  unmount();
  console.log(
    "PASS settled history: original single-timeline fold, local/shared clearance, read-only and pending/backdated/multi-currency safety, search and notification coordinates",
  );
}

async function customerHeaderIdentityTests() {
  const originalPlatform = platform;
  const originalRTL = rtl;
  const assertHeader = (sideWidth: number) => {
    const header = byTestId("customer-header")!;
    const back = byTestId("customer-header-back")!;
    const identity = byTestId("customer-header-identity")!;
    const actions = byTestId("customer-header-actions")!;
    const name = byTestId("customer-header-name")!;
    assert.deepEqual(kids(header), [back, identity, actions]);
    assert.equal(flattenStyle(back.props.style).width, sideWidth);
    assert.equal(
      flattenStyle(actions.props.style).width,
      sideWidth,
      "Equal navigation side slots keep the customer centered despite unequal action counts",
    );
    assert.equal(flattenStyle(identity.props.style).flex, 1);
    assert.equal(flattenStyle(identity.props.style).minWidth, 0);
    assert.equal(flattenStyle(name.props.style).textAlign, "center");
    assert.equal(name.props.accessibilityRole, "header");
    assert.equal(name.props.numberOfLines, 1);
    assert.equal(name.props.ellipsizeMode, "tail");
    assert.equal(words(name), person.name, "Truncation retains the full name for accessibility");
    assert.equal(
      nodes(tree).filter((node) => node.type === "Text" && words(node) === person.name).length,
      1,
      "The customer name appears once, in the fixed navigation bar",
    );
    assert.ok(!words(header).includes(person.phone), "The phone number is not in the title");
    const scrolling = nodes(tree).find((node) => node.type === "ScrollView")!;
    assert.ok(!nodes(scrolling).includes(name), "Scrolling tallies leaves the name in navigation");
    return { back, actions, header };
  };
  for (const os of ["android", "ios"]) {
    for (const direction of [false, true]) {
      platform = os;
      rtl = direction;
      fixture();
      person.name = direction
        ? "عبدالحق صابر محمد احمد با نام بسیار طولانی"
        : "A customer with a deliberately long full name";
      await flush();
      assertHeader(98);
      assert.ok(nodes(byTestId("customer-header-actions")).includes(pingButton()));
      assert.ok(nodes(byTestId("customer-header-actions")).includes(find("OverflowMenu")!));
      // Right under the name: how to reach them, their groups, and Edit or remove.
      const line = byTestId("customer-line")!;
      assert.ok(nodes(find("ScrollView")).includes(line));
      assert.ok(words(line).startsWith(`${person.phone} · Family`), words(line));
      assert.ok(!words(line).includes(person.name), "Groups no longer duplicate the title");
      assert.ok(flattenStyle(line.props.style).minHeight >= 44);
      assert.equal(flattenStyle(line.props.style).flexDirection, direction ? "row-reverse" : "row");
      const editButton = byTestId("customer-edit")!;
      assert.equal(words(editButton), direction ? "ویرایش یا حذف" : "Edit or remove");
      assert.ok(flattenStyle(editButton.props.style({ pressed: false })).minHeight >= 44);
      editButton.props.onPress();
      assert.deepEqual(routes.pop(), { pathname: "/person/[id]/edit", params: { id: "person" } });
      find("OverflowMenu")!
        .props.actions.find((action: any) => action.label === "selection.start")
        .onPress();
      await flush();
      const selected = assertHeader(40);
      assert.equal(
        nodes(selected.actions).some((node) => node.type === "OverflowMenu"),
        false,
      );
      assert.equal(
        nodes(selected.actions).some((node) => node.props.testID === "whatsapp-reminder"),
        false,
      );
      nodes(selected.back)
        .find((node) => node.type === "Pressable")!
        .props.onPress();
      await flush();
      assertHeader(98);
      assert.deepEqual(routes, [], "The header back button exits selection before navigation");
      unmount();

      fixture();
      entries = [];
      settlement = { count: 0, lastSettledAtMs: null };
      boundaries = [];
      await flush();
      assertHeader(44);
      assert.equal(pingButton(), undefined);
      assert.ok(find("OverflowMenu"), "An empty customer retains the action menu");
      unmount();
    }
  }
  fixture(true);
  await flush();
  const badge = nodes(byTestId("customer-header")).find(
    (node) => node.type === "SharedAccountBadge",
  )!;
  assert.ok(badge, "A joined account keeps its shared marker beside the navigation title");
  assert.equal(badge.props.name, person.name);
  assert.equal(badge.props.size, 16);
  assert.equal(badge.props.fontSize, 16);
  assertHeader(44);
  assert.equal(pingButton(), undefined, "Joined accounts receive shared tally notifications");
  person = { ...person, phone: "" };
  await ledgerRefresh();
  await flush();
  const hasWhatsAppMenuAction = () =>
    find("OverflowMenu")!.props.actions.some((action: any) => action.icon === "logo-whatsapp");
  assert.equal(hasWhatsAppMenuAction(), false, "Joined accounts also hide the menu fallback");
  find("OverflowMenu")!.props.actions.find((a: any) => a.icon === "sync-outline").onPress();
  await flush();
  const live = find("LiveLinkSheet")!.props;
  assert.equal(live.open, "link", "A joined account without a phone can manage the link");
  assert.equal(live.target.relationshipId, "relationship");
  live.onDismiss();
  link.other_joined_at = null;
  await ledgerRefresh();
  await flush();
  assert.equal(find("SharedAccountBadge"), undefined);
  assert.ok(nodes(byTestId("customer-metadata")).includes(byTestId("customer-link-waiting")!));
  assert.equal(
    hasWhatsAppMenuAction(),
    true,
    "A pending invitation still allows private reminders",
  );
  unmount();
  platform = originalPlatform;
  rtl = originalRTL;
  console.log(
    "PASS customer navigation: centered fixed name, balanced action slots, hidden phone, long LTR/RTL names, selection and shared/group metadata",
  );
}

async function groupedSharingUITests() {
  for (const os of ["android", "ios"]) {
    platform = os;
    fixture();
    const afn = { ...person, currency: "AFN" };
    const usd = { ...person, currency: "USD", balance: 2 };
    person = { ...afn, currency_balances: [afn, usd] };
    await flush();
    find("OverflowMenu")!
      .props.actions.find((action: any) => action.icon === "link-outline")
      .onPress();
    await flush();
    assert.equal(find("LinkAccountDialog")!.props.visible, true);
    assert.equal(
      nodes(tree).some(
        (node) =>
          node.type === "OptionSheet" &&
          node.props.visible &&
          node.props.title === "entry.currency.label",
      ),
      false,
      "A new multi-currency shared account opens one invitation without selecting a currency",
    );
    unmount();

    fixture(true);
    link = {
      ...link,
      group_id: "group",
      role: "a",
      recording_mode: "notify",
      invite_url: "https://kaata.af/t/g_invite",
    };
    const afnLink = link;
    const usdLink = { ...link, tab_id: "usd-group", currency: "USD" };
    person = {
      ...person,
      currency: "AFN",
      currency_balances: [
        { ...person, currency: "AFN" },
        { ...person, currency: "USD", balance: 2 },
      ],
    };
    currencyPeriods.set("AFN", { tab: afnLink, financialTab: afnLink });
    currencyPeriods.set("USD", { tab: usdLink, financialTab: usdLink });
    await flush();
    find("OverflowMenu")!
      .props.actions.find((action: any) => action.icon === "link-outline")
      .onPress();
    await flush();
    const management = nodes(tree).find(
      (node) =>
        node.type === "BottomSheet" &&
        node.props.visible &&
        node.props.title?.includes("AFN · USD"),
    )!;
    assert.ok(management, "A group has one management surface naming every currency");
    management.props.actions.find((action: any) => action.label === "tab.share.again").onPress();
    await flush();
    assert.deepEqual(find("LinkAccountDialog")!.props.currencies, ["AFN", "USD"]);
    find("LinkAccountDialog")!.props.onDismiss();
    await flush();
    // The sheet asks in its own place. No second question opens over it.
    const unlink = management.props.actions.find((action: any) => action.label === "tab.unlink");
    assert.equal(unlink.onPress, undefined, "Unlinking is never one tap");
    assert.equal(unlink.destructive, true);
    assert.equal(unlink.step.title, "tab.unlink.title");
    assert.ok(unlink.step.description.includes("AFN · USD"));
    assert.ok(unlink.step.description.includes("tab.group.unlinkBody"));
    assert.equal(unlink.step.actions.length, 1);
    assert.equal(sharedActions.length, 0, "Reading the question changes nothing");
    unlink.step.actions[0].onPress();
    unlink.step.actions[0].onPress();
    await flush();
    assert.equal(
      sharedActions.filter((action) => action.name === "unlinkContact").length,
      1,
      "The UI submits one group close, never individual partial closes",
    );
    assert.equal(sharedActions.at(-1)?.link.group_id, "group");
    unmount();

    fixture(true);
    link = { ...link, group_id: "group", role: "b", recording_mode: "notify_one_way" };
    enabledEntryCurrencies = ["AFN", "EUR"];
    await flush();
    assert.equal(
      nodes(tree).some(
        (node) =>
          node.type === "Pressable" &&
          ["person.action.iReceived", "person.action.iGave"].includes(words(node)),
      ),
      false,
      "A one-way recipient cannot create private tallies by selecting a missing group currency",
    );
    unmount();
  }
  platform = "ios";
  console.log(
    "PASS grouped sharing UI: no initial currency picker, one group invitation/management/close and account-wide recipient permissions",
  );
}

async function customerTallyFilterTests() {
  const originalPlatform = platform,
    originalRTL = rtl;
  const clearFiltersButton = () =>
    nodes(tree).find((node) => node.type === "Pressable" && words(node) === "search.clearAll");
  const listSwipe = () => byTestId("customer-tally-content")!;
  const filter = () => ({
    direction:
      listSwipe()?.props.direction === "collect"
        ? "received"
        : listSwipe()?.props.direction === "pay"
          ? "gave"
          : "all",
    currencies: JSON.parse(listSwipe()?.props.currencyKey ?? "[]"),
  });
  const flow = (code = "AFN") =>
    nodes(tree).find((node) => node.type === "TallyFlowSummary" && node.props.currency === code)!;
  const tapCard = async (side: "received" | "gave", code = "AFN") => {
    flow(code).props.onDirectionChange(side);
    await flush();
  };
  // Gesture callbacks already resolve a repeated-side swipe to "all".
  const swipe = async (side: "all" | "collect" | "pay") => {
    listSwipe().props.onDirectionChange(side);
    await flush();
  };
  const assertNoFilterPopup = () => {
    assert.equal(find("CustomerTallyFilterPopover"), undefined);
    assert.equal(byTestId("customer-tally-filter-trigger"), undefined);
    assert.equal(byTestId("customer-tally-filter-close-toggle"), undefined);
    assert.equal(
      nodes(tree).some((node) => node.type === "Icon" && node.props.name === "options-outline"),
      false,
      "The tally search has no filter button, including with its keyboard open",
    );
  };
  const prepareMultiple = () => {
    fixture();
    settlement = { count: 0, lastSettledAtMs: null };
    boundaries = [];
    const afn = { ...person, currency: "AFN", balance: 15 };
    const usd = { ...person, currency: "USD", balance: 4 };
    person = { ...afn, currency_balances: [afn, usd] };
    entries = [
      { ...tally("afn-gave", "rice gave", 20, 400), currency: "AFN" },
      { ...tally("afn-received", "rice received", 5, 350, undefined, "payment"), currency: "AFN" },
      { ...tally("usd-gave", "tea gave", 7, 300), currency: "USD" },
      { ...tally("usd-received", "rice received", 3, 250, undefined, "payment"), currency: "USD" },
    ];
  };
  for (const os of ["android", "ios"])
    for (const isRTL of [false, true]) {
      platform = os;
      rtl = isRTL;
      fixture();
      await flush();
      assert.equal(filter().direction, "all");
      assert.equal(listSwipe().props.enabled, true);
      assert.ok(
        !nodes(listSwipe()).includes(find("CustomerBalanceCarousel")!),
        "Card swipes remain outside list filtering",
      );
      assert.equal(
        byTestId("customer-tally-filter-trigger"),
        undefined,
        "The removed popup has no filter trigger",
      );
      assertNoFilterPopup();
      find("TextInput")!.props.onFocus();
      keyboardEvent("keyboardWillShow");
      keyboardEvent("keyboardDidShow");
      await flush();
      assertNoFilterPopup();
      assert.ok(
        nodes(tree).some((node) => node.props.accessibilityLabel === "common.hideKeyboard"),
      );
      nodes(tree)
        .find((node) => node.props.accessibilityLabel === "common.hideKeyboard")!
        .props.onPress();
      keyboardEvent("keyboardWillHide");
      keyboardEvent("keyboardDidHide");
      await flush();
      const totals = flow().props.summary;
      await tapCard("received");
      assert.equal(carouselInteractions, 1, "Card filter buttons explicitly stop autoplay");
      assert.equal(filter().direction, "received");
      assert.deepEqual(
        filter().currencies,
        [],
        "A single-currency card needs no currency constraint",
      );
      assert.deepEqual(new Set(rowIds()), new Set(["new-rice", "old-cash"]));
      assert.equal(flow().props.filter, "received");
      assert.deepEqual(
        flow().props.summary,
        totals,
        "Filtering does not recalculate known handovers",
      );
      assert.equal(flow().props.allTime, undefined, "Filtering never adds an All time caption");
      assert.ok(byTestId("customer-tally-filter-chips"));
      await tapCard("received");
      assert.equal(filter().direction, "all", "Tapping the exact selected card clears its filter");
      assert.deepEqual(historyRowIds("current"), ["new-rice", "new-tea"]);
      await swipe("pay");
      assert.equal(carouselInteractions, 2, "List swipes leave the carousel untouched");
      assert.equal(filter().direction, "gave");
      assert.deepEqual(new Set(rowIds()), new Set(["new-tea", "old-rice"]));
      await swipe("all");
      assert.equal(filter().direction, "all");
      assert.deepEqual(historyRowIds("current"), ["new-rice", "new-tea"]);
      assert.deepEqual(filter().currencies, [], "A repeated-side swipe returns to every currency");
      await swipe("collect");
      assert.equal(filter().direction, "received");
      await swipe("all");
      assert.equal(filter().direction, "all", "Either repeated side can restore the complete view");
      unmount();

      prepareMultiple();
      await flush();
      const carouselCodes = [...find("CustomerBalanceCarousel")!.props.currencies];
      const summaries = [flow("AFN").props.summary, flow("USD").props.summary];
      await tapCard("received", "USD");
      assert.equal(filter().direction, "received");
      assert.deepEqual(filter().currencies, ["USD"]);
      assert.deepEqual(rowIds(), ["usd-received"]);
      assert.equal(flow("USD").props.filter, "received");
      assert.equal(flow("AFN").props.filter, "all", "A scoped card tap only expands that currency");
      assert.deepEqual(
        find("CustomerBalanceCarousel")!.props.currencies,
        carouselCodes,
        "Filtering keeps every currency card reachable",
      );
      await swipe("all");
      assert.equal(filter().direction, "all");
      assert.deepEqual(filter().currencies, [], "Clearing a scoped card by swipe widens globally");
      assert.equal(rowIds().length, 4);
      assert.deepEqual([flow("AFN").props.filter, flow("USD").props.filter], ["all", "all"]);
      await tapCard("gave", "AFN");
      assert.deepEqual(filter().currencies, ["AFN"]);
      assert.deepEqual(rowIds(), ["afn-gave"]);
      await tapCard("gave", "AFN");
      assert.equal(filter().direction, "all");
      assert.deepEqual(filter().currencies, []);
      assert.equal(rowIds().length, 4);
      await tapCard("gave", "USD");
      await swipe("collect");
      assert.equal(filter().direction, "received");
      assert.deepEqual(filter().currencies, [], "A list swipe widens to all currencies");
      assert.deepEqual(rowIds(), ["afn-received", "usd-received"]);
      assert.deepEqual(
        [flow("AFN").props.filter, flow("USD").props.filter],
        ["received", "received"],
      );
      query("rice");
      dateControl().props.onChange({ start: 300, end: 401 });
      await flush();
      assert.deepEqual(
        rowIds(),
        ["afn-received"],
        "Direction, currency, note and date filters compose",
      );
      assert.deepEqual([flow("AFN").props.summary, flow("USD").props.summary], summaries);
      await swipe("all");
      assert.equal(filter().direction, "all");
      assert.deepEqual(filter().currencies, []);
      assert.equal(find("TextInput")!.props.value, "rice", "Swipe reset retains the note query");
      assert.deepEqual(
        dateControl().props.range,
        { start: 300, end: 401 },
        "Swipe reset retains the date filter",
      );
      assert.deepEqual(rowIds(), ["afn-gave", "afn-received"]);
      clearFiltersButton()!.props.onPress();
      await flush();
      assert.equal(
        find("TextInput")!.props.value,
        "rice",
        "Clear filters preserves the separate text query",
      );
      assert.equal(dateControl().props.range, null);
      assert.deepEqual(filter().currencies, []);
      assert.equal(filter().direction, "all");
      query("");
      await flush();
      await tapCard("gave", "USD");
      const directionChip = nodes(byTestId("customer-tally-filter-chips")).find(
        (node) => node.type === "Pressable" && words(node) === "person.filters.gave",
      )!;
      directionChip.props.onPress();
      await flush();
      assert.deepEqual(
        rowIds(),
        ["usd-gave", "usd-received"],
        "Clearing the direction chip retains the card's currency constraint",
      );
      assert.equal(filter().direction, "all");
      assert.deepEqual(filter().currencies, ["USD"]);
      const currencyChip = nodes(byTestId("customer-tally-filter-chips")).find(
        (node) => node.props.accessibilityLabel === "USD, customers.currencyFilter.clear",
      )!;
      currencyChip.props.onPress();
      await flush();
      assert.deepEqual(filter().currencies, []);
      assert.equal(rowIds().length, 4, "Removing the currency chip restores every currency");
      await swipe("pay");
      assert.deepEqual(filter().currencies, []);
      assert.deepEqual(rowIds(), ["afn-gave", "usd-gave"]);
      unmount();

      fixture();
      await flush();
      assert.equal(
        clearFiltersButton(),
        undefined,
        "The unfiltered list has no Clear all filters button",
      );
      assert.equal(
        byTestId("customer-tally-filter-heading"),
        undefined,
        "The unfiltered list has no empty filter heading gap",
      );
      assert.equal(byTestId("customer-tally-filter-chips"), undefined);
      query("rice");
      await flush();
      assert.ok(byTestId("customer-tally-filter-heading"), "Search still has its results heading");
      assert.equal(
        clearFiltersButton(),
        undefined,
        "Search alone does not add an inert filter clear",
      );
      query("");
      await tapCard("received");
      const heldClear = clearFiltersButton()!.props.onPress;
      await swipe("all");
      assert.equal(clearFiltersButton(), undefined);
      heldClear();
      await flush();
      assert.equal(
        filter().direction,
        "all",
        "A retired Clear button leaves the default view intact",
      );
      dateControl().props.onChange({ start: 300, end: 401 });
      await flush();
      assert.ok(clearFiltersButton(), "A date-only filter still has Clear all filters");
      assert.ok(
        byTestId("customer-tally-date-chip"),
        "The active date uses the existing filter chip row",
      );
      const heldDateClear = clearFiltersButton()!.props.onPress;
      dateControl().props.onChange(null);
      await flush();
      assert.equal(clearFiltersButton(), undefined);
      heldDateClear();
      await flush();
      assert.equal(dateControl().props.range, null);
      assert.equal(filter().direction, "all");
      unmount();
    }

  platform = "android";
  rtl = false;
  fixture(true);
  await flush();
  const originalSharedSource = JSON.stringify({ entries, preLink, failed });
  const originalSharedTotals = flow().props.summary;
  seen.length = 0;
  await tapCard("gave");
  assert.deepEqual(
    rowIds().filter((id) => id.startsWith("pre-")),
    ["pre-rice", "pre-tea"],
    "Default filtering preserves the retained pre-link book's supplied history order",
  );
  query("rice");
  await flush();
  assert.deepEqual(
    new Set(rowIds()),
    new Set(["rejected-rice", "old-rice", "failed-rice", "pre-rice"]),
    "The same view filter spans current, rejected, pre-link, failed and settled sources",
  );
  assert.deepEqual(flow().props.summary, originalSharedTotals);
  assert.equal(JSON.stringify({ entries, preLink, failed }), originalSharedSource);
  link.rev++;
  tabListeners.forEach((listener) => listener({ relationshipId: "relationship", origin: "pull" }));
  await flush();
  assert.equal(
    seen.length,
    0,
    "Filtered-out shared records are not marked read by a background pull",
  );
  query("");
  await tapCard("gave");
  assert.ok(seen.length > 0, "Showing the whole ledger resumes ordinary read receipts");
  unmount();

  prepareMultiple();
  await flush();
  const heldCard = flow("USD").props.onDirectionChange;
  const heldSwipe = listSwipe().props.onDirectionChange;
  const calendarButton = nodes(searchFooter()).find(
    (node) => node.props.accessibilityLabel === "person.date.title",
  )!;
  calendarButton.props.onPress();
  await flush();
  assert.equal(dateControl().props.visible, true);
  assert.equal(listSwipe().props.enabled, false);
  assert.equal(flow("USD").props.interactionEnabled, false);
  heldCard("received");
  heldSwipe("pay");
  await flush();
  assert.equal(filter().direction, "all", "An open date sheet blocks retained list/card gestures");
  assert.deepEqual(filter().currencies, []);
  dateControl().props.onDismiss();
  await flush();
  assert.equal(listSwipe().props.enabled, true);
  unmount();

  prepareMultiple();
  await flush();
  await tapCard("received", "USD");
  const selectionSwipe = listSwipe().props.onDirectionChange;
  find("OverflowMenu")!
    .props.actions.find((action: any) => action.label === "selection.start")
    .onPress();
  await flush();
  assert.equal(listSwipe().props.enabled, false);
  find("SelectionToolbar")!.props.onToggleAll();
  await flush();
  assert.equal(find("SelectionToolbar")!.props.count, 1);
  const selectedFilter = filter();
  selectionSwipe("all");
  await flush();
  assert.deepEqual(
    filter(),
    selectedFilter,
    "A retained swipe cannot clear an active selection's view",
  );
  assert.equal(find("SelectionToolbar")!.props.count, 1);
  query("no matching note");
  await flush();
  assert.equal(
    find("SelectionToolbar")!.props.count,
    1,
    "Filtering preserves already-selected eligible rows",
  );
  assert.equal(find("SelectionToolbar")!.props.total, 0);
  find("SelectionToolbar")!.props.onClose();
  await flush();
  find("OverflowMenu")!
    .props.actions.find((action: any) => action.label === "personEdit.export")
    .onPress();
  await flush();
  const exportSheet = nodes(tree).find(
    (node) =>
      node.type === "ExportSheet" && node.props.visible && node.props.title === "personEdit.export",
  )!;
  await exportSheet.props.onExport("pdf", "share", { detail: "standard", includeNotes: false });
  await flush();
  assert.equal(exports.length, 1);
  assert.equal(
    exports[0][0],
    "person",
    "Statement export targets the complete contact, not the filtered rows",
  );
  unmount();

  prepareMultiple();
  await flush();
  await tapCard("received", "USD");
  query("no matching note");
  dateControl().props.onChange({ start: 1000, end: 2000 });
  await flush();
  justSaved = "afn-gave";
  await ledgerRefresh();
  await flush();
  assert.equal(filter().direction, "all", "A newly saved tally clears a hiding direction filter");
  assert.deepEqual(filter().currencies, []);
  assert.equal(find("TextInput")!.props.value, "");
  assert.equal(dateControl().props.range, null);
  await tapCard("received", "USD");
  params = { id: "person", entryId: "afn-gave", notificationKey: "direction-reveal" };
  dirty = true;
  await flush();
  assert.equal(
    filter().direction,
    "all",
    "A notification reveals tallies outside the prior filter",
  );
  assert.deepEqual(filter().currencies, []);
  assert.ok(rowIds().includes("afn-gave"));
  unmount();

  for (const departure of ["person", "vault", "account", "currency", "blur"] as const) {
    prepareMultiple();
    await flush();
    await tapCard("received", "USD");
    const staleCard = flow("USD").props.onDirectionChange;
    const staleSwipe = listSwipe().props.onDirectionChange;
    const staleClear = clearFiltersButton()!.props.onPress;
    if (departure === "person") params = { id: "different-person" };
    else if (departure === "vault") vaultId = "different-vault";
    else if (departure === "account") accountId = "different-account";
    else if (departure === "currency") selectedCurrency = "USD";
    else blur();
    dirty = true;
    await flush();
    const before = filter();
    staleCard("received");
    staleSwipe("pay");
    staleClear();
    await flush();
    assert.deepEqual(filter(), before, `${departure} rejects retained filter callbacks`);
    unmount();
  }
  platform = originalPlatform;
  rtl = originalRTL;
  console.log(
    "PASS customer tally filters: scoped card taps, global swipes, removable chips, search/date/settled composition, totals/export/selection, reveals and stale-scope guards in Android/iOS LTR/RTL; no filter popup or search trigger",
  );
}

async function androidTimelineReuseTests() {
  const previousPlatform = platform;
  const row = (id: string) => byTestId(`customer-tally-row-${id}`);
  const rowEntry = (id: string) => nodes(row(id)).find((node) => node.type === "EntryRow");
  const openSheet = () =>
    nodes(tree).find((node) => node.type === "BottomSheet" && node.props.visible);
  platform = "android";
  fixture();
  await flush();
  const tea = rowEntry("new-tea")!;
  const originalTea = tea.props.entry;
  const openTea = tea.props.onLongPress;
  assert.equal(row("new-tea")?.key, "new-tea");
  query("rice");
  await flush();
  assert.deepEqual(rowIds(), ["new-rice", "old-rice"]);
  const hiddenTea = row("new-tea")!;
  assert.equal(hiddenTea.key, "new-tea", "Filtering preserves the native row's React identity");
  assert.equal(flattenStyle(hiddenTea.props.style).display, "none");
  assert.equal(hiddenTea.props.pointerEvents, "none");
  assert.equal(hiddenTea.props.accessibilityElementsHidden, true);
  assert.equal(hiddenTea.props.importantForAccessibility, "no-hide-descendants");
  assert.equal(rowEntry("new-tea")?.props.selecting, true);
  assert.equal(rowEntry("new-tea")?.props.selectionDisabled, true);
  for (const action of ["onLongPress", "onToggleSelection"])
    assert.equal(rowEntry("new-tea")?.props[action], undefined);
  assert.ok(offered(rowEntry("new-tea")!).includes("edit"));
  press(rowEntry("new-tea")!, "edit");
  press(tea, "delete");
  await flush();
  assert.deepEqual(routes, [], "A hidden tally cannot be edited through its retained row");
  assert.equal(question(), undefined, "or deleted");
  openTea(originalTea);
  await flush();
  assert.equal(openSheet(), undefined, "A retained callback cannot open a hidden tally");
  query("no matching records");
  await flush();
  assert.deepEqual(rowIds(), []);
  assert.equal(flattenStyle(historyRows("current")?.props.style).display, "none");
  assert.ok(
    row("new-tea") && row("new-rice"),
    "Zero results retain already shown active native rows",
  );
  assert.equal(row("old-rice"), undefined, "Settled search results are never retained when hidden");

  entries = entries.map((entry) =>
    entry.id === "new-tea" ? { ...entry, note: "Fresh tea", amount_afn: 7 } : entry,
  );
  person = { ...person, balance: 5 };
  await ledgerRefresh();
  await flush();
  assert.equal(
    rowEntry("new-tea")?.props.entry.note,
    "Fresh tea",
    "Hidden rows use fresh authoritative records",
  );
  assert.notEqual(rowEntry("new-tea")?.props.entry, originalTea);
  query("tea");
  await flush();
  assert.deepEqual(rowIds(), ["new-tea"]);
  assert.equal(row("new-tea")?.key, "new-tea");
  assert.equal(
    rowEntry("new-tea")?.props.onLongPress,
    openTea,
    "Revealing a row retains its memo-friendly handler",
  );
  assert.equal(
    kids(row("new-tea"))[0].type,
    "EntryRow",
    "A revealed first row has no stale leading divider",
  );
  openTea(originalTea);
  await flush();
  assert.ok(
    openSheet()?.props.title.includes("7"),
    "A retained visible action resolves the latest amount",
  );
  openSheet()!.props.onDismiss();
  await flush();

  query("rice");
  await flush();
  entries = entries.filter((entry) => entry.id !== "new-tea");
  person = { ...person, balance: -2 };
  await ledgerRefresh();
  await flush();
  assert.equal(row("new-tea"), undefined, "An authoritative delete or move drops the retained row");
  openTea(originalTea);
  await flush();
  assert.equal(openSheet(), undefined);
  query("no matching records");
  await flush();
  settlement = { count: 2, lastSettledAtMs: 500 };
  boundaries = [500, 200];
  person = { ...person, balance: 0 };
  await ledgerRefresh();
  await flush();
  assert.equal(
    row("new-rice"),
    undefined,
    "A new settlement removes hidden rows from the active cache",
  );
  unmount();
  openTea(originalTea);
  assert.equal(tree, null, "A callback from an unmounted lease cannot revive the screen");

  fixture(true);
  await flush();
  const incoming = rowEntry("new-tea")!;
  assert.deepEqual(offered(incoming), ["accept", "reject"]);
  const accept = async () => {
    press(incoming, "accept");
    await flush();
  };
  query("rice");
  await flush();
  await accept();
  assert.deepEqual(
    sharedActions,
    [],
    "Filtered shared tallies cannot be reviewed through old handlers",
  );
  query("");
  await flush();
  canAmend = false;
  dirty = true;
  await flush();
  await accept();
  assert.deepEqual(
    sharedActions,
    [],
    "A role downgrade disables retained review handlers immediately",
  );
  canAmend = true;
  dirty = true;
  await flush();
  accountId = "other-account";
  dirty = true;
  await flush();
  accountId = "account";
  dirty = true;
  await flush();
  await accept();
  assert.deepEqual(sharedActions, [], "Account A→B→A does not reactivate an old row lease");
  unmount();

  platform = "ios";
  fixture();
  await flush();
  query("rice");
  await flush();
  assert.equal(row("new-tea"), undefined, "iOS retains its existing filtered-row lifecycle");
  unmount();
  platform = previousPlatform;
  console.log(
    "PASS Android timeline reuse: stable native keys, fresh hidden data, zero-result retention, current dividers, settled/deleted eviction, hidden/role/ABA review guards and unchanged iOS lifecycle",
  );
}

async function privateRecordedSettlementTests() {
  const settleActions = () =>
    nodes(tree).filter((node) => node.props.accessibilityLabel?.startsWith("person.settle.row"));
  const historyToggle = () => find("SettledHistoryToggle")!;
  const status = (currency = "AFN") =>
    nodes(byTestId(`customer-balance-status-${currency}`)).find((node) => node.type === "Chip")
      ?.props.label;
  const screenshotRows = () => [
    {
      ...tally(
        "closed-gave",
        "future business date, recorded before settlement",
        3100,
        Date.now() + 365 * 86400000,
      ),
      recorded_at_ms: 100,
    },
    {
      ...tally("current-received", "received today", 2660, 400, undefined, "payment"),
      recorded_at_ms: 400,
    },
    {
      ...tally("closed-received", "old repayment", 3100, 150, undefined, "payment"),
      recorded_at_ms: 150,
    },
    { ...tally("current-gave", "backdated after settlement", 2660, 50), recorded_at_ms: 300 },
  ];
  const confirmSettlement = async () => {
    settleActions()[0].props.onPress();
    await flush();
    const confirm = nodes(tree).find(
      (node) =>
        node.type === "ConfirmDialog" &&
        node.props.visible &&
        node.props.title === "person.settle.confirm.title",
    );
    assert.ok(confirm);
    await confirm.props.onConfirm();
    await flush();
  };
  for (const os of ["ios", "android"])
    for (const isRTL of [false, true]) {
      platform = os;
      rtl = isRTL;
      fixture();
      person.balance = 0;
      entries = screenshotRows();
      const original = JSON.stringify(entries);
      await flush();
      assert.deepEqual(
        historyRowIds("current"),
        ["current-received", "current-gave"],
        `${os}/${isRTL}: a late backdated tally stays in the current chapter`,
      );
      assert.equal(historyToggle().props.count, 2, "future-dated settled rows stay behind history");
      assert.equal(
        status(),
        "person.balance.notSettled",
        "a zero balance still requires explicit settlement",
      );
      assert.equal(settleActions().length, 1, "the screenshot's balanced open pair can be settled");
      for (const row of tallies()) assert.equal(typeof row.props.onLongPress, "function");
      historyToggle().props.onToggle();
      await flush();
      assert.deepEqual(
        visibleNodes(historyRows("current")).flatMap((node) =>
          node.type === "EntryRow"
            ? [node.props.entry.id]
            : node.type === "Text" && words(node) === "person.history.settledOn"
              ? ["settled-line"]
              : [],
        ),
        ["current-received", "current-gave", "settled-line", "closed-gave", "closed-received"],
        "markers keep recording chapters intact while business dates sort within each chapter",
      );
      for (const row of tallies().filter((node) => node.props.entry.id.startsWith("closed-")))
        assert.deepEqual(
          [offered(row), row.props.onToggleSelection],
          [["recordCorrection"], undefined],
          "old settled records can't be edited, deleted or selected",
        );
      find("OverflowMenu")!
        .props.actions.find((action: any) => action.label === "selection.start")
        .onPress();
      await flush();
      assert.equal(
        find("SelectionToolbar")!.props.total,
        2,
        "selection includes both current records and no closed ones",
      );
      find("SelectionToolbar")!.props.onClose();
      await flush();
      historyToggle().props.onToggle();
      await flush();
      settlementWriteImpl = async (args) => {
        settlement = { count: 2, lastSettledAtMs: args.settledAtMs };
        boundaries = [200, args.settledAtMs];
      };
      const beforeSettlement = Date.now();
      await confirmSettlement();
      assert.equal(settledWrites.length, 1);
      assert.equal(settledWrites[0].relationshipId, "relationship");
      assert.equal(settledWrites[0].currency, "AFN");
      assert.ok(
        settledWrites[0].settledAtMs >= beforeSettlement &&
          settledWrites[0].settledAtMs <= Date.now(),
        "new boundary follows recording time, not a future business date",
      );
      assert.deepEqual(historyRowIds("current"), []);
      assert.equal(status(), "person.balance.settled");
      assert.equal(historyToggle().props.count, 4);
      assert.equal(
        JSON.stringify(entries),
        original,
        "settling never rewrites financial records or business dates",
      );
      await ledgerRefresh();
      await flush();
      assert.deepEqual(historyRowIds("current"), [], "refresh keeps both dated tallies settled");
      unmount();
    }
  rtl = false;
  platform = "android";
  fixture();
  const afn = { ...person, currency: "AFN", balance: 0 };
  const usd = { ...person, currency: "USD", balance: 9 };
  person = { ...afn, currency_balances: [afn, usd] };
  entries = [
    ...screenshotRows(),
    {
      ...tally("usd-open", "independent dollar credit", 9, 30),
      currency: "USD",
      recorded_at_ms: 350,
    },
  ];
  currencyPeriods.set("USD", { settlement: { count: 0, lastSettledAtMs: null }, boundaries: [] });
  await flush();
  assert.equal(settleActions().length, 1);
  assert.equal(settleActions()[0].props.accessibilityLabel, "person.settle.row · AFN");
  assert.deepEqual(
    new Set(historyRowIds("current")),
    new Set(["current-received", "current-gave", "usd-open"]),
  );
  historyToggle().props.onToggle();
  await flush();
  const full = visibleNodes(historyRows("current"));
  const markerAt = full.findIndex(
    (node) => node.type === "Text" && words(node).startsWith("person.history.settledOn"),
  );
  for (const id of ["current-received", "current-gave"])
    assert.ok(
      full.findIndex((node) => node.type === "EntryRow" && node.props.entry.id === id) < markerAt,
      "multi-currency merging cannot place an AFN current tally beneath its settled marker",
    );
  settlementWriteImpl = async (args) => {
    settlement = { count: 2, lastSettledAtMs: args.settledAtMs };
    boundaries = [200, args.settledAtMs];
  };
  await confirmSettlement();
  assert.deepEqual(
    settledWrites.map((write) => write.currency),
    ["AFN"],
  );
  assert.deepEqual(
    historyRowIds("current"),
    ["usd-open"],
    "AFN settlement never folds the dollar account",
  );
  assert.equal(
    status("AFN"),
    undefined,
    "settled zero cards do not compete with outstanding balances",
  );
  assert.equal(
    byTestId("customer-balance-settled-check"),
    undefined,
    "an outstanding currency prevents an overall checkmark",
  );
  assert.equal(status("USD"), "person.balance.theyOwe");
  unmount();

  const legacySplitRows = () => [
    {
      ...tally("late-repayment", "after the broken boundary", 2660, 700, undefined, "payment"),
      recorded_at_ms: 600,
    },
    {
      ...tally("late-backdated-debt", "old app put this behind its boundary", 2660, 50),
      recorded_at_ms: 300,
    },
    {
      ...tally("original-repayment", "original closed repayment", 3100, 150, undefined, "payment"),
      recorded_at_ms: 150,
    },
    { ...tally("original-debt", "original closed debt", 3100, 100), recorded_at_ms: 100 },
  ];
  for (const os of ["ios", "android"]) {
    platform = os;
    fixture();
    person.balance = 0;
    settlement = { count: 1, lastSettledAtMs: 500 };
    boundaries = [500];
    entries = legacySplitRows();
    const original = JSON.stringify(entries);
    await flush();
    assert.deepEqual(
      new Set(historyRowIds("current")),
      new Set(entries.map((entry) => entry.id)),
      "an incoherent legacy boundary keeps every explaining source tally visible",
    );
    assert.equal(
      status(),
      "person.balance.notSettled",
      "zero alone never repairs settlement status",
    );
    assert.equal(
      settleActions().length,
      1,
      "a fully known private zero ledger can explicitly close an older split chapter",
    );
    for (const flag of [
      "tab_unsynced",
      "tab_close_pending",
      "tab_pending",
      "tab_pending_count",
      "tab_pending_balance",
    ]) {
      person[flag] = 1;
      await ledgerRefresh();
      await flush();
      assert.equal(
        settleActions().length,
        0,
        `${flag}: unknown or pending money cannot use legacy recovery`,
      );
      delete person[flag];
    }
    const privateRows = entries;
    entries = [
      ...privateRows,
      tally("foreign-shared-debt", "retained shared period", 10, 800, {
        tab_id: "earlier-shared-period",
        seq: 1,
        status: "accepted",
        kind: "entry",
        by: "me",
        voided: false,
      }),
      tally(
        "foreign-shared-payment",
        "retained shared repayment",
        10,
        801,
        {
          tab_id: "earlier-shared-period",
          seq: 2,
          status: "accepted",
          kind: "entry",
          by: "me",
          voided: false,
        },
        "payment",
      ),
    ];
    await ledgerRefresh();
    await flush();
    assert.equal(
      settleActions().length,
      0,
      "legacy private recovery cannot rule across retained shared financial records",
    );
    entries = privateRows;
    await ledgerRefresh();
    await flush();
    settlementWriteImpl = async () => {
      throw Object.assign(new dummyError("A private financial change is waiting for admission"), {
        code: "credit_confirmation_pending",
      });
    };
    await confirmSettlement();
    assert.deepEqual(
      toasts.at(-1),
      ["tab.settle.pending", "error"],
      "a pending private credit change explains why settlement must wait",
    );
    assert.equal(settlement.count, 1, "a refused settlement creates no replacement marker");
    assert.equal(status(), "person.balance.notSettled");
    assert.deepEqual(
      new Set(historyRowIds("current")),
      new Set(privateRows.map((entry) => entry.id)),
      "the private-intent guard cannot hide or alter the existing ledger",
    );
    settlementWriteImpl = async (args) => {
      settlement = { count: 2, lastSettledAtMs: args.settledAtMs };
      boundaries = [500, args.settledAtMs];
    };
    await confirmSettlement();
    assert.equal(
      settledWrites.length,
      2,
      "a refused attempt can be retried only through a genuine new settlement",
    );
    assert.deepEqual(historyRowIds("current"), []);
    assert.equal(status(), "person.balance.settled");
    assert.equal(
      JSON.stringify(entries),
      original,
      "recovery changes no amounts, business dates or old records",
    );
    await ledgerRefresh();
    await flush();
    assert.deepEqual(historyRowIds("current"), [], "a refreshed recovered ledger remains settled");
    unmount();
  }

  fixture(true);
  person.balance = 0;
  link = { ...link, role: "a", other_joined_at: 1, closed_at: null };
  markers = [{ id: "old-shared-marker", through_seq: 2, settled_at_ms: 500, actor_name: "Owner" }];
  entries = [
    tally(
      "shared-new-payment",
      "current shared repayment",
      2660,
      700,
      { tab_id: "tab", seq: 3, status: "accepted", kind: "entry", by: "me", voided: false },
      "payment",
    ),
    tally("shared-old-debt", "shared sequence chapter does not balance", 2660, 50, {
      tab_id: "tab",
      seq: 1,
      status: "accepted",
      kind: "entry",
      by: "me",
      voided: false,
    }),
  ];
  await flush();
  assert.equal(
    settleActions().length,
    0,
    "legacy private recovery cannot bypass the authoritative shared chapter's nonzero balance",
  );
  assert.equal(status(), "person.balance.notSettled");
  assert.equal(sharedActions.length, 0);
  unmount();
  console.log(
    "PASS private settlement recording-time chapters: screenshot zero-balance repair, backdated/current and future-dated/closed rows, edit/select guards, stable markers, independent currencies and explicit legacy recovery with strict shared/pending guards in Android/iOS LTR/RTL",
  );
}

async function exportScopeFeedbackTests() {
  for (const locale of ["en", "fa", "ps"] as const) {
    fixture();
    balanceLabelLocale = locale;
    await flush();
    const copy = compileUI("../export-copy", { "./i18n": { getLocale: () => locale } });
    exportFailure = new ExportScopeError("beforeSharedOpening");
    find("ExportSheet")!.props.onExport("pdf", "share", { period: { startMs: 1, endMs: 2 } });
    await flush();
    assert.equal(toasts.at(-1)?.[1], "error");
    assert.equal(
      toasts.at(-1)?.[0],
      copy.tExport("beforeSharedOpening", {
        all: copy.tExport("all"),
        detailed: copy.tExport("detailed"),
      }),
    );
    exportFailure = new Error("private diagnostic path");
    find("ExportSheet")!.props.onExport("pdf", "share", {});
    await flush();
    assert.equal(toasts.at(-1)?.[0], "personEdit.exportFailed");
    exportFailure = null;
    const notifications = toasts.length;
    find("ExportSheet")!.props.onExport("pdf", "share", { detail: "detailed" });
    await flush();
    assert.equal(
      exports.length,
      3,
      "Failed scope checks release the export guard for a corrected retry",
    );
    assert.equal(toasts.length, notifications, "Successful sharing has no redundant toast");
    unmount();
  }
  console.log(
    "PASS export scope feedback: actionable localized date guidance, generic error fallback and retry on the real customer screen",
  );
}

async function main() {
  fixture();
  render();
  assert.equal(find("LoadingSkeleton")?.props.variant, "ledger");
  assert.ok(nodes(tree).some((node) => node.props.accessibilityLabel === "common.back"));
  await flush();
  assert.equal(find("LoadingSkeleton"), undefined);

  await exportScopeFeedbackTests();
  for (const notePlatform of ["ios", "android"])
    for (const direction of [false, true]) {
      fixture();
      platform = notePlatform;
      rtl = direction;
      staffNote = "TEAM-ONLY-NOTE: Call their son before giving more credit.\nAfter 4 PM.";
      await flush();
      const card = find("CustomerNoteCard")!;
      assert.ok(card, "The customer page mounts the measured note component");
      assert.equal(card.props.details.note, staffNote);
      assert.equal(typeof card.props.onEdit, "function");
      const editThisCustomer = card.props.onEdit;
      const loadThisCustomerHistory = card.props.loadMoreHistory;
      const flowBefore = find("TallyFlowSummary")?.props.summary;
      timelineNotes = [
        {
          id: "tally-note",
          note: "Check the delivery",
          number: "25.00",
          createdAt: 350,
          authorAccountId: "account",
          authorName: "Clerk",
        },
      ];
      dirty = true;
      await flush();
      const noteRow = find("TallyNoteRow")!;
      assert.equal(noteRow.props.note.number, "25.00");
      assert.deepEqual(
        visibleNodes(historyRows("current"))
          .filter((node) => node.type === "EntryRow" || node.type === "TallyNoteRow")
          .map((node) => (node.props.entry ?? node.props.note).id),
        ["new-rice", "tally-note", "new-tea"],
      );
      assert.deepEqual(find("TallyFlowSummary")?.props.summary, flowBefore);
      assert.deepEqual([noteRow.props.canEdit, noteRow.props.canRemove], [true, true]);
      noteRow.props.onAction(noteRow.props.note, "edit");
      assert.equal(noteToOpen, "tally-note", "Managers edit a note from its opened row");
      noteRow.props.onAction(noteRow.props.note, "delete");
      assert.equal(noteToDelete, "tally-note", "and delete it there too");
      query("delivery");
      await flush();
      assert.ok(find("TallyNoteRow"), "The same history search finds tally notes");
      assert.equal(tallies().length, 0);
      query("");
      await flush();
      const addTallyNoteButton = () =>
        nodes(searchFooter()).find((node) => node.props.label === "tallyNotes.add");
      assert.equal(addTallyNoteButton(), undefined, "Writers use the regular tally form");
      const routesBeforeEdit = routes.length;
      editThisCustomer();
      assert.deepEqual(routes.at(-1), { pathname: "/person/[id]/edit", params: { id: "person" } });
      routes.splice(routesBeforeEdit);
      canAmend = false;
      canCreate = false;
      dirty = true;
      await flush();
      assert.equal(
        find("CustomerNoteCard")!.props.details.note,
        staffNote,
        "Clerks and viewers can read the Kaata note",
      );
      assert.equal(find("CustomerNoteCard")!.props.onEdit, undefined);
      const addNote = addTallyNoteButton()!;
      assert.equal(addNote.props.variant, "notePaper");
      addNote.props.onPress();
      assert.equal(openedNoteComposer, 1, "Viewers can add tally notes from the bottom dock");
      // The row shows the whole note, so somebody who may not change it has nothing to open.
      assert.deepEqual(
        [find("TallyNoteRow")!.props.canEdit, find("TallyNoteRow")!.props.canRemove],
        [false, false],
        "Viewers cannot edit or delete tally notes, from the moment their role is known",
      );
      sendBill();
      await flush();
      assert.equal(shares.length, 1);
      assert.ok(
        !JSON.stringify(shares).includes("TEAM-ONLY-NOTE"),
        "Staff notes stay out of bill/reminder sharing",
      );
      const originalNote = staffNote;
      staffNoteHistory = [
        { eventId: "clear-note", note: null, actor: null, at: 200 },
        { eventId: "original-note", note: staffNote, actor: null, at: 100 },
      ];
      for (const emptyNote of [null, "", " \n\t "]) {
        staffNote = emptyNote;
        await ledgerRefresh();
        await flush();
        assert.equal(
          find("CustomerNoteCard"),
          undefined,
          "The same customer's refreshed empty note hides its card even with revision history",
        );
      }
      staffNote = originalNote;
      staffNoteHistory = [];
      await ledgerRefresh();
      await flush();
      assert.ok(find("CustomerNoteCard"), "Adding current text brings the note card back");
      vaultId = "another-kaata";
      render();
      assert.equal(
        find("CustomerNoteCard"),
        undefined,
        "A new Kaata cannot briefly show old instructions",
      );
      editThisCustomer();
      assert.equal(
        routes.length,
        routesBeforeEdit,
        "A retained Edit callback cannot navigate from a different Kaata",
      );
      assert.equal(
        await loadThisCustomerHistory("old-cursor"),
        null,
        "A retained history loader cannot read another Kaata",
      );
      await flush();
    }
  fixture();
  const pendingNote = deferred<string | null>();
  noteReadGate = pendingNote.promise;
  await flush();
  params = { id: "another-person" };
  dirty = true;
  render();
  pendingNote.resolve("Old customer's delayed note");
  await flush();
  assert.ok(
    !JSON.stringify(find("CustomerNoteCard")?.props.details ?? null).includes(
      "Old customer's delayed note",
    ),
    "Late customer note reads cannot repaint a new contact",
  );
  console.log(
    "PASS customer note detail integration: measured card, guarded editing/history, read-only team access, bill/reminder privacy and stale customer/Kaata isolation on Android/iOS LTR/RTL",
  );
  await androidTimelineReuseTests();
  await customerTallyFilterTests();
  await groupedSharingUITests();
  await customerHeaderIdentityTests();
  await settledTallyHistoryTests();
  await privateRecordedSettlementTests();
  await oneWayAccountUITests();
  await unjoinedInvitationLedgerTests();
  await singleCurrencyBalanceTests();
  await aggregateCurrencyBalanceTests();
  await relinkedSettlementHistoryTests();
  {
    fixture();
    const afn = { ...person, currency: "AFN", balance: 100 };
    const usd = { ...person, currency: "USD", balance: -100 };
    person = { ...afn, currency_balances: [afn, usd] };
    entries = [
      { ...tally("afn", "local", 100, 400), currency: "AFN" },
      { ...tally("usd", "dollar", 100, 300, undefined, "payment"), currency: "USD" },
    ];
    settlement = { count: 0, lastSettledAtMs: null };
    boundaries = [];
    currencyPeriods.set("AFN", {
      settlement: { count: 1, lastSettledAtMs: 350 },
      boundaries: [350],
    });
    await flush();
    assert.equal(personReads[0][2].allCurrencies, true);
    assert.equal(entryReads[0][2].allCurrencies, true);
    assert.equal(find("CurrencySelector"), undefined);
    assert.deepEqual(
      find("CustomerBalanceCarousel")!.props.currencies,
      ["AFN", "USD"],
      "Both independent balances share the horizontal carousel",
    );
    assert.deepEqual(
      nodes(tree)
        .filter((node) => /^customer-balance-amount-/.test(node.props.testID ?? ""))
        .map((node) => kids(kids(node)[0]).map(words)),
      [
        ["amount:100", "AFN"],
        ["amount:100", "USD"],
      ],
      "Each currency appears beside its balance without a separate header row",
    );
    assert.equal(
      nodes(tree).some((node) => /^customer-balance-symbol-/.test(node.props.testID ?? "")),
      false,
    );
    assert.deepEqual(
      rowIds(),
      ["afn", "usd"],
      "A foreign entry is not hidden behind another currency's chapter boundary",
    );
    const flows = nodes(tree).filter((node) => node.type === "TallyFlowSummary");
    assert.deepEqual(
      flows.map((node) => [
        node.props.currency,
        node.props.summary.gave.amount,
        node.props.summary.received.amount,
      ]),
      [
        ["AFN", 100, 0],
        ["USD", 0, 100],
      ],
      "Flows never add or net different currencies",
    );
    assert.equal(
      nodes(tree).some((node) => node.props.accessibilityLabel?.startsWith("person.settle.row")),
      false,
      "Opposite foreign balances cannot create a false zero settle action",
    );
    find("OverflowMenu")!
      .props.actions.find((action: any) => action.label === "selection.start")
      .onPress();
    await flush();
    find("SelectionToolbar")!.props.onToggleAll();
    await flush();
    assert.deepEqual(
      find("SelectionToolbar")!.props.financialSummaries.map((item: any) => [
        item.currency,
        item.summary.net,
      ]),
      [
        ["AFN", 100],
        ["USD", -100],
      ],
    );
    assert.equal(find("SelectionToolbar")!.props.financialSummary, undefined);
    find("SelectionToolbar")!.props.onClose();
    await flush();
    person = { ...afn, currency_balances: [afn, { ...usd, balance: 0 }] };
    entries.push({ ...tally("usd-returned", "returned", 100, 500), currency: "USD" });
    await ledgerRefresh!();
    await flush();
    assert.deepEqual(
      find("CustomerBalanceCarousel")!.props.currencies,
      ["AFN"],
      "Only the outstanding balance needs a card; the zero currency keeps its settlement action below",
    );
    const settle = nodes(tree).filter((node) =>
      node.props.accessibilityLabel?.startsWith("person.settle.row"),
    );
    assert.equal(settle.length, 1);
    assert.ok(settle[0].props.accessibilityLabel.includes("USD"));
    settle[0].props.onPress();
    await flush();
    const confirm = nodes(tree).find(
      (node) =>
        node.type === "ConfirmDialog" &&
        node.props.visible &&
        node.props.title === "person.settle.confirm.title",
    )!;
    await confirm.props.onConfirm();
    await flush();
    assert.equal(
      settledWrites[0].currency,
      "USD",
      "A currency-specific ruling-off never settles the nonzero AFN account",
    );
    assert.ok(
      nodes(tree)
        .filter((node) => node.type === "TallyFlowSummary")
        .some((node) => node.props.currency === "AFN" && node.props.summary.gave.amount === 100),
    );
    unmount();
    console.log(
      "PASS all-currency person: one timeline, separate balances/flows/selection, currency-scoped chapters and zero-only settlements",
    );
  }
  await sharedClosureReviewTests();
  {
    fixture(true);
    const dollarTab = { ...link, tab_id: "usd-tab", currency: "USD", other_joined_at: 1 };
    const incoming = {
      ...entries[2],
      id: "usd-incoming",
      currency: "USD",
      amount_afn: 50,
      tab: {
        ...entries[2].tab,
        tab_id: "usd-tab",
        by: "them",
        status: "pending",
        local_pending: false,
      },
    };
    const afn = { ...person, currency: "AFN", balance: 100, tab_id: null };
    const usd = { ...person, currency: "USD", balance: 0, tab_id: "usd-tab", tab_pending_count: 1 };
    const aud = { ...person, currency: "AUD", balance: -25, tab_id: null };
    person = { ...afn, currency_balances: [afn, usd, aud] };
    entries = [
      { ...tally("afn-local", "private", 100, 400), currency: "AFN" },
      incoming,
      { ...tally("aud-payment", "dollars", 25, 250, undefined, "payment"), currency: "AUD" },
      { ...tally("afn-old-payment", "settled", 10, 150, undefined, "payment"), currency: "AFN" },
      { ...tally("afn-old-debt", "settled", 10, 100), currency: "AFN" },
    ];
    settlement = { count: 0, lastSettledAtMs: null };
    boundaries = [];
    preLink = [];
    markers = [];
    link = null;
    currencyPeriods.set("AFN", {
      settlement: { count: 1, lastSettledAtMs: 200 },
      boundaries: [200],
    });
    currencyPeriods.set("USD", { tab: dollarTab, settlement, boundaries: [], markers: [] });
    tabLinksById.set("usd-tab", dollarTab);
    await flush();
    assert.ok(
      find("SharedAccountBadge"),
      "a joined foreign-currency account enables the contact badge with a private primary currency",
    );
    assert.equal(
      pingButton(),
      undefined,
      "A joined foreign currency hides the account-wide bill button",
    );
    await flush();
    assert.ok(
      (watched.get("usd-tab") ?? 0) > 0,
      "A foreign shared tab stays watched even when the primary account is private",
    );
    press(tallies().find((node) => node.props.entry.id === "usd-incoming")!, "accept");
    await flush();
    assert.equal(sharedActions.at(-1)?.link.currency, "USD");
    assert.equal(sharedActions.at(-1)?.link.tab_id, "usd-tab");
    query("no matching tally");
    dateControl().props.onChange(dateRangeBetween(Date.UTC(2026, 9, 26), Date.UTC(2026, 9, 26)));
    await flush();
    assert.deepEqual(rowIds(), [], "The screen filters hide all tallies before sharing");
    queueNotificationReminder("native:mixed-currency-bill");
    await flush();
    const chooseCurrency = nodes(tree).find(
      (node) =>
        node.type === "OptionSheet" &&
        node.props.visible &&
        node.props.title === "entry.currency.label",
    );
    assert.equal(chooseCurrency, undefined, "A full bill never asks to narrow it to one currency");
    assert.equal(shares.length, 1);
    assert.deepEqual(
      shares[0].args[2].map((section: any) => [section.currency, section.balance]),
      [
        ["AFN", 100],
        ["USD", 0],
        ["AUD", -25],
      ],
      "The full bill carries separate private and shared currency balances",
    );
    assert.deepEqual(
      shares[0].args[2].map((section: any) => section.entries.map((entry: any) => entry.id)),
      [["afn-local", "afn-old-payment", "afn-old-debt"], ["usd-incoming"], ["aud-payment"]],
      "Every currency and settled chapter is shared even when search/date filters hide it",
    );
    assert.deepEqual(
      shares[0].args[2][0].settled,
      {
        settledChapters: 1,
        settledBoundaryMs: 200,
        settledBoundaries: [200],
      },
      "A private statement retains its own settled chapters",
    );
    assert.deepEqual(
      shares[0].args[2][1].settled,
      {
        settledChapters: 0,
        settledBoundaryMs: null,
        settledBoundaries: [],
      },
      "A shared statement never inherits private settlement boundaries",
    );
    shares[0].resolve(true);
    await flush();
    find("OverflowMenu")!
      .props.actions.find((action: any) => action.icon === "link-outline")
      .onPress();
    await flush();
    const linkChoice = nodes(tree).find(
      (node) =>
        node.type === "OptionSheet" &&
        node.props.visible &&
        node.props.title === "entry.currency.label",
    );
    assert.equal(
      linkChoice,
      undefined,
      "A single legacy shared currency opens its own management directly",
    );
    const managed = nodes(tree).find(
      (node) =>
        node.type === "BottomSheet" && node.props.visible && node.props.title.includes("USD"),
    )!;
    managed.props.actions
      .find((action: any) => action.label === "tab.unlink")
      .step.actions[0].onPress();
    await flush();
    assert.equal(sharedActions.at(-1)?.name, "unlinkContact");
    assert.equal(
      sharedActions.at(-1)?.link.currency,
      "USD",
      "Management actions never fall back to the global AFN view",
    );
    person = {
      ...person,
      currency_balances: [afn, { ...usd, tab_unsynced: 1 }, aud],
    };
    await ledgerRefresh();
    await flush();
    queueNotificationReminder("native:mixed-currency-unrestored");
    await flush();
    assert.equal(shares.length, 1, "An unknown foreign balance blocks the entire bill");
    assert.equal(toasts.at(-1)?.[0], "tab.notDownloaded");
    unmount();
    console.log(
      "PASS all-currency shared person: foreign tab watch/review, complete bill, and exact shared-management target",
    );
  }
  await tallySelectionTests();
  await tallyButtonsTests();
  await sharedListTests();
  await sharedRemovalTests();
  await comparisonScopeTests();
  await inlineSearchScopeTests();
  await notificationReminderFlowTests();
  await billLinkPreferenceTests();
  await whatsappEditorTests();
  fixture();
  await flush();
  const tallyButton = (label: string) =>
    nodes(tree).find((node) => node.type === "Pressable" && words(node) === label);
  assert.ok(tallyButton("person.action.iReceived") && tallyButton("person.action.iGave"));
  entryActionPreset = "formal";
  dirty = true;
  await flush();
  for (const [label, arrow, type] of [
    [alternateEntryLabels.incoming, "arrow-down-outline", "payment"],
    [alternateEntryLabels.outgoing, "arrow-up-outline", "debt"],
  ]) {
    const button = tallyButton(label)!;
    assert.equal(nodes(button).find((node) => node.type === "Icon")?.props.name, arrow);
    button.props.onPress();
    assert.deepEqual(routes.at(-1), {
      pathname: "/entry/new",
      params: { personId: person.id, type, currency: person.currency ?? "AFN" },
    });
  }
  entryActionPreset = "default";
  dirty = true;
  await flush();
  assert.ok(tallyButton("person.action.iReceived") && tallyButton("person.action.iGave"));
  console.log("PASS tally wording changes the mounted buttons and preserves their directions");
  fixture();
  enabledEntryCurrencies = ["AFN", "AGM", "AUM"];
  const silver = { ...person, currency: "AGM", balance: 12.5 };
  const gold = { ...person, currency: "AUM", balance: 12.5 };
  person = { ...silver, currency_balances: [silver, gold] };
  entries = [
    { ...tally("gold", "gold", 12.5, 400), currency: "AUM" },
    { ...tally("silver", "silver", 12.5, 300), currency: "AGM" },
  ];
  await flush();
  for (const currency of ["AUM", "AGM"]) {
    find("CustomerBalanceCarousel")!.props.onCurrency(currency);
    for (const label of ["person.action.iGave", "person.action.iReceived"]) {
      tallyButton(label)!.props.onPress();
      assert.equal(routes.at(-1).params.currency, currency, "equal balances retain their own units");
    }
  }
  blur();
  const third = { ...person, currency: "AFN", balance: 25 };
  person = { ...third, currency_balances: [third, silver, gold] };
  entries.unshift({ ...tally("rice", "Rice", 25, 500), currency: "AFN" });
  justSaved = "rice";
  const pageReady = (require("../recent-entry") as typeof import("../recent-entry"))
    .noteSavedEntry(params.id, "rice", { accountId, vaultId });
  await flush();
  await pageReady;
  assert.equal(find("CustomerBalanceCarousel")!.props.saved.currency, "AFN");
  refocus();
  await flush();
  assert.equal(find("CustomerBalanceCarousel")!.props.saved.currency, "AFN");
  assert.ok(tallies().find((item) => item.props.entry.id === "rice")?.props.openRequestKey);
  assert.equal(find("CustomerBalanceCarousel")!.props.active, false);
  justSaved = null;
  for (const p of ["android", "ios"])
    for (const r of [false, true]) {
      platform = p;
      rtl = r;
      fixture();
      await flush();
      const dock = byTestId("customer-actions")!;
      assert.ok(dock, "search lives in the bottom action dock");
      // Read the composed styles from the real controls, including press
      // feedback. A palette can change without losing readable text or arrows.
      for (const [label, arrowName] of [
        ["person.action.iReceived", "arrow-down-outline"],
        ["person.action.iGave", "arrow-up-outline"],
      ]) {
        const button = nodes(dock).find(
          (node) => node.type === "Pressable" && words(node) === label,
        )!;
        assert.ok(button, `${label} is an entry button`);
        const text = nodes(button).find((node) => node.type === "Text")!;
        const arrow = nodes(button).find((node) => node.type === "Icon")!;
        const coin = nodes(button).find(
          (node) => node.type === "View" && nodes(node).includes(arrow),
        )!;
        const ink = flattenStyle(text.props.style).color;
        assert.equal(arrow.props.name, arrowName);
        assert.equal(arrow.props.color, ink, `${label} arrow and label share readable ink`);
        for (const pressed of [false, true]) {
          const face = flattenStyle(button.props.style({ pressed }));
          const opacity = face.opacity ?? 1;
          assert.ok(
            contrastOverWhite(ink, face.backgroundColor, opacity) >= 4.5,
            `${label} text is readable with pressed=${pressed}`,
          );
          assert.ok(
            contrastOverWhite(ink, flattenStyle(coin.props.style).backgroundColor, opacity) >= 3,
            `${label} arrow is readable with pressed=${pressed}`,
          );
        }
      }
      assert.ok(words(tree).includes("Family"), "The customer's group name is visible");
      assert.equal(words(tree).includes("groups.view"), false, "Group names have no Group prefix");
      const line = byTestId("customer-line")!;
      assert.ok(words(line).includes("Family"), "Group names remain above the balances");
      assert.ok(!words(line).includes(person.name), "The customer's name lives in navigation");
      const page = nodes(find("ScrollView"));
      assert.ok(page.indexOf(line) < page.indexOf(byTestId("customer-balances")!));
      assert.equal(dateControl().props.visible, false);
      const calendarButton = nodes(dock).find(
        (node) => node.props.accessibilityLabel === "person.date.title",
      );
      assert.ok(calendarButton, "The calendar trigger stays beside inline search in the dock");
      calendarButton.props.onPress();
      await flush();
      assert.equal(dateControl().props.visible, true);
      dateControl().props.onDismiss();
      await flush();
      assert.equal(dateControl().props.visible, false);
      // The dock is opaque: "box-none" passed taps on its background to the
      // hidden tally rows underneath, including final Accept/Reject pills.
      assert.notEqual(dock.props.pointerEvents, "box-none", "the opaque dock takes its own taps");
      const dockStyle = Object.assign({}, ...[dock.props.style].flat(2).filter(Boolean));
      assert.equal(dockStyle.bottom, 0, "money buttons stay at the screen edge");
      assert.equal(
        searchFooter().props.closedPadding + dockStyle.bottom,
        20,
        "at rest the controls stay 20pt above the safe area",
      );
      assert.equal(
        dockStyle.paddingBottom,
        undefined,
        "only the native footer owns keyboard padding",
      );
      assert.equal(searchFooter().props.keyboardShown, false);
      assert.equal(dockStyle.transform, undefined, "saved messages never move money buttons");
      assert.ok(find("ToastHost"), "messages float in the customer viewport");
      assert.equal(
        nodes(tree).find((node) => node.props.accessibilityLabel === "common.hideKeyboard"),
        undefined,
      );
      assert.equal(find("TextInput")!.props.submitBehavior, "blurAndSubmit");
      const keyboardSlot = nodes(tree).find(
        (node) => node.type === "SearchControlSlot" && node.props.collapse,
      )!;
      assert.equal(
        keyboardSlot.props.animate,
        false,
        "a hidden keyboard-dismiss slot has no independent width animation",
      );
      const clearSlot = nodes(tree).find(
        (node) => node.type === "SearchControlSlot" && !node.props.collapse,
      )!;
      assert.equal(clearSlot.props.animate, undefined, "fixed Clear keeps its default animation");
      let inputBlurs = 0;
      find("TextInput")!.props.ref.current = {
        blur: () => inputBlurs++,
        isFocused: () => false,
      };
      assert.equal(
        typeof find("TextInput")!.props.onPress,
        p === "android" ? "function" : "undefined",
      );
      find("TextInput")!.props.onPress?.();
      await flush();
      const pressedDock = byTestId("customer-actions")!;
      assert.equal(
        words(pressedDock).includes("person.action.iGave"),
        p === "ios",
        "Android press prepares the dock before native focus; iOS has no press-time layout change",
      );
      if (p === "android") {
        assert.ok(
          nodes(tree).find((node) => node.props.accessibilityLabel === "common.hideKeyboard"),
          "Android press shows the immediate down arrow before onFocus or keyboard events",
        );
        assert.equal(scheduledKeyboardLayouts.length, 0);
      }
      find("TextInput")!.props.onFocus();
      await flush();
      const openingSlot = nodes(tree).find(
        (node) => node.type === "SearchControlSlot" && node.props.collapse,
      )!;
      assert.equal(openingSlot.props.visible, true);
      assert.equal(
        openingSlot.props.animate,
        p === "ios",
        "iOS preserves the existing opening motion while Android commits its slot immediately",
      );
      const focusedDock = byTestId("customer-actions")!;
      const focusedDockStyle = flattenStyle(focusedDock.props.style);
      assert.equal(
        words(focusedDock).includes("person.action.iGave"),
        p === "ios",
        "Android prepares the compact dock before the IME arrives; iOS waits for its will event",
      );
      if (p === "android") {
        assert.equal(searchFooter().props.openPadding + focusedDockStyle.bottom, 8);
        assert.equal(searchFooter().props.keyboardShown, true);
        assert.equal(focusedDockStyle.transform, undefined);
        assert.equal(scheduledKeyboardLayouts.length, 0);
      }
      if (p === "ios") {
        keyboardEvent("keyboardWillShow");
        await flush();
        assert.ok(
          !words(tree).includes("person.action.iGave"),
          "the dock compacts when the keyboard begins moving, not afterward",
        );
        assert.equal(
          scheduledKeyboardLayouts.length,
          0,
          "native motion has no second layout clock",
        );
        keyboardEvent("keyboardWillHide");
        await flush();
        assert.equal(inputBlurs, 0, "interactive closing does not blur before completion");
        assert.ok(
          nodes(tree).find((node) => node.props.accessibilityLabel === "common.hideKeyboard"),
        );
        keyboardEvent("keyboardWillShow");
        await flush();
        assert.ok(
          !words(tree).includes("person.action.iGave"),
          "cancelled close returns the compact dock without losing focus",
        );
        const beforeLeavingRoute = scheduledKeyboardLayouts.length;
        blur();
        keyboardEvent("keyboardWillShow");
        keyboardEvent("keyboardWillHide");
        await flush();
        assert.equal(
          scheduledKeyboardLayouts.length,
          beforeLeavingRoute,
          "a retained hidden route does not animate another page's keyboard",
        );
        refocus();
        find("TextInput")!.props.onFocus();
        keyboardEvent("keyboardWillShow");
        await flush();
        assert.equal(
          scheduledKeyboardLayouts.length,
          beforeLeavingRoute,
          "returning still delegates physical keyboard movement to the native frame",
        );
      }
      keyboardEvent("keyboardDidShow");
      await flush();
      const typingDock = byTestId("customer-actions")!;
      // Audit #31: typing a search leaves room for results above the keyboard.
      const typingStyle = Object.assign({}, ...[typingDock.props.style].flat(2).filter(Boolean));
      if (p === "android") {
        assert.deepEqual(
          typingStyle,
          focusedDockStyle,
          "Android didShow does not change the dock a second time after native resize",
        );
        assert.equal(scheduledKeyboardLayouts.length, 0);
        find("TextInput")!.props.onBlur();
        await flush();
        const blurredDock = byTestId("customer-actions")!;
        assert.deepEqual(
          flattenStyle(blurredDock.props.style),
          typingStyle,
          "Android blur does not expand the dock while the native keyboard is still visible",
        );
        assert.equal(words(blurredDock).includes("person.action.iGave"), false);
        find("TextInput")!.props.onFocus();
        await flush();
      }
      assert.ok(
        searchFooter().props.openPadding + typingStyle.bottom < 20,
        "no safe-area band under the search while the keyboard covers it",
      );
      assert.equal(
        words(typingDock).includes("person.action.iGave"),
        false,
        "the entry buttons step aside while typing",
      );
      assert.equal(
        typingStyle.transform,
        undefined,
        "a toast behind the keyboard does not make the dock jump while typing",
      );
      const closeEmptySearch = nodes(tree).find(
        (node) => node.props.accessibilityLabel === "common.hideKeyboard",
      )!;
      assert.ok(
        closeEmptySearch,
        `${p}/${r ? "fa" : "en"}: empty tally search has a reachable keyboard close control`,
      );
      const closeStyle = Object.assign(
        {},
        ...[closeEmptySearch.props.style].flat(2).filter(Boolean),
      );
      assert.ok(
        (closeStyle.width ?? closeStyle.minWidth) >= 44 &&
          (closeStyle.height ?? closeStyle.minHeight) >= 44,
        "tally dismiss target is at least 44pt",
      );
      const beforeEmptyClose = keyboardDismissals;
      const beforeCloseBlurs = inputBlurs;
      const beforeCloseLayouts = scheduledKeyboardLayouts.length;
      closeEmptySearch.props.onPress();
      await flush();
      assert.equal(keyboardDismissals, beforeEmptyClose + 1);
      assert.equal(inputBlurs, beforeCloseBlurs + 1, "down releases the tally input itself");
      assert.equal(find("TextInput")!.props.value, "");
      if (p === "ios") {
        assert.ok(
          nodes(tree).find((node) => node.props.accessibilityLabel === "common.hideKeyboard"),
          "explicit blur retains the dismiss slot until native willHide starts the close",
        );
        assert.equal(
          scheduledKeyboardLayouts.length,
          beforeCloseLayouts,
          "the button does not guess a keyboard animation before its native event",
        );
        assert.equal(
          words(tree).includes("person.action.iGave"),
          false,
          "explicit blur keeps the compact dock until the keyboard begins hiding",
        );
        keyboardEvent("keyboardWillHide");
        await flush();
        assert.equal(scheduledKeyboardLayouts.length, beforeCloseLayouts);
        assert.equal(searchFooter().props.keyboardShown, false);
        const closingSlot = nodes(tree).find(
          (node) => node.type === "SearchControlSlot" && node.props.collapse,
        )!;
        assert.equal(closingSlot.props.visible, false);
        assert.equal(
          closingSlot.props.animate,
          false,
          "willHide commits the collapsed width without an extra160ms JS animation",
        );
        assert.ok(
          words(tree).includes("person.action.iGave"),
          "the dock restores in that same close",
        );
      }
      assert.equal(
        nodes(tree).find((node) => node.props.accessibilityLabel === "common.hideKeyboard"),
        undefined,
      );
      keyboardEvent("keyboardDidHide");
      await flush();
      assert.equal(
        scheduledKeyboardLayouts.length,
        beforeCloseLayouts,
        "didHide adds no trailing keyboard layout animation",
      );
      const dockNodes = nodes(dock);
      assert.ok(
        dockNodes.findIndex((node) => words(node) === "person.action.iReceived") <
          dockNodes.findIndex((node) => node.type === "TextInput"),
        "search appears below I received/I gave",
      );
      assert.equal(
        find("Keyboard"),
        undefined,
        "the customer has no competing JS keyboard avoider",
      );
      assert.equal(flattenStyle(find("SearchKeyboardFrame")!.props.style).flex, 1);
      assert.equal(
        find("SearchKeyboardFrame")!.props.avoidAndroidKeyboard,
        true,
        "customer search opts into measured Android keyboard avoidance",
      );
      assert.ok(nodes(find("SearchKeyboardFrame")).includes(find("ScrollView")!));
      assert.equal(
        find("ScrollView")?.props.automaticallyAdjustKeyboardInsets,
        false,
        "native resize or the iOS native-motion frame owns avoidance without duplicate scroll insets",
      );
      assert.equal(
        find("ScrollView")!.props.keyboardDismissMode,
        p === "ios" ? "interactive" : "on-drag",
      );
      assert.deepEqual(rowIds(), ["new-rice", "new-tea"], "settled history starts folded");
      query("rice");
      find("TextInput")!.props.onFocus();
      await flush();
      assert.deepEqual(rowIds(), ["new-rice", "old-rice"], "search spans settled chapters");
      nodes(tree)
        .find((node) => node.props.accessibilityLabel === "common.hideKeyboard")!
        .props.onPress();
      await flush();
      assert.equal(find("TextInput")!.props.value, "rice", "down keeps tally search text");
      assert.deepEqual(
        rowIds(),
        ["new-rice", "old-rice"],
        "down keeps current/settled search matches",
      );
      find("TextInput")!.props.onFocus();
      await flush();
      find("TextInput")!.props.onSubmitEditing();
      await flush();
      assert.equal(
        nodes(tree).find((node) => node.props.accessibilityLabel === "common.hideKeyboard"),
        undefined,
      );
      assert.equal(find("TextInput")!.props.value, "rice", "Search return keeps tally search text");
      find("TextInput")!.props.onFocus();
      await flush();
      keyboardEvent("keyboardDidShow");
      await flush();
      const beforeNativeHideBlurs = inputBlurs;
      const beforeNativeHideDismissals = keyboardDismissals;
      keyboardEvent("keyboardDidHide");
      await flush();
      assert.equal(
        nodes(tree).find((node) => node.props.accessibilityLabel === "common.hideKeyboard"),
        undefined,
      );
      if (p === "android") {
        assert.equal(
          inputBlurs,
          beforeNativeHideBlurs + 1,
          "native Back hide releases input focus",
        );
        assert.equal(
          keyboardDismissals,
          beforeNativeHideDismissals,
          "Back-driven didHide does not need a second dismiss request",
        );
        const restoredDock = byTestId("customer-actions")!;
        assert.ok(words(restoredDock).includes("person.action.iGave"));
        assert.deepEqual(flattenStyle(restoredDock.props.style), dockStyle);
        assert.equal(find("TextInput")!.props.value, "rice", "Back keeps the tally search query");
      }
      // The dated settlement line stays between a current and a settled
      // result, so an old paid tally never reads as current (audit #3).
      assert.deepEqual(
        visibleNodes(tree).flatMap((n) =>
          n.type === "EntryRow"
            ? [n.props.entry.id]
            : n.type === "Text" && words(n) === "person.history.settledOn"
              ? ["settled-line"]
              : [],
        ),
        ["new-rice", "settled-line", "old-rice"],
      );
      assert.deepEqual(
        ["old-rice", "new-rice"].map((id) =>
          offered(tallies().find((n) => n.props.entry.id === id)!),
        ),
        [["recordCorrection"], ["edit", "delete"]],
      );
      assert.ok(words(tree).includes("amount:3"), "search does not narrow the hero balance");
      assert.deepEqual(
        find("TallyFlowSummary")?.props.summary,
        {
          gave: { count: 2, amount: 15 },
          received: { count: 2, amount: 12 },
        },
        "flow totals include settled history and do not narrow with search",
      );
      const exportSheet = nodes(tree).find(
        (n) => n.type === "ExportSheet" && n.props.title === "personEdit.export",
      )!;
      exportSheet.props.onExport("pdf", "share", { detail: "standard", includeNotes: false });
      await flush();
      assert.deepEqual(
        exports,
        [["person", "pdf", "share", { detail: "standard", includeNotes: false }]],
        "export still reads the entire person statement",
      );
      const firstPing = pingButton();
      assert.equal(firstPing.props.accessibilityLabel, "person.ping.button");
      const menu = find("OverflowMenu")!;
      const group = nodes(tree).find((n) => kids(n).includes(firstPing) && kids(n).includes(menu));
      assert.ok(group, "WhatsApp sits beside the menu in one header action group");
      assert.equal(
        menu.props.actions.some((a: any) => a.icon === "logo-whatsapp"),
        false,
      );
      assert.equal(nodes(tree).filter((n) => n.props.testID === "whatsapp-reminder").length, 1);
      firstPing.props.onPress();
      firstPing.props.onPress();
      await flush();
      assert.equal(shares.length, 0, "Opening the chooser sends nothing");
      const bill = takeBill();
      bill();
      bill();
      await flush();
      assert.equal(shares.length, 1, "duplicate reminder taps share one preparation");
      assert.equal(preferenceReads, 1);
      assert.deepEqual(
        shares[0].args[2].flatMap((section: any) => section.entries.map((e: any) => e.id)),
        entries.map((e) => e.id),
        "reminder is not narrowed by search",
      );
      assert.equal(shares[0].args[2][0].balance, 3);
      assert.equal(pingButton().props.accessibilityLabel, "person.ping.preparing");
      assert.equal(
        words(tree).includes("person.ping.preparing"),
        false,
        "no loading text above the page",
      );
      assert.ok(
        nodes(pingButton()).some((n) => n.type === "Spinner"),
        "the reminder button shows its spinner",
      );
      shares[0].args[4]("opening");
      await flush();
      assert.equal(pingButton().props.accessibilityLabel, "person.ping.opening");
      assert.equal(
        words(tree).includes("person.ping.opening"),
        false,
        "opening uses only the spinner visually",
      );
      assert.ok(nodes(pingButton()).some((n) => n.type === "Spinner"));
      assert.equal(pingButton().props.accessibilityState.busy, true);
      shares[0].resolve(true);
      await flush();
      assert.equal(pingButton().props.accessibilityLabel, "person.ping.button");
      nodes(tree)
        .find((n) => n.props.accessibilityLabel === "person.search.clear")!
        .props.onPress();
      await flush();
      assert.deepEqual(
        rowIds(),
        ["new-rice", "new-tea"],
        "clearing returns to the current chapter",
      );
    }
  console.log(
    "PASS: real person screen search spans settled history without narrowing balances/export/reminders; Android/iOS EN/FA keyboard gates and spinner-only reminder/duplicate guard",
  );

  fixture();
  platform = "ios";
  await flush();
  runFrames();
  runFrames();
  await flush();
  const nativeDock = () => byTestId("customer-actions")!;
  const measureDock = (height: number) =>
    nativeDock().props.onLayout({ nativeEvent: { layout: { height } } });
  const listPadding = () =>
    flattenStyle(byTestId("customer-tally-content")!.props.style).paddingBottom;
  const stableInputRef = find("TextInput")!.props.ref;
  measureDock(200);
  await flush();
  assert.equal(listPadding(), 224, "ordinary resting dock layout reserves visible controls");
  assert.equal(find("ToastHost")!.props.bottom, 208, "message clears the measured dock by 8pt");
  keyboardEvent("keyboardWillShow");
  await flush();
  for (const height of [180, 156, 128]) {
    measureDock(height);
    await flush();
    assert.equal(listPadding(), 224, "intermediate native motion does not rerender list spacing");
  }
  keyboardEvent("keyboardDidShow");
  await flush();
  measureDock(120);
  await flush();
  assert.equal(
    listPadding(),
    224,
    "didShow waits for final native layout before publishing height",
  );
  runFrames();
  await flush();
  assert.equal(listPadding(), 224);
  runFrames();
  await flush();
  assert.equal(listPadding(), 144, "one settled publication reserves the compact dock");
  keyboardEvent("keyboardWillHide");
  await flush();
  for (const height of [145, 180]) {
    measureDock(height);
    await flush();
    assert.equal(listPadding(), 144, "closing native frames do not feed back into React layout");
  }
  keyboardEvent("keyboardDidHide");
  await flush();
  measureDock(200);
  runFrames();
  runFrames();
  await flush();
  assert.equal(listPadding(), 224, "finished close restores resting list space once");
  assert.equal(
    find("TextInput")!.props.ref,
    stableInputRef,
    "keyboard motion never remounts search",
  );
  assert.equal(
    scheduledKeyboardLayouts.length,
    0,
    "native motion never schedules a fixed JS clock",
  );
  keyboardEvent("keyboardWillShow");
  measureDock(150);
  keyboardEvent("keyboardDidShow");
  const departedFrames = [...frames.values()];
  assert.ok(departedFrames.length > 0);
  blur();
  await flush();
  departedFrames.forEach((work) => work());
  await flush();
  assert.equal(
    listPadding(),
    224,
    "retained stable-layout callbacks cannot repaint a hidden route",
  );
  refocus();
  await flush();
  measureDock(190);
  await flush();
  assert.equal(listPadding(), 214, "returning permits ordinary stable measurements again");
  console.log(
    "PASS: native keyboard dock frames do not rerender list padding until settled or repaint hidden routes",
  );

  fixture();
  platform = "ios";
  await flush();
  let nativeSearchFocused = false,
    nativeSearchBlurs = 0;
  const reopeningInput = find("TextInput")!.props.ref;
  reopeningInput.current = {
    focus: () => {
      nativeSearchFocused = true;
    },
    blur: () => {
      nativeSearchFocused = false;
      nativeSearchBlurs++;
    },
    isFocused: () => nativeSearchFocused,
  };
  reopeningInput.current.focus();
  find("TextInput")!.props.onFocus();
  keyboardEvent("keyboardWillShow");
  keyboardEvent("keyboardDidShow");
  query("rice");
  await flush();
  nodes(tree)
    .find((node) => node.props.accessibilityLabel === "common.hideKeyboard")!
    .props.onPress();
  keyboardEvent("keyboardWillHide");
  await flush();
  assert.equal(nativeSearchFocused, false, "Down resigns the old native input focus");
  const blursBeforeReopen = nativeSearchBlurs;
  reopeningInput.current.focus();
  // Native focus is synchronous, but the new onFocus/WillShow JS events can
  // arrive after the old hide completion, exactly as on the physical iPhone.
  keyboardEvent("keyboardDidHide");
  await flush();
  assert.equal(nativeSearchFocused, true, "old hide completion cannot resign a newer native focus");
  assert.equal(nativeSearchBlurs, blursBeforeReopen);
  keyboardEvent("keyboardWillShow");
  keyboardEvent("keyboardDidShow");
  find("TextInput")!.props.onFocus();
  await flush();
  assert.equal(find("TextInput")!.props.ref, reopeningInput);
  assert.ok(nodes(tree).some((node) => node.props.accessibilityLabel === "common.hideKeyboard"));
  assert.equal(searchFooter().props.keyboardShown, true);
  assert.equal(find("TextInput")!.props.value, "rice");
  assert.deepEqual(rowIds(), ["new-rice", "old-rice"]);
  nativeSearchFocused = false;
  keyboardEvent("keyboardWillHide");
  keyboardEvent("keyboardDidHide");
  await flush();
  assert.equal(nativeSearchBlurs, blursBeforeReopen + 1, "a committed native hide still cleans up");
  assert.equal(searchFooter().props.keyboardShown, false);
  assert.equal(
    nodes(tree).find((node) => node.props.accessibilityLabel === "common.hideKeyboard"),
    undefined,
  );
  console.log(
    "PASS: late iOS hide completion preserves native refocus before the new JS focus event",
  );

  fixture();
  canCreate = false;
  canAmend = false;
  await flush();
  assert.ok(find("TextInput"), "viewers keep tally search");
  assert.equal(
    nodes(tree).some((node) => words(node) === "person.action.iReceived"),
    false,
    "viewers do not get tally creation buttons",
  );
  assert.ok(
    nodes(tree).some((node) => node.props.accessibilityLabel === "person.date.title"),
    "viewers keep date filter",
  );
  assert.equal(
    tallies().some((row) => row.props.onLongPress),
    false,
  );
  const viewerSource = JSON.stringify(entries);
  byTestId("customer-tally-content")!.props.onDirectionChange("pay");
  await flush();
  assert.equal(byTestId("customer-tally-content")!.props.direction, "pay");
  byTestId("customer-tally-content")!.props.onDirectionChange("all");
  await flush();
  assert.equal(byTestId("customer-tally-content")!.props.direction, "all");
  assert.equal(
    JSON.stringify(entries),
    viewerSource,
    "View-only swipe filters leave tallies intact",
  );
  assert.equal(
    tallies().some((row) => row.props.onLongPress),
    false,
  );
  find("TextInput")!.props.onFocus();
  await flush();
  const viewerDismiss = nodes(tree).find(
    (node) => node.props.accessibilityLabel === "common.hideKeyboard",
  )!;
  assert.ok(viewerDismiss, "viewers can close the tally keyboard too");
  viewerDismiss.props.onPress();
  await flush();
  assert.equal(
    nodes(tree).find((node) => node.props.accessibilityLabel === "common.hideKeyboard"),
    undefined,
  );
  if (platform === "ios") {
    reducedMotion = true;
    dirty = true;
    await flush();
    const beforeReducedLayouts = scheduledKeyboardLayouts.length;
    keyboardEvent("keyboardWillShow");
    keyboardEvent("keyboardWillHide");
    await flush();
    assert.equal(
      scheduledKeyboardLayouts.length,
      beforeReducedLayouts,
      "Reduce Motion skips added tally keyboard animation scheduling",
    );
  }
  fixture(true);
  const datedAt = new Date(2026, 9, 11, 12).getTime();
  entries[0].created_at = datedAt;
  await flush();
  query("rice 99");
  await flush();
  assert.deepEqual(rowIds(), ["rejected-rice"], "note and amount terms combine on the real screen");
  query("۵۰۰");
  await flush();
  assert.deepEqual(
    rowIds(),
    ["pre-rice"],
    "numeric search includes pre-link tallies and Persian digits",
  );
  query("7");
  await flush();
  assert.deepEqual(rowIds(), ["failed-rice"], "numeric search includes not-sent tallies");
  query("2026");
  await flush();
  assert.deepEqual(rowIds(), [], "date text no longer matches timestamp fields");
  query("");
  find("TallyDateFilterSheet")!.props.onChange(dateRangeBetween(datedAt, datedAt));
  await flush();
  assert.deepEqual(rowIds(), ["rejected-rice"], "proper range selects the tally business day");
  const selectedRange = find("TallyDateFilterSheet")!.props.range;
  query("rice");
  find("TextInput")!.props.onFocus();
  await flush();
  nodes(tree)
    .find((node) => node.props.accessibilityLabel === "common.hideKeyboard")!
    .props.onPress();
  await flush();
  assert.deepEqual(
    find("TallyDateFilterSheet")!.props.range,
    selectedRange,
    "closing the keyboard retains the date range",
  );
  assert.equal(find("TextInput")!.props.value, "rice");
  assert.deepEqual(
    rowIds(),
    ["rejected-rice"],
    "note/date matches stay in place after keyboard dismissal",
  );
  find("TextInput")!.props.onFocus();
  await flush();
  nodes(tree)
    .find((node) => node.props.accessibilityLabel === "person.search.clear")!
    .props.onPress();
  await flush();
  assert.ok(
    nodes(tree).find((node) => node.props.accessibilityLabel === "common.hideKeyboard"),
    "tally Clear leaves typing available",
  );
  keyboardEvent("keyboardDidHide");
  await flush();
  for (const selected of ["jalali", "qamari"] as Calendar[]) {
    calendar = selected;
    rtl = true;
    dirty = true;
    await flush();
    assert.deepEqual(
      rowIds(),
      ["rejected-rice"],
      "calendar changes render labels without changing selected business dates",
    );
  }
  for (const selected of ["gregorian", "jalali", "qamari"] as Calendar[]) {
    calendar = selected;
    for (const language of ["en", "fa"] as const) {
      rtl = language === "fa";
      entries[0].created_at = datedAt + 59_999;
      find("TallyDateFilterSheet")!.props.onChange(
        customDateRange(datedAt, datedAt, 12 * 60, 12 * 60),
      );
      await flush();
      assert.deepEqual(rowIds(), ["rejected-rice"], "custom end includes its entire minute");
      const label = formatDateRangeLabel(
        customDateRange(datedAt, datedAt, 12 * 60, 12 * 60),
        language,
        selected,
      );
      assert.ok(
        words(tree).includes(label),
        "active custom range visibly includes localized clocks with the dates",
      );
      if (language === "fa")
        assert.ok(!label.includes("·"), "no middle dot beside Persian digits in the Dari label");
      assert.equal(
        nodes(tree).find((node) => node.type === "Text" && words(node).includes(label))?.props
          .numberOfLines,
        2,
        "timed summaries allow two lines so the end clock is not squeezed into one line",
      );
      entries[0].created_at = datedAt + 60_000;
      find("TallyDateFilterSheet")!.props.onChange(
        customDateRange(datedAt, datedAt, 12 * 60, 12 * 60),
      );
      await flush();
      assert.deepEqual(rowIds(), [], "custom time excludes the next minute on the actual screen");
    }
  }
  entries[0].created_at = datedAt;
  find("TallyDateFilterSheet")!.props.onChange(null);
  // Audit #3: a tally just saved from this page clears an active search so it
  // shows, instead of vanishing behind the filter it does not match.
  query("no such words");
  await flush();
  justSaved = "new-tea";
  tabListeners.forEach((fn) => fn({ relationshipId: "relationship", origin: "local" }));
  await flush();
  assert.equal(find("TextInput")!.props.value, "", "the search clears for the new tally");
  query("rice 10");
  await flush();
  const searchRows = visibleNodes(tree).filter((n) => n.type === "EntryRow");
  assert.ok(
    searchRows.length > 0 && searchRows.every((n) => n.props.showFullNote === true),
    "a note search shows whole notes, so a late match is visible (audit #3)",
  );
  assert.ok(words(tree).includes("amount:5"), "date filters keep the whole shared balance");
  assert.deepEqual(
    find("TallyFlowSummary")?.props.summary,
    {
      gave: { count: 1, amount: 10 },
      received: { count: 1, amount: 10 },
    },
    "folded pre-link debt without an opening, pending, rejected/cancelled and failed intents stay outside current totals",
  );
  console.log(
    "PASS: amount search and explicit date ranges span shared, pre-link and failed tallies; selected dates survive calendar preferences",
  );

  fixture(true);
  await flush();
  query("rice");
  await flush();
  assert.deepEqual(rowIds(), ["rejected-rice", "old-rice", "failed-rice", "pre-rice"]);
  assert.ok(words(tree).includes("person.search.results:4"));
  assert.equal(
    rowIds().includes("voided-rice"),
    false,
    "cancelled originals stay hidden during search",
  );
  assert.equal(
    tallies().find((n) => n.props.entry.id === "pre-rice")?.props.onLongPress,
    undefined,
  );
  const beforeSeen = seen.length;
  link.rev = 6;
  entries.unshift(
    tally("incoming-rent", "rent", 1, 700, {
      seq: 6,
      status: "pending",
      by: "them",
      kind: "tally",
    }),
  );
  person.balance = 6;
  tabListeners.forEach((fn) => fn({ relationshipId: "relationship", origin: "pull" }));
  await flush();
  assert.equal(rowIds().includes("incoming-rent"), false);
  assert.equal(seen.length, beforeSeen, "a filtered pull cannot acknowledge unseen tallies");
  appListeners.forEach((fn) => fn("active"));
  await flush();
  assert.equal(seen.length, beforeSeen, "foreground does not acknowledge hidden search results");
  query("");
  await flush();
  assert.equal(seen.at(-1)?.rev, 6, "clearing search acknowledges the displayed revision");
  query("rice");
  await flush();
  params = { id: "person", entryId: "incoming-rent", notificationKey: "notification-1" };
  dirty = true;
  await flush();
  assert.equal(
    find("TextInput")?.props.value,
    "",
    "notification navigation clears an obstructing filter",
  );
  assert.ok(rowIds().includes("incoming-rent"));
  const scroll = find("ScrollView")!;
  scroll.props.ref.current = { scrollTo() {} };
  scroll.props.onLayout({ nativeEvent: { layout: { height: 700 } } });
  const target = tallies().find((n) => n.props.entry.id === "incoming-rent")!;
  const row = nodes(tree).find((n) => n.props.onLayout && kids(n).includes(target))!;
  const card = nodes(tree).find((n) => n.props.onLayout && kids(n).includes(row))!;
  card.props.onLayout({ nativeEvent: { layout: { y: 200 } } });
  row.props.onLayout({ nativeEvent: { layout: { y: 0, height: 60 } } });
  await flush();
  assert.ok(nodes(row).some((n) => n.type === "EntryRow"));
  assert.ok(
    nodes(tree).some((n) => n.type === "TallyHighlight"),
    "the notification target can still be highlighted",
  );
  console.log(
    "PASS: shared search includes rejected, settled, pre-link and Not sent records; filtered pulls stay unread; clearing and notification targets restore visibility",
  );

  fixture(true);
  await flush();
  assert.equal(toasts.length, 0, "cold load of reviewed history is quiet");
  const review = (status: string, local_pending = false, origin = "pull") => {
    entries = entries.map((e) =>
      e.id === "new-tea" ? { ...e, tab: { ...e.tab, status, local_pending } } : e,
    );
    tabListeners.forEach((fn) => fn({ relationshipId: "relationship", origin }));
  };
  review("accepted", true, "local");
  await flush();
  assert.equal(toasts.length, 0, "queued review is not a confirmed decision");
  review("accepted");
  await flush();
  assert.equal(toasts.at(-1)?.[0], "tab.feedback.accepted");
  assert.ok(nodes(tree).some((n) => n.type === "TallyHighlight"));
  review("accepted");
  await flush();
  assert.equal(toasts.length, 1, "repeated pull never repeats feedback");
  advance(1800);
  await flush();
  assert.equal(
    nodes(tree).some((n) => n.type === "TallyHighlight"),
    false,
  );

  fixture(true);
  await flush();
  query("rice");
  await flush();
  review("disputed");
  await flush();
  assert.equal(toasts.length, 0, "a filtered-out tally is not announced");
  query("");
  await flush();
  assert.equal(toasts.length, 0, "revealing search results does not replay a decision");

  fixture(true);
  watched.clear();
  await flush();
  assert.equal(watched.get("tab"), 1, "the shared account on screen stays on the 5 s backstop");
  review("disputed");
  await flush();
  assert.equal(toasts.at(-1)?.[0], "tab.feedback.rejected");
  blur();
  await flush();
  assert.equal(watched.get("tab"), 0, "leaving the screen releases its fast backstop");
  assert.equal(
    nodes(tree).some((n) => n.type === "TallyHighlight"),
    false,
  );
  const beforeBlur = toasts.length;
  review("pending");
  await flush();
  review("accepted");
  await flush();
  refocus();
  await flush();
  assert.equal(
    toasts.length,
    beforeBlur,
    "returning to the contact does not replay background reviews",
  );

  // Audit #13: a decision made while the phone was locked is cued once on
  // return, and an app round trip never eats the next live decision.
  fixture(true);
  await flush();
  appState = "background";
  appListeners.forEach((fn) => fn(appState));
  review("accepted");
  await flush();
  assert.equal(toasts.length, 0, "nothing is announced while the app is away");
  appState = "active";
  appListeners.forEach((fn) => fn(appState));
  await flush();
  assert.deepEqual(
    toasts.map((toast) => toast[0]),
    ["tab.feedback.accepted"],
    "the decision made while away is cued on return",
  );
  const accepted = nodes(tree).find((n) => n.type === "TallyHighlight");
  assert.equal(accepted?.props.tone, "accepted", "the flash takes the outcome's colour");
  review("accepted");
  await flush();
  assert.equal(toasts.length, 1, "and is never replayed");
  fixture(true);
  await flush();
  appState = "background";
  appListeners.forEach((fn) => fn(appState));
  appState = "active";
  appListeners.forEach((fn) => fn(appState));
  await flush();
  review("disputed");
  await flush();
  assert.equal(
    toasts.at(-1)?.[0],
    "tab.feedback.rejected",
    "the next live decision after a round trip is cued",
  );
  console.log(
    "PASS: confirmed live reviews pulse once; optimistic, hidden and cold decisions stay quiet; decisions made while away are cued on return",
  );

  // The shared offer waits until the first append reaches the server. A
  // normal focus or a later sync never starts another prompt.
  fixture(true);
  markers = [];
  failed = [];
  entries = [];
  const dueOffer = () => nodes(tree).find((n) => n.props.testID === "shared-due-offer");
  await flush();
  assert.equal(dueOffer(), undefined);
  blur();
  await flush();
  justSaved = "new-tea";
  entries = [
    tally("new-tea", "tea", 5, 300, {
      tab_id: "tab",
      kind: "entry",
      by: "me",
      seq: 1,
      status: "pending",
      local_pending: true,
    }),
  ];
  const beforeSharedSave = entryReads.length;
  tabListeners.forEach((fn) => fn({ relationshipId: "relationship", origin: "local" }));
  void (require("../recent-entry") as typeof import("../recent-entry")).noteSavedEntry(
    params.id, "new-tea", { accountId, vaultId },
  );
  await flush();
  refocus();
  await flush();
  assert.equal(entryReads.length, beforeSharedSave + 1, "one read for a shared save and its local event");
  assert.equal(dueOffer(), undefined);
  review("pending");
  await flush();
  assert.ok(dueOffer(), "the first synced shared tally offers a due date");
  assert.deepEqual(
    [dueOffer()!.props.text, dueOffer()!.props.action],
    ["sharedDue.offer", "sharedDue.chooseDate"],
  );
  assert.ok(
    nodes(searchFooter()).includes(dueOffer()!),
    "it stands in the dock, where no tally moves because of it",
  );
  dueOffer()!.props.onAction();
  await flush();
  assert.deepEqual(routes.at(-1), {
    pathname: "/person/[id]/reminders",
    params: { id: "person", vaultId: "vault", dueTabId: "tab", dueEntryId: "new-tea" },
  });
  review("accepted");
  await flush();
  assert.equal(dueOffer(), undefined);
  assert.ok(
    find("SharedDueSetupNudge"),
    "the shared tally can prompt either person to enable alerts",
  );

  blur();
  await flush();
  justSaved = "new-chapter";
  const settledRows = entries;
  entries = [
    tally("new-chapter", "first debt after clearing", 10, 200, {
      tab_id: "tab",
      kind: "entry",
      by: "me",
      seq: 3,
      status: "pending",
    }),
    ...settledRows,
  ];
  refocus();
  await flush();
  assert.equal(dueOffer(), undefined, "do not offer while the clearing is still missing locally");
  markers = [{ id: "cleared", through_seq: 2, settled_at_ms: 400, actor_name: "Owner" }];
  await ledgerRefresh();
  await flush();
  assert.ok(dueOffer(), "the first tally after clearing gets an offer when the clearing syncs");
  dueOffer()!.props.onAction();
  await flush();
  assert.equal(routes.at(-1).params.dueEntryId, "new-chapter");

  // Audit #1: right after a tally is saved, the page offers the WhatsApp ping.
  fixture();
  await flush();
  const nudgeSend = () => nodes(searchFooter()).find((n) => n.props.testID === "customer-ping-nudge");
  assert.equal(nudgeSend(), undefined, "no nudge on a plain visit");
  blur();
  await flush();
  justSaved = "new-rice";
  refocus();
  await flush();
  assert.equal(nudgeSend()?.props.action, "person.ping.nudgeSend", "a new tally offers the WhatsApp ping");
  nudgeSend()!.props.onAction();
  await flush();
  assert.equal(nudgeSend(), undefined, "the nudge goes once used");
  assert.equal(shares.length, 1, "Send starts the WhatsApp ping");
  shares[0].resolve(true);
  await flush();

  fixture();
  preference = "ask";
  pageClock = () => 1_000_000 + now;
  await flush();
  sendBill();
  await flush();
  const picker = find("OptionSheet")!;
  assert.equal(picker.props.visible, true);
  picker.props.onSelect("fa");
  picker.props.onSelect("en");
  await flush();
  assert.equal(shares.length, 1, "one language selection per opening, prepared at once");
  assert.equal(shares[0].args[3], "fa", "the first language choice wins");
  const reads = preferenceReads;
  sendBill();
  await flush();
  assert.equal(preferenceReads, reads, "the running reminder reserves the ping guard");
  assert.equal(shares.length, 1);
  // The editor is a sheet of its own. It never opens over the one that is leaving.
  const editor = () => find("WhatsAppMessageEditor");
  const written = shares[0].args[6].editMessage("Your balance");
  await flush();
  assert.equal(timers.size, 1);
  assert.equal(editor(), undefined, "the editor waits for the native language sheet to close");
  advance(219);
  await flush();
  assert.equal(editor(), undefined);
  advance(1);
  await flush();
  assert.equal(editor()?.props.initialMessage, "Your balance");
  editor()!.props.onCancel();
  assert.equal(await written, null);
  shares[0].resolve(false);
  await flush();
  picker.props.onSelect("en");
  await flush();
  assert.equal(shares.length, 1, "an old picker callback cannot queue another reminder");
  fixture();
  preference = "ask";
  await flush();
  sendBill();
  await flush();
  find("OptionSheet")!.props.onSelect("fa");
  await flush();
  const left = shares[0].args[6].editMessage("Your balance");
  await flush();
  unmount();
  assert.equal(shares[0].args[5].aborted, true, "leaving the person screen stops its reminder");
  advance(220);
  assert.equal(await left, null, "and never opens its editor");
  fixture();
  preference = "ask";
  await flush();
  sendBill();
  await flush();
  find("OptionSheet")!.props.onSelect("fa");
  await flush();
  const switched = shares[0].args[6].editMessage("Your balance");
  await flush();
  selectedCurrency = "USD";
  dirty = true;
  await flush();
  assert.equal(shares[0].args[5].aborted, true, "switching ledger currency stops the reminder");
  advance(220);
  await flush();
  assert.equal(await switched, null);
  assert.equal(editor(), undefined, "an AFN reminder cannot launch after switching to USD");
  pageClock = null;
  console.log(
    "PASS: real-screen language picker choice is single-use, deferred, guarded against duplicate taps and cancelled on unmount/currency change",
  );

  fixture();
  preference = "ask";
  await flush();
  sendBill();
  await flush();
  const departingPicker = find("OptionSheet")!;
  blur();
  await flush();
  assert.equal(find("OptionSheet")!.props.visible, false, "blur closes the language picker");
  departingPicker.props.onSelect("fa");
  await flush();
  assert.equal(timers.size, 0, "a departing picker's callback cannot queue a new reminder");
  assert.equal(shares.length, 0);

  fixture();
  await flush();
  sendBill();
  await flush();
  const oldPing = shares[0];
  assert.equal(oldPing.args[5].aborted, false);
  blur();
  await flush();
  assert.equal(oldPing.args[5].aborted, true, "leaving focus aborts the in-flight reminder");
  assert.equal(pingButton().props.accessibilityLabel, "person.ping.button");
  refocus();
  await flush();
  sendBill();
  await flush();
  assert.equal(shares.length, 2, "returning to the screen permits a new reminder");
  const newPing = shares[1];
  assert.equal(newPing.args[5].aborted, false);
  oldPing.args[4]("opening");
  oldPing.resolve(false);
  await flush();
  assert.equal(toasts.length, 0, "an aborted reminder cannot show a late error toast");
  assert.equal(pingButton().props.accessibilityLabel, "person.ping.preparing");
  assert.equal(pingButton().props.accessibilityState.busy, true);
  sendBill();
  await flush();
  assert.equal(shares.length, 2, "old completion must not unlock the new reminder's guard");
  newPing.resolve(true);
  await flush();
  assert.equal(pingButton().props.accessibilityLabel, "person.ping.button");

  fixture();
  await flush();
  sendBill();
  await flush();
  const leavingPing = shares[0];
  unmount();
  assert.equal(leavingPing.args[5].aborted, true, "unmount aborts the snapshot preparation");
  leavingPing.args[4]("opening");
  leavingPing.resolve(false);
  for (let i = 0; i < 4; i++) await Promise.resolve();
  assert.equal(
    slots.length,
    0,
    "late stage/completion callbacks do not update an unmounted screen",
  );
  assert.equal(toasts.length, 0);
  console.log(
    "PASS: blur/unmount abort reminders; late stages, failures and completion cannot overwrite a newer reminder or notify a departed screen",
  );

  fixture(true);
  markers = [];
  boundaries = [];
  settlement = { count: 0, lastSettledAtMs: null };
  const shared = (
    id: string,
    amount: number,
    role: "a" | "b",
    direction: "a_to_b" | "b_to_a",
    overrides: any = {},
  ) =>
    tally(
      id,
      id,
      amount,
      300,
      { seq: 1, status: "accepted", kind: "entry", by: "them", voided: false, ...overrides },
      entryTypeFor(role, direction),
    );
  link = { ...link, tab_id: "relinked", role: "b", rev: 2, linked_at: 200 };
  entries = [
    shared("current-opening", 500, "b", "b_to_a", { kind: "opening", tab_id: "relinked" }),
    shared("current-received", 7, "b", "a_to_b", { seq: 2, tab_id: "relinked" }),
  ];
  preLink = [tally("local-before-first-link", "old local", 10, 1)];
  priorPeriods = [
    {
      link: { tab_id: "closed-a", role: "a", last_synced_at: 1 },
      entries: [
        shared("a-gave", 2, "a", "a_to_b"),
        shared("a-received", 3, "a", "b_to_a"),
        shared("old-opening", 100, "a", "a_to_b", { kind: "opening" }),
        shared("old-rejected", 800, "a", "a_to_b", { status: "disputed" }),
      ],
    },
    {
      link: { tab_id: "closed-b", role: "b", last_synced_at: 1 },
      entries: [
        shared("b-received", 4, "b", "a_to_b"),
        shared("b-gave", 5, "b", "b_to_a"),
        shared("old-voided", 300, "b", "b_to_a", { voided: true }),
      ],
    },
  ];
  person.balance = 493;
  await flush();
  assert.deepEqual(
    find("TallyFlowSummary")?.props.summary,
    { gave: { count: 0, amount: 500 }, received: { count: 1, amount: 7 }, carryover: 500 },
    "unmatched history stays out of the relinked card while the opening still explains its balance",
  );
  assert.deepEqual(
    rowIds(),
    ["current-received", "current-opening"],
    "earlier periods are summary-only, never injected into current money/list",
  );
  assert.ok(words(tree).includes("amount:493"), "flow history cannot change the hero balance");
  assert.equal(pingButton(), undefined, "A relinked shared account also hides the bill button");
  link = { ...link, closed_at: 1000 };
  const olderCache = {
    link: { tab_id: "older-unrestored", last_synced_at: null as number | null },
    entries: [],
  };
  priorPeriods.push(olderCache);
  tabListeners.forEach((fn) => fn({ relationshipId: "relationship", origin: "pull" }));
  await flush();
  sendBill();
  await flush();
  assert.equal(
    shares.length,
    0,
    "A synced current ledger cannot publish a bill while an earlier empty cache is unknown",
  );
  assert.equal(toasts.at(-1)?.[0], "tab.notDownloaded");
  assert.ok(
    words(tree).includes("amount:493"),
    "Missing historical cache does not hide the known current balance",
  );
  olderCache.link.last_synced_at = 1;
  tabListeners.forEach((fn) => fn({ relationshipId: "relationship", origin: "pull" }));
  await flush();
  sendBill();
  await flush();
  assert.equal(shares.length, 1);
  assert.equal(
    shares[0].args[2][0].balance,
    493,
    "The bill preserves the confirmed current balance",
  );
  assert.deepEqual(
    shares[0].args[2][0].entries.map((entry: any) => entry.id),
    ["current-opening", "current-received"],
  );
  assert.deepEqual(
    shares[0].args[2][0].history.map((group: any) => [
      group.kind,
      group.entries.map((entry: any) => entry.id),
    ]),
    [
      ["pre_link", ["local-before-first-link"]],
      ["closed_shared", ["a-gave", "a-received", "old-opening", "old-rejected"]],
      ["closed_shared", ["b-received", "b-gave", "old-voided"]],
      ["closed_shared", []],
    ],
    "The sharing layer receives every historical book separately, with original review evidence for its confirmed-only filter",
  );
  assert.ok(
    shares[0].args[2][0].history.slice(1).every((group: any) => Array.isArray(group.settlements)),
    "Each earlier shared book loads its own clearance markers",
  );
  shares[0].resolve(true);
  await flush();
  let release!: (value: any[]) => void;
  historyReadGate = new Promise((resolve) => {
    release = resolve;
  });
  tabListeners.forEach((fn) => fn({ relationshipId: "relationship", origin: "pull" }));
  await flush();
  historyReadGate = null;
  priorPeriods = [];
  tabListeners.forEach((fn) => fn({ relationshipId: "relationship", origin: "pull" }));
  await flush();
  assert.deepEqual(find("TallyFlowSummary")?.props.summary, {
    gave: { count: 0, amount: 500 },
    received: { count: 1, amount: 7 },
    carryover: 500,
  });
  release([
    {
      link: { ...link, tab_id: "stale", linked_at: 100, last_synced_at: 1 },
      entries: [shared("stale-gave", 490, "a", "a_to_b", { tab_id: "stale" })],
    },
  ]);
  await flush();
  assert.deepEqual(
    find("TallyFlowSummary")?.props.summary,
    { gave: { count: 0, amount: 500 }, received: { count: 1, amount: 7 }, carryover: 500 },
    "older deferred history cannot overwrite a newer load",
  );
  accountId = "another-account";
  dirty = true;
  await flush();
  assert.deepEqual(
    find("TallyFlowSummary")?.props.summary,
    undefined,
    "account switch immediately gates old summary",
  );
  accountId = "account";
  vaultId = "another-vault";
  dirty = true;
  await flush();
  assert.deepEqual(
    find("TallyFlowSummary")?.props.summary,
    undefined,
    "kaata switch immediately gates old summary",
  );
  console.log(
    "PASS: closed/relinked flow history explains the opening once and resists stale/account/kaata paints",
  );

  fixture(true);
  link = { ...link, role: "b", linked_at: 100 };
  preLink = [];
  entries = [
    shared("received-opening", 120.25, "b", "a_to_b", {
      kind: "opening",
      status: "recorded",
      tab_id: "tab",
    }),
    shared("pending-gave", 200, "b", "b_to_a", { status: "pending", seq: 2, tab_id: "tab" }),
  ];
  person.balance = -120.25;
  await flush();
  assert.ok(words(tree).includes("amount:120.25"));
  assert.deepEqual(
    find("TallyFlowSummary")?.props.summary,
    { gave: { count: 0, amount: 0 }, received: { count: 0, amount: 120.25 }, carryover: -120.25 },
    "a recipient's opening balance appears on the received side without a new handover count",
  );
  person.tab_unsynced = 1;
  tabListeners.forEach((fn) => fn({ relationshipId: "relationship", origin: "pull" }));
  await flush();
  assert.deepEqual(
    find("TallyFlowSummary")?.props.summary,
    { gave: { count: 0, amount: 0 }, received: { count: 0, amount: 0 } },
    "an unsynced balance shows no derived carry",
  );

  fixture(true);
  link = { ...link, role: "a", linked_at: 200 };
  tabLinksById.set("previous", { ...link, tab_id: "previous", linked_at: 100, closed_at: 110 });
  entries = [
    shared("pending-relink", 520, "a", "a_to_b", {
      kind: "opening",
      status: "pending",
      tab_id: "tab",
    }),
    shared("acknowledged-opening", 500, "a", "a_to_b", { kind: "opening", tab_id: "previous" }),
  ];
  preLink = [
    tally("original-private-gave", "original source", 520, 20),
    tally("original-private-received", "original repayment", 20, 30, undefined, "payment"),
    { ...tally("backdated-private", "later private tally", 20, 10), recorded_at_ms: 150 },
  ];
  person.balance = 500;
  await flush();
  assert.deepEqual(
    find("TallyFlowSummary")?.props.summary,
    { gave: { count: 1, amount: 520 }, received: { count: 1, amount: 20 } },
    "the matching earlier give and receipt explain the current opening at its original cutover",
  );
  console.log("PASS: opening-only and pending relink cards reconcile their known balance");
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
