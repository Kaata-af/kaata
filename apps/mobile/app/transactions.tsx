import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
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
import { TransactionDates, type TransactionPeriod } from "../components/TransactionDates";
import { TransactionEditor } from "../components/TransactionEditor";
import { useCalendar } from "../lib/calendar";
import { colors } from "../lib/colors";
import { getCurrentCurrencyCode, getEnabledCurrencies } from "../lib/currency";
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
  transactionDay,
  transactionSearch,
  transactionTime,
  transactionTotals,
} from "../lib/transaction-view";

type Book = ReturnType<typeof useTransactions>;

export default function TransactionsScreen() {
  const router = useRouter();
  const rtl = useIsRTL();
  const book = useTransactions();
  const copy = transactionCopy[getLocale()];
  return (
    <SafeAreaView style={s.page}>
      <ScreenHeader title={copy.title} onBack={() => router.back()} isRTL={rtl} />
      {book.unavailable || (book.loadingError && !book.ready) ? (
        <EmptyState
          title={book.unavailable ? copy.unavailable : copy.failed}
          isRTL={rtl}
          action={
            <Button label={t("common.retry")} loading={book.refreshing} onPress={book.refresh} />
          }
        />
      ) : book.ready && book.vaultId ? (
        <TransactionList
          key={JSON.stringify([getAccountIdSync(), book.vaultId])}
          vault={book.vaultId}
          book={book}
        />
      ) : (
        <ActivityIndicator color={colors.textDefault} style={s.grow} />
      )}
    </SafeAreaView>
  );
}

function TransactionList({ vault, book }: { vault: string; book: Book }) {
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const copy = transactionCopy[getLocale()];
  const calendar = useCalendar();
  const [currency, setCurrency] = useState(getCurrentCurrencyCode);
  const [enabled, setEnabled] = useState<string[] | null>(null);
  const [currencyError, setCurrencyError] = useState(false);
  const [period, setPeriod] = useState<TransactionPeriod>("all");
  const [kind, setKind] = useState<TransactionInput["kind"] | null>(null);
  const [selectKind, setSelectKind] = useState(false);
  const [search, setSearch] = useState("");
  const [editor, setEditor] = useState<{ row?: BookTransaction } | null>(null);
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
  const choices = useMemo(
    () => [
      ...new Set([
        ...(enabled ?? []),
        ...book.rows.filter((row) => !row.deleted || needsReview(row)).map((row) => row.currency),
      ]),
    ],
    [enabled, book.rows],
  );
  const selectedCurrency = choices.includes(currency) ? currency : (choices[0] ?? currency);
  const review = book.rows.find(needsReview);
  const anyRows = book.rows.some((row) => !row.deleted || needsReview(row));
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
      book.rows
        .filter(
          (row) =>
            row.currency === selectedCurrency &&
            (!row.deleted || needsReview(row)) &&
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
    [book.rows, selectedCurrency, from, to, kind],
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
    return currencyError ? (
      <EmptyState
        title={copy.failed}
        isRTL={rtl}
        action={<Button label={t("common.retry")} onPress={refresh} />}
      />
    ) : (
      <ActivityIndicator style={s.grow} />
    );
  const header = (
    <View style={s.header}>
      {(book.loadingError || book.syncFailed || currencyError) && (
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
        filtered={filtered}
      />
      {(anyRows || filtered) && (
        <View style={[s.controls, rowDir(rtl)]}>
          <View style={[s.search, rowDir(rtl)]}>
            <Ionicons name="search" color={colors.textSubtle} size={18} />
            <TextInput
              placeholder={copy.search}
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
            style={[s.filter, rowDir(rtl), kind && s.filterOn]}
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
        ref={list}
        data={visible}
        keyExtractor={(row) => row.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={s.body}
        automaticallyAdjustKeyboardInsets
        refreshing={book.refreshing}
        onRefresh={refresh}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        renderItem={({ item }) => (
          <TransactionRow row={item} signedIn={book.onlineAccount} onOpen={() => open(item)} />
        )}
      />
      {book.canCreate && (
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
  filtered: boolean;
}) {
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const { width, fontScale } = useWindowDimensions();
  const copy = transactionCopy[getLocale()];
  const { income, expenses, net } = props.totals;
  const wide =
    width / fontScale > 340 &&
    formatTransactionAmount(income).length < 14 &&
    formatTransactionAmount(expenses).length < 14;
  return (
    <View style={s.summary}>
      <BalanceCardGlass />
      <View style={[s.top, rowDir(rtl)]}>
        <Text style={[s.title, dir, s.grow]}>{props.filtered ? copy.netFiltered : copy.net}</Text>
        <CurrencySelector
          compact
          value={props.currency}
          allowedCurrencies={props.choices}
          onChange={props.onChange}
        />
      </View>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.34}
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
      <View style={[s.sides, wide && rowDir(rtl)]}>
        {(
          [
            ["moneyIn", income],
            ["moneyOut", expenses],
          ] as const
        ).map(([key, value]) => {
          const ink = key === "moneyIn" ? colors.collectText : colors.payText;
          return (
            <View key={key} style={wide && s.grow}>
              <View style={[s.sideLabel, rowDir(rtl)]}>
                <Ionicons
                  name={key === "moneyIn" ? "arrow-down" : "arrow-up"}
                  color={ink}
                  size={16}
                />
                <Text style={[s.hint, { color: ink }]}>{copy[key]}</Text>
              </View>
              <Text numberOfLines={1} adjustsFontSizeToFit style={[s.number, dir, { color: ink }]}>
                {ltrIsolate(formatTransactionAmount(value))}
              </Text>
            </View>
          );
        })}
      </View>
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
  body: { paddingHorizontal: space.lg, paddingBottom: space.lg },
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
  summary: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.lg,
    gap: space.xs,
    backgroundColor: colors.bgBalanceGlass,
    borderWidth: 1,
    borderColor: colors.borderBalanceGlass,
    borderRadius: radius.lg,
    overflow: "hidden",
  },
  top: { alignItems: "center", gap: space.sm },
  net: { ...typography.numHero },
  sides: {
    gap: space.md,
    paddingTop: space.md,
    borderTopColor: colors.borderBalanceGlass,
    borderTopWidth: 1,
    marginTop: space.xs,
  },
  sideLabel: { alignItems: "center", gap: space.xs },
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
  filterOn: { backgroundColor: colors.actionPrimary },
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
