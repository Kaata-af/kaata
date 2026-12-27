import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AppState,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FlowComparison } from "../components/FlowComparison";
import { OtherCurrencies } from "../components/OtherCurrencies";
import { Button } from "../components/Button";
import { CurrencySelector } from "../components/CurrencySelector";
import { EmptyState } from "../components/EmptyState";
import type { DockScroll } from "../components/HomeTabBar";
import { LoadingSkeleton } from "../components/LoadingSkeleton";
import { FLOATING_ADD_CLEARANCE, FloatingAddButton } from "../components/NewBillButton";
import { OptionSheet } from "../components/OptionSheet";
import { ProfitDetails } from "../components/ProfitDetails";
import { ScreenHeader } from "../components/SettingsScreen";
import { TransactionDates, type TransactionPeriod } from "../components/TransactionDates";
import { TransactionEditor } from "../components/TransactionEditor";
import { useCalendar } from "../lib/calendar";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { profitOf, type Profit } from "../lib/profit";
import { profitCopy } from "../lib/profit-copy";
import { recurringCopy } from "../lib/recurring-copy";
import {
  amountLabelWithCurrency,
  getCurrentCurrencyCode,
  getCurrencyLabel,
  getEnabledCurrencies,
  hasCurrencyChoice,
} from "../lib/currency";
import { getAccountIdSync } from "../lib/db-tx";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { formatDate } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import { useLedgerRefresh } from "../lib/ledger-events";
import { datePresetRange, shiftLocalDay } from "../lib/tally-date-filter";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import { useTransactions, type BookTransaction, type TransactionInput } from "../lib/transactions";
import {
  formatTransactionAmount,
  isIncome,
  needsReview,
  postedSale,
  transactionDay,
  transactionSearch,
  transactionTime,
  transactionTotals,
} from "../lib/transaction-view";

type Book = ReturnType<typeof useTransactions>;

export default function TransactionsScreen() {
  return <TransactionsPage />;
}

type TransactionsPageProps = {
  embedded?: boolean;
  bottomClearance?: number;
  dockScroll?: DockScroll;
  onEditorChange?: (open: boolean) => void;
};

export function TransactionsPage(props: TransactionsPageProps = {}) {
  const book = useTransactions();
  return <TransactionSection {...props} book={book} />;
}

export function TransactionSection({
  book,
  embedded = false,
  bottomClearance = 0,
  dockScroll,
  onEditorChange,
}: TransactionsPageProps & { book: Book }) {
  const router = useRouter();
  const rtl = useIsRTL();
  const copy = transactionCopy[getLocale()];
  const denied = book.unavailable || (book.ready && !book.canAccessTransactions);
  const content =
    !denied && book.ready && book.vaultId ? (
      <TransactionList
        key={JSON.stringify([getAccountIdSync(), book.vaultId])}
        vault={book.vaultId}
        book={book}
        embedded={embedded}
        bottomClearance={bottomClearance}
        dockScroll={dockScroll}
        onEditorChange={onEditorChange}
      />
    ) : (
      <View style={[s.grow, { paddingBottom: bottomClearance }]}>
        {denied || book.loadingError ? (
          <EmptyState
            title={denied ? copy.unavailable : copy.failed}
            isRTL={rtl}
            action={
              <Button label={t("common.retry")} loading={book.refreshing} onPress={book.refresh} />
            }
          />
        ) : (
          <LoadingSkeleton variant="books" style={s.grow} />
        )}
      </View>
    );
  if (embedded) return <View style={s.page}>{content}</View>;
  return (
    <SafeAreaView style={s.page}>
      <ScreenHeader
        title={copy.title}
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))}
        isRTL={rtl}
      />
      {content}
    </SafeAreaView>
  );
}

