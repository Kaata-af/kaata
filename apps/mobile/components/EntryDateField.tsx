import { ProtectedModal as Modal } from "./ProtectedModal";
import { Ionicons } from "@expo/vector-icons";
import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { useEffect, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { getAppLockPrivacy, useAppLockPrivacy } from "../lib/app-lock-privacy";
import { useCalendar } from "../lib/calendar";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { withEntryDay } from "../lib/entry-date";
import { fonts } from "../lib/fonts";
import { formatTime, formatTimestamp } from "../lib/format";
import { t } from "../lib/i18n";
import { radius, TOUCH_MIN, typography } from "../lib/tokens";
import { CalendarDayPicker } from "./CalendarDayPicker";
import { useSheetMotionPreference } from "./SheetBackdrop";

/** The parent owns the timestamp and the popup's open state. */
export function EntryDateField(props: {
  value: number;
  expanded: boolean;
  disabled?: boolean;
  onToggle: () => void;
  onChange: (timestamp: number) => void;
  /** The word stands inside the box, above the date, as in the form of a saved tally. */
  boxed?: boolean;
  /** Beside that word: what it was before. */
  was?: string | null;
  /** The word of the box. The popup keeps "Date and time". */
  boxLabel?: string;
}) {
  const primary = usePrimary();
  const calendar = useCalendar();
  const isRTL = useIsRTL();
  const reducedMotion = useSheetMotionPreference();
  const blocked = useAppLockPrivacy();
  const label = t("entry.date.label");
  const timeLabel = t("entry.time.label");
  const valueLabel = formatTimestamp(props.value, calendar);
  const latest = useRef(props);
  latest.current = props;
  const mounted = useRef(true);
  const closing = useRef(false);
  const generation = useRef(0);
  const timeRequest = useRef(0);
  const androidOpen = useRef(false);
  const typing = useRef(false);
  const [round, setRound] = useState(0);
  const dismissTime = () => {
    timeRequest.current++;
    if (androidOpen.current) {
      androidOpen.current = false;
      void DateTimePickerAndroid.dismiss("time").catch(() => undefined);
    }
  };
  const previous = useRef({ expanded: props.expanded, disabled: props.disabled, blocked });
  if (
    previous.current.expanded !== props.expanded ||
    previous.current.disabled !== props.disabled ||
    previous.current.blocked !== blocked
  ) {
    if (previous.current.expanded !== props.expanded) closing.current = false;
    previous.current = { expanded: props.expanded, disabled: props.disabled, blocked };
    generation.current++;
  }
  const request = generation.current;
  useEffect(() => {
    mounted.current = true;
    closing.current = false;
    return () => {
      mounted.current = false;
      closing.current = true;
      dismissTime();
    };
  }, []);
  useEffect(() => {
    if (!props.expanded || props.disabled || blocked) dismissTime();
  }, [props.expanded, props.disabled, blocked]);
  const dismiss = () => {
    if (
      !mounted.current ||
      request !== generation.current ||
      closing.current ||
      !latest.current.expanded
    )
      return;
    closing.current = true;
    dismissTime();
    latest.current.onToggle();
  };
  const toggle = () => {
    if (
      !mounted.current ||
      request !== generation.current ||
      latest.current.disabled ||
      getAppLockPrivacy()
    )
      return;
    if (latest.current.expanded) dismiss();
    else latest.current.onToggle();
  };
  const canChange = () =>
    mounted.current &&
    request === generation.current &&
    !closing.current &&
    latest.current.expanded &&
    !latest.current.disabled &&
    !getAppLockPrivacy();
  const chooseDay = (day: number) => {
    if (!canChange() || !Number.isFinite(day)) return;
    latest.current.onChange(withEntryDay(latest.current.value, day));
  };
  const chooseToday = () => {
    if (!canChange()) return;
    chooseDay(Date.now());
    // The calendar starts again: half a typed date is gone and this month shows.
    setRound((count) => count + 1);
  };
  const done = () => {
    // Without the keyboard a typed date is chosen, or the field says why not.
    if (typing.current) Keyboard.dismiss();
    else toggle();
  };
  const chooseTime = (selected: Date) => {
    if (!canChange() || !Number.isFinite(selected.getTime())) return;
    const next = new Date(latest.current.value);
    next.setHours(selected.getHours(), selected.getMinutes(), 0, 0);
    latest.current.onChange(next.getTime());
  };
  const pickTime = () => {
    if (!canChange() || androidOpen.current) return;
    const current = ++timeRequest.current;
    androidOpen.current = true;
    const finish = () => {
      if (current !== timeRequest.current) return;
      androidOpen.current = false;
      timeRequest.current++;
    };
    DateTimePickerAndroid.open({
      value: new Date(latest.current.value),
      mode: "time",
      is24Hour: false,
      positiveButton: { label: t("common.done") },
      negativeButton: { label: t("common.cancel") },
      onValueChange: (_, selected) => {
        if (current !== timeRequest.current || !androidOpen.current) return;
        finish();
        chooseTime(selected);
      },
      onDismiss: finish,
      onError: finish,
    });
  };

  return (
    <View>
      {props.boxed ? null : <Text style={[styles.label, textDir(isRTL)]}>{label}</Text>}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.boxLabel ?? label}
        accessibilityValue={{ text: valueLabel }}
        accessibilityHint={props.was ?? undefined}
        accessibilityState={{ expanded: props.expanded, disabled: !!props.disabled }}
        disabled={props.disabled}
        onPress={toggle}
        style={({ pressed }) => [
          styles.input,
          props.boxed && styles.box,
          rowDir(isRTL),
          props.disabled && styles.disabled,
          pressed && { backgroundColor: colors.bgMuted },
        ]}
      >
        {props.boxed ? (
          <View style={styles.boxWords}>
            <View style={[styles.boxTop, rowDir(isRTL)]}>
              <Text style={[styles.boxLabel, textDir(isRTL)]}>{props.boxLabel ?? label}</Text>
              {props.was ? (
                <Text style={[styles.was, textDir(isRTL), { textAlign: isRTL ? "left" : "right" }]} numberOfLines={1}>
                  {props.was}
                </Text>
              ) : null}
            </View>
            <Text style={[styles.boxValue, textDir(isRTL)]}>{valueLabel}</Text>
          </View>
        ) : (
          <>
            <Ionicons name="calendar-outline" size={20} color={colors.textSubtle} />
            <Text style={[styles.value, textDir(isRTL)]}>{valueLabel}</Text>
          </>
        )}
        <Ionicons
          name={props.expanded ? "chevron-up" : "chevron-down"}
          size={16}
          color={colors.textSubtle}
        />
      </Pressable>
      {props.expanded ? (
        <Modal
          visible
          transparent
          animationType={reducedMotion ? "none" : "fade"}
          presentationStyle="overFullScreen"
          statusBarTranslucent
          navigationBarTranslucent
          onRequestClose={dismiss}
        >
          <Pressable
            style={styles.backdrop}
            accessibilityRole="button"
            accessibilityLabel={t("common.close")}
            onPress={dismiss}
          />
          <SafeAreaView
            edges={["top", "bottom", "left", "right"]}
            style={styles.overlay}
            pointerEvents="box-none"
          >
            <View style={styles.popup} accessibilityViewIsModal onAccessibilityEscape={dismiss}>
              <View style={[styles.popupHeader, rowDir(isRTL)]}>
                <View style={styles.headerSide} pointerEvents="none" accessible={false} />
                <Text style={[textDir(isRTL), styles.popupTitle]} accessibilityRole="header">
                  {label}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("common.close")}
                  onPress={dismiss}
                  style={styles.headerSide}
                >
                  <Ionicons name="close" size={22} color={colors.textDefault} />
                </Pressable>
              </View>
              <ScrollView
                style={styles.popupScroll}
                contentContainerStyle={styles.picker}
                keyboardShouldPersistTaps="handled"
                bounces={false}
              >
                <CalendarDayPicker
                  key={round}
                  value={props.value}
                  calendar={calendar}
                  isRTL={isRTL}
                  // An entry can't be saved with an earlier date.
                  minimum={new Date(1970, 0, 2).getTime()}
                  disabled={props.disabled}
                  onChange={chooseDay}
                  onTyping={(value) => {
                    typing.current = value;
                  }}
                />
                <View style={styles.timeSection}>
                  <Text style={[styles.label, textDir(isRTL)]}>{timeLabel}</Text>
                  {Platform.OS === "android" ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={timeLabel}
                      accessibilityValue={{ text: formatTime(props.value) }}
                      accessibilityState={{ disabled: !!props.disabled }}
                      disabled={props.disabled}
                      onPress={pickTime}
                      style={({ pressed }) => [
                        styles.input,
                        rowDir(isRTL),
                        props.disabled && styles.disabled,
                        pressed && { backgroundColor: colors.bgMuted },
                      ]}
                    >
                      <Ionicons name="time-outline" size={20} color={colors.textSubtle} />
                      <Text style={[styles.value, textDir(isRTL)]}>{formatTime(props.value)}</Text>
                      <Ionicons
                        name={isRTL ? "chevron-back" : "chevron-forward"}
                        size={16}
                        color={colors.textSubtle}
                      />
                    </Pressable>
                  ) : (
                    <DateTimePicker
                      value={new Date(props.value)}
                      mode="time"
                      display="spinner"
                      themeVariant="light"
                      disabled={props.disabled}
                      accessibilityLabel={timeLabel}
                      onValueChange={(_, selected) => chooseTime(selected)}
                      style={styles.timePicker}
                    />
                  )}
                </View>
                <View style={[styles.actions, rowDir(isRTL)]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("person.date.today")}
                    accessibilityState={{ disabled: !!props.disabled }}
                    disabled={props.disabled}
                    onPress={chooseToday}
                    style={styles.action}
                  >
                    <Text style={[styles.actionText, primary.text]}>{t("person.date.today")}</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("common.done")}
                    accessibilityState={{ disabled: !!props.disabled }}
                    disabled={props.disabled}
                    onPress={done}
                    style={styles.action}
                  >
                    <Text style={[styles.actionText, primary.text]}>{t("common.done")}</Text>
                  </Pressable>
                </View>
              </ScrollView>
            </View>
          </SafeAreaView>
        </Modal>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  label: {
    ...typography.bodySm,
    fontFamily: fonts.sansMedium,
    color: colors.textDefault,
    marginBottom: 8,
  },
  input: {
    minHeight: TOUCH_MIN,
    alignItems: "center",
    gap: 12,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.sm,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  value: { ...typography.label, flex: 1, color: colors.textEmphasis },
  box: { minHeight: 56, borderRadius: radius.md, paddingVertical: 8 },
  boxWords: { flex: 1, minWidth: 0 },
  boxTop: { alignItems: "center", gap: 8 },
  boxLabel: { ...typography.hint, color: colors.textSubtle },
  was: { ...typography.hint, flex: 1, color: colors.textSubtle },
  boxValue: { ...typography.labelBold, color: colors.textEmphasis },
  backdrop: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: "rgba(0, 0, 0, 0.28)",
  },
  overlay: { flex: 1, alignItems: "center", justifyContent: "center", padding: 16 },
  popup: {
    width: "100%",
    maxWidth: 400,
    maxHeight: "100%",
    flexShrink: 1,
    backgroundColor: colors.bgDefault,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.sheet,
    overflow: "hidden",
  },
  popupHeader: {
    alignItems: "center",
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  popupTitle: {
    ...typography.label,
    flex: 1,
    minWidth: 0,
    textAlign: "center",
    color: colors.textEmphasis,
  },
  headerSide: {
    width: TOUCH_MIN,
    minHeight: TOUCH_MIN,
    minWidth: TOUCH_MIN,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  popupScroll: { flexShrink: 1 },
  picker: { padding: 8 },
  timeSection: { padding: 8, borderTopWidth: 1, borderTopColor: colors.borderSubtle },
  timePicker: { width: "100%", alignSelf: "center" },
  actions: { alignItems: "center", gap: 8, marginTop: 4 },
  action: {
    flex: 1,
    minHeight: TOUCH_MIN,
    minWidth: TOUCH_MIN,
    paddingHorizontal: 12,
    paddingVertical: 8,
    justifyContent: "center",
    alignItems: "center",
  },
  actionText: {
    ...typography.label,
    maxWidth: "100%",
    textAlign: "center",
  },
  disabled: { opacity: 0.5 },
});
