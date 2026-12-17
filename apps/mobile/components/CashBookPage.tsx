import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { billBookCopy } from "../lib/bill-book-copy";
import { useCalendar } from "../lib/calendar";
import { type CashBook, type CashDay, type CashMovement, useCashBook } from "../lib/cash-book";
import { cashCopy } from "../lib/cash-copy";
import { cashChange, previewCount } from "../lib/cash-count";
import { colors } from "../lib/colors";
import { getCurrentCurrencyCode } from "../lib/currency";
import { getSessionAccountIdSync } from "../lib/db-tx";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { formatDate, formatTime } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import { shiftLocalDay } from "../lib/tally-date-filter";
import { icon, radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import {
  formatTransactionAmount,
  needsReview,
  transactionDay,
  transactionTime,
} from "../lib/transaction-view";
import { useTransactions, type BookTransaction, type TransactionInput } from "../lib/transactions";
import { BillEditor } from "./BillEditor";
import { Button } from "./Button";
import { CalendarDayPicker } from "./CalendarDayPicker";
import { CashCount, CashLine, Difference } from "./CashCount";
import { ConfirmDialog } from "./ConfirmDialog";
import { CurrencySelector } from "./CurrencySelector";
import { EmptyState } from "./EmptyState";
import { FlowComparison } from "./FlowComparison";
import { NEW_BILL_CLEARANCE, NewBillButton } from "./NewBillButton";
import { OptionSheet } from "./OptionSheet";
import { SheetFlatList } from "./PageSheet";
import { ProtectedModal } from "./ProtectedModal";
import { ScreenHeader } from "./SettingsScreen";
import { SheetSurface } from "./SheetSurface";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { useToast } from "./Toast";
import { TransactionEditor } from "./TransactionEditor";

type Editor = { original: BookTransaction } | { bill: true } | { kind: "sale" | "expense" };
type SavedDay = Pick<TransactionInput, "date" | "currency">;
const money = (amount: number | bigint) => ltrIsolate(formatTransactionAmount(amount));
const dayLabel = (day: string) => formatDate(transactionTime(day));

// Only mount the transaction hook while a record is open. The cash view has
// its own permission checks, reloads and sync subscription.
function CashEditor({
  editor,
  data,
  vault,
  close,
}: {
  editor: Editor;
  data: CashBook;
  vault: string;
  close: (saved?: SavedDay) => void;
}) {
  const book = useTransactions();
  const rtl = useIsRTL();
  const tx = transactionCopy[getLocale()];
  const denied =
    book.vaultId !== vault ||
    book.unavailable ||
    (book.ready && !book.canAccessTransactions) ||
    (!("original" in editor) &&
      (!data.canCreate ||
        !data.enabled.includes(data.currency) ||
        (book.ready && !book.canCreate)));
  if (!book.ready || book.loadingError || denied) {
    // Swapping a native loading modal for a second modal can leave iOS
    // dismissing the first one while the actual editor tries to present.
    return (
      <View style={s.openingEditor} accessibilityViewIsModal testID="cash-editor-opening">
        {denied || book.loadingError ? (
          <Text style={[s.note, textDir(rtl)]}>{denied ? tx.unavailable : tx.failed}</Text>
        ) : (
          <ActivityIndicator color={colors.textDefault} />
        )}
        <Button variant="secondary" label={t("common.cancel")} onPress={() => close()} />
      </View>
    );
  }
  if ("bill" in editor) {
    return (
      <BillEditor
        vault={vault}
        initialCurrency={data.currency}
        initialDate={data.day.date}
        book={book}
        close={(_, saved) => close(saved)}
      />
    );
  }
  return (
    <TransactionEditor
      book={book}
      original={"original" in editor ? editor.original : undefined}
      cashEntry={"kind" in editor ? { kind: editor.kind, date: data.day.date } : undefined}
      currency={data.currency}
      enabled={data.enabled}
      close={close}
    />
  );
}

function CashHistory({
  data,
  select,
  close,
  syncFailed,
}: {
  data: CashBook;
  select: (date: string) => void;
  close: () => void;
  syncFailed: boolean;
}) {
  const c = cashCopy[getLocale()];
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const calendar = useCalendar();
  const reduced = useSheetMotionPreference();
  const [picker, setPicker] = useState(false);
  const today = transactionDay(Date.now());
  return (
    <ProtectedModal
      sheet="dismissible"
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={close}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader
          title={c.history}
          onBack={close}
          isRTL={rtl}
          trailing={<Text style={s.label}>{data.currency}</Text>}
        />
        <SheetFlatList
          data={data.history}
          keyExtractor={(day) => day.date}
          contentContainerStyle={s.history}
          ListHeaderComponent={
            <>
              <View style={[s.between, rowDir(rtl)]}>
                <Pressable
                  accessibilityRole="button"
                  style={[s.date, rowDir(rtl)]}
                  onPress={() => setPicker(!picker)}
                >
                  <Ionicons name="calendar-outline" size={18} color={colors.textDefault} />
                  <Text style={s.label}>{dayLabel(data.day.date)}</Text>
                  <Ionicons name={picker ? "chevron-up" : "chevron-down"} size={16} />
                </Pressable>
                <Button label={c.today} variant="muted" size="pill" onPress={() => select(today)} />
              </View>
              {picker && (
                <CalendarDayPicker
                  value={transactionTime(data.day.date)}
                  calendar={calendar}
                  isRTL={rtl}
                  minimum={new Date(1900, 0, 1).getTime()}
                  onChange={(ms) => select(transactionDay(ms))}
                />
              )}
            </>
          }
          ListEmptyComponent={<Text style={[s.note, s.block, dir]}>{c.noHistory}</Text>}
          renderItem={({ item }) => {
            const summary = previewCount(item, item.explicitOpening, item.counted);
            const warning = needsCashReview(data, item, syncFailed);
            return (
              <Pressable
                accessibilityRole="button"
                onPress={() => select(item.date)}
                style={({ pressed }) => [s.historyDay, pressed && s.pressed]}
              >
                <View style={[s.between, rowDir(rtl)]}>
                  <Text style={[s.label, dir]}>{dayLabel(item.date)}</Text>
                  <Ionicons
                    name={rtl ? "chevron-back" : "chevron-forward"}
                    size={icon.trailing}
                    color={colors.textSubtle}
                  />
                </View>
                <CashLine label={c.net} value={cashChange(item)} signed />
                {summary.expected !== null && (
                  <CashLine label={c.expected} value={summary.expected} />
                )}
                {item.counted !== null ? (
                  <CashLine label={c.counted} value={BigInt(item.counted)} emphasis />
                ) : (
                  <Text style={[s.note, dir]}>{c.notCounted}</Text>
                )}
                {summary.difference !== null && (
                  <Difference value={summary.difference} warning={warning} />
                )}
                {warning && <Text style={[s.label, dir]}>{c.warning}</Text>}
              </Pressable>
            );
          }}
        />
      </SheetSurface>
    </ProtectedModal>
  );
}

function MovementRow({ row, open }: { row: CashMovement; open: () => void }) {
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const c = cashCopy[getLocale()],
    tx = transactionCopy[getLocale()];
  const incoming = row.kind === "received" || row.kind === "income";
  const ink =
    row.cash !== true ? colors.textSubtle : incoming ? colors.collectText : colors.payText;
  const editable = !!row.transaction || row.canClassify || row.problem;
  const label = row.transaction ? tx[row.transaction.kind] : c[row.kind];
  const question = incoming ? c.receivedQuestion : c.givenQuestion;
  const note = row.cash === null ? question : !row.cash ? c.noncash : row.name ? label : "";
  const description = [note, row.occurredAt === null ? null : formatTime(row.occurredAt)]
    .filter(Boolean)
    .join("  ");
  return (
    <Pressable
      disabled={!editable}
      accessibilityRole={editable ? "button" : "text"}
      onPress={open}
      style={({ pressed }) => [s.movement, rowDir(rtl), pressed && s.pressed]}
    >
      <View
        style={[
          s.glyph,
          {
            backgroundColor:
              row.cash !== true ? colors.bgMuted : incoming ? colors.collectBg : colors.payBg,
          },
        ]}
      >
        <Ionicons
          name={
            row.cash === null
              ? "help"
              : row.cash === false
                ? "remove"
                : incoming
                  ? "arrow-down"
                  : "arrow-up"
          }
          size={20}
          color={ink}
        />
      </View>
      <View style={s.grow}>
        <Text style={[s.label, dir]} numberOfLines={2}>
          {row.name || label}
        </Text>
        {!!description && <Text style={[s.note, dir]}>{description}</Text>}
        {(row.problem || (row.transaction && needsReview(row.transaction))) && (
          <Text style={[s.note, dir]}>{tx.review}</Text>
        )}
      </View>
      <Text style={[s.amount, { color: ink }]} numberOfLines={1} adjustsFontSizeToFit>
        {ltrIsolate((row.cash ? (incoming ? "+" : "−") : "") + formatTransactionAmount(row.amount))}
      </Text>
      {editable && (
        <Ionicons
          name={rtl ? "chevron-back" : "chevron-forward"}
          size={16}
          color={colors.textMuted}
        />
      )}
    </Pressable>
  );
}

function useToday() {
  const [date, setDate] = useState(() => transactionDay(Date.now()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      clearTimeout(timer);
      const now = Date.now();
      setDate(transactionDay(now));
      timer = setTimeout(tick, shiftLocalDay(now, 1) - now + 100);
    };
    tick();
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") tick();
    });
    return () => {
      clearTimeout(timer);
      app.remove();
    };
  }, []);
  return date;
}