function TransactionList({
  vault,
  book,
  embedded,
  bottomClearance,
  dockScroll,
  onEditorChange,
}: {
  vault: string;
  book: Book;
  embedded: boolean;
  bottomClearance: number;
  dockScroll?: DockScroll;
  onEditorChange?: (open: boolean) => void;
}) {
  const primary = usePrimary();
  const router = useRouter();
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const copy = transactionCopy[getLocale()];
  const calendar = useCalendar();
  const { width, fontScale } = useWindowDimensions();
  const [currency, setCurrency] = useState(getCurrentCurrencyCode);
  const [enabled, setEnabled] = useState<string[] | null>(null);
  const [currencyError, setCurrencyError] = useState(false);
  const [period, setPeriod] = useState<TransactionPeriod>("all");
  const [kind, setKind] = useState<TransactionInput["kind"] | null>(null);
  const [selectKind, setSelectKind] = useState(false);
  const [search, setSearch] = useState("");
  const [editor, setEditor] = useState<{ row?: BookTransaction } | null>(null);
  const [explaining, setExplaining] = useState(false);
  const sheetOpen = !!editor || selectKind || explaining;
  useEffect(() => {
    if (!sheetOpen || !onEditorChange) return;
    onEditorChange(true);
    return () => onEditorChange(false);
  }, [sheetOpen, onEditorChange]);
  const [today, setToday] = useState(() => transactionDay(Date.now()));
  const list = useRef<FlatList<BookTransaction>>(null);
  const generation = useRef(0);
  const readCurrencies = () => {
    const current = ++generation.current;
    void getEnabledCurrencies(vault)
      .then((codes) => {
        if (current !== generation.current) return;
        setEnabled(codes);
        setCurrencyError(false);
      })
      .catch(() => {
        if (current === generation.current) setCurrencyError(true);
      });
  };
  useLedgerRefresh(vault, readCurrencies);
  useEffect(() => {
    readCurrencies();
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      clearTimeout(timer);
      const now = Date.now();
      setToday(transactionDay(now));
      timer = setTimeout(tick, shiftLocalDay(now, 1) - now + 100);
    };
    tick();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        tick();
        readCurrencies();
      }
    });
    return () => {
      generation.current++;
      clearTimeout(timer);
      subscription.remove();
    };
  }, [vault]);

  function refresh() {
    readCurrencies();
    void book.refresh().catch(() => undefined);
  }
  // Bills have their own ledger and review flow. Keep ordinary inventory trades here.
  const rows = useMemo(
    () => book.rows.filter((row) => !row.bill && (!row.deleted || needsReview(row))),
    [book.rows],
  );
  // Bills and hawala commission have pages of their own, but the shop earned
  // them all the same.
  const elsewhere = useMemo(
    () => [
      ...book.rows.flatMap((draft) => {
        const row = draft.bill && postedSale(draft);
        return row && !row.deleted ? [row] : [];
      }),
      ...book.commissions,
    ],
    [book.rows, book.commissions],
  );
  const choices = useMemo(
    () => [
      ...new Set([
        ...(enabled ?? []),
        ...rows.map((row) => row.currency),
        ...elsewhere.map((row) => row.currency),
      ]),
    ],
    [enabled, rows, elsewhere],
  );
  const selectedCurrency = choices.includes(currency) ? currency : (choices[0] ?? currency);
  const review = rows.find(needsReview);
  const anyRows = rows.length > 0;
  const range =
    period === "all"
      ? null
      : typeof period === "object"
        ? period
        : datePresetRange(period, transactionTime(today), calendar);
  const from = range && transactionDay(range.start),
    to = range && transactionDay(range.end - 1);
  const available = useMemo(
    () =>
      rows
        .filter(
          (row) =>
            row.currency === selectedCurrency &&
            (!from || row.date >= from) &&
            (!to || row.date <= to) &&
            (!kind || kind === row.kind),
        )
        .sort((a, b) => {
          if (a.date !== b.date) return a.date > b.date ? -1 : 1;
          return (
            Number(b.status !== "saved") - Number(a.status !== "saved") || b.revision - a.revision
          );
        }),
    [rows, selectedCurrency, from, to, kind],
  );
  const visible = useMemo(
    () => transactionSearch(available, search, copy),
    [available, search, copy],
  );
  const totals = useMemo(
    () => transactionTotals(visible, selectedCurrency),
    [visible, selectedCurrency],
  );
  const filtered = !!search.trim() || !!kind;
  const inPeriod = (row: { date: string }) =>
    (!from || row.date >= from) && (!to || row.date <= to);
  // A search or a type compares what is listed. Otherwise the figures are for
  // the whole business in this period.
  const earned = useMemo(() => {
    if (filtered) return null;
    const others = elsewhere.filter((row) => row.currency === selectedCurrency && inPeriod(row));
    const sum = profitOf(
      [...visible.filter((row) => !row.deleted), ...others],
      book.costs ?? undefined,
    );
    return {
      totals: {
        income: sum.sales + sum.income + sum.commission,
        expenses: sum.expenses + sum.purchases + sum.stocked,
      },
      // Somebody who may not see what goods cost gets income minus expenses.
      profit: book.costs && sum,
      bills: others.some((row) => "bill" in row),
      commission: sum.commission > 0n,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, visible, elsewhere, selectedCurrency, from, to, book.costs]);
  // A shop with two currencies must never read one of them as the whole.
  const others = useMemo(
    () =>
      filtered
        ? []
        : choices.flatMap((code) => {
            if (code === selectedCurrency) return [];
            const own = [...rows.filter((row) => !row.deleted), ...elsewhere].filter(
              (row) => row.currency === code && inPeriod(row),
            );
            if (!own.length) return [];
            const sum = profitOf(own, book.costs ?? undefined);
            const income = sum.sales + sum.income + sum.commission;
            const expenses = sum.expenses + sum.purchases + sum.stocked;
            return [{ currency: code, amount: book.costs ? sum.profit : income - expenses }];
          }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filtered, choices, rows, elsewhere, selectedCurrency, from, to, book.costs],
  );
  const reset = () => {
    setSearch("");
    setPeriod("all");
    setKind(null);
  };
  function open(row?: BookTransaction) {
    Keyboard.dismiss();
    setEditor({ row });
  }
  function close(saved?: TransactionInput) {
    setEditor(null);
    if (!saved) return;
    setCurrency(saved.currency);
    if (search || (kind && kind !== saved.kind)) {
      setSearch("");
      setKind(null);
    }
    if ((from && saved.date < from) || (to && saved.date > to)) setPeriod("all");
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }

  if (!enabled)
    return (
      <View style={[s.grow, { paddingBottom: bottomClearance }]}>
        {currencyError ? (
          <EmptyState
            title={copy.failed}
            isRTL={rtl}
            action={<Button label={t("common.retry")} onPress={refresh} />}
          />
        ) : (
          <LoadingSkeleton variant="books" style={s.grow} />
        )}
      </View>
    );
  const listClearance = bottomClearance + (embedded && book.canCreate ? FLOATING_ADD_CLEARANCE : 0);
  const header = (
    <View style={s.header}>
      {book.canCreate && (
        <Button
          variant="secondary"
          icon="repeat-outline"
          label={recurringCopy[getLocale()].title}
          onPress={() => router.push({ pathname: "/recurring", params: { kind: "transaction" } })}
        />
      )}
      {(book.loadingError || book.syncWarning || currencyError) && (
        <Pressable accessibilityRole="button" style={[s.retry, rowDir(rtl)]} onPress={refresh}>
          <Ionicons name="refresh" color={colors.payText} size={18} />
          <Text style={[s.hint, s.warn, s.grow, dir]}>
            {currencyError || book.loadingError ? copy.failed : copy.syncFailed}
          </Text>
        </Pressable>
      )}
      {review && (
        <Pressable
          accessibilityRole="button"
          style={[s.retry, rowDir(rtl)]}
          onPress={() => open(review)}
        >
          <View style={s.grow}>
            <Text style={[s.title, s.warn, dir]}>{copy.review}</Text>
            <Text style={[s.hint, dir]}>{copy.reviewHint}</Text>
          </View>
          <Ionicons
            name={rtl ? "chevron-back" : "chevron-forward"}
            size={20}
            color={colors.payText}
          />
        </Pressable>
      )}
      <TransactionDates value={period} onChange={setPeriod} />
      <Summary
        currency={selectedCurrency}
        onChange={setCurrency}
        choices={choices}
        totals={totals}
        earned={earned}
        others={others}
        filtered={filtered}
        showProducts={book.canReadInventory}
        onExplain={setExplaining}
      />
      {(anyRows || filtered) && (
        <View style={[s.controls, rowDir(rtl)]}>
          <View style={[s.search, rowDir(rtl)]}>
            <Ionicons name="search" color={colors.textSubtle} size={18} />
            <TextInput
              placeholder={width / fontScale < 385 ? copy.searchShort : copy.search}
              accessibilityLabel={copy.search}
              placeholderTextColor={colors.textMuted}
              value={search}
              onChangeText={setSearch}
              returnKeyType="search"
              maxLength={160}
              style={[s.input, dir]}
            />
            {!!search && (
              <Pressable
                style={s.clear}
                accessibilityRole="button"
                accessibilityLabel={t("person.search.clear")}
                onPress={() => setSearch("")}
              >
                <Ionicons name="close-circle" size={20} color={colors.textMuted} />
              </Pressable>
            )}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copy.allKinds}
            accessibilityValue={{ text: kind ? copy[kind] : copy.allKinds }}
            style={[s.filter, rowDir(rtl), kind && primary.fill]}
            onPress={() => {
              Keyboard.dismiss();
              setSelectKind(true);
            }}
          >
            <Ionicons
              name="options-outline"
              size={20}
              color={kind ? colors.textInverted : colors.textDefault}
            />
            {kind && <Text style={s.filterLabel}>{copy[kind]}</Text>}
          </Pressable>
        </View>
      )}
    </View>
  );
  const empty = !anyRows ? (
    <EmptyState title={copy.empty} subtitle={copy.intro} icon="receipt-outline" isRTL={rtl} />
  ) : (
    <EmptyState
      title={copy.noMatches}
      size="inline"
      isRTL={rtl}
      action={
        filtered || range ? (
          <Button label={copy.reset} onPress={reset} variant="muted" />
        ) : undefined
      }
    />
  );
  return (
    <KeyboardAvoidingView style={s.grow} enabled={Platform.OS === "android"} behavior="height">
      <FlatList
        {...dockScroll}
        ref={list}
        data={visible}
        keyExtractor={(row) => row.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={[s.body, { paddingBottom: space.lg + listClearance }]}
        scrollIndicatorInsets={{ bottom: listClearance }}
        automaticallyAdjustKeyboardInsets
        refreshing={book.refreshing}
        onRefresh={refresh}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        renderItem={({ item }) => (
          <TransactionRow row={item} signedIn={book.onlineAccount} onOpen={() => open(item)} />
        )}
      />
      {embedded && book.canCreate && (
        <FloatingAddButton
          testID="new-transaction"
          label={copy.create}
          bottomClearance={bottomClearance}
          onPress={() => open()}
        />
      )}
      {!embedded && book.canCreate && (
        <View style={s.footer}>
          <Button label={copy.create} icon="add" onPress={() => open()} size="hero" fullWidth />
        </View>
      )}
      <OptionSheet
        visible={selectKind}
        isRTL={rtl}
        title={copy.allKinds}
        options={[
          { key: "", label: copy.allKinds },
          ...(["sale", "income", "purchase", "expense"] as const).map((key) => ({
            key,
            label: copy[key],
          })),
        ]}
        selected={kind ?? ""}
        onSelect={(key) => {
          setKind((key || null) as typeof kind);
          setSelectKind(false);
        }}
        onDismiss={() => setSelectKind(false)}
      />
      {editor && (
        <TransactionEditor
          book={book}
          original={editor.row}
          currency={selectedCurrency}
          enabled={enabled}
          close={close}
        />
      )}
    </KeyboardAvoidingView>
  );
}

