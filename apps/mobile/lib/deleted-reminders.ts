// A reminder that was just deleted stays where it was, struck through, with Undo,
// until the page is visited again. Deleting only switches it off on this phone, so
// Undo switches on the same one, with the day it had.
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { readReminderSchedule, type CustomerReminder } from "./customer-reminders";
import type { RecordQuestion } from "./record-view";
import { formatReminderSchedule } from "./reminder-format";

/** In the order of the list, the deleted ones in their old place. */
export function withDeletedReminders(
  rows: readonly CustomerReminder[],
  deleted: readonly CustomerReminder[],
): CustomerReminder[] {
  return [...rows.filter((row) => !deleted.some((gone) => gone.id === row.id)), ...deleted].sort(
    (a, b) => a.next_due_at - b.next_due_at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

export function useDeletedReminders() {
  const [deleted, setDeleted] = useState<readonly CustomerReminder[]>([]);
  useFocusEffect(
    useCallback(() => {
      setDeleted((before) => (before.length ? [] : before));
    }, []),
  );
  return {
    deleted,
    isDeleted: (id: string) => deleted.some((row) => row.id === id),
    add: useCallback(
      (row: CustomerReminder) =>
        setDeleted((before) =>
          before.some(({ id }) => id === row.id) ? before : [...before, row],
        ),
      [],
    ),
    drop: useCallback(
      (id: string) => setDeleted((before) => before.filter((row) => row.id !== id)),
      [],
    ),
  };
}

export function deleteReminderQuestion(row: CustomerReminder): RecordQuestion {
  const schedule = readReminderSchedule(row);
  return {
    title: { key: "askDeleteReminder" },
    about: {
      lead: [
        { text: row.person_name },
        ...(schedule && schedule.kind !== "once"
          ? [{ text: formatReminderSchedule(schedule) }]
          : []),
      ],
      date: row.next_due_at,
      note: null,
    },
    body: [{ key: "canUndo" }],
    confirm: "delete",
    red: true,
    undo: true,
  };
}
