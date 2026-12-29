import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  AppState,
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  type TextInputInstance,
  View,
} from "react-native";
import { billNumber } from "../lib/bill-book";
import { deleteLeftoverQuestion } from "../lib/book-questions";
import { normalize } from "../lib/search";
import { useCalendar } from "../lib/calendar";
import { type CashBook, type CashDay, type CashMovement, useCashBook } from "../lib/cash-book";
import { cashCopy } from "../lib/cash-copy";
import { cashChange, previewCount } from "../lib/cash-count";
import {
  deleteCashCustomerEntry,
  restoreCashCustomer,
  type CashCustomerActionReason,
} from "../lib/cash-customer";
import { colors } from "../lib/colors";
import {
  amountLabelWithCurrency,
  getCurrencyLabel,
  getCurrentCurrencyCode,
  hasCurrencyChoice,
} from "../lib/currency";
import { getAccountIdSync, getSessionAccountIdSync } from "../lib/db-tx";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { actionAbout, amountText, editText } from "../lib/edit-text";
import { formatDate } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import type { RecordQuestion as Question, RecordText } from "../lib/record-view";
import { refusedDeletionText } from "../lib/refused-deletion";
import { shiftLocalDay } from "../lib/tally-date-filter";
import { icon, radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import {
  formatTransactionAmount,
  transactionDay,
  transactionTime,
} from "../lib/transaction-view";
import type { useTransactions, BookTransaction, TransactionInput } from "../lib/transactions";
import { lineKey, useDeletedLines, withDeleted } from "../lib/use-deleted-lines";
import { useOpenedLines } from "../lib/use-opened-lines";
import { Button } from "./Button";
import { CalendarDayPicker } from "./CalendarDayPicker";
import {
  CashBookLine,
  CashQuestion,
  DeletedCashBar,
  hawalaNumber,
  lineLabel,
  lineOpens,
} from "./CashBookLine";
import { CashCount, CashLine, Difference } from "./CashCount";
import { CashExchangeEditor } from "./CashExchangeEditor";
import { ConfirmDialog } from "./ConfirmDialog";
import { CurrencySelector } from "./CurrencySelector";
import { EmptyState } from "./EmptyState";
import { ENTRY_ACTION_HEIGHT, EntryActionPair } from "./EntryActionPair";
import { FlowComparison } from "./FlowComparison";
import { OtherCurrencies } from "./OtherCurrencies";
import type { DockScroll } from "./HomeTabBar";
import { LoadingIndicator } from "./LoadingIndicator";
import { LoadingSkeleton } from "./LoadingSkeleton";
import { SheetFlatList } from "./PageSheet";
import { ProtectedModal } from "./ProtectedModal";
import { RecordActions, recordBarButton, type BarButton } from "./RecordActions";
import { RecordQuestion } from "./RecordQuestion";
import { ScreenHeader } from "./SettingsScreen";
import { SheetSurface } from "./SheetSurface";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { TallyNotice, TallyReasons } from "./TallyOpened";
import { useToast } from "./Toast";
import { TransactionEditor } from "./TransactionEditor";

type Editor = { original: BookTransaction } | { kind: "income" | "expense" };
type Book = ReturnType<typeof useTransactions>;
type PageProps = {
  book: Book;
  bottomClearance: number;
  dockScroll?: DockScroll;
  onEditorChange?: (open: boolean) => void;
};
type SavedDay = Pick<TransactionInput, "date" | "currency">;
const money = (amount: number | bigint) => ltrIsolate(formatTransactionAmount(amount));
const dayLabel = (day: string) => formatDate(transactionTime(day));

function CashEditor({
  book,
  editor,
  data,
  vault,
  close,
}: {
  book: Book;
  editor: Editor;
  data: CashBook;
  vault: string;
  close: (saved?: SavedDay) => void;
}) {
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
          <LoadingIndicator />
        )}
        <Button variant="secondary" label={t("common.cancel")} onPress={() => close()} />
      </View>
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
          title={amountLabelWithCurrency(c.history, data.currency)}
          onBack={close}
          isRTL={rtl}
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
                {item.sales > 0n && <CashLine label={c.sales} value={item.sales} />}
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
export function CashBookPage({ bottomClearance, dockScroll, book, onEditorChange }: PageProps) {
  const [currency, setCurrency] = useState(getCurrentCurrencyCode);
  const [date, setDate] = useState<string | null>(null);
  const today = useToday();
  const cash = useCashBook(currency, date ?? today);
  const tx = transactionCopy[getLocale()];
  const rtl = useIsRTL();
  if (!cash.shown)
    return (
      <View style={[s.page, { paddingBottom: bottomClearance }]}>
        {cash.loadingError || cash.unavailable ? (
          <EmptyState
            title={cash.unavailable ? tx.unavailable : tx.failed}
            isRTL={rtl}
            action={
              <Button label={t("common.retry")} loading={cash.refreshing} onPress={cash.refresh} />
            }
          />
        ) : (
          <LoadingSkeleton variant="books" style={s.grow} />
        )}
      </View>
    );
  return (
    <CashDayView
      key={cash.vaultId}
      cash={cash}
      book={book}
      onEditorChange={onEditorChange}
      data={cash.shown}
      asked={{ date: date ?? today, currency }}
      today={today}
      bottomClearance={bottomClearance}
      dockScroll={dockScroll}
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

/** True once something takes long enough that a person begins to wonder. */
function useLate(waiting: boolean): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setLate(true), 400);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [waiting]);
  return waiting && late;
}

