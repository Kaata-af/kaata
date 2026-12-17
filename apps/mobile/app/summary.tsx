import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FlowComparison } from "../components/FlowComparison";
import { Button } from "../components/Button";
import { CurrencySelector } from "../components/CurrencySelector";
import { EmptyState } from "../components/EmptyState";
import { OptionSheet } from "../components/OptionSheet";
import { ScreenHeader } from "../components/SettingsScreen";
import {
  businessSummary,
  collectionTrend,
  isMetal,
  periods,
  summaryRange,
  type Receipt,
  type ReportPeriod,
} from "../lib/business-summary";
import { summaryCopy } from "../lib/business-summary-copy";
import { colors } from "../lib/colors";
import { getCurrentCurrencyCode } from "../lib/currency";
import { isValidCurrencyCode } from "../lib/currency-scope";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { formatDate, formatTime, formatTimestamp } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import { faDigits } from "../lib/jalali";
import { calendarDay } from "../lib/tally-date-filter";
import type { Calendar } from "../lib/calendar";
import { usePro } from "../lib/pro";
import { space, TOUCH_MIN, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import { formatTransactionAmount as amount } from "../lib/transaction-view";
import { useBusinessSummary } from "../lib/use-business-summary";

type Breakdown = ReturnType<typeof businessSummary>["breakdown"][number];
type Row = { key: string; book: Breakdown } | { key: string; receipt: Receipt };
const all = "all";

export default function SummaryScreen() {
  return <DashboardPage />;
}

export function DashboardPage({
  embedded = false,
  bottomClearance = 0,
}: {
  embedded?: boolean;
  bottomClearance?: number;
} = {}) {
  const router = useRouter();
  const rtl = useIsRTL();
  const row = rowDir(rtl),
    dir = textDir(rtl);
  const { width, fontScale } = useWindowDimensions();
  const compact = width / fontScale < 360;
  const large = fontScale > 1.25;
  const locale = getLocale();
  const copy = summaryCopy[locale];
  const trans = transactionCopy[locale];
  const params = useLocalSearchParams<{ currency?: string }>();
  const [currency, setCurrency] = useState(() =>
    !embedded && isValidCurrencyCode(params.currency) ? params.currency : getCurrentCurrencyCode(),
  );
  const gold = usePro();
  const [scope, setScope] = useState<string>();
  const combined = scope === all && gold.active;
  const { data, now, calendar, failed, refreshing, refresh } = useBusinessSummary(
    currency,
    scope === all && !combined ? undefined : scope,
  );
  const [picker, setPicker] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [period, setPeriod] = useState<ReportPeriod>(embedded ? "last7" : "today");
  const [byBook, setByBook] = useState(false);
  const [business, setBusiness] = useState(false);
  const canChoose = (data?.choices.length ?? 0) > 1 || !!data?.incomplete || combined;
  const selected = combined ? null : data?.books[0];
  const choices = useMemo(() => [...new Set(data?.books.flatMap((b) => b.currencies))], [data]);
  useEffect(() => {
    // Changing books can leave a selected currency that the new book has
    // never used. Show its first available currency instead of empty totals.
    if (data?.currency === currency && choices.length && !choices.includes(currency))
      setCurrency(choices[0]);
  }, [currency, choices, data?.currency]);
  const range = useMemo(() => summaryRange(period, now, calendar), [period, now, calendar]);
  const report = useMemo(
    () =>
      data && (combined || data.books.length === 1)
        ? businessSummary(data.books, data.currency, range)
        : null,
    [data, combined, range],
  );
  const sales = !!report?.hasTransactionsAccess && (business || isMetal(currency));
  const trend = useMemo(() => {
    if (!report) return [];
    if (sales) return report.businessTrend;
    return collectionTrend(report, range, period).map(({ start, total }) => ({
      start,
      incoming: total,
      outgoing: BigInt(0),
    }));
  }, [report, range, period, sales]);
  const rows = useMemo(() => {
    const result: Row[] = [];
    if (sales || !report || !data || isMetal(data.currency)) return result;
    for (const book of report.breakdown) {
      if (combined) result.push({ key: book.id, book });
      if (!combined || book.id === expanded) {
        for (const receipt of book.payments)
          result.push({ key: book.id + receipt.source + receipt.id, receipt });
      }
    }
    return result;
  }, [report, data, combined, expanded, sales]);
  const content = () => {
    if (failed)
      return (
        <EmptyState
          title={copy.unavailable}
          isRTL={rtl}
          action={
            <Button
              label={t("common.retry")}
              onPress={() => {
                setScope(undefined);
                refresh();
              }}
              loading={refreshing}
            />
          }
        />
      );
    if (!data || !report) return <ActivityIndicator color={colors.textDefault} style={s.flex} />;
    const unit = data.currency;
    const metal = isMetal(unit);
    const missing = report.missing || (combined && data.incomplete);
    const waiting = missing && !report.count;
    const maxBalance = combined
      ? report.breakdown.reduce(
          (largest, book) => [book.collect, book.pay].reduce((a, b) => (a > b ? a : b), largest),
          BigInt(0),
        )
      : BigInt(0);
    const summaryLabel = combined ? copy.all : selected?.name;
    const pendingSwitch = currency !== unit || (choices.length > 0 && !choices.includes(unit));
    const { sale, income, purchase, expense } = report.transactions;
    const moneyIn = sale + income,
      moneyOut = purchase + expense;
    const net = moneyIn - moneyOut;
    const hourly = period === "today" || period === "yesterday";
    const showPeriod = !metal || sales;
    const hasActivity = sales ? moneyIn + moneyOut > 0 : report.count > 0;
    const showTrend = hasActivity && (hourly ? !sales : trend.length > 1);
    const categories: { label: string; value: bigint; cost?: boolean }[] = sales
      ? [
          { label: copy.sales, value: sale },
          { label: trans.income, value: income },
          { label: copy.purchases, value: purchase, cost: true },
          { label: copy.expenses, value: expense, cost: true },
        ]
      : [
          { label: copy.cash, value: report.cash },
          { label: copy.bank, value: report.bank },
        ];
    const largest = categories.reduce(
      (max, item) => (item.value > max ? item.value : max),
      BigInt(0),
    );
    const canCompare = combined && !missing && maxBalance > 0;
    const title = (
      <View style={[s.title, row]}>
        <Ionicons name="storefront-outline" size={18} color={colors.textDefault} />
        <Text style={[s.heading, dir]} numberOfLines={2}>
          {summaryLabel}
        </Text>
        {canChoose && <Ionicons name="chevron-down" size={17} color={colors.textDefault} />}
      </View>
    );
    const header = (
      <View>
        <View style={[s.filters, row]}>
          {canChoose ? (
            <Pressable
              accessibilityRole="button"
              accessibilityHint={copy.book}
              testID="summary-scope"
              style={s.flex}
              onPress={() => setPicker(true)}
            >
              {title}
            </Pressable>
          ) : (
            <View style={s.flex}>{title}</View>
          )}
          <CurrencySelector
            value={unit}
            compact
            allowedCurrencies={choices}
            onChange={(code) => {
              setCurrency(code);
              setExpanded(null);
            }}
          />
        </View>
        {pendingSwitch ? (
          <ActivityIndicator color={colors.textDefault} style={s.gap} />
        ) : (
          <>
            {(missing || data.stale || refreshing) && (
              <Text accessibilityLiveRegion="polite" style={[s.sub, dir, s.gap]}>
                {missing ? copy.missing : refreshing ? copy.syncing : copy.stale}
              </Text>
            )}

            <View style={s.balances}>
              <View style={[s.line, row]}>
                <Text style={[s.section, s.flex, dir]}>{copy.balances}</Text>
                {canCompare && (
                  <Pressable
                    accessibilityRole="button"
                    testID="summary-by-book"
                    accessibilityState={{ expanded: byBook }}
                    onPress={() => setByBook(!byBook)}
                    style={[s.line, row]}
                    hitSlop={10}
                  >
                    <Text style={[s.sub, dir]}>{copy.breakdown}</Text>
                    <Ionicons
                      name={byBook ? "chevron-up" : "chevron-down"}
                      size={15}
                      color={colors.textSubtle}
                    />
                  </Pressable>
                )}
              </View>
              <FlowComparison
                incoming={report.collect}
                outgoing={report.pay}
                inLabel={t("home.total.label.collect")}
                outLabel={t("home.total.label.pay")}
                incomplete={missing}
                testID="balance-chart"
              />
              {canCompare &&
                byBook &&
                report.breakdown.map((item) => (
                  <View key={item.id} style={s.byBook}>
                    <Text style={[s.label, dir]}>{item.name}</Text>
                    {(["collect", "pay"] as const).map((side) => {
                      const incoming = side === "collect";
                      const color = incoming ? colors.collectStrong : colors.payStrong;
                      const label = t(
                        incoming ? "home.total.label.collect" : "home.total.label.pay",
                      );
                      const value = amount(item[side]);
                      return (
                        <View
                          key={side}
                          style={[s.line, row]}
                          accessible
                          accessibilityLabel={label + " " + value}
                        >
                          <Ionicons
                            name={incoming ? "arrow-down" : "arrow-up"}
                            size={15}
                            color={color}
                          />
                          <View style={[s.track, row]}>
                            <View
                              style={[
                                s.fill,
                                {
                                  width: percentage(item[side], maxBalance),
                                  backgroundColor: color,
                                },
                              ]}
                            />
                          </View>
                          <Text
                            style={[s.barValue, { color }]}
                            adjustsFontSizeToFit
                            numberOfLines={1}
                          >
                            {ltrIsolate(value)}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                ))}
            </View>
            {showPeriod && (
              <>
                <View style={[s.periods, row]}>
                  {periods.map((key) => (
                    <Pressable
                      key={key}
                      accessibilityRole="button"
                      testID={"summary-" + key}
                      accessibilityState={{ selected: key === period }}
                      onPress={() => {
                        setPeriod(key);
                        setExpanded(null);
                      }}
                      style={[
                        s.period,
                        (key === "yesterday" || key === "month") && s.wide,
                        key === period && s.selected,
                        large && s.largePeriod,
                      ]}
                    >
                      <Text
                        style={[s.periodLabel, key === period && s.selectedLabel]}
                        numberOfLines={2}
                        adjustsFontSizeToFit
                      >
                        {copy[key]}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                <View style={[s.metrics, row]}>
                  {!metal && (
                    <Pressable
                      testID="summary-collections"
                      accessibilityLabel={
                        copy.received +
                        ", " +
                        (waiting ? copy.syncing : unit + " " + amount(report.total))
                      }
                      disabled={!report.hasTransactionsAccess}
                      accessibilityRole={report.hasTransactionsAccess ? "tab" : "text"}
                      accessibilityState={{ selected: !sales }}
                      onPress={() => setBusiness(false)}
                      style={[s.metric, !sales && s.activeMetric]}
                    >
                      <Text style={[s.section, dir, sales && s.muted]}>{copy.collections}</Text>
                      <Text
                        style={[s.total, compact && s.smallTotal, dir, sales && s.muted]}
                        testID="summary-total"
                        adjustsFontSizeToFit
                        numberOfLines={1}
                      >
                        {waiting ? "…" : amount(report.total)}
                      </Text>
                    </Pressable>
                  )}
                  {report.hasTransactionsAccess && (
                    <Pressable
                      testID="summary-sales"
                      disabled={metal}
                      accessibilityRole={metal ? "text" : "tab"}
                      accessibilityState={{ selected: sales }}
                      onPress={() => setBusiness(true)}
                      style={[s.metric, sales && s.activeMetric]}
                    >
                      <Text style={[s.section, dir, !sales && s.muted]}>{copy.business}</Text>
                      <View style={[s.line, row]}>
                        <Text style={[s.sub, dir]}>{trans.net}</Text>
                        <Text
                          style={[
                            s.total,
                            compact && s.smallTotal,
                            s.shrink,
                            dir,
                            !sales && s.muted,
                          ]}
                          testID="summary-net"
                          adjustsFontSizeToFit
                          numberOfLines={1}
                        >
                          {missing && moneyIn + moneyOut === BigInt(0)
                            ? "…"
                            : ltrIsolate(amount(net))}
                        </Text>
                      </View>
                    </Pressable>
                  )}
                </View>
                {report.hasTransactionsAccess && report.partialTransactions && (
                  <Text style={[s.sub, dir, s.gap]}>{copy.partial}</Text>
                )}
                {sales && report.review && (
                  <Text style={[s.sub, dir, s.gap]}>{trans.reviewHint}</Text>
                )}
                {sales && hasActivity && (
                  <FlowComparison
                    incoming={moneyIn}
                    outgoing={moneyOut}
                    inLabel={trans.moneyIn}
                    outLabel={trans.moneyOut}
                  />
                )}
                {showTrend && (
                  <ActivityChart
                    key={JSON.stringify([scope, unit, period, range.start, sales])}
                    points={trend}
                    hourly={hourly}
                    unit={unit}
                    calendar={calendar}
                    paired={sales}
                  />
                )}
                {hasActivity && (
                  <View style={s.categories}>
                    {categories.map(({ label, value, cost }) => (
                      <View
                        key={label}
                        style={[s.line, row]}
                        accessible
                        accessibilityLabel={label + " " + amount(value)}
                      >
                        <Text style={[s.category, dir]}>{label}</Text>
                        <View style={[s.track, row]}>
                          <View
                            style={[
                              s.fill,
                              {
                                width: largest > 0 ? percentage(value, largest) : "0%",
                                backgroundColor: cost ? colors.payStrong : colors.collectStrong,
                              },
                            ]}
                          />
                        </View>
                        <Text
                          style={[s.barValue, rtl && s.alignLeft]}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                        >
                          {amount(value)}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}
                {!sales && report.unclassified > 0 && (
                  <Excluded label={copy.unclassified} value={report.unclassified} />
                )}
                {!sales && report.pending > 0 && (
                  <Excluded label={copy.pending} value={report.pending} />
                )}
                {!hasActivity && (
                  <Text style={[s.empty, dir]}>
                    {missing ? copy.syncing : sales ? copy.noBusiness : copy.empty}
                  </Text>
                )}
                {!sales && rows.length > 0 && (
                  <View style={[s.breakdown, s.line, row]}>
                    <Text style={[s.section, s.flex, dir]}>
                      {combined ? copy.breakdown : copy.payments}
                    </Text>
                    <Text style={[s.sub, dir]}>
                      {waiting ? copy.syncing : copy.count(report.count)}
                    </Text>
                  </View>
                )}
              </>
            )}
          </>
        )}
      </View>
    );
    return (
      <>
        <FlatList
          data={pendingSwitch ? [] : rows}
          keyExtractor={(item) => item.key}
          ListHeaderComponent={header}
          contentContainerStyle={[
            s.body,
            embedded && { paddingBottom: space.xxxl + bottomClearance },
          ]}
          scrollIndicatorInsets={embedded ? { bottom: bottomClearance } : undefined}
          onRefresh={refresh}
          refreshing={refreshing}
          renderItem={({ item }) => {
            if ("book" in item) {
              const { book } = item;
              const open = book.id === expanded;
              return (
                <Pressable
                  accessibilityRole="button"
                  disabled={!book.payments.length}
                  accessibilityState={{ expanded: open, disabled: !book.payments.length }}
                  style={[s.entry, row]}
                  onPress={() => setExpanded(open ? null : book.id)}
                >
                  <View style={s.badge}>
                    <Ionicons name="storefront-outline" color={colors.textDefault} size={18} />
                  </View>
                  <Text style={[s.label, s.flex, dir]}>{book.name}</Text>
                  <Text style={s.value} adjustsFontSizeToFit numberOfLines={1}>
                    {book.missing && !book.payments.length ? "…" : amount(book.total)}
                  </Text>
                  <Ionicons
                    name={open ? "chevron-up" : "chevron-down"}
                    size={16}
                    color={book.payments.length ? colors.textSubtle : "transparent"}
                  />
                </Pressable>
              );
            }
            const { receipt } = item;
            const stamp =
              period === "today" || period === "yesterday"
                ? formatTime(receipt.occurred_at)
                : formatTimestamp(receipt.occurred_at, calendar);
            return (
              <View style={[s.entry, row, combined && (rtl ? s.insetRight : s.insetLeft)]}>
                <View style={s.flex}>
                  <Text style={[s.label, dir]}>{receipt.person}</Text>
                  <Text style={[s.sub, dir]}>
                    {receipt.method === "bank" ? copy.bank : copy.cash}
                    {rtl ? "، " : " · "}
                    {stamp}
                  </Text>
                </View>
                <Text style={[s.value, s.green]} adjustsFontSizeToFit numberOfLines={1}>
                  {ltrIsolate(amount(receipt.amount_minor))}
                </Text>
              </View>
            );
          }}
        />
        <OptionSheet
          visible={picker && canChoose}
          title={copy.book}
          isRTL={rtl}
          options={[
            { key: all, label: copy.all, hint: gold.active ? undefined : copy.gold },
            ...data.choices.map((book) => ({ key: book.id, label: book.name })),
          ]}
          selected={selected?.id ?? all}
          onSelect={(key) => {
            setPicker(false);
            if (key === all && !gold.active) {
              if (gold.ready) router.push("/pro");
              return;
            }
            setScope(key);
            setByBook(false);
            setExpanded(null);
          }}
          onDismiss={() => setPicker(false)}
        />
      </>
    );
  };
  if (embedded)
    return (
      <View style={s.page}>
        <Text accessibilityRole="header" style={[s.pageHeading, dir]}>
          {copy.title}
        </Text>
        {content()}
      </View>
    );
  return (
    <SafeAreaView style={s.page}>
      <ScreenHeader
        title={copy.title}
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))}
        isRTL={rtl}
      />
      {content()}
    </SafeAreaView>
  );
}

function percentage(value: bigint, max: bigint) {
  return ((Number(value) / Number(max)) * 100 + "%") as `${number}%`;
}

type Point = { start: number; incoming: bigint; outgoing: bigint };
const barHeight = 100;

function ActivityChart({
  points,
  hourly,
  unit,
  calendar,
  paired,
}: {
  points: Point[];
  hourly: boolean;
  unit: string;
  calendar: Calendar;
  paired: boolean;
}) {
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  const row = rowDir(rtl);
  const trans = transactionCopy[getLocale()];
  const [index, setIndex] = useState<number>();
  const high = (point: Point) => Math.max(Number(point.incoming), Number(point.outgoing));
  const peak = points.reduce((max, point) => (high(point) > high(max) ? point : max));
  const max = high(peak);
  const selected = points[index ?? -1] ?? peak;
  const interval = (start: number) => {
    if (!hourly) return formatDate(start);
    const end = new Date(start);
    end.setHours(end.getHours() + 4);
    return formatTime(start) + " – " + formatTime(end.getTime());
  };
  const tick = (start: number) => {
    const n = hourly
      ? String(new Date(start).getHours()).padStart(2, "0")
      : String(calendarDay(start, calendar).day);
    return rtl ? faDigits(n) : n;
  };
  const stride = Math.ceil(points.length / 8);
  const column = (value: bigint, color: string, active: boolean) => (
    <View
      style={[
        s.bar,
        {
          height: value > 0 ? Math.max(3, (barHeight * Number(value)) / max) : 2,
          backgroundColor: value > 0 ? color : colors.borderDefault,
          opacity: active || value === BigInt(0) ? 1 : 0.5,
        },
      ]}
    />
  );
  return (
    <View style={s.chart} testID={paired ? "sales-chart" : "collections-chart"}>
      <View style={[s.line, row, s.selection, paired && s.pairedSelection]}>
        <Text style={[s.sub, dir]}>{interval(selected.start)}</Text>
        <View style={[s.line, row, s.readout]}>
          <Text style={[s.smallValue, s.green]}>
            {ltrIsolate((paired ? "↓ " : unit + " ") + amount(selected.incoming))}
          </Text>
          {paired && (
            <Text style={[s.smallValue, s.red]}>
              {ltrIsolate("↑ " + amount(selected.outgoing))}
            </Text>
          )}
        </View>
      </View>
      <View style={[s.bars, row]}>
        {[0, 0.5, 1].map((step) => (
          <View key={step} style={[s.grid, { top: step * barHeight }]} />
        ))}
        {points.map((point, i) => {
          const active = point === selected;
          const label =
            interval(point.start) +
            ", " +
            (paired ? trans.moneyIn + " " : "") +
            unit +
            " " +
            amount(point.incoming) +
            (paired ? ", " + trans.moneyOut + " " + unit + " " + amount(point.outgoing) : "");
          return (
            <Pressable
              key={point.start}
              testID={"summary-bar-" + i}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={label}
              style={s.barSlot}
              onPress={() => setIndex(i)}
            >
              <View style={[s.pair, row]}>
                {column(point.incoming, colors.collectStrong, active)}
                {paired && column(point.outgoing, colors.payStrong, active)}
              </View>
              {i % stride === 0 && (
                <Text
                  style={[s.tick, active && s.ink]}
                  maxFontSizeMultiplier={1.3}
                  numberOfLines={1}
                >
                  {tick(point.start)}
                </Text>
              )}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function Excluded({ label, value }: { label: string; value: bigint }) {
  const rtl = useIsRTL();
  return (
    <View style={[s.line, s.gap, rowDir(rtl)]}>
      <Text style={[s.sub, s.flex, textDir(rtl)]}>{label}</Text>
      <Text style={s.sub}>{amount(value)}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  pageHeading: {
    ...typography.display,
    color: colors.textEmphasis,
    paddingHorizontal: space.lg,
    paddingTop: 12,
    paddingBottom: 6,
  },
  body: { paddingHorizontal: space.lg, paddingBottom: space.xxxl },
  filters: { alignItems: "center", gap: space.md, marginBottom: space.xs },
  title: { alignItems: "center", minHeight: TOUCH_MIN, gap: space.sm },
  heading: { ...typography.title, flexShrink: 1, color: colors.textEmphasis },
  flex: { flex: 1, minWidth: 0 },
  periods: {
    padding: 3,
    borderRadius: 14,
    backgroundColor: colors.bgMuted,
    flexWrap: "wrap",
  },
  period: {
    flexGrow: 1,
    flexBasis: 0,
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 11,
    paddingHorizontal: 2,
  },
  wide: { flexGrow: 1.35 },
  largePeriod: { flexBasis: "50%", flexGrow: 1 },
  selected: { backgroundColor: colors.actionPrimary },
  periodLabel: { ...typography.bodySm, textAlign: "center", color: colors.textSubtle },
  selectedLabel: { color: colors.textInverted },
  line: { alignItems: "center", gap: 6 },
  label: { ...typography.label, color: colors.textDefault, flexShrink: 1 },
  section: { ...typography.labelBold, color: colors.textEmphasis },
  gap: { paddingVertical: space.sm },
  shrink: { flexShrink: 1 },
  balances: { gap: space.sm, marginBottom: space.lg, marginTop: space.xs },
  byBook: { marginTop: space.sm, gap: space.xs },
  metrics: { marginBottom: space.md },
  metric: {
    flex: 1,
    minWidth: 0,
    paddingVertical: space.sm,
    gap: space.xs,
    justifyContent: "space-between",
    borderBottomWidth: 2,
    borderBottomColor: colors.borderSubtle,
  },
  activeMetric: { borderBottomColor: colors.actionPrimary },
  muted: { color: colors.textSubtle },
  total: { ...typography.numHero, fontSize: 21, lineHeight: 29, color: colors.textEmphasis },
  smallTotal: { fontSize: 18 },
  chart: { gap: space.sm },
  selection: { justifyContent: "space-between", flexWrap: "wrap", rowGap: space.xs },
  pairedSelection: { marginTop: space.md },
  readout: { flexWrap: "wrap", columnGap: space.md },
  smallValue: { ...typography.numMeta },
  bars: { height: barHeight + 30 },
  grid: {
    position: "absolute",
    left: 0,
    right: 0,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle,
  },
  barSlot: { flex: 1, alignItems: "center" },
  pair: {
    alignItems: "flex-end",
    justifyContent: "center",
    height: barHeight,
    width: "82%",
    maxWidth: 42,
    gap: 1,
  },
  bar: { flex: 1, maxWidth: 30, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  tick: {
    ...typography.caption,
    color: colors.textSubtle,
    textAlign: "center",
    width: 28,
    maxWidth: 28,
    position: "absolute",
    top: barHeight + space.xs,
  },
  categories: { marginTop: space.sm, gap: 10 },
  category: { ...typography.bodySm, width: "29%", color: colors.textDefault },
  track: { flex: 1, height: 6, backgroundColor: colors.bgMuted, borderRadius: 4 },
  fill: { borderRadius: 4 },
  barValue: { width: "34%", ...typography.numRow, textAlign: "right", color: colors.textEmphasis },
  alignLeft: { textAlign: "left" },
  empty: { ...typography.body, color: colors.textSubtle, paddingVertical: space.xl },
  breakdown: {
    marginTop: space.xl,
    paddingTop: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderDefault,
  },
  entry: {
    gap: space.sm,
    minHeight: 56,
    alignItems: "center",
    paddingVertical: space.sm,
    borderBottomColor: colors.borderSubtle,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  badge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.bgMuted,
  },
  insetLeft: { marginLeft: 42 },
  insetRight: { marginRight: 42 },
  red: { color: colors.payStrong },
  sub: { ...typography.bodySm, color: colors.textSubtle },
  value: { ...typography.numRow, maxWidth: "55%", color: colors.textEmphasis },
  green: { color: colors.collectStrong },
  ink: { color: colors.textDefault },
});
