import { forwardRef, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Keyboard,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type TextInputInstance,
  type TextInputProps,
} from "react-native";
import { calculatorFieldValue, decimalCommas, withoutCommas } from "../lib/calculator-field";
import {
  calculatorDraft,
  rememberCalculation,
  selectCalculation,
  type CalculatorDraft,
  type CalculatorRecord,
} from "../lib/calculator-input";
import { colors } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale, t } from "../lib/i18n";
import { say } from "../lib/stock-text";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { EntryCalculator } from "./EntryCalculator";
import { EntrySaveBar, useCalculatorSave } from "./EntrySaveBar";
import { ProtectedModal } from "./ProtectedModal";
import { ScreenHeader } from "./SettingsScreen";
import { SheetBackdrop } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";

export type CalculatorTextInputProps = TextInputProps & {
  calculatorPrecision?: number;
  /** What must stay in reach while the number pad covers the form: a price's currency. */
  calculatorAccessory?: ReactNode;
};

type Edit = { id: object; original: string; precision: number; draft: CalculatorDraft };

function startDraft(value: string, precision: number, selectAll?: boolean) {
  const draft = calculatorDraft(precision > 2 ? decimalCommas(value) : value);
  return selectAll ? selectCalculation(draft, 0, draft.expression.length) : draft;
}

export const CalculatorTextInput = forwardRef<TextInputInstance, CalculatorTextInputProps>(
  function CalculatorTextInput(
    {
      calculatorPrecision = 2,
      calculatorAccessory,
      onChangeText,
      value,
      defaultValue,
      onFocus,
      onPress,
      ...props
    },
    ref,
  ) {
    const [uncontrolled, setUncontrolled] = useState(defaultValue ?? "");
    const [edit, setEdit] = useState<Edit | null>(null);
    const [saveValue, setSaveValue] = useState<string | null>(null);
    const active = useRef<Edit | null>(null);
    const mounted = useRef(false);
    const formSave = useCalculatorSave();
    const shown = value ?? uncontrolled;
    const disabled = props.editable === false || props.readOnly === true;
    const field = useRef({
      disabled,
      shown,
      calculatorPrecision,
      maxLength: props.maxLength,
      onChangeText,
      value,
    });
    field.current = {
      disabled,
      shown,
      calculatorPrecision,
      maxLength: props.maxLength,
      onChangeText,
      value,
    };

    function close() {
      // A tap can focus the field after open() dismissed the previous keyboard.
      // Blur it before Android returns focus to the underlying form.
      Keyboard.dismiss();
      active.current = null;
      setEdit(null);
    }

    const follows = !!calculatorAccessory;
    useEffect(() => {
      const current = active.current;
      if (!current) return;
      if (disabled || current.precision !== calculatorPrecision) return close();
      if (current.original === shown) return;
      if (!follows) return close();
      // The switcher in the number pad can change what stands in the field, because a
      // price is never converted. What is being typed stays, and the pad stays open.
      const before = startDraft(current.original, current.precision).expression;
      const next = {
        ...current,
        original: shown,
        draft:
          current.draft.expression === before
            ? startDraft(shown, current.precision, props.selectTextOnFocus)
            : current.draft,
      };
      active.current = next;
      setEdit(next);
    }, [calculatorPrecision, disabled, follows, props.selectTextOnFocus, shown]);
    useEffect(() => {
      mounted.current = true;
      return () => {
        mounted.current = false;
        active.current = null;
      };
    }, []);
    useEffect(() => {
      if (saveValue === null) return;
      setSaveValue(null);
      // Controlled inputs can reject a change. Save only after the owning
      // form actually reflects the accepted number, never its previous value.
      if (formSave && !disabled && shown === saveValue)
        formSave.request(
          () =>
            mounted.current &&
            !field.current.disabled &&
            field.current.shown === saveValue &&
            !active.current,
        );
    }, [disabled, formSave, saveValue, shown]);

    function open() {
      if (disabled || active.current) return;
      const next = {
        id: {},
        original: shown,
        precision: calculatorPrecision,
        draft: startDraft(shown, calculatorPrecision, props.selectTextOnFocus),
      };
      active.current = next;
      Keyboard.dismiss();
      setEdit(next);
    }

    return (
      <>
        <TextInput
          {...props}
          ref={ref}
          style={[props.style, s.number]}
          value={shown}
          inputMode="none"
          showSoftInputOnFocus={false}
          caretHidden
          // A swipe that starts on a number belongs to the page. Only a finger that is
          // lifted without moving away opens the number pad.
          rejectResponderTermination={false}
          accessibilityHint={props.accessibilityHint ?? t("calculator.open")}
          onFocus={(event) => {
            onFocus?.(event);
            open();
          }}
          onPress={(event) => {
            onPress?.(event);
            open();
          }}
        />
        {edit &&
          !disabled &&
          (follows || edit.original === shown) &&
          edit.precision === calculatorPrecision && (
            <NumberCalculator
              accessory={calculatorAccessory}
              label={props.accessibilityLabel ?? props.placeholder ?? t("calculator.title")}
              edit={edit}
              maxLength={props.maxLength}
              close={() => {
                if (active.current?.id === edit.id) close();
              }}
              getDraft={() => active.current?.draft ?? edit.draft}
              update={(draft) => {
                if (active.current?.id !== edit.id) return;
                const next = { ...active.current, draft };
                active.current = next;
                setEdit(next);
              }}
              apply={(saveForm) => {
                const current = active.current;
                const latest = field.current;
                if (
                  !current ||
                  current.id !== edit.id ||
                  latest.disabled ||
                  current.original !== latest.shown ||
                  current.precision !== latest.calculatorPrecision
                )
                  return;
                const result = calculatorFieldValue(
                  current.draft.expression,
                  latest.calculatorPrecision,
                  latest.maxLength,
                );
                if (!result) return;
                close();
                if (saveForm && formSave) setSaveValue(result.value);
                if (result.value === latest.shown) return;
                if (latest.value === undefined) setUncontrolled(result.value);
                latest.onChangeText?.(result.value);
              }}
              saveLabel={formSave?.label}
              saving={formSave?.loading}
            />
          )}
      </>
    );
  },
);

