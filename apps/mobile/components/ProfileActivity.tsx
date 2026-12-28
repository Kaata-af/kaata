import { Ionicons } from "@expo/vector-icons";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { colors } from "../lib/colors";
import { bidiIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale, t } from "../lib/i18n";
import {
  faDigits,
  GREGORIAN_MONTHS_EN,
  GREGORIAN_MONTHS_FA,
  GREGORIAN_MONTHS_PS,
} from "../lib/jalali";
import {
  activityGrid,
  activityThrough,
  untilKabulMidnight,
  blankActivity,
  sameActivity,
  type ActivityCalendar,
} from "../lib/profile-activity";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { useOwnProfileActivity } from "../lib/use-own-profile-activity";
import { profileStyles } from "./ProfileIdentity";

const CELL = 12;
const CORNER = 2.5;
const STEP = 15;
const HEIGHT = 6 * STEP + CELL;
const MONTH_HEIGHT = typography.caption.lineHeight + space.xs;
const MONTH_WIDTH = 3 * STEP;
const LEGEND_LEVELS = colors.profileActivity;

function activityNumber(value: number, rtl: boolean) {
  return rtl ? faDigits(value) : String(value);
}

/** One shape for all days of a level. A view for each of the 365 days made the
 *  page slow to open and to scroll. */
function levelPaths(cells: ReturnType<typeof activityGrid>["cells"]) {
  const side = CELL - 1 - 2 * CORNER;
  const corner = (x: number, y: number) => `a${CORNER} ${CORNER} 0 0 1 ${x} ${y}`;
  const square = `h${side}${corner(CORNER, CORNER)}v${side}${corner(-CORNER, CORNER)}h${-side}${corner(-CORNER, -CORNER)}v${-side}${corner(CORNER, -CORNER)}z`;
  const paths = LEGEND_LEVELS.map(() => "");
  for (const { column, row, level } of cells)
    paths[level] += `M${column * STEP + 0.5 + CORNER} ${row * STEP + 0.5}${square}`;
  return paths;
}

function monthNames(cells: ReturnType<typeof activityGrid>["cells"], width: number) {
  const names: { month: number; left: number }[] = [];
  let lastMonth = -1;
  for (const cell of cells) {
    const month = new Date(cell.ms).getUTCMonth();
    if (month === lastMonth) continue;
    lastMonth = month;
    const left = Math.min(cell.column * STEP, width - MONTH_WIDTH);
    const previous = names.at(-1);
    if (previous && left - previous.left < MONTH_WIDTH) names.pop();
    names.push({ month, left });
  }
  return names;
}

/** Without a calendar the same squares stand empty and `note` takes the place
 *  of the day, so the card is as high before the answer as after it. */
const ActivityGrid = memo(
  function ActivityGrid({
    calendar,
    note,
  }: {
    calendar: ActivityCalendar | null;
    note?: ReactNode;
  }) {
    const rtl = useIsRTL();
    const locale = getLocale();
    const months =
      locale === "ps" ? GREGORIAN_MONTHS_PS : rtl ? GREGORIAN_MONTHS_FA : GREGORIAN_MONTHS_EN;
    const { cells, width, monthLabels, paths } = useMemo(() => {
      const { cells, columns } = activityGrid(calendar ?? blankActivity());
      const width = columns * STEP - (STEP - CELL);
      return { cells, width, monthLabels: monthNames(cells, width), paths: levelPaths(cells) };
    }, [calendar]);
    // A day keeps its date when a new day joins the year. Today until one is picked.
    const [picked, setPicked] = useState<string | null>(null);
    const found = picked ? cells.findIndex((cell) => cell.date === picked) : -1;
    const index = found < 0 ? cells.length - 1 : found;
    const selected = cells[index];
    const scroll = useRef<ScrollViewInstance>(null);
    const viewport = useRef(0);

    function move(by: -1 | 1) {
      const next = cells[index + by];
      if (!next) return;
      setPicked(next.date);
      // Offset 0 is the newest week: the chart is mirrored (see styles.mirrored).
      const fromEnd = width - next.column * STEP - viewport.current / 2;
      scroll.current?.scrollTo({
        x: Math.max(0, Math.min(width - viewport.current, fromEnd)),
        animated: false,
      });
    }

    function pickAt(x: number, y: number) {
      const row = Math.min(6, Math.floor(y / STEP));
      const cell = cells[Math.floor(x / STEP) * 7 + row - cells[0].row];
      if (cell) setPicked(cell.date);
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
              style={[styles.viewport, styles.mirrored]}
              contentContainerStyle={styles.chartContent}
              onLayout={(event) => {
                viewport.current = event.nativeEvent.layout.width;
              }}
            >
              <View style={[{ width }, styles.mirrored]}>
                <View style={styles.months}>
                  {monthLabels.map(({ month, left }) => (
                    <Text
                      key={left}
                      maxFontSizeMultiplier={1}
                      numberOfLines={1}
                      style={[styles.axis, { left, width: MONTH_WIDTH }]}
                    >
                      {months[month]}
                    </Text>
                  ))}
                </View>
                <Pressable
                  accessible={false}
                  disabled={!calendar}
                  onPress={({ nativeEvent }) =>
                    pickAt(nativeEvent.locationX, nativeEvent.locationY)
                  }
                >
                  <View pointerEvents="none">
                    <Svg width={width} height={HEIGHT} accessible={false}>
                      {paths.map((path, level) =>
                        path ? <Path key={level} d={path} fill={LEGEND_LEVELS[level]} /> : null,
                      )}
                      {calendar ? (
                        <Rect
                          x={selected.column * STEP + 0.5}
                          y={selected.row * STEP + 0.5}
                          width={CELL - 1}
                          height={CELL - 1}
                          rx={CORNER}
                          fill="none"
                          stroke={colors.profileActivityInk}
                          strokeWidth={1}
                        />
                      ) : null}
                    </Svg>
                  </View>
                </Pressable>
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
        <View style={styles.day}>
          <View
            collapsable={false}
            style={[styles.dayRow, rowDir(rtl), !calendar && styles.held]}
            pointerEvents={calendar ? "auto" : "none"}
            accessibilityElementsHidden={!calendar}
            importantForAccessibility={calendar ? "auto" : "no-hide-descendants"}
          >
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
              <Text numberOfLines={1} style={[textDir(rtl), styles.date]}>
                {date}
              </Text>
              <View style={[styles.level, rowDir(rtl)]}>
                <View
                  style={[styles.levelDot, { backgroundColor: LEGEND_LEVELS[selected.level] }]}
                />
                <Text numberOfLines={1} style={[textDir(rtl), styles.levelLabel]}>
                  {level}
                </Text>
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
          {calendar ? null : <View style={styles.note}>{note}</View>}
        </View>
      </>
    );
  },
  // The page reads others' profiles again every few seconds. Only a real change draws.
  (before, after) =>
    before.note === after.note &&
    (before.calendar && after.calendar
      ? sameActivity(before.calendar, after.calendar)
      : before.calendar === after.calendar),
);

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
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.7}
            style={[styles.summary, textDir(rtl)]}
          >
            {activeDays === undefined
              ? "\u00a0"
              : activeDays === 1
                ? t("profileActivity.day")
                : t("profileActivity.days", { days: activityNumber(activeDays, rtl) })}
          </Text>
        </View>
      </View>
      {children}
    </View>
  );
}

