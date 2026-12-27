import { useRef, useState } from "react";
import { Keyboard, Platform, StyleSheet, Text, View } from "react-native";
import { deleteExchangeQuestion } from "../lib/book-questions";
import { useCalendar } from "../lib/calendar";
import type { CashExchangeDraft, CashMovement } from "../lib/cash-book-model";
import { cashCopy } from "../lib/cash-copy";
import { colors } from "../lib/colors";
import { amountLabelWithCurrency } from "../lib/currency";
import { sayDeleted } from "../lib/deletions";
import { textDir, useIsRTL } from "../lib/direction";
import { amountText, editText } from "../lib/edit-text";
import { formatDate } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import { fromMinorUnits, parseAmountInput, toMinorUnits } from "../lib/money";
import type { RecordQuestion as Question } from "../lib/record-view";
import { space, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import { transactionDay, transactionTime } from "../lib/transaction-view";
import { Button } from "./Button";
import { EntrySaveBar } from "./EntrySaveBar";
import { CalendarDayPicker } from "./CalendarDayPicker";
import { ConfirmDialog } from "./ConfirmDialog";
import { CurrencySelector } from "./CurrencySelector";
import { FormField, LTR_INPUT } from "./FormField";
import { SheetKeyboardAvoidingView, SheetScrollView } from "./PageSheet";
import { ProtectedModal } from "./ProtectedModal";
import { AmountRate } from "./RateSuggestion";
import { RecordActions, recordBarButton } from "./RecordActions";
import { RecordQuestion } from "./RecordQuestion";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";
import { useDraftDismissal } from "./useDraftDismissal";

export function CashExchangeEditor({
  day,
  currency,
  currencies,
  original,
  canCreate = true,
  save,
  voidExchange,
  discard,
  close,
}: {
  day: string;
  currency: string;
  currencies: string[];
  original?: CashMovement;
  /** May add to the cash book. Only for the sentence that says what this person can't do. */
  canCreate?: boolean;
  save: (draft: CashExchangeDraft) => Promise<void>;
  voidExchange: () => Promise<void>;
  discard: () => Promise<void>;
  close: (date?: string, currency?: string) => void;
}) {
  const c = cashCopy[getLocale()];
  const tx = transactionCopy[getLocale()];
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  const calendar = useCalendar();
  const reduced = useSheetMotionPreference();
  const [start] = useState(() => {
    const saved = original?.exchange;
    const from = currencies.includes(currency) ? currency : (currencies[0] ?? "");
    return {
      from: saved?.from_currency ?? from,
      to: saved?.to_currency ?? currencies.find((code) => code !== from) ?? "",
      sent: saved ? String(fromMinorUnits(saved.from_minor)) : "",
      received: saved ? String(fromMinorUnits(saved.to_minor)) : "",
      date: saved?.date ?? day,
      note: saved?.note ?? "",
    };
  });
  const [draft, setDraft] = useState(start);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const typingDate = useRef(false);
  const canEdit = !original || !!original.canEditExchange;
  const saved = original?.exchange;
  const why =
    canEdit || original?.canVoidExchange
      ? ""
      : editText(canCreate ? "whyAdd" : "whyView", { owner: editText("ownerWord") });
  const dirty = draft !== start;
  const sent = parseAmountInput(draft.sent);
  const received = parseAmountInput(draft.received);
  const valid =
    sent !== null && received !== null && !!draft.from && !!draft.to && draft.from !== draft.to;
  const dismissal = useDraftDismissal(dirty, busy, () => close());

  function update(change: Partial<typeof start>) {
    setDraft((current) => ({ ...current, ...change }));
    setFailure("");
  }

  async function submit(action: "save" | "void" | "discard") {
    if (writing.current) return;
    if (action === "save" && (!canEdit || !valid)) return;
    Keyboard.dismiss();
    if (action === "save" && typingDate.current) return setFailure(t("person.date.typeFinish"));
    writing.current = true;
    setBusy(true);
    setFailure("");
    try {
      if (action === "void") {
        await voidExchange();
        close();
        sayDeleted({ text: editText("exchangeDeleted") });
        return;
      }
      if (action === "discard") await discard();
      else if (sent !== null && received !== null) {
        await save({
          from_currency: draft.from,
          to_currency: draft.to,
          from_minor: toMinorUnits(sent),
          to_minor: toMinorUnits(received),
          date: draft.date,
          note: draft.note.trim(),
        });
        const destination = draft.to === currency ? draft.to : draft.from;
        close(draft.date, destination);
        return;
      }
      close();
    } catch (failure) {
      setFailure(
        (failure as { code?: string } | null)?.code === "changed"
          ? editText("changedSince")
          : tx.saveFailed,
      );
    } finally {
      setBusy(false);
      writing.current = false;
    }
  }

  const editable = canEdit && !busy;
  const choices = [...new Set([start.from, start.to, ...currencies])].filter(Boolean);
  const fromChoices = choices.filter((code) => code !== draft.to);
  const toChoices = choices.filter((code) => code !== draft.from);
  const saveAction = canEdit
    ? {
        label: t("entry.save"),
        onPress: () => void submit("save"),
        loading: busy,
        disabled: !valid || (!dirty && !original?.problem),
      }
    : undefined;
  return (
    <ProtectedModal
      sheet={question || discarding ? "locked" : dismissal.sheet}
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={dismissal.dismiss}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader
          title={c.exchange}
          onBack={dismissal.dismiss}
          isRTL={rtl}
          backDisabled={busy}
        />
        <SheetKeyboardAvoidingView
          style={s.page}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          saveAction={saveAction}
        >
          <SheetScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.form}>
            <Text style={[s.hint, dir]}>{c.exchangeHelp}</Text>
            <FormField
              label={amountLabelWithCurrency(c.exchangeGiven, draft.from)}
              value={draft.sent}
              onChangeText={(sent) => update({ sent })}
              placeholder="0"
              keyboardType="decimal-pad"
              maxLength={24}
              editable={editable}
              style={LTR_INPUT}
              error={draft.sent && sent === null ? c.exchangeInvalid : null}
              trailing={
                <CurrencySelector
                  compact
                  value={draft.from}
                  allowedCurrencies={fromChoices}
                  label={c.exchangeGiven}
                  disabled={!editable}
                  onOpen={Keyboard.dismiss}
                  onChange={(from) => {
                    if (from !== draft.from) update({ from, sent: "" });
                  }}
                />
              }
            />
            <FormField
              label={amountLabelWithCurrency(c.exchangeReceived, draft.to)}
              value={draft.received}
              onChangeText={(received) => update({ received })}
              placeholder="0"
              keyboardType="decimal-pad"
              maxLength={24}
              editable={editable}
              style={LTR_INPUT}
              error={draft.received && received === null ? c.exchangeInvalid : null}
              trailing={
                <CurrencySelector
                  compact
                  value={draft.to}
                  allowedCurrencies={toChoices}
                  label={c.exchangeReceived}
                  disabled={!editable}
                  onOpen={Keyboard.dismiss}
                  onChange={(to) => {
                    if (to !== draft.to) update({ to, received: "" });
                  }}
                />
              }
            />
            {editable && (
              <AmountRate
                from={{ currency: draft.from, minor: sent === null ? 0 : toMinorUnits(sent) }}
                to={{ currency: draft.to, minor: received === null ? 0 : toMinorUnits(received) }}
                onChange={(side, amount) =>
                  update(side === "from" ? { sent: amount } : { received: amount })
                }
              />
            )}
            {editable && !!draft.from && !!draft.to && (
              <Button
                variant="secondary"
                size="pill"
                label={c.exchangeSwap}
                icon="swap-horizontal-outline"
                onPress={() =>
                  update({
                    from: draft.to,
                    to: draft.from,
                    sent: draft.received,
                    received: draft.sent,
                  })
                }
              />
            )}
            <Button
              variant="secondary"
              label={formatDate(transactionTime(draft.date))}
              icon="calendar-outline"
              disabled={!editable}
              onPress={() => {
                Keyboard.dismiss();
                setCalendarOpen((open) => !open);
              }}
            />
            {calendarOpen && (
              <CalendarDayPicker
                value={transactionTime(draft.date)}
                calendar={calendar}
                isRTL={rtl}
                minimum={transactionTime("1900-01-01")}
                maximum={Date.now()}
                disabled={!editable}
                onChange={(selected) => {
                  update({ date: transactionDay(selected) });
                  setCalendarOpen(false);
                }}
                onTyping={(typing) => {
                  typingDate.current = typing;
                  if (!typing) setFailure("");
                }}
              />
            )}
            <FormField
              label={t("entry.note.label")}
              value={draft.note}
              maxLength={500}
              onChangeText={(note) => update({ note })}
              editable={editable}
              multiline
            />
            {original?.problem && <Text style={[s.hint, dir]}>{tx.reviewHint}</Text>}
            {!!failure && (
              <Text accessibilityLiveRegion="polite" style={[s.error, dir]}>
                {failure}
              </Text>
            )}
            {original?.problem && (
              <Button
                variant="secondary"
                disabled={busy}
                label={t("credit.discard")}
                onPress={() => {
                  Keyboard.dismiss();
                  setDiscarding(true);
                }}
              />
            )}
            {!!why && <Text style={[s.hint, dir]}>{why}</Text>}
            {saved && original?.canVoidExchange && (
              <View style={s.delete}>
                <RecordActions
                  testID="exchange-actions"
                  place="form"
                  end={recordBarButton(
                    { action: "delete" },
                    () => {
                      Keyboard.dismiss();
                      setQuestion(deleteExchangeQuestion(saved));
                    },
                    {
                      about: `${c.exchange} ${amountText(saved.from_minor, saved.from_currency)}`,
                      disabled: busy,
                    },
                  )}
                />
              </View>
            )}
          </SheetScrollView>
          {saveAction && (
            <EntrySaveBar>
              <Button {...saveAction} fullWidth />
            </EntrySaveBar>
          )}
        </SheetKeyboardAvoidingView>
        {dismissal.dialog}
      </SheetSurface>
      <ConfirmDialog
        visible={discarding}
        destructive
        title={tx.discardTitle}
        description={tx.discardBody}
        confirmLabel={t("credit.discard")}
        onCancel={() => setDiscarding(false)}
        onConfirm={() => {
          setDiscarding(false);
          void submit("discard");
        }}
      />
      <RecordQuestion
        question={question}
        onKeep={() => setQuestion(null)}
        onConfirm={() => {
          setQuestion(null);
          void submit("void");
        }}
      />
    </ProtectedModal>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  form: { padding: space.lg, gap: space.md },
  delete: { marginTop: space.sm },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  error: { ...typography.body, color: colors.danger },
});
