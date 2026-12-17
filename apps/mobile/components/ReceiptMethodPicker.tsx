import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale } from "../lib/i18n";
import { receiptMethodCopy, receiptMethods, type ReceiptMethod } from "../lib/receipt-method";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";

export function ReceiptMethodPicker({
  value,
  onChange,
  disabled,
  transaction,
}: {
  value: ReceiptMethod | null;
  onChange: (method: ReceiptMethod | null) => void;
  disabled: boolean;
  /** Existing transaction methods can be corrected, never silently erased. */
  transaction?: { label: string; hint: string };
}) {
  const rtl = useIsRTL();
  const c = receiptMethodCopy[getLocale()];
  return (
    <View style={styles.field}>
      <Text style={[styles.label, textDir(rtl)]}>{transaction?.label ?? c.label}</Text>
      <View style={[styles.row, rowDir(rtl)]}>
        {receiptMethods.map((method) => {
          const selected = value === method;
          return (
            <Pressable
              key={method}
              disabled={disabled}
              onPress={() => onChange(selected && !transaction ? null : method)}
              accessibilityRole="button"
              accessibilityState={{ selected, disabled }}
              accessibilityLabel={c[method]}
              style={[
                styles.choice,
                rowDir(rtl),
                selected && (transaction ? styles.selectedMethod : styles.selected),
                disabled && styles.disabled,
              ]}
            >
              {selected && (
                <Ionicons
                  name="checkmark"
                  size={16}
                  color={transaction ? colors.textEmphasis : colors.collectText}
                />
              )}
              <Text style={[styles.text, selected && !transaction && styles.active]}>
                {c[method]}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={[styles.hint, textDir(rtl)]}>{transaction?.hint ?? c.hint}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: space.xs },
  label: { ...typography.label, color: colors.textDefault },
  row: { gap: space.sm },
  choice: {
    flex: 1,
    gap: space.xs,
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.xs,
    borderRadius: radius.sm,
    borderColor: colors.borderDefault,
    borderWidth: 1,
  },
  selected: { backgroundColor: colors.collectBg, borderColor: colors.collectStrong },
  selectedMethod: { backgroundColor: colors.bgMuted, borderColor: colors.textEmphasis },
  disabled: { opacity: 0.55 },
  text: { ...typography.body, color: colors.textDefault, textAlign: "center", flexShrink: 1 },
  active: { color: colors.collectText },
  hint: { ...typography.hint, color: colors.textSubtle },
});
