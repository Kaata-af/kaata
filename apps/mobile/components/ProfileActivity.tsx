import { Ionicons } from "@expo/vector-icons";
import { useMemo, useRef, useState, type ReactNode } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
  type ScrollViewInstance,
} from "react-native";
import Svg, { Rect } from "react-native-svg";
import { colors } from "../lib/colors";
import { bidiIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale, t } from "../lib/i18n";
import {
  faDigits,
  GREGORIAN_MONTHS_EN,
  GREGORIAN_MONTHS_FA,
  GREGORIAN_MONTHS_PS,
} from "../lib/jalali";
import { activityGrid, type ActivityCalendar } from "../lib/profile-activity";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { useOwnProfileActivity } from "../lib/use-own-profile-activity";
import { Button } from "./Button";
import { LoadingIndicator } from "./LoadingIndicator";
import { profileStyles } from "./ProfileIdentity";

const CELL = 12;
const STEP = 15;
const HEIGHT = 6 * STEP + CELL;
const LEGEND_LEVELS = colors.profileActivity;

function ActivityGrid({ calendar }: { calendar: ActivityCalendar }) {
  const rtl = useIsRTL();
  const locale = getLocale();
  const months =
    locale === "ps" ? GREGORIAN_MONTHS_PS : rtl ? GREGORIAN_MONTHS_FA : GREGORIAN_MONTHS_EN;
  const { cells, columns } = useMemo(() => activityGrid(calendar), [calendar]);
  const width = columns * STEP - (STEP - CELL);
  const [index, setIndex] = useState(cells.length - 1);
  const selected = cells[index];
  const scroll = useRef<ScrollViewInstance>(null);
  const chartViewport = useRef(0);
  const chartContent = useRef(0);
  const aligned = useRef(false);
  const monthLabels = [];
  let lastMonth = -1;
  for (const cell of cells) {
    const month = new Date(cell.ms).getUTCMonth();
    if (month === lastMonth) continue;
    monthLabels.push({ month, column: cell.column });
    lastMonth = month;
  }
  if (monthLabels.length > 1 && monthLabels[1].column - monthLabels[0].column < 3)
    monthLabels.shift();

  function startAtLatest() {
    if (aligned.current || !chartViewport.current || !chartContent.current || !scroll.current)
      return;
    aligned.current = true;
    scroll.current.scrollToEnd({ animated: false });
  }

  function move(by: -1 | 1) {
    const next = index + by;
    if (!cells[next]) return;
    setIndex(next);
    const viewport = chartViewport.current;
    scroll.current?.scrollTo({
      x: Math.max(0, Math.min(width - viewport, cells[next].column * STEP - viewport / 2)),
      animated: false,
    });
  }

  const num = (value: number) => (rtl ? faDigits(value) : String(value));
  const day = new Date(selected.ms);
  const date = `${num(day.getUTCDate())} ${months[day.getUTCMonth()]} ${num(day.getUTCFullYear())}`;
  const detail = `${bidiIsolate(date)} · ${t(`profileActivity.level.${selected.level}`)}`;
  const weekdayLabels = [
    t("profileActivity.mon"),
    t("profileActivity.wed"),
    t("profileActivity.fri"),
  ];

  return (
    <>
      <Text style={[styles.summary, textDir(rtl)]}>
        {calendar.days.length === 1
          ? t("profileActivity.day")
          : t("profileActivity.days", { days: num(calendar.days.length) })}
      </Text>
      <View
        style={styles.chart}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <View style={styles.weekdays}>
          {weekdayLabels.map((name, position) => (
            <Text
              key={position}
              numberOfLines={1}
              maxFontSizeMultiplier={1}
              style={[styles.axis, { top: (position * 2 + 1) * STEP }]}
            >
              {name}
            </Text>
          ))}
        </View>
        <ScrollView
          ref={scroll}
          horizontal
          directionalLockEnabled
          nestedScrollEnabled
          showsHorizontalScrollIndicator
          style={styles.viewport}
          onLayout={(event) => {
            chartViewport.current = event.nativeEvent.layout.width;
            startAtLatest();
          }}
          onContentSizeChange={(size) => {
            chartContent.current = size;
            startAtLatest();
          }}
        >
          <View style={{ width }}>
            <View style={styles.months}>
              {monthLabels.map(({ month, column }) => (
                <Text
                  key={column}
                  maxFontSizeMultiplier={1}
                  numberOfLines={1}
                  style={[
                    styles.axis,
                    { left: Math.min(column * STEP, width - 3 * STEP), width: 3 * STEP },
                  ]}
                >
                  {months[month]}
                </Text>
              ))}
            </View>
            <Svg width={width} height={HEIGHT} accessible={false}>
              {cells.map((cell, position) => (
                <Rect
                  key={cell.date}
                  x={cell.column * STEP + 0.5}
                  y={cell.row * STEP + 0.5}
                  width={CELL - 1}
                  height={CELL - 1}
                  rx={2}
                  fill={LEGEND_LEVELS[cell.level]}
                  stroke={position === index ? colors.textEmphasis : undefined}
                  strokeWidth={1}
                  onPress={() => setIndex(position)}
                />
              ))}
            </Svg>
          </View>
        </ScrollView>
      </View>
      <View
        style={[styles.legend, rowDir(rtl)]}
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        <Text style={styles.axisText}>{t("profileActivity.less")}</Text>
        {LEGEND_LEVELS.map((backgroundColor) => (
          <View key={backgroundColor} style={[styles.swatch, { backgroundColor }]} />
        ))}
        <Text style={styles.axisText}>{t("profileActivity.more")}</Text>
      </View>
      <View style={[styles.day, rowDir(rtl)]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("profileActivity.previousDay")}
          accessibilityState={{ disabled: index === 0 }}
          disabled={index === 0}
          onPress={() => move(-1)}
          style={[styles.dayButton, index === 0 && styles.disabled]}
        >
          <Ionicons
            name={rtl ? "chevron-forward" : "chevron-back"}
            size={16}
            color={colors.textSubtle}
          />
        </Pressable>
        <Text style={[styles.detail, textDir(rtl)]} accessibilityLiveRegion="polite">
          {detail}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("profileActivity.nextDay")}
          accessibilityState={{ disabled: index === cells.length - 1 }}
          disabled={index === cells.length - 1}
          onPress={() => move(1)}
          style={[styles.dayButton, index === cells.length - 1 && styles.disabled]}
        >
          <Ionicons
            name={rtl ? "chevron-back" : "chevron-forward"}
            size={16}
            color={colors.textSubtle}
          />
        </Pressable>
      </View>
    </>
  );
}

