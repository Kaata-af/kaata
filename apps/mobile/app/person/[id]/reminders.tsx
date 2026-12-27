import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  BackHandler,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LoadingIndicator } from "../../../components/LoadingIndicator";
import { Button } from "../../../components/Button";
import { CustomerReminderRow } from "../../../components/CustomerReminderRow";
import { RecordQuestion } from "../../../components/RecordQuestion";
import { ReminderEditor } from "../../../components/ReminderEditor";
import { ReminderPermissionNotice } from "../../../components/ReminderPermissionNotice";
import { ScreenHeader } from "../../../components/SettingsScreen";
import { SharedDueReminder } from "../../../components/SharedDueReminder";
import { Tabs } from "../../../components/Tabs";
import { useToast } from "../../../components/Toast";
import { useCalendar } from "../../../lib/calendar";
import { colors } from "../../../lib/colors";
import {
  dismissCustomerReminder,
  readReminderSchedule,
  reminderOwnerScope,
  restoreCustomerReminder,
  saveCustomerReminder,
  type CustomerReminder,
} from "../../../lib/customer-reminders";
import {
  deleteReminderQuestion,
  useDeletedReminders,
  withDeletedReminders,
} from "../../../lib/deleted-reminders";
import { getActiveVaultIdSyncMaybe, getInstallIdSync } from "../../../lib/db-tx";
import { getReminderDeviceIdSync } from "../../../lib/reminder-device";
import { textDir, useIsRTL } from "../../../lib/direction";
import { editText } from "../../../lib/edit-text";
import { t } from "../../../lib/i18n";
import type { RecordQuestion as Question } from "../../../lib/record-view";
import {
  requestReminderNotifications,
  reconcileReminderNotifications,
} from "../../../lib/reminder-notifications";
import { nextReminderOccurrence, type ReminderSchedule } from "../../../lib/reminder-schedule";
import { listOpenTabLinksForPerson } from "../../../lib/tabs/db";
import { joinedForReminders } from "../../../lib/tabs/due-reminder";
import type { TabLink } from "../../../lib/tabs/types";
import { typography } from "../../../lib/tokens";
import { useCustomerReminders } from "../../../lib/use-customer-reminders";

