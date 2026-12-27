import assert from "node:assert/strict";
import * as schedule from "../reminder-schedule";
import { editWords, plain } from "./edit-words-fixture";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

const primitives = {
  View: "View",
  Text: "Text",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  ActivityIndicator: "Spinner",
  StyleSheet: { create: (s: any) => s, hairlineWidth: 1 },
};
const direction = { useIsRTL: () => false, rowDir: () => ({}), textDir: () => ({}) };
const tokens = { radius: { md: 12 }, typography: {} };
const colors = require("../colors").colors;
const jsxRuntime = { jsx, jsxs: jsx, Fragment: "Fragment" };
const find = (tree: any, type: any) => nodes(tree).find((node) => node.type === type)!;
const label = (tree: any, key: string) =>
  nodes(tree).find((node) => node.props.label === key || node.props.accessibilityLabel === key)!;
const words = editWords("en");
const say = words.editText;
/** The bar as a name with the real words on its buttons. */
const recordActions = {
  RecordActions: "Bar",
  deletedWord: () => ({ word: say("deletedHere") }),
  recordBarButton: (
    { action }: { action: "edit" },
    onPress: () => void,
    options: { about?: string; busy?: boolean; disabled?: boolean } = {},
  ) => ({ label: say(action), onPress, ...options }),
};
const bar = (tree: any) => {
  const { start, end } = find(tree, "Bar")?.props ?? {};
  return { start, end, words: [start?.label ?? null, end?.label ?? end?.word ?? null] };
};
function focusBoundary(hooks: ReturnType<typeof uiHooks>) {
  type Effect = { run: () => void | (() => void); cleanup?: () => void };
  const effects = new Set<Effect>();
  return {
    useFocusEffect: (run: Effect["run"]) =>
      hooks.react.useEffect(() => {
        const effect: Effect = { run, cleanup: run() || undefined };
        effects.add(effect);
        return () => {
          effect.cleanup?.();
          effects.delete(effect);
        };
      }, [run]),
    blur: () =>
      effects.forEach((effect) => {
        effect.cleanup?.();
        effect.cleanup = undefined;
      }),
    focus: () =>
      effects.forEach((effect) => {
        effect.cleanup = effect.run() || undefined;
      }),
  };
}

