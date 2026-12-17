import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  blankLine,
  calculateBill,
  prepareBill,
  startBill,
  type BillDraft,
  type BillRow,
  type DraftLine,
} from "../lib/bill-book";
import { billBookCopy } from "../lib/bill-book-copy";
import { useCalendar } from "../lib/calendar";
import { cashCopy } from "../lib/cash-copy";
import { colors } from "../lib/colors";
import { getCurrentCurrencyCode, getEnabledCurrencies } from "../lib/currency";
import { listAllPeopleForSearch } from "../lib/db";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { formatDate } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import { fromMinorUnits } from "../lib/money";
import { isMetal, receiptMethodCopy } from "../lib/receipt-method";
import { normalize } from "../lib/search";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import { billSubtotal } from "../lib/transaction-model";
import {
  formatTransactionAmount as money,
  transactionDay,
  transactionTime,
} from "../lib/transaction-view";
import type { useTransactions } from "../lib/transactions";
import { Button } from "./Button";
import { CalendarDayPicker } from "./CalendarDayPicker";
import { ConfirmDialog } from "./ConfirmDialog";
import { CurrencySelector } from "./CurrencySelector";
import { FormField, LTR_INPUT } from "./FormField";
import { ProtectedModal } from "./ProtectedModal";
import { ReceiptMethodPicker } from "./ReceiptMethodPicker";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";

type Props = {
  vault: string;
  book: ReturnType<typeof useTransactions>;
  original?: BillRow;
  initialDate?: string;
  initialCurrency?: string;
  close: (id?: string) => void;
};