export function ProfileActivity({ calendar }: { calendar: ActivityCalendar }) {
  return (
    <ActivityCard activeDays={calendar.days.length}>
      <ActivityGrid calendar={calendar} />
    </ActivityCard>
  );
}

/** Stays in place while the page is covered or the answer is on its way. */
export function MyProfileActivity({ accountId, active }: { accountId: string; active: boolean }) {
  const { calendar: saved, failed, load } = useOwnProfileActivity(accountId, active);
  const today = blankActivity().end_date;
  const [, setDay] = useState(today);
  useEffect(() => {
    const check = () => setDay(blankActivity().end_date);
    const timer = setTimeout(check, untilKabulMidnight());
    const app = AppState.addEventListener("change", state => {
      if (state === "active") check();
    });
    return () => { clearTimeout(timer); app.remove(); };
  }, [today]);
  const calendar = useMemo(() => saved && activityThrough(saved, today), [saved, today]);
  return (
    <ActivityCard activeDays={calendar?.days.length}>
      <ActivityGrid
        calendar={calendar}
        note={
          calendar ? undefined : failed ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${t("profileActivity.loadFailed")} ${t("common.retry")}`}
              onPress={() => void load()}
              style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
            >
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.7}
                style={styles.hint}
              >
                {t("profileActivity.loadFailed")}
              </Text>
              <Text numberOfLines={1} style={styles.retryLabel}>
                {t("common.retry")}
              </Text>
            </Pressable>
          ) : (
            <Text accessibilityLiveRegion="polite" numberOfLines={1} style={styles.hint}>
              {t("common.loading")}
            </Text>
          )
        }
      />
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
  summary: {
    ...typography.bodySm,
    minHeight: typography.bodySm.lineHeight,
    color: colors.textSubtle,
  },
  figure: {
    padding: space.sm,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.profileActivityBorder,
    backgroundColor: colors.profileActivitySurface,
  },
  chart: { flexDirection: "row", gap: space.xs },
  // Mirrored twice, as an inverted list is: the days still run from left to
  // right, and the scroll position every chart starts with is today. The old
  // way drew last year first and jumped once the sizes were known.
  mirrored: { transform: [{ scaleX: -1 }] },
  // On a tablet the whole year fits, and stands beside the names of the days.
  chartContent: { paddingBottom: space.sm, flexGrow: 1, justifyContent: "flex-end" },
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
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.profileActivityBorder,
    borderRadius: radius.md,
  },
  dayRow: { alignItems: "center", minHeight: TOUCH_MIN },
  // Keeps its height for the day that will stand here.
  held: { opacity: 0 },
  note: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  retry: {
    alignSelf: "stretch",
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.md,
  },
  pressed: { opacity: 0.6 },
  retryLabel: { ...typography.labelBold, color: colors.textEmphasis },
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
  hint: { ...typography.hint, color: colors.textSubtle },
});
