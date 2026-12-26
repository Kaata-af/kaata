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
const MONTH_HEIGHT = typography.caption.lineHeight + space.xs;
const MONTH_WIDTH = 3 * STEP;
const LEGEND_LEVELS = colors.profileActivity;

function activityNumber(value: number, rtl: boolean) {
  return rtl ? faDigits(value) : String(value);
}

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
  const monthLabels: { month: number; left: number }[] = [];
  let lastMonth = -1;
  for (const cell of cells) {
    const month = new Date(cell.ms).getUTCMonth();
    if (month === lastMonth) continue;
    lastMonth = month;
    const left = Math.min(cell.column * STEP, width - MONTH_WIDTH);
    const previous = monthLabels.at(-1);
    if (previous && left - previous.left < MONTH_WIDTH) monthLabels.pop();
    monthLabels.push({ month, left });
  }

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

  const day = new Date(selected.ms);
  const date = [
    activityNumber(day.getUTCDate(), rtl),
    months[day.getUTCMonth()],
    activityNumber(day.getUTCFullYear(), rtl),
  ].join(" ");
  const level = t(`profileActivity.level.${selected.level}`);
  const weekdayLabels = [
    t("profileActivity.mon"),
    t("profileActivity.wed"),
    t("profileActivity.fri"),
  ];

  return (
    <>
      <View
        style={styles.figure}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <View style={styles.chart}>
          <View style={styles.weekdays}>
            {weekdayLabels.map((name, position) => (
              <Text
                key={position}
                numberOfLines={1}
                maxFontSizeMultiplier={1}
                style={[
                  styles.axis,
                  { top: (position * 2 + 1) * STEP + (CELL - typography.caption.lineHeight) / 2 },
                ]}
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
            contentContainerStyle={styles.chartContent}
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
                {monthLabels.map(({ month, left }) => (
                  <Text
                    key={left}
                    maxFontSizeMultiplier={1}
                    numberOfLines={1}
                    style={[
                      styles.axis,
                      { left, width: MONTH_WIDTH },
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
                    rx={2.5}
                    fill={LEGEND_LEVELS[cell.level]}
                    stroke={position === index ? colors.profileActivityInk : undefined}
                    strokeWidth={1}
                    onPress={() => setIndex(position)}
                  />
                ))}
              </Svg>
            </View>
          </ScrollView>
        </View>
        <View style={[styles.legend, rowDir(rtl)]}>
          <Text style={styles.hint}>{t("profileActivity.less")}</Text>
          {LEGEND_LEVELS.map((backgroundColor) => (
            <View key={backgroundColor} style={[styles.swatch, { backgroundColor }]} />
          ))}
          <Text style={styles.hint}>{t("profileActivity.more")}</Text>
        </View>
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
        <View
          style={styles.dayDetail}
          accessible
          accessibilityLabel={`${bidiIsolate(date)} · ${level}`}
          accessibilityLiveRegion="polite"
        >
          <Text style={[textDir(rtl), styles.date]}>{date}</Text>
          <View style={[styles.level, rowDir(rtl)]}>
            <View style={[styles.levelDot, { backgroundColor: LEGEND_LEVELS[selected.level] }]} />
            <Text style={[textDir(rtl), styles.levelLabel]}>{level}</Text>
          </View>
        </View>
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

function ActivityCard({ activeDays, children }: { activeDays?: number; children: ReactNode }) {
  const rtl = useIsRTL();
  return (
    <View style={[profileStyles.group, styles.card]}>
      <View style={[styles.header, rowDir(rtl)]}>
        <View
          style={styles.icon}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Ionicons name="calendar-outline" size={19} color={colors.profileActivityInk} />
        </View>
        <View style={styles.headerText}>
          <Text accessibilityRole="header" style={[styles.title, textDir(rtl)]}>
            {t("profileActivity.title")}
          </Text>
          {activeDays === undefined ? null : (
            <Text style={[styles.summary, textDir(rtl)]}>
              {activeDays === 1
                ? t("profileActivity.day")
                : t("profileActivity.days", { days: activityNumber(activeDays, rtl) })}
            </Text>
          )}
        </View>
      </View>
      {children}
    </View>
  );
}

export function ProfileActivity({ calendar }: { calendar: ActivityCalendar }) {
  return (
    <ActivityCard activeDays={calendar.days.length}>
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
    <ActivityCard activeDays={value?.calendar.days.length}>
      {value ? (
        <>
          <ActivityGrid key={value.calendar.end_date} calendar={value.calendar} />
          <View style={[styles.sharing, rowDir(rtl)]}>
            <View style={styles.headerText}>
              <Text style={[styles.settingLabel, textDir(rtl)]}>{label}</Text>
              <Text style={[styles.hint, textDir(rtl)]}>{t("profileActivity.shareHint")}</Text>
            </View>
            <Switch
              value={value.enabled}
              onValueChange={(enabled) => void change(enabled)}
              accessibilityLabel={label}
              accessibilityHint={t("profileActivity.shareHint")}
              accessibilityState={{ checked: value.enabled, disabled: busy, busy }}
              disabled={busy}
              trackColor={{ false: colors.borderDefault, true: colors.profileActivityInk }}
              thumbColor={colors.bgDefault}
            />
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
  card: { padding: space.md, gap: space.md },
  header: { alignItems: "center", gap: space.sm },
  headerText: { flex: 1, minWidth: 0 },
  icon: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    backgroundColor: colors.profileActivity[1],
    alignItems: "center",
    justifyContent: "center",
  },
  title: { ...typography.heading, color: colors.textEmphasis },
  summary: { ...typography.bodySm, color: colors.textSubtle },
  figure: {
    padding: space.sm,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.profileActivityBorder,
    backgroundColor: colors.profileActivitySurface,
  },
  chart: { flexDirection: "row", gap: space.xs },
  chartContent: { paddingBottom: space.sm },
  weekdays: { position: "relative", width: 45, height: HEIGHT, marginTop: MONTH_HEIGHT },
  months: { position: "relative", height: MONTH_HEIGHT },
  axis: {
    ...typography.caption,
    position: "absolute",
    width: "100%",
    color: colors.textSubtle,
  },
  viewport: { flex: 1, minWidth: 0 },
  legend: { alignItems: "center", alignSelf: "flex-end", flexWrap: "wrap", gap: space.xs },
  swatch: { width: CELL, height: CELL, borderRadius: 2 },
  day: {
    alignItems: "center",
    minHeight: TOUCH_MIN,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.profileActivityBorder,
    borderRadius: radius.md,
  },
  dayButton: {
    minWidth: TOUCH_MIN,
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
  },
  disabled: { opacity: 0.35 },
  dayDetail: { flex: 1, minWidth: 0, alignItems: "center", paddingVertical: space.xs },
  date: {
    ...typography.labelBold,
    color: colors.textDefault,
    textAlign: "center",
  },
  level: { alignItems: "center", justifyContent: "center", gap: space.xs, maxWidth: "100%" },
  levelDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.profileActivityBorder,
  },
  levelLabel: {
    ...typography.hint,
    color: colors.textSubtle,
    textAlign: "center",
    flexShrink: 1,
  },
  sharing: {
    borderTopColor: colors.borderSubtle,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: space.sm,
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  settingLabel: { ...typography.labelBold, color: colors.textEmphasis },
  hint: { ...typography.hint, color: colors.textSubtle },
  error: { ...typography.bodySm, color: colors.danger },
  issue: { alignItems: "center", gap: space.sm, paddingVertical: space.sm },
});