function ActivityCard({ children }: { children: ReactNode }) {
  const rtl = useIsRTL();
  return (
    <View style={[profileStyles.group, styles.card]}>
      <Text accessibilityRole="header" style={[styles.title, textDir(rtl)]}>
        {t("profileActivity.title")}
      </Text>
      {children}
    </View>
  );
}

export function ProfileActivity({ calendar }: { calendar: ActivityCalendar }) {
  return (
    <ActivityCard>
      <ActivityGrid key={calendar.end_date} calendar={calendar} />
    </ActivityCard>
  );
}

export function MyProfileActivity({ accountId, active }: { accountId: string; active: boolean }) {
  const rtl = useIsRTL();
  const { value, busy, issue, load, change } = useOwnProfileActivity(accountId, active);
  if (!active || issue === "unsupported") return null;
  const label = t("profileActivity.share");
  return (
    <ActivityCard>
      {value ? (
        <>
          <ActivityGrid key={value.calendar.end_date} calendar={value.calendar} />
          <View style={styles.sharing}>
            <View style={[styles.setting, rowDir(rtl)]}>
              <Text style={[styles.settingLabel, textDir(rtl)]}>{label}</Text>
              <Switch
                value={value.enabled}
                onValueChange={(enabled) => void change(enabled)}
                accessibilityLabel={label}
                accessibilityHint={t("profileActivity.shareHint")}
                accessibilityState={{ checked: value.enabled, disabled: busy, busy }}
                disabled={busy}
                trackColor={{ false: colors.borderDefault, true: colors.textEmphasis }}
                thumbColor={colors.bgDefault}
              />
            </View>
            <Text style={[styles.hint, textDir(rtl)]}>{t("profileActivity.shareHint")}</Text>
          </View>
        </>
      ) : null}
      {issue ? (
        <View style={styles.issue}>
          <Text style={[styles.error, textDir(rtl)]} accessibilityRole="alert">
            {t(issue === "save" ? "profileActivity.saveFailed" : "profileActivity.loadFailed")}
          </Text>
          <Button label={t("common.retry")} variant="secondary" onPress={() => void load()} />
        </View>
      ) : !value ? (
        <View style={styles.issue} accessibilityLiveRegion="polite">
          <LoadingIndicator color={colors.textSubtle} />
          <Text style={[styles.hint, textDir(rtl)]}>{t("common.loading")}</Text>
        </View>
      ) : null}
    </ActivityCard>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.sm },
  title: { ...typography.title, color: colors.textEmphasis },
  summary: { ...typography.bodySm, color: colors.textSubtle },
  chart: { flexDirection: "row", gap: space.xs, marginTop: space.xs },
  weekdays: { position: "relative", width: 41, height: HEIGHT, marginTop: 17 },
  months: { position: "relative", height: 17 },
  axis: {
    position: "absolute",
    width: "100%",
    fontSize: 10,
    lineHeight: CELL,
    color: colors.textSubtle,
  },
  axisText: { ...typography.hint, color: colors.textSubtle },
  viewport: { flex: 1 },
  legend: { alignItems: "center", alignSelf: "flex-end", flexWrap: "wrap", gap: 4 },
  swatch: { width: CELL, height: CELL, borderRadius: 2 },
  day: {
    alignItems: "center",
    minHeight: TOUCH_MIN,
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
  },
  dayButton: {
    minWidth: TOUCH_MIN,
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
  },
  disabled: { opacity: 0.35 },
  detail: {
    ...typography.bodySm,
    color: colors.textDefault,
    flex: 1,
    textAlign: "center",
    paddingVertical: space.xs,
  },
  sharing: {
    borderTopColor: colors.borderSubtle,
    borderTopWidth: StyleSheet.hairlineWidth,
    marginTop: space.xs,
  },
  setting: {
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  settingLabel: { ...typography.labelBold, color: colors.textEmphasis, flex: 1 },
  hint: { ...typography.hint, color: colors.textSubtle },
  error: { ...typography.bodySm, color: colors.danger },
  issue: { alignItems: "center", gap: space.sm, paddingVertical: space.sm },
});
