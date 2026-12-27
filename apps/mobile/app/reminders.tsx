import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { BackHandler, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { Button } from "../components/Button";
import { CustomerReminderRow } from "../components/CustomerReminderRow";
import { RecordQuestion } from "../components/RecordQuestion";
import { ReminderPermissionNotice } from "../components/ReminderPermissionNotice";
import { ScreenHeader } from "../components/SettingsScreen";
import { useToast } from "../components/Toast";
import { useCalendar } from "../lib/calendar";
import { colors } from "../lib/colors";
import {
  dismissCustomerReminder,
  reminderOwnerScope,
  restoreCustomerReminder,
  type CustomerReminder,
} from "../lib/customer-reminders";
import {
  deleteReminderQuestion,
  useDeletedReminders,
  withDeletedReminders,
} from "../lib/deleted-reminders";
import { getReminderDeviceIdSync } from "../lib/reminder-device";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { editText } from "../lib/edit-text";
import { t } from "../lib/i18n";
import { openCustomerReminder } from "../lib/open-customer-reminder";
import type { RecordQuestion as Question } from "../lib/record-view";
import { reconcileReminderNotifications } from "../lib/reminder-notifications";
import { typography } from "../lib/tokens";
import { useCustomerReminders } from "../lib/use-customer-reminders";

export default function RemindersScreen() {
  const router = useRouter(),
    rtl = useIsRTL(),
    state = useCustomerReminders(),
    gone = useDeletedReminders(),
    toast = useToast();
  useCalendar();
  // "All" opens the full list; a due shortcut opens the due ones (audit #25:
  // "All" used to land on Due and needed a second tap).
  const { view } = useLocalSearchParams<{ view?: string }>();
  const [dueOnly, setDueOnly] = useState(view !== "all"),
    [busy, setBusy] = useState<string | null>(null),
    [error, setError] = useState<{ id: string; text: string } | null>(null);
  const [asked, setAsked] = useState<{ row: CustomerReminder; question: Question } | null>(null);
  const moving = useRef(false);
  const working = useRef(false),
    mounted = useRef(true);
  const focused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      const back = BackHandler.addEventListener("hardwareBackPress", () => working.current);
      return () => {
        focused.current = false;
        back.remove();
      };
    }, []),
  );
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const owner = reminderOwnerScope(),
    install = getReminderDeviceIdSync();
  const own = (row: CustomerReminder) => row.owner_scope === owner && row.install_id === install;
  const removal = asked && own(asked.row) ? asked : null;
  const deleted = gone.deleted.filter(own);
  const drawn = withDeletedReminders(state.rows, deleted);
  const rows = dueOnly ? drawn.filter((row) => row.next_due_at <= state.now) : drawn;
  async function change(row: CustomerReminder, action: "done" | "delete" | "undo") {
    if (
      !focused.current ||
      working.current ||
      row.owner_scope !== reminderOwnerScope() ||
      row.install_id !== getReminderDeviceIdSync() ||
      (action === "done" && row.next_due_at > Date.now())
    )
      return;
    working.current = true;
    setBusy(row.id);
    setError(null);
    setAsked(null);
    const current = () =>
      mounted.current &&
      row.owner_scope === reminderOwnerScope() &&
      row.install_id === getReminderDeviceIdSync();
    try {
      if (action === "undo") await restoreCustomerReminder(row);
      else await dismissCustomerReminder(row.id, action === "delete");
      if (action === "delete" && current()) gone.add(row);
      // The books are right already. The notices follow, here or at the next start.
      await reconcileReminderNotifications().catch(() => undefined);
      await state.refresh();
      if (action === "undo" && current()) {
        gone.drop(row.id);
        toast.push(editText("restored"), "success");
      }
    } catch (failure) {
      if (current())
        setError({
          id: row.id,
          text:
            action !== "undo"
              ? t("entry.saveFailed")
              : failure instanceof Error && failure.message === "reminder_limit"
                ? t("reminders.limit")
                : editText("restoreFailed"),
        });
    } finally {
      working.current = false;
      if (mounted.current) setBusy(null);
    }
  }
  function edit(row: CustomerReminder) {
    if (
      focused.current &&
      !busy &&
      row.owner_scope === reminderOwnerScope() &&
      row.install_id === getReminderDeviceIdSync()
    )
      router.push({
        pathname: "/person/[id]/reminders",
        params: { id: row.person_id, vaultId: row.vault_id, reminderId: row.id },
      });
  }
  return (
    <SafeAreaView edges={["top", "bottom"]} style={styles.page}>
      <Stack.Screen options={{ gestureEnabled: !busy }} />
      <ScreenHeader
        title={t("reminders.title")}
        onBack={() => router.back()}
        isRTL={rtl}
        backDisabled={!!busy}
      />
      <ScrollView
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
        <Text style={[styles.hint, textDir(rtl)]}>{t("reminders.personal")}</Text>
        <ReminderPermissionNotice isRTL={rtl} />
        <View style={[styles.filters, rowDir(rtl)]}>
          <Button
            label={t("reminders.due")}
            variant={dueOnly ? "primary" : "secondary"}
            onPress={() => setDueOnly(true)}
            disabled={!!busy}
          />
          <Button
            label={t("reminders.all")}
            variant={dueOnly ? "secondary" : "primary"}
            onPress={() => setDueOnly(false)}
            disabled={!!busy}
          />
        </View>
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
        ) : !rows.length ? (
          <Text style={[styles.hint, textDir(rtl)]}>
            {t(dueOnly ? "reminders.noDue" : "reminders.empty")}
          </Text>
        ) : (
          rows.map((row) => (
            <CustomerReminderRow
              key={row.id}
              reminder={row}
              now={state.now}
              busy={!!busy}
              working={busy === row.id}
              deleted={deleted.includes(row)}
              error={error?.id === row.id ? error.text : null}
              isScrolling={() => moving.current}
              showVault
              onOpen={() => {
                void openCustomerReminder(row.id, row.owner_scope).catch(() => {
                  if (mounted.current)
                    setError({ id: row.id, text: t("reminders.unavailable") });
                });
              }}
              onDone={() => void change(row, "done")}
              onEdit={() => edit(row)}
              onDelete={() => {
                if (!working.current) setAsked({ row, question: deleteReminderQuestion(row) });
              }}
              onUndo={() => void change(row, "undo")}
            />
          ))
        )}
      </ScrollView>
      <RecordQuestion
        question={removal?.question ?? null}
        onKeep={() => setAsked(null)}
        onConfirm={() => {
          if (removal) void change(removal.row, "delete");
        }}
      />
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  body: { padding: 20, gap: 16 },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  filters: { gap: 12 },
});
