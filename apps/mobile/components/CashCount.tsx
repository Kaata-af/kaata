import { useRef, useState } from "react";
import { Keyboard, Platform, StyleSheet, Text, View, type TextInputInstance } from "react-native";
import { deleteCountQuestion } from "../lib/book-questions";
import type { CashDay } from "../lib/cash-book";
import { cashCopy } from "../lib/cash-copy";
import { parseCount, previewCount, sameCountBasis } from "../lib/cash-count";
import { colors } from "../lib/colors";
import { amountLabelWithCurrency } from "../lib/currency";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { amountText } from "../lib/edit-text";
import { formatDate } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import { fromMinorUnits } from "../lib/money";
import type { RecordQuestion as Question } from "../lib/record-view";
import { space, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import { formatTransactionAmount, transactionTime } from "../lib/transaction-view";
import { Button } from "./Button";
import { EntrySaveBar } from "./EntrySaveBar";
import { FormField, LTR_INPUT } from "./FormField";
import { SheetKeyboardAvoidingView, SheetScrollView } from "./PageSheet";
import { useDraftDismissal } from "./useDraftDismissal";
import { ProtectedModal } from "./ProtectedModal";
import { RecordActions, recordBarButton } from "./RecordActions";
import { RecordQuestion } from "./RecordQuestion";
import { ScreenHeader } from "./SettingsScreen";
import { SheetSurface } from "./SheetSurface";
import { useSheetMotionPreference } from "./SheetBackdrop";

export function CashLine({
  label,
  value,
  emphasis,
  signed,
}: {
  label: string;
  value: bigint;
  emphasis?: boolean;
  signed?: boolean;
}) {
  const rtl = useIsRTL();
  return (
    <View style={[s.row, rowDir(rtl)]}>
      <Text style={[emphasis ? s.emphasis : s.label, textDir(rtl)]}>{label}</Text>
      <Text
        style={[
          s.value,
          signed &&
            value !== BigInt(0) && {
              color: value > 0 ? colors.collectText : colors.payText,
            },
        ]}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {ltrIsolate((signed && value > 0 ? "+" : "") + formatTransactionAmount(value))}
      </Text>
    </View>
  );
}

export function Difference({ value, warning }: { value: bigint; warning: boolean }) {
  const c = cashCopy[getLocale()];
  return (
    <CashLine
      label={warning ? c.tentative : value === BigInt(0) ? c.exact : value > 0 ? c.over : c.short}
      value={value}
      emphasis
      signed
    />
  );
}

const inputText = (n: number | null) => (n === null ? "" : String(fromMinorUnits(n)));

export function CashCount({
  day,
  currency: shown,
  save,
  close,
  warning,
  firstField,
}: {
  day: CashDay;
  /** The page can answer with another currency while the form is open: another phone
   *  can switch off one that has no records yet. */
  currency: string;
  warning: boolean;
  firstField: "opening" | "counted";
  save: (opening: number | null, counted: number | null, original: CashDay) => Promise<void>;
  close: () => void;
}) {
  const c = cashCopy[getLocale()];
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const [initial] = useState(day);
  const [currency] = useState(shown);
  const [opening, setOpening] = useState(() => inputText(initial.explicitOpening));
  const [count, setCount] = useState(() => inputText(initial.counted));
  const [error, setError] = useState("");
  const [question, setQuestion] = useState<Question | null>(null);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const openingInput = useRef<TextInputInstance>(null);
  const countedInput = useRef<TextInputInstance>(null);
  const start = parseCount(opening),
    actual = parseCount(count);
  const valid = start !== undefined && actual !== undefined;
  const unchanged = initial.explicitOpening === start && initial.counted === actual;
  const stale = !sameCountBasis(initial, day, currency, shown);
  const preview = valid ? previewCount(initial, start, actual) : null;
  const inferred = preview?.inferred;
  const reduced = useSheetMotionPreference();
  const { sheet, dismiss, dialog } = useDraftDismissal(!unchanged, busy, close);
  const leave = () => {
    if (!writing.current) dismiss();
  };

  async function write(opening: number | null, counted: number | null) {
    if (writing.current) return;
    writing.current = true;
    Keyboard.dismiss();
    setBusy(true);
    setError("");
    try {
      await save(opening, counted, initial);
      close();
    } catch (failure) {
      setError(
        (failure as { code?: string } | null)?.code === "changed"
          ? c.changed
          : transactionCopy[getLocale()].saveFailed,
      );
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  const saveAction = {
    label: t("entry.save"),
    onPress: () => {
      if (valid && !stale && (!unchanged || initial.problem)) void write(start, actual);
    },
    loading: busy,
    disabled: stale || !valid || (unchanged && !initial.problem),
  };

  return (
    <ProtectedModal
      sheet={question ? "locked" : sheet}
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={leave}
      // Present the calculator only after this editor's native sheet is ready.
      onShow={() => (firstField === "opening" ? openingInput : countedInput).current?.focus()}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader title={c.count} onBack={leave} isRTL={rtl} backDisabled={busy} />
        <SheetKeyboardAvoidingView
          style={s.grow}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          saveAction={saveAction}
        >
          <SheetScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.form}>
            <Text style={[s.emphasis, dir]}>{formatDate(transactionTime(initial.date))}</Text>
            <FormField
              ref={openingInput}
              label={amountLabelWithCurrency(c.opening, currency)}
              keyboardType="decimal-pad"
              maxLength={22}
              editable={!busy}
              placeholder={
                initial.noBaseline || initial.carry === null
                  ? "—"
                  : formatTransactionAmount(initial.carry)
              }
              value={opening}
              onChangeText={setOpening}
              error={start === undefined ? c.invalid : null}
              style={LTR_INPUT}
            />
            {!opening && initial.noBaseline && <Text style={[s.hint, dir]}>{c.noOpening}</Text>}
            <View style={s.group}>
              {preview && <CashLine label={c.net} value={preview.net} signed />}
              {preview && preview.expected !== null && (
                <CashLine label={c.expected} value={preview.expected} emphasis />
              )}
            </View>
            <FormField
              ref={countedInput}
              label={amountLabelWithCurrency(c.counted, currency)}
              keyboardType="decimal-pad"
              maxLength={22}
              editable={!busy}
              placeholder="—"
              value={count}
              onChangeText={setCount}
              error={actual === undefined ? c.invalid : null}
              style={LTR_INPUT}
            />
            <Text style={[s.hint, dir]}>{c.countedHint}</Text>
            {preview && preview.difference !== null && (
              <Difference value={preview.difference} warning={warning || stale} />
            )}
            {inferred != null && (
              <View style={s.group}>
                <CashLine label={c.reverse} value={inferred} emphasis />
                {inferred >= 0 && inferred <= 999999999999 && (
                  <Button
                    variant="secondary"
                    label={c.useOpening}
                    disabled={busy}
                    onPress={() => setOpening(inputText(Number(inferred)))}
                  />
                )}
              </View>
            )}
            {warning && <Text style={[s.hint, dir]}>{c.warning}</Text>}
            {(stale || error) && !busy && (
              <Text accessibilityLiveRegion="polite" style={[s.error, dir]}>
                {stale ? c.changed : error}
              </Text>
            )}
            {initial.counted !== null && (
              <View style={s.delete}>
                <RecordActions
                  testID="count-actions"
                  place="form"
                  end={recordBarButton(
                    { action: "delete" },
                    () => {
                      if (initial.counted === null) return;
                      Keyboard.dismiss();
                      setQuestion(deleteCountQuestion(initial.counted, currency, initial.date));
                    },
                    {
                      about: `${c.counted} ${amountText(initial.counted, currency)}`,
                      // An opening that can't be read is said under its field.
                      disabled: busy || stale || start === undefined,
                    },
                  )}
                />
              </View>
            )}
          </SheetScrollView>
          <EntrySaveBar>
            <Button {...saveAction} fullWidth />
          </EntrySaveBar>
        </SheetKeyboardAvoidingView>
        {dialog}
      </SheetSurface>
      {/* Only the counted money goes. The opening cash stays as it stands in the form,
          also when it was typed a moment ago. */}
      <RecordQuestion
        question={question}
        onKeep={() => setQuestion(null)}
        onConfirm={() => {
          setQuestion(null);
          if (start !== undefined && !stale) void write(start, null);
        }}
      />
    </ProtectedModal>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  grow: { flex: 1 },
  form: { padding: space.lg, gap: space.sm },
  row: { alignItems: "center", justifyContent: "space-between", gap: space.sm, flexWrap: "wrap" },
  label: { ...typography.body, color: colors.textSubtle, flexShrink: 1 },
  value: { ...typography.numRow, color: colors.textDefault, maxWidth: "100%" },
  emphasis: { ...typography.labelBold, color: colors.textEmphasis, flexShrink: 1 },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  error: { ...typography.body, color: colors.danger },
  delete: { marginTop: space.md },
  group: { gap: space.sm, paddingVertical: space.md },
});
