import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useState } from "react";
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
import { BalanceCardGlass } from "../components/BalanceCardGlass";
import { Button } from "../components/Button";
import { CurrencySelector } from "../components/CurrencySelector";
import { EmptyState } from "../components/EmptyState";
import { OptionSheet } from "../components/OptionSheet";
import { ScreenHeader } from "../components/SettingsScreen";
import {
  businessSummary,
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
import { formatTime, formatTimestamp } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import { space, TOUCH_MIN, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import { formatTransactionAmount as amount } from "../lib/transaction-view";
import { useBusinessSummary } from "../lib/use-business-summary";

type Breakdown = ReturnType<typeof businessSummary>["breakdown"][number];
type Row = { key: string; book: Breakdown } | { key: string; receipt: Receipt };
const all = "all";

export default function SummaryScreen() {
  const router = useRouter();
  const rtl = useIsRTL();
  const row = rowDir(rtl),
    dir = textDir(rtl);
  const { fontScale, width } = useWindowDimensions();
  const large = fontScale > 1.25;
  const locale = getLocale();
  const copy = summaryCopy[locale];
  const trans = transactionCopy[locale];
  const params = useLocalSearchParams<{ currency?: string }>();
  const [currency, setCurrency] = useState(() =>
    isValidCurrencyCode(params.currency) ? params.currency : getCurrentCurrencyCode(),
  );
  const { data, active, now, calendar, failed, refreshing, refresh } = useBusinessSummary(currency);
  const [scope, setScope] = useState(active);
  const [picker, setPicker] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [period, setPeriod] = useState<ReportPeriod>("today");
  const [business, setBusiness] = useState(false);
  const canChoose = (data?.books.length ?? 0) > 1 || !!data?.incomplete;
  const combined = scope === all && canChoose;
  const selected = combined
    ? null
    : (data?.books.find((b) => b.id === scope) ?? data?.books.find((b) => b.id === active));
  const choices = useMemo(() => [...new Set(data?.books.flatMap((b) => b.currencies))], [data]);
  const range = useMemo(() => summaryRange(period, now, calendar), [period, now, calendar]);
  const report = useMemo(
    () => (data ? businessSummary(selected ? [selected] : data.books, data.currency, range) : null),
    [data, selected, range],
  );
  const rows = useMemo(() => {
    const result: Row[] = [];
    if (!report || !data || isMetal(data.currency)) return result;
    for (const book of report.breakdown) {
      if (combined) result.push({ key: book.id, book });
      if (!combined || book.id === expanded) {
        for (const receipt of book.payments)
          result.push({ key: book.id + receipt.source + receipt.id, receipt });
      }
    }
    return result;
  }, [report, data, combined, expanded]);
  const content = () => {
    if (failed)
      return (
        <EmptyState
          title={copy.unavailable}
          isRTL={rtl}
          action={<Button label={t("common.retry")} onPress={refresh} loading={refreshing} />}
        />
      );
    if (!data || !report) return <ActivityIndicator color={colors.textDefault} style={s.flex} />;
    const unit = data.currency;
    const metal = isMetal(unit);
    const missing = report.missing || (combined && data.incomplete);
    const waiting = missing && !report.count;
    const summaryLabel = selected?.name || copy.all;
    const pendingSwitch = currency !== unit;
    const useCompact = large || width < 350;
    const title = (
      <View style={[s.title, row]}>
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
        {pendingSwitch ? (
          <ActivityIndicator color={colors.textDefault} style={s.gap} />
        ) : (
          <>
            {(missing || data.stale || refreshing) && (
              <Text accessibilityLiveRegion="polite" style={[s.sub, dir, s.gap]}>
                {missing ? copy.missing : refreshing ? copy.syncing : copy.stale}
              </Text>
            )}
            {!metal && (
              <>
                <View style={s.hero}>
                  <BalanceCardGlass />
                  <View style={[s.line, row]}>
                    <Ionicons
                      name="arrow-down"
                      color={colors.collectStrong}
                      size={17}
                      style={s.arrow}
                    />
                    <Text style={[s.label, dir]}>{copy.received}</Text>
                  </View>
                  <View style={[s.figure, !useCompact && row]}>
                    <View style={[s.line, row, !useCompact && s.flex]}>
                      <Text style={s.unit}>{unit}</Text>
                      <Text
                        style={s.total}
                        testID="summary-total"
                        adjustsFontSizeToFit
                        numberOfLines={1}
                      >
                        {waiting ? "…" : amount(report.total)}
                      </Text>
                    </View>
                    <Text style={[s.count, dir]}>
                      {waiting ? copy.syncing : copy.count(report.count)}
                    </Text>
                  </View>
                  <View style={[s.halves, s.methods, row]}>
                    <Measure
                      label={copy.cash}
                      icon="cash-outline"
                      value={waiting ? "…" : amount(report.cash)}
                    />
                    <View style={s.divider} />
                    <Measure
                      label={copy.bank}
                      icon="business-outline"
                      value={waiting ? "…" : amount(report.bank)}
                    />
                  </View>
                </View>
                {report.unclassified > 0 && (
                  <Excluded label={copy.unclassified} value={report.unclassified} />
                )}
                {report.pending > 0 && <Excluded label={copy.pending} value={report.pending} />}
                <Text style={[s.section, dir, s.breakdown]}>
                  {combined ? copy.breakdown : copy.payments}
                </Text>
                {!rows.length && (
                  <Text style={[s.sub, dir, s.gap]}>{missing ? copy.syncing : copy.empty}</Text>
                )}
              </>
            )}
          </>
        )}
      </View>
    );
    const footer = (
      <View>
        <View style={s.balances}>
          <Text style={[s.section, dir]}>{copy.balances}</Text>
          <View style={[s.halves, row]}>
            <Measure
              icon="arrow-down"
              label={t("home.total.label.collect")}
              color={colors.collectStrong}
              value={missing ? "…" : amount(report.collect)}
            />
            <View style={s.divider} />
            <Measure
              icon="arrow-up"
              label={t("home.total.label.pay")}
              color={colors.payStrong}
              value={missing ? "…" : amount(report.pay)}
            />
          </View>
        </View>
        <Pressable
          style={[s.action, row]}
          accessibilityRole="button"
          accessibilityState={{ expanded: business }}
          testID="summary-sales"
          onPress={() => setBusiness(!business)}
        >
          <Text style={[s.section, s.flex, dir]}>{copy.business}</Text>
          <Text style={[s.sub, dir]}>{copy[period]}</Text>
          <Ionicons
            name={business ? "chevron-up" : "chevron-down"}
            size={18}
            color={colors.textSubtle}
          />
        </Pressable>
        {business && (
          <>
            {report.review && <Text style={[s.sub, dir]}>{trans.reviewHint}</Text>}
            {(["sale", "income", "purchase", "expense"] as const).map((kind, index) => (
              <View key={kind} style={[s.detail, row]}>
                <Text style={[s.label, s.flex, dir]}>
                  {[copy.sales, trans.income, copy.purchases, copy.expenses][index]}
                </Text>
                <Text style={s.value} numberOfLines={1} adjustsFontSizeToFit>
                  {amount(report.transactions[kind])}
                </Text>
              </View>
            ))}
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
          ListFooterComponent={pendingSwitch ? undefined : footer}
          contentContainerStyle={s.body}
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
            { key: all, label: copy.all },
            ...data.books.map((book) => ({ key: book.id, label: book.name })),
          ]}
          selected={selected?.id ?? all}
          onSelect={(key) => {
            setPicker(false);
            setScope(key);
            setExpanded(null);
          }}
          onDismiss={() => setPicker(false)}
        />
      </>
    );
  };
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

function Measure({
  label,
  icon,
  value,
  color,
}: {
  label: string;
  icon: "cash-outline" | "business-outline" | "arrow-down" | "arrow-up";
  value: string;
  color?: string;
}) {
  const rtl = useIsRTL();
  return (
    <View style={s.flex}>
      <View style={[s.line, rowDir(rtl)]}>
        <Ionicons
          name={icon}
          size={16}
          color={color ?? colors.textDefault}
          style={color ? s.arrow : undefined}
        />
        <Text style={[s.sub, textDir(rtl), s.flex, !color && s.ink]}>{label}</Text>
      </View>
      <Text
        style={[s.measure, textDir(rtl), { color: color ?? colors.textEmphasis }]}
        adjustsFontSizeToFit
        numberOfLines={1}
      >
        {ltrIsolate(value)}
      </Text>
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
  body: { paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.xxxl },
  filters: { alignItems: "center", gap: space.md, marginBottom: space.sm },
  title: { alignItems: "center", minHeight: TOUCH_MIN, gap: space.sm },
  heading: { ...typography.heading, flexShrink: 1, color: colors.textEmphasis },
  flex: { flex: 1, minWidth: 0 },
  periods: {
    padding: 3,
    borderRadius: 14,
    backgroundColor: colors.bgMuted,
    marginBottom: space.lg,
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
  hero: {
    padding: space.lg,
    borderWidth: 1,
    borderColor: colors.borderBalanceGlass,
    borderRadius: 18,
    overflow: "hidden",
    backgroundColor: colors.bgBalanceGlass,
  },
  line: { alignItems: "center", gap: 6 },
  label: { ...typography.label, color: colors.textDefault, flexShrink: 1 },
  section: { ...typography.labelBold, color: colors.textEmphasis },
  figure: { gap: space.sm, marginTop: space.xs, marginBottom: space.md },
  unit: { ...typography.labelBold, color: colors.collectStrong },
  total: {
    ...typography.numHero,
    color: colors.collectStrong,
    flexShrink: 1,
    writingDirection: "ltr",
  },
  count: { ...typography.bodySm, color: colors.textDefault, alignSelf: "center" },
  halves: { marginTop: space.md, gap: space.lg, alignItems: "stretch" },
  methods: {
    paddingTop: space.md,
    borderTopColor: colors.borderBalanceGlass,
    borderTopWidth: 1,
    marginTop: 0,
  },
  divider: { width: 1, backgroundColor: colors.borderDefault },
  measure: { ...typography.numRow, marginTop: space.xs },
  gap: { paddingVertical: space.sm },
  breakdown: { marginTop: space.lg, marginBottom: space.xs },
  balances: {
    paddingVertical: space.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderDefault,
  },
  action: { minHeight: 54, alignItems: "center", gap: space.md },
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
  detail: { paddingVertical: space.sm, alignItems: "center", gap: space.sm },
  sub: { ...typography.bodySm, color: colors.textSubtle },
  value: { ...typography.numRow, maxWidth: "55%", color: colors.textEmphasis },
  green: { color: colors.collectStrong },
  ink: { color: colors.textDefault },
  arrow: { transform: [{ rotate: "45deg" }] },
});
