// The lines of the form that changes a tally: header, customer, amount, the two
// sides, note, and the line above Save. Each one keeps its height, so nothing moves
// when a word appears in it. What they mean is decided in lib/tally-form.ts.
import { Ionicons } from "@expo/vector-icons";
import { useRef, useState, type ComponentProps, type Ref } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type TextInputInstance,
} from "react-native";
import { calculatorDraft, type CalculatorDraft } from "../lib/calculator-input";
import { colors } from "../lib/colors";
import { getCurrencyLabel, getCurrencyName, hasCurrencyChoice } from "../lib/currency";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { editText, sideText } from "../lib/edit-text";
import { fonts, monoLineHeight, sansLineHeight } from "../lib/fonts";
import { getLocale, t } from "../lib/i18n";
import { metalHint, metalOf, metalUnitWord } from "../lib/metal-weight";
import type { Side } from "../lib/record-view";
import {
  AMOUNT_HEIGHT,
  amountSize,
  FORM_HEADER,
  FORM_SIDE_HEIGHT,
  saveLineHeight,
  selectShown,
  shownAmount,
  typedInto,
} from "../lib/tally-form";
import { icon, radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { ENTRY_NOTE_MAX_LENGTH } from "../lib/types";
import { MetalMark } from "./MetalMark";
import { OptionSheet } from "./OptionSheet";

type IconName = ComponentProps<typeof Ionicons>["name"];

/** Text that stands at the end of a line and still reads in its own direction. */
const endDir = (isRTL: boolean) =>
  ({ ...textDir(isRTL), textAlign: isRTL ? "left" : "right" }) as const;

export function FormHeader({
  title,
  way,
  onPress,
  disabled,
}: {
  title: string;
  /** Close leaves the page, back only the list of customers. */
  way: "close" | "back";
  onPress: () => void;
  disabled?: boolean;
}) {
  const isRTL = useIsRTL();
  return (
    <View style={[styles.header, rowDir(isRTL)]}>
      <Pressable
        testID="form-close"
        accessibilityRole="button"
        accessibilityLabel={way === "close" ? editText("close") : t("common.back")}
        accessibilityState={{ disabled: !!disabled }}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => [styles.headerSide, (pressed || disabled) && styles.dim]}
      >
        <Ionicons
          name={way === "close" ? "close" : isRTL ? "chevron-forward" : "chevron-back"}
          size={24}
          color={colors.textEmphasis}
        />
      </Pressable>
      <Text style={styles.headerTitle} accessibilityRole="header">
        {title}
      </Text>
      <View style={styles.headerSide} />
    </View>
  );
}

/** A word that can be tapped, underlined, in a line of text. */
function LineButton({
  label,
  onPress,
  disabled,
  testID,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.lineButton, (pressed || disabled) && styles.dim]}
    >
      <Text style={styles.lineButtonText}>{label}</Text>
    </Pressable>
  );
}

export function CustomerLine({
  name,
  was,
  locked,
  onChange,
  disabled,
}: {
  name: string;
  was: string | null;
  locked: boolean;
  onChange: () => void;
  disabled?: boolean;
}) {
  const isRTL = useIsRTL();
  const dir = textDir(isRTL);
  return (
    <View style={[styles.customer, rowDir(isRTL)]}>
      <Text style={[styles.label, dir]}>{editText("customer")}</Text>
      <View style={styles.grow}>
        <Text style={[styles.name, dir]}>{bidiIsolate(name)}</Text>
        {was ? <Text style={[styles.wasName, dir]}>{was}</Text> : null}
      </View>
      {locked ? (
        <Ionicons name="lock-closed-outline" size={icon.trailing} color={colors.textSubtle} />
      ) : (
        <LineButton
          testID="change-customer"
          label={editText("change")}
          onPress={onChange}
          disabled={disabled}
        />
      )}
    </View>
  );
}

/** A sentence under the customer or on top of the form, with what can be done. */
export function FormNotice({
  text,
  sign,
  action,
}: {
  text: string;
  sign?: IconName;
  action?: { label: string; onPress: () => void; disabled?: boolean };
}) {
  const isRTL = useIsRTL();
  return (
    <View style={[styles.notice, rowDir(isRTL)]}>
      {sign ? <Ionicons name={sign} size={icon.trailing} color={colors.textSubtle} /> : null}
      <Text style={[styles.noticeText, textDir(isRTL)]}>{text}</Text>
      {action ? <LineButton testID="record-again" {...action} /> : null}
    </View>
  );
}

