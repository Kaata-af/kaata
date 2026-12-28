import type { TextInputInstance } from "react-native";
import { forwardRef, type ReactNode, useEffect, useRef } from "react";
import { Animated, StyleSheet, Text, TextInput, type TextInputProps, View } from "react-native";
import { colors } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { fonts } from "../lib/fonts";
import { SETTINGS_DISABLED_OPACITY } from "../lib/design-tokens";
import { space, TOUCH_MIN } from "../lib/tokens";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { CalculatorTextInput } from "./CalculatorTextInput";

export { CalculatorTextInput } from "./CalculatorTextInput";

// Reusable form field that handles validation errors visibly — red border
// on the input, a small inline error message below it, and a brief shake
// animation when the error first appears. Replaces the previous pattern of
// firing a toast for field errors, which often went unseen because the
// soft keyboard covered the toast viewport.
//
// Pattern: parent component owns the error state (useState<string | null>),
// clears it on input change or before re-validating, and sets it on submit
// when validation fails. The shake fires automatically the first frame
// `error` flips from null/empty to a non-empty string.

export type FormFieldProps = TextInputProps & {
  label?: string;
  required?: boolean;
  error?: string | null;
  /** Brief guidance under the input. A validation error takes its place. */
  hint?: string;
  /**
   * A control inside the input's RIGHT edge (a password's show/hide), with room
   * kept for it. Physical right on purpose: the only fields that carry one are
   * LTR in both languages (see LTR_INPUT).
   */
  accessory?: ReactNode;
  /** A separate control aligned with the input below the field label. */
  trailing?: ReactNode;
  /** Decimal fields use two places unless their quantity or rate specifies another precision. */
  calculatorPrecision?: number;
  /** Beside the number while its pad is open, such as the currency of a price. */
  calculatorAccessory?: ReactNode;
};

/**
 * Style for a field whose content is Latin by nature in either language: an
 * email address, a username, a password, an emailed code. Pass it as `style`
 * (FormField preserves the caller's layout styles), so a Dari UI does not mirror
 * what was typed or right-align the caret.
 */
export const LTR_INPUT = { writingDirection: "ltr", textAlign: "left" } as const;

