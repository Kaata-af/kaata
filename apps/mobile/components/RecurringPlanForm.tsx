// The form for a repeating tally, income or expense that exists. It opens with the
// plan as the list drew it, and nothing in it moves or appears later. What it wrote
// already stays as it is: only what comes next can be changed here.
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { getCurrencyLabel, hasCurrencyChoice } from "../lib/currency";
import { customerPickerMatches } from "../lib/customer-picker-search";
import { customerReference } from "../lib/customer-reference";
import { listAllPeopleForSearch } from "../lib/db";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { amountText, editText, sideText } from "../lib/edit-text";
import { formatAmount } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import { fromMinorUnits, parseAmountInput, toMinorUnits } from "../lib/money";
import { getPersonEnabledCurrencies } from "../lib/person-currency";
import { isMetal } from "../lib/receipt-method";
import type { RecordQuestion as Question } from "../lib/record-view";
import { recurringCopy } from "../lib/recurring-copy";
import {
  deleteReviewedRecurringPlan,
  updateReviewedRecurringPlan,
  type EditableRecurringPlan,
  type RecurringPlan,
  type RecurringPlanChangeReason,
  type RecurringTemplate,
} from "../lib/recurring-store";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import { transferCopy } from "../lib/transfer-copy";
import type { PersonWithBalance } from "../lib/types";
import { Button } from "./Button";
import { CurrencySelector } from "./CurrencySelector";
import { EntrySaveBar } from "./EntrySaveBar";
import { useFieldProblem } from "./useFieldProblem";
import { FormField, LTR_INPUT } from "./FormField";
import { LoadingIndicator } from "./LoadingIndicator";
import { SheetFlatList, SheetKeyboardAvoidingView, SheetScrollView } from "./PageSheet";
import { ProtectedModal } from "./ProtectedModal";
import { RecordActions, recordBarButton } from "./RecordActions";
import { RecordQuestion } from "./RecordQuestion";
import {
  dayAfterRecurring,
  formatRecurringDate,
  RecurringEditor,
  mergeRecurringDraft,
  recurringDraftFromPlan,
  recurringDraftProblem,
  scheduleFromRecurringEdit,
} from "./RecurringEditor";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";
import { useDraftDismissal } from "./useDraftDismissal";

/** The question before a repeating tally goes. The same from the list and the form. */
export const planQuestion = (): Question => ({
  title: { key: "askDeletePlan" },
  about: null,
  body: [{ key: "planBody" }],
  confirm: "delete",
  red: true,
  undo: false,
});

/** Why a repeating tally could not be changed or deleted, in the person's words. */
export function planRefusal(reason: RecurringPlanChangeReason): string {
  const c = recurringCopy[getLocale()];
  switch (reason) {
    case "missing":
      return c.planUnavailable;
    case "forbidden":
      return c.unavailable;
    case "changed":
      return c.changed;
    case "due":
      return editText("planDue");
    case "posting":
      return editText("planPosting");
    case "invalid":
      return c.invalidSchedule;
    case "target_changed":
      return editText("planTarget");
    case "currency_disabled":
      return c.currencyDisabled;
    case "unavailable":
      return c.scheduleFailed;
  }
}

/** "I gave" or "Income": what one of them writes. */
export function planDirection(template: RecurringTemplate): string {
  if (template.kind === "tally")
    return sideText(template.direction === "debt" ? "gave" : "received");
  const c = transactionCopy[getLocale()];
  return template.direction === "income" ? c.moneyIn : c.moneyOut;
}

/** "Karim, 5,000 AFN", for a screen reader on a button. */
export function planAbout(plan: RecurringPlan): string {
  return [
    bidiIsolate(plan.name || planDirection(plan.template)),
    amountText(plan.schedule.amountMinor, plan.currency),
  ].join(getLocale() === "en" ? ", " : "، ");
}

type Person = { id: string; name: string };