function Summary(props: {
  currency: string;
  onChange: (code: string) => void;
  choices: string[];
  totals: ReturnType<typeof transactionTotals>;
  earned: {
    totals: { income: bigint; expenses: bigint };
    profit: Profit | null;
    bills: boolean;
    commission: boolean;
  } | null;
  others: { currency: string; amount: bigint }[];
  filtered: boolean;
  showProducts: boolean;
  onExplain: (open: boolean) => void;
}) {
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const copy = transactionCopy[getLocale()];
  const { earned } = props;
  const { income, expenses } = earned?.totals ?? props.totals;
  const profit = earned?.profit;
  const net = profit ? profit.profit : income - expenses;
  const showCurrency = hasCurrencyChoice(props.currency, props.choices);
  const label = props.filtered
    ? copy.netFiltered
    : profit
      ? profitCopy[getLocale()].profit
      : copy.net;
  const included = [earned?.bills && copy.withBills, earned?.commission && copy.withCommission];
  return (
    <View style={s.summary}>
      <View style={[s.top, rowDir(rtl)]}>
        <View style={s.grow}>
          <Text style={[s.hint, dir]}>
            {showCurrency ? label : amountLabelWithCurrency(label, props.currency)}
          </Text>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[
              s.net,
              dir,
              {
                color:
                  net < 0 ? colors.payStrong : net > 0 ? colors.collectStrong : colors.textEmphasis,
              },
            ]}
          >
            {ltrIsolate(formatTransactionAmount(net))}
          </Text>
        </View>
        {showCurrency && (
          <CurrencySelector
            compact
            value={props.currency}
            allowedCurrencies={props.choices}
            onChange={props.onChange}
          />
        )}
      </View>
      <OtherCurrencies totals={props.others} onPick={props.onChange} />
      <FlowComparison
        name={props.currency}
        unit={getCurrencyLabel(props.currency)}
        incoming={income}
        outgoing={expenses}
        inLabel={copy.moneyIn}
        outLabel={copy.moneyOut}
      />
      {profit && (income > 0n || expenses > 0n) && (
        <ProfitDetails
          profit={profit}
          currency={props.currency}
          showProducts={props.showProducts}
          onOpenChange={props.onExplain}
        />
      )}
      {included.some(Boolean) && (
        <Text style={[s.hint, dir]}>{included.filter(Boolean).join(" ")}</Text>
      )}
    </View>
  );
}

