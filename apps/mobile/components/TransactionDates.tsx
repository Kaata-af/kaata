import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useCalendar, type Calendar } from "../lib/calendar";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale, t } from "../lib/i18n";
import {
  dateRangeBetween,
  formatDateRangeLabel,
  type TallyDateRange,
} from "../lib/tally-date-filter";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { BottomSheet } from "./BottomSheet";
import { Button } from "./Button";
import { CalendarDayPicker } from "./CalendarDayPicker";

export type TransactionPeriod = "all" | "today" | "month" | TallyDateRange;

// A cash transaction has no clock time. Use the ledger calendar with a pair of
// inclusive days so a range never silently drops a first/last day's records.
export function TransactionDates({
  value,
  onChange,
  calendar: calendarOverride,
}: {
  value: TransactionPeriod;
  onChange: (period: TransactionPeriod) => void;
  calendar?: Calendar;
}) {
  const primary = usePrimary();
  const rtl = useIsRTL();
  const preference = useCalendar();
  const calendar = calendarOverride ?? preference;
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState(Date.now);
  const [first, setFirst] = useState<number | null>(null);
  const [last, setLast] = useState<number | null>(null);
  const [typing, setTyping] = useState(false);
  const custom = typeof value === "object";
  const label = (range: TallyDateRange) => formatDateRangeLabel(range, getLocale(), calendar);
  const draft = first === null ? null : dateRangeBetween(first, last ?? first);
  function showPicker() {
    setAnchor(Date.now());
    setFirst(custom ? value.start : null);
    setLast(custom ? value.end - 1 : null);
    setOpen(true);
  }
  return (
    <View>
      <View style={[s.bar, rowDir(rtl)]}>
        {(["all", "today", "month"] as const).map((p) => (
          <Pressable
            key={p}
            accessibilityRole="button"
            accessibilityState={{ selected: value === p }}
            style={[s.preset, value === p && primary.fill]}
            onPress={() => onChange(p)}
          >
            <Text style={[s.option, value === p && s.selected]}>{t(`person.date.${p}`)}</Text>
          </Pressable>
        ))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("person.date.custom")}
          accessibilityState={{ selected: custom }}
          style={[s.icon, custom && primary.fill]}
          onPress={showPicker}
        >
          <Ionicons
            name="calendar-outline"
            color={custom ? colors.textInverted : colors.textDefault}
            size={20}
          />
        </Pressable>
      </View>
      {custom && (
        <Pressable accessibilityRole="button" onPress={showPicker} style={s.icon}>
          <Text style={s.option}>{label(value)}</Text>
        </Pressable>
      )}
      <BottomSheet
        title={t("person.date.custom")}
        visible={open}
        onDismiss={() => setOpen(false)}
        actions={[]}
      >
        <View style={s.body}>
          <Text style={[s.hint, textDir(rtl)]}>
            {t(
              first === null
                ? "person.date.pickStart"
                : last === null
                  ? "person.date.pickEnd"
                  : "person.date.rangeReady",
            )}
          </Text>
          {draft && <Text style={s.option}>{label(draft)}</Text>}
          <CalendarDayPicker
            isRTL={rtl}
            calendar={calendar}
            minimum={new Date(1900, 0, 1).getTime()}
            value={last ?? first ?? anchor}
            onChange={(day) => {
              if (first === null || last !== null) {
                setFirst(day);
                setLast(null);
              } else setLast(day);
            }}
            onTyping={setTyping}
          />
          <Button
            label={t("person.date.apply")}
            disabled={!draft || last === null || typing}
            fullWidth
            onPress={() => {
              if (draft && last !== null) {
                onChange(draft);
                setOpen(false);
              }
            }}
          />
        </View>
      </BottomSheet>
    </View>
  );
}

const s = StyleSheet.create({
  bar: {
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
    padding: space.xs,
    gap: space.xs,
  },
  preset: {
    flex: 1,
    paddingHorizontal: space.xs,
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.sm,
  },
  selected: { color: colors.textInverted },
  icon: {
    minWidth: TOUCH_MIN,
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.sm,
  },
  body: { padding: space.lg, gap: space.sm },
  option: { ...typography.bodySm, color: colors.textEmphasis, textAlign: "center" },
  hint: { ...typography.body, color: colors.textDefault },
});
