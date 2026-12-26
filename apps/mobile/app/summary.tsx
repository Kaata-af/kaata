import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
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
import { LoadingSkeleton } from "../components/LoadingSkeleton";
import type { DockScroll } from "../components/HomeTabBar";
import { OptionSheet } from "../components/OptionSheet";
import { ScreenHeader } from "../components/SettingsScreen";
import {
  businessSummary,
  collectionTrend,
  isMetal,
  monthlyPoints,
  periods,
  summaryRange,
  type Receipt,
  type ReportPeriod,
} from "../lib/business-summary";
import { summaryCopy } from "../lib/business-summary-copy";
import { billBookCopy } from "../lib/bill-book-copy";
import { cashCopy } from "../lib/cash-copy";
import { inventoryCopy, inventoryHomeCopy } from "../lib/inventory-copy";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { amountLabelWithCurrency, getCurrentCurrencyCode } from "../lib/currency";
import { isValidCurrencyCode } from "../lib/currency-scope";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { formatDate, formatTime, formatTimestamp } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import { faDigits, formatCalendarDate } from "../lib/jalali";
import { calendarDay } from "../lib/tally-date-filter";
import type { Calendar } from "../lib/calendar";
import { usePro } from "../lib/pro";
import { goldCheckoutRoute } from "../lib/gold-checkout-intent";
import { space, TOUCH_MIN, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import { formatTransactionAmount as amount, transactionTime } from "../lib/transaction-view";
import { useBusinessSummary } from "../lib/use-business-summary";

type Breakdown = ReturnType<typeof businessSummary>["breakdown"][number];
type Row = { key: string; book: Breakdown } | { key: string; receipt: Receipt };
const all = "all";

export default function SummaryScreen() {
  return <DashboardPage />;
}

export function DashboardPage({
  embedded = false,
  enabled = true,
  bottomClearance = 0,
  dockScroll,
  header,
  onSelectKaata,
}: {
  embedded?: boolean;
  enabled?: boolean;
  bottomClearance?: number;
  dockScroll?: DockScroll;
  header?: ReactNode;
  onSelectKaata?: (id: string) => void;
} = {}) {
  const primary = usePrimary();
  const activeMetric = { borderBottomColor: primary.color };
  const router = useRouter();
  const rtl = useIsRTL();
  const row = rowDir(rtl),
    dir = textDir(rtl);
  const { width, fontScale } = useWindowDimensions();
  const compact = width / fontScale < 360;
  const large = fontScale > 1.25;
  const locale = getLocale();
  const localDigits = (value: number) => (rtl ? faDigits(String(value)) : String(value));
  const copy = summaryCopy[locale];
  const trans = transactionCopy[locale];
  const params = useLocalSearchParams<{ currency?: string }>();
  const [currency, setCurrency] = useState(() =>
    !embedded && isValidCurrencyCode(params.currency) ? params.currency : getCurrentCurrencyCode(),
  );
  const gold = usePro();
  const [scope, setScope] = useState<string>();
  const combined = scope === all && gold.active;
  const [period, setPeriod] = useState<ReportPeriod>(embedded ? "last7" : "today");
  const monthly = period === "months";
  const { data, active, now, calendar, failed, refreshing, refresh } = useBusinessSummary(
    currency,
    scope === all && !combined ? undefined : scope,
    monthly,
    { enabled, watchChoices: !embedded },
  );
  const [picker, setPicker] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [byBook, setByBook] = useState(false);
  const [business, setBusiness] = useState<boolean>();
  const [side, setSide] = useState<"collect" | "pay">("collect");
  const [more, setMore] = useState(false);
  const [recent, setRecent] = useState(false);
  const [showCash, setShowCash] = useState(false);
  const canChoose = (data?.choices.length ?? 0) > 1 || !!data?.incomplete || combined;
  const selected = combined ? null : data?.books[0];
  // Embedded reports always refer to the home switcher's active Kaata or
  // to all accessible Kaatas. Only the standalone route can preview another.
  const selectScope = (next?: string) => {
    setPicker(false);
    if (next === all && !gold.active) {
      if (gold.ready) router.push(goldCheckoutRoute());
      return;
    }
    if (embedded && next !== undefined && next !== all) {
      // Drilling into a different Kaata in the aggregate report updates the
      // shared switcher too. Never display a second book under the old name.
      if (combined && gold.active) onSelectKaata?.(next);
      return;
    }
    setScope(next);
    setByBook(false);
    setExpanded(null);
  };
  const canOpen = (id: string) => id === active || (combined && (!embedded || !!onSelectKaata));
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
        ? businessSummary(data.books, data.currency, range, gold.active)
        : null,
    [data, combined, range, gold.active],
  );
  const sales =
    !!report?.hasTransactionsAccess &&
    (isMetal(currency) ||
      (business ??
        (report.businessTrend.some((point) => point.incoming > 0n || point.outgoing > 0n) ||
          !report.count)));
  const trend = useMemo(() => {
    if (!report) return [];
    const points = sales
      ? report.businessTrend
      : collectionTrend(report, range, period).map(({ start, total }) => ({
          start,
          incoming: total,
          outgoing: BigInt(0),
        }));
    return monthly ? monthlyPoints(points, calendar) : points;
  }, [report, range, period, sales, monthly, calendar]);
  const cashTrend = useMemo(() => {
    const points = report?.cashTrend ?? [];
    return monthly ? monthlyPoints(points, calendar) : points;
  }, [report, monthly, calendar]);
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
  if (!enabled) return null;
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
    if (!data || !report) return <LoadingSkeleton variant="dashboard" />;
    const unit = data.currency;
    const inActive = !combined && selected?.id === active;
    const bill = billBookCopy[locale];
    const cash = cashCopy[locale];
    const inventory = inventoryCopy[locale];
    const { drawer, bills, stock, customers } = report;
    const grossTone = stock.grossProfit === null || stock.grossProfit === 0n
      ? s.ink
      : stock.grossProfit < 0n ? s.red : s.green;
    const cashIn = drawer.received + drawer.income + drawer.exchangeIn;
    const cashOut = drawer.spent + drawer.lent + drawer.exchangeOut;
    const ranking = customers[side];
    const visibleSide = ranking.length ? side : side === "pay" ? "collect" : "pay";
    const ranked = customers[visibleSide];
    const actionIcon = (
      <Ionicons
        name={rtl ? "chevron-back" : "chevron-forward"}
        size={16}
        color={colors.textSubtle}
      />
    );
    const metal = isMetal(unit);
    const missing = report.missing || (combined && data.incomplete);
    // An unsynced shared account does not affect local sales. The balance
    // query already excludes those accounts from both totals and rankings.
    const unknownReceipts = missing && !report.count;
    const maxBalance = combined
      ? report.breakdown.reduce(
          (largest, book) => [book.collect, book.pay].reduce((a, b) => (a > b ? a : b), largest),
          BigInt(0),
        )
      : BigInt(0);
    const summaryLabel = combined ? copy.all : selected?.name;
    const showCurrencySelector = choices.length > 1;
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
      : [];
    const largest = categories.reduce(
      (max, item) => (item.value > max ? item.value : max),
      BigInt(0),
    );
    const canCompare = combined && !missing && maxBalance > 0;
    const title = (
      <View style={[s.title, row]}>
        <Ionicons name="storefront-outline" size={18} color={colors.textDefault} />
        <Text style={[s.heading, dir]} numberOfLines={2}>
          {summaryLabel && choices.length === 1 && choices[0] === unit
            ? amountLabelWithCurrency(summaryLabel, unit)
            : summaryLabel}
        </Text>
        {canChoose && <Ionicons name="chevron-down" size={17} color={colors.textDefault} />}
      </View>
    );
    const listHeader = (
      <View>
        <View style={[s.filters, row]}>
          {embedded ? (
            <View style={[s.pill, s.flex, row]} accessibilityRole="tablist">
              {[false, true].map((across) => {
                const chosen = across === combined;
                const locked = across && !gold.active;
                const label = across ? copy.allKaatas : copy.currentKaata;
                return (
                  <Pressable
                    key={String(across)}
                    testID={across ? "summary-all-kaatas" : "summary-current-kaata"}
                    accessibilityRole="tab"
                    accessibilityLabel={locked ? label + ", " + copy.gold : label}
                    hitSlop={{ top: 3, bottom: 3 }}
                    accessibilityState={{ selected: chosen }}
                    onPress={() => {
                      if (!chosen) selectScope(across ? all : undefined);
                    }}
                    style={[s.scope, row, chosen && primary.fill]}
                  >
                    <Text
                      style={[s.periodLabel, s.shrink, chosen && s.selectedLabel]}
                      numberOfLines={2}
                      adjustsFontSizeToFit
                    >
                      {label}
                    </Text>
                    {locked && (
                      <Ionicons name="lock-closed-outline" size={14} color={colors.textSubtle} />
                    )}
                  </Pressable>
                );
              })}
            </View>
          ) : canChoose ? (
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
          {showCurrencySelector ? (
            <CurrencySelector
              value={unit}
              compact
              allowedCurrencies={choices}
              onChange={(code) => {
                setCurrency(code);
                setExpanded(null);
              }}
            />
          ) : null}
        </View>
        {pendingSwitch ? (
          <LoadingSkeleton variant="dashboard" />
        ) : (
          <>
            {(missing || data.stale || refreshing) && (
              <Text accessibilityLiveRegion="polite" style={[s.sub, dir, s.gap]}>
                {missing ? copy.missing : refreshing ? copy.syncing : copy.stale}
              </Text>
            )}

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
                        key === period && primary.fill,
                        (large || compact) && s.largePeriod,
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
                        (unknownReceipts ? copy.missing : unit + " " + amount(report.total))
                      }
                      disabled={!report.hasTransactionsAccess}
                      accessibilityRole={report.hasTransactionsAccess ? "tab" : "text"}
                      accessibilityState={{ selected: !sales }}
                      onPress={() => setBusiness(false)}
                      style={[s.metric, !sales && activeMetric]}
                    >
                      <Text style={[s.section, dir, sales && s.muted]}>{copy.collections}</Text>
                      <Text
                        style={[s.total, compact && s.smallTotal, dir, sales && s.muted]}
                        testID="summary-total"
                        adjustsFontSizeToFit
                        numberOfLines={1}
                      >
                        {unknownReceipts ? "—" : amount(report.total)}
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
                      style={[s.metric, sales && activeMetric]}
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
                          {ltrIsolate(amount(net))}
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
                    monthly={monthly}
                  />
                )}
                {hasActivity && sales && (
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
                    {!!stock.books && sale > 0n && (
                      <View style={s.costs}>
                        <View style={[s.line, row]}>
                          <Text style={[s.sub, s.flex, dir]}>
                            {stock.grossEstimated && stock.grossProfit !== null
                              ? copy.grossProfitEstimated
                              : copy.grossProfit}
                          </Text>
                          <Text
                            style={[s.value, grossTone]}
                            adjustsFontSizeToFit
                            numberOfLines={1}
                            testID="summary-gross-profit"
                          >
                            {stock.grossProfit === null ? "—" : ltrIsolate(amount(stock.grossProfit))}
                          </Text>
                        </View>
                        {stock.grossProfit === null || stock.grossEstimated ? (
                          <Text style={[s.sub, dir]}>
                            {stock.grossProfit === null
                              ? copy.grossCostsMissing
                              : copy.historicalCosts}
                          </Text>
                        ) : null}
                      </View>
                    )}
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
                    {sales ? copy.noBusiness : unknownReceipts ? copy.noLocalPayments : copy.empty}
                  </Text>
                )}
                {sales && inActive && (
                  <Pressable
                    accessibilityRole="button"
                    style={[s.line, row, s.link]}
                    testID="summary-open-transactions"
                    onPress={() => router.push("/transactions")}
                  >
                    <Text style={[s.label, s.flex, dir]}>{trans.title}</Text>
                    {actionIcon}
                  </Pressable>
                )}
                {report.hasTransactionsAccess && !metal && (
                  <View style={s.panel} testID="summary-bills">
                    <Pressable
                      accessibilityRole={inActive ? "button" : "text"}
                      disabled={!inActive}
                      onPress={() => router.push("/bill-book")}
                      style={[s.line, row]}
                      testID="summary-open-bills"
                    >
                      <Text style={[s.section, s.flex, dir]}>{copy.bills}</Text>
                      <Text style={s.value}>{ltrIsolate(amount(bills.total))}</Text>
                      {inActive && actionIcon}
                    </Pressable>
                    {bills.rows.length > 0 ? (
                      <>
                        <FlowComparison
                          incoming={bills.paid}
                          outgoing={bills.due}
                          inLabel={bill.paid}
                          outLabel={copy.dueAtSale}
                          testID="summary-bill-chart"
                        />
                        <Pressable
                          accessibilityRole="button"
                          accessibilityState={{ expanded: recent }}
                          onPress={() => setRecent(!recent)}
                          style={[s.line, row, s.link]}
                          testID="summary-recent-bills"
                        >
                          <Text style={[s.sub, s.flex, dir]}>{copy.showBills}</Text>
                          <Text style={s.sub}>{localDigits(bills.rows.length)}</Text>
                          <Ionicons
                            name={recent ? "chevron-up" : "chevron-down"}
                            size={16}
                            color={colors.textSubtle}
                          />
                        </Pressable>
                        {recent &&
                          bills.rows.slice(0, 5).map((item) => (
                            <Pressable
                              key={item.book + item.id}
                              style={[s.line, row, s.link]}
                              disabled={!canOpen(item.book)}
                              accessibilityRole={canOpen(item.book) ? "button" : "text"}
                              onPress={() =>
                                item.book === active
                                  ? router.push({ pathname: "/bill-book", params: { id: item.id } })
                                  : selectScope(item.book)
                              }
                            >
                              <View style={s.flex}>
                                <Text style={[s.label, dir]} numberOfLines={1}>
                                  {item.name || bill.walkIn}
                                </Text>
                                <Text style={[s.sub, dir]} numberOfLines={1}>
                                  {(combined ? item.bookName + " · " : "") +
                                    formatDate(transactionTime(item.date))}
                                </Text>
                              </View>
                              <View style={s.shrink}>
                                <Text
                                  style={[s.barValue, s.intrinsic]}
                                  numberOfLines={1}
                                  adjustsFontSizeToFit
                                >
                                  {ltrIsolate(amount(item.value))}
                                </Text>
                                {item.due > 0n && (
                                  <Text style={[s.sub, dir, s.red]}>
                                    {copy.dueAtSale + " " + ltrIsolate(amount(item.due))}
                                  </Text>
                                )}
                              </View>
                              {canOpen(item.book) && actionIcon}
                            </Pressable>
                          ))}
                      </>
                    ) : (
                      <Text style={[s.sub, dir]}>{copy.noBills}</Text>
                    )}
                  </View>
                )}
              </>
            )}
            <View style={s.panel}>
              <View style={[s.line, row]}>
                <Text style={[s.section, s.flex, dir]}>
                  {missing ? copy.knownBalances : copy.balances}
                </Text>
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

              {ranked.length > 0 && (
                <View style={s.ranking} testID="summary-top-customers">
                  <View style={[s.line, row, s.wrap]}>
                    <Text style={[s.label, s.flex, dir]}>{copy.topCustomers}</Text>
                    <View style={[s.pill, row]}>
                      {(["collect", "pay"] as const).map((key) => (
                        <Pressable
                          accessibilityRole="tab"
                          accessibilityState={{
                            selected: visibleSide === key,
                            disabled: !customers[key].length,
                          }}
                          disabled={!customers[key].length}
                          key={key}
                          testID={"summary-top-" + key}
                          style={[s.chip, visibleSide === key && primary.fill]}
                          onPress={() => {
                            setSide(key);
                            setMore(false);
                          }}
                        >
                          <Text style={[s.sub, visibleSide === key && s.selectedLabel]}>
                            {key === "collect" ? copy.receivable : copy.payable}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                  {ranked.slice(0, more ? 10 : 3).map((item) => {
                    const share = Number((item.value * 1000n) / report[visibleSide]) / 10;
                    const label = (share === 0 ? "<0.1" : String(share)) + "%";
                    const actionable = canOpen(item.book);
                    return (
                      <Pressable
                        key={item.book + item.id}
                        style={[s.line, row, s.link]}
                        accessibilityRole={actionable ? "button" : "text"}
                        disabled={!actionable}
                        testID={"summary-customer-" + item.book + "-" + item.id}
                        onPress={() =>
                          item.book === active
                            ? router.push({
                                pathname: "/person/[id]",
                                params: { id: item.id, currency: unit },
                              })
                            : selectScope(item.book)
                        }
                      >
                        <View style={s.flex}>
                          <Text style={[s.label, dir]} numberOfLines={1}>
                            {item.name}
                          </Text>
                          {combined && (
                            <Text style={[s.sub, dir]} numberOfLines={1}>
                              {item.bookName}
                            </Text>
                          )}
                        </View>
                        <Text style={s.sub}>{ltrIsolate(rtl ? faDigits(label) : label)}</Text>
                        <Text
                          style={[
                            s.barValue,
                            visibleSide === "collect" ? s.green : s.red,
                            rtl && s.alignLeft,
                          ]}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                        >
                          {ltrIsolate(amount(item.value))}
                        </Text>
                        {actionable && actionIcon}
                      </Pressable>
                    );
                  })}
                  {ranked.length > 3 && (
                    <Pressable
                      style={[s.line, row, s.link]}
                      accessibilityRole="button"
                      accessibilityState={{ expanded: more }}
                      onPress={() => setMore(!more)}
                    >
                      <Text style={[s.sub, s.flex, dir]}>{more ? copy.less : copy.more}</Text>
                      <Ionicons
                        name={more ? "chevron-up" : "chevron-down"}
                        size={16}
                        color={colors.textSubtle}
                      />
                    </Pressable>
                  )}
                </View>
              )}
            </View>
            {!!drawer.books && (
              <View style={s.panel} testID="summary-cash">
                <View style={[s.line, row]}>
                  <Text style={[s.section, s.flex, dir]}>{cash.title}</Text>
                  <Text style={[s.sub, dir]}>{cash.net}</Text>
                  <Text
                    style={[s.value, cashIn > cashOut ? s.green : cashIn < cashOut ? s.red : s.ink]}
                    testID="summary-cash-net"
                    numberOfLines={1}
                    adjustsFontSizeToFit
                  >
                    {ltrIsolate(amount(cashIn - cashOut))}
                  </Text>
                </View>
                <FlowComparison
                  incoming={cashIn}
                  outgoing={cashOut}
                  inLabel={cash.cashIn}
                  outLabel={cash.cashOut}
                />
                {!hourly && cashTrend.length > 1 && cashIn + cashOut > 0n && (
                  <ActivityChart
                    key={JSON.stringify([scope, unit, period, range.start, "cash"])}
                    points={cashTrend}
                    paired
                    hourly={false}
                    unit={unit}
                    calendar={calendar}
                    monthly={monthly}
                    cashFlow
                  />
                )}
                <View style={[s.line, row]}>
                  <Text style={[s.sub, s.flex, dir]}>
                    {period === "yesterday" ? copy.cashThen : copy.cashToday}
                  </Text>
                  <Text
                    style={[s.value, dir]}
                    testID="summary-counted"
                    numberOfLines={1}
                    adjustsFontSizeToFit
                  >
                    {drawer.counts === drawer.books
                      ? ltrIsolate(amount(drawer.counted))
                      : cash.notCounted}
                  </Text>
                </View>
                {(drawer.review || report.review) && (
                  <Text style={[s.sub, dir]}>{cash.warning}</Text>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showCash }}
                  onPress={() => setShowCash(!showCash)}
                  style={[s.line, row, s.link]}
                  testID="summary-cash-details"
                >
                  <Text style={[s.sub, s.flex, dir]}>{showCash ? copy.less : copy.more}</Text>
                  <Ionicons
                    name={showCash ? "chevron-up" : "chevron-down"}
                    size={16}
                    color={colors.textSubtle}
                  />
                </Pressable>
                {showCash &&
                  (["received", "income", "exchangeIn", "spent", "lent", "exchangeOut"] as const)
                    .filter((kind) =>
                      (kind !== "exchangeIn" && kind !== "exchangeOut") || drawer[kind] > 0n,
                    )
                    .map((kind) => {
                      const incoming = kind === "income" || kind === "received" || kind === "exchangeIn";
                      return (
                        <View style={[s.line, row]} key={kind}>
                          <Text style={[s.sub, s.flex, dir]}>{cash[kind]}</Text>
                          <Text
                            style={[s.value, incoming ? s.green : s.red]}
                            testID={"summary-cash-" + kind}
                          >
                            {ltrIsolate(amount(drawer[kind]))}
                          </Text>
                        </View>
                      );
                    })}
              </View>
            )}
            {gold.active &&
              report.hasTransactionsAccess &&
              !metal &&
              (stock.out + stock.available > 0 || stock.soldLines > 0) && (
                <View style={s.panel} testID="summary-inventory">
                  <Pressable
                    accessibilityRole={inActive ? "button" : "text"}
                    disabled={!inActive}
                    onPress={() => router.push("/inventory")}
                    style={[s.line, row]}
                  >
                    <Text style={[s.section, s.flex, dir]}>{inventoryHomeCopy[locale].title}</Text>
                    {inActive && actionIcon}
                  </Pressable>
                  <View style={[s.line, row, s.wrap]}>
                    {[
                      [copy.available, stock.available],
                      [inventory.low, stock.low],
                      [inventory.out, stock.out],
                    ].map(([label, value]) => (
                      <View key={label} style={s.stat}>
                        <Text style={[s.sub, dir]}>{label}</Text>
                        <Text style={[s.section, dir]}>{localDigits(Number(value))}</Text>
                      </View>
                    ))}
                  </View>
                  {stock.sales > 0n && (
                    <View style={[s.line, row]}>
                      <Text style={[s.sub, s.flex, dir]}>{copy.stockSales}</Text>
                      <Text style={s.value} testID="summary-stock-sales">
                        {ltrIsolate(amount(stock.sales))}
                      </Text>
                    </View>
                  )}
                  <View style={s.costs}>
                    {(["onHand", "soldCost"] as const).map((key) => {
                      const valuation = key === "onHand";
                      if (!valuation && !stock.soldLines) return null;
                      const value = stock[key];
                      return (
                        <View key={key} style={[s.line, row]}>
                          <View style={s.flex}>
                            <Text style={[s.sub, dir]}>
                              {!valuation && stock.soldCostEstimated && value !== null
                                ? copy.soldCostEstimated
                                : copy[key]}
                            </Text>
                            {valuation && <Text style={[s.sub, dir]}>{copy.currentCost}</Text>}
                          </View>
                          <Text
                            style={s.value}
                            adjustsFontSizeToFit
                            numberOfLines={1}
                            testID={"summary-stock-" + key}
                          >
                            {value === null ? "—" : ltrIsolate(amount(value))}
                          </Text>
                        </View>
                      );
                    })}
                    {(stock.onHand === null || stock.soldCost === null) && (
                      <Text style={[s.sub, dir]}>{copy.checkCosts}</Text>
                    )}
                  </View>
                  {stock.products.length > 0 && (
                    <>
                      <Text style={[s.label, dir, s.gap]}>{copy.bestSellers}</Text>
                      {stock.products.slice(0, 3).map((item) => (
                        <View key={item.book + item.id} style={[s.line, row]}>
                          <View style={s.flex}>
                            <Text style={[s.label, dir]} numberOfLines={1}>
                              {item.name}
                            </Text>
                            {combined && (
                              <Text style={[s.sub, dir]} numberOfLines={1}>
                                {item.bookName}
                              </Text>
                            )}
                          </View>
                          <View style={[s.track, row]}>
                            <View
                              style={[
                                s.fill,
                                {
                                  width: percentage(item.value, stock.products[0].value),
                                  backgroundColor: colors.collectStrong,
                                },
                              ]}
                            />
                          </View>
                          <Text style={[s.sub, dir]}>{copy.salesCount(Number(item.value))}</Text>
                        </View>
                      ))}
                    </>
                  )}
                </View>
              )}
            {showPeriod && (
              <>
                {!sales && rows.length > 0 && (
                  <View style={[s.breakdown, s.line, row]}>
                    <Text style={[s.section, s.flex, dir]}>
                      {combined ? copy.breakdown : copy.payments}
                    </Text>
                    <Text style={[s.sub, dir]}>
                      {unknownReceipts ? "—" : copy.count(report.count)}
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
          {...dockScroll}
          data={pendingSwitch ? [] : rows}
          keyExtractor={(item) => item.key}
          ListHeaderComponent={listHeader}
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
                    {book.missing && !book.payments.length ? "—" : amount(book.total)}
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
                  <Text style={[s.sub, dir]}>{stamp}</Text>
                </View>
                <Text style={[s.value, s.green]} adjustsFontSizeToFit numberOfLines={1}>
                  {ltrIsolate(amount(receipt.amount_minor))}
                </Text>
              </View>
            );
          }}
        />
        {!embedded && (
          <OptionSheet
            visible={picker && canChoose}
            title={copy.book}
            isRTL={rtl}
            options={[
              { key: all, label: copy.all, hint: gold.active ? undefined : copy.gold },
              ...data.choices.map((book) => ({ key: book.id, label: book.name })),
            ]}
            selected={selected?.id ?? all}
            onSelect={selectScope}
            onDismiss={() => setPicker(false)}
          />
        )}
      </>
    );
  };
  if (embedded)
    return (
      <View style={s.page}>
        {header}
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
  monthly = false,
  cashFlow = false,
}: {
  points: Point[];
  hourly: boolean;
  unit: string;
  calendar: Calendar;
  paired: boolean;
  monthly?: boolean;
  cashFlow?: boolean;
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
    if (monthly)
      return formatCalendarDate(start, getLocale(), calendar).split(" ").slice(1).join(" ");
    if (!hourly) return formatDate(start);
    const end = new Date(start);
    end.setHours(end.getHours() + 4);
    return formatTime(start) + " – " + formatTime(end.getTime());
  };
  const tick = (start: number) => {
    const n = hourly
      ? String(new Date(start).getHours()).padStart(2, "0")
      : String(monthly ? calendarDay(start, calendar).month : calendarDay(start, calendar).day);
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
    <View
      style={s.chart}
      testID={cashFlow ? "cash-chart" : paired ? "sales-chart" : "collections-chart"}
    >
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
              testID={(cashFlow ? "summary-cash-bar-" : "summary-bar-") + i}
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
  scope: {
    flex: 1,
    minWidth: 0,
    minHeight: 38,
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
    borderRadius: 11,
    paddingHorizontal: 3,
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
  largePeriod: { flexBasis: "33%", flexGrow: 1 },
  periodLabel: { ...typography.bodySm, textAlign: "center", color: colors.textSubtle },
  selectedLabel: { color: colors.textInverted },
  line: { alignItems: "center", gap: 6 },
  label: { ...typography.label, color: colors.textDefault, flexShrink: 1 },
  section: { ...typography.labelBold, color: colors.textEmphasis },
  gap: { paddingVertical: space.sm },
  shrink: { flexShrink: 1 },
  panel: {
    gap: space.sm,
    marginTop: space.md,
    paddingTop: space.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderDefault,
  },
  ranking: { gap: space.xs, marginTop: space.sm },
  wrap: { flexWrap: "wrap" },
  pill: { borderRadius: 14, padding: 3, backgroundColor: colors.bgMuted },
  chip: {
    minHeight: 38,
    paddingHorizontal: space.sm,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 11,
  },
  link: { minHeight: TOUCH_MIN, paddingVertical: space.xs },
  stat: { flexGrow: 1, flexShrink: 1, minWidth: 76, gap: space.xs },
  costs: { backgroundColor: colors.bgMuted, borderRadius: 12, padding: space.sm, gap: space.xs },
  intrinsic: { width: "auto" },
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