function CurrencyPill({
  code,
  options,
  disabled,
  onOpen,
  onChange,
}: {
  code: string;
  options: readonly string[];
  disabled?: boolean;
  onOpen: () => void;
  onChange: (code: string) => void;
}) {
  const isRTL = useIsRTL();
  const [open, setOpen] = useState(false);
  const label = t("entry.currency.label");
  const words = (
    <>
      <MetalMark code={code} size={18} />
      <Text style={styles.pillText}>{metalUnitWord(code, getLocale())}</Text>
    </>
  );
  if (!hasCurrencyChoice(code, options))
    return (
      <View
        testID="currency"
        accessible
        accessibilityLabel={label}
        accessibilityValue={{ text: getCurrencyLabel(code) }}
        style={styles.pill}
      >
        {words}
      </View>
    );
  return (
    <>
      <Pressable
        testID="currency"
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityValue={{ text: getCurrencyLabel(code) }}
        accessibilityState={{ disabled: !!disabled, expanded: open }}
        disabled={disabled}
        hitSlop={{ top: 6, bottom: 6, left: 6, right: 0 }}
        onPress={() => {
          onOpen();
          setOpen(true);
        }}
        style={({ pressed }) => [styles.pill, pressed && styles.pressed]}
      >
        {words}
        <Ionicons name="chevron-down" size={13} color={colors.textEmphasis} />
      </Pressable>
      <OptionSheet
        visible={open && !disabled}
        title={label}
        options={[...new Set([...options, code])].map((option) => {
          const name = getCurrencyName(option);
          return {
            key: option,
            label: name,
            hint:
              metalHint(option, getLocale()) ?? (option === name ? undefined : ltrIsolate(option)),
            metal: option,
          };
        })}
        selected={code}
        onSelect={(next) => {
          setOpen(false);
          onChange(next);
        }}
        onDismiss={() => setOpen(false)}
        isRTL={isRTL}
      />
    </>
  );
}

export type AmountFieldProps = {
  inputRef: Ref<TextInputInstance>;
  draft: CalculatorDraft;
  /** Read at the press, so two quick ones never work on an old number. */
  getDraft: () => CalculatorDraft;
  onDraft: (draft: CalculatorDraft) => void;
  label: string;
  /** The question of a correction instead of the small word. */
  asks?: boolean;
  /** The result of a sum, or what it was before. */
  end: string | null;
  currency: string;
  currencies: readonly string[];
  onCurrency: (code: string) => void;
  onLeave: () => void;
  onFocus: () => void;
  onNext: () => void;
  disabled?: boolean;
  onLayout?: (event: LayoutChangeEvent) => void;
};

