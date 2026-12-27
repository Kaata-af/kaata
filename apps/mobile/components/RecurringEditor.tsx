import { Ionicons } from "@expo/vector-icons";
import { useState, type ComponentProps } from "react";
import { Platform, Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { toAsciiDigits } from "../lib/digits";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale, t } from "../lib/i18n";
import { formatCalendarDate } from "../lib/jalali";
import { recurringCopy } from "../lib/recurring-copy";
import {
  isRecurringDate,
  isRecurringMonthEnd,
  localRecurringDate,
  nextRecurringDate,
  parseRecurringSchedule,
  type RecurringPattern,
  type RecurringSchedule,
} from "../lib/recurring-schedule";
import type { RecurringPlan } from "../lib/recurring-store";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { CalendarDayPicker } from "./CalendarDayPicker";
import { FormField, LTR_INPUT } from "./FormField";
import { OptionSheet } from "./OptionSheet";

type Frequency = RecurringPattern["frequency"] | "daily-accrual";
type Notification = "off" | "due" | "day-before";
const frequencies = ["daily", "weekly", "monthly", "yearly", "custom", "daily-accrual"] as const;
const notifications = ["off", "due", "day-before"] as const;
const frequencyKeys = {
  daily: "daily",
  weekly: "weekly",
  monthly: "monthly",
  yearly: "yearly",
  custom: "custom",
  "daily-accrual": "dailyAccrual",
} as const;
const notificationKeys = { off: "off", due: "due", "day-before": "dayBefore" } as const;
const intervalKeys = {
  daily: "intervalDaily",
  weekly: "intervalWeekly",
  monthly: "intervalMonthly",
  yearly: "intervalYearly",
} as const;

export type RecurringDraft = {
  frequency: Frequency;
  startDate: string;
  customDates: string[];
  interval: string;
  monthEnd: boolean;
  notification: Notification;
};

function readInterval(value: string): number | null {
  const digits = toAsciiDigits(value).trim();
  const interval = Number(digits);
  return /^\d+$/.test(digits) && Number.isSafeInteger(interval) && interval > 0 ? interval : null;
}

export function scheduleFromRecurringDraft(draft: RecurringDraft, amountMinor: number) {
  const { frequency, startDate, monthEnd, customDates } = draft;
  if (frequency === "daily-accrual")
    return parseRecurringSchedule({ mode: "daily-accrual", amountMinor, startDate, monthEnd });
  if (frequency === "custom") {
    const dates = [...customDates].sort();
    return parseRecurringSchedule({
      mode: "repeat",
      amountMinor,
      startDate: dates[0],
      pattern: { frequency, dates },
    });
  }
  const interval = readInterval(draft.interval);
  return interval === null
    ? null
    : parseRecurringSchedule({
        mode: "repeat",
        amountMinor,
        startDate,
        pattern: { frequency, interval, monthEnd },
      });
}

export function recurringDraftProblem(draft: RecurringDraft) {
  if (draft.frequency === "custom" && !draft.customDates.length) return "customDatesRequired";
  if (
    draft.frequency !== "custom" &&
    draft.frequency !== "daily-accrual" &&
    readInterval(draft.interval) === null
  )
    return "invalidInterval";
  return scheduleFromRecurringDraft(draft, 1) ? null : "invalidSchedule";
}

/** The day after a civil day. A saved plan starts again tomorrow at the earliest:
 * today would be due at once. */
