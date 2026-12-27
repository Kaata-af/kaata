import { Ionicons } from "@expo/vector-icons";
import { useMemo, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useCalendar } from "../lib/calendar";
import { colors } from "../lib/colors";
import { getCurrencyLabel, hasCurrencyChoice } from "../lib/currency";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { amountText, editText } from "../lib/edit-text";
import { formatDate } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import { fromMinorUnits, parseAmountInput, toMinorUnits } from "../lib/money";
import { recurringCopy } from "../lib/recurring-copy";
import { isMetal } from "../lib/receipt-method";
import { deleteTransactionQuestion } from "../lib/book-questions";
import { cashCopy } from "../lib/cash-copy";
import { entryEditorStyles } from "../lib/entry-editor-styles";
import { inventoryCopy } from "../lib/inventory-copy";
import type { RecordQuestion as Question } from "../lib/record-view";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import {
  canUndoTransaction,
  type BookTransaction,
  type TransactionInput,
  type useTransactions,
} from "../lib/transactions";
import {
  formatTransactionAmount,
  isIncome,
  needsReview,
  transactionDay,
  transactionTime,
} from "../lib/transaction-view";
import { Button } from "./Button";
import { CalendarDayPicker } from "./CalendarDayPicker";
import { ConfirmDialog } from "./ConfirmDialog";
import { CurrencySelector } from "./CurrencySelector";
import { useFieldProblem } from "./useFieldProblem";
import { FormField, LTR_INPUT } from "./FormField";
import { EntrySaveBar } from "./EntrySaveBar";
import { SheetKeyboardAvoidingView, SheetScrollView } from "./PageSheet";
import { ProtectedModal } from "./ProtectedModal";
import { RecordActions, recordBarButton } from "./RecordActions";
import { RecordQuestion } from "./RecordQuestion";
import { RecurringEditor, scheduleFromRecurringDraft, type RecurringDraft } from "./RecurringEditor";
import { ScreenHeader } from "./SettingsScreen";
import { StockPicker, StockSummary, useStockSelection } from "./StockPicker";
import type { Product } from "../lib/inventory-model";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";

type Kind = TransactionInput["kind"];
type Action = "remove" | "discard" | "leave" | "save";

function TransactionDetails({ row, products }: { row: TransactionInput; products: Product[] }) {
  const copy = transactionCopy[getLocale()];
  const dir = textDir(useIsRTL());
  const amount = (isIncome(row.kind) ? "+" : "−") + formatTransactionAmount(row.amount_minor);
  return (
    <View style={s.summary}>
      <Text style={[s.title, dir]}>
        {copy[row.kind]} {ltrIsolate(amount + " " + getCurrencyLabel(row.currency))}
      </Text>
      <Text style={[s.body, dir]}>{formatDate(transactionTime(row.date))}</Text>
      {!!row.stock?.length && (
        <StockSummary items={row.stock} products={products} currency={row.currency} />
      )}
      {!!row.category && <Text style={[s.title, dir]}>{row.category}</Text>}
      {!!row.note && <Text style={[s.body, dir]}>{row.note}</Text>}
    </View>
  );
}