function NumberCalculator({
  label,
  accessory,
  edit,
  maxLength,
  close,
  getDraft,
  update,
  apply,
  saveLabel,
  saving,
}: {
  label: string;
  accessory?: ReactNode;
  edit: Edit;
  maxLength?: number;
  close: () => void;
  getDraft: () => CalculatorDraft;
  update: (draft: CalculatorDraft) => void;
  apply: (saveForm: boolean) => void;
  saveLabel?: string;
  saving?: boolean;
}) {
  const rtl = useIsRTL();
  const { height } = useWindowDimensions();
  const [history, setHistory] = useState<CalculatorRecord[]>([]);
  const [saveBarHeight, setSaveBarHeight] = useState<number>();
  const selectionIntent = useRef(false);
  const { draft, precision } = edit;
  const result = calculatorFieldValue(draft.expression, precision, maxLength);
  const number = result ? undefined : withoutCommas(draft.expression);
  return (
    <ProtectedModal visible transparent statusBarTranslucent onRequestClose={close}>
      <SheetBackdrop onDismiss={close} />
      <View style={s.dock} pointerEvents="box-none">
        <SheetSurface maxHeightRatio={0.9} style={s.surface} accessibilityViewIsModal>
          <ScreenHeader
            title={label}
            onBack={close}
            isRTL={rtl}
            backLabel={t("calculator.close")}
          />
          <View style={[s.display, rowDir(rtl), accessory != null && s.beside]}>
            <View style={s.grow}>
              <TextInput
                accessibilityLabel={t("calculator.expression")}
                testID="number-calculator-expression"
                value={draft.expression}
                selection={draft.selection}
                inputMode="none"
                showSoftInputOnFocus={false}
                autoCorrect={false}
                spellCheck={false}
                autoCapitalize="none"
                onChangeText={(raw) => {
                  selectionIntent.current = true;
                  update(calculatorDraft(precision > 2 ? decimalCommas(raw) : raw));
                }}
                onSelectionChange={({ nativeEvent: { selection } }) => {
                  if (!selectionIntent.current) return;
                  const current = getDraft();
                  if (
                    selection.start !== current.selection.start ||
                    selection.end !== current.selection.end
                  )
                    update(selectCalculation(current, selection.start, selection.end));
                }}
                onPressIn={() => {
                  selectionIntent.current = true;
                }}
                onKeyPress={() => {
                  selectionIntent.current = true;
                }}
                onBlur={() => {
                  selectionIntent.current = false;
                }}
                onSubmitEditing={() => apply(false)}
                placeholder="0"
                placeholderTextColor={colors.textSubtle}
                style={s.expression}
              />
              {draft.expression !== "" && (
                <Text style={[s.result, textDir(rtl)]} accessibilityLiveRegion="polite">
                  {result
                    ? `${result.rounded ? "≈" : "="} ${result.value}`
                    : number
                      ? say(getLocale(), "withoutComma", { number })
                      : t("calculator.invalid")}
                </Text>
              )}
            </View>
            {accessory}
          </View>
          <EntrySaveBar
            onLayout={(event) => {
              const { height } = event.nativeEvent.layout;
              if (height > 0) setSaveBarHeight(height);
            }}
            action={{
              label: saveLabel ?? t("common.done"),
              disabled: !result,
              loading: saving,
              onPress: () => apply(!!saveLabel),
            }}
          />
          <EntryCalculator
            draft={draft}
            getDraft={getDraft}
            onChange={(draft) => {
              selectionIntent.current = false;
              update(draft);
            }}
            history={history}
            onRecord={(record) => setHistory((current) => rememberCalculation(current, record))}
            onClearHistory={() => setHistory([])}
            onNext={() => apply(false)}
            nextLabel={t("calculator.useAmount")}
            nextDisabled={!result}
            precision={precision}
            availableHeight={height * 0.9}
            footerHeight={saveBarHeight}
          />
        </SheetSurface>
      </View>
    </ProtectedModal>
  );
}

const s = StyleSheet.create({
  // A number starts at the left in every language, also in an empty field.
  number: { writingDirection: "ltr", textAlign: "left" },
  dock: { flex: 1, justifyContent: "flex-end" },
  surface: {
    backgroundColor: colors.bgDefault,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
  },
  display: {
    alignItems: "flex-start",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingBottom: space.md,
  },
  beside: { paddingTop: space.md },
  grow: { flex: 1, minWidth: 0 },
  expression: {
    ...typography.numRow,
    minHeight: TOUCH_MIN,
    writingDirection: "ltr",
    textAlign: "right",
    color: colors.textEmphasis,
  },
  result: { ...typography.bodySm, color: colors.textSubtle },
});