export function dayAfterRecurring(day: string): string {
  const next = new Date(day + "T00:00:00Z");
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

type SavedRepeat = Pick<RecurringPlan, "schedule" | "notification" | "dueDate" | "today">;

/** What the form shows for a plan that exists: its next date, never one that has
 * passed. */
export function recurringDraftFromPlan(plan: SavedRepeat): RecurringDraft {
  const { schedule, dueDate, today, notification } = plan;
  const tomorrow = dayAfterRecurring(today);
  const next =
    dueDate && dueDate > today
      ? dueDate
      : // A custom plan that is finished has no next date.
        dueDate && nextRecurringDate(schedule, tomorrow);
  const pattern = schedule.mode === "repeat" ? schedule.pattern : null;
  const custom = pattern?.frequency === "custom";
  return {
    frequency: pattern ? pattern.frequency : "daily-accrual",
    startDate: next || tomorrow,
    customDates: custom && next ? pattern.dates.filter((date) => date >= next) : [],
    interval: String((pattern && !custom && pattern.interval) || 1),
    monthEnd:
      schedule.mode === "daily-accrual"
        ? !!schedule.monthEnd
        : pattern?.frequency === "monthly" && !!pattern.monthEnd,
    notification,
  };
}

/** Keep only dates and controls the person actually changed when a plan is refreshed. */
export function mergeRecurringDraft(
  seen: RecurringDraft,
  typed: RecurringDraft,
  fresh: SavedRepeat,
): RecurringDraft {
  const next = recurringDraftFromPlan(fresh);
  for (const key of ["frequency", "startDate", "interval", "monthEnd", "notification"] as const) {
    if (typed[key] !== seen[key]) Object.assign(next, { [key]: typed[key] });
  }
  if (JSON.stringify(typed.customDates) !== JSON.stringify(seen.customDates))
    next.customDates = typed.customDates;
  return next;
}

const countsMonths = (schedule: RecurringSchedule) =>
  schedule.mode === "daily-accrual" ||
  schedule.pattern.frequency === "monthly" ||
  schedule.pattern.frequency === "yearly";

/** The schedule and next date to save for a plan that exists. Months are counted
 * from the first date, so that a plan for the 31st, looked at in February, stays
 * one for the 31st as long as nobody picks another day. */
export function scheduleFromRecurringEdit(
  plan: SavedRepeat,
  draft: RecurringDraft,
  amountMinor: number,
): { schedule: RecurringSchedule; nextDate: string } | null {
  const chosen = scheduleFromRecurringDraft(draft, amountMinor);
  if (!chosen) return null;
  const nextDate = chosen.startDate;
  const shown = recurringDraftFromPlan(plan);
  if (
    nextDate === shown.startDate &&
    draft.monthEnd === shown.monthEnd &&
    countsMonths(chosen) &&
    countsMonths(plan.schedule)
  ) {
    const kept = parseRecurringSchedule({ ...chosen, startDate: plan.schedule.startDate });
    if (kept && nextRecurringDate(kept, nextDate) === nextDate) return { schedule: kept, nextDate };
  }
  return { schedule: chosen, nextDate };
}

function dateTime(day: string) {
  const [year, month, date] = day.split("-").map(Number);
  const local = new Date();
  local.setHours(12, 0, 0, 0);
  local.setFullYear(year, month - 1, date);
  return local.getTime();
}

export function formatRecurringDate(day: string) {
  return formatCalendarDate(dateTime(day), getLocale(), "gregorian");
}

export function RecurringEditor({
  value,
  onChange,
  disabled = false,
  defaultStartDate,
  onTyping,
  behindMore = false,
  editing,
}: {
  value: RecurringDraft | null;
  onChange: (value: RecurringDraft | null) => void;
  disabled?: boolean;
  defaultStartDate: string;
  /** True while a typed date is not chosen yet. */
  onTyping?: (typing: boolean) => void;
  /** Stand behind a "Show more" line of its own. A repeat that is on stays in
   * sight there as one line with its first date. */
  behindMore?: boolean;
  /** A plan that exists: it can't be switched off here, and its date is the next
   * one. `was` stands under a date that had to move. */
  editing?: { minimum: string; was?: string };
}) {
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  const c = recurringCopy[getLocale()];
  const [picker, setPicker] = useState<"frequency" | "notification" | null>(null);
  const [dateOpen, setDateOpen] = useState(false);
  const [more, setMore] = useState(false);
  const today = localRecurringDate();
  const minimum = editing?.minimum ?? today;
  const defaultDay =
    isRecurringDate(defaultStartDate) && defaultStartDate >= minimum ? defaultStartDate : minimum;

  function toggle(enabled: boolean) {
    if (disabled) return;
    setPicker(null);
    setDateOpen(false);
    onChange(
      enabled
        ? {
            frequency: "monthly",
            interval: "1",
            startDate: defaultDay,
            customDates: [],
            monthEnd: false,
            notification: "off",
          }
        : null,
    );
  }

  function patch(update: Partial<RecurringDraft>) {
    if (value && !disabled) onChange({ ...value, ...update });
  }

  function updateDates(dates: string[]) {
    const sorted = [...new Set(dates)].sort();
    patch({ customDates: sorted, startDate: sorted[0] ?? defaultDay, monthEnd: false });
  }

  const custom = value?.frequency === "custom";
  const monthEndAvailable = isRecurringMonthEnd(value?.startDate);
  const intervalKey =
    value && value.frequency !== "custom" && value.frequency !== "daily-accrual"
      ? intervalKeys[value.frequency]
      : null;

  const card = (
    <View style={s.card}>
      <View style={[s.toggleRow, rowDir(rtl)]}>
        <Ionicons name="repeat-outline" size={19} color={colors.textDefault} />
        <Text style={[s.title, s.grow, dir]}>{c.repeat}</Text>
        {!editing && (
          <Switch
            testID="recurring-repeat"
            accessibilityLabel={c.repeat}
            value={value !== null}
            disabled={disabled}
            trackColor={{ true: colors.textDefault }}
            thumbColor={Platform.OS === "android" ? colors.bgDefault : undefined}
            onValueChange={toggle}
          />
        )}
      </View>
      {value && (
        <View style={s.body}>
          {!editing && <Text style={[s.hint, dir]}>{c.reviewOnly}</Text>}
          <SelectField
            label={c.frequency}
            value={c[frequencyKeys[value.frequency]]}
            rtl={rtl}
            disabled={disabled}
            onPress={() => setPicker("frequency")}
          />
          {value.frequency === "daily-accrual" && (
            <Text style={[s.hint, dir]}>{c.accrualHint}</Text>
          )}
          {intervalKey && (
            <FormField
              label={c[intervalKey]}
              keyboardType="number-pad"
              calculatorPrecision={0}
              value={value.interval}
              onChangeText={(interval) => patch({ interval: toAsciiDigits(interval) })}
              maxLength={16}
              style={LTR_INPUT}
              editable={!disabled}
            />
          )}
          <Text style={[s.hint, dir]}>{c.datesHint}</Text>
          {custom ? (
            <>
              {value.customDates.map((day) => (
                <View key={day} style={[s.dateItem, rowDir(rtl)]}>
                  <Text style={[s.text, s.grow, dir]}>{formatRecurringDate(day)}</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${t("common.remove")} ${formatRecurringDate(day)}`}
                    style={s.remove}
                    disabled={disabled}
                    onPress={() => updateDates(value.customDates.filter((date) => date !== day))}
                  >
                    <Ionicons name="close" size={19} color={colors.textSubtle} />
                  </Pressable>
                </View>
              ))}
              <SelectField
                label={c.addDate}
                glyph="calendar-outline"
                rtl={rtl}
                disabled={disabled}
                expanded={dateOpen}
                onPress={() => setDateOpen(!dateOpen)}
              />
            </>
          ) : (
            <SelectField
              label={editing ? c.nextDate : c.firstDue}
              value={formatRecurringDate(value.startDate)}
              note={editing?.was}
              glyph="calendar-outline"
              rtl={rtl}
              disabled={disabled}
              expanded={dateOpen}
              onPress={() => setDateOpen(!dateOpen)}
            />
          )}
          {dateOpen && (
            <CalendarDayPicker
              value={dateTime(value.startDate)}
              calendar="gregorian"
              isRTL={rtl}
              disabled={disabled}
              minimum={dateTime(minimum)}
              onTyping={onTyping}
              onChange={(ms) => {
                const startDate = localRecurringDate(new Date(ms));
                const first = editing?.minimum ?? localRecurringDate();
                if (!isRecurringDate(startDate) || startDate < first || disabled) return;
                setDateOpen(false);
                if (custom) updateDates([...value.customDates, startDate]);
                else
                  patch({ startDate, monthEnd: value.monthEnd && isRecurringMonthEnd(startDate) });
              }}
            />
          )}
          {(value.frequency === "monthly" || value.frequency === "daily-accrual") && (
            <>
              <View style={[s.toggleRow, rowDir(rtl)]}>
                <Text style={[s.text, s.grow, dir]}>{c.monthEnd}</Text>
                <Switch
                  accessibilityLabel={c.monthEnd}
                  value={value.monthEnd}
                  disabled={disabled || !monthEndAvailable}
                  trackColor={{ true: colors.textDefault }}
                  thumbColor={Platform.OS === "android" ? colors.bgDefault : undefined}
                  onValueChange={(monthEnd) => patch({ monthEnd })}
                />
              </View>
              {!monthEndAvailable && <Text style={[s.hint, dir]}>{c.monthEndHint}</Text>}
            </>
          )}
          <SelectField
            label={c.notification}
            value={c[notificationKeys[value.notification]]}
            rtl={rtl}
            disabled={disabled}
            onPress={() => setPicker("notification")}
          />
          <OptionSheet
            isRTL={rtl}
            title={c.frequency}
            visible={!disabled && picker === "frequency"}
            options={frequencies.map((key) => ({ key, label: c[frequencyKeys[key]] }))}
            selected={value.frequency}
            onDismiss={() => setPicker(null)}
            onSelect={(key) => {
              const frequency = frequencies.find((item) => item === key);
              if (!frequency || disabled) return;
              setPicker(null);
              setDateOpen(false);
              patch({
                frequency,
                monthEnd:
                  value.monthEnd && (frequency === "monthly" || frequency === "daily-accrual"),
              });
            }}
          />
          <OptionSheet
            isRTL={rtl}
            title={c.notification}
            visible={!disabled && picker === "notification"}
            options={notifications.map((key) => ({ key, label: c[notificationKeys[key]] }))}
            selected={value.notification}
            onDismiss={() => setPicker(null)}
            onSelect={(key) => {
              const notification = notifications.find((item) => item === key);
              if (!notification || disabled) return;
              setPicker(null);
              patch({ notification });
            }}
          />
        </View>
      )}
    </View>
  );
  if (!behindMore) return card;
  const word = t(more ? "entry.more.hide" : "entry.more.show");
  const first = custom ? value.customDates[0] : value?.startDate;
  return (
    <View>
      {!more && value && (
        <View style={[s.toggleRow, rowDir(rtl)]}>
          <Ionicons name="repeat-outline" size={19} color={colors.textDefault} />
          <Text style={[s.text, s.grow, dir]}>
            {[
              c.repeat,
              c[frequencyKeys[value.frequency]],
              first && `${c.nextDue} ${formatRecurringDate(first)}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </View>
      )}
      <Pressable
        testID="recurring-more"
        accessibilityRole="button"
        accessibilityLabel={word}
        accessibilityState={{ expanded: more, disabled }}
        disabled={disabled}
        onPress={() => {
          setPicker(null);
          setDateOpen(false);
          setMore(!more);
        }}
        style={({ pressed }) => [s.more, rowDir(rtl), pressed && s.morePressed]}
      >
        <Text style={[s.moreText, dir]}>{word}</Text>
        <Ionicons name={more ? "chevron-up" : "chevron-down"} size={16} color={colors.textSubtle} />
      </Pressable>
      {more && card}
    </View>
  );
}

function SelectField({
  label,
  value,
  note,
  glyph = "chevron-down",
  rtl,
  disabled,
  expanded,
  onPress,
}: {
  label: string;
  value?: string;
  note?: string;
  glyph?: ComponentProps<typeof Ionicons>["name"];
  rtl: boolean;
  disabled: boolean;
  expanded?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityValue={value ? { text: note ? `${value}. ${note}` : value } : undefined}
      accessibilityState={{ disabled, expanded }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [s.select, rowDir(rtl), pressed && s.pressed]}
    >
      <View style={s.grow}>
        <Text style={[s.title, textDir(rtl)]}>{label}</Text>
        {value && <Text style={[s.hint, textDir(rtl)]}>{value}</Text>}
        {note && <Text style={[s.hint, textDir(rtl)]}>{note}</Text>}
      </View>
      <Ionicons name={glyph} size={17} color={colors.textSubtle} />
    </Pressable>
  );
}

const s = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    backgroundColor: colors.bgDefault,
    padding: space.md,
  },
  toggleRow: { minHeight: TOUCH_MIN, alignItems: "center", gap: space.sm },
  body: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
    gap: space.sm,
    paddingTop: space.md,
  },
  grow: { flex: 1, minWidth: 0 },
  title: { ...typography.label, color: colors.textEmphasis },
  text: { ...typography.body, color: colors.textDefault },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  select: {
    minHeight: TOUCH_MIN,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.sm,
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  pressed: { backgroundColor: colors.bgMuted },
  dateItem: {
    minHeight: TOUCH_MIN,
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  remove: { width: TOUCH_MIN, height: TOUCH_MIN, alignItems: "center", justifyContent: "center" },
  // The same line as in the form for a tally.
  more: {
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 8,
  },
  morePressed: { opacity: 0.6 },
  moreText: { ...typography.label, fontSize: 13, color: colors.textSubtle, flexShrink: 1 },
});