// The wallet lives inside Home, below its own safe area and above the floating tab bar.
export function CashBookPage({
  bottomClearance,
  header,
}: {
  bottomClearance: number;
  header: ReactNode;
}) {
  const [currency, setCurrency] = useState(getCurrentCurrencyCode);
  const [date, setDate] = useState<string | null>(null);
  const today = useToday();
  const cash = useCashBook(currency, date ?? today);
  const tx = transactionCopy[getLocale()];
  const rtl = useIsRTL();
  if (!cash.data)
    return (
      <View style={[s.page, { paddingBottom: bottomClearance }]}>
        {header}
        {cash.loadingError || cash.unavailable ? (
          <EmptyState
            title={cash.unavailable ? tx.unavailable : tx.failed}
            isRTL={rtl}
            action={
              <Button label={t("common.retry")} loading={cash.refreshing} onPress={cash.refresh} />
            }
          />
        ) : (
          <ActivityIndicator color={colors.textDefault} style={s.grow} />
        )}
      </View>
    );
  return (
    <CashDayView
      key={JSON.stringify([cash.vaultId, cash.data.currency, cash.data.day.date])}
      cash={cash}
      header={header}
      data={cash.data}
      today={today}
      bottomClearance={bottomClearance}
      choose={(day, code) => {
        setDate(day === today ? null : day);
        setCurrency(code);
      }}
    />
  );
}