export default function PersonRemindersScreen() {
  const params = useLocalSearchParams<{
      id: string;
      vaultId?: string;
      reminderId?: string;
      dueTabId?: string;
      dueEntryId?: string;
    }>(),
    router = useRouter(),
    rtl = useIsRTL(),
    toast = useToast();
  const [vaultId] = useState(() => params.vaultId ?? getActiveVaultIdSyncMaybe());
  const state = useCustomerReminders(vaultId ?? undefined, params.id);
  const gone = useDeletedReminders();
  useCalendar();
  const binding = `${reminderOwnerScope()}:${getInstallIdSync()}`;
  const [selectedTab, setSelectedTab] = useState<string | null>(params.dueTabId ?? null);
  const [shared, setShared] = useState<{ binding: string; links: TabLink[] } | null>(null);
  const links = shared?.binding === binding ? shared.links : [];
  const activeLink = links.find((link) => link.tab_id === selectedTab);
  const [editorState, setEditor] = useState<{
    binding: string;
    id?: string;
    value: ReminderSchedule;
  } | null>(null);
  const [askedState, setAsked] = useState<{
    binding: string;
    row: CustomerReminder;
    question: Question;
  } | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null);
  // Which reminder is being changed, and which one the message is about.
  const [changing, setChanging] = useState<string | null>(null);
  const list = useRef<ScrollViewInstance>(null),
    moving = useRef(false),
    revealing = useRef<string | null>(null);
  const mounted = useRef(true),
    working = useRef(false),
    initialized = useRef<string | null>(null);
  const focused = useRef(false),
    focusGeneration = useRef(0);
  const setSharedBusy = useCallback((value: boolean) => {
    working.current = value;
    if (mounted.current) setBusy(value);
  }, []);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      focusGeneration.current++;
      const generation = focusGeneration.current;
      if (vaultId && binding.startsWith("account:")) {
        void listOpenTabLinksForPerson(params.id, vaultId)
          .then((rows) => rows.filter(joinedForReminders))
          .catch(() => [])
          .then((links) => {
            if (generation === focusGeneration.current) setShared({ binding, links });
          });
      } else setShared({ binding, links: [] });
      const back = BackHandler.addEventListener("hardwareBackPress", () => working.current);
      return () => {
        focused.current = false;
        focusGeneration.current++;
        back.remove();
      };
    }, [binding, params.id, vaultId]),
  );
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const editor = editorState?.binding === binding ? editorState : null;
  const asked = askedState?.binding === binding ? askedState : null;
  const own = (row: CustomerReminder) =>
    row.owner_scope === reminderOwnerScope() && row.install_id === getReminderDeviceIdSync();
  const deleted = gone.deleted.filter(own);
  const rows = withDeletedReminders(state.rows, deleted);
  // The form stands where its reminder stands. A new one is at the top.
  const editedRow = editor?.id ? rows.find((row) => row.id === editor.id) : undefined;
  useEffect(() => {
    if (!state.loaded || !state.customer || initialized.current === binding) return;
    initialized.current = binding;
    const selected = state.rows.find((row) => row.id === params.reminderId);
    const value = selected ? readReminderSchedule(selected) : null;
    if (selected && value) {
      revealing.current = selected.id;
      setEditor({ binding, id: selected.id, value });
    } else if (!state.rows.length)
      setEditor({ binding, value: { kind: "once", at: Date.now() + 3_600_000 } });
  }, [binding, state.loaded, state.customer, state.rows, params.reminderId]);
  const current = (captured: string, focus: number) =>
    mounted.current &&
    focused.current &&
    focus === focusGeneration.current &&
    `${reminderOwnerScope()}:${getInstallIdSync()}` === captured;

  async function save(schedule: ReminderSchedule) {
    if (!focused.current || !vaultId || !state.customer || working.current || !editor) return;
    setChanging(null);
    if (nextReminderOccurrence(schedule, Date.now()) == null) {
      setError(t("reminders.future"));
      return;
    }
    const captured = binding,
      focus = focusGeneration.current;
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      await saveCustomerReminder(vaultId, params.id, schedule, editor.id);
      if (!current(captured, focus)) return;
      setEditor(null);
      let result: "granted" | "denied" | "unavailable";
      try {
        result = await requestReminderNotifications();
      } catch {
        result = "unavailable";
      }
      if (!current(captured, focus)) return;
      try {
        await reconcileReminderNotifications();
        if (current(captured, focus))
          toast.push(
            t(
              result === "denied"
                ? "reminders.permissionDenied"
                : result === "unavailable"
                  ? "reminders.permissionUnavailable"
                  : "reminders.saved",
            ),
            "success",
          );
      } catch {
        if (current(captured, focus)) toast.push(t("reminders.nativeFailed"), "info");
      }
      await state.refresh();
    } catch (err) {
      if (current(captured, focus))
        setError(
          t(
            err instanceof Error && err.message === "reminder_limit"
              ? "reminders.limit"
              : err instanceof Error && err.message === "reminder_notification_limit"
                ? "reminders.scheduleLimit"
                : err instanceof Error && err.message === "reminder_access_denied"
                  ? "reminders.unavailable"
                  : "entry.saveFailed",
          ),
        );
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function change(row: CustomerReminder, action: "done" | "delete" | "undo") {
    if (!focused.current || working.current || !own(row)) return;
    if (action === "done" && row.next_due_at > Date.now()) return;
    const captured = binding,
      focus = focusGeneration.current;
    working.current = true;
    setBusy(true);
    setError(null);
    setChanging(row.id);
    setAsked(null);
    try {
      if (action === "undo") await restoreCustomerReminder(row);
      else await dismissCustomerReminder(row.id, action === "delete");
      if (action === "delete" && current(captured, focus)) {
        gone.add(row);
        setEditor((open) => (open?.id === row.id ? null : open));
      }
      // The books are right already. The notices follow, here or at the next start.
      await reconcileReminderNotifications().catch(() => undefined);
      await state.refresh();
      if (action === "undo" && current(captured, focus)) {
        gone.drop(row.id);
        toast.push(editText("restored"), "success");
      }
    } catch (failure) {
      if (current(captured, focus))
        setError(
          action !== "undo"
            ? t("entry.saveFailed")
            : failure instanceof Error && failure.message === "reminder_limit"
              ? t("reminders.limit")
              : editText("restoreFailed"),
        );
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  function edit(row: CustomerReminder) {
    const value = readReminderSchedule(row);
    if (value && !busy && own(row)) {
      setError(null);
      revealing.current = row.id;
      setEditor({ binding, id: row.id, value });
    }
  }
  function ask(row: CustomerReminder) {
    if (!working.current) setAsked({ binding, row, question: deleteReminderQuestion(row) });
  }
  const message = error && (!changing || changing === editor?.id) ? (
    <Text style={[styles.error, textDir(rtl)]} accessibilityLiveRegion="polite">
      {error}
    </Text>
  ) : null;
  const form = editor ? (
    <View
      key={`${binding}:${editor.id ?? "new"}`}
      onLayout={({ nativeEvent }) => {
        if (!editor.id || revealing.current !== editor.id) return;
        revealing.current = null;
        list.current?.scrollTo({ y: Math.max(0, nativeEvent.layout.y - 16), animated: false });
      }}
    >
      <ReminderEditor
        value={editor.value}
        busy={busy}
        onSave={(value) => void save(value)}
        onCancel={() => {
          setError(null);
          setEditor(null);
        }}
        onDelete={editedRow ? () => ask(editedRow) : undefined}
      />
      {message}
    </View>
  ) : null;
  return (
    <SafeAreaView edges={["top", "bottom"]} style={styles.page}>
      <Stack.Screen options={{ gestureEnabled: !busy }} />
      <ScreenHeader
        title={t("reminders.title")}
        isRTL={rtl}
        onBack={() => router.back()}
        backDisabled={busy}
      />
      <ScrollView
        ref={list}
        contentContainerStyle={styles.body}
        onScrollBeginDrag={() => {
          moving.current = true;
        }}
        onScrollEndDrag={() => {
          moving.current = false;
        }}
        onMomentumScrollBegin={() => {
          moving.current = true;
        }}
        onMomentumScrollEnd={() => {
          moving.current = false;
        }}
      >
        {!state.loaded ? (
          <LoadingIndicator color={colors.textDefault} />
        ) : state.failed ? (
          // Say what failed: a bare "Tap to retry." explained nothing (audit #25).
          <>
            <Text style={[styles.hint, textDir(rtl)]}>{t("reminders.loadFailed")}</Text>
            <Button
              variant="secondary"
              label={t("inbox.retry")}
              onPress={() => void state.refresh()}
            />
          </>
        ) : !state.customer ? (
          <Text style={[styles.hint, textDir(rtl)]}>{t("reminders.unavailable")}</Text>
        ) : (
          <>
            <Text style={[styles.customer, textDir(rtl)]}>{state.customer.name}</Text>
            {links.length || selectedTab ? (
              <Tabs
                tabs={[
                  { key: "private", label: t("sharedDue.personal") },
                  { key: "shared", label: t("sharedDue.both") },
                ]}
                value={selectedTab ? "shared" : "private"}
                onChange={(mode) => {
                  if (busy || working.current) return;
                  setSelectedTab(
                    mode === "private" ? null : ((activeLink ?? links[0])?.tab_id ?? null),
                  );
                }}
              />
            ) : null}
            {selectedTab ? (
              activeLink ? (
                <SharedDueReminder
                  key={`${binding}:${activeLink.tab_id}`}
                  link={activeLink}
                  links={links}
                  personId={params.id}
                  initialEntryId={params.dueTabId === selectedTab ? params.dueEntryId : undefined}
                  busy={busy}
                  setBusy={setSharedBusy}
                  onChoose={setSelectedTab}
                  onCancel={() => router.back()}
                />
              ) : shared?.binding !== binding ? (
                <LoadingIndicator color={colors.textDefault} />
              ) : (
                <Text style={[styles.hint, textDir(rtl)]}>{t("sharedDue.unavailable")}</Text>
              )
            ) : (
              <>
                <ReminderPermissionNotice isRTL={rtl} />
                <Text style={[styles.hint, textDir(rtl)]}>{t("reminders.personal")}</Text>
                {editor && !editedRow ? (
                  form
                ) : (
                  <Button
                    label={t("reminders.add")}
                    icon="add-outline"
                    onPress={() => {
                      setError(null);
                      setEditor({ binding, value: { kind: "once", at: Date.now() + 3_600_000 } });
                    }}
                    disabled={busy || !!editor}
                    fullWidth
                  />
                )}
                {rows.map((row) =>
                  row === editedRow ? (
                    form
                  ) : (
                    <CustomerReminderRow
                      key={row.id}
                      reminder={row}
                      now={state.now}
                      busy={busy}
                      deleted={deleted.includes(row)}
                      working={busy && changing === row.id}
                      error={changing === row.id ? error : null}
                      isScrolling={() => moving.current}
                      onDone={() => void change(row, "done")}
                      onEdit={() => edit(row)}
                      onDelete={() => ask(row)}
                      onUndo={() => void change(row, "undo")}
                    />
                  ),
                )}
              </>
            )}
          </>
        )}
        {!selectedTab ? (
          <Button
            variant="secondary"
            label={t("reminders.all")}
            onPress={() => router.push({ pathname: "/reminders", params: { view: "all" } })}
            disabled={busy}
            fullWidth
          />
        ) : null}
      </ScrollView>
      <RecordQuestion
        question={asked?.question ?? null}
        onKeep={() => setAsked(null)}
        onConfirm={() => {
          if (asked) void change(asked.row, "delete");
        }}
      />
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  body: { padding: 20, gap: 16 },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  customer: { ...typography.heading, color: colors.textEmphasis },
  error: { ...typography.bodySm, color: colors.danger },
});