type DayState = {
  key: string;
  query: string;
  review: boolean;
  /** Answered here, by line: whether they stood under "outside the total" then. They
   *  stay where they were until somebody looks at the other list. */
  answered: ReadonlyMap<string, boolean>;
};
const freshDay = (key: string): DayState => ({
  key,
  query: "",
  review: false,
  answered: new Map(),
});

function CashDayView({
  book,
  onEditorChange,
  cash,
  data,
  asked,
  today,
  bottomClearance,
  dockScroll,
  choose,
}: {
  cash: ReturnType<typeof useCashBook>;
  data: CashBook;
  /** The day somebody chose. `data` can still be the day before it for a moment. */
  asked: { date: string; currency: string };
  today: string;
  choose: (day: string, code: string) => void;
} & PageProps) {
  const rtl = useIsRTL(),
    dir = textDir(rtl),
    row = rowDir(rtl);
  const c = cashCopy[getLocale()],
    tx = transactionCopy[getLocale()];
  const router = useRouter();
  const toast = useToast();
  const [history, setHistory] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [exchange, setExchange] = useState<{ original?: CashMovement } | null>(null);
  const activeEditor = useRef<{ editor: Editor; line?: CashMovement } | null>(null);
  useEffect(
    () => () => {
      activeEditor.current = null;
    },
    [],
  );
  const [count, setCount] = useState<"opening" | "counted" | null>(null);
  const [discard, setDiscard] = useState<CashMovement | "day" | null>(null);
  const [question, setQuestion] = useState<{ asked: Question; row: CashMovement } | null>(null);
  // What one line is doing right now, so its button turns and the others wait.
  const [acting, setActing] = useState<{
    key: string;
    doing: "cash" | "bringBack" | "delete" | "discard";
    cash?: boolean;
  } | null>(null);
  // Brought back a moment ago. The book is read again after that.
  const [returned, setReturned] = useState<ReadonlySet<string>>(new Set());
  const working = useRef(false);
  const { day, currency } = data;
  const waiting = !cash.data;
  const late = useLate(waiting);
  // Where the arrows and the pickers start from. The book can answer with another
  // currency than the one that was asked for.
  const target = waiting ? asked : { date: day.date, currency };
  const showCurrency = hasCurrencyChoice(currency, data.currencies);
  const moneyLabel = (label: string) =>
    showCurrency ? label : amountLabelWithCurrency(label, currency);
  const dayKey = JSON.stringify([currency, day.date]);
  const searchField = useRef<TextInputInstance>(null);
  const [searchFocused, setSearchFocused] = useState(false);
  const [kept, setKept] = useState(() => freshDay(dayKey));
  // Another day starts without a search and with its records.
  const view = kept.key === dayKey ? kept : freshDay(dayKey);
  const { query, answered } = view;
  const change = (next: Partial<DayState>) =>
    setKept((old) => ({ ...(old.key === dayKey ? old : freshDay(dayKey)), ...next }));
  const [expanded, setExpanded] = useState(false);
  const [actionHeight, setActionHeight] = useState(ENTRY_ACTION_HEIGHT);
  const busy = !!(editor || exchange || count || history || question || discard);
  useEffect(() => {
    if (!data.canSave) setCount(null);
  }, [data.canSave]);
  useEffect(() => {
    if (!busy || !onEditorChange) return;
    onEditorChange(true);
    return () => onEditorChange(false);
  }, [busy, onEditorChange]);
  const { lines: deleted, mark } = useDeletedLines(
    JSON.stringify([getAccountIdSync(), cash.vaultId]),
    { rows: data.rows, currency, date: day.date },
    (reason) =>
      AccessibilityInfo.announceForAccessibility(refusedDeletionText(reason, book.canDelete)),
  );
  const listed = useMemo(
    () => withDeleted(data.rows, deleted, currency, day.date),
    [data.rows, deleted, currency, day.date],
  );
  const reviewCount = data.rows.filter((r) => r.cash !== true).length;
  const reviewing =
    view.review && (reviewCount > 0 || [...answered.values()].some((outside) => outside));
  const rows = useMemo(() => {
    const term = normalize(query.trim());
    return listed.filter(({ row: entry }) => {
      const outside = answered.get(lineKey(entry)) ?? entry.cash !== true;
      if (outside !== reviewing) return false;
      if (!term) return true;
      const tx = entry.transaction;
      return normalize(
        [
          entry.name,
          tx?.note,
          tx?.category,
          tx?.bill && billNumber(entry.id, tx.bill),
          (entry.exchange || entry.source === "hawala") && lineLabel(entry),
          entry.exchange?.from_currency,
          entry.exchange?.to_currency,
          formatTransactionAmount(entry.amount).replaceAll(",", ""),
        ]
          .filter(Boolean)
          .join(" "),
      ).includes(term.replaceAll(",", ""));
    });
  }, [listed, answered, reviewing, query]);
  const summary = previewCount(day, day.explicitOpening, day.counted);
  const warning = needsCashReview(data, day, cash.syncFailed);
  const noStart = summary.expected === null;
  const canAdd = !!cash.vaultId && data.canCreate && data.enabled.includes(currency);
  const openEditor = (next: Editor, line?: CashMovement) => {
    if (waiting || !cash.vaultId || activeEditor.current || (!("original" in next) && !canAdd))
      return;
    activeEditor.current = { editor: next, line };
    setEditor(next);
  };
  const listClearance = bottomClearance + (canAdd ? actionHeight + space.md : 0);
  const lines = useOpenedLines<(typeof rows)[number]>({
    scope: dayKey,
    bottomInset: listClearance,
    handlers: dockScroll,
  });
  const { list } = lines;
  const drawnDay = useRef(dayKey);
  useEffect(() => {
    if (drawnDay.current === dayKey) return;
    drawnDay.current = dayKey;
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [dayKey, list]);
  const selectDay = (date: string) => {
    setHistory(false);
    choose(date, target.currency);
  };
  // Two quick taps go two days, also while the first one is still being read.
  const go = (offset: number) =>
    selectDay(transactionDay(shiftLocalDay(transactionTime(target.date), offset)));
  const openForm = (entry: CashMovement) => {
    if (!entry.transaction) return;
    const original = book.rows.find((row) => row.id === entry.id) ?? entry.transaction;
    openEditor({ original }, entry);
  };
  const open = (entry: CashMovement) => {
    if (lineOpens(entry) === "here") lines.toggle(lineKey(entry));
    else if (!entry.exchange) openForm(entry);
    else if (!waiting) setExchange({ original: entry });
  };
  const say = (reason: CashCustomerActionReason) => {
    const text = {
      missing: () => editText("whyGone"),
      changed: () => editText("changedSince"),
      forbidden: () => editText("whyView", { owner: editText("ownerWord") }),
      shared: () => editText("changedSince"),
      settled: () => editText("changedSince"),
      unavailable: () => editText("failed"),
    }[reason]();
    toast.push(text, "error");
  };
  async function act(state: NonNullable<typeof acting>, run: () => Promise<void>) {
    if (working.current || waiting) return;
    working.current = true;
    setActing(state);
    try {
      await run();
    } catch (error) {
      toast.push(
        (error as { code?: string } | null)?.code === "changed"
          ? editText("changedSince")
          : tx.saveFailed,
        "error",
      );
    } finally {
      working.current = false;
      setActing(null);
    }
  }
  const answer = (entry: CashMovement, value: boolean) =>
    act({ key: lineKey(entry), doing: "cash", cash: value }, async () => {
      // Before the write: the line must not leave the list under the finger.
      change({ answered: new Map(answered).set(lineKey(entry), reviewing) });
      await cash.classify(entry, value);
    });
  const returnKey = ({ customer }: CashMovement) =>
    customer?.state === "removed" ? customer.personId + ":" + customer.removedAt : "";
  const bringBack = (entry: CashMovement) =>
    act({ key: lineKey(entry), doing: "bringBack" }, async () => {
      if (!cash.vaultId) return;
      const result = await restoreCashCustomer(cash.vaultId, currency, entry);
      if (!result.ok) return say(result.reason);
      setReturned((old) => new Set(old).add(returnKey(entry)));
      toast.push(t("peopleRemoved.restoredToast", { name: bidiIsolate(entry.name) }), "success");
    });
  const deleteLeftover = (entry: CashMovement) =>
    act({ key: lineKey(entry), doing: "delete" }, async () => {
      if (!cash.vaultId) return;
      const result = await deleteCashCustomerEntry(cash.vaultId, currency, entry);
      if (!result.ok) return say(result.reason);
      if (result.value.status === "recorded") {
        mark(lineKey(entry), { row: entry, currency, undo: null });
        AccessibilityInfo.announceForAccessibility(editText("deletedHere"));
      } else
        toast.push(
          t(result.value.status === "pending" ? "credit.pendingChange" : "credit.refusedChange"),
          result.value.status === "pending" ? "success" : "error",
        );
    });
  // From the form of an income or expense. The line stays, struck through.
  async function remove(original: BookTransaction) {
    const row = activeEditor.current?.line;
    if (!row) return book.remove(original);
    const key = lineKey(row);
    // First the mark: the line must not be gone for a moment.
    mark(key, { row, currency, undo: null });
    try {
      const undo = await book.removeWithUndo(original);
      mark(key, { row, currency, undo });
      AccessibilityInfo.announceForAccessibility(editText("deletedHere"));
      return original.id;
    } catch (error) {
      mark(key, null);
      throw error;
    }
  }
  /** Where a line came from and what can be done about it, for an opened one. */
  const details = (entry: CashMovement) => {
    const key = lineKey(entry);
    const doing = acting?.key === key ? acting : null;
    const { customer, transaction, source } = entry;
    const reasons: RecordText[] = [];
    let start: BarButton | null = null;
    let end: BarButton | null = null;
    if (source === "private" || source === "shared") {
      const name = { text: entry.name };
      if (!customer) reasons.push({ key: "fromTallyOnly" });
      else if (customer.state === "removed" && !returned.has(returnKey(entry))) {
        reasons.push({ key: "cashOrphan", values: { name } });
        const about = `${entry.name}, ${amountText(Number(entry.amount), currency)}`;
        const options = { about, disabled: !!acting || waiting };
        if (book.canEdit)
          start = recordBarButton({ action: "bringBack" }, () => void bringBack(entry), {
            ...options,
            busy: doing?.doing === "bringBack",
          });
        if (source === "private" && book.canDelete)
          end = recordBarButton(
            { action: "delete" },
            () => setQuestion({ asked: deleteLeftoverQuestion(entry, currency), row: entry }),
            { ...options, busy: doing?.doing === "delete" },
          );
        if (!start && !end)
          reasons.push({ key: "whyView", values: { owner: { word: "ownerWord" } } });
      } else {
        reasons.push({ key: "cashFromTally", values: { name } });
        start = {
          label: editText("openTally"),
          accessibilityLabel: actionAbout(editText("openTally"), entry.name),
          icon: "open-outline",
          onPress: () =>
            router.push({
              pathname: "/person/[id]",
              params: { id: customer.personId, entry: entry.id, currency },
            }),
        };
      }
    } else if (transaction?.bill) {
      const number = { text: billNumber(entry.id, transaction.bill) };
      reasons.push({ key: "whyBill", values: { number } });
      start = recordBarButton({ action: "openBill", values: { number } }, () =>
        router.push({ pathname: "/bill-book", params: { id: entry.id } }),
      );
    } else if (source === "hawala") {
      const number = { text: hawalaNumber(entry) };
      const account = getAccountIdSync();
      const vault = cash.vaultId;
      reasons.push({ key: "whyHawala", values: { number } });
      if (account && vault)
        start = recordBarButton({ action: "openHawala", values: { number } }, () =>
          router.push({ pathname: "/hawala", params: { id: entry.token, vault, account } }),
        );
    } else if (transaction)
      start = recordBarButton({ action: "edit" }, () => openForm(entry), {
        about: lineLabel(entry),
      });
    return (
      <>
        {entry.canClassify && (
          <CashQuestion
            answer={doing?.cash ?? entry.cash}
            disabled={!!acting || waiting}
            onAnswer={(value) => void answer(entry, value)}
          />
        )}
        {entry.problem && (
          <View style={s.problem}>
            <Button
              variant="secondary"
              label={t("credit.discard")}
              disabled={!!acting || waiting}
              onPress={() => setDiscard(entry)}
            />
          </View>
        )}
        <TallyReasons reasons={reasons} />
        <RecordActions
          testID="cash-line-actions"
          start={start}
          end={end}
          isScrolling={lines.isScrolling}
        />
      </>
    );
  };
  if (!currency)
    return (
      <View style={[s.page, { paddingBottom: bottomClearance }]}>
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
            disabled={target.date <= "1900-01-01"}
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
            {late ? (
              <LoadingIndicator size={14} />
            ) : (
              <Ionicons name="chevron-down" size={14} />
            )}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={c.next}
            accessibilityState={{ disabled: target.date >= today }}
            disabled={target.date >= today}
            style={s.arrow}
            onPress={() => go(1)}
          >
            <Ionicons
              name={rtl ? "chevron-back" : "chevron-forward"}
              size={18}
              color={target.date >= today ? colors.borderEmphasis : colors.textEmphasis}
            />
          </Pressable>
        </View>
        {showCurrency && (
          <CurrencySelector
            compact
            value={currency}
            allowedCurrencies={data.currencies}
            onChange={(code) => choose(target.date, code)}
          />
        )}
      </View>
      <View style={s.totals}>
        <OtherCurrencies totals={data.others ?? []} onPick={(code) => choose(target.date, code)} />
        <Pressable
          accessibilityRole={data.canSave ? "button" : "text"}
          disabled={!data.canSave}
          style={({ pressed }) => [s.between, row, s.opening, pressed && s.pressed]}
          onPress={() => {
            if (!waiting) setCount("opening");
          }}
        >
          <View style={s.grow}>
            <Text style={[s.label, dir]}>
              {moneyLabel(noStart && data.canSave ? c.setOpening : c.opening)}
            </Text>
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
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((v) => !v)}
          style={[s.breakdown, row]}
        >
          <View style={s.grow}>
            <FlowComparison
              name={currency}
              unit={getCurrencyLabel(currency)}
              incoming={day.income + day.received + day.exchangeIn}
              outgoing={day.spent + day.lent + day.exchangeOut}
              inLabel={c.cashIn}
              outLabel={c.cashOut}
            />
          </View>
          <Ionicons
            name={expanded ? "chevron-up" : "chevron-down"}
            color={colors.textSubtle}
            size={15}
          />
        </Pressable>
        {expanded &&
          (["income", "received", "exchangeIn", "spent", "lent", "exchangeOut"] as const).map((key) =>
            day[key] > 0 ? (
              <CashLine
                key={key}
                label={c[key]}
                signed
                value={key === "spent" || key === "lent" || key === "exchangeOut" ? -day[key] : day[key]}
              />
            ) : null,
          )}
        <View style={[s.between, row, s.balance]}>
          <View style={s.grow}>
            <Text style={[s.note, dir]}>{moneyLabel(noStart ? c.net : c.expected)}</Text>
            <Text style={[s.total, dir]} adjustsFontSizeToFit numberOfLines={1}>
              {money(summary.expected ?? summary.net)}
            </Text>
          </View>
          {data.canSave && (
            <Button
              variant="secondary"
              size="pill"
              label={day.counted === null ? c.count : c.reviewCount}
              onPress={() => {
                if (!waiting) setCount("counted");
              }}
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
        {cash.syncWarning ? (
          <Text style={[s.note, dir]}>{tx.syncFailed}</Text>
        ) : (
          data.pending &&
          !!getSessionAccountIdSync() && <Text style={[s.note, dir]}>{tx.pending}</Text>
        )}
        {data.supportsExchanges && data.canCreate && (
          <Button variant="secondary" size="pill" label={c.exchange} icon="swap-horizontal-outline"
            onPress={() => {
              if (data.enabled.length < 2) toast.push(c.exchangeCurrencies, "error");
              else if (!waiting) setExchange({});
            }} />
        )}
      </View>
      {day.sales > 0n && (
        <View style={s.totals} testID="cash-book-sales">
          <CashLine label={amountLabelWithCurrency(c.sales, currency)} value={day.sales} emphasis />
          {data.canShowSaleCost && (day.soldCost === null ? (
            <Text style={[s.note, dir]}>{c.missingSaleCost}</Text>
          ) : (
            <>
              <CashLine label={c.costOfSales} value={day.soldCost} />
              <CashLine
                label={day.estimatedCost ? c.estimatedProfit : c.grossProfit}
                value={day.sales - day.soldCost}
                emphasis
                signed
              />
            </>
          ))}
        </View>
      )}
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
      {(!!reviewCount || reviewing) && (
        <Pressable
          style={[s.review, row]}
          accessibilityRole="button"
          accessibilityState={{ expanded: reviewing }}
          onPress={() => change({ review: !reviewing, query: "", answered: new Map() })}
        >
          <Ionicons
            name={reviewing ? "arrow-undo-outline" : "help-circle-outline"}
            size={18}
            color={colors.textSubtle}
          />
          <Text style={[s.label, dir]}>
            {reviewing ? c.records : c.review + " (" + reviewCount + ")"}
          </Text>
        </Pressable>
      )}
      {reviewing && <Text style={[s.note, dir]}>{c.reviewHint}</Text>}
      {(rows.length > 0 || !!query) && (
        <View style={[s.search, row]}>
          <Ionicons name="search-outline" color={colors.textMuted} size={18} />
          <View style={s.grow}>
            <TextInput
              ref={searchField}
              accessibilityLabel={c.search}
              placeholder={c.search}
              placeholderTextColor={colors.textMuted}
              style={[s.searchText, dir]}
              value={query}
              rejectResponderTermination={false}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              onChangeText={(value) => change({ query: value })}
              returnKeyType="search"
              maxLength={140}
            />
            {/* Android's EditText can capture a drag before the list sees it.
                Let the list cancel the tap, then leave native text selection alone. */}
            {Platform.OS === "android" && !searchFocused && (
              <Pressable
                testID="cash-search-tap"
                accessible={false}
                style={StyleSheet.absoluteFill}
                onPress={() => searchField.current?.focus()}
              />
            )}
          </View>
          {!!query && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("person.search.clear")}
              style={s.arrow}
              onPress={() => change({ query: "" })}
            >
              <Ionicons name="close-circle" size={18} color={colors.textMuted} />
            </Pressable>
          )}
        </View>
      )}
    </>
  );
  return (
    <View style={s.page}>
      <View
        collapsable={false}
        testID="cash-book-content"
        style={s.grow}
        pointerEvents={editor || exchange ? "none" : "auto"}
        accessibilityElementsHidden={!!(editor || exchange)}
        importantForAccessibility={editor || exchange ? "no-hide-descendants" : "auto"}
      >
        <FlatList
          {...dockScroll}
          {...lines.scroll}
          ref={list}
          data={rows}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          keyExtractor={(entry) => lineKey(entry.row)}
          refreshing={cash.refreshing}
          onRefresh={cash.refresh}
          contentContainerStyle={[s.body, { paddingBottom: listClearance + space.xl }]}
          scrollIndicatorInsets={{ bottom: listClearance }}
          ListHeaderComponent={listHeader}
          ListEmptyComponent={
            <Text style={[s.note, dir, s.block]}>{query ? tx.noMatches : c.empty}</Text>
          }
          renderItem={({ item: { row: entry, deleted: line, refused }, index }) => {
            const key = lineKey(entry);
            const isOpen = !line && lines.opened.has(key);
            return (
              <CashBookLine
                row={entry}
                open={isOpen || !!refused}
                deleted={!!line}
                onPress={() => open(entry)}
                onShown={(view) => lines.shown(key, index, view)}
                details={
                  line ? (
                    <DeletedCashBar line={line} onBack={() => mark(key, { ...line, back: true })} />
                  ) : refused ? (
                    <>
                      <View style={s.refused}>
                        <TallyNotice text={refusedDeletionText(refused, book.canDelete)} />
                      </View>
                      {isOpen && details(entry)}
                    </>
                  ) : isOpen ? (
                    details(entry)
                  ) : null
                }
              />
            );
          }}
        />
        {/* Keep the footer laid out behind the sheet for its exit transition. */}
        {canAdd && (
          <EntryActionPair
            rtl={rtl}
            style={[s.buttons, { bottom: bottomClearance + space.md }]}
            onLayout={({ nativeEvent }) =>
              setActionHeight(Math.max(ENTRY_ACTION_HEIGHT, Math.ceil(nativeEvent.layout.height)))
            }
            incoming={{
              label: c.cashIn,
              testID: "cash-action-income",
              onPress: () => openEditor({ kind: "income" }),
            }}
            outgoing={{
              label: c.cashOut,
              testID: "cash-action-expense",
              onPress: () => openEditor({ kind: "expense" }),
            }}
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
          book={{ ...book, remove }}
          editor={editor}
          data={data}
          vault={cash.vaultId}
          close={(saved) => {
            if (activeEditor.current?.editor !== editor) return;
            activeEditor.current = null;
            setEditor(null);
            if (saved && (saved.date !== day.date || saved.currency !== currency))
              choose(saved.date, saved.currency);
          }}
        />
      )}
      {exchange && cash.vaultId && (
        <CashExchangeEditor
          day={day.date}
          currency={currency}
          currencies={data.enabled}
          original={exchange.original}
          canCreate={data.canCreate}
          save={(draft) => cash.recordExchange(draft, exchange.original)}
          voidExchange={async () => { if (exchange.original) await cash.voidExchange(exchange.original); }}
          discard={() => cash.discard(exchange.original)}
          close={(date, code) => {
            setExchange(null);
            if (date && code && (date !== day.date || code !== currency)) choose(date, code);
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
      <RecordQuestion
        question={question?.asked ?? null}
        onKeep={() => setQuestion(null)}
        onConfirm={() => {
          setQuestion(null);
          if (question) void deleteLeftover(question.row);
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
          if (discard)
            void act({ key: discard === "day" ? "" : lineKey(discard), doing: "discard" }, () =>
              cash.discard(discard === "day" ? undefined : discard),
            );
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
  body: { paddingHorizontal: space.lg, paddingTop: space.md },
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
  buttons: { position: "absolute", left: space.lg, right: space.lg },
  breakdown: { minHeight: TOUCH_MIN, alignItems: "center", gap: space.xs },
  search: {
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    alignItems: "center",
    gap: space.sm,
    marginVertical: space.xs,
  },
  searchText: { ...typography.body, color: colors.textDefault, minHeight: TOUCH_MIN },
  review: { minHeight: TOUCH_MIN, alignItems: "center", gap: space.xs },
  action: {
    ...typography.body,
    fontWeight: "500",
    textAlign: "center",
    color: colors.textDefault,
    flexShrink: 1,
  },
  section: { ...typography.title, color: colors.textEmphasis, flexShrink: 1 },
  block: { paddingVertical: space.sm },
  pressed: { opacity: 0.62 },
  problem: { paddingHorizontal: 14, paddingBottom: 10 },
  // As high as the bar with "Deleted" that stood here, so the lines below stay in place.
  refused: { minHeight: TOUCH_MIN + 18 },
  history: { padding: space.lg },
  historyDay: {
    paddingVertical: space.md,
    gap: space.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderDefault,
  },
});
