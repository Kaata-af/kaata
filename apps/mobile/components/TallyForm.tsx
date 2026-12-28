// The one form for everything that can be wrong in a saved tally: customer, amount,
// side, date, note, what comes of it above Save, and Delete at its end. The same
// frame records a tally again, records a correction and asks the other side.
//
// Everything on the first frame comes from the row that was tapped. How much room the
// calculator gets is worked out from the window, so nothing is measured first and
// nothing jumps. What the fields do is in useTallyForm.ts.
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  BackHandler,
  InputAccessoryView,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type ScrollViewInstance,
  type TextInputInstance,
} from "react-native";
import { SafeAreaView, useSafeAreaFrame, useSafeAreaInsets } from "react-native-safe-area-context";
import { billBookCopy } from "../lib/bill-book-copy";
import {
  calculatorDraft,
  rememberCalculation,
  type CalculatorRecord,
} from "../lib/calculator-input";
import { colors } from "../lib/colors";
import { currencyNeedsPrecisionHint } from "../lib/currency";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { editText } from "../lib/edit-text";
import { goldCheckoutRoute } from "../lib/gold-checkout-intent";
import { getLocale, t } from "../lib/i18n";
import { isFineMetal } from "../lib/metal-weight";
import { usePro } from "../lib/pro";
import { getReducedMotion } from "../lib/reduced-motion";
import { BILL_REFERENCE_LIMIT, extraCopy } from "../lib/tally-extras";
import { aboveAmount, FORM_HEADER, formLayout, plainAmount } from "../lib/tally-form";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { Button } from "./Button";
import { EntryCalculator } from "./EntryCalculator";
import { EntryDateField } from "./EntryDateField";
import { EntrySaveBar } from "./EntrySaveBar";
import { EntryStock } from "./EntryStock";
import { GoldFeatureButton } from "./GoldFeatureButton";
import { MetalWeight } from "./MetalWeight";
import { RecordActions, recordBarButton } from "./RecordActions";
import { RecordQuestion } from "./RecordQuestion";
import { AndroidKeyboardFrame } from "./SearchKeyboardMotion";
import { SignInHere } from "./SignInHere";
import { StockPicker } from "./StockPicker";
import { TallyCustomerPanel, useCustomers } from "./TallyCustomerPanel";
import {
  AmountField,
  CustomerLine,
  FormHeader,
  FormNotice,
  LineAboveSave,
  MoreRow,
  NoteBox,
  SideTiles,
} from "./TallyFormParts";
import { useTallyForm, type TallyFormProps } from "./useTallyForm";

const IOS = Platform.OS === "ios";
/** After the page has slid in. Before that the cursor doesn't show on Android. */
const FOCUS_MS = 280;

type Field = "amount" | "note" | "bill";
type Panel = "form" | "customers" | "add";

