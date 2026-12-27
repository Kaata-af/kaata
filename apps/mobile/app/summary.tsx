import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FlatList, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FlowComparison } from "../components/FlowComparison";
import { Button } from "../components/Button";
import { CurrencySelector } from "../components/CurrencySelector";
import { EmptyState } from "../components/EmptyState";
import { LoadingSkeleton } from "../components/LoadingSkeleton";
import type { DockScroll } from "../components/HomeTabBar";
import { OptionSheet } from "../components/OptionSheet";
import { ProfitDetails } from "../components/ProfitDetails";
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
  type TrendPoint as Point,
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
import { profitCopy } from "../lib/profit-copy";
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

// What stands around the figures. It stays in its place while other figures are
// read, a year can take seconds. No money and no customers in here: those go at
// once when somebody loses the right to see them.
type Frame = {
  books: { id: string; name: string }[];
  currencies: string[];
  canChoose: boolean;
  access: boolean;
  sales: boolean;
  profit: boolean;
  missing: boolean;
  stale: boolean;
  partial: boolean;
  review: boolean;
};

// The period somebody chose stays chosen, also after opening another Kaata.
const lastPeriod: { home: ReportPeriod; page: ReportPeriod } = { home: "last7", page: "today" };

// From this width on, all six periods stand in one row with each name on one line
// and at least 44 pt to tap. Below it they are two rows of three. Nothing scrolls,
// so the chosen one is always in sight.
const sixAcross: Record<ReturnType<typeof getLocale>, number> = { en: 436, fa: 334, ps: 390 };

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
  const { width, height, fontScale } = useWindowDimensions();
  const compact = width / fontScale < 360;
  const locale = getLocale();
  const localDigits = (value: number) => (rtl ? faDigits(String(value)) : String(value));
  const copy = summaryCopy[locale];
  const trans = transactionCopy[locale];
  const earned = profitCopy[locale];
  const params = useLocalSearchParams<{ currency?: string }>();
  const [currency, setCurrency] = useState(() =>
    !embedded && isValidCurrencyCode(params.currency) ? params.currency : getCurrentCurrencyCode(),
  );
  const gold = usePro();
  const [scope, setScope] = useState<string>();
  const combined = scope === all && gold.active;
  const place = embedded ? "home" : "page";
  const [period, setPeriod] = useState<ReportPeriod>(lastPeriod[place]);
  const monthly = period === "months" || period === "year";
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
  // Another period, Kaata or currency is still being read.
  const pending =
    !data ||
    !report ||
    data.currency !== currency ||
    (choices.length > 0 && !choices.includes(currency));
  const blank = useMemo(() => businessSummary([], currency, range), [currency, range]);
  const shown = pending ? blank : report;
  const frame = useRef<Frame | null>(null);
  const before = frame.current;
  const access = pending ? !!before?.access : report.hasTransactionsAccess;
  // Until somebody taps a tab, the one with something in it is open. Collections that
  // are open stay open while they have payments, or the page would turn over to the
  // other tab when a year's figures arrive.
  const collecting = !!before?.access && !before.sales;
  const sales =
    access &&
    (isMetal(currency) ||
      (business ??
        (pending
          ? !!before?.sales
          : !report.count ||
            (!collecting &&
              report.businessTrend.some((point) => point.incoming > 0n || point.outgoing > 0n)))));
  if (!pending)
    frame.current = {
      books: data.choices,
      currencies: choices,
      canChoose: data.choices.length > 1 || data.incomplete || combined,
      access,
      sales,
      profit: !!report.profit,
      missing: report.missing || (combined && data.incomplete),
      stale: data.stale,
      partial: access && report.partialTransactions,
      review: report.review,
    };
  const around = frame.current;
  const canChoose = combined || !!around?.canChoose;
  const trend = useMemo(() => {
    const points =
      sales && !pending
        ? shown.businessTrend
        : collectionTrend(shown, range, period).map(({ total, ...point }) => ({
            ...point,
            incoming: total,
            outgoing: BigInt(0),
          }));
    return monthly ? monthlyPoints(points, calendar) : points;
  }, [shown, pending, range, period, sales, monthly, calendar]);
  const cashTrend = useMemo(() => {
    const points = report?.cashTrend ?? [];
    return monthly ? monthlyPoints(points, calendar) : points;
  }, [report, monthly, calendar]);
  const rows = useMemo(() => {
    const result: Row[] = [];
    if (sales || pending || !report || isMetal(currency)) return result;
    for (const book of report.breakdown) {
      if (combined) result.push({ key: book.id, book });
      if (!combined || book.id === expanded) {
        for (const receipt of book.payments)
          result.push({ key: book.id + receipt.source + receipt.id, receipt });
      }
    }
    return result;
  }, [report, pending, currency, combined, expanded, sales]);
  // The page keeps its length while it waits, or a page that was scrolled a little
  // would slide down under the finger.
  const length = useRef(0);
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
    if (pending && !around && !embedded) return <LoadingSkeleton variant="dashboard" />;
    const unit = currency;
    const inActive = !combined && selected?.id === active;
    const bill = billBookCopy[locale];
    const cash = cashCopy[locale];
    const inventory = inventoryCopy[locale];
    const { drawer, bills, stock, customers } = shown;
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
    const missing = !!around?.missing;
    const stale = !!around?.stale;
    // An unsynced shared account does not affect local sales. The balance
    // query already excludes those accounts from both totals and rankings.
    const unknownReceipts = missing && !shown.count;
    const maxBalance = combined
      ? shown.breakdown.reduce(
          (largest, book) => [book.collect, book.pay].reduce((a, b) => (a > b ? a : b), largest),
          BigInt(0),
        )
      : BigInt(0);
    const target = scope && scope !== all ? scope : active;
    const summaryLabel = combined
      ? copy.all
      : (selected?.name ?? around?.books.find((book) => book.id === target)?.name);
    const currencies = around?.currencies ?? [];
    const yearName = copy.yearName(localDigits(calendarDay(now, calendar).year));
    const oneRow = width / fontScale >= sixAcross[locale];
    const { sale, income, purchase, expense } = shown.transactions;
    const { commission, profit } = shown;
    const moneyIn = sale + income + commission,
      moneyOut = purchase + expense;
    const hourly = period === "today" || period === "yesterday";
    const showPeriod = !metal || sales;
    const hasActivity = sales ? moneyIn + moneyOut > 0 : shown.count > 0;
    const showTrend = (hasActivity || pending) && (hourly ? !sales : trend.length > 1);
    const categories: { label: string; value: bigint; cost?: boolean }[] = sales
      ? [
          { label: copy.sales, value: sale },
          { label: trans.income, value: income },
          ...(commission > 0n ? [{ label: earned.commission, value: commission }] : []),
          { label: copy.purchases, value: purchase, cost: true },
          { label: copy.expenses, value: expense, cost: true },
        ]
      : [];
    const largest = categories.reduce(
      (max, item) => (item.value > max ? item.value : max),
      BigInt(0),
    );
    const loading = {
      accessible: true,
      accessibilityRole: "progressbar",
      accessibilityLabel: t("common.loading"),
      accessibilityState: { busy: true },
    } as const;
    const canCompare = combined && !missing && maxBalance > 0;
    const title = (
      <View style={[s.title, row]}>
        <Ionicons name="storefront-outline" size={18} color={colors.textDefault} />
        <Text style={[s.heading, dir]} numberOfLines={2}>
          {summaryLabel && currencies.length === 1 && currencies[0] === unit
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
          {currencies.length > 1 ? (
            <CurrencySelector
              value={unit}
              compact
              allowedCurrencies={currencies}
              onChange={(code) => {
                setCurrency(code);
                setExpanded(null);
              }}
            />
          ) : null}
        </View>
        {(missing || stale || refreshing) && (
          <Text accessibilityLiveRegion="polite" style={[s.sub, dir, s.gap]}>
            {missing ? copy.missing : refreshing ? copy.syncing : copy.stale}
          </Text>
        )}

        {showPeriod && (
          <View style={[s.periods, row]}>
            {periods.map((key) => (
              <Pressable
                key={key}
                accessibilityRole="button"
                accessibilityLabel={key === "year" ? copy.year + ", " + yearName : undefined}
                testID={"summary-" + key}
                accessibilityState={{ selected: key === period }}
                onPress={() => {
                  lastPeriod[place] = key;
                  setPeriod(key);
                  setExpanded(null);
                }}
                style={[
                  s.period,
                  oneRow ? (key === "yesterday" || key === "month") && s.wide : s.third,
                  key === period && primary.fill,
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
        )}
        {!around ? (
          <LoadingSkeleton variant="dashboard" style={s.skeleton} />
        ) : (
          <>
            {showPeriod && (
              <>
                <View style={[s.metrics, row]}>
                  {!metal && (
                    <Pressable
                      testID="summary-collections"
                      accessibilityLabel={
                        copy.received +
                        ", " +
                        (pending
                          ? t("common.loading")
                          : unknownReceipts
                            ? copy.missing
                            : unit + " " + amount(shown.total))
                      }
                      disabled={!access}
                      accessibilityRole={access ? "tab" : "text"}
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
                        {pending ? "…" : unknownReceipts ? "—" : amount(shown.total)}
                      </Text>
                    </Pressable>
                  )}
                  {access && (
                    <Pressable
                      testID="summary-sales"
                      accessibilityLabel={
                        pending ? copy.business + ", " + t("common.loading") : undefined
                      }
                      disabled={metal}
                      accessibilityRole={metal ? "text" : "tab"}
                      accessibilityState={{ selected: sales }}
                      onPress={() => setBusiness(true)}
                      style={[s.metric, sales && activeMetric]}
                    >
                      <Text style={[s.section, dir, !sales && s.muted]}>{copy.business}</Text>
                      <View style={[s.line, row]}>
                        <Text style={[s.sub, dir]}>
                          {around.profit ? earned.profit : trans.net}
                        </Text>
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
                          {pending
                            ? "…"
                            : ltrIsolate(amount(profit ? profit.profit : moneyIn - moneyOut))}
                        </Text>
                      </View>
                    </Pressable>
                  )}
                </View>
                {around.partial && <Text style={[s.sub, dir, s.gap]}>{copy.partial}</Text>}
                {period === "year" && (
                  <Text style={[s.section, s.yearName, dir]} accessibilityRole="header">
                    {yearName}
                  </Text>
                )}
                <View {...(pending && loading)}>
                  {sales && (hasActivity || pending) && (
                    <FlowComparison
                      name={unit}
                      incoming={moneyIn}
                      outgoing={moneyOut}
                      inLabel={trans.moneyIn}
                      outLabel={trans.moneyOut}
                      incomplete={pending}
                    />
                  )}
                  {sales && pending && <View style={s.shareBar} />}
                  {showTrend && (
                    <ActivityChart
                      key={JSON.stringify([scope, unit, period, range.start, sales])}
                      points={trend}
                      hourly={hourly}
                      unit={unit}
                      calendar={calendar}
                      paired={sales}
                      monthly={monthly}
                      year={period === "year"}
                      waiting={pending}
                    />
                  )}
                </View>
                {/* Below the chart: a longer period can bring this line along. */}
                {sales && around.review && (
                  <Text style={[s.sub, dir, s.gap]}>{trans.reviewHint}</Text>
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
                    {profit && (
                      <ProfitDetails profit={profit} currency={unit} showProducts={inActive} />
                    )}
                  </View>
                )}
                {!sales && shown.unclassified > 0 && (
                  <Excluded label={copy.unclassified} value={shown.unclassified} />
                )}
                {!sales && shown.pending > 0 && (
                  <Excluded label={copy.pending} value={shown.pending} />
                )}
                {!hasActivity && !pending && (
                  <Text style={[s.empty, dir]}>
                    {sales ? copy.noBusiness : unknownReceipts ? copy.noLocalPayments : copy.empty}
                  </Text>
                )}
                {sales && inActive && !pending && (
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
                {shown.hasTransactionsAccess && !metal && (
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
                          name={unit}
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
            {!pending && (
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
                  name={unit}
                  incoming={shown.collect}
                  outgoing={shown.pay}
                  inLabel={t("home.total.label.collect")}
                  outLabel={t("home.total.label.pay")}
                  testID="balance-chart"
                />
                {canCompare &&
                  byBook &&
                  shown.breakdown.map((item) => (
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
                      const share = Number((item.value * 1000n) / shown[visibleSide]) / 10;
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
            )}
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
                  name={unit}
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
                    year={period === "year"}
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
                {(drawer.review || shown.review) && (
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
                    .filter(
                      (kind) =>
                        (kind !== "exchangeIn" && kind !== "exchangeOut") || drawer[kind] > 0n,
                    )
                    .map((kind) => {
                      const incoming =
                        kind === "income" || kind === "received" || kind === "exchangeIn";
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
              shown.hasTransactionsAccess &&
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
                      {unknownReceipts ? "—" : copy.count(shown.count)}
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
          data={rows}
          keyExtractor={(item) => item.key}
          ListHeaderComponent={listHeader}
          contentContainerStyle={[
            s.body,
            embedded && { paddingBottom: space.xxxl + bottomClearance },
            pending && { minHeight: Math.min(length.current, 2 * height) },
          ]}
          onContentSizeChange={(_, size) => {
            length.current = size;
          }}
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
              ...(around?.books ?? []).map((book) => ({ key: book.id, label: book.name })),
            ]}
            selected={combined || !target ? all : target}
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

const barHeight = 100;

function ActivityChart({
  points,
  hourly,
  unit,
  calendar,
  paired,
  monthly = false,
  year = false,
  cashFlow = false,
  waiting = false,
}: {
  points: Point[];
  hourly: boolean;
  unit: string;
  calendar: Calendar;
  paired: boolean;
  monthly?: boolean;
  /** The year stands above the chart, so its months go without it. */
  year?: boolean;
  cashFlow?: boolean;
  /** The figures are still being read: only the axis, in its final place. */
  waiting?: boolean;
}) {
  const { width, fontScale } = useWindowDimensions();
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  const row = rowDir(rtl);
  const trans = transactionCopy[getLocale()];
  const [index, setIndex] = useState<number>();
  const high = (point: Point) => Math.max(Number(point.incoming), Number(point.outgoing));
  const peak = points.reduce((max, point) => (high(point) > high(max) ? point : max));
  const max = high(peak);
  const selected = points[index ?? -1] ?? peak;
  // "20 Rabi al-Awwal 1448": a name can have several words.
  const month = (start: number, end?: number) =>
    formatCalendarDate(start, getLocale(), calendar).split(" ").slice(1, end).join(" ");
  const interval = (start: number) => {
    if (monthly) return month(start, year ? -1 : undefined);
    if (!hourly) return formatDate(start);
    const end = new Date(start);
    end.setHours(end.getHours() + 4);
    return formatTime(start) + " – " + formatTime(end.getTime());
  };
  const tick = (start: number) => {
    if (monthly) return month(start, -1);
    const n = hourly
      ? String(new Date(start).getHours()).padStart(2, "0")
      : String(calendarDay(start, calendar).day);
    return rtl ? faDigits(n) : n;
  };
  // A month has its name under it where all names fit, otherwise every second or
  // third one, always counted from the first.
  const room = width - 2 * space.lg;
  const slot = room / points.length;
  const stride = !monthly
    ? Math.ceil(points.length / 8)
    : ([1, 2].find((step) =>
        points.every(
          ({ start }, i) =>
            i % step > 0 || tick(start).length * 6.4 * Math.min(fontScale, 1.3) + 8 <= slot * step,
        ),
      ) ?? 3);
  const figures = (point: Point) => [
    (paired ? "↓ " : unit + " ") + amount(point.incoming),
    ...(paired ? ["↑ " + amount(point.outgoing)] : []),
  ];
  // Large sums get a line of their own. The largest one decides for all, so the bars
  // stay where they are when another one is tapped. Months are read slowly: their
  // line is settled before the figures are known, and a larger sum becomes smaller.
  const longest = monthly
    ? paired
      ? 30
      : 17
    : Math.max(...points.map((point) => figures(point).join("").length));
  const title = Math.max(...points.map(({ start }) => interval(start).length));
  const ownLine = (title * 6.6 + longest * 7.8) * fontScale + 24 > room;
  const shrinks = monthly && !ownLine;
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
      <View
        style={[s.line, row, s.selection, shrinks && s.oneLine, paired && s.pairedSelection]}
      >
        <Text style={[s.sub, dir]}>{waiting ? "…" : interval(selected.start)}</Text>
        <View style={[s.line, row, s.readout, shrinks && s.oneLine, ownLine && s.ownLine]}>
          {(waiting ? [" "] : figures(selected)).map((figure, i) => (
            <Text
              key={i}
              style={[
                s.smallValue,
                i ? s.red : s.green,
                shrinks && s.shrink,
                ownLine && [s.flex, dir],
              ]}
              numberOfLines={shrinks || ownLine ? 1 : undefined}
              adjustsFontSizeToFit={shrinks || ownLine}
            >
              {ltrIsolate(figure)}
            </Text>
          ))}
        </View>
      </View>
      <View style={[s.bars, row]}>
        {[0, 0.5, 1].map((step) => (
          <View key={step} style={[s.grid, { top: step * barHeight }]} />
        ))}
        {points.map((point, i) => {
          const active = !waiting && point === selected;
          // The first name must not reach over the edge of the screen.
          const wide = i ? slot * stride : Math.min(slot * stride, slot + 2 * space.md);
          const name = i % stride === 0 && (
            <Text
              style={[
                s.tick,
                monthly && { width: wide, maxWidth: wide },
                active && s.ink,
                point.future && s.future,
              ]}
              maxFontSizeMultiplier={1.3}
              numberOfLines={1}
              adjustsFontSizeToFit={monthly}
            >
              {tick(point.start)}
            </Text>
          );
          // A month that hasn't come yet is an empty place with a pale name. A month
          // without sales has its flat line.
          if (point.future || waiting)
            return (
              <View
                key={point.start}
                testID={"summary-empty-" + i}
                style={s.barSlot}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                {name}
              </View>
            );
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
              {name}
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
  third: { flexBasis: "33%", flexGrow: 1 },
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
  metrics: { marginBottom: space.md, gap: space.sm },
  yearName: { marginBottom: space.sm },
  // The bar with the shares of both sides, before there are any.
  shareBar: { height: 14 },
  skeleton: { marginHorizontal: -space.lg },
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
  oneLine: { flexShrink: 1, flexWrap: "nowrap" },
  ownLine: { width: "100%", flexWrap: "nowrap" },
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
  future: { opacity: 0.5 },
  categories: { marginTop: space.sm, gap: 10 },
  category: { ...typography.bodySm, width: "33%", color: colors.textDefault },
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
