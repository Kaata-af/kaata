import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, View, type ViewInstance } from "react-native";
import { colors } from "../../lib/colors";
import { rowDir, textDir } from "../../lib/direction";
import { usePrimary } from "../../lib/primary-theme";
import { icon as iconSize, typography } from "../../lib/tokens";

/** How a control looks that can't be used now. Its words stay readable. */
export const DIMMED = 0.45;

/** One answer in a list of which exactly one is true. */
export function ChoiceMark(props: {
  label: string;
  hint?: string | null;
  checked: boolean;
  /** Why it can't be chosen. Stands in the hint's place. */
  reason?: string | null;
  disabled?: boolean;
  onPress: () => void;
  /** Space before the words: own roles and access choices are indented. */
  indent?: number;
  compact?: boolean;
  /** A screen reader starts here when the list opens. */
  takeFocus?: boolean;
  isRTL: boolean;
}) {
  const primary = usePrimary();
  const row = useRef<ViewInstance>(null);
  const first = useRef(props.takeFocus);
  useEffect(() => {
    if (first.current && row.current)
      AccessibilityInfo.sendAccessibilityEvent(row.current, "focus");
  }, []);
  const { isRTL, checked, reason } = props;
  const off = !!props.disabled || !!reason;
  const hint = reason ?? props.hint;
  const start = 20 + (props.indent ?? 0);
  return (
    <Pressable
      ref={row}
      onPress={off ? undefined : props.onPress}
      disabled={off}
      accessibilityRole="radio"
      accessibilityLabel={props.label}
      accessibilityHint={hint ?? undefined}
      accessibilityState={{ checked, disabled: off }}
      style={({ pressed }) => [
        styles.row,
        props.compact && styles.compact,
        rowDir(isRTL),
        isRTL ? { paddingRight: start } : { paddingLeft: start },
        pressed && !off && { backgroundColor: colors.bgMuted },
      ]}
    >
      <View style={styles.text}>
        <Text style={[styles.label, textDir(isRTL)]}>{props.label}</Text>
        {hint ? <Text style={[styles.hint, textDir(isRTL)]}>{hint}</Text> : null}
      </View>
      <Ionicons
        name={checked ? "checkmark-circle" : "ellipse-outline"}
        size={iconSize.row}
        color={checked ? primary.color : colors.borderEmphasis}
        style={off && { opacity: DIMMED }}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 60, alignItems: "center", gap: 12, paddingVertical: 9, paddingHorizontal: 20 },
  compact: { minHeight: 52 },
  text: { flex: 1, minWidth: 0 },
  label: { ...typography.labelBold, color: colors.textDefault },
  hint: { ...typography.bodySm, color: colors.textSubtle, marginTop: 1 },
});