async function editorTests() {
  const hooks = uiHooks(),
    focus = focusBoundary(hooks),
    requests: any[] = [],
    dismisses: any[] = [],
    saves: any[] = [];
  let platform = "android",
    busy = false,
    calendar = "gregorian",
    keyboardClosed = 0;
  const { ReminderEditor } = compileUI("../../components/ReminderEditor", {
    "react/jsx-runtime": jsxRuntime,
    react: hooks.react,
    "expo-router": focus,
    "@react-native-community/datetimepicker": {
      __esModule: true,
      default: "Picker",
      DateTimePickerAndroid: {
        open: (r: any) => requests.push(r),
        dismiss: async (mode: any) => {
          dismisses.push(mode);
        },
      },
    },
    "react-native": {
      ...primitives,
      Keyboard: { dismiss: () => keyboardClosed++ },
      Platform: {
        get OS() {
          return platform;
        },
      },
    },
    "./Button": { Button: "Button" },
    "./CalendarDayPicker": { CalendarDayPicker: "CalendarDayPicker" },
    "./RecordActions": recordActions,
    "../lib/edit-text": words,
    "../lib/calendar": { useCalendar: () => calendar },
    "../lib/colors": { colors },
    "../lib/direction": direction,
    "../lib/bidi": require("../bidi"),
    "../lib/format": { formatDate: (at: number) => `preferred-calendar:${at}` },
    "../lib/i18n": { t: (key: string) => key },
    "../lib/reminder-format": {
      reminderClock: (h: number, m: number) => `${h}:${m}`,
      reminderWeekday: (d: number) => `weekday:${d}`,
      reminderMonthlyDate: (at: number) => `gregorian-month-day:${at}`,
      reminderMonthCount: (months: number) => `months:${months}`,
    },
    "../lib/reminder-schedule": schedule,
    "../lib/tokens": tokens,
  });
  const at = new Date(2026, 10, 1, 10, 15).getTime();
  let oneOffAction: string | undefined;
  let onDelete: (() => void) | undefined;
  const render = () =>
    hooks.render(() =>
      ReminderEditor({
        value: { kind: "once", at },
        oneOffAction,
        busy,
        onSave: (s: any) => saves.push(s),
        onCancel() {},
        onDelete,
      }),
    );
  oneOffAction = "sharedDue.save";
  render();
  assert.equal(label(hooks.tree, "reminders.daily"), undefined);
  assert.equal(label(hooks.tree, "reminders.monthly"), undefined);
  assert.ok(label(hooks.tree, "sharedDue.save"));
  oneOffAction = undefined;
  render();
  // Leaving a form is Close. Only one that exists already can be deleted, right
  // above Save, over the full width.
  assert.ok(label(hooks.tree, say("close")));
  assert.equal(find(hooks.tree, "Bar"), undefined);
  let removals = 0;
  onDelete = () => removals++;
  render();
  assert.equal(find(hooks.tree, "Bar").props.place, "form");
  assert.deepEqual(bar(hooks.tree).words, [null, "Delete"]);
  bar(hooks.tree).end.onPress();
  assert.equal(removals, 1);
  const order = nodes(hooks.tree).map((node) => node.props.label ?? node.type);
  assert.ok(order.indexOf("Bar") < order.indexOf("entry.save"));
  onDelete = undefined;
  render();
  label(hooks.tree, "reminders.time").props.onPress();
  assert.equal(requests[0].mode, "time");
  requests[0].onValueChange({}, new Date(2000, 0, 1, 13, 45));
  render();
  label(hooks.tree, "entry.save").props.onPress();
  assert.equal(new Date(saves.at(-1).at).getDate(), 1, "time picker preserves selected date");
  assert.equal(new Date(saves.at(-1).at).getHours(), 13);
  label(hooks.tree, "reminders.date").props.onPress();
  requests.at(-1).onValueChange({}, new Date(2027, 0, 3, 0));
  render();
  label(hooks.tree, "entry.save").props.onPress();
  assert.equal(new Date(saves.at(-1).at).getHours(), 13, "date picker preserves selected time");
  assert.equal(new Date(saves.at(-1).at).getFullYear(), 2027);
  label(hooks.tree, "reminders.time").props.onPress();
  const blurred = requests.at(-1);
  focus.blur();
  blurred.onValueChange({}, new Date(2027, 0, 3, 2));
  render();
  assert.ok(dismisses.includes("time"));
  label(hooks.tree, "entry.save").props.onPress();
  assert.equal(new Date(saves.at(-1).at).getHours(), 13);
  focus.focus();
  platform = "ios";
  label(hooks.tree, "reminders.time").props.onPress();
  render();
  const picker = find(hooks.tree, "Picker");
  picker.props.onValueChange({}, new Date(2000, 0, 1, 16, 20));
  render();
  label(hooks.tree, "entry.save").props.onPress();
  assert.equal(new Date(saves.at(-1).at).getFullYear(), 2027);
  assert.equal(new Date(saves.at(-1).at).getHours(), 16);
  busy = true;
  render();
  picker.props.onValueChange({}, new Date(2000, 0, 1, 1));
  render();
  assert.equal(
    find(hooks.tree, "Picker").props.value.getHours(),
    16,
    "late native callback cannot modify a busy editor",
  );
  busy = false;
  render();
  // A Shamsi or Qamari user picks a one-off date in that calendar's months,
  // never the phone's Gregorian picker (audit #25); the time stays.
  calendar = "jalali";
  render();
  const nativeRequests = requests.length;
  label(hooks.tree, "reminders.date").props.onPress();
  render();
  assert.equal(requests.length, nativeRequests, "no native date picker");
  assert.equal(find(hooks.tree, "Picker"), undefined);
  const grid = find(hooks.tree, "CalendarDayPicker");
  assert.equal(grid.props.calendar, "jalali");
  const beforeTyping = saves.length;
  grid.props.onTyping(true);
  for (const button of ["entry.save", "common.done"]) label(hooks.tree, button).props.onPress();
  render();
  assert.equal(saves.length, beforeTyping, "Save waits for a date that is still being typed");
  assert.ok(find(hooks.tree, "CalendarDayPicker"), "and Done too");
  assert.equal(keyboardClosed, 2);
  grid.props.onTyping(false);
  grid.props.onChange(new Date(2027, 1, 10).getTime());
  render();
  label(hooks.tree, "entry.save").props.onPress();
  assert.equal(new Date(saves.at(-1).at).getMonth(), 1);
  assert.equal(new Date(saves.at(-1).at).getDate(), 10);
  assert.equal(new Date(saves.at(-1).at).getHours(), 16, "the chosen time stays");
  assert.equal(new Date(saves.at(-1).at).getMinutes(), 20);
  label(hooks.tree, "common.done").props.onPress();
  render();
  assert.equal(find(hooks.tree, "CalendarDayPicker"), undefined);
  calendar = "gregorian";
  render();
  label(hooks.tree, "reminders.weekly").props.onPress();
  render();
  label(hooks.tree, "weekday:4").props.onPress();
  render();
  assert.equal(label(hooks.tree, "weekday:4").props.accessibilityRole, "checkbox");
  assert.equal(label(hooks.tree, "weekday:4").props.accessibilityState.checked, true);
  label(hooks.tree, "entry.save").props.onPress();
  assert.deepEqual(saves.at(-1).weekdays, [0, 4], "weekly editor supports several selected days");
  label(hooks.tree, "weekday:0").props.onPress();
  render();
  label(hooks.tree, "entry.save").props.onPress();
  assert.equal(saves.at(-1).kind, "weekly", "single-day saves retain the legacy storage kind");
  assert.equal(saves.at(-1).weekday, 4);
  label(hooks.tree, "weekday:4").props.onPress();
  render();
  assert.equal(
    label(hooks.tree, "entry.save").props.disabled,
    true,
    "an empty weekday selection cannot be saved",
  );
  const beforeInvalid = saves.length;
  label(hooks.tree, "entry.save").props.onPress();
  assert.equal(saves.length, beforeInvalid);
  label(hooks.tree, "reminders.monthly").props.onPress();
  render();
  label(hooks.tree, "months:2").props.onPress();
  render();
  label(hooks.tree, "reminders.monthlyDate").props.onPress();
  render();
  const monthlyPicker = find(hooks.tree, "Picker");
  assert.equal(
    monthlyPicker.props.minimumDate,
    undefined,
    "monthly date sets a phase, not a start deadline",
  );
  monthlyPicker.props.onValueChange({}, new Date(2027, 0, 31, 0));
  render();
  assert.equal(label(hooks.tree, "entry.save").props.disabled, true);
  assert.ok(nodes(hooks.tree).some((node) => node.props.children === "reminders.monthDayRange"));
  find(hooks.tree, "Picker").props.onValueChange({}, new Date(2027, 10, 28, 0));
  render();
  label(hooks.tree, "entry.save").props.onPress();
  assert.deepEqual(saves.at(-1), {
    kind: "monthly",
    day: 28,
    anchorMonth: 10,
    intervalMonths: 2,
    hour: 16,
    minute: 20,
  });
  assert.ok(nodes(hooks.tree).some((node) => node.props.children === "reminders.monthlyCalendar"));
  hooks.unmount();
  picker.props.onValueChange({}, new Date());
  assert.equal(hooks.lateWrites, 0);
}