export function RecurringPlanForm({
  plan: initial,
  currencies,
  onClose,
  onSaved,
  onDeleted,
}: {
  plan: EditableRecurringPlan;
  /** What this kaata writes in. Read together with the list, so nothing pops in. */
  currencies: readonly string[];
  onClose: () => void;
  onSaved: (plan: EditableRecurringPlan) => void;
  onDeleted: (plan: EditableRecurringPlan) => void;
}) {
  const locale = getLocale();
  const c = recurringCopy[locale];
  const words = transactionCopy[locale];
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  const row = rowDir(rtl);
  const reduced = useSheetMotionPreference();
  const [plan, setPlan] = useState(initial);
  const { template, vaultId } = plan;
  const tally = template.kind === "tally" ? template : null;

  const start = useMemo(
    () => ({
      amount: String(fromMinorUnits(plan.schedule.amountMinor)),
      category: template.kind === "transaction" ? template.category : "",
      repeat: recurringDraftFromPlan(plan),
    }),
    [plan],
  );
  // The date that was shown has passed, so the form moves it by itself.
  const moved = plan.dueDate !== null && plan.dueDate <= plan.today;
  const [person, setPerson] = useState<Person | null>(
    tally && { id: tally.personId, name: plan.name },
  );
  const [amount, setAmount] = useState(start.amount);
  const [currency, setCurrency] = useState(plan.currency);
  const [incoming, setIncoming] = useState(
    template.direction === "payment" || template.direction === "income",
  );
  const [category, setCategory] = useState(start.category);
  const [note, setNote] = useState(template.note);
  const [repeat, setRepeat] = useState(start.repeat);
  const [error, setError] = useState("");
  const fields = useFieldProblem(error, setError);
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [search, setSearch] = useState("");
  const [people, setPeople] = useState<PersonWithBalance[] | null>(null);
  // A shared account can be in a currency that is off in this kaata. Until that is
  // read, the currency of the plan counts as allowed.
  const [ofPerson, setOfPerson] = useState<readonly string[] | null>(null);
  const writing = useRef(false);
  const open = useRef(true);
  const typing = useRef(false);
  const [expired, setExpired] = useState(false);

  useEffect(
    () => () => {
      open.current = false;
    },
    [],
  );
  // The list of customers is ready before somebody asks for it.
  const isTally = !!tally;
  useEffect(() => {
    if (!isTally) return;
    let stop = false;
    void listAllPeopleForSearch(vaultId, plan.currency)
      .then((next) => {
        if (!stop) setPeople(next);
      })
      .catch(() => {
        if (!stop) setPeople([]);
      });
    return () => {
      stop = true;
    };
  }, [isTally, vaultId, plan.currency]);
  const personId = person?.id;
  useEffect(() => {
    if (!personId) return;
    let stop = false;
    void getPersonEnabledCurrencies(vaultId, personId)
      .then((list) => {
        if (!stop) setOfPerson(list);
      })
      .catch(() => {}); // Saving asks again.
    return () => {
      stop = true;
    };
  }, [personId, vaultId]);
  const allowed = useMemo(
    () =>
      (tally ? (ofPerson ?? [...new Set([...currencies, plan.currency])]) : currencies).filter(
        (code) => !isMetal(code),
      ),
    [tally, ofPerson, currencies, plan.currency],
  );

  const major = parseAmountInput(amount);
  const touched =
    (major === null
      ? amount !== start.amount
      : toMinorUnits(major) !== plan.schedule.amountMinor) ||
    currency !== plan.currency ||
    person?.id !== tally?.personId ||
    incoming !== (template.direction === "payment" || template.direction === "income") ||
    category.trim() !== start.category ||
    note.trim() !== template.note ||
    JSON.stringify(repeat) !== JSON.stringify(start.repeat);
  const problem = recurringDraftProblem(repeat);
  const next = problem ? null : scheduleFromRecurringEdit(plan, repeat, 1);
  const currencyOff = !allowed.includes(currency);
  const canSave = (touched || moved) && !currencyOff && !expired;
  const { sheet, dismiss, dialog } = useDraftDismissal(touched, !!busy, onClose);

  function edit(run: () => void) {
    if (writing.current) return;
    setError("");
    run();
  }

  async function save() {
    if (writing.current || !canSave) return;
    Keyboard.dismiss();
    if (typing.current) return fields.mark("schedule", t("person.date.typeFinish"));
    if (major === null) return fields.mark("amount", t("entry.invalidAmount"));
    const length = (text: string) => Array.from(text.trim()).length;
    if (length(category) > 60) return fields.mark("category", words.textLimit);
    if (length(note) > 500) return fields.mark("note", words.textLimit);
    if (problem) return fields.mark("schedule", c[problem]);
    const when = scheduleFromRecurringEdit(plan, repeat, toMinorUnits(major));
    if (!when) return fields.mark("schedule", c.invalidSchedule);
    const text = { currency, note: note.trim() };
    const changed: RecurringTemplate = person
      ? {
          ...text,
          kind: "tally",
          personId: person.id,
          direction: incoming ? "payment" : "debt",
        }
      : {
          ...text,
          kind: "transaction",
          direction: incoming ? "income" : "expense",
          category: category.trim(),
        };
    await write("save", async () => {
      const result = await updateReviewedRecurringPlan(plan, {
        template: changed,
        ...when,
        notification: repeat.notification,
      });
      if (!result.ok) return refuse(result.reason, result.fresh);
      if (repeat.notification !== "off" && plan.notification === "off")
        void import("../lib/recurring-notifications")
          .then(({ requestRecurringNotifications }) => requestRecurringNotifications())
          .catch(() => {});
      if (open.current) onSaved(result.value);
    });
  }

  function remove() {
    if (expired) return;
    setQuestion(null);
    void write("delete", async () => {
      const result = await deleteReviewedRecurringPlan(plan);
      if (!result.ok) return refuse(result.reason, result.fresh);
      if (open.current) onDeleted(plan);
    });
  }

  async function write(kind: "save" | "delete", work: () => Promise<void>) {
    if (writing.current) return;
    writing.current = true;
    setBusy(kind);
    setError("");
    try {
      await work();
    } catch {
      if (open.current) setError(c.scheduleFailed);
    } finally {
      writing.current = false;
      if (open.current) setBusy(null);
    }
  }

  function refuse(reason: RecurringPlanChangeReason, fresh?: EditableRecurringPlan) {
    if (!open.current) return;
    if (reason !== "changed") {
      setError(
        reason === "target_changed" && person?.id !== tally?.personId
          ? c.notForCustomer
          : planRefusal(reason),
      );
      return;
    }
    if (!fresh || fresh.id !== plan.id || fresh.vaultId !== vaultId || fresh.kind !== plan.kind) {
      setExpired(true);
      setError(c.changed);
      return;
    }
    // Never attach one editor's amount to the other editor's currency.
    // Keep the original draft visible and require reopening this plan.
    const amountEdited = major === null || toMinorUnits(major) !== plan.schedule.amountMinor;
    const currencyEdited = currency !== plan.currency;
    if (
      (amountEdited && !currencyEdited && fresh.currency !== plan.currency) ||
      (currencyEdited && !amountEdited && fresh.currency !== currency &&
        fresh.schedule.amountMinor !== plan.schedule.amountMinor)
    ) {
      setExpired(true);
      setError(c.changed);
      return;
    }
    // Rebase only the controls that still matched the displayed plan. The
    // next save compares the complete new baseline, never a substituted ref.
    const nextTemplate = fresh.template;
    if (nextTemplate.kind === "tally" && person?.id === tally?.personId) {
      if (person?.id !== nextTemplate.personId) setOfPerson(null);
      setPerson({ id: nextTemplate.personId, name: fresh.name });
    }
    if (!amountEdited) setAmount(String(fromMinorUnits(fresh.schedule.amountMinor)));
    if (currency === plan.currency) setCurrency(fresh.currency);
    if (incoming === (template.direction === "payment" || template.direction === "income"))
      setIncoming(nextTemplate.direction === "payment" || nextTemplate.direction === "income");
    if (category === start.category && nextTemplate.kind === "transaction")
      setCategory(nextTemplate.category);
    if (note === template.note) setNote(nextTemplate.note);
    setRepeat(mergeRecurringDraft(start.repeat, repeat, fresh));
    typing.current = false;
    setPlan(fresh);
    setError([editText("planUpdated"), planAbout(fresh)].join(" "));
  }

  const matches = useMemo(
    () => (choosing && people ? customerPickerMatches(search, people) : []),
    [choosing, people, search],
  );
  const closePicker = () => {
    Keyboard.dismiss();
    setChoosing(false);
  };

  const wrong = error || (currencyOff ? t("entry.currency.disabled") : "");
  const line =
    wrong ||
    (currency !== plan.currency && amount === start.amount
      ? t("entry.currency.editHint")
      : problem
        ? c[problem]
        : canSave && next
          ? `${c.nextDue} · ${formatRecurringDate(next.nextDate)}`
          : editText("unchanged"));
  const saveAction = {
    label: editText("save"),
    disabled: !canSave || !!busy,
    loading: busy === "save",
    onPress: () => void save(),
  };

  // Money in is always on the left and money out on the right, in every language.
  const side = (inward: boolean) => {
    const selected = incoming === inward;
    const ink = inward ? colors.collectText : colors.payText;
    const label = tally
      ? sideText(inward ? "received" : "gave")
      : inward
        ? words.moneyIn
        : words.moneyOut;
    return (
      <Pressable
        testID={inward ? "plan-in" : "plan-out"}
        accessibilityRole="radio"
        accessibilityLabel={label}
        accessibilityState={{ checked: selected, disabled: !!busy }}
        disabled={!!busy}
        onPress={() => edit(() => setIncoming(inward))}
        style={[
          s.side,
          row,
          selected && {
            borderColor: ink,
            backgroundColor: inward ? colors.collectBg : colors.payBg,
          },
        ]}
      >
        <Ionicons
          name={`arrow-${inward ? "down" : "up"}-circle${selected ? "" : "-outline"}`}
          color={ink}
          size={20}
        />
        <Text style={[s.sideLabel, { color: selected ? ink : colors.textDefault }]}>{label}</Text>
      </Pressable>
    );
  };

  return (
    <ProtectedModal
      // Pulling the list of customers down goes back to the form, not out of it.
      sheet={choosing ? "guarded" : question ? "locked" : sheet}
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={choosing ? closePicker : dismiss}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader
          title={editText(choosing ? "pickTitle" : "editPlan")}
          onBack={choosing ? closePicker : dismiss}
          backLabel={choosing ? undefined : editText("close")}
          isRTL={rtl}
          backDisabled={!!busy}
        />
        {choosing ? (
          <>
            <View style={s.search}>
              <FormField
                accessibilityLabel={editText("pickSearch")}
                placeholder={editText("pickSearch")}
                value={search}
                maxLength={150}
                autoCorrect={false}
                returnKeyType="search"
                onChangeText={setSearch}
              />
            </View>
            {!people ? (
              <LoadingIndicator style={s.grow} color={colors.textDefault} />
            ) : (
              <SheetFlatList<PersonWithBalance>
                style={s.list}
                data={matches}
                keyExtractor={(item) => item.id}
                keyboardDismissMode="on-drag"
                keyboardShouldPersistTaps="handled"
                automaticallyAdjustKeyboardInsets
                ListEmptyComponent={<Text style={[s.hint, dir]}>{editText("pickNone")}</Text>}
                renderItem={({ item }) => (
                  <CustomerRow
                    item={item}
                    currency={plan.currency}
                    selected={item.id === person?.id}
                    onPress={() => {
                      closePicker();
                      edit(() => setPerson({ id: item.id, name: item.name }));
                    }}
                  />
                )}
              />
            )}
          </>
        ) : (
          <SheetKeyboardAvoidingView
            style={s.grow}
            behavior={Platform.OS === "ios" ? "padding" : "height"}
            saveAction={saveAction}
          >
            <SheetScrollView ref={fields.scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={s.form}>
              {person && (
                <View style={s.field}>
                  <Text style={[s.label, dir]}>{editText("customer")}</Text>
                  <View style={[s.person, row]}>
                    <Text style={[s.personName, s.grow, dir]}>{bidiIsolate(person.name)}</Text>
                    <Button
                      label={editText("change")}
                      accessibilityLabel={editText("changeCustomer")}
                      variant="secondary"
                      size="pill"
                      disabled={!!busy}
                      onPress={() => {
                        Keyboard.dismiss();
                        setSearch("");
                        setChoosing(true);
                      }}
                    />
                  </View>
                </View>
              )}
              <FormField
                label={editText("amount")}
                {...fields.field("amount")}
                testID="plan-amount"
                keyboardType="decimal-pad"
                value={amount}
                editable={!busy}
                placeholder="0"
                onChangeText={(value) => edit(() => setAmount(value))}
                maxLength={24}
                style={[s.amount, LTR_INPUT]}
                trailing={
                  hasCurrencyChoice(currency, allowed) ? (
                    <CurrencySelector
                      compact
                      value={currency}
                      onChange={(code) => edit(() => setCurrency(code))}
                      allowedCurrencies={allowed}
                      disabled={!!busy}
                      onOpen={Keyboard.dismiss}
                    />
                  ) : (
                    <Text style={s.unit}>{getCurrencyLabel(currency)}</Text>
                  )
                }
              />
              <View style={s.field} accessibilityRole="radiogroup">
                <View style={s.sides}>
                  {side(true)}
                  {side(false)}
                </View>
              </View>
              {!tally && (
                <FormField
                  label={words.category}
                  {...fields.field("category")}
                  testID="plan-category"
                  value={category}
                  editable={!busy}
                  maxLength={120}
                  onChangeText={(value) => edit(() => setCategory(value))}
                  placeholder={words.categoryHint}
                />
              )}
              <View style={s.field} ref={fields.anchor("schedule")}>
                {!!fields.field("schedule").error && <Text style={[s.wrong, dir]}>{error}</Text>}
                <RecurringEditor
                  key={plan.ref.revision}
                  value={repeat}
                  onChange={(value) => edit(() => value && setRepeat(value))}
                  disabled={!!busy}
                  defaultStartDate={start.repeat.startDate}
                  editing={{
                    minimum: dayAfterRecurring(plan.today),
                    was:
                      moved && plan.dueDate
                        ? editText("was", { value: formatRecurringDate(plan.dueDate) })
                        : undefined,
                  }}
                  onTyping={(value) => {
                    typing.current = value;
                    if (!value) setError("");
                  }}
                />
              </View>
              <FormField
                label={t("entry.note.label")}
                {...fields.field("note")}
                testID="plan-note"
                value={note}
                editable={!busy}
                maxLength={1000}
                multiline
                onChangeText={(value) => edit(() => setNote(value))}
                style={s.note}
              />
              <RecordActions
                testID="plan-delete"
                place="form"
                end={recordBarButton(
                  { action: "delete" },
                  () => {
                    Keyboard.dismiss();
                    setQuestion(planQuestion());
                  },
                  { about: planAbout(plan), busy: busy === "delete", disabled: !!busy || expired },
                )}
              />
            </SheetScrollView>
            <EntrySaveBar>
              {/* Always one line high, so Save stays where it is. */}
              <View style={s.line}>
                <Text
                  accessibilityLiveRegion={wrong ? "polite" : "none"}
                  style={[s.hint, dir, !!wrong && s.wrong]}
                >
                  {line}
                </Text>
              </View>
              <Button {...saveAction} fullWidth />
            </EntrySaveBar>
          </SheetKeyboardAvoidingView>
        )}
      </SheetSurface>
      {dialog}
      <RecordQuestion question={question} onKeep={() => setQuestion(null)} onConfirm={remove} />
    </ProtectedModal>
  );
}

function CustomerRow({
  item,
  currency,
  selected,
  onPress,
}: {
  item: PersonWithBalance;
  currency: string;
  selected: boolean;
  onPress: () => void;
}) {
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  const copy = transferCopy[getLocale()];
  const reference = customerReference(item);
  // A shared account that has not arrived yet has no balance to show.
  const known = item.tab_unsynced !== 1 && Number.isFinite(item.balance);
  const balance = !known
    ? null
    : item.balance === 0
      ? copy.settled
      : `${item.balance > 0 ? copy.theyOwe : copy.weOwe} ${ltrIsolate(
          `${formatAmount(Math.abs(item.balance))} ${getCurrencyLabel(currency)}`,
        )}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[bidiIsolate(item.name), reference, balance].filter(Boolean).join(" · ")}
      accessibilityState={{ selected }}
      style={({ pressed }) => [s.customer, rowDir(rtl), pressed && s.pressed]}
      onPress={onPress}
    >
      <View style={s.grow}>
        <Text style={[s.personName, dir]}>{bidiIsolate(item.name)}</Text>
        <Text style={[s.hint, dir]}>{reference}</Text>
        {balance && (
          <Text
            style={[
              s.hint,
              dir,
              item.balance !== 0 && {
                color: item.balance > 0 ? colors.collectText : colors.payText,
              },
            ]}
          >
            {balance}
          </Text>
        )}
      </View>
      {selected && <Ionicons name="checkmark" size={20} color={colors.textDefault} />}
    </Pressable>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  grow: { flex: 1, minWidth: 0 },
  form: { padding: space.lg, paddingBottom: space.xxl },
  // As much room below as components/FormField.tsx leaves.
  field: { marginBottom: 20 },
  label: { ...typography.bodySm, color: colors.textDefault, marginBottom: space.sm },
  person: { minHeight: TOUCH_MIN, alignItems: "center", gap: space.md },
  personName: { ...typography.labelBold, color: colors.textEmphasis },
  amount: { ...typography.numRow, lineHeight: undefined },
  unit: { ...typography.label, color: colors.textDefault },
  sides: { flexDirection: "row", gap: space.sm },
  // On a narrow phone with large text the icon goes above the label, so that no
  // word breaks in the middle.
  side: {
    flex: 1,
    minHeight: 52,
    flexWrap: "wrap",
    alignItems: "center",
    alignContent: "center",
    justifyContent: "center",
    gap: space.xs,
    padding: space.sm,
    borderWidth: 2,
    borderColor: colors.borderDefault,
    borderRadius: radius.sm,
  },
  sideLabel: { ...typography.label, flexShrink: 1, textAlign: "center" },
  note: { minHeight: 84, paddingVertical: space.md, textAlignVertical: "top" },
  line: { minHeight: TOUCH_MIN, justifyContent: "center" },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  wrong: { color: colors.danger },
  search: { paddingHorizontal: space.lg, paddingTop: space.lg },
  list: { flex: 1, paddingHorizontal: space.lg },
  customer: {
    minHeight: TOUCH_MIN,
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderDefault,
  },
  pressed: { backgroundColor: colors.bgMuted },
});
