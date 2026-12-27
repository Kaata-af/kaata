import assert from "node:assert/strict";
import type { RecurringDraft } from "../../components/RecurringEditor";
import { editCopy } from "../edit-copy";
import type { LocaleCode } from "../i18n";
import { recurringCopy } from "../recurring-copy";
import {
  nextRecurringDate,
  parseRecurringSchedule,
  type RecurringSchedule,
} from "../recurring-schedule";
import type {
  EditableRecurringPlan,
  RecurringPlanChangeReason,
  RecurringPlanEdit,
  RecurringPlanRef,
  RecurringPostResult,
} from "../recurring-store";
import { transactionCopy } from "../transaction-copy";
import { editWords, plain } from "./edit-words-fixture";
import { compileUI, flattenStyle, jsx, nodes, settleUI, uiHooks, type UINode } from "./ui-fixture";

const c = recurringCopy.en;
const common = {
  "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
  "../lib/direction": {
    bidiIsolate: (text: string) => text,
    ltrIsolate: (text: string) => text,
    rowDir: () => ({ flexDirection: "row" }),
    textDir: () => ({ textAlign: "left" }),
    useIsRTL: () => false,
  },
  "../lib/i18n": { getLocale: () => "en", t: (key: string) => key },
  "../lib/colors": require("../colors"),
  "../lib/jalali": require("../jalali"),
  "../lib/recurring-copy": { recurringCopy },
  "../lib/recurring-schedule": require("../recurring-schedule"),
  "../lib/tokens": { radius: {}, space: {}, TOUCH_MIN: 44, typography: {} },
};

function textVisible(tree: UINode, text: string) {
  return nodes(tree).some((node) =>
    [node.props.children]
      .flat(Infinity)
      .some((part) => typeof part === "string" && part.includes(text)),
  );
}

function checkEditor() {
  const hooks = uiHooks();
  let value: RecurringDraft | null = null;
  let defaultStartDate = "2026-06-30";
  const today = new Date(2026, 5, 28, 12);
  const yesterday = new Date(2026, 5, 27, 12);
  const { RecurringEditor, scheduleFromRecurringDraft, recurringDraftProblem } = compileUI(
    "../../components/RecurringEditor",
    {
      ...common,
      react: hooks.react,
      "../lib/recurring-schedule": {
        ...common["../lib/recurring-schedule"],
        localRecurringDate: (date = today) =>
          common["../lib/recurring-schedule"].localRecurringDate(date),
      },
      "react-native": {
        Platform: { OS: "android" },
        Pressable: "Pressable",
        StyleSheet: { create: (rules: unknown) => rules, hairlineWidth: 1 },
        Switch: "Switch",
        Text: "Text",
        View: "View",
      },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "../lib/digits": require("../digits"),
      "./CalendarDayPicker": { CalendarDayPicker: "Calendar" },
      "./FormField": { FormField: "FormField", LTR_INPUT: {} },
      "./OptionSheet": { OptionSheet: "OptionSheet" },
    },
  );
  const onTyping = () => {};
  const render = () =>
    hooks.render(() =>
      RecurringEditor({
        value,
        defaultStartDate,
        onChange: (next: RecurringDraft | null) => {
          value = next;
        },
        onTyping,
      }),
    );
  const find = (type: string, key: string, expected: unknown) =>
    nodes(hooks.tree)
      .flatMap((node) =>
        typeof node.type === "function" && node.type.name === "SelectField"
          ? nodes(node.type(node.props))
          : [node],
      )
      .find((node) => node.type === type && node.props[key] === expected);
  render();
  const toggler = () => find("Switch", "testID", "recurring-repeat")!;
  assert.equal(toggler().props.value, false);
  assert.equal(find("OptionSheet", "title", c.frequency), undefined);
  toggler().props.onValueChange(true);
  render();
  assert.equal(toggler().props.value, true);
  assert.ok(textVisible(hooks.tree, c.reviewOnly));
  assert.equal(find("OptionSheet", "title", c.frequency)?.props.selected, "monthly");
  assert.equal(find("OptionSheet", "title", c.notification)?.props.selected, "off");
  const interval = () => find("FormField", "label", c.intervalMonthly)!.props;
  assert.equal(interval().calculatorPrecision, 0);
  interval().onChangeText("-3");
  render();
  assert.equal(recurringDraftProblem(value), "invalidInterval");
  interval().onChangeText("۳");
  render();
  assert.deepEqual(scheduleFromRecurringDraft(value, 29_500), {
    mode: "repeat",
    amountMinor: 29_500,
    startDate: "2026-06-30",
    pattern: { frequency: "monthly", interval: 3, monthEnd: false },
  });
  find("Pressable", "accessibilityLabel", c.notification)!.props.onPress();
  render();
  assert.equal(find("OptionSheet", "title", c.notification)?.props.visible, true);
  find("OptionSheet", "title", c.notification)!.props.onSelect("day-before");
  render();
  assert.equal(find("OptionSheet", "title", c.notification)?.props.selected, "day-before");
  find("Pressable", "accessibilityLabel", c.frequency)!.props.onPress();
  render();
  find("OptionSheet", "title", c.frequency)!.props.onSelect("custom");
  render();
  assert.equal(recurringDraftProblem(value), "customDatesRequired");
  assert.equal(scheduleFromRecurringDraft(value, 29_500), null);
  find("Pressable", "accessibilityLabel", c.addDate)!.props.onPress();
  render();
  const calendar = find("Calendar", "calendar", "gregorian")!;
  assert.equal(calendar.props.minimum, today.getTime());
  assert.equal(calendar.props.onTyping, onTyping, "Save hears about a half typed date");
  calendar.props.onChange(yesterday.getTime());
  render();
  assert.equal(recurringDraftProblem(value), "customDatesRequired");
  calendar.props.onChange(new Date(2026, 7, 15, 12).getTime());
  render();
  assert.deepEqual(scheduleFromRecurringDraft(value, 29_500), {
    mode: "repeat",
    amountMinor: 29_500,
    startDate: "2026-08-15",
    pattern: { frequency: "custom", dates: ["2026-08-15"] },
  });
  toggler().props.onValueChange(false);
  render();
  assert.equal(value, null);
  assert.equal(find("OptionSheet", "title", c.notification), undefined);

  defaultStartDate = "2026-06-27";
  render();
  toggler().props.onValueChange(true);
  render();
  assert.equal(scheduleFromRecurringDraft(value, 29_500)?.startDate, "2026-06-28");
  find("Pressable", "accessibilityLabel", c.firstDue)!.props.onPress();
  render();
  const firstDuePicker = find("Calendar", "calendar", "gregorian")!;
  firstDuePicker.props.onChange(yesterday.getTime());
  render();
  assert.equal(scheduleFromRecurringDraft(value, 29_500)?.startDate, "2026-06-28");
  firstDuePicker.props.onChange(today.getTime());
  render();
  assert.equal(find("Calendar", "calendar", "gregorian"), undefined);
  hooks.unmount();
}

const editorNative = {
  Platform: { OS: "android" },
  Pressable: "Pressable",
  StyleSheet: { create: (rules: unknown) => rules, hairlineWidth: 1 },
  Switch: "Switch",
  Text: "Text",
  View: "View",
};
function editorModule(hooks: ReturnType<typeof uiHooks>, locale: LocaleCode = "en") {
  return compileUI("../../components/RecurringEditor", {
    ...common,
    react: hooks.react,
    "../lib/i18n": { getLocale: () => locale, t: (key: string) => key },
    "react-native": editorNative,
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "../lib/digits": require("../digits"),
    "./CalendarDayPicker": { CalendarDayPicker: "Calendar" },
    "./FormField": { FormField: "FormField", LTR_INPUT: {} },
    "./OptionSheet": { OptionSheet: "OptionSheet" },
  }) as typeof import("../../components/RecurringEditor");
}