export function TallyForm(props: TallyFormProps) {
  const { vaultId, onClose } = props;
  const form = useTallyForm(props);
  const { mode, account, now, lock, busy, products } = form;
  const router = useRouter();
  const gold = usePro();
  const isRTL = useIsRTL();
  const locale = getLocale();
  const { fontScale } = useWindowDimensions();
  const { height } = useSafeAreaFrame();
  const insets = useSafeAreaInsets();
  const accessoryId = useId();
  const off = busy !== null;

  const layout = formLayout({
    height,
    top: insets.top,
    bottom: insets.bottom,
    fontScale,
    sheet: IOS,
    above: aboveAmount(
      {
        customer: form.hasCustomer,
        notice: !!(form.notice || lock.reason),
        button: !!lock.reason,
      },
      fontScale,
    ),
  });
  // A short phone opens with the calculator closed, so all five lines are on it.
  const [calculator, setCalculator] = useState(layout.tall);
  const [calculations, setCalculations] = useState<CalculatorRecord[]>([]);
  const [dateOpen, setDateOpen] = useState(false);
  const [more, setMore] = useState(!!now.bill);
  const [panel, setPanel] = useState<Panel>("form");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [signing, setSigning] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  const [frame, setFrame] = useState<number | null>(null);
  const [bar, setBar] = useState<number | undefined>();
  const [dock, setDock] = useState(0);
  // Decided once, so products don't change their place when the first one is chosen.
  const [productsFirst] = useState(
    () => account.facts.stock.length > 0 || !!props.draft?.stock?.length,
  );
  const customers = useCustomers(vaultId, now.currency, form.hasCustomer && !lock.customer);

  const amountRef = useRef<TextInputInstance>(null);
  const noteRef = useRef<TextInputInstance>(null);
  const billRef = useRef<TextInputInstance>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const field = useRef<Field | null>(layout.tall ? "amount" : null);
  const boxes = useRef<Partial<Record<Field | "more", { y: number; height: number }>>>({});
  const scrollY = useRef(0);
  const viewport = useRef(0);
  const dockHeight = useRef(0);
  const showMore = useRef(false);

  // ─── What is in sight ─────────────────────────────────────────────────────

  /** Scrolls only when the field in use is behind the calculator or the keyboard. */
  function reveal() {
    const box = field.current && boxes.current[field.current];
    const room = viewport.current - dockHeight.current;
    if (!box || room <= 0) return;
    const above = box.y < scrollY.current;
    if (!above && box.y + box.height <= scrollY.current + room) return;
    const y = above ? box.y - 8 : Math.min(box.y - 8, box.y + box.height + 8 - room);
    scrollRef.current?.scrollTo({ y: Math.max(0, y), animated: !getReducedMotion() });
  }
  const place = (name: Field | "more") => (event: LayoutChangeEvent) => {
    boxes.current[name] = event.nativeEvent.layout;
  };

  useEffect(() => {
    if (!layout.tall) return;
    const timer = setTimeout(() => {
      if (field.current === "amount") amountRef.current?.focus();
    }, FOCUS_MS);
    return () => clearTimeout(timer);
    // Only when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!IOS) return;
    const show = Keyboard.addListener("keyboardWillShow", () => setKeyboard(true));
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboard(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  function openCalculator() {
    if (off) return;
    const typing = field.current === "note" || field.current === "bill";
    field.current = "amount";
    if (typing) {
      noteRef.current?.blur();
      billRef.current?.blur();
      Keyboard.dismiss();
    }
    if (calculator) return;
    setCalculator(true);
  }
  function closeCalculator() {
    field.current = null;
    amountRef.current?.blur();
    setCalculator(false);
  }
  function openKeyboard(name: "note" | "bill") {
    field.current = name;
    setCalculator(false);
    // With the keyboard already open nothing changes its size any more.
    if (keyboard) requestAnimationFrame(reveal);
  }
  const leaveField = (name: "note" | "bill") => () => {
    if (field.current === name) field.current = null;
  };
  /** A sheet opens over the form. The calculator stays, so nothing moves behind it. */
  function prepareForSheet() {
    if (off) return false;
    noteRef.current?.blur();
    billRef.current?.blur();
    Keyboard.dismiss();
    return true;
  }
  function showPanel(next: Panel) {
    if (next !== "form") prepareForSheet();
    setPanel(next);
  }
  /** Back one step: whatever is open on the form first, then the page. */
  function back(): boolean {
    if (off || adding) return true;
    if (dateOpen) setDateOpen(false);
    else if (panel === "add") setPanel("customers");
    else if (panel === "customers") setPanel("form");
    else if (calculator) closeCalculator();
    else return false;
    return true;
  }
  const latestBack = useRef(back);
  latestBack.current = back;
  useFocusEffect(
    useCallback(() => {
      const listener = BackHandler.addEventListener("hardwareBackPress", () =>
        latestBack.current(),
      );
      return () => listener.remove();
    }, []),
  );

  // ─── Save ─────────────────────────────────────────────────────────────────

  const signIn = form.signedOut && !form.linked;
  const saveButton = (
    <Button
      size="hero"
      fullWidth
      label={
        signIn
          ? editText("signIn")
          : form.linked
            ? editText(form.linked === "ask" ? "askDelete" : "delete")
            : editText(mode === "edit" ? "save" : mode === "request" ? "sendRequest" : "saveNew")
      }
      onPress={() => {
        if (signIn) {
          if (prepareForSheet()) setSigning(true);
        } else if (form.linked === "ask") form.askRequest();
        else if (form.linked) form.askDelete();
        else form.save();
      }}
      variant={!signIn && form.linked === "delete" ? "dangerQuiet" : "primary"}
      loading={busy === "save"}
      disabled={signIn || form.linked ? off : !form.canSave && busy !== "save"}
    />
  );
  // On an iPhone the keyboard carries Save itself.
  const onKeyboard = IOS && keyboard && (field.current === "note" || field.current === "bill");

  // ─── Fields ───────────────────────────────────────────────────────────────

  const title =
    panel === "customers"
      ? editText("pickTitle")
      : panel === "add"
        ? billBookCopy[locale].addCustomer
        : editText(
            mode === "edit"
              ? "editTitle"
              : mode === "again"
                ? "recordAgain"
                : mode === "correction"
                  ? "recordCorrection"
                  : "askCorrect",
          );
  const outgoing = now.side === "gave";
  const stock = products?.stock;
  const stockPicker = !stock ? null : !stock.inventory.ready && products.facts.length ? (
    <EntryStock lines={products.facts} outgoing={outgoing} />
  ) : !gold.active && !stock.lines.length && !stock.dirty ? (
    stock.inventory.roleCanUse !== false && (
      <GoldFeatureButton
        icon="cube-outline"
        label={billBookCopy[locale].addItem}
        disabled={off || !gold.ready}
        onPress={() => {
          if (prepareForSheet()) router.push(goldCheckoutRoute());
        }}
      />
    )
  ) : (
    <StockPicker
      selection={stock}
      amount={now.amount}
      changeAmount={(value) => form.changeSum(calculatorDraft(value))}
      disabled={off}
      onOpen={prepareForSheet}
      addLabel={billBookCopy[locale].addItem}
    />
  );
  const Frame = IOS ? View : AndroidKeyboardFrame;
  const room = frame ?? height - insets.top - (IOS ? 14 : insets.bottom) - FORM_HEADER;

  return (
    <SafeAreaView
      style={styles.page}
      edges={IOS || keyboard ? ["top", "left", "right"] : ["top", "bottom", "left", "right"]}
    >
      {form.exit.dialog}
      <FormHeader
        title={title}
        way={panel === "form" ? "close" : "back"}
        onPress={() => {
          if (panel === "form") form.exit.request(onClose);
          else back();
        }}
        disabled={off || adding}
      />
      <View style={styles.fill}>
        <Frame
          testID="form-frame"
          style={styles.fill}
          collapsable={false}
          // Under the list of customers nobody reaches the form.
          accessibilityElementsHidden={panel !== "form"}
          importantForAccessibility={panel === "form" ? "auto" : "no-hide-descendants"}
          onLayout={(event: LayoutChangeEvent) => setFrame(event.nativeEvent.layout.height)}
          {...(IOS ? {} : { onKeyboardLayout: (shown: boolean) => setKeyboard(shown) })}
        >
          <View style={styles.fill}>
            <Pressable
              style={styles.fill}
              accessible={false}
              focusable={false}
              disabled={!calculator}
              onPress={closeCalculator}
            >
              <ScrollView
                ref={scrollRef}
                testID="form-scroll"
                style={styles.fill}
                contentContainerStyle={[
                  styles.body,
                  { gap: layout.tall ? 12 : 10, paddingBottom: 16 + (onKeyboard ? 0 : dock) },
                ]}
                keyboardShouldPersistTaps={calculator ? "always" : "handled"}
                automaticallyAdjustKeyboardInsets={IOS}
                bounces={false}
                overScrollMode="never"
                scrollEventThrottle={16}
                onScroll={(event) => {
                  scrollY.current = event.nativeEvent.contentOffset.y;
                }}
                onLayout={(event) => {
                  viewport.current = event.nativeEvent.layout.height;
                  if (!IOS) reveal();
                }}
                onContentSizeChange={(_, content) => {
                  const box = boxes.current.more;
                  if (!showMore.current || !box) return;
                  showMore.current = false;
                  const y = Math.min(box.y - 8, content - viewport.current);
                  if (y > scrollY.current)
                    scrollRef.current?.scrollTo({ y, animated: !getReducedMotion() });
                }}
              >
                {form.notice ? (
                  <FormNotice
                    text={form.notice}
                    sign={mode === "request" ? "information-circle-outline" : undefined}
                  />
                ) : null}
                {form.hasCustomer ? (
                  <View style={lock.reason ? undefined : styles.customer}>
                    <CustomerLine
                      name={now.personName}
                      was={form.was.customer}
                      locked={lock.customer}
                      onChange={() => showPanel("customers")}
                      disabled={off}
                    />
                  </View>
                ) : null}
                {lock.reason ? (
                  <FormNotice
                    text={lock.reason}
                    sign={lock.customer ? undefined : "lock-closed-outline"}
                    action={{
                      label: editText("recordAgain"),
                      onPress: form.recordAgain,
                      disabled: off,
                    }}
                  />
                ) : null}
                <AmountField
                  inputRef={amountRef}
                  draft={form.sum}
                  getDraft={form.getSum}
                  onDraft={form.changeSum}
                  label={editText(mode === "correction" ? "howMuch" : "amount")}
                  asks={mode === "correction"}
                  end={
                    form.typed.result
                      ? `${form.typed.rounded ? "≈" : "="} ${form.typed.result}`
                      : form.was.amount
                  }
                  currency={now.currency}
                  currencies={form.currencies}
                  onCurrency={form.changeCurrency}
                  onLeave={prepareForSheet}
                  onFocus={openCalculator}
                  onNext={() => noteRef.current?.focus()}
                  disabled={off}
                  onLayout={place("amount")}
                />
                {currencyNeedsPrecisionHint(now.currency) ? (
                  <FormNotice text={t("currency.precisionHint")} />
                ) : null}
                <SideTiles
                  value={now.side}
                  onChange={(side) => form.change({ side })}
                  locked={lock.side}
                  disabled={off}
                />
                {mode === "correction" ? null : (
                  <EntryDateField
                    boxed
                    boxLabel={editText("date")}
                    value={now.date}
                    was={form.was.date}
                    expanded={dateOpen}
                    disabled={off}
                    onToggle={() => {
                      if (dateOpen) setDateOpen(false);
                      else if (prepareForSheet()) setDateOpen(true);
                    }}
                    onChange={(date) => form.change({ date })}
                  />
                )}
                <NoteBox
                  inputRef={noteRef}
                  value={now.note}
                  was={form.was.note}
                  onChange={(note) => form.change({ note })}
                  onFocus={() => openKeyboard("note")}
                  onBlur={leaveField("note")}
                  accessoryId={IOS ? accessoryId : undefined}
                  disabled={off}
                  onLayout={place("note")}
                />
                {productsFirst ? stockPicker : null}
                {products ? (
                  <View onLayout={place("more")}>
                    <MoreRow
                      open={more}
                      onPress={() => {
                        prepareForSheet();
                        showMore.current = !more;
                        setMore(!more);
                      }}
                      disabled={off}
                    />
                  </View>
                ) : null}
                {products && more ? (
                  <>
                    {isFineMetal(now.currency) ? (
                      <MetalWeight
                        key={now.currency}
                        code={now.currency}
                        amount={form.typed.minor ? plainAmount(form.typed.minor) : ""}
                        disabled={off}
                        onOpen={prepareForSheet}
                        onApply={(value) => form.changeSum(calculatorDraft(value))}
                      />
                    ) : null}
                    {productsFirst ? null : stockPicker}
                    <View style={[styles.bill, rowDir(isRTL)]} onLayout={place("bill")}>
                      <Ionicons name="receipt-outline" size={19} color={colors.textSubtle} />
                      <TextInput
                        testID="bill"
                        ref={billRef}
                        style={[styles.billInput, textDir(isRTL)]}
                        value={now.bill}
                        placeholder={extraCopy[locale].bill}
                        placeholderTextColor={colors.textSubtle}
                        accessibilityLabel={extraCopy[locale].bill}
                        onChangeText={(value) =>
                          form.change({ bill: value.replace(/[\r\n\u0000]/g, "") })
                        }
                        maxLength={BILL_REFERENCE_LIMIT}
                        autoCorrect={false}
                        autoCapitalize="none"
                        returnKeyType="done"
                        editable={!off}
                        onFocus={() => openKeyboard("bill")}
                        onBlur={leaveField("bill")}
                        inputAccessoryViewID={IOS ? accessoryId : undefined}
                      />
                    </View>
                  </>
                ) : null}
                {form.canDelete || form.canKeepOld ? (
                  <RecordActions
                    place="form"
                    testID="form-end"
                    end={
                      form.canDelete
                        ? recordBarButton({ action: "delete" }, form.askDelete, {
                            busy: busy === "delete",
                            disabled: off,
                          })
                        : recordBarButton({ action: "keepOld" }, form.keepOld, { disabled: off })
                    }
                  />
                ) : null}
              </ScrollView>
            </Pressable>
            <View
              collapsable={false}
              style={[styles.dock, IOS && { paddingBottom: onKeyboard ? 0 : insets.bottom }]}
              pointerEvents={onKeyboard ? "none" : "auto"}
              onLayout={(event) => {
                dockHeight.current = event.nativeEvent.layout.height;
                setDock(dockHeight.current);
                if (field.current === "amount") reveal();
              }}
            >
              {onKeyboard ? null : (
                <EntrySaveBar onLayout={(event) => setBar(event.nativeEvent.layout.height)}>
                  <LineAboveSave lines={form.lines} problem={form.problem} />
                  {saveButton}
                </EntrySaveBar>
              )}
              <EntryCalculator
                draft={form.sum}
                getDraft={form.getSum}
                onChange={form.changeSum}
                disabled={off}
                keyHeight={layout.keyHeight}
                availableHeight={Math.max(0, room - (IOS ? insets.bottom : 0) - layout.reserve)}
                footerHeight={bar}
                visible={calculator}
                history={calculations}
                onRecord={(record) => setCalculations((all) => rememberCalculation(all, record))}
                onClearHistory={() => setCalculations([])}
                onNext={() => noteRef.current?.focus()}
              />
            </View>
          </View>
        </Frame>
        {panel === "form" ? null : (
          <View style={styles.cover}>
            <TallyCustomerPanel
              vaultId={vaultId}
              currency={now.currency}
              customers={customers}
              originalId={account.person.id}
              selectedId={now.personId}
              allowShared={form.canMoveToShared}
              adding={panel === "add" ? query : null}
              onAdding={(next) => {
                setQuery(next ?? "");
                setPanel(next === null ? "customers" : "add");
              }}
              onSaving={setAdding}
              onPick={({ id, name }) => {
                Keyboard.dismiss();
                setAdding(false);
                form.change({ personId: id, personName: name });
                setPanel("form");
              }}
            />
          </View>
        )}
      </View>
      <RecordQuestion question={form.question} onKeep={form.keepIt} onConfirm={form.answer} />
      {signing ? (
        <SignInHere
          onClose={() => setSigning(false)}
          onSignedIn={() => {
            setSigning(false);
            form.signedIn();
          }}
        />
      ) : null}
      {IOS ? (
        <InputAccessoryView nativeID={accessoryId} backgroundColor={colors.bgDefault}>
          <EntrySaveBar>
            {form.problem ? <LineAboveSave lines={form.lines} problem={form.problem} /> : null}
            {saveButton}
          </EntrySaveBar>
        </InputAccessoryView>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  fill: { flex: 1 },
  // formLayout counts with these: 10 on top, and 8 between customer and amount.
  body: {
    width: "100%",
    maxWidth: 640,
    alignSelf: "center",
    paddingTop: 10,
    paddingHorizontal: space.xl,
  },
  customer: { marginBottom: -4 },
  dock: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: colors.bgDefault,
  },
  cover: { ...StyleSheet.absoluteFill, backgroundColor: colors.bgDefault },
  bill: {
    minHeight: TOUCH_MIN + 4,
    alignItems: "center",
    paddingHorizontal: 14,
    gap: 10,
    borderWidth: 1,
    borderRadius: radius.md,
    borderColor: colors.borderDefault,
  },
  billInput: { ...typography.label, flex: 1, minHeight: TOUCH_MIN, color: colors.textDefault },
});
