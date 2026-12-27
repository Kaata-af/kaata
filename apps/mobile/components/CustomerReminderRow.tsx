import { useRef } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Button } from "./Button";
import { deletedWord, RecordActions, recordBarButton } from "./RecordActions";
import { dateInSentence } from "../lib/bidi";
import { colors } from "../lib/colors";
import { readReminderSchedule, type CustomerReminder } from "../lib/customer-reminders";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { formatTimestamp } from "../lib/format";
import { t } from "../lib/i18n";
import { formatReminderSchedule } from "../lib/reminder-format";
import { typography } from "../lib/tokens";

/** One reminder, with Edit and Delete as its last line. After deleting it stays
 *  in its place with Undo, so nothing in the list moves. */
export function CustomerReminderRow({
  reminder,
  now,
  busy,
  deleted = false,
  working = false,
  error,
  onOpen,
  onDone,
  onEdit,
  onDelete,
  onUndo,
  isScrolling,
  showVault = false,
}: {
  reminder: CustomerReminder;
  now: number;
  busy: boolean;
  deleted?: boolean;
  /** This one is being deleted or brought back. */
  working?: boolean;
  /** What went wrong with this one. */
  error?: string | null;
  onOpen?: () => void;
  onDone: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onUndo: () => void;
  isScrolling?: () => boolean;
  showVault?: boolean;
}) {
  const rtl = useIsRTL(),
    schedule = readReminderSchedule(reminder),
    due = reminder.next_due_at <= now,
    words = schedule ? formatReminderSchedule(schedule) : t("reminders.unavailable");
  // A deleted one keeps the height it had, so that the list below stays put.
  const height = useRef(0);
  const struck = deleted && styles.struck;
  const options = { about: `${reminder.person_name}, ${words}`, disabled: busy };
  return (
    <View
      style={[styles.row, deleted && { minHeight: height.current }]}
      onLayout={({ nativeEvent }) => {
        if (!deleted) height.current = nativeEvent.layout.height;
      }}
    >
      {onOpen ? (
        <Pressable
          accessibilityRole="button"
          disabled={busy || deleted}
          onPress={onOpen}
          style={styles.customer}
        >
          <Text style={[styles.name, textDir(rtl), struck]}>{reminder.person_name}</Text>
          {showVault && reminder.vault_name ? (
            <Text style={[styles.meta, textDir(rtl)]}>{reminder.vault_name}</Text>
          ) : null}
        </Pressable>
      ) : null}
      <Text style={[styles.schedule, textDir(rtl), struck]}>{words}</Text>
      {deleted ? null : (
        <Text style={[styles.meta, textDir(rtl)]}>
          {due
            ? t("reminders.due")
            : t("reminders.next", {
                date: dateInSentence(formatTimestamp(reminder.next_due_at), rtl),
              })}
        </Text>
      )}
      {due && !deleted ? (
        <View style={[styles.actions, rowDir(rtl)]}>
          <Button size="pill" label={t("reminders.markDone")} disabled={busy} onPress={onDone} />
        </View>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={[styles.error, textDir(rtl)]}>
          {error}
        </Text>
      ) : null}
      <View style={styles.bar}>
        <RecordActions
          place="inside"
          testID="reminder-actions"
          start={
            deleted
              ? recordBarButton({ action: "undo" }, onUndo, { ...options, busy: working })
              : schedule
                ? recordBarButton({ action: "edit" }, onEdit, options)
                : null
          }
          end={
            deleted
              ? deletedWord()
              : recordBarButton({ action: "delete" }, onDelete, { ...options, busy: working })
          }
          isScrolling={isScrolling}
        />
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  row: {
    paddingTop: 18,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderDefault,
  },
  customer: { minHeight: 44, justifyContent: "center" },
  name: { ...typography.title, color: colors.textEmphasis },
  schedule: { ...typography.bodySm, color: colors.textDefault },
  meta: { ...typography.caption, color: colors.textSubtle, marginTop: 6 },
  struck: { color: colors.textMuted, textDecorationLine: "line-through" },
  error: { ...typography.bodySm, color: colors.danger, marginTop: 12 },
  actions: { marginTop: 14 },
  // At the bottom also while a deleted one keeps its old height.
  bar: { flexGrow: 1, justifyContent: "flex-end", marginTop: 12 },
});