function screenFixture(global = false, params: Record<string, string> = {}, rows: any[] = []) {
  const hooks = uiHooks(),
    focus = focusBoundary(hooks),
    writes: any[] = [],
    completions: any[] = [],
    routes: any[] = [],
    notices: any[] = [],
    events: string[] = [];
  let owner = "account:a",
    install = "sqlite-install",
    device = "private-device",
    permissions = 0,
    reconciles = 0;
  let saveGate: Promise<void> | null = null,
    saveError: Error | null = null,
    restoreError: Error | null = null;
  const restored: any[] = [];
  let hardwareBack: (() => boolean) | null = null;
  const row = {
    id: "reminder",
    owner_scope: owner,
    install_id: device,
    vault_id: "house",
    vault_name: "House",
    person_id: "customer",
    person_name: "Customer",
    schedule_json: JSON.stringify({ kind: "once", at: Date.now() - 1000 }),
    next_due_at: Date.now() - 1000,
    updated_at: 1,
  };
  const state = {
    rows,
    due: [] as any[],
    now: Date.now(),
    loaded: true,
    failed: false,
    customer: { name: "Customer" } as any,
    refresh: async () => {
      events.push("refresh");
    },
  };
  const dbMock = { getInstallIdSync: () => install, getActiveVaultIdSyncMaybe: () => "house" };
  const storage = {
    reminderOwnerScope: () => owner,
    readReminderSchedule: (r: any) => JSON.parse(r.schedule_json),
    saveCustomerReminder: async (...args: any[]) => {
      events.push("save");
      writes.push(args);
      if (saveGate) await saveGate;
      if (saveError) throw saveError;
      return "new-reminder";
    },
    dismissCustomerReminder: async (...args: any[]) => {
      completions.push(args);
      if (saveError) throw saveError;
    },
    restoreCustomerReminder: async (row: any) => {
      if (restoreError) throw restoreError;
      restored.push(row);
    },
  };
  const deleted = compileUI("../deleted-reminders", {
    react: hooks.react,
    "expo-router": focus,
    "./customer-reminders": storage,
    "./reminder-format": { formatReminderSchedule: () => "Every day" },
  });
  const notification = {
    requestReminderNotifications: async () => {
      permissions++;
      events.push("permission");
      return "denied";
    },
    reconcileReminderNotifications: async () => {
      reconciles++;
      events.push("reconcile");
    },
  };
  const mocks: any = {
    "react/jsx-runtime": jsxRuntime,
    react: hooks.react,
    "expo-router": {
      ...focus,
      Stack: { Screen: "StackScreen" },
      useRouter: () => ({ back: () => routes.push("back"), push: (r: any) => routes.push(r) }),
      useLocalSearchParams: () => ({ id: "customer", vaultId: "house", ...params }),
    },
    "react-native": {
      ...primitives,
      BackHandler: {
        addEventListener: (_: string, fn: any) => {
          hardwareBack = fn;
          return {
            remove() {
              hardwareBack = null;
            },
          };
        },
      },
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeArea" },
  };
  for (const prefix of ["../", "../../../"]) {
    Object.assign(mocks, {
      [prefix + "components/Button"]: { Button: "Button" },
      [prefix + "components/RecordQuestion"]: { RecordQuestion: "Question" },
      [prefix + "lib/deleted-reminders"]: deleted,
      [prefix + "lib/edit-text"]: words,
      [prefix + "components/CustomerReminderRow"]: { CustomerReminderRow: "Row" },
      [prefix + "components/ReminderEditor"]: { ReminderEditor: "Editor" },
      [prefix + "components/SharedDueReminder"]: { SharedDueReminder: "SharedDue" },
      [prefix + "components/Tabs"]: { Tabs: "Tabs" },
      [prefix + "lib/tabs/db"]: { listOpenTabLinksForPerson: async () => [] },
      [prefix + "lib/tabs/due-reminder"]: { joinedForReminders: () => true },
      [prefix + "components/ReminderPermissionNotice"]: {
        ReminderPermissionNotice: "PermissionNotice",
      },
      [prefix + "components/SettingsScreen"]: { ScreenHeader: "Header" },
      [prefix + "components/Toast"]: {
        useToast: () => ({ push: (...a: any[]) => notices.push(a) }),
      },
      [prefix + "lib/calendar"]: { useCalendar() {} },
      [prefix + "lib/colors"]: { colors },
      [prefix + "lib/customer-reminders"]: storage,
      [prefix + "lib/db-tx"]: dbMock,
      [prefix + "lib/reminder-device"]: { getReminderDeviceIdSync: () => device },
      [prefix + "lib/direction"]: direction,
      [prefix + "lib/i18n"]: { t: (key: string) => key },
      [prefix + "lib/reminder-notifications"]: notification,
      [prefix + "lib/reminder-schedule"]: schedule,
      [prefix + "lib/tokens"]: tokens,
      [prefix + "lib/use-customer-reminders"]: { useCustomerReminders: () => state },
      [prefix + "lib/open-customer-reminder"]: {
        openCustomerReminder: async (...a: any[]) => routes.push(a),
      },
    });
  }
  const Screen = compileUI(
    global ? "../../app/reminders" : "../../app/person/[id]/reminders",
    mocks,
  ).default;
  const render = () => hooks.render(() => Screen());
  render();
  return {
    hooks,
    focus,
    writes,
    completions,
    restored,
    routes,
    notices,
    events,
    state,
    row,
    render,
    get permissions() {
      return permissions;
    },
    get reconciles() {
      return reconciles;
    },
    back: () => hardwareBack?.(),
    account: (value: string) => {
      owner = value;
      state.rows = [];
      state.due = [];
      state.customer = null;
    },
    gate: (value: Promise<void> | null) => {
      saveGate = value;
    },
    fail: (value: Error | null) => {
      saveError = value;
    },
    refuse: (value: Error | null) => {
      restoreError = value;
    },
  };
}
async function screenTests() {
  const f = screenFixture();
  assert.equal(f.permissions, 0, "visiting setup never prompts notification permission");
  assert.equal(f.completions.length, 0);
  const save = find(f.hooks.tree, "Editor").props.onSave;
  const gate = deferred<void>();
  f.gate(gate.promise);
  save({ kind: "daily", hour: 9, minute: 30 });
  save({ kind: "daily", hour: 9, minute: 30 });
  f.render();
  assert.equal(f.writes.length, 1, "rapid save is single flight");
  assert.equal(f.back(), true, "hardware back is blocked while save runs");
  assert.equal(find(f.hooks.tree, "StackScreen").props.options.gestureEnabled, false);
  assert.equal(f.permissions, 0, "persist first, then request permission");
  gate.resolve();
  await settleUI();
  f.render();
  assert.deepEqual(f.events.slice(0, 3), ["save", "permission", "reconcile"]);
  assert.equal(f.notices.at(-1)[0], "reminders.permissionDenied");
  assert.equal(f.writes[0][0], "house", "saved explicit scoped kaata");
  f.state.rows = [f.row];
  f.state.due = [f.row];
  f.render();
  find(f.hooks.tree, "Row").props.onDone();
  await settleUI();
  f.render();
  assert.deepEqual(f.completions, [["reminder", false]], "completion is explicit only");
  f.state.rows = [{ ...f.row, next_due_at: Date.now() + 1000 }];
  f.render();
  find(f.hooks.tree, "Row").props.onDone();
  await settleUI();
  assert.equal(f.completions.length, 1, "future reminder cannot be completed by stale handler");

  const blur = screenFixture(),
    pending = deferred<void>();
  blur.gate(pending.promise);
  find(blur.hooks.tree, "Editor").props.onSave({ kind: "daily", hour: 9, minute: 30 });
  blur.focus.blur();
  blur.focus.focus();
  pending.resolve();
  await settleUI();
  assert.equal(blur.permissions, 0, "blur and refocus invalidates late permission continuation");
  assert.equal(blur.notices.length, 0);
  const switcher = screenFixture(),
    accountGate = deferred<void>();
  switcher.gate(accountGate.promise);
  const oldHandler = find(switcher.hooks.tree, "Editor").props.onSave;
  oldHandler({ kind: "daily", hour: 9, minute: 30 });
  switcher.account("account:b");
  switcher.render();
  accountGate.resolve();
  await settleUI();
  assert.equal(switcher.permissions, 0);
  assert.ok(
    !nodes(switcher.hooks.tree).some((node) => node.type === "Editor"),
    "old account editor disappears immediately",
  );
  const failing = screenFixture();
  failing.fail(new Error("reminder_limit"));
  find(failing.hooks.tree, "Editor").props.onSave({ kind: "daily", hour: 9, minute: 0 });
  await settleUI();
  failing.render();
  assert.equal(failing.permissions, 0);
  assert.ok(nodes(failing.hooks.tree).some((node) => node.props.children === "reminders.limit"));
  const slots = screenFixture();
  slots.fail(new Error("reminder_notification_limit"));
  find(slots.hooks.tree, "Editor").props.onSave({
    kind: "monthly",
    day: 15,
    anchorMonth: 0,
    intervalMonths: 2,
    hour: 9,
    minute: 0,
  });
  await settleUI();
  slots.render();
  assert.equal(slots.permissions, 0);
  assert.ok(
    nodes(slots.hooks.tree).some((node) => node.props.children === "reminders.scheduleLimit"),
  );
  const unmount = screenFixture(),
    unmountGate = deferred<void>();
  unmount.gate(unmountGate.promise);
  find(unmount.hooks.tree, "Editor").props.onSave({ kind: "daily", hour: 9, minute: 0 });
  unmount.hooks.unmount();
  unmountGate.resolve();
  await settleUI();
  assert.equal(unmount.hooks.lateWrites, 0);
  assert.equal(unmount.permissions, 0);
  const all = screenFixture(true);
  all.state.rows = [all.row];
  all.state.due = [all.row];
  all.render();
  const globalRow = find(all.hooks.tree, "Row");
  assert.equal(globalRow.props.showVault, true);
  globalRow.props.onOpen();
  await settleUI();
  assert.equal(all.completions.length, 0, "open does not mark done");
  globalRow.props.onEdit();
  assert.deepEqual(all.routes.at(-1), {
    pathname: "/person/[id]/reminders",
    params: { id: "customer", vaultId: "house", reminderId: "reminder" },
  });
  globalRow.props.onDelete();
  all.render();
  assert.equal(all.completions.length, 0, "deleting asks first");
  find(all.hooks.tree, "Question").props.onConfirm();
  await settleUI();
  assert.deepEqual(all.completions, [["reminder", true]]);
}

/** Deleting on both pages: one question, the row stays, and Undo brings it back. */
async function deleteTests() {
  const base = Date.now();
  const make = (id: string, minutes: number) => ({
    id,
    owner_scope: "account:a",
    install_id: "private-device",
    vault_id: "house",
    vault_name: "House",
    person_id: "customer",
    person_name: "Karim",
    schedule_json: JSON.stringify({ kind: "daily", hour: 9, minute: 0 }),
    next_due_at: base + minutes * 60_000,
    updated_at: 1,
  });
  for (const global of [true, false]) {
    const list = [make("a", -30), make("b", -20), make("c", -10)];
    const f = screenFixture(global, { view: "all" }, list);
    f.state.due = list;
    f.render();
    const drawn = () =>
      nodes(f.hooks.tree)
        .filter((node) => node.type === "Row")
        .map(({ props }) => props.reminder.id + (props.deleted ? " deleted" : ""));
    const row = (id: string) =>
      nodes(f.hooks.tree).find((node) => node.type === "Row" && node.props.reminder.id === id)!
        .props;
    const question = () => find(f.hooks.tree, "Question").props;
    row("b").onDelete();
    f.render();
    const asked = words.questionText(question().question);
    assert.equal(asked.title, "Delete this reminder?");
    assert.match(plain(asked.description), /^Karim, Every day, .+\nYou can undo it for a moment\.$/);
    question().onKeep();
    f.render();
    assert.equal(question().question, null);
    assert.equal(f.completions.length, 0);

    f.fail(new Error("disk"));
    row("b").onDelete();
    f.render();
    question().onConfirm();
    await settleUI();
    f.render();
    assert.deepEqual(drawn(), ["a", "b", "c"], "a failed deletion shows nothing as deleted");
    assert.equal(row("b").error, "entry.saveFailed");
    assert.equal(row("a").error, null, "the message stands at the reminder it is about");
    f.fail(null);

    row("b").onDelete();
    f.render();
    question().onConfirm();
    f.state.rows = [list[0], list[2]];
    await settleUI();
    f.render();
    assert.deepEqual(drawn(), ["a", "b deleted", "c"], "it stays where it was");
    assert.equal(row("b").error, null);

    f.refuse(new Error("reminder_limit"));
    row("b").onUndo();
    await settleUI();
    f.render();
    assert.deepEqual(drawn(), ["a", "b deleted", "c"]);
    assert.equal(row("b").error, "reminders.limit");
    f.refuse(null);
    row("b").onUndo();
    row("b").onUndo();
    f.state.rows = list;
    await settleUI();
    f.render();
    assert.deepEqual(f.restored, [list[1]], "two taps bring it back once");
    assert.deepEqual(drawn(), ["a", "b", "c"]);
    assert.equal(f.notices.at(-1)[0], say("restored"));

    // The next visit starts clean.
    row("a").onDelete();
    f.render();
    question().onConfirm();
    f.state.rows = list.slice(1);
    await settleUI();
    f.render();
    assert.deepEqual(drawn(), ["a deleted", "b", "c"]);
    f.focus.blur();
    f.focus.focus();
    f.render();
    assert.deepEqual(drawn(), ["b", "c"]);
    f.hooks.unmount();
    assert.equal(f.hooks.lateWrites, 0);
  }

  // From the list of all reminders: the form stands where the reminder stands, in
  // view, and can delete it too.
  const rows = [make("a", -30), make("b", -20)];
  const f = screenFixture(false, { reminderId: "b" }, rows);
  f.render();
  const shape = () =>
    nodes(f.hooks.tree)
      .filter((node) => node.type === "Row" || node.type === "Editor")
      .map((node) => (node.type === "Row" ? node.props.reminder.id : "form"));
  assert.deepEqual(shape(), ["a", "form"]);
  const scrolls: any[] = [];
  find(f.hooks.tree, "ScrollView").props.ref.current = {
    scrollTo: (options: any) => scrolls.push(options),
  };
  const holder = nodes(f.hooks.tree).find(
    (node) => node.props.onLayout && nodes(node).some((child) => child.type === "Editor"),
  )!;
  holder.props.onLayout({ nativeEvent: { layout: { y: 500 } } });
  holder.props.onLayout({ nativeEvent: { layout: { y: 480 } } });
  assert.deepEqual(scrolls, [{ y: 484, animated: false }], "it comes into view once");
  assert.equal(label(f.hooks.tree, "reminders.add").props.disabled, true);
  find(f.hooks.tree, "Editor").props.onDelete();
  f.render();
  find(f.hooks.tree, "Question").props.onConfirm();
  f.state.rows = rows.slice(0, 1);
  await settleUI();
  f.render();
  assert.deepEqual(shape(), ["a", "b"]);
  assert.ok(nodes(f.hooks.tree).filter((node) => node.type === "Row")[1].props.deleted);
  label(f.hooks.tree, "reminders.add").props.onPress();
  f.render();
  assert.deepEqual(shape(), ["form", "a", "b"], "a new one is written at the top");
  assert.equal(find(f.hooks.tree, "Editor").props.onDelete, undefined);
  f.hooks.unmount();
}

/** The row itself: Edit and Delete in its last line, in every state. */
function rowTests() {
  const hooks = uiHooks();
  const { CustomerReminderRow } = compileUI("../../components/CustomerReminderRow", {
    "react/jsx-runtime": jsxRuntime,
    react: hooks.react,
    "react-native": primitives,
    "./Button": { Button: "Button" },
    "./RecordActions": recordActions,
    "../lib/colors": { colors },
    "../lib/customer-reminders": {
      readReminderSchedule: (row: any) => JSON.parse(row.schedule_json),
    },
    "../lib/direction": direction,
    "../lib/bidi": require("../bidi"),
    "../lib/format": { formatTimestamp: String },
    "../lib/i18n": { t: (key: string) => key },
    "../lib/reminder-format": { formatReminderSchedule: () => "Every day" },
    "../lib/tokens": tokens,
  });
  const pressed: string[] = [];
  const props = {
    reminder: {
      id: "r",
      person_name: "Karim",
      schedule_json: JSON.stringify({ kind: "daily", hour: 9, minute: 0 }),
      next_due_at: 1000,
    } as any,
    now: 500,
    busy: false,
    deleted: false,
    working: false,
    onDone: () => pressed.push("done"),
    onEdit: () => pressed.push("edit"),
    onDelete: () => pressed.push("delete"),
    onUndo: () => pressed.push("undo"),
  };
  const render = () => hooks.render(() => CustomerReminderRow(props));
  render();
  assert.deepEqual(bar(hooks.tree).words, ["Edit", "Delete"]);
  assert.equal(bar(hooks.tree).start.about, "Karim, Every day");
  bar(hooks.tree).start.onPress();
  bar(hooks.tree).end.onPress();
  assert.deepEqual(pressed, ["edit", "delete"]);
  assert.equal(label(hooks.tree, "reminders.markDone"), undefined);
  props.now = 2000;
  render();
  assert.ok(label(hooks.tree, "reminders.markDone"));
  assert.deepEqual(bar(hooks.tree).words, ["Edit", "Delete"]);
  hooks.tree.props.onLayout({ nativeEvent: { layout: { height: 190 } } });
  props.working = true;
  render();
  assert.equal(bar(hooks.tree).end.busy, true);
  props.working = false;
  props.deleted = true;
  render();
  assert.deepEqual(bar(hooks.tree).words, ["Undo", "Deleted"]);
  assert.deepEqual(hooks.tree.props.style[1], { minHeight: 190 }, "the row keeps its height");
  assert.equal(label(hooks.tree, "reminders.markDone"), undefined);
  bar(hooks.tree).start.onPress();
  assert.equal(pressed.at(-1), "undo");
  // One that this version can't read can still be deleted.
  props.deleted = false;
  props.reminder = { ...props.reminder, schedule_json: "null" };
  render();
  assert.deepEqual(bar(hooks.tree).words, [null, "Delete"]);
}

async function hookTests() {
  const hooks = uiHooks(),
    focus = focusBoundary(hooks),
    identity = new Set<() => void>(),
    ledger = new Set<() => void>(),
    changed = new Set<() => void>(),
    resumes = new Set<(s: string) => void>();
  let owner = "account:a",
    install = "sqlite-install",
    vault = "house",
    person = "customer",
    active = true,
    timer: (() => void) | null = null,
    gate: Promise<any[]> | null = null;
  let rows: any[] = [{ id: "due", next_due_at: Date.now() - 1 }],
    calls = 0;
  const on = (set: Set<any>) => (fn: any) => {
    set.add(fn);
    return () => set.delete(fn);
  };
  const { useCustomerReminders } = compileUI(
    "../use-customer-reminders",
    {
      react: hooks.react,
      "expo-router": focus,
      "react-native": {
        AppState: {
          addEventListener: (_: string, fn: any) => {
            resumes.add(fn);
            return { remove: () => resumes.delete(fn) };
          },
        },
      },
      "./db-tx": {
        getInstallIdSync: () => install,
        onAccountIdentityChanged: on(identity),
        onLimitedAccessChanged: () => () => {},
      },
      "./customer-reminders": {
        listCustomerReminders: async () => {
          calls++;
          return gate ? gate : rows;
        },
        readReminderCustomer: async () => ({ name: "Customer" }),
        onCustomerRemindersChanged: on(changed),
        reminderOwnerScope: () => owner,
      },
      "./ledger-events": { onLedgerApplied: on(ledger) },
    },
    {
      setInterval: (fn: any) => {
        timer = fn;
        return 1;
      },
      clearInterval: () => {
        timer = null;
      },
    },
  );
  let state: any;
  const render = () =>
    hooks.render(() => {
      state = useCustomerReminders(vault, person, active);
      return jsx("Result", {});
    });
  render();
  await settleUI();
  render();
  assert.equal(state.due.length, 1);
  const old = deferred<any[]>();
  gate = old.promise;
  ledger.forEach((fn) => fn());
  await settleUI();
  owner = "account:b";
  rows = [];
  gate = null;
  identity.forEach((fn) => fn());
  render();
  assert.equal(state.rows.length, 0, "identity event clears rows synchronously");
  old.resolve([{ id: "private-old-account", next_due_at: 1 }]);
  await settleUI();
  render();
  assert.equal(state.rows.length, 0);
  rows = [{ id: "new-account", next_due_at: Date.now() - 1 }];
  resumes.forEach((fn) => fn("active"));
  await settleUI();
  render();
  assert.equal(state.rows[0].id, "new-account");
  const scope = deferred<any[]>();
  gate = scope.promise;
  vault = "other";
  render();
  assert.equal(state.rows.length, 0, "new vault cannot show previous scope while loading");
  scope.resolve([]);
  gate = null;
  await settleUI();
  render();
  assert.equal(state.rows.length, 0);
  const before = calls;
  focus.blur();
  ledger.forEach((fn) => fn());
  assert.equal(calls, before);
  focus.focus();
  await settleUI();
  render();
  assert.ok(calls > before);
  active = false;
  render();
  assert.equal(state.rows.length, 0);
  assert.equal(timer, null);
  hooks.unmount();
  assert.equal(identity.size + ledger.size + changed.size + resumes.size, 0);
  assert.equal(hooks.lateWrites, 0);

  // The next visit has them on its first frame, until something changed.
  const visit = () => {
    const next = uiHooks();
    Object.assign(hooks.react, next.react);
    active = true;
    next.render(() => {
      state = useCustomerReminders(vault, person, active);
      return jsx("Result", {});
    });
    return next;
  };
  rows = [{ id: "kept", next_due_at: 1 }];
  const first = visit();
  await settleUI();
  first.unmount();
  const second = visit();
  assert.deepEqual([state.loaded, state.rows[0]?.id], [true, "kept"]);
  changed.forEach((fn) => fn());
  second.unmount();
  const third = visit();
  assert.deepEqual([state.loaded, state.rows], [false, []]);
  third.unmount();
}

async function openTests() {
  let owner = "account:a",
    listed: any[] = [],
    gate: Promise<void> | null = null,
    lookupGate: Promise<void> | null = null;
  let lookupCalls = 0,
    currencyCalls = 0;
  const routes: any[] = [],
    vaults: string[] = [],
    queued: any[] = [],
    listeners = new Set<() => void>();
  let queueResult: string | null = "trusted-action",
    duringCurrency: (() => void) | null = null;
  const id = "12345678-1234-1234-1234-123456789abc";
  const row = {
    id,
    vault_id: "house",
    person_id: "customer",
    updated_at: 1,
    schedule_json: JSON.stringify({ kind: "once", at: 500 }),
  };
  const fingerprint = `${row.updated_at}:${row.schedule_json}:Asia/Kabul`;
  const { openCustomerReminder } = compileUI("../open-customer-reminder", {
    "expo-router": { router: { push: (r: any) => routes.push(r) } },
    "./currency": {
      applyVaultCurrency: async () => {
        currencyCalls++;
        duringCurrency?.();
      },
    },
    "./reminder-ping-intent": {
      queueReminderPing: (intent: any) => {
        queued.push(intent);
        return queueResult;
      },
    },
    "./db-tx": {
      onAccountIdentityChanged: (fn: any) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      setActiveVaultId: async (id: string) => {
        vaults.push(id);
        if (gate) await gate;
      },
    },
    "./customer-reminders": {
      listCustomerReminders: async () => {
        lookupCalls++;
        if (lookupGate) await lookupGate;
        return listed;
      },
      reminderOwnerScope: () => owner,
      reminderTimezone: () => "Asia/Kabul",
    },
  });
  listed = [row];
  await openCustomerReminder("not-an-id", owner);
  await openCustomerReminder(id, "account:other");
  assert.equal(
    vaults.length,
    0,
    "payload owner and opaque UUID are checked before any route side effect",
  );
  await openCustomerReminder(id, owner);
  assert.deepEqual(routes[0], {
    pathname: "/person/[id]",
    params: { id: "customer", reminderId: id },
  });
  assert.equal(queued.length, 0, "in-app View never queues a reminder draft");
  await openCustomerReminder(id, owner, "native-request:delivered-at");
  assert.deepEqual(queued, [
    {
      reminderId: id,
      personId: "customer",
      vaultId: "house",
      ownerScope: owner,
      notificationKey: "native-request:delivered-at",
      fingerprint,
    },
  ]);
  assert.equal(routes.at(-1).params.reminderActionKey, "trusted-action");
  queueResult = null;
  const beforeRefused = routes.length;
  await openCustomerReminder(id, owner, "duplicate-native-request");
  assert.equal(
    routes.length,
    beforeRefused + 1,
    "a deduplicated draft still permits navigation after a failed route",
  );
  assert.equal(
    routes.at(-1).params.reminderActionKey,
    undefined,
    "a retry never authorizes another automatic draft",
  );
  const beforeStale = queued.length;
  await openCustomerReminder(id, owner, "stale-native-request", "old-fingerprint");
  assert.equal(queued.length, beforeStale, "an edited/completed occurrence never queues a draft");
  assert.equal(routes.length, beforeRefused + 2, "a stale alert still opens its customer normally");
  assert.equal(routes.at(-1).params.reminderActionKey, undefined);
  queueResult = "fresh-action";
  await openCustomerReminder(id, owner, "fresh-native-request", fingerprint);
  assert.equal(routes.at(-1).params.reminderActionKey, "fresh-action");
  assert.equal(
    queued.at(-1)!.fingerprint,
    fingerprint,
    "current alert passes a fresh private-state fingerprint",
  );
  const editedRow = { ...row, updated_at: 2 };
  duringCurrency = () => {
    listed = [editedRow];
  };
  const beforeEdit = queued.length;
  await openCustomerReminder(id, owner, "edited-during-vault-switch", fingerprint);
  assert.equal(
    queued.length,
    beforeEdit,
    "the final row, not its pre-switch snapshot, validates a tray alert",
  );
  assert.equal(routes.at(-1).params.reminderActionKey, undefined);
  duringCurrency = null;
  await openCustomerReminder(id, owner, "legacy-alert-after-edit");
  assert.equal(
    queued.at(-1)!.fingerprint,
    `2:${row.schedule_json}:Asia/Kabul`,
    "even a legacy alert's queued intent snapshots the current reminder",
  );
  listed = [row];
  const goodRoutes = routes.length,
    goodQueues = queued.length;
  await openCustomerReminder("not-an-id", owner, "native-invalid");
  await openCustomerReminder(id, "account:other", "native-owner-stale");
  assert.equal(queued.length, goodQueues, "invalid IDs or stale owner never queue");
  const removed = deferred<void>();
  gate = removed.promise;
  const removal = openCustomerReminder(id, owner, "native-removed-customer");
  await settleUI();
  listed = [];
  removed.resolve();
  await removal;
  assert.equal(
    routes.length,
    goodRoutes,
    "customer/membership removal while switching vault prevents navigation",
  );
  assert.equal(queued.length, goodQueues, "membership/customer removal never queues");
  listed = [row];
  const switched = deferred<void>();
  gate = switched.promise;
  const switching = openCustomerReminder(id, owner, "native-switch-account");
  await settleUI();
  owner = "account:b";
  listeners.forEach((fn) => fn());
  switched.resolve();
  await switching;
  assert.equal(routes.length, goodRoutes);
  assert.equal(queued.length, goodQueues);
  // A -> B -> A identity churn must not revive an old tap simply because the
  // owner string matches again after awaiting the vault or currency switch.
  owner = "account:a";
  gate = null;
  duringCurrency = () => {
    owner = "account:b";
    listeners.forEach((fn) => fn());
    owner = "account:a";
    listeners.forEach((fn) => fn());
  };
  await openCustomerReminder(id, owner, "native-aba-account");
  assert.equal(routes.length, goodRoutes);
  assert.equal(queued.length, goodQueues, "account ABA during currency switch never queues");
  duringCurrency = null;
  listed = [];
  await openCustomerReminder(id, owner, "native-disabled-reminder");
  assert.equal(routes.length, goodRoutes);
  assert.equal(queued.length, goodQueues);
  assert.equal(listeners.size, 0);

  listed = [row];
  let allowed = false;
  const beforeCanceled = {
    routes: routes.length,
    vaults: vaults.length,
    queued: queued.length,
    lookup: lookupCalls,
    currency: currencyCalls,
  };
  await openCustomerReminder(id, owner, "inactive-before-read", fingerprint, () => allowed);
  assert.equal(
    lookupCalls,
    beforeCanceled.lookup,
    "inactive work never reads private reminder state",
  );
  assert.equal(vaults.length, beforeCanceled.vaults);
  allowed = true;
  const slowLookup = deferred<void>();
  lookupGate = slowLookup.promise;
  const canceledLookup = openCustomerReminder(
    id,
    owner,
    "canceled-lookup",
    fingerprint,
    () => allowed,
  );
  await settleUI();
  allowed = false;
  slowLookup.resolve();
  await canceledLookup;
  lookupGate = null;
  assert.equal(
    vaults.length,
    beforeCanceled.vaults,
    "cancellation during lookup prevents the vault mutation",
  );
  assert.equal(currencyCalls, beforeCanceled.currency);

  allowed = true;
  const slowVault = deferred<void>();
  gate = slowVault.promise;
  const canceledVault = openCustomerReminder(
    id,
    owner,
    "canceled-vault",
    fingerprint,
    () => allowed,
  );
  await settleUI();
  allowed = false;
  slowVault.resolve();
  await canceledVault;
  gate = null;
  assert.equal(
    currencyCalls,
    beforeCanceled.currency,
    "canceled vault work never changes currency or routes afterwards",
  );

  allowed = true;
  const slowFinalLookup = deferred<void>();
  duringCurrency = () => {
    lookupGate = slowFinalLookup.promise;
  };
  const canceledFinalLookup = openCustomerReminder(
    id,
    owner,
    "canceled-final-read",
    fingerprint,
    () => allowed,
  );
  await settleUI();
  allowed = false;
  slowFinalLookup.resolve();
  await canceledFinalLookup;
  lookupGate = null;
  duringCurrency = null;
  assert.equal(
    routes.length,
    beforeCanceled.routes,
    "cancellation during the final access read prevents routing",
  );
  assert.equal(queued.length, beforeCanceled.queued, "canceled work never queues a trusted draft");
  assert.equal(listeners.size, 0);

  // Use the actual bounded, privacy-preserving draft queue for a route retry.
  // The first push throws after claiming its native key; navigation can retry
  // that key, but it must never receive a second automatic-draft capability.
  let drafts = 0,
    routeAttempts = 0;
  const retryRoutes: any[] = [];
  const intents = compileUI("../reminder-ping-intent", {
    "expo-crypto": { randomUUID: () => `retry-action-${++drafts}` },
  });
  const retry = compileUI("../open-customer-reminder", {
    "expo-router": {
      router: {
        push: (route: any) => {
          routeAttempts++;
          if (routeAttempts === 1) throw new Error("router not ready");
          retryRoutes.push(route);
        },
      },
    },
    "./currency": { applyVaultCurrency: async () => {} },
    "./reminder-ping-intent": intents,
    "./db-tx": {
      onAccountIdentityChanged: () => () => {},
      setActiveVaultId: async () => {},
    },
    "./customer-reminders": {
      listCustomerReminders: async () => [row],
      reminderOwnerScope: () => owner,
      reminderTimezone: () => "Asia/Kabul",
    },
  });
  await assert.rejects(
    retry.openCustomerReminder(id, owner, "same-native-tap", fingerprint),
    /router not ready/,
  );
  assert.equal(drafts, 1);
  await retry.openCustomerReminder(id, owner, "same-native-tap", fingerprint);
  assert.equal(routeAttempts, 2);
  assert.equal(drafts, 1, "retrying navigation cannot mint another trusted draft");
  assert.deepEqual(retryRoutes, [
    { pathname: "/person/[id]", params: { id: "customer", reminderId: id } },
  ]);
}

// Audit #25/#29: reminder times use the app's 12-hour clock in both languages
// (ICU's fa-AF clock is 24-hour), and monthly dates are day-first.
function formatTests() {
  let locale = "en";
  const strings: Record<string, string> = { "format.am": "AM", "format.pm": "PM" };
  const faStrings: Record<string, string> = { "format.am": "ق.ظ", "format.pm": "ب.ظ" };
  const format = compileUI("../reminder-format", {
    "./i18n": {
      getLocale: () => locale,
      t: (key: string) => (locale === "fa" ? faStrings : strings)[key] ?? key,
    },
    "./format": { formatTimestamp: () => "" },
    "./jalali": require("../jalali"),
  });
  assert.equal(format.reminderClock(15, 5), "3:05 PM");
  assert.equal(format.reminderClock(0, 0), "12:00 AM");
  locale = "fa";
  assert.equal(format.reminderClock(15, 5), "۳:۰۵ ب.ظ", "Dari reads 12-hour, like the app");
  locale = "en";
  assert.equal(format.reminderMonthlyDate(new Date(2026, 9, 12, 9).getTime()), "12 Oct");
}

async function sharedEditorTests() {
  const hooks = uiHooks(),
    focus = focusBoundary(hooks);
  const calls: any[] = [];
  const link = { tab_id: "afn-tab", vault_id: "kaata", currency: "AFN" };
  const eligible = {
    can_set: true,
    can_cancel: false,
    reminder: null,
    suggested_entry_id: "latest-entry",
    offer_entry_id: "entry",
    offer_chapter_seq: 4,
    your_push_ready: true,
    other_push_ready: false,
  };
  const { SharedDueReminder } = compileUI("../../components/SharedDueReminder", {
    "react/jsx-runtime": jsxRuntime,
    react: hooks.react,
    "expo-router": focus,
    "react-native": primitives,
    "../lib/colors": { colors },
    "../lib/db-tx": { getSessionAccountIdSync: () => "self" },
    "../lib/direction": direction,
    "../lib/format": { formatTimestamp: String },
    "../lib/i18n": { t: (key: string) => key },
    "../lib/tabs/errors": { TabApiError: Error },
    "../lib/tabs/due-reminder": {
      sharedDueRequest: async (_: unknown, current: () => boolean, change?: any) => {
        assert.ok(current());
        if (!change) return eligible;
        calls.push(change);
        return change.cancel ? eligible : { ...eligible, can_cancel: true, reminder: change };
      },
    },
    "../lib/tokens": tokens,
    "./Button": { Button: "Button" },
    "../lib/edit-text": words,
    "./RecordActions": recordActions,
    "./RecordQuestion": { RecordQuestion: "Question" },
    "./CurrencySelector": { CurrencySelector: "CurrencySelector" },
    "./SharedDueNotificationNotice": { SharedDueNotificationNotice: "Notice" },
    "../lib/currency": {
      hasCurrencyChoice: (value: string, options: string[]) =>
        options.some((code) => code !== value),
    },
    "./ReminderEditor": { ReminderEditor: "Editor" },
    "./Toast": { useToast: () => ({ push() {} }) },
  });
  const setBusy = () => {};
  const render = () =>
    hooks.render(() =>
      SharedDueReminder({
        link,
        links: [link, { ...link, tab_id: "usd-tab", currency: "USD" }],
        personId: "person",
        initialEntryId: "entry",
        setBusy,
        busy: false,
      }),
    );
  render();
  await settleUI();
  render();
  assert.equal(calls.length, 0, "opening the offer schedules nothing");
  const editor = find(hooks.tree, "Editor").props;
  assert.equal(editor.oneOffAction, "sharedDue.save");
  assert.equal(
    find(hooks.tree, "CurrencySelector"),
    undefined,
    "an exact offer needs no currency picker",
  );
  assert.equal(find(hooks.tree, "Notice").props.otherPushReady, false);
  focus.blur();
  focus.focus();
  await settleUI();
  render();
  assert.ok(
    find(hooks.tree, "Editor"),
    "coming back from notification settings keeps the date editor",
  );
  editor.onSave({ kind: "once", at: Date.now() - 1 });
  assert.equal(calls.length, 0);
  const due = Date.now() + 600_000;
  editor.onSave({ kind: "once", at: due });
  editor.onSave({ kind: "once", at: due });
  await settleUI();
  render();
  assert.deepEqual(calls, [{ entry_id: "entry", due_at_ms: due, expected_due_at_ms: null }]);
  assert.deepEqual(bar(hooks.tree).words, ["Edit", "Delete"]);
  bar(hooks.tree).start.onPress();
  render();
  find(hooks.tree, "Editor").props.onSave({ kind: "once", at: due + 600_000 });
  await settleUI();
  render();
  assert.equal(calls.at(-1)?.expected_due_at_ms, due);
  bar(hooks.tree).end.onPress();
  render();
  assert.equal(calls.length, 2, "cancellation requires confirmation");
  assert.equal(
    words.questionText(find(hooks.tree, "Question").props.question).title,
    "Delete this reminder for both of you?",
  );
  find(hooks.tree, "Question").props.onConfirm();
  await settleUI();
  render();
  assert.deepEqual(calls.at(-1), { cancel: true, expected_due_at_ms: due + 600_000 });
  hooks.unmount();
}

async function sharedNotificationSetupTests() {
  const hooks = uiHooks();
  const focus = focusBoundary(hooks);
  const routes: unknown[] = [];
  const listeners = new Set<(state: string) => void>();
  const policy = (enabled = true, reminders = true) => ({ enabled, reminders });
  let settings = { global: policy(), effective: policy(), overrides: null as unknown };
  let permission = "notAsked";
  let otherPushReady: boolean | undefined = false;
  let yourPushReady = false;
  let asks = 0,
    registrations = 0,
    refreshes = 0,
    phoneSettings = 0;
  const { SharedDueNotificationNotice } = compileUI(
    "../../components/SharedDueNotificationNotice",
    {
      "react/jsx-runtime": jsxRuntime,
      react: hooks.react,
      expo: { isRunningInExpoGo: () => false },
      "expo-router": {
        ...focus,
        useRouter: () => ({ push: (route: unknown) => routes.push(route) }),
      },
      "react-native": {
        ...primitives,
        AppState: {
          addEventListener: (_: string, listener: (state: string) => void) => {
            listeners.add(listener);
            return { remove: () => listeners.delete(listener) };
          },
        },
        Linking: {
          openSettings: async () => {
            phoneSettings++;
          },
        },
      },
      "./Button": { Button: "Button" },
      "../lib/colors": { colors },
      "../lib/direction": direction,
      "../lib/i18n": { t: (key: string) => key },
      "../lib/last-answer": compileUI("../last-answer", {
        react: hooks.react,
        "./db-tx": { getAccountIdSync: () => "self" },
      }),
      "../lib/notification-policy": { notificationChannel: () => "tab-updates" },
      "../lib/notification-preferences": {
        notificationOwnerScope: () => "account:self",
        onNotificationPreferencesChanged: () => () => {},
        readNotificationSettings: async (contact: unknown) => {
          assert.deepEqual(contact, { vaultId: "kaata", personId: "person" });
          return settings;
        },
      },
      "../lib/reminder-notifications": {
        notificationPermissionDetails: async (channel: string) => {
          assert.equal(channel, "tab-updates");
          return permission;
        },
        requestReminderNotifications: async () => {
          asks++;
          return (permission = "granted");
        },
      },
      "../lib/tabs/due-reminder": {},
      "../lib/tabs/notify": {
        ensureTabNotificationPermission: async () => {
          registrations++;
          yourPushReady = true;
        },
      },
      "../lib/tokens": tokens,
    },
  );
  const render = () =>
    hooks.render(() =>
      SharedDueNotificationNotice({
        vaultId: "kaata",
        personId: "person",
        yourPushReady,
        otherPushReady,
        onRefresh: () => refreshes++,
      }),
    );
  const shows = (key: string) => nodes(hooks.tree).some((node) => node.props.children === key);
  const resume = async () => {
    for (const listener of listeners) listener("active");
    await settleUI();
    render();
  };
  render();
  await settleUI();
  render();
  assert.equal(asks, 0, "viewing the reminder never opens a system prompt");
  assert.ok(shows("sharedDue.otherNotificationsOff"));
  label(hooks.tree, "notificationSettings.permission.request").props.onPress();
  await settleUI();
  render();
  assert.deepEqual([asks, registrations, refreshes], [1, 1, 1]);
  assert.equal(shows("sharedDue.notificationsOff"), false);
  assert.ok(shows("sharedDue.otherNotificationsOff"), "each person’s setup is independent");

  otherPushReady = undefined;
  permission = "denied";
  await resume();
  label(hooks.tree, "notificationSettings.permission.settings").props.onPress();
  assert.equal(phoneSettings, 1);
  permission = "granted";
  await resume();
  assert.deepEqual([asks, registrations, refreshes], [1, 2, 2]);
  assert.equal(hooks.tree, null, "returning from settings resolves the prompt");

  settings = { global: policy(), effective: policy(true, false), overrides: { reminders: false } };
  await resume();
  label(hooks.tree, "notificationSettings.title").props.onPress();
  assert.deepEqual(routes.at(-1), {
    pathname: "/notification-settings",
    params: { personId: "person", vaultId: "kaata" },
  });
  settings = { global: policy(false), effective: policy(false), overrides: null };
  await resume();
  label(hooks.tree, "notificationSettings.title").props.onPress();
  assert.equal(routes.at(-1), "/notification-settings");
  hooks.unmount();
  assert.equal(listeners.size, 0);
}

async function main() {
  formatTests();
  await editorTests();
  await sharedEditorTests();
  await sharedNotificationSetupTests();
  await screenTests();
  await deleteTests();
  rowTests();
  await hookTests();
  await openTests();
  console.log(
    "Reminder UI: actual picker, screens, explicit completion, permission order, focus/account guards and live scoped hook passed.",
  );
}
void main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