function needsCashReview(data: CashBook, day: CashDay, syncFailed: boolean) {
  return (
    day.unclassified > 0 ||
    data.missing ||
    day.incompleteCarry ||
    data.review ||
    data.transactionProblem ||
    syncFailed
  );
}

function CashDayView({
  header,
  cash,
  data,
  today,
  bottomClearance,
  choose,
}: {
  header: ReactNode;
  cash: ReturnType<typeof useCashBook>;
  data: CashBook;
  today: string;
  bottomClearance: number;
  choose: (day: string, code: string) => void;
}) {
  const rtl = useIsRTL(),
    dir = textDir(rtl),
    row = rowDir(rtl);
  const c = cashCopy[getLocale()],
    tx = transactionCopy[getLocale()],
    bills = billBookCopy[getLocale()];
  const router = useRouter();
  const toast = useToast();
  const [history, setHistory] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const activeEditor = useRef<Editor | null>(null);
  useEffect(
    () => () => {
      activeEditor.current = null;
    },
    [],
  );
  const [count, setCount] = useState<"opening" | "counted" | null>(null);
  const [mark, setMark] = useState<CashMovement | null>(null);
  const [discard, setDiscard] = useState<CashMovement | "day" | null>(null);
  const working = useRef(false);
  const { day, currency } = data;
  const review = day.unclassified > 0;
  const summary = previewCount(day, day.explicitOpening, day.counted);
  const warning = needsCashReview(data, day, cash.syncFailed);
  const noStart = summary.expected === null;
  const canAdd = !!cash.vaultId && data.canCreate && data.enabled.includes(currency);
  const openEditor = (next: Editor) => {
    if (!cash.vaultId || activeEditor.current || (!("original" in next) && !canAdd)) return;
    activeEditor.current = next;
    setEditor(next);
  };
  const listClearance = bottomClearance + (canAdd ? NEW_BILL_CLEARANCE : 0);
  const selectDay = (date: string) => {
    setHistory(false);
    choose(date, currency);
  };
  const go = (offset: number) =>
    selectDay(transactionDay(shiftLocalDay(transactionTime(day.date), offset)));
  const open = (entry: CashMovement) => {
    if (entry.transaction?.bill) {
      router.push({ pathname: "/bill-book", params: { id: entry.id } });
    } else if (entry.transaction) {
      openEditor({ original: entry.transaction });
    } else if (entry.canClassify || entry.problem) setMark(entry);
  };
  async function change(run: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    try {
      await run();
    } catch {
      toast.push(tx.saveFailed, "error");
    } finally {
      working.current = false;
    }
  }
  const links = (
    <View style={[s.links, row]}>
      <Pressable
        accessibilityRole="button"
        style={({ pressed }) => [s.link, row, pressed && s.pressed]}
        onPress={() => router.push("/bill-book")}
      >
        <Ionicons name="receipt-outline" size={18} color={colors.textDefault} />
        <Text style={s.action}>{bills.title}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        style={({ pressed }) => [s.link, s.wide, row, pressed && s.pressed]}
        onPress={() => router.push("/transactions")}
      >
        <Ionicons name="swap-vertical-outline" size={18} color={colors.textDefault} />
        <Text style={s.action}>{tx.title}</Text>
      </Pressable>
    </View>
  );
  if (!currency)
    return (
      <View style={[s.page, { paddingBottom: bottomClearance }]}>
        {header}
        {links}
        <EmptyState title={c.noCurrency} isRTL={rtl} />
      </View>
    );
  const listHeader = (
    <>
      <View style={[s.between, row]}>
        <View style={[s.dateGroup, row]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={c.previous}
            disabled={day.date <= "1900-01-01"}
            style={s.arrow}
            onPress={() => go(-1)}
          >
            <Ionicons name={rtl ? "chevron-forward" : "chevron-back"} size={18} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            style={[s.date, row]}
            onPress={() => setHistory(true)}
          >
            <Text style={s.action}>{day.date === today ? c.today : dayLabel(day.date)}</Text>
            <Ionicons name="chevron-down" size={14} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={c.next}
            accessibilityState={{ disabled: day.date >= today }}
            disabled={day.date >= today}
            style={s.arrow}
            onPress={() => go(1)}
          >
            <Ionicons
              name={rtl ? "chevron-back" : "chevron-forward"}
              size={18}
              color={day.date >= today ? colors.borderEmphasis : colors.textEmphasis}
            />
          </Pressable>
        </View>
        <CurrencySelector
          compact
          value={currency}
          allowedCurrencies={data.currencies}
          onChange={(code) => choose(day.date, code)}
        />
      </View>
      <View style={s.totals}>
        <Pressable
          accessibilityRole={data.canSave ? "button" : "text"}
          disabled={!data.canSave}
          style={({ pressed }) => [s.between, row, s.opening, pressed && s.pressed]}
          onPress={() => setCount("opening")}
        >
          <View style={s.grow}>
            <Text style={[s.label, dir]}>{noStart && data.canSave ? c.setOpening : c.opening}</Text>
            {!noStart && day.carriedFrom && (
              <Text style={[s.note, dir]}>
                {c.carry} {dayLabel(day.carriedFrom)}
              </Text>
            )}
          </View>
          <Text style={s.amount} numberOfLines={1} adjustsFontSizeToFit>
            {noStart ? "—" : money(day.opening)}
          </Text>
          {data.canSave && <Ionicons name="pencil-outline" color={colors.textSubtle} size={16} />}
        </Pressable>
        <FlowComparison
          incoming={day.income + day.received}
          outgoing={day.spent + day.lent}
          inLabel={c.cashIn}
          outLabel={c.cashOut}
        />
        {(["income", "received", "spent", "lent"] as const).map((key) =>
          day[key] > 0 ? (
            <CashLine
              key={key}
              label={c[key]}
              signed
              value={key === "spent" || key === "lent" ? -day[key] : day[key]}
            />
          ) : null,
        )}
        <View style={[s.between, row, s.balance]}>
          <View style={s.grow}>
            <Text style={[s.note, dir]}>{noStart ? c.net : c.expected}</Text>
            <Text style={[s.total, dir]} adjustsFontSizeToFit numberOfLines={1}>
              {money(summary.expected ?? summary.net)}
            </Text>
          </View>
          {data.canSave && (
            <Button
              variant="secondary"
              size="pill"
              label={day.counted === null ? c.count : c.reviewCount}
              onPress={() => setCount("counted")}
            />
          )}
        </View>
        {day.counted !== null && (
          <CashLine label={c.counted} value={BigInt(day.counted)} emphasis />
        )}
        {summary.difference !== null && <Difference value={summary.difference} warning={warning} />}
        {summary.inferred !== null && (
          <CashLine label={c.reverse} value={summary.inferred} emphasis />
        )}
        {day.incompleteCarry && <Text style={[s.note, dir]}>{c.earlier}</Text>}
        {data.missing && <Text style={[s.note, dir]}>{c.missing}</Text>}
        {day.problem && (
          <Button
            variant="secondary"
            label={t("credit.discard")}
            onPress={() => setDiscard("day")}
          />
        )}
        {(data.review || data.transactionProblem) && (
          <Text style={[s.label, dir]}>
            {tx.review} · {tx.reviewHint}
          </Text>
        )}
        {cash.syncFailed ? (
          <Text style={[s.note, dir]}>{tx.syncFailed}</Text>
        ) : (
          data.pending &&
          !!getSessionAccountIdSync() && <Text style={[s.note, dir]}>{tx.pending}</Text>
        )}
        {canAdd && (
          <View style={[s.buttons, row]}>
            {(["expense", "sale"] as const).map((kind) => {
              const income = kind === "sale",
                ink = income ? colors.collectText : colors.payText;
              return (
                <Pressable
                  key={kind}
                  accessibilityRole="button"
                  onPress={() => openEditor({ kind })}
                  style={({ pressed }) => [
                    s.cashAction,
                    row,
                    { backgroundColor: income ? colors.collectBg : colors.payBg },
                    pressed && s.pressed,
                  ]}
                >
                  <Ionicons name={income ? "arrow-down" : "arrow-up"} color={ink} size={19} />
                  <Text style={[s.action, { color: ink }]}>{income ? c.cashIn : c.cashOut}</Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>
      <View style={[s.between, row]}>
        <Text accessibilityRole="header" style={[s.section, dir]}>
          {c.records}
        </Text>
        <Pressable
          accessibilityRole="button"
          style={[s.date, row]}
          onPress={() => setHistory(true)}
        >
          <Ionicons name="time-outline" size={17} color={colors.textDefault} />
          <Text style={s.action}>{c.history}</Text>
        </Pressable>
      </View>
      {review && (
        <View style={s.notice}>
          <Text style={[s.label, dir]}>{c.review}</Text>
          <Text style={[s.note, dir]}>{c.reviewHint}</Text>
        </View>
      )}
    </>
  );
  return (
    <View style={s.page}>
      <View
        testID="cash-book-content"
        style={s.grow}
        pointerEvents={editor ? "none" : "auto"}
        accessibilityElementsHidden={!!editor}
        importantForAccessibility={editor ? "no-hide-descendants" : "auto"}
      >
        {header}
        {links}
        <FlatList
          data={data.rows}
          keyExtractor={(entry) => entry.source + ":" + entry.id}
          refreshing={cash.refreshing}
          onRefresh={cash.refresh}
          contentContainerStyle={[s.body, { paddingBottom: listClearance + space.xl }]}
          scrollIndicatorInsets={{ bottom: listClearance }}
          ListHeaderComponent={listHeader}
          ListEmptyComponent={<Text style={[s.note, dir, s.block]}>{c.empty}</Text>}
          renderItem={({ item }) => <MovementRow row={item} open={() => open(item)} />}
        />
        {canAdd && !editor && (
          <NewBillButton
            bottomClearance={bottomClearance}
            onPress={() => openEditor({ bill: true })}
          />
        )}
      </View>
      {history && (
        <CashHistory
          data={data}
          syncFailed={cash.syncFailed}
          select={selectDay}
          close={() => setHistory(false)}
        />
      )}
      {editor && cash.vaultId && (
        <CashEditor
          editor={editor}
          data={data}
          vault={cash.vaultId}
          close={(saved) => {
            if (activeEditor.current !== editor) return;
            activeEditor.current = null;
            setEditor(null);
            if (saved && (saved.date !== day.date || saved.currency !== currency))
              choose(saved.date, saved.currency);
          }}
        />
      )}
      {count && data.canSave && (
        <CashCount
          day={day}
          firstField={count}
          currency={currency}
          save={cash.save}
          warning={warning}
          close={() => setCount(null)}
        />
      )}
      <OptionSheet
        visible={!!mark}
        isRTL={rtl}
        title={mark ? [mark.name, money(mark.amount), currency].join("  ") : c.unknown}
        selected={mark?.cash == null ? "" : mark.cash ? "cash" : "other"}
        options={[
          ...(mark?.canClassify
            ? [
                { key: "cash", label: mark.kind === "lent" ? c.markOut : c.markIn },
                { key: "other", label: c.exclude },
              ]
            : []),
          ...(mark?.problem ? [{ key: "discard", label: t("credit.discard") }] : []),
        ]}
        onDismiss={() => setMark(null)}
        onSelect={(key) => {
          setMark(null);
          if (!mark) return;
          if (key === "discard") setDiscard(mark);
          else void change(() => cash.classify(mark, key === "cash"));
        }}
      />
      <ConfirmDialog
        visible={!!discard}
        destructive
        title={tx.discardTitle}
        description={tx.discardBody}
        onCancel={() => setDiscard(null)}
        confirmLabel={t("credit.discard")}
        onConfirm={() => {
          setDiscard(null);
          if (discard) void change(() => cash.discard(discard === "day" ? undefined : discard));
        }}
      />
    </View>
  );
}
const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  openingEditor: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.bgDefault,
    justifyContent: "center",
    alignItems: "center",
    padding: space.lg,
    gap: space.lg,
  },
  grow: { flex: 1, minWidth: 0 },
  links: { paddingHorizontal: space.lg, gap: space.sm, paddingBottom: space.sm },
  link: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    minHeight: TOUCH_MIN,
    gap: space.sm,
  },
  wide: { flex: 1.55 },
  body: { paddingHorizontal: space.lg },
  between: { alignItems: "center", justifyContent: "space-between", gap: space.sm },
  dateGroup: { alignItems: "center", flexShrink: 1, marginHorizontal: -space.sm },
  date: {
    gap: space.xs,
    alignItems: "center",
    minHeight: TOUCH_MIN,
    flexShrink: 1,
    justifyContent: "center",
  },
  arrow: { alignItems: "center", justifyContent: "center", height: TOUCH_MIN, width: TOUCH_MIN },
  totals: {
    gap: space.sm,
    paddingTop: space.xs,
    paddingBottom: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderDefault,
  },
  opening: { minHeight: TOUCH_MIN, paddingVertical: space.xs },
  balance: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderDefault,
    marginTop: space.xs,
    paddingTop: space.md,
    minHeight: 62,
  },
  total: { ...typography.heading, color: colors.textEmphasis },
  amount: { ...typography.numRow, color: colors.textDefault, maxWidth: "50%" },
  label: { ...typography.labelBold, color: colors.textDefault },
  note: { ...typography.bodySm, color: colors.textSubtle },
  buttons: { gap: space.md, paddingTop: space.sm },
  cashAction: {
    flex: 1,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.pill,
    gap: space.xs,
    paddingHorizontal: space.sm,
  },
  action: {
    ...typography.body,
    fontWeight: "500",
    textAlign: "center",
    color: colors.textDefault,
    flexShrink: 1,
  },
  section: { ...typography.title, color: colors.textEmphasis, flexShrink: 1 },
  block: { paddingVertical: space.sm },
  movement: {
    alignItems: "center",
    minHeight: 62,
    paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    gap: space.sm,
  },
  glyph: {
    height: 36,
    width: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  notice: {
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
    padding: space.md,
    marginVertical: space.sm,
    gap: space.xs,
  },
  pressed: { opacity: 0.62 },
  history: { padding: space.lg },
  historyDay: {
    paddingVertical: space.md,
    gap: space.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderDefault,
  },
});
