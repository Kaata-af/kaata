import { Ionicons } from "@expo/vector-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { Calendar } from "../lib/calendar";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { ltrIsolate, rowDir, textDir } from "../lib/direction";
import { fonts } from "../lib/fonts";
import { getLocale, t } from "../lib/i18n";
import { faDigits, formatCalendarDate } from "../lib/jalali";
import {
  adjacentCalendarMonth,
  calendarDay,
  calendarMonthDays,
  localDayStart,
} from "../lib/tally-date-filter";
import { radius, TOUCH_MIN, typography } from "../lib/tokens";
import { maskTypedDate, parseTypedDate, typedDate, typedDateIsWhole } from "../lib/typed-date";

/** One day, typed as numbers or picked from a month grid in the app's calendar.
 *  Typing is for the paper book: an entry from years ago is far too many months
 *  away. The native date pickers only know the phone's calendar, so a Shamsi or
 *  Qamari user picked dates in Gregorian months they then saw written as Shamsi
 *  (audit #25). Same grid helpers and look as the tally date filter. */
export function CalendarDayPicker(props: {
  /** Any moment of the chosen day. */
  value: number;
  calendar: Calendar;
  isRTL: boolean;
  /** Days before this day are not offered. */
  minimum?: number;
  /** Days after this day are not offered. */
  maximum?: number;
  disabled?: boolean;
  /** The start of the chosen local day. */
  onChange: (day: number) => void;
  /** True while a typed date is not chosen yet. Save and Done wait for it, or
   *  they would quietly keep the old day. */
  onTyping?: (typing: boolean) => void;
}) {
  const primary = usePrimary();
  const locale = getLocale();
  const [month, setMonth] = useState(() => localDayStart(props.value));
  useEffect(() => setMonth(localDayStart(props.value)), [props.value, props.calendar]);
  const days = useMemo(() => calendarMonthDays(month, props.calendar), [month, props.calendar]);
  // Saturday first in Persian or a non-Gregorian calendar, as in the filter.
  const weekStart = locale !== "en" || props.calendar !== "gregorian" ? 6 : 1;
  const padding = days.length ? (new Date(days[0]).getDay() - weekStart + 7) % 7 : 0;
  const grid: (number | null)[] = [...Array.from({ length: padding }, () => null), ...days];
  while (grid.length % 7) grid.push(null);
  const label = (ms: number) => formatCalendarDate(ms, locale, props.calendar);
  const chosen = localDayStart(props.value);
  const today = localDayStart(Date.now());
  const minimum = props.minimum == null ? null : localDayStart(props.minimum);
  const maximum = props.maximum == null ? null : localDayStart(props.maximum);
  const canGoBack = minimum == null || (days[0] ?? month) > minimum;
  const canGoForward = maximum == null || (days.at(-1) ?? month) < maximum;
  const disabled = !!props.disabled;
  const digits = (text: string) => (locale !== "en" ? faDigits(text) : text);
  // What is being typed. Null shows the chosen day.
  const [typed, setTyped] = useState<string | null>(null);
  const [problem, setProblem] = useState<"typeInvalid" | "typeOutside" | null>(null);
  useEffect(() => {
    setTyped(null);
    setProblem(null);
  }, [props.value, props.calendar]);
  const typing = !!typed;
  const tell = useRef(props.onTyping);
  tell.current = props.onTyping;
  useEffect(() => {
    if (!typing) return;
    tell.current?.(true);
    return () => tell.current?.(false);
  }, [typing]);
  const example = ltrIsolate(digits(typedDate(today, props.calendar)));
  const choose = (text: string) => {
    const day = parseTypedDate(text, props.calendar);
    if (day == null) return setProblem("typeInvalid");
    if ((minimum != null && day < minimum) || (maximum != null && day > maximum))
      return setProblem("typeOutside");
    setTyped(null);
    setProblem(null);
    setMonth(day);
    if (day !== chosen) props.onChange(day);
  };
  const finish = () => {
    if (typed) choose(typed);
    else setTyped(null);
  };
  return (
    <View>
      <View style={[styles.typed, rowDir(props.isRTL)]}>
        <Text style={[styles.typedLabel, textDir(props.isRTL)]}>{t("person.date.type")}</Text>
        <TextInput
          testID="typed-date"
          accessibilityLabel={t("person.date.type")}
          style={[styles.typedInput, problem && { borderColor: colors.danger }]}
          keyboardType="number-pad"
          maxLength={10}
          selectTextOnFocus
          editable={!disabled}
          value={digits(typed ?? typedDate(chosen, props.calendar))}
          onChangeText={(value) => {
            const text = maskTypedDate(value);
            setTyped(text);
            setProblem(null);
            if (typedDateIsWhole(text)) choose(text);
          }}
          onBlur={finish}
          onSubmitEditing={finish}
        />
      </View>
      {problem ? (
        <Text
          style={[styles.hint, styles.problem, textDir(props.isRTL)]}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          {t(`person.date.${problem}`, { example })}
        </Text>
      ) : (
        // Nothing is chosen before the last number, so say that some are missing.
        !!typed && (
          <Text style={[styles.hint, textDir(props.isRTL)]}>
            {t("person.date.typeAll", { example })}
          </Text>
        )
      )}
      <View style={[styles.month, rowDir(props.isRTL)]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("person.date.previousMonth")}
          accessibilityState={{ disabled: !canGoBack || disabled }}
          disabled={!canGoBack || disabled}
          style={[styles.icon, !canGoBack && styles.off]}
          onPress={() => setMonth(adjacentCalendarMonth(month, -1, props.calendar))}
        >
          <Ionicons
            name={props.isRTL ? "chevron-forward" : "chevron-back"}
            size={20}
            color={colors.textEmphasis}
          />
        </Pressable>
        <Text style={styles.monthText}>
          {label(days[0] ?? month)
            .split(" ")
            .slice(1)
            .join(" ")}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("person.date.nextMonth")}
          accessibilityState={{ disabled: !canGoForward || disabled }}
          disabled={!canGoForward || disabled}
          style={[styles.icon, !canGoForward && styles.off]}
          onPress={() => setMonth(adjacentCalendarMonth(month, 1, props.calendar))}
        >
          <Ionicons
            name={props.isRTL ? "chevron-back" : "chevron-forward"}
            size={20}
            color={colors.textEmphasis}
          />
        </Pressable>
      </View>
      <View style={[styles.week, rowDir(props.isRTL)]}>
        {Array.from({ length: 7 }, (_, n) => (n + weekStart) % 7).map((day) => (
          <Text key={day} style={styles.weekday}>
            {t(`person.date.weekday.${day as 0 | 1 | 2 | 3 | 4 | 5 | 6}`)}
          </Text>
        ))}
      </View>
      {Array.from({ length: grid.length / 7 }, (_, week) => (
        <View key={week} style={[styles.week, rowDir(props.isRTL)]}>
          {grid.slice(week * 7, week * 7 + 7).map((day, column) => {
            if (day == null) return <View key={column} style={styles.day} />;
            const selected = day === chosen;
            const unavailable = (minimum != null && day < minimum) || (maximum != null && day > maximum);
            const number = calendarDay(day, props.calendar).day;
            return (
              <Pressable
                key={column}
                style={[
                  styles.day,
                  day === today && !selected && styles.today,
                  selected && primary.fill,
                  unavailable && styles.off,
                ]}
                accessibilityRole="button"
                accessibilityLabel={label(day)}
                accessibilityState={{ selected, disabled: unavailable || disabled }}
                disabled={unavailable || disabled}
                onPress={() => {
                  // Tapping the day that is chosen already also drops what was typed.
                  setTyped(null);
                  setProblem(null);
                  props.onChange(day);
                }}
              >
                <Text style={[styles.dayText, selected && { color: colors.textInverted }]}>
                  {locale !== "en" ? faDigits(number) : number}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  icon: {
    minWidth: TOUCH_MIN,
    minHeight: TOUCH_MIN,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  typed: { alignItems: "center", gap: 12, marginBottom: 4 },
  typedLabel: { ...typography.bodySm, flex: 1, minWidth: 0, color: colors.textSubtle },
  typedInput: {
    ...typography.body,
    width: 140,
    minHeight: TOUCH_MIN,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.sm,
    backgroundColor: colors.bgDefault,
    color: colors.textEmphasis,
    textAlign: "center",
    writingDirection: "ltr",
  },
  hint: { ...typography.caption, color: colors.textMuted, marginBottom: 4 },
  problem: { color: colors.danger },
  month: { alignItems: "center", justifyContent: "space-between" },
  monthText: {
    ...typography.body,
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
    textAlign: "center",
    fontFamily: fonts.sansSemi,
    color: colors.textEmphasis,
  },
  week: { flexDirection: "row", gap: 2 },
  weekday: {
    flex: 1,
    textAlign: "center",
    ...typography.caption,
    color: colors.textMuted,
    paddingVertical: 8,
  },
  day: {
    flex: 1,
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.sm,
    marginVertical: 1,
  },
  today: { borderWidth: 1, borderColor: colors.textSubtle },
  off: { opacity: 0.35 },
  dayText: { ...typography.body, color: colors.textEmphasis },
});
