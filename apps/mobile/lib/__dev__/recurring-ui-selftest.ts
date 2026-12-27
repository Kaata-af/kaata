import assert from "node:assert/strict";
import type { RecurringDraft } from "../../components/RecurringEditor";
import { recurringCopy } from "../recurring-copy";
import type { RecurringPlan, RecurringPostResult } from "../recurring-store";
import { compileUI, jsx, nodes, settleUI, uiHooks, type UINode } from "./ui-fixture";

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

async function checkReview() {
  const hooks = uiHooks();
  const focus = (run: () => void | (() => void)) => hooks.react.useEffect(run, [run]);
  let account = "account-a";
  let planAllowed = true;
  let ledgerChanged: () => void = () => {};
  const identity = new Set<() => void>();
  const plan: RecurringPlan = {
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
  };
  let planSnapshot = plan;
  let nextResult: RecurringPostResult | Error = "pending";
  const calls: Array<[string, string]> = [];
  const pauses: Array<[string, boolean]> = [];
  const { default: RecurringScreen } = compileUI("../../app/recurring", {
    ...common,
    react: hooks.react,
    "expo-router": {
      Stack: { Screen: "Stack" },
      useFocusEffect: focus,
      useLocalSearchParams: () => ({ kind: "transaction" }),
      useRouter: () => ({ canGoBack: () => true, back() {} }),
    },
    "react-native": {
      AppState: { addEventListener: () => ({ remove() {} }) },
      BackHandler: { addEventListener: () => ({ remove() {} }) },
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
    "../components/RecurringEditor": { formatRecurringDate: (day: string) => day },
    "../components/SettingsScreen": { ScreenHeader: "Header" },
    "../components/SheetBackdrop": { useSheetMotionPreference: () => true },
    "../components/SheetSurface": { SheetSurface: "Sheet" },
    "../lib/app-lock-privacy": { getAppLockPrivacy: () => false, useAppLockPrivacy: () => false },
    "../lib/ledger-events": {
      useLedgerRefresh: (vault: string, callback: () => void) => {
        assert.equal(vault, "kaata");
        ledgerChanged = callback;
      },
    },
    "../lib/db-tx": {
      getAccountIdSync: () => account,
      getActiveVaultIdSyncMaybe: () => "kaata",
      isLimitedVault: () => false,
      onAccountIdentityChanged: (callback: () => void) => {
        identity.add(callback);
        return () => identity.delete(callback);
      },
      onLimitedAccessChanged: () => () => {},
    },
    "../lib/recurring-store": {
      listRecurringPlans: async (filter: unknown) => {
        assert.deepEqual(filter, { kind: "transaction", personId: undefined });
        return planAllowed ? [planSnapshot] : [];
      },
      onRecurringChanged: () => () => {},
      postRecurringOccurrence: async (id: string, date: string) => {
        calls.push([id, date]);
        if (nextResult instanceof Error) throw nextResult;
        planSnapshot = {
          ...plan,
          posting: nextResult !== "posted",
          dueDate: nextResult === "posted" ? "2026-07-30" : date,
        };
        return nextResult;
      },
      skipRecurringOccurrence: () => assert.fail("Posting must never skip a date"),
      setRecurringPaused: async (id: string, paused: boolean) => {
        pauses.push([id, paused]);
        planSnapshot = { ...planSnapshot, paused };
      },
    },
    "../lib/transaction-copy": require("../transaction-copy"),
    "../lib/transaction-view": require("../transaction-view"),
  });
  const render = () => hooks.render(RecurringScreen);
  // The host fixture keeps leaf components shallow. Render the stateless plan
  // cards so test presses take the same route through their buttons.
  const renderedNodes = () =>
    nodes(hooks.tree).flatMap((node) =>
      typeof node.type === "function" && node.type.name === "PlanCard"
        ? nodes(node.type(node.props))
        : [node],
    );
  const button = (label: string) =>
    renderedNodes().find((node) => node.type === "Button" && node.props.label === label);
  const open = () => renderedNodes().find((node) => node.type === "Modal");
  const accruedAmount = () =>
    renderedNodes()
      .find((node) => node.type === "Text" && node.props.children?.[0] === c.accrued)
      ?.props.children.at(-1);

  render();
  await settleUI();
  render();
  assert.equal(accruedAmount(), "295 AFN", "Unposted rent accrues in full on the due date");
  assert.equal(calls.length, 0, "A due item must wait for explicit review and post");
  assert.equal(button(c.post), undefined);
  button(c.review)!.props.onPress();
  render();
  assert.ok(open());
  assert.ok(button(c.skip));
  assert.equal(calls.length, 0);
  button(c.post)!.props.onPress();
  await settleUI();
  render();
  assert.deepEqual(calls, [[plan.id, plan.dueDate]]);
  assert.ok(textVisible(hooks.tree, c.postPending));
  assert.equal(textVisible(hooks.tree, c.posted), false);
  assert.equal(button(c.skip), undefined, "An in-progress posting cannot be skipped");

  for (const [result, message] of [
    ["refused", c.postRefused],
    [new Error("recurring_target_changed"), c.targetChanged],
    [new Error("recurring_unavailable"), c.planUnavailable],
  ] as const) {
    nextResult = result;
    button(c.retryPost)!.props.onPress();
    await settleUI();
    render();
    assert.ok(textVisible(hooks.tree, message));
    assert.equal(textVisible(hooks.tree, c.posted), false);
  }
  nextResult = "posted";
  button(c.retryPost)!.props.onPress();
  await settleUI();
  render();
  assert.ok(textVisible(hooks.tree, c.posted));
  assert.equal(open(), undefined);
  assert.ok(calls.every(([id, date]) => id === plan.id && date === plan.dueDate));
  assert.equal(accruedAmount(), "0 AFN", "Posting on the due date starts a fresh rental cycle");
  button(c.pause)!.props.onPress();
  await settleUI();
  render();
  button(c.resume)!.props.onPress();
  await settleUI();
  render();
  assert.deepEqual(pauses, [
    [plan.id, true],
    [plan.id, false],
  ]);

  planAllowed = false;
  ledgerChanged();
  await settleUI();
  render();
  assert.equal(button(c.pause), undefined, "Ledger access changes refresh the available plans");

  account = "account-b";
  identity.forEach((notify) => notify());
  render();
  assert.ok(
    renderedNodes().some(
      (node) => node.type === "EmptyState" && node.props.title === c.unavailable,
    ),
  );
  assert.equal(button(c.pause), undefined);
  assert.equal(button(c.review), undefined);
  hooks.unmount();
}

checkEditor();
void checkReview().then(() =>
  console.log(
    "PASS recurring UI: opt-in, interval, custom dates, reminders, explicit review, posting outcomes and scope invalidation",
  ),
);