/** Repeat of an income or expense stands behind "Show more". Once it is on, one
 * line with its next date stays in sight. */
function checkBehindMore() {
  const hooks = uiHooks();
  const { RecurringEditor, formatRecurringDate } = editorModule(hooks);
  let value: RecurringDraft | null = null;
  const render = () =>
    hooks.render(() =>
      RecurringEditor({
        value,
        defaultStartDate: "2999-01-31",
        onChange: (next) => {
          value = next;
        },
        behindMore: true,
      }),
    );
  const line = () => nodes(hooks.tree).find((node) => node.props.testID === "recurring-more")!;
  const toggle = () => nodes(hooks.tree).find((node) => node.type === "Switch");
  render();
  assert.equal(line().props.accessibilityState.expanded, false);
  assert.ok(textVisible(hooks.tree, "entry.more.show"));
  assert.equal(toggle(), undefined);
  assert.equal(textVisible(hooks.tree, c.repeat), false, "Off and closed, it is only the one line");
  line().props.onPress();
  render();
  assert.equal(line().props.accessibilityState.expanded, true);
  assert.ok(textVisible(hooks.tree, "entry.more.hide"));
  toggle()!.props.onValueChange(true);
  render();
  assert.equal(value!.startDate, "2999-01-31");
  line().props.onPress();
  render();
  assert.equal(toggle(), undefined);
  assert.ok(
    textVisible(
      hooks.tree,
      `${c.repeat} · ${c.monthly} · ${c.nextDue} ${formatRecurringDate("2999-01-31")}`,
    ),
    "What repeats stays in sight with its next date",
  );
  hooks.unmount();
}

/** What the form shows for a plan that exists, and what it saves from there. */
function checkPlanDates() {
  const { recurringDraftFromPlan, scheduleFromRecurringEdit, dayAfterRecurring } =
    editorModule(uiHooks());
  const monthly = (startDate: string, more: object = {}): RecurringSchedule => ({
    mode: "repeat",
    amountMinor: 100,
    startDate,
    pattern: { frequency: "monthly", interval: 1, ...more },
  });
  const saved = (schedule: RecurringSchedule, dueDate: string | null, today: string) => ({
    schedule: parseRecurringSchedule(schedule)!,
    notification: "due" as const,
    dueDate,
    today,
  });
  assert.equal(dayAfterRecurring("2028-02-28"), "2028-02-29");
  assert.equal(dayAfterRecurring("2026-12-31"), "2027-01-01");

  // The 31st, seen in February, is still the 31st.
  const rent = saved(monthly("2026-01-31"), "2026-02-28", "2026-02-10");
  const draft = recurringDraftFromPlan(rent);
  assert.deepEqual(draft, {
    frequency: "monthly",
    startDate: "2026-02-28",
    customDates: [],
    interval: "1",
    monthEnd: false,
    notification: "due",
  });
  const kept = scheduleFromRecurringEdit(rent, draft, 555)!;
  assert.equal(kept.nextDate, "2026-02-28");
  assert.equal(kept.schedule.startDate, "2026-01-31");
  assert.equal(kept.schedule.amountMinor, 555);
  assert.equal(nextRecurringDate(kept.schedule, "2026-03-01"), "2026-03-31");
  // Another day is another day, from then on.
  const other = scheduleFromRecurringEdit(rent, { ...draft, startDate: "2026-03-05" }, 100)!;
  assert.deepEqual([other.nextDate, other.schedule.startDate], ["2026-03-05", "2026-03-05"]);
  // The last day of each month, switched on, counts from the chosen date.
  const end = scheduleFromRecurringEdit(rent, { ...draft, monthEnd: true }, 100)!;
  assert.equal(nextRecurringDate(end.schedule, "2026-04-01"), "2026-04-30");

  // Paused and overdue: the date that passed moves to the next one after today.
  const late = saved(monthly("2026-01-31"), "2026-03-31", "2026-05-02");
  assert.equal(recurringDraftFromPlan(late).startDate, "2026-05-31");
  assert.equal(
    scheduleFromRecurringEdit(late, recurringDraftFromPlan(late), 100)!.schedule.startDate,
    "2026-01-31",
  );
  // Due today: the earliest day that can be saved is tomorrow.
  const daily = saved(
    { mode: "repeat", amountMinor: 1, startDate: "2026-05-01", pattern: { frequency: "daily" } },
    "2026-05-02",
    "2026-05-02",
  );
  assert.equal(recurringDraftFromPlan(daily).startDate, "2026-05-03");

  // Every two weeks keeps its rhythm.
  const weekly = saved(
    {
      mode: "repeat",
      amountMinor: 1,
      startDate: "2026-05-01",
      pattern: { frequency: "weekly", interval: 2 },
    },
    "2026-05-15",
    "2026-05-03",
  );
  const fortnight = scheduleFromRecurringEdit(weekly, recurringDraftFromPlan(weekly), 1)!;
  assert.equal(recurringDraftFromPlan(weekly).interval, "2");
  assert.equal(nextRecurringDate(fortnight.schedule, "2026-05-16"), "2026-05-29");

  const dates = saved(
    {
      mode: "repeat",
      amountMinor: 1,
      startDate: "2026-04-01",
      pattern: { frequency: "custom", dates: ["2026-04-01", "2026-05-02", "2026-06-07"] },
    },
    "2026-05-02",
    "2026-05-02",
  );
  assert.deepEqual(recurringDraftFromPlan(dates).customDates, ["2026-06-07"]);
  assert.equal(
    scheduleFromRecurringEdit(dates, recurringDraftFromPlan(dates), 1)!.nextDate,
    "2026-06-07",
  );
  const finished = recurringDraftFromPlan({ ...dates, dueDate: null, today: "2026-07-01" });
  assert.deepEqual([finished.customDates, finished.startDate], [[], "2026-07-02"]);
  assert.equal(scheduleFromRecurringEdit(dates, finished, 1), null, "It needs a new date first");

  // Rent counted by the day keeps its day of the month too.
  const accrual = saved(
    { mode: "daily-accrual", amountMinor: 9_000, startDate: "2026-01-31" },
    "2026-02-28",
    "2026-02-10",
  );
  assert.equal(recurringDraftFromPlan(accrual).frequency, "daily-accrual");
  assert.equal(
    scheduleFromRecurringEdit(accrual, recurringDraftFromPlan(accrual), 9_500)!.schedule.startDate,
    "2026-01-31",
  );
}

/** The same editor in the form of a plan that exists. */
function checkEditing() {
  const hooks = uiHooks();
  const { RecurringEditor } = editorModule(hooks);
  let value: RecurringDraft | null = {
    frequency: "monthly",
    startDate: "2026-07-30",
    customDates: [],
    interval: "1",
    monthEnd: false,
    notification: "off",
  };
  const render = () =>
    hooks.render(() =>
      RecurringEditor({
        value,
        defaultStartDate: "2026-07-30",
        onChange: (next) => {
          value = next;
        },
        editing: { minimum: "2026-07-01", was: "Before: 30 Jun 2026" },
        onTyping: () => {},
      }),
    );
  const field = () =>
    nodes(hooks.tree).find(
      (node) => typeof node.type === "function" && node.props.label === c.nextDate,
    )!;
  render();
  assert.equal(
    nodes(hooks.tree).some((node) => node.props.testID === "recurring-repeat"),
    false,
    "It can't be switched off here",
  );
  assert.equal(textVisible(hooks.tree, c.reviewOnly), false);
  assert.equal(field().props.note, "Before: 30 Jun 2026");
  field().props.onPress();
  render();
  const calendar = nodes(hooks.tree).find((node) => node.type === "Calendar")!;
  assert.equal(calendar.props.minimum, new Date(2026, 6, 1, 12).getTime());
  calendar.props.onChange(new Date(2026, 5, 30, 12).getTime());
  assert.equal(value!.startDate, "2026-07-30", "Today would be due at once");
  calendar.props.onChange(new Date(2026, 6, 1, 12).getTime());
  assert.equal(value!.startDate, "2026-07-01");
  hooks.unmount();
}

