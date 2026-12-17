import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text } from "react-native";
import { billBookCopy } from "../lib/bill-book-copy";
import { colors } from "../lib/colors";
import { rowDir, useIsRTL } from "../lib/direction";
import { getLocale } from "../lib/i18n";
import { icon, lift, radius, space, typography } from "../lib/tokens";

const HEIGHT = 52;
/** Space occupied above the dock or safe area, before list and toast margins. */
export const NEW_BILL_CLEARANCE = HEIGHT + space.md;

export function NewBillButton({
  onPress,
  bottomClearance = 0,
}: {
  onPress: () => void;
  bottomClearance?: number;
}) {
  const row = rowDir(useIsRTL());
  const label = billBookCopy[getLocale()].create;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        row,
        { bottom: bottomClearance + space.md },
        pressed && s.pressed,
      ]}
    >
      <Ionicons name="add" size={icon.row} color={colors.textInverted} />
      <Text style={s.label} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.7}>
        {label}
      </Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  button: {
    ...lift,
    position: "absolute",
    right: space.lg,
    height: HEIGHT,
    maxWidth: "90%",
    borderRadius: radius.pill,
    backgroundColor: colors.actionPrimary,
    paddingHorizontal: space.xl,
    gap: space.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  label: { ...typography.labelBold, flexShrink: 1, color: colors.textInverted },
  pressed: { opacity: 0.85 },
});