export const FormField = forwardRef<TextInputInstance, FormFieldProps>(function FormField(
  {
    label,
    required,
    error,
    hint,
    style,
    onChangeText,
    value,
    accessory,
    trailing,
    calculatorPrecision,
    calculatorAccessory,
    ...inputProps
  },
  ref,
) {
  const isRTL = useIsRTL();
  const reducedMotion = useSheetMotionPreference();
  const hasError = Boolean(error && error.length > 0);
  const disabled = inputProps.editable === false || inputProps.readOnly === true;
  const decimalInput =
    !inputProps.multiline &&
    (inputProps.inputMode === "decimal" || inputProps.keyboardType === "decimal-pad");
  const numeric = !inputProps.multiline && (decimalInput || calculatorPrecision !== undefined);
  const Input = numeric ? CalculatorTextInput : TextInput;

  // One-shot shake — runs on the rising edge of hasError. We track the
  // previous value with a ref so we only animate when error transitions
  // from "absent" to "present", not on every render that keeps the same
  // error string.
  const shake = useRef(new Animated.Value(0)).current;
  const prevHasError = useRef(hasError);
  useEffect(() => {
    let animation: Animated.CompositeAnimation | undefined;
    shake.setValue(0);
    if (!reducedMotion && hasError && !prevHasError.current) {
      animation = Animated.sequence([
        Animated.timing(shake, { toValue: -8, duration: 50, useNativeDriver: true }),
        Animated.timing(shake, { toValue: 8, duration: 60, useNativeDriver: true }),
        Animated.timing(shake, { toValue: -5, duration: 60, useNativeDriver: true }),
        Animated.timing(shake, { toValue: 5, duration: 60, useNativeDriver: true }),
        Animated.timing(shake, { toValue: 0, duration: 50, useNativeDriver: true }),
      ]);
      animation.start();
    }
    prevHasError.current = hasError;
    return () => {
      animation?.stop();
    };
  }, [hasError, shake, reducedMotion]);

  const input = (
    <Animated.View
      style={[trailing ? styles.inputArea : null, { transform: [{ translateX: shake }] }]}
    >
      <Input
        ref={ref}
        value={value}
        onChangeText={onChangeText}
        placeholderTextColor={colors.textMuted}
        // Associate the visible label with the input — without this,
        // TalkBack announces only the placeholder, which disappears as
        // soon as the user types. Callers can still override via
        // inputProps.
        accessibilityLabel={label}
        accessibilityHint={hasError ? undefined : hint}
        {...inputProps}
        {...(numeric && { calculatorPrecision, calculatorAccessory })}
        accessibilityState={{ ...inputProps.accessibilityState, disabled }}
        style={[
          styles.input,
          decimalInput && styles.decimalInput,
          textDir(isRTL),
          hasError && styles.inputError,
          accessory ? styles.inputWithAccessory : null,
          style,
          disabled && styles.inputDisabled,
        ]}
      />
      {accessory ? (
        // Fabric must keep the same native parent when busy modes change pointer events.
        <View
          collapsable={false}
          style={[styles.accessory, disabled && styles.accessoryDisabled]}
          pointerEvents={disabled ? "none" : "auto"}
          accessibilityElementsHidden={disabled}
          importantForAccessibility={disabled ? "no-hide-descendants" : "auto"}
        >
          {accessory}
        </View>
      ) : null}
    </Animated.View>
  );

  return (
    <View style={styles.field}>
      {label ? (
        <Text style={[styles.label, textDir(isRTL), disabled && styles.labelDisabled]}>
          {label}
          {required ? (
            <Text style={[styles.required, disabled && styles.labelDisabled]}> *</Text>
          ) : null}
        </Text>
      ) : null}
      <View style={trailing ? [styles.inputRow, rowDir(isRTL)] : undefined}>
        {input}
        {trailing ? <View style={styles.trailing}>{trailing}</View> : null}
      </View>
      {hasError ? (
        <Text style={[styles.errorText, textDir(isRTL)]} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : hint ? (
        <Text style={[styles.hint, textDir(isRTL)]}>{hint}</Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  field: { marginBottom: 20 },
  inputRow: { alignItems: "center", gap: space.md },
  inputArea: { flex: 1, minWidth: 0 },
  trailing: { flexShrink: 1, maxWidth: "55%" },
  label: {
    fontSize: 13,
    fontFamily: fonts.sansMedium,
    color: colors.textDefault,
    marginBottom: 8,
  },
  required: { color: colors.danger },
  labelDisabled: { color: colors.textMuted },
  input: {
    minHeight: TOUCH_MIN,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: 8,
    paddingHorizontal: 14,
    fontSize: 15,
    fontFamily: fonts.sansRegular,
    color: colors.textEmphasis,
    backgroundColor: colors.bgDefault,
  },
  decimalInput: { paddingVertical: space.xs, textAlignVertical: "center" },
  // Room for the accessory's 44px target at the right edge.
  inputWithAccessory: { paddingRight: 48 },
  inputDisabled: {
    color: colors.textMuted,
    backgroundColor: colors.bgMuted,
    borderColor: colors.borderSubtle,
  },
  accessoryDisabled: { opacity: SETTINGS_DISABLED_OPACITY },
  accessory: {
    position: "absolute",
    top: 0,
    bottom: 0,
    right: 0,
    justifyContent: "center",
  },
  inputError: {
    borderColor: colors.danger,
    // Subtle red wash so the border isn't doing all the work. Same chroma
    // as the chip pastels — fits the design system.
    backgroundColor: "rgba(220, 38, 38, 0.04)",
  },
  hint: { fontSize: 13, fontFamily: fonts.sansRegular, color: colors.textSubtle, marginTop: 6 },
  errorText: {
    fontSize: 12,
    fontFamily: fonts.sansMedium,
    color: colors.danger,
    marginTop: 6,
  },
});