const rent: EditableRecurringPlan = {
  id: "rent-plan",
  vaultId: "kaata",
  timezone: "Asia/Kabul",
  kind: "transaction",
  template: {
    kind: "transaction",
    direction: "expense",
    currency: "AFN",
    category: "Rent",
    note: "Shop",
  },
  name: "Rent",
  currency: "AFN",
  paused: false,
  posting: false,
  notification: "off",
  dueDate: "2026-06-30",
  today: "2026-06-30",
  schedule: { mode: "daily-accrual", amountMinor: 29_500, startDate: "2026-06-30" },
  ref: { vaultId: "kaata", id: "rent-plan", revision: 3 },
};
const karim: EditableRecurringPlan = {
  ...rent,
  id: "karim-plan",
  kind: "tally",
  template: { kind: "tally", personId: "karim", direction: "debt", currency: "AFN", note: "Milk" },
  name: "Karim",
  dueDate: "2026-07-30",
  schedule: {
    mode: "repeat",
    amountMinor: 500_000,
    startDate: "2026-01-30",
    pattern: { frequency: "monthly", interval: 1 },
  },
  ref: { vaultId: "kaata", id: "karim-plan", revision: 1 },
};

type Store = Partial<typeof import("../recurring-store")>;
const page = (locale: LocaleCode) => ({
  ...common,
  "../lib/i18n": { getLocale: () => locale, t: (key: string) => key },
  "../lib/direction": {
    ...common["../lib/direction"],
    rowDir: (rtl: boolean) => ({ flexDirection: rtl ? "row-reverse" : "row" }),
    useIsRTL: () => locale !== "en",
  },
  "../lib/edit-text": editWords(locale),
  "../lib/tokens": { icon: {}, radius: {}, space: {}, TOUCH_MIN: 44, typography: {} },
  "../lib/transaction-copy": { transactionCopy },
  "@expo/vector-icons": { Ionicons: "Ionicons" },
});

/** The real words and buttons of the shared bar, without drawing it. */
function barModule(locale: LocaleCode) {
  const real = compileUI("../../components/RecordActions", {
    ...page(locale),
    react: {},
    "react-native": { StyleSheet: { create: (rules: unknown) => rules } },
    "../lib/record-view": require("../record-view"),
  });
  return { ...real, RecordActions: "RecordActions" };
}

function formModule(
  hooks: ReturnType<typeof uiHooks>,
  locale: LocaleCode,
  store: Store,
  more: Record<string, unknown> = {},
) {
  const { formatRecurringDate, ...editor } = editorModule(uiHooks(), locale);
  const draft = compileUI("../../components/useDraftDismissal", {
    react: hooks.react,
    "react/jsx-runtime": common["react/jsx-runtime"],
    "react-native": { Keyboard: { dismiss() {} } },
    "../lib/i18n": { getLocale: () => locale, t: (key: string) => key },
    "../lib/transaction-copy": { transactionCopy },
    "./ConfirmDialog": { ConfirmDialog: "LeaveDialog" },
  });
  return compileUI("../../components/RecurringPlanForm", {
    "./useFieldProblem": compileUI("../../components/useFieldProblem", { react: hooks.react }),
    ...page(locale),
    react: hooks.react,
    "react-native": {
      Keyboard: { dismiss() {} },
      Platform: { OS: "android" },
      Pressable: "Pressable",
      StyleSheet: { create: (rules: unknown) => rules, hairlineWidth: 1 },
      Text: "Text",
      View: "View",
    },
    "../lib/currency": {
      getCurrencyLabel: (code: string) => code,
      hasCurrencyChoice: (value: string, options: string[]) =>
        options.some((code) => code !== value),
    },
    "../lib/customer-picker-search": {
      customerPickerMatches: (search: string, people: { name: string }[]) =>
        people.filter((item) => item.name.toLowerCase().includes(search.toLowerCase())),
    },
    "../lib/customer-reference": { customerReference: (item: { id: string }) => "#" + item.id },
    "../lib/db": { listAllPeopleForSearch: async () => [] },
    "../lib/format": { formatAmount: String },
    "../lib/money": require("../money"),
    "../lib/person-currency": { getPersonEnabledCurrencies: async () => ["AFN", "USD"] },
    "../lib/receipt-method": require("../receipt-method"),
    "../lib/recurring-store": store,
    "../lib/transfer-copy": require("../transfer-copy"),
    "./Button": { Button: "Button" },
    "./CurrencySelector": { CurrencySelector: "Currency" },
    "./FormField": { FormField: "Field", LTR_INPUT: {} },
    "./PageSheet": {
      SheetFlatList: "List",
      SheetKeyboardAvoidingView: "Avoid",
      SheetScrollView: "Scroll",
    },
    "./ProtectedModal": { ProtectedModal: "Modal" },
    "./RecordActions": barModule(locale),
    "./RecordQuestion": { RecordQuestion: "Question" },
    "./RecurringEditor": { ...editor, formatRecurringDate, RecurringEditor: "Repeat" },
    "./SettingsScreen": { ScreenHeader: "Header" },
    "./SheetBackdrop": { useSheetMotionPreference: () => true },
    "./SheetSurface": { SheetSurface: "Sheet" },
    "./useDraftDismissal": draft,
    ...more,
  }) as typeof import("../../components/RecurringPlanForm");
}

/** The same tree with these components drawn. Their hooks come after the page's. */
function drawn(node: any, names: readonly string[]): any {
  if (Array.isArray(node)) return node.map((child) => drawn(child, names));
  if (!node || typeof node !== "object") return node;
  if (typeof node.type === "function" && names.includes(node.type.name))
    return drawn(node.type(node.props), names);
  return { ...node, props: { ...node.props, children: drawn(node.props?.children, names) } };
}