export function TransactionEditor(props: {
  book: ReturnType<typeof useTransactions>;
  original?: BookTransaction;
  cashEntry?: { kind: "income" | "expense"; date: string };
  currency: string;
  enabled: readonly string[];
  close: (saved?: TransactionInput) => void;
}) {
  const { book, original, cashEntry, enabled, close } = props;
  const copy = transactionCopy[getLocale()];
  const cash = cashCopy[getLocale()];
  const repeat = recurringCopy[getLocale()];
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const calendar = useCalendar();
  const reduced = useSheetMotionPreference();

  // Keep a snapshot of the row that was actually opened. A remote refresh must
  // never retarget this editor to a newer revision without the user's consent.
  const [start] = useState(() => ({
    currency: original?.currency ?? props.currency,
    date: original?.date ?? cashEntry?.date ?? transactionDay(Date.now()),
    amount: original ? String(fromMinorUnits(original.amount_minor)) : "",
    category: original?.category ?? "",
    note: original?.note ?? "",
    kind: original?.kind ?? cashEntry?.kind ?? "sale",
  }));
  const [amount, setAmount] = useState(start.amount);
  const [kind, setKind] = useState<Kind>(start.kind);
  const [currency, setCurrency] = useState(start.currency);
  const [day, setDay] = useState(start.date);
  const [category, setCategory] = useState(start.category);
  const [note, setNote] = useState(start.note);
  const [recurring, setRecurring] = useState<RecurringDraft | null>(null);
  const canRepeat = !original && !cashEntry && !isMetal(currency) && (kind === "income" || kind === "expense");
  const stock = useStockSelection({
    captureSaleCost: kind === "sale",
    saleToday: kind === "sale" && !original && day === transactionDay(Date.now()),
    scope: JSON.stringify([book.vaultId, original?.id]),
    direction: kind === "sale" ? "out" : kind === "purchase" ? "in" : null,
    currency,
    originalCurrency: original?.currency,
    originalLines: original?.stock,
    originalDirection:
      original?.kind === "purchase" ? "in" : original?.kind === "sale" ? "out" : undefined,
  });
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [confirm, setAction] = useState<Action>("leave");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);
  const [busy, setBusy] = useState(false),
    writing = useRef(false);
  const [error, setError] = useState("");
  const fields = useFieldProblem(error, setError);
  // Dates that are typed but not chosen yet.
  const typing = useRef({ day: false, repeat: false });
  const onTyping = (field: "day" | "repeat") => (value: boolean) => {
    typing.current[field] = value;
    if (!value) setError("");
  };
  const review = !!original && needsReview(original);
  const removed = !!original?.server?.deleted;
  const editable = original ? book.canEdit && !original.deleted && !removed : book.canCreate;
  const deleteTarget = original?.server ?? original;
  const lockedStock = !stock.gold && !!deleteTarget?.stock?.length;
  const locked = lockedStock && (kind !== start.kind || currency !== start.currency);
  const deletable = original && book.canDelete && !removed && !lockedStock;
  // A form without its Delete button says why, so nobody looks for it.
  const why =
    !original || removed || deletable
      ? ""
      : book.canDelete
        ? inventoryCopy[getLocale()].goldInventoryHint
        : book.canEdit
          ? ""
          : editText(book.canCreate ? "whyAdd" : "whyView", { owner: editText("ownerWord") });
  const title = cashEntry
    ? isIncome(kind)
      ? cash.cashIn
      : cash.cashOut
    : !original
      ? copy.create
      : editable
        ? copy.edit
        : copy.details;
  const dirty =
    !!recurring || stock.dirty ||
    amount !== start.amount ||
    kind !== start.kind ||
    day !== start.date ||
    currency !== start.currency ||
    note !== start.note ||
    category !== start.category;
  const choices =
    original && !enabled.includes(original.currency) ? [original.currency, ...enabled] : enabled;
  const suggestions = useMemo(() => {
    if (cashEntry) return [];
    const list = new Set<string>();
    for (const row of book.rows) {
      if (row.bill || row.deleted || !row.category || row.kind !== kind) continue;
      if (
        !row.category.toLowerCase().startsWith(category.trim().toLowerCase()) ||
        row.category === category
      )
        continue;
      list.add(row.category);
      if (list.size === 4) break;
    }
    return [...list];
  }, [book.rows, kind, category, cashEntry]);

  // Keep the action and its copy stable through the dialog's exit animation.
  const ask = (action: Action) => {
    Keyboard.dismiss();
    setAction(action);
    setConfirmOpen(true);
  };
  const dismiss = () => {
    if (writing.current) return;
    if (dirty) ask("leave");
    else close();
  };
  async function apply(action: Action) {
    if (writing.current) return;
    setConfirmOpen(false);
    setQuestion(null);
    if (action === "leave") {
      close();
      return;
    }
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      if (action === "save" && editable) {
        if (locked || stock.invalid) return;
        const major = parseAmountInput(amount);
        if (major == null) {
          fields.mark("amount", t("entry.invalidAmount"));
          return;
        }
        if (Array.from(category.trim()).length > 60 || Array.from(note.trim()).length > 500) {
          fields.mark(Array.from(category.trim()).length > 60 ? "category" : "note",
            cashEntry ? copy.cashTextLimit : copy.textLimit);
          return;
        }
        if (!choices.includes(currency)) {
          setError(t("entry.currency.disabled"));
          return;
        }
        if (recurring) {
          if (!canRepeat || !book.vaultId) {
            fields.mark("schedule", repeat.invalidSchedule);
            return;
          }
          const schedule = scheduleFromRecurringDraft(recurring, toMinorUnits(major));
          if (!schedule) {
            fields.mark("schedule", repeat.invalidSchedule);
            return;
          }
          const { saveRecurringPlan } = await import("../lib/recurring-store");
          await saveRecurringPlan(book.vaultId, {
            kind: "transaction", direction: kind, currency, category: category.trim(), note: note.trim(),
          }, schedule, recurring.notification);
          if (recurring.notification !== "off") {
            void import("../lib/recurring-notifications")
              .then(({ requestRecurringNotifications }) => requestRecurringNotifications())
              .catch(() => {});
          }
          close();
          return;
        }
        // A new money entry affects cash. Editing older records must not
        // reclassify a bank, non-cash or unclassified transaction.
        const method = original ? original.payment_method : "cash";
        const next: TransactionInput = {
          ...(stock.dirty ? { stock: stock.lines } : {}),
          ...(method && !isMetal(currency) ? { payment_method: method } : {}),
          amount_minor: toMinorUnits(major),
          currency,
          date: day,
          category: category.trim(),
          note: note.trim(),
          kind,
        };
        await book.save(next, original);
        close(next);
      } else if (original && action === "discard" && review) {
        await book.discard(original);
        close();
      } else if (original && action === "remove" && deletable) {
        await book.remove(original);
        close();
      } else setError(copy.unavailable);
    } catch (failure) {
      setError(
        (failure as { code?: string } | null)?.code === "changed"
          ? editText("changedSince")
          : recurring
            ? repeat.scheduleFailed
            : copy.saveFailed,
      );
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  const saveAction = editable ? {
    disabled: locked || stock.invalid || !choices.includes(currency) || (!!original && !review && !dirty),
    loading: busy,
    label: recurring ? repeat.saveSchedule : original ? t("entry.saveChanges") : t("entry.save"),
    onPress: () => {
      Keyboard.dismiss();
      if (typing.current.day || typing.current.repeat) setError(t("person.date.typeFinish"));
      else if (review && original.server) ask("save");
      else void apply("save");
    },
  } : undefined;

  return (
    <ProtectedModal
      sheet={busy || confirmOpen || question ? "locked" : dirty ? "guarded" : "dismissible"}
      presentationStyle={cashEntry ? "fullScreen" : undefined}
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={dismiss}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader
          title={title}
          onBack={dismiss}
          isRTL={rtl}
          backDisabled={busy}
          backLabel={cashEntry ? t("common.cancel") : undefined}
        />
        <SheetKeyboardAvoidingView
          style={s.grow}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          saveAction={review ? undefined : saveAction}
        >
          <SheetScrollView
            ref={fields.scroll}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={cashEntry ? s.cashForm : s.form}
          >
            {review && (
              <View style={s.callout}>
                <Text style={[s.title, dir]}>
                  {removed
                    ? copy.removed
                    : original.deleted
                      ? copy.deletion
                      : copy[original.status === "conflict" ? "conflict" : "blocked"]}
                </Text>
                {!removed && (
                  <Text style={[s.body, dir]}>
                    {original.status === "conflict" ? copy.conflictHint : copy.blockedHint}
                  </Text>
                )}
                {original.server && !removed && (
                  <>
                    <Text style={[s.title, dir]}>{copy.server}</Text>
                    <TransactionDetails row={original.server} products={stock.inventory.products} />
                  </>
                )}
                <Button
                  variant="secondary"
                  label={t("credit.discard")}
                  disabled={busy}
                  onPress={() => ask("discard")}
                />
                <Text style={[s.title, dir]}>{copy.onPhone}</Text>
              </View>
            )}
            {!editable ? (
              original ? (
                <TransactionDetails row={original} products={stock.inventory.products} />
              ) : (
                <Text style={[s.body, dir]}>{copy.unavailable}</Text>
              )
            ) : (
              <>
                {!cashEntry && (
                  <View style={s.kinds}>
                    {(
                      [
                        ["sale", "income"],
                        ["purchase", "expense"],
                      ] as const
                    ).map((pair) => (
                      <View key={pair[0]} style={[s.line, rowDir(rtl)]}>
                        {pair.map((key) => {
                          const selected = key === kind;
                          const incoming = isIncome(key);
                          const ink = incoming ? colors.collectText : colors.payText;
                          return (
                            <Pressable
                              key={key}
                              accessibilityRole="radio"
                              accessibilityState={{ checked: selected }}
                              disabled={busy}
                              onPress={() => {
                                if (
                                  key !== kind &&
                                  stock.lines.length &&
                                  (key === "sale" || key === "purchase")
                                )
                                  setAmount("");
                                setKind(key);
                              }}
                              style={[
                                s.choice,
                                rowDir(rtl),
                                selected && {
                                  borderColor: ink,
                                  backgroundColor: incoming ? colors.collectBg : colors.payBg,
                                },
                              ]}
                            >
                              <Ionicons
                                name={
                                  incoming ? "arrow-down-circle-outline" : "arrow-up-circle-outline"
                                }
                                color={ink}
                                size={20}
                              />
                              <Text
                                style={[
                                  s.choiceLabel,
                                  { color: selected ? ink : colors.textDefault },
                                ]}
                              >
                                {copy[key]}
                              </Text>
                              {selected && <Ionicons name="checkmark" size={16} color={ink} />}
                            </Pressable>
                          );
                        })}
                      </View>
                    ))}
                  </View>
                )}

                {cashEntry && day !== transactionDay(Date.now()) && (
                  <Text style={[s.hint, dir]}>{formatDate(transactionTime(day))}</Text>
                )}
                <FormField
                  label={t("entry.amount.labelTemplate", {
                    code: ltrIsolate(getCurrencyLabel(currency)),
                  })}
                  keyboardType="decimal-pad"
                  {...fields.field("amount")}
                  value={amount}
                  editable={!busy}
                  placeholder="0"
                  onChangeText={(value) => {
                    setAmount(value);
                    setError("");
                  }}
                  maxLength={24}
                  style={[cashEntry ? s.cashAmount : s.amount, LTR_INPUT]}
                  trailing={
                    hasCurrencyChoice(currency, choices) ? (
                      <CurrencySelector
                        compact
                        value={currency}
                        onChange={(code) => {
                          if (code !== currency && stock.lines.length) setAmount("");
                          setCurrency(code);
                        }}
                        allowedCurrencies={choices}
                        disabled={busy}
                        onOpen={Keyboard.dismiss}
                      />
                    ) : null
                  }
                />

                {!choices.includes(currency) ? (
                  <Text style={[s.hint, s.red, dir]}>{t("entry.currency.disabled")}</Text>
                ) : (
                  currency !== start.currency &&
                  !!amount && <Text style={[s.hint, dir]}>{t("entry.currency.editHint")}</Text>
                )}
                {!cashEntry && (
                  <StockPicker
                    selection={stock}
                    amount={amount}
                    changeAmount={(value) => {
                      setAmount(value);
                      setError("");
                    }}
                    disabled={busy}
                  />
                )}
                {!cashEntry && (
                  <View style={s.date}>
                    <Text style={[s.label, dir]}>{copy.date}</Text>
                    <Pressable
                      style={[s.dateField, rowDir(rtl)]}
                      accessibilityRole="button"
                      disabled={busy}
                      accessibilityState={{ expanded: calendarOpen }}
                      onPress={() => {
                        Keyboard.dismiss();
                        setCalendarOpen(!calendarOpen);
                      }}
                    >
                      <Ionicons name="calendar-outline" size={20} color={colors.textSubtle} />
                      <Text style={[s.title, s.grow, dir]}>{formatDate(transactionTime(day))}</Text>
                      <Ionicons
                        name={calendarOpen ? "chevron-up" : "chevron-down"}
                        size={16}
                        color={colors.textSubtle}
                      />
                    </Pressable>
                    {calendarOpen && (
                      <CalendarDayPicker
                        value={transactionTime(day)}
                        calendar={calendar}
                        isRTL={rtl}
                        disabled={busy}
                        minimum={new Date(1900, 0, 1).getTime()}
                        onChange={(value) => {
                          setDay(transactionDay(value));
                          setCalendarOpen(false);
                        }}
                        onTyping={onTyping("day")}
                      />
                    )}
                  </View>
                )}
                <FormField
                  label={cashEntry ? copy.cashItem : copy.category}
                  {...fields.field("category")}
                  value={category}
                  editable={!busy}
                  maxLength={120}
                  onChangeText={(value) => { setCategory(value); setError(""); }}
                  placeholder={cashEntry ? undefined : copy.categoryHint}
                />
                {suggestions.length > 0 && (
                  <View style={[s.suggestions, rowDir(rtl)]}>
                    {suggestions.map((item) => (
                      <Pressable
                        key={item}
                        accessibilityRole="button"
                        style={s.suggestion}
                        disabled={busy}
                        onPress={() => setCategory(item)}
                      >
                        <Text numberOfLines={1} style={s.body}>
                          {item}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                )}
                <FormField
                  label={t("entry.note.label")}
                  {...fields.field("note")}
                  value={note}
                  editable={!busy}
                  maxLength={1000}
                  multiline
                  onChangeText={(value) => { setNote(value); setError(""); }}
                  style={cashEntry ? s.cashNote : s.note}
                />
                {(canRepeat || recurring) && (
                  <View ref={fields.anchor("schedule")}>
                    {!!fields.field("schedule").error && <Text style={[s.red, dir]}>{error}</Text>}
                    <RecurringEditor
                      value={recurring}
                      onChange={(value) => { setRecurring(value); setError(""); }}
                      disabled={busy}
                      defaultStartDate={day >= transactionDay(Date.now()) ? day : transactionDay(Date.now())}
                      onTyping={onTyping("repeat")}
                      behindMore
                    />
                  </View>
                )}
              </>
            )}
            {deletable && deleteTarget && (
              <View style={s.delete}>
                <RecordActions
                  testID="transaction-actions"
                  place="form"
                  end={recordBarButton(
                    { action: "delete" },
                    () => {
                      Keyboard.dismiss();
                      setQuestion(
                        deleteTransactionQuestion(deleteTarget, canUndoTransaction(original)),
                      );
                    },
                    {
                      about: `${copy[deleteTarget.kind]} ${amountText(deleteTarget.amount_minor, deleteTarget.currency)}`,
                      disabled: busy,
                    },
                  )}
                />
              </View>
            )}
            {!!why && <Text style={[s.hint, s.why, dir]}>{why}</Text>}
          </SheetScrollView>
          {(saveAction || !!error) && (
            <EntrySaveBar>
              {!!error && (
                <Text accessibilityLiveRegion="polite" style={[s.red, dir]}>
                  {error}
                </Text>
              )}
              {saveAction && <Button {...saveAction} fullWidth />}
            </EntrySaveBar>
          )}
        </SheetKeyboardAvoidingView>
      </SheetSurface>
      <ConfirmDialog
        visible={confirmOpen}
        emphasizeCancel={confirm === "leave"}
        destructive={confirm !== "save"}
        title={
          confirm === "leave"
            ? copy.draftTitle
            : confirm === "save"
              ? copy.replaceTitle
              : copy.discardTitle
        }
        description={
          confirm === "leave"
            ? undefined
            : confirm === "save"
              ? copy.replaceBody
              : copy.discardBody
        }
        confirmLabel={confirm === "save" ? t("entry.save") : t("credit.discard")}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          if (confirmOpen) void apply(confirm);
        }}
      />
      <RecordQuestion
        question={question}
        onKeep={() => setQuestion(null)}
        onConfirm={() => void apply("remove")}
      />
    </ProtectedModal>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  form: { padding: space.lg },
  // FormField supplies the gap between fields in this editor.
  cashForm: { ...entryEditorStyles.body, gap: 0 },
  grow: { flex: 1 },
  callout: {
    padding: space.md,
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
    gap: space.sm,
    marginBottom: space.lg,
  },
  summary: {
    padding: space.md,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgDefault,
    borderRadius: radius.md,
    gap: space.sm,
  },
  kinds: { gap: space.sm, marginBottom: space.xl },
  line: { gap: space.sm },
  choice: {
    minHeight: TOUCH_MIN,
    flex: 1,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.sm,
    padding: space.sm,
    gap: space.xs,
    alignItems: "center",
    justifyContent: "center",
  },
  choiceLabel: { ...typography.label, flexShrink: 1, textAlign: "center" },
  amount: { ...typography.numRow, lineHeight: undefined },
  cashAmount: { ...entryEditorStyles.amount, borderRadius: radius.md },
  cashNote: { ...entryEditorStyles.note, minHeight: 84 },
  note: { minHeight: 84, paddingVertical: space.md, textAlignVertical: "top" },
  hint: { ...typography.bodySm, color: colors.textSubtle, marginBottom: space.md },
  title: { ...typography.label, color: colors.textEmphasis },
  label: { ...typography.bodySm, color: colors.textDefault },
  body: { ...typography.body, color: colors.textDefault },
  date: { marginBottom: space.xl, gap: space.sm },
  dateField: {
    minHeight: TOUCH_MIN,
    paddingHorizontal: space.md,
    alignItems: "center",
    gap: space.sm,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderDefault,
  },
  suggestions: { flexWrap: "wrap", gap: space.sm, marginTop: -space.md, marginBottom: space.md },
  suggestion: {
    maxWidth: "100%",
    borderRadius: radius.pill,
    backgroundColor: colors.bgMuted,
    minHeight: TOUCH_MIN,
    paddingHorizontal: space.md,
    justifyContent: "center",
  },
  delete: { marginTop: space.lg },
  why: { marginTop: space.lg },
  red: { ...typography.body, color: colors.danger },
});