function TransactionRow({
  row,
  signedIn,
  onOpen,
}: {
  row: BookTransaction;
  signedIn: boolean;
  onOpen: () => void;
}) {
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const copy = transactionCopy[getLocale()];
  const incoming = isIncome(row.kind);
  const ink = incoming ? colors.collectText : colors.payText;
  const status = row.deleted
    ? copy.deletion
    : row.status === "saved"
      ? ""
      : row.status === "pending" && !signedIn
        ? copy.local
        : copy[row.status];
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onOpen}
      style={({ pressed }) => [s.row, rowDir(rtl), pressed && s.pressed]}
    >
      <View style={[s.icon, { backgroundColor: incoming ? colors.collectBg : colors.payBg }]}>
        <Ionicons name={incoming ? "arrow-down" : "arrow-up"} size={20} color={ink} />
      </View>
      <View style={s.grow}>
        <View style={[s.top, rowDir(rtl)]}>
          <Text numberOfLines={2} style={[s.title, s.grow, dir]}>
            {copy[row.kind]}
          </Text>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[s.number, s.rowAmount, { color: ink }, row.deleted && s.strike]}
          >
            {ltrIsolate(
              (incoming ? "+" : "−") +
                formatTransactionAmount(row.amount_minor) +
                " " +
                row.currency,
            )}
          </Text>
        </View>
        <View style={[s.meta, rowDir(rtl)]}>
          {!!row.category && (
            <Text numberOfLines={1} style={[s.category, dir]}>
              {row.category}
            </Text>
          )}
          <Text style={[s.hint, dir]}>{formatDate(transactionTime(row.date))}</Text>
        </View>
        {!!row.note && (
          <Text numberOfLines={2} style={[s.hint, dir]}>
            {row.note}
          </Text>
        )}
        {!!status && <Text style={[s.hint, dir, needsReview(row) && s.warn]}>{status}</Text>}
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  grow: { flex: 1 },
  body: { paddingHorizontal: space.lg },
  header: { paddingVertical: space.md, gap: space.md },
  footer: { padding: space.lg, borderTopColor: colors.borderSubtle, borderTopWidth: 1 },
  retry: {
    minHeight: TOUCH_MIN,
    backgroundColor: colors.payBg,
    padding: space.md,
    gap: space.sm,
    alignItems: "center",
    borderRadius: radius.md,
  },
  warn: { color: colors.payText },
  title: { ...typography.labelBold, color: colors.textEmphasis },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  summary: { gap: space.md, paddingBottom: space.xs },
  top: { alignItems: "center", gap: space.sm },
  net: { ...typography.numHero, fontSize: 24, lineHeight: 32 },
  number: { ...typography.numRow },
  controls: { gap: space.sm },
  search: {
    alignItems: "center",
    gap: space.sm,
    flex: 1,
    paddingHorizontal: space.sm,
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
  },
  clear: { width: TOUCH_MIN, minHeight: TOUCH_MIN, alignItems: "center", justifyContent: "center" },
  input: { ...typography.body, color: colors.textEmphasis, minHeight: TOUCH_MIN, flex: 1 },
  filter: {
    alignItems: "center",
    justifyContent: "center",
    minWidth: TOUCH_MIN,
    minHeight: TOUCH_MIN,
    paddingHorizontal: space.sm,
    maxWidth: "44%",
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
    gap: space.xs,
  },
  filterLabel: { ...typography.bodySm, color: colors.textInverted, flexShrink: 1 },
  row: {
    gap: space.md,
    alignItems: "flex-start",
    paddingVertical: space.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  pressed: { backgroundColor: colors.bgMuted },
  icon: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  rowAmount: { maxWidth: "65%" },
  strike: { textDecorationLine: "line-through" },
  meta: { alignItems: "center", flexWrap: "wrap", gap: space.sm },
  category: {
    ...typography.bodySm,
    color: colors.textDefault,
    backgroundColor: colors.bgMuted,
    paddingHorizontal: space.sm,
    borderRadius: radius.sm,
    maxWidth: "100%",
  },
});