function screen(locale: LocaleCode = "en", start: EditableRecurringPlan[] = [rent]) {
  const hooks = uiHooks();
  const state = {
    account: "account-a",
    vault: "kaata",
    locked: false,
    visit: 0,
    plans: start,
    listFails: false,
    result: "pending" as RecurringPostResult | Error,
    deleteReason: null as RecurringPlanChangeReason | null,
  };
  const posts: Array<[string, string]> = [];
  const pauses: Array<[string, boolean]> = [];
  const deletes: RecurringPlanRef[] = [];
  const toasts: Array<[string, string]> = [];
  const scrolls: number[] = [];
  const identity = new Set<() => void>();
  let ledgerChanged: () => void = () => {};
  const patch = (id: string, update: Partial<EditableRecurringPlan>) => {
    state.plans = state.plans.map((plan) => (plan.id === id ? { ...plan, ...update } : plan));
  };
  const store = {
    listRecurringPlans: async () => {
      if (state.listFails) throw new Error("storage");
      return state.plans;
    },
    onRecurringChanged: () => () => {},
    postRecurringOccurrence: async (id: string, date: string) => {
      posts.push([id, date]);
      if (state.result instanceof Error) throw state.result;
      patch(id, {
        posting: state.result !== "posted",
        dueDate: state.result === "posted" ? "2026-07-30" : date,
      });
      return state.result;
    },
    skipRecurringOccurrence: async (id: string) => patch(id, { dueDate: "2026-07-30" }),
    setRecurringPaused: async (id: string, paused: boolean) => {
      pauses.push([id, paused]);
      patch(id, { paused });
    },
    deleteReviewedRecurringPlan: async ({ref}: EditableRecurringPlan) => {
      deletes.push(ref);
      if (state.deleteReason) return { ok: false as const, reason: state.deleteReason };
      state.plans = state.plans.filter((plan) => plan.id !== ref.id);
      return { ok: true as const, value: undefined };
    },
  };
  const form = formModule(uiHooks(), locale, store);
  const { default: RecurringScreen } = compileUI("../../app/recurring", {
    ...page(locale),
    react: hooks.react,
    "expo-router": {
      Stack: { Screen: "Stack" },
      useFocusEffect: (run: () => void | (() => void)) =>
        hooks.react.useEffect(run, [run, state.visit]),
      useLocalSearchParams: () => ({}),
      useRouter: () => ({ canGoBack: () => true, back() {} }),
    },
    "react-native": {
      AppState: { addEventListener: () => ({ remove() {} }) },
      BackHandler: { addEventListener: () => ({ remove() {} }) },
      Pressable: "Pressable",
      RefreshControl: "RefreshControl",
      ScrollView: "ScrollView",
      Text: "Text",
      View: "View",
      StyleSheet: { create: (rules: unknown) => rules },
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "../components/Button": { Button: "Button" },
    "../components/EmptyState": { EmptyState: "EmptyState" },
    "../components/LoadingIndicator": { LoadingIndicator: "Loading" },
    "../components/PageSheet": { SheetScrollView: "SheetScrollView" },
    "../components/ProtectedModal": { ProtectedModal: "Modal" },
    "../components/RecordActions": barModule(locale),
    "../components/RecordQuestion": { RecordQuestion: "Question" },
    "../components/RecurringEditor": { formatRecurringDate: (day: string) => day },
    "../components/RecurringPlanForm": { ...form, RecurringPlanForm: "PlanForm" },
    "../components/SettingsScreen": { ScreenHeader: "Header" },
    "../components/SheetBackdrop": { useSheetMotionPreference: () => true },
    "../components/SheetSurface": { SheetSurface: "Sheet" },
    "../components/Toast": {
      useToast: () => ({ push: (text: string, kind: string) => toasts.push([text, kind]) }),
    },
    "../lib/app-lock-privacy": {
      getAppLockPrivacy: () => state.locked,
      useAppLockPrivacy: () => state.locked,
    },
    "../lib/currency": { getEnabledCurrencies: async () => ["AFN", "USD"] },
    "../lib/ledger-events": {
      useLedgerRefresh: (_: string, callback: () => void) => {
        ledgerChanged = callback;
      },
    },
    "../lib/db-tx": {
      getAccountIdSync: () => state.account,
      getActiveVaultIdSyncMaybe: () => state.vault,
      isLimitedVault: () => false,
      onAccountIdentityChanged: (callback: () => void) => {
        identity.add(callback);
        return () => identity.delete(callback);
      },
      onLimitedAccessChanged: () => () => {},
    },
    "../lib/recurring-store": store,
  });
  const render = () => hooks.render(() => drawn(RecurringScreen(), ["PlanCard"]));
  const all = (type: string) => nodes(hooks.tree).filter((node) => node.type === type);
  const cards = () =>
    nodes(hooks.tree)
      .filter((node) => nodes(node.props.children)[0]?.props.testID === "plan-head")
      .map((node) => {
        const inside = nodes(node);
        const bar = inside.find((child) => child.type === "RecordActions")?.props;
        return {
          node,
          head: inside.find((child) => child.props.testID === "plan-head")!.props,
          pills: inside
            .filter((child) => child.type === "Button")
            .map((child) => child.props.label),
          press: (label: string) =>
            inside
              .find((child) => child.type === "Button" && child.props.label === label)!
              .props.onPress(),
          bar,
          start: bar?.start?.label ?? null,
          end: bar?.end?.label ?? bar?.end?.word ?? null,
          text: plain(
            inside
              .filter((child) => child.type === "Text")
              .map((child) => [child.props.children].flat(Infinity).join(""))
              .join("\n"),
          ),
          last: [node.props.children].flat(Infinity).filter(Boolean).at(-1),
        };
      });
  return {
    hooks,
    state,
    posts,
    pauses,
    deletes,
    toasts,
    scrolls,
    render,
    all,
    cards,
    patch,
    settle: async () => {
      await settleUI();
      render();
    },
    button: (label: string) => all("Button").find((node) => node.props.label === label),
    question: () => all("Question")[0].props,
    form: () => all("PlanForm")[0]?.props,
    refresh: () => ledgerChanged(),
    identity: () => identity.forEach((notify) => notify()),
  };
}

async function checkReview() {
  const words = editWords("en");
  const f = screen();
  const open = () => f.all("Modal")[0];
  const sheetText = (text: string) => textVisible(open()!, text);
  const accrued = () => /Due so far · (.*)/.exec(f.cards()[0].text)?.[1];
  f.render();
  await f.settle();
  assert.equal(accrued(), "295 AFN", "Unposted rent accrues in full on the due date");
  assert.equal(f.posts.length, 0, "A due item must wait for explicit review and post");
  assert.equal(f.button(c.post), undefined);
  f.button(c.review)!.props.onPress();
  f.render();
  assert.ok(open());
  assert.ok(f.button(c.skip));
  assert.equal(f.posts.length, 0);
  f.button(c.post)!.props.onPress();
  await f.settle();
  assert.deepEqual(f.posts, [[rent.id, rent.dueDate]]);
  assert.ok(sheetText(c.postPending));
  assert.deepEqual(f.toasts, []);
  assert.equal(f.button(c.skip), undefined, "An in-progress posting cannot be skipped");

  for (const [result, message] of [
    ["refused", c.postRefused],
    [new Error("recurring_target_changed"), words.editText("planTarget")],
    [new Error("recurring_unavailable"), c.planUnavailable],
    [new Error("recurring_currency_disabled"), c.currencyDisabled],
    [new Error("anything else"), c.changeFailed],
  ] as const) {
    f.state.result = result;
    f.button(c.retryPost)!.props.onPress();
    await f.settle();
    assert.ok(sheetText(message));
    assert.equal(nodes(open()).at(-1)!.props.accessibilityLiveRegion, "polite");
    assert.deepEqual(f.toasts, [], "Said once, in the sheet");
  }
  f.state.result = "posted";
  f.button(c.retryPost)!.props.onPress();
  await f.settle();
  assert.deepEqual(f.toasts, [[c.posted, "success"]]);
  assert.equal(open(), undefined);
  assert.ok(f.posts.every(([id, date]) => id === rent.id && date === rent.dueDate));
  assert.equal(accrued(), "0 AFN", "Posting on the due date starts a fresh rental cycle");
  f.cards()[0].head.onPress();
  f.render();
  f.button(c.pause)!.props.onPress();
  await f.settle();
  f.button(c.resume)!.props.onPress();
  await f.settle();
  assert.deepEqual(f.pauses, [
    [rent.id, true],
    [rent.id, false],
  ]);
  assert.ok(f.cards()[0].head.accessibilityState.expanded, "It stays open while it changes");

  // A review that is gone meanwhile says so on the page.
  f.patch(rent.id, { dueDate: rent.dueDate });
  f.refresh();
  await f.settle();
  f.button(c.review)!.props.onPress();
  f.render();
  f.button(c.skip)!.props.onPress();
  await f.settle();
  assert.equal(open(), undefined);
  assert.deepEqual(f.toasts.at(-1), [c.skipped, "success"]);

  f.state.plans = [];
  f.refresh();
  await f.settle();
  assert.equal(f.cards().length, 0, "Ledger access changes refresh the available plans");

  f.state.account = "account-b";
  f.identity();
  f.render();
  assert.ok(f.all("EmptyState").some((node) => node.props.title === c.unavailable));
  assert.equal(f.cards().length, 0);
  f.hooks.unmount();
}

/** Every state has its buttons and its words at once, in all three languages. */
async function checkCards() {
  const custom: RecurringSchedule = {
    mode: "repeat",
    amountMinor: 100,
    startDate: "2026-04-01",
    pattern: { frequency: "custom", dates: ["2026-04-01"] },
  };
  for (const locale of ["en", "fa", "ps"] as const) {
    const copy = recurringCopy[locale];
    const words = editCopy[locale];
    // The change to the plan; its pills closed and opened; Edit, Delete and the
    // sentence above them; and the line that says what comes next.
    const states: Array<
      [
        update: Partial<EditableRecurringPlan>,
        closed: string[],
        pills: string[],
        start: string | null,
        end: string | null,
        reason: string | null,
        line: string,
      ]
    > = [
      // Coming up: Pause, Edit and Delete.
      [{}, [], [copy.pause], words.edit, words.delete, null, `${copy.nextDue} · 2026-07-30`],
      [{ paused: true }, [], [copy.resume], words.edit, words.delete, null, copy.paused],
      // Paused and overdue: nothing waits to be recorded, so it can be edited.
      [
        { paused: true, dueDate: "2026-05-30" },
        [],
        [copy.resume],
        words.edit,
        words.delete,
        null,
        `${copy.paused} · 2026-05-30`,
      ],
      // One is due: record or skip it first. Only Delete.
      [
        { dueDate: "2026-06-30" },
        [copy.review],
        [copy.review, copy.pause],
        null,
        words.delete,
        words.planDue,
        `${copy.scheduledFor} · 2026-06-30`,
      ],
      [
        { dueDate: "2026-06-30", posting: true },
        [copy.review],
        [copy.review],
        null,
        null,
        words.planPosting,
        `${copy.scheduledFor} · 2026-06-30`,
      ],
      [{ dueDate: null, schedule: custom }, [], [], words.edit, words.delete, null, copy.finished],
    ];
    for (const [update, closed, pills, start, end, reason, line] of states) {
      const f = screen(locale, [{ ...karim, ...update }]);
      f.render();
      await f.settle();
      let [card] = f.cards();
      assert.equal(card.head.accessibilityState.expanded, false);
      assert.equal(card.head.accessibilityHint, words.a11yOpen);
      assert.deepEqual(card.pills, closed);
      assert.equal(card.bar, undefined, "Closed, it only says what comes next");
      assert.ok(card.text.includes(line), card.text);
      assert.ok(card.text.includes("Karim") && card.text.includes("AFN"));
      const direction = editWords(locale).sideText("gave");
      assert.ok(card.text.includes(`${direction} · `), "Who gave is said");
      card.head.onPress();
      f.render();
      [card] = f.cards();
      assert.equal(card.head.accessibilityState.expanded, true);
      assert.deepEqual(card.pills, pills);
      assert.deepEqual([card.start, card.end], [start, end]);
      assert.equal(reason ? card.text.includes(reason) : false, !!reason);
      assert.deepEqual(
        card.head.accessibilityActions.map((action: { label: string }) => action.label),
        [start, end].filter(Boolean),
        "A screen reader gets the same buttons",
      );
      if (start || end) assert.equal(card.last.type, "RecordActions", "The bar is the last line");
      if (end) assert.equal(card.bar!.end.red, true);
      if (start)
        assert.ok(
          plain(card.bar!.start.accessibilityLabel).includes("Karim"),
          "Edit says what it edits",
        );
      card.head.onPress();
      f.render();
      assert.equal(f.cards()[0].bar, undefined);
      f.hooks.unmount();
    }
  }

  // Headings only when something is due.
  const both = screen("en", [rent, karim]);
  both.render();
  await both.settle();
  const headings = () =>
    both
      .all("Text")
      .filter((node) => node.props.accessibilityRole === "header")
      .map((node) => node.props.children);
  assert.deepEqual(headings(), [c.dueSection, c.plansSection]);
  both.patch(rent.id, { dueDate: "2026-07-30" });
  both.refresh();
  assert.equal(both.all("RefreshControl").length, 0);
  const wheel = () => both.all("ScrollView")[0].props.refreshControl.props;
  both.render();
  assert.equal(wheel().refreshing, false, "A change from elsewhere shows no wheel");
  await both.settle();
  assert.deepEqual(headings(), []);
  wheel().onRefresh();
  both.render();
  assert.equal(wheel().refreshing, true);
  await both.settle();
  assert.equal(wheel().refreshing, false);
  both.state.listFails = true;
  wheel().onRefresh();
  await both.settle();
  assert.deepEqual(both.toasts, [[c.loadFailed, "error"]]);
  assert.equal(both.cards().length, 2, "What was read stays");
  both.hooks.unmount();
}

async function checkDelete() {
  const third = {
    ...karim,
    id: "third-plan",
    name: "Sara",
    ref: { ...karim.ref, id: "third-plan" },
  };
  const f = screen("en", [{ ...rent, dueDate: "2026-07-30" }, karim, third]);
  const words = editCopy.en;
  f.render();
  await f.settle();
  f.cards()[1].head.onPress();
  f.render();
  f.cards()[1].node.props.onLayout({ nativeEvent: { layout: { x: 0, y: 200, height: 214 } } });
  f.cards()[1].bar!.end.onPress();
  f.render();
  assert.deepEqual(f.deletes, [], "It asks first");
  const question = editWords("en").questionText(f.question().question);
  assert.deepEqual(question, {
    title: words.askDeletePlan,
    description: words.planBody,
    confirmLabel: words.delete,
    cancelLabel: words.keep,
    destructive: true,
  });
  f.question().onKeep();
  f.render();
  assert.equal(f.question().question, null);
  assert.deepEqual(f.deletes, []);

  // Refused: said once, and the card stays as it was.
  for (const [reason, text] of [
    ["missing", c.planUnavailable],
    ["forbidden", c.unavailable],
    ["changed", c.changed],
    ["posting", words.planPosting],
    ["unavailable", c.scheduleFailed],
  ] as const) {
    f.state.deleteReason = reason;
    f.cards()[1].bar!.end.onPress();
    f.render();
    f.question().onConfirm(f.question().question);
    await f.settle();
    assert.deepEqual(f.toasts.at(-1), [text, "error"]);
    assert.equal(f.cards()[1].end, words.delete);
  }
  f.state.deleteReason = null;
  f.cards()[1].bar!.end.onPress();
  f.render();
  f.question().onConfirm(f.question().question);
  f.render();
  assert.equal(f.cards()[1].bar!.end.busy, true, "The sign turns while it works");
  await f.settle();
  assert.deepEqual(f.deletes.at(-1), karim.ref);
  const names = () => f.cards().map((card) => card.text.split("\n")[0]);
  assert.deepEqual(names(), ["Rent", "Karim", "Sara"], "Nothing moves up");
  let gone = f.cards()[1];
  assert.deepEqual([gone.start, gone.end, gone.pills], [null, words.deletedHere, []]);
  assert.equal(gone.head.disabled, true);
  assert.deepEqual(gone.head.accessibilityActions, []);
  assert.equal(flattenStyle(gone.node.props.style).minHeight, 214, "It keeps its height");
  assert.ok(
    nodes(gone.node).some(
      (node) => flattenStyle(node.props.style ?? {})?.textDecorationLine === "line-through",
    ),
  );
  f.refresh();
  await f.settle();
  assert.deepEqual(names(), ["Rent", "Karim", "Sara"], "Also after the list was read again");
  f.state.visit++;
  f.render();
  await f.settle();
  assert.deepEqual(names(), ["Rent", "Sara"], "Gone on the next visit");
  assert.ok(f.cards().every((card) => !card.head.accessibilityState.expanded));

  // The same from the form.
  f.cards()[0].head.onPress();
  f.render();
  f.cards()[0].bar!.start.onPress();
  f.render();
  assert.equal(f.form()!.plan.id, rent.id);
  assert.deepEqual(f.form()!.currencies, ["AFN", "USD"]);
  f.state.plans = f.state.plans.filter((plan) => plan.id !== rent.id);
  f.form()!.onDeleted(f.form()!.plan);
  await f.settle();
  assert.equal(f.form(), undefined);
  gone = f.cards()[0];
  assert.deepEqual([gone.end, names()], [words.deletedHere, ["Rent", "Sara"]]);
  f.hooks.unmount();
}

async function checkOpenForm() {
  const f = screen("en", [karim]);
  f.render();
  await f.settle();
  const edit = () => {
    f.cards()[0].bar!.start.onPress();
    f.render();
  };
  f.cards()[0].head.onPress();
  f.render();
  // A finger that scrolls never meets Edit or Delete.
  const list = () => f.all("ScrollView")[0].props;
  assert.equal(f.cards()[0].bar!.isScrolling(), false);
  list().onScrollBeginDrag();
  assert.equal(f.cards()[0].bar!.isScrolling(), true);
  list().onScrollEndDrag();
  list().onMomentumScrollBegin();
  assert.equal(f.cards()[0].bar!.isScrolling(), true);
  list().onMomentumScrollEnd();
  assert.equal(f.cards()[0].bar!.isScrolling(), false);

  edit();
  assert.deepEqual(f.form()!.plan, karim, "The form opens with what the card shows");
  f.form()!.onClose();
  f.render();
  assert.equal(f.form(), undefined);

  edit();
  f.state.locked = true;
  f.render();
  assert.equal(f.cards().length, 0);
  assert.ok(f.form(), "The lock does not throw away what was typed");
  f.state.locked = false;
  f.render();
  await f.settle();
  assert.ok(f.form());
  const saved = { ...karim, name: "Karim Khan", ref: { ...karim.ref, revision: 2 } };
  f.state.plans = [saved];
  f.form()!.onSaved(saved);
  f.render();
  assert.equal(f.form(), undefined);
  assert.ok(f.cards()[0].text.startsWith("Karim Khan"), "The card is right at once");
  assert.ok(f.cards()[0].bar, "and still open");
  assert.deepEqual(f.toasts, [[c.scheduleSaved, "success"]]);

  edit();
  f.state.vault = "another";
  f.identity();
  f.render();
  assert.equal(f.form(), undefined, "It never writes into another kaata");
  f.hooks.unmount();
}

function formFixture(
  plan: EditableRecurringPlan,
  locale: LocaleCode = "en",
  enabled = ["AFN", "USD", "XAU"],
) {
  const hooks = uiHooks();
  const updates: Array<[RecurringPlanRef, RecurringPlanEdit]> = [];
  const deletes: RecurringPlanRef[] = [];
  const events: Array<[string, unknown?]> = [];
  const state = {
    reason: null as RecurringPlanChangeReason | null,
    fresh: { ...plan, ref: { ...plan.ref, revision: 9 } },
    freshReason: null as RecurringPlanChangeReason | null,
    people: [
      { id: "karim", name: "Karim", balance: 5_000 },
      { id: "sara", name: "Sara", balance: 0, tab_unsynced: 1 },
      { id: "omid", name: "Omid", balance: -20 },
    ],
    personal: { karim: enabled, sara: ["AFN"], omid: enabled } as Record<string, string[]>,
    asked: 0,
  };
  const module = formModule(
    hooks,
    locale,
    {
      updateReviewedRecurringPlan: async ({ ref }, edit) => {
        if (state.reason === "changed" && !state.freshReason) {
          updates.push([ref, edit]);
          return { ok: false, reason: "changed", fresh: state.fresh, fields: [] };
        }
        updates.push([ref, edit]);
        return state.reason
          ? { ok: false, reason: state.reason }
          : { ok: true, value: { ...plan, template: edit.template, dueDate: edit.nextDate } };
      },
      deleteReviewedRecurringPlan: async ({ ref }) => {
        deletes.push(ref);
        return state.reason ? { ok: false, reason: state.reason } : { ok: true, value: undefined };
      },
      getRecurringPlanForEdit: async () =>
        state.freshReason
          ? { ok: false, reason: state.freshReason }
          : { ok: true, value: state.fresh },
    },
    {
      "../lib/db": { listAllPeopleForSearch: async () => state.people },
      "../lib/person-currency": {
        getPersonEnabledCurrencies: async (_: string, id: string) => state.personal[id],
      },
      "../lib/recurring-notifications": {
        requestRecurringNotifications: async () => {
          state.asked++;
        },
      },
    },
  );
  const render = () =>
    hooks.render(
      () =>
        module.RecurringPlanForm({
          plan,
          currencies: enabled,
          onClose: () => events.push(["close"]),
          onSaved: (value) => events.push(["saved", value]),
          onDeleted: (value) => events.push(["deleted", value.id]),
        }) as unknown as UINode,
    );
  const all = (type: string) => nodes(hooks.tree).filter((node) => node.type === type);
  const id = (testID: string) =>
    nodes(hooks.tree).find((node) => node.props.testID === testID)?.props;
  const f = {
    module,
    hooks,
    state,
    updates,
    deletes,
    events,
    render,
    all,
    id,
    settle: async () => {
      await settleUI();
      render();
    },
    act: (run: () => void) => {
      run();
      render();
    },
    header: () => all("Header")[0].props,
    save: () =>
      all("EntrySaveBar")
        .flatMap((bar) => nodes(bar))
        .find((node) => node.type === "Button")!.props,
    line: () =>
      plain(
        all("EntrySaveBar")
          .flatMap((bar) => nodes(bar))
          .find((node) => node.type === "Text")!.props.children,
      ),
    repeat: () => all("Repeat")[0].props,
    button: (label: string) => all("Button").find((node) => node.props.label === label)?.props,
  };
  render();
  return f;
}

async function checkForm() {
  const words = editCopy.en;
  // A note edit cannot send the old customer, amount or dates back on retry.
  const changed = formFixture(karim);
  await changed.settle();
  changed.act(() => changed.id("plan-note")!.onChangeText("My note"));
  changed.state.reason = "changed";
  const fresh = changed.state.fresh;
  assert.ok(fresh.template.kind === "tally");
  changed.state.fresh = {
    ...fresh,
    name: "Omid",
    template: { ...fresh.template, personId: "omid" },
    schedule: { ...fresh.schedule, amountMinor: 630_000 },
  };
  changed.save().onPress();
  await changed.settle();
  assert.ok(textVisible(changed.hooks.tree, "Omid"));
  assert.equal(changed.id("plan-amount")!.value, "6300");
  assert.equal(changed.id("plan-note")!.value, "My note");
  assert.ok(changed.line().includes(words.planUpdated));
  changed.state.reason = null;
  changed.save().onPress();
  await changed.settle();
  const retry = changed.updates.at(-1)![1];
  assert.ok(retry.template.kind === "tally");
  assert.equal(retry.template.personId, "omid");
  assert.equal(retry.schedule.amountMinor, 630_000);
  assert.equal(retry.template.note, "My note");
  changed.hooks.unmount();

  // Neither order of a concurrent amount and currency edit can create a new pair.
  for (const editAmount of [true, false]) {
    const conflict = formFixture(karim);
    await conflict.settle();
    const field = () => conflict.id("plan-amount")!;
    if (editAmount) conflict.act(() => field().onChangeText("5300"));
    else conflict.act(() => field().trailing.props.onChange("USD"));
    const remote = conflict.state.fresh;
    const code = editAmount ? "USD" : "AFN";
    conflict.state.fresh = {
      ...remote,
      currency: code,
      template: { ...remote.template, currency: code },
      schedule: { ...remote.schedule, amountMinor: 7_000 },
    };
    conflict.state.reason = "changed";
    conflict.save().onPress();
    await conflict.settle();
    assert.equal(conflict.line(), c.changed);
    assert.equal(field().value, editAmount ? "5300" : "5000");
    assert.equal(field().trailing.props.value, editAmount ? "AFN" : "USD");
    assert.equal(conflict.save().disabled, true);
    conflict.save().onPress();
    await conflict.settle();
    assert.equal(conflict.updates.length, 1);
    conflict.hooks.unmount();
  }

  // A tally: every value is there on the first frame, and nothing can be saved yet.
  const f = formFixture(karim);
  assert.equal(f.header().title, words.editPlan);
  assert.ok(textVisible(f.hooks.tree, "Karim"));
  assert.equal(f.id("plan-amount")!.value, "5000");
  assert.equal(f.all("Currency")[0], undefined, "The selector sits inside the amount field");
  assert.equal(f.id("plan-amount")!.trailing.type, "Currency");
  assert.deepEqual(f.id("plan-amount")!.trailing.props.allowedCurrencies, ["AFN", "USD"]);
  assert.equal(f.id("plan-note")!.value, "Milk");
  assert.equal(f.id("plan-category"), undefined);
  assert.equal(f.id("plan-out")!.accessibilityState.checked, true);
  assert.equal(f.id("plan-in")!.accessibilityState.checked, false);
  assert.equal(f.repeat().value.startDate, "2026-07-30");
  assert.equal(f.repeat().editing.minimum, "2026-07-01");
  assert.equal(f.repeat().editing.was, undefined);
  assert.equal(f.save().label, words.save);
  assert.equal(f.save().disabled, true);
  assert.equal(f.line(), words.unchanged);
  const before = JSON.stringify(f.hooks.tree);
  await f.settle();
  assert.equal(JSON.stringify(f.hooks.tree), before, "Nothing appears after the first frame");
  // Money in stands left and money out right, whatever the language.
  const sides = nodes(f.hooks.tree)
    .filter((node) => node.props.accessibilityRole === "radio")
    .map((node) => node.props.testID);
  assert.deepEqual(sides, ["plan-in", "plan-out"]);
  const arrows = () =>
    nodes(f.hooks.tree)
      .filter((node) => String(node.props.name).startsWith("arrow-"))
      .map((node) => node.props.name);
  assert.deepEqual(
    arrows(),
    ["arrow-down-circle-outline", "arrow-up-circle"],
    "The chosen side is known without its color",
  );

  // The same amount written differently is no change.
  f.act(() => f.id("plan-amount")!.onChangeText("5000.00"));
  assert.equal(f.save().disabled, true);
  f.act(() => f.id("plan-amount")!.onChangeText("5200,5"));
  assert.equal(f.save().disabled, false);
  assert.equal(f.all("Modal")[0].props.sheet, "guarded");
  f.act(() => f.id("plan-amount")!.onChangeText("0"));
  await f.save().onPress();
  await f.settle();
  assert.equal(f.line(), "entry.invalidAmount");
  assert.equal(f.id("plan-amount")!.error, "entry.invalidAmount");
  assert.equal(f.updates.length, 0);
  f.act(() => f.id("plan-amount")!.onChangeText("5200.50"));
  assert.ok(f.line().startsWith(`${c.nextDue} · `));
  f.act(() => f.id("plan-in")!.onPress());
  assert.deepEqual(arrows(), ["arrow-down-circle", "arrow-up-circle-outline"]);
  f.act(() => f.id("plan-note")!.onChangeText("  Milk and bread "));
  f.act(() => f.repeat().onTyping(true));
  f.save().onPress();
  await f.settle();
  assert.equal(f.line(), "person.date.typeFinish", "Half a typed date is never saved");
  f.act(() => f.repeat().onTyping(false));
  f.act(() => f.id("plan-note")!.onChangeText("x".repeat(501)));
  f.save().onPress();
  await f.settle();
  assert.equal(f.line(), transactionCopy.en.textLimit);
  f.act(() => f.id("plan-note")!.onChangeText("  Milk and bread "));
  f.act(() => f.repeat().onChange({ ...f.repeat().value, interval: "0" }));
  assert.equal(f.line(), c.invalidInterval);
  f.save().onPress();
  await f.settle();
  assert.equal(f.updates.length, 0);
  f.act(() => f.repeat().onChange({ ...f.repeat().value, interval: "1", notification: "due" }));

  // Another customer, in the same sheet.
  f.act(() => f.button(words.change)!.onPress());
  assert.equal(f.header().title, words.pickTitle);
  assert.equal(f.all("Field")[0].props.autoFocus, undefined);
  let list = f.all("List")[0].props;
  assert.deepEqual(
    list.data.map((item: { id: string }) => item.id),
    ["karim", "sara", "omid"],
  );
  const customer = (index: number) => {
    const element = list.renderItem({ item: list.data[index] });
    return nodes(element.type(element.props));
  };
  assert.equal(customer(0)[0].props.accessibilityState.selected, true);
  assert.ok(customer(0)[0].props.accessibilityLabel.includes("5000 AFN"));
  assert.equal(
    customer(1)[0].props.accessibilityLabel,
    "Sara · #sara",
    "No balance that is unknown",
  );
  f.act(() => f.all("Modal")[0].props.onRequestClose());
  assert.equal(f.header().title, words.editPlan, "Back goes to the form");
  assert.deepEqual(f.events, []);
  f.act(() => f.button(words.change)!.onPress());
  f.act(() => f.all("Field")[0].props.onChangeText("nobody"));
  assert.equal(f.all("List")[0].props.data.length, 0);
  assert.equal(f.all("List")[0].props.ListEmptyComponent.props.children, words.pickNone);
  f.act(() => f.all("Field")[0].props.onChangeText("omid"));
  list = f.all("List")[0].props;
  f.act(() => customer(0)[0].props.onPress());
  await f.settle();
  assert.ok(textVisible(f.hooks.tree, "Omid"));
  assert.equal(f.id("plan-amount")!.value, "5200.50", "The rest of the form stays");

  // Every refusal has its sentence, and what was typed stays.
  for (const [reason, text] of [
    ["missing", c.planUnavailable],
    ["forbidden", c.unavailable],
    ["due", words.planDue],
    ["posting", words.planPosting],
    ["invalid", c.invalidSchedule],
    ["target_changed", c.notForCustomer],
    ["currency_disabled", c.currencyDisabled],
    ["unavailable", c.scheduleFailed],
    ["changed", c.changed],
  ] as const) {
    f.state.reason = reason;
    f.save().onPress();
    await f.settle();
    if (reason==="changed") assert.ok(f.line().includes(words.planUpdated));
    else assert.equal(f.line(), text);
    assert.equal(f.save().disabled, false);
    assert.equal(f.id("plan-amount")!.value, "5200.50");
  }
  assert.equal(f.updates.at(-1)![0].revision, 1);
  f.state.reason = null;
  f.save().onPress();
  f.render();
  assert.equal(f.save().loading, true);
  f.save().onPress();
  await f.settle();
  const [ref, edit] = f.updates.at(-1)!;
  assert.equal(f.updates.length, 10, "A double tap saves once");
  assert.equal(ref.revision, 9, "After a change from elsewhere, Save works again");
  assert.deepEqual(edit, {
    template: {
      kind: "tally",
      personId: "omid",
      direction: "payment",
      currency: "AFN",
      note: "Milk and bread",
    },
    schedule: {
      ...karim.schedule,
      amountMinor: 520_050,
      pattern: { frequency: "monthly", interval: 1, monthEnd: false },
    },
    nextDate: "2026-07-30",
    notification: "due",
  });
  assert.deepEqual(
    f.events.map((event) => event[0]),
    ["saved"],
  );
  assert.equal(f.state.asked, 1, "A new reminder asks for the permission");
  f.hooks.unmount();

  const shared = formFixture(karim);
  shared.state.reason = "target_changed";
  shared.act(() => shared.id("plan-note")!.onChangeText("Bread"));
  shared.save().onPress();
  await shared.settle();
  assert.equal(shared.line(), words.planTarget);
  shared.hooks.unmount();
}

async function checkFormEdges() {
  const words = editCopy.en;
  // Paused and overdue: the date moved by itself, and that alone can be saved.
  const late = formFixture({ ...karim, paused: true, dueDate: "2026-05-30" });
  const { formatRecurringDate } = editorModule(uiHooks());
  assert.equal(late.repeat().value.startDate, "2026-07-30");
  assert.equal(plain(late.repeat().editing.was), `Before: ${formatRecurringDate("2026-05-30")}`);
  assert.equal(late.save().disabled, false);
  assert.equal(late.line(), `${c.nextDue} · ${formatRecurringDate("2026-07-30")}`);
  assert.equal(late.all("Modal")[0].props.sheet, "dismissible", "Nothing typed, nothing to lose");
  late.save().onPress();
  await late.settle();
  assert.equal(late.updates[0][1].nextDate, "2026-07-30");
  assert.equal(late.state.asked, 0);
  late.hooks.unmount();

  // Income and expense: a category, no customer. In Dari, with the same sides.
  const fa = formFixture(rent.dueDate ? { ...rent, dueDate: "2026-07-30" } : rent, "fa");
  assert.equal(fa.header().title, editCopy.fa.editPlan);
  assert.equal(fa.id("plan-category")!.value, "Rent");
  assert.equal(fa.button(editCopy.fa.change), undefined);
  assert.deepEqual(
    ["plan-in", "plan-out"].map((side) => fa.id(side)!.accessibilityLabel),
    [transactionCopy.fa.moneyIn, transactionCopy.fa.moneyOut],
  );
  assert.equal(
    flattenStyle(fa.id("plan-in")!.style).borderWidth,
    flattenStyle(fa.id("plan-out")!.style).borderWidth,
  );
  fa.act(() => fa.id("plan-category")!.onChangeText("Shop rent"));
  fa.save().onPress();
  await fa.settle();
  assert.deepEqual(fa.updates[0][1].template, {
    kind: "transaction",
    direction: "expense",
    currency: "AFN",
    category: "Shop rent",
    note: "Shop",
  });
  fa.hooks.unmount();

  // A currency that was switched off is said at once and can't be saved.
  const off = formFixture({ ...rent, dueDate: "2026-07-30", currency: "EUR" }, "en", ["AFN"]);
  assert.equal(off.line(), "entry.currency.disabled");
  off.act(() => off.id("plan-note")!.onChangeText("New"));
  assert.equal(off.save().disabled, true);
  off.act(() => off.id("plan-amount")!.trailing.props.onChange("AFN"));
  assert.equal(off.line(), "entry.currency.editHint", "The amount is never relabelled quietly");
  assert.equal(off.save().disabled, false);
  // Leaving asks once, because something was typed.
  assert.equal(off.header().backLabel, words.close);
  off.act(() => off.header().onBack());
  assert.equal(off.all("LeaveDialog")[0].props.visible, true);
  assert.equal(off.all("LeaveDialog")[0].props.emphasizeCancel, true);
  assert.deepEqual(off.events, []);
  off.act(() => off.all("LeaveDialog")[0].props.onConfirm());
  assert.deepEqual(off.events, [["close"]]);
  off.hooks.unmount();

  // Delete is in the form too, after the fields and above Save.
  const gone = formFixture(karim);
  const bar = () => gone.id("plan-delete")!;
  assert.deepEqual([bar().place, bar().start, bar().end.label], ["form", undefined, words.delete]);
  gone.act(() => bar().end.onPress());
  const question = gone.all("Question")[0].props;
  assert.equal(editWords("en").questionText(question.question).title, words.askDeletePlan);
  assert.equal(gone.all("Modal")[0].props.sheet, "locked");
  gone.state.reason = "posting";
  question.onConfirm(question.question);
  await gone.settle();
  assert.equal(gone.line(), words.planPosting);
  gone.state.reason = null;
  gone.act(() => bar().end.onPress());
  gone.all("Question")[0].props.onConfirm(question.question);
  gone.render();
  assert.equal(bar().end.busy, true);
  assert.equal(gone.save().disabled, true);
  await gone.settle();
  assert.deepEqual(gone.deletes, [karim.ref, karim.ref]);
  assert.deepEqual(gone.events, [["deleted", karim.id]]);
  gone.hooks.unmount();
}

function checkCopy() {
  const i18n = compileUI("../i18n", {
    "expo-localization": { getLocales: () => [{ languageCode: "en" }] },
    "./db": { getAppMeta: async () => null },
  }) as typeof import("../i18n");
  for (const locale of ["en", "fa", "ps"] as const) {
    const copy: Record<string, string> = recurringCopy[locale];
    assert.deepEqual(Object.keys(copy), Object.keys(recurringCopy.en), locale);
    for (const [key, text] of Object.entries(copy)) {
      const where = `${locale}, ${key}`;
      assert.equal(text, text.trim(), where);
      assert.equal(
        text.includes("{n}"),
        recurringCopy.en[key as keyof typeof recurringCopy.en].includes("{n}"),
        where,
      );
      assert.doesNotMatch(text, /[—–]| {2}|\.\.\./, where);
      if (locale !== "en") assert.doesNotMatch(text, /[,;?]/, `${where}: a mark from English`);
      if (locale === "fa") assert.doesNotMatch(text, /[يك]/, `${where}: a letter from Arabic`);
      if (locale === "en")
        assert.doesNotMatch(text, /schedul|\bpost|\bentr(y|ies)\b|gregorian phone/i, where);
    }
    // The way to it is named with the words that really stand there.
    assert.ok(copy.createHint.includes(i18n.tIn(locale, "entry.more.show")), locale);
  }
}

async function main() {
  checkEditor();
  checkBehindMore();
  checkPlanDates();
  checkEditing();
  checkCopy();
  await checkReview();
  await checkCards();
  await checkDelete();
  await checkOpenForm();
  await checkForm();
  await checkFormEdges();
  console.log(
    "PASS recurring UI: opt-in, interval, custom dates, reminders, explicit review, posting outcomes and scope invalidation; Show more with the next date; buttons of every state in EN/FA/PS; editing with the day of the month kept; deleting in place; every refusal",
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