export function AmountField(props: AmountFieldProps) {
  const isRTL = useIsRTL();
  const { width, fontScale } = useWindowDimensions();
  const { draft, disabled, currency } = props;
  const { text, selection } = shownAmount(draft);
  // Android sends the old cursor once more after a key of the calculator. Only a
  // finger or a keyboard in the field may move it, until the next such key.
  const touched = useRef(false);
  const mine = useRef(draft);
  const seen = useRef(draft);
  if (seen.current !== draft) {
    seen.current = draft;
    if (mine.current !== draft) touched.current = false;
  }
  const write = (next: CalculatorDraft) => {
    mine.current = next;
    props.onDraft(next);
  };
  // The number has the room between the currency and the x. Known from the window,
  // so its size is right before anything was measured.
  const pill =
    (metalUnitWord(currency, getLocale()).length * 9 + 26) * Math.max(1, fontScale) +
    (metalOf(currency) ? 24 : 0) +
    (hasCurrencyChoice(currency, props.currencies) ? 20 : 0);
  const size = amountSize(text, Math.min(width, 640) - 40 - 28 - 20 - 28 - pill, fontScale);
  return (
    <View onLayout={props.onLayout}>
      <View style={[styles.labelLine, rowDir(isRTL)]}>
        <Text style={[props.asks ? styles.question : styles.label, textDir(isRTL)]}>
          {props.label}
        </Text>
        {props.end ? (
          <Text testID="amount-end" style={[styles.end, endDir(isRTL)]} numberOfLines={1}>
            {props.end}
          </Text>
        ) : null}
      </View>
      <View style={styles.amount}>
        <CurrencyPill
          code={currency}
          options={props.currencies}
          disabled={disabled}
          onOpen={props.onLeave}
          onChange={props.onCurrency}
        />
        <TextInput
          testID="amount"
          ref={props.inputRef}
          style={[
            styles.number,
            { fontSize: size, lineHeight: monoLineHeight(size, Math.ceil(size * 1.3)) },
          ]}
          value={text}
          selection={selection}
          onChangeText={(raw) => {
            touched.current = true;
            write(typedInto(text, raw));
          }}
          onSelectionChange={({ nativeEvent }) => {
            if (!touched.current) return;
            const current = props.getDraft();
            const next = selectShown(
              current,
              nativeEvent.selection.start,
              nativeEvent.selection.end,
            );
            if (
              next.selection.start !== current.selection.start ||
              next.selection.end !== current.selection.end
            )
              write(next);
          }}
          onPressIn={() => {
            touched.current = true;
            props.onFocus();
          }}
          onFocus={props.onFocus}
          onBlur={() => {
            touched.current = false;
          }}
          onKeyPress={() => {
            touched.current = true;
          }}
          showSoftInputOnFocus={false}
          inputMode="none"
          autoCorrect={false}
          spellCheck={false}
          autoCapitalize="none"
          editable={!disabled}
          placeholder="0"
          placeholderTextColor={colors.textMuted}
          cursorColor={colors.textEmphasis}
          accessibilityLabel={props.label}
          returnKeyType="next"
          onSubmitEditing={props.onNext}
          submitBehavior="submit"
        />
        <Pressable
          testID="clear-amount"
          accessibilityRole="button"
          accessibilityLabel={editText("clearAmount")}
          accessibilityState={{ disabled: !!disabled || !text }}
          disabled={disabled || !text}
          hitSlop={8}
          onPress={() => {
            props.onDraft(calculatorDraft());
            props.onFocus();
          }}
          // Its place stays, so the number doesn't jump when the field is empty.
          style={({ pressed }) => [
            styles.clear,
            pressed && styles.pressed,
            !text && styles.invisible,
          ]}
        >
          <Ionicons name="close" size={15} color={colors.textDefault} />
        </Pressable>
      </View>
    </View>
  );
}

// Received is always left and gave always right, as on every page. The order inside
// a tile is the same in every language too.
const sides: readonly { side: Side; sign: IconName }[] = [
  { side: "received", sign: "arrow-down-outline" },
  { side: "gave", sign: "arrow-up-outline" },
];