export function BillEditor({ vault, book, original, initialDate, initialCurrency, close }: Props) {
  const rtl = useIsRTL(),
    row = rowDir(rtl),
    dir = textDir(rtl);
  const locale = getLocale();
  const c = billBookCopy[locale],
    cash = cashCopy[locale],
    trans = transactionCopy[locale];
  const calendar = useCalendar();
  const reduced = useSheetMotionPreference();
  const [choices, setChoices] = useState<string[]>();
  const [customers, setCustomers] = useState<string[]>([]);
  const [initial, setInitial] = useState<BillDraft>();
  const [draft, setDraft] = useState<BillDraft>();
  const latest = useRef<BillDraft | undefined>(undefined);
  const [suggest, setSuggest] = useState(false);
  const [showCalendar, setShowCalendar] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmLeave, setConfirmLeave] = useState(false);
  const writing = useRef(false);
  const mounted = useRef(true);
  const nextKey = useRef(original?.bill.items.length ?? 1);

  useEffect(() => {
    mounted.current = true;
    let active = true;
    void getEnabledCurrencies(vault)
      .then((codes) => {
        if (!active) return;
        const choices = codes.filter((code) => !isMetal(code));
        const current =
          initialCurrency && choices.includes(initialCurrency)
            ? initialCurrency
            : getCurrentCurrencyCode();
        const start = startBill(choices.includes(current) ? current : (choices[0] ?? ""), original);
        if (
          !original &&
          typeof initialDate === "string" &&
          /^(19|[2-9]\d)\d{2}-\d\d-\d\d$/.test(initialDate) &&
          transactionDay(transactionTime(initialDate)) === initialDate
        )
          start.date = initialDate;
        setInitial(start);
        latest.current = start;
        setDraft(start);
        setChoices(choices);
      })
      .catch(() => {
        if (active) setError(trans.failed);
      });
    // A typed customer label is a snapshot. Choosing a saved name never writes a tally.
    void listAllPeopleForSearch(vault)
      .then((people) => {
        if (active)
          setCustomers([...new Set(people.filter((p) => !p.archived_at).map((p) => p.name))]);
      })
      .catch(() => {});
    return () => {
      active = false;
      mounted.current = false;
    };
  }, [vault, original, initialDate, initialCurrency]);

  const update = (patch: Partial<BillDraft>) => {
    if (latest.current && !writing.current) {
      latest.current = { ...latest.current, ...patch };
      setDraft(latest.current);
      setError("");
    }
  };
  const lineChange = (key: number, patch: Partial<DraftLine>) => {
    if (latest.current)
      update({
        items: latest.current.items.map((line) =>
          line.key === key ? { ...line, ...patch } : line,
        ),
      });
  };
  const leave = () => {
    if (writing.current) return;
    Keyboard.dismiss();
    if (JSON.stringify(initial) === JSON.stringify(latest.current)) close();
    else setConfirmLeave(true);
  };
  async function save() {
    if (!latest.current || writing.current || !mounted.current) return;
    Keyboard.dismiss();
    const prepared = prepareBill(latest.current, original);
    if ("error" in prepared) {
      setError((prepared.line ? c.item + " " + prepared.line + " · " : "") + c[prepared.error]);
      return;
    }
    if (!book.canAccessTransactions || !(original ? book.canEdit : book.canCreate)) return;
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      const id = await book.save(prepared.input, original);
      if (mounted.current) close(id);
    } catch {
      writing.current = false;
      if (mounted.current) {
        setBusy(false);
        setError(trans.saveFailed);
      }
    }
  }
  const values = draft && calculateBill(draft);
  const matches =
    draft && suggest && draft.customer.trim()
      ? customers
          .filter(
            (name) =>
              normalize(name).includes(normalize(draft.customer)) && name !== draft.customer,
          )
          .slice(0, 4)
      : [];
  return (
    <ProtectedModal visible animationType={reduced ? "none" : "slide"} onRequestClose={leave}>
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader
          title={original ? c.edit : c.create}
          isRTL={rtl}
          onBack={leave}
          backDisabled={busy}
        />
        {!draft || !choices || !values ? (
          error ? (
            <Text style={[s.message, dir]}>{error}</Text>
          ) : (
            <ActivityIndicator style={s.flex} />
          )
        ) : !draft.currency ? (
          <Text style={[s.message, dir]}>{c.invalidCurrency}</Text>
        ) : (
          <KeyboardAvoidingView
            style={s.flex}
            behavior={Platform.OS === "ios" ? "padding" : "height"}
          >
            <ScrollView
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerStyle={s.body}
            >
              <View style={[s.row, row]}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showCalendar }}
                  disabled={busy}
                  style={[s.row, row, s.flex, s.date]}
                  onPress={() => {
                    Keyboard.dismiss();
                    setShowCalendar(!showCalendar);
                  }}
                >
                  <Ionicons name="calendar-outline" size={19} color={colors.textSubtle} />
                  <Text style={[s.label, dir]}>{formatDate(transactionTime(draft.date))}</Text>
                </Pressable>
                <CurrencySelector
                  compact
                  value={draft.currency}
                  allowedCurrencies={original ? [original.currency] : choices}
                  disabled={busy || !!original}
                  onOpen={Keyboard.dismiss}
                  onChange={(currency) => update({ currency })}
                />
              </View>
              {showCalendar && (
                <CalendarDayPicker
                  value={transactionTime(draft.date)}
                  calendar={calendar}
                  isRTL={rtl}
                  minimum={new Date(1900, 0, 1).getTime()}
                  disabled={busy}
                  onChange={(value) => {
                    update({ date: transactionDay(value) });
                    setShowCalendar(false);
                  }}
                />
              )}
              <View>
                <FormField
                  label={c.customer}
                  placeholder={c.customerHint}
                  value={draft.customer}
                  editable={!busy}
                  maxLength={200}
                  onChangeText={(customer) => {
                    setSuggest(true);
                    update({ customer });
                  }}
                />
                {matches.map((name) => (
                  <Pressable
                    key={name}
                    style={[s.row, row, s.person]}
                    disabled={busy}
                    accessibilityRole="button"
                    onPress={() => {
                      Keyboard.dismiss();
                      setSuggest(false);
                      update({ customer: name });
                    }}
                  >
                    <Ionicons name="person-outline" size={18} color={colors.textSubtle} />
                    <Text style={[s.label, dir]}>{bidiIsolate(name)}</Text>
                  </Pressable>
                ))}
              </View>
              {draft.items.map((item, index) => {
                const amount = billSubtotal([values.items[index]]);
                return (
                  <View key={item.key} style={s.card}>
                    <View style={[s.itemHeader, s.row, row]}>
                      <Text style={[s.title, s.flex, dir]}>
                        {c.item} {index + 1}
                      </Text>
                      <Text style={s.amount}>
                        {Number.isFinite(amount) ? ltrIsolate(money(amount)) : "—"}
                      </Text>
                      {draft.items.length > 1 && (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={c.remove + " " + (index + 1)}
                          disabled={busy}
                          style={s.remove}
                          onPress={() =>
                            update({ items: draft.items.filter((line) => line.key !== item.key) })
                          }
                        >
                          <Ionicons name="close-outline" size={24} color={colors.textDefault} />
                        </Pressable>
                      )}
                    </View>
                    <FormField
                      accessibilityLabel={c.item + " " + (index + 1)}
                      placeholder={c.item}
                      editable={!busy}
                      maxLength={200}
                      value={item.name}
                      onChangeText={(name) => lineChange(item.key, { name })}
                    />
                    <View style={[s.row, row]}>
                      <View style={s.flex}>
                        <FormField
                          label={c.quantity}
                          style={LTR_INPUT}
                          keyboardType="decimal-pad"
                          editable={!busy}
                          value={item.quantity}
                          maxLength={16}
                          selectTextOnFocus
                          onChangeText={(quantity) => lineChange(item.key, { quantity })}
                        />
                      </View>
                      <View style={s.price}>
                        <FormField
                          label={c.price}
                          style={LTR_INPUT}
                          keyboardType="decimal-pad"
                          editable={!busy}
                          value={item.price}
                          maxLength={24}
                          placeholder="0"
                          onChangeText={(price) => lineChange(item.key, { price })}
                        />
                      </View>
                    </View>
                  </View>
                );
              })}
              {draft.items.length < 50 && (
                <Button
                  icon="add"
                  label={c.addItem}
                  variant="secondary"
                  disabled={busy}
                  onPress={() => update({ items: [...draft.items, blankLine(nextKey.current++)] })}
                />
              )}
              <View style={[s.row, row]}>
                <Text style={[s.label, s.flex, dir]}>{c.subtotal}</Text>
                <Text style={s.amount}>
                  {Number.isFinite(values.subtotal) ? money(values.subtotal) : "—"}
                </Text>
              </View>
              <FormField
                label={c.discount}
                placeholder="0"
                keyboardType="decimal-pad"
                style={LTR_INPUT}
                maxLength={24}
                editable={!busy}
                value={draft.discount}
                onChangeText={(discount) => update({ discount })}
              />
              <View style={[s.row, row]}>
                <View style={s.flex}>
                  <FormField
                    label={c.paid}
                    style={LTR_INPUT}
                    keyboardType="decimal-pad"
                    selectTextOnFocus
                    maxLength={24}
                    editable={!busy}
                    value={
                      draft.paid ??
                      (values.total != null ? String(fromMinorUnits(values.total)) : "")
                    }
                    onChangeText={(paid) => update({ paid })}
                  />
                </View>
                <View style={s.full}>
                  <Button
                    label={c.full}
                    variant="muted"
                    disabled={busy || draft.paid === null}
                    onPress={() => update({ paid: null })}
                  />
                </View>
              </View>
              {values.paid !== 0 && (
                <ReceiptMethodPicker
                  value={draft.method ?? null}
                  onChange={(method) => {
                    if (method) update({ method });
                  }}
                  disabled={busy}
                  transaction={{
                    label: cash.method,
                    hint: [
                      cash.methodHint,
                      original
                        ? c.originalDate
                        : draft.date !== transactionDay(Date.now())
                          ? c.paidDate
                          : "",
                    ]
                      .filter(Boolean)
                      .join(" "),
                  }}
                />
              )}
              {values.due != null && values.due > 0 && (
                <View style={s.notice}>
                  <View style={[s.row, row]}>
                    <Text style={[s.title, s.flex, dir]}>{c.due}</Text>
                    <Text style={s.amount}>
                      {ltrIsolate(money(values.due) + " " + draft.currency)}
                    </Text>
                  </View>
                  <Text style={[s.hint, dir]}>{c.noDebt}</Text>
                </View>
              )}
            </ScrollView>
            <View style={s.footer}>
              {!!error && (
                <Text accessibilityLiveRegion="polite" style={[s.hint, dir]}>
                  {error}
                </Text>
              )}
              <View style={[s.row, row]}>
                <View style={s.flex}>
                  <Text style={[s.hint, dir]}>
                    {c.total}
                    {values.paid !== 0 && draft.method
                      ? " · " + receiptMethodCopy[locale][draft.method]
                      : ""}
                  </Text>
                  <Text style={[s.amount, dir]} adjustsFontSizeToFit numberOfLines={1}>
                    {ltrIsolate(
                      (values.total == null ? "—" : money(values.total)) + " " + draft.currency,
                    )}
                  </Text>
                  {values.due != null && values.due > 0 && (
                    <Text style={[s.hint, dir]}>
                      {c.due} {ltrIsolate(money(values.due))}
                    </Text>
                  )}
                </View>
                <View style={s.flex}>
                  <Button
                    fullWidth
                    label={original ? t("entry.saveChanges") : c.save}
                    loading={busy}
                    onPress={save}
                  />
                </View>
              </View>
            </View>
          </KeyboardAvoidingView>
        )}
        <ConfirmDialog
          visible={confirmLeave}
          title={trans.draftTitle}
          description={trans.draftBody}
          destructive
          confirmLabel={c.discard}
          onCancel={() => setConfirmLeave(false)}
          onConfirm={() => close()}
        />
      </SheetSurface>
    </ProtectedModal>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  flex: { flex: 1 },
  price: { flex: 1.45 },
  row: { alignItems: "center", gap: space.md },
  date: { minHeight: TOUCH_MIN },
  person: { minHeight: TOUCH_MIN, paddingHorizontal: space.sm },
  message: { ...typography.body, color: colors.textDefault, padding: space.xl },
  label: { ...typography.label, color: colors.textDefault, flexShrink: 1 },
  title: { ...typography.labelBold, color: colors.textEmphasis },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  amount: { ...typography.numRow, color: colors.textEmphasis },
  body: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.xxxl,
    gap: space.sm,
  },
  itemHeader: { marginBottom: space.sm },
  card: {
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.lg,
    padding: space.md,
    paddingBottom: 0,
  },
  remove: {
    minWidth: TOUCH_MIN,
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
  },
  // Align the action with the input above FormField's 20-point trailing space.
  full: { alignSelf: "flex-end", marginBottom: 20 },
  notice: {
    gap: space.xs,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.bgMuted,
  },
  footer: {
    padding: space.lg,
    gap: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
  },
});