export function SideTiles({
  value,
  onChange,
  locked,
  disabled,
}: {
  value: Side;
  onChange: (side: Side) => void;
  /** The other side can't be chosen on this tally. */
  locked?: boolean;
  disabled?: boolean;
}) {
  return (
    <View style={styles.sides} accessibilityRole="radiogroup" accessibilityLabel={editText("side")}>
      {sides.map(({ side, sign }) => {
        const chosen = side === value;
        const off = !!locked && !chosen;
        const ink = !chosen
          ? colors.textSubtle
          : side === "gave"
            ? colors.payStrong
            : colors.entryActionReceivedText;
        return (
          <Pressable
            key={side}
            testID={`side-${side}`}
            accessibilityRole="radio"
            accessibilityLabel={sideText(side)}
            accessibilityHint={off ? editText("lockSide") : undefined}
            accessibilityState={{ checked: chosen, disabled: !!disabled || off }}
            disabled={disabled || off}
            onPress={() => {
              if (!chosen) onChange(side);
            }}
            style={({ pressed }) => [
              styles.side,
              chosen
                ? {
                    borderWidth: 2,
                    padding: 7,
                    borderColor: ink,
                    backgroundColor: side === "gave" ? colors.payBg : colors.entryActionReceived,
                  }
                : pressed && styles.pressed,
              off && styles.off,
            ]}
          >
            <View
              style={[
                styles.well,
                chosen && {
                  backgroundColor:
                    side === "gave" ? colors.payCoin : colors.entryActionReceivedCoin,
                },
              ]}
            >
              <Ionicons name={sign} size={15} color={ink} />
            </View>
            <Text style={[styles.sideText, { color: ink }]}>{sideText(side)}</Text>
            {/* The same width without the check: the word doesn't move. */}
            <View style={styles.check}>
              {chosen ? <Ionicons name="checkmark-circle" size={18} color={ink} /> : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

export function NoteBox({
  inputRef,
  value,
  onChange,
  was,
  disabled,
  onFocus,
  onBlur,
  accessoryId,
  onLayout,
}: {
  inputRef: Ref<TextInputInstance>;
  value: string;
  onChange: (text: string) => void;
  was: string | null;
  disabled?: boolean;
  onFocus: () => void;
  onBlur: () => void;
  accessoryId?: string;
  onLayout?: (event: LayoutChangeEvent) => void;
}) {
  const isRTL = useIsRTL();
  const { fontScale } = useWindowDimensions();
  const line = sansLineHeight(15, 24) * Math.max(1, fontScale);
  return (
    <View style={styles.box} onLayout={onLayout}>
      <View style={[styles.boxTop, rowDir(isRTL)]}>
        <Text style={[styles.boxLabel, textDir(isRTL)]}>{editText("note")}</Text>
        {was ? (
          <Text style={[styles.end, endDir(isRTL)]} numberOfLines={1}>
            {was}
          </Text>
        ) : null}
      </View>
      <TextInput
        testID="note"
        ref={inputRef}
        style={[
          styles.note,
          textDir(isRTL),
          // iOS keeps one height, so UIKit can bring the cursor into view.
          Platform.OS === "ios"
            ? { height: Math.ceil(line * 2) + 4 }
            : { minHeight: Math.ceil(line) + 4, maxHeight: Math.ceil(line * 5) + 4 },
        ]}
        value={value}
        onChangeText={onChange}
        onFocus={onFocus}
        onBlur={onBlur}
        editable={!disabled}
        multiline
        scrollEnabled
        maxLength={ENTRY_NOTE_MAX_LENGTH}
        inputAccessoryViewID={accessoryId}
        accessibilityLabel={editText("note")}
        submitBehavior="newline"
      />
    </View>
  );
}

export type SaveLine = { text: string; strong?: boolean };

/** What Save will do, or why it didn't work. Two lines always fit. */
export function LineAboveSave({
  lines,
  problem,
}: {
  lines: readonly SaveLine[];
  problem?: string | null;
}) {
  const isRTL = useIsRTL();
  const { fontScale } = useWindowDimensions();
  return (
    <View
      testID="line-above-save"
      accessibilityLiveRegion="polite"
      style={[styles.saveLine, { minHeight: saveLineHeight(fontScale) }]}
    >
      {problem ? (
        <View style={[styles.problem, rowDir(isRTL)]}>
          <Ionicons name="alert-circle-outline" size={18} color={colors.textEmphasis} />
          <Text style={[styles.problemText, textDir(isRTL)]}>{problem}</Text>
        </View>
      ) : (
        lines.map(({ text, strong }) => (
          <Text key={text} style={[styles.saveText, strong && styles.strong]}>
            {text}
          </Text>
        ))
      )}
    </View>
  );
}

/** A row that opens the rest of the form. */
export function MoreRow({
  open,
  onPress,
  disabled,
}: {
  open: boolean;
  onPress: () => void;
  disabled?: boolean;
}) {
  const isRTL = useIsRTL();
  const label = t(open ? "entry.more.hide" : "entry.more.show");
  return (
    <Pressable
      testID="more"
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded: open, disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.more, rowDir(isRTL), pressed && styles.dim]}
    >
      <Text style={styles.moreText}>{label}</Text>
      <Ionicons name={open ? "chevron-up" : "chevron-down"} size={16} color={colors.textSubtle} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  dim: { opacity: 0.5 },
  off: { opacity: 0.45 },
  invisible: { opacity: 0 },
  pressed: { backgroundColor: colors.bgMuted },
  header: {
    minHeight: FORM_HEADER,
    alignItems: "center",
    paddingHorizontal: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderDefault,
    backgroundColor: colors.bgDefault,
  },
  headerSide: {
    width: TOUCH_MIN,
    height: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: {
    ...typography.title,
    flex: 1,
    minWidth: 0,
    textAlign: "center",
    color: colors.textEmphasis,
  },
  label: {
    fontFamily: fonts.sansRegular,
    fontSize: 13,
    lineHeight: sansLineHeight(13, 20),
    color: colors.textSubtle,
  },
  question: {
    fontFamily: fonts.sansSemi,
    fontSize: 14,
    lineHeight: sansLineHeight(14, 22),
    color: colors.textEmphasis,
    flexShrink: 1,
  },
  customer: { minHeight: TOUCH_MIN, alignItems: "center", gap: space.md },
  name: {
    fontFamily: fonts.sansBold,
    fontSize: 15,
    lineHeight: sansLineHeight(15, 22),
    color: colors.textEmphasis,
  },
  wasName: { ...typography.hint, color: colors.textSubtle },
  lineButton: {
    minHeight: TOUCH_MIN,
    minWidth: TOUCH_MIN,
    justifyContent: "center",
    alignItems: "flex-end",
  },
  lineButtonText: {
    fontFamily: fonts.sansSemi,
    fontSize: 14,
    lineHeight: sansLineHeight(14, 22),
    color: colors.textEmphasis,
    textDecorationLine: "underline",
    flexShrink: 1,
  },
  notice: { alignItems: "center", gap: space.sm },
  noticeText: { ...typography.bodySm, flex: 1, minWidth: 0, color: colors.textSubtle },
  labelLine: {
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    marginBottom: 6,
  },
  end: { ...typography.hint, flex: 1, minWidth: 0, color: colors.textSubtle },
  amount: {
    flexDirection: "row",
    direction: "ltr",
    alignItems: "center",
    gap: 10,
    minHeight: AMOUNT_HEIGHT,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: colors.textEmphasis,
    borderRadius: radius.md,
    backgroundColor: colors.bgDefault,
  },
  pill: {
    flexDirection: "row",
    direction: "ltr",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 34,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.pill,
  },
  pillText: {
    fontFamily: fonts.sansSemi,
    fontSize: 13,
    lineHeight: sansLineHeight(13, 20),
    color: colors.textEmphasis,
  },
  number: {
    flex: 1,
    minWidth: 0,
    minHeight: AMOUNT_HEIGHT - 2,
    paddingVertical: 0,
    paddingHorizontal: 0,
    fontFamily: fonts.monoBold,
    color: colors.textEmphasis,
    textAlign: "right",
    textAlignVertical: "center",
    writingDirection: "ltr",
  },
  clear: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.bgSubtle,
  },
  sides: { flexDirection: "row", direction: "ltr", gap: 10 },
  side: {
    flex: 1,
    minWidth: 0,
    minHeight: FORM_SIDE_HEIGHT,
    flexDirection: "row",
    direction: "ltr",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    padding: 8,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    backgroundColor: colors.bgDefault,
  },
  well: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.bgSubtle,
  },
  sideText: { ...typography.labelBold, flexShrink: 1, minWidth: 0, textAlign: "center" },
  check: { width: 18, alignItems: "center" },
  box: {
    minHeight: 76,
    paddingVertical: space.sm,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    backgroundColor: colors.bgDefault,
  },
  boxTop: { alignItems: "center", gap: space.sm },
  boxLabel: { ...typography.hint, color: colors.textSubtle },
  note: {
    fontFamily: fonts.sansRegular,
    fontSize: 15,
    lineHeight: sansLineHeight(15, 24),
    color: colors.textEmphasis,
    textAlignVertical: "top",
    paddingTop: 0,
    paddingBottom: 2,
    paddingHorizontal: 0,
  },
  saveLine: { alignItems: "center", justifyContent: "center" },
  saveText: { ...typography.bodySm, textAlign: "center", color: colors.textDefault },
  strong: { fontFamily: fonts.sansSemi, color: colors.textEmphasis },
  problem: { alignItems: "center", gap: space.sm, alignSelf: "stretch" },
  problemText: {
    ...typography.bodySm,
    fontFamily: fonts.sansMedium,
    flex: 1,
    minWidth: 0,
    color: colors.textEmphasis,
  },
  more: { minHeight: TOUCH_MIN, alignItems: "center", justifyContent: "center", gap: 6 },
  moreText: { ...typography.bodySm, fontFamily: fonts.sansMedium, color: colors.textSubtle },
});
