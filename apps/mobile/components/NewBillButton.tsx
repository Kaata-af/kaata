import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text } from "react-native";
import { billBookCopy } from "../lib/bill-book-copy";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { rowDir, useIsRTL } from "../lib/direction";
import { getLocale } from "../lib/i18n";
import { icon, lift, radius, space, typography } from "../lib/tokens";

const HEIGHT = 52;
/** Space occupied above the dock or safe area, before list and toast margins. */
export const FLOATING_ADD_CLEARANCE = HEIGHT + space.md;
export const NEW_BILL_CLEARANCE = FLOATING_ADD_CLEARANCE;

type FloatingAddProps = {
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  bottomClearance?: number;
  testID?: string;
  disabled?: boolean;
  iconName?: "add" | "search-outline" | "lock-closed-outline";
};

export function NewBillButton(props: Pick<FloatingAddProps, "onPress" | "bottomClearance">) {
  return <FloatingAddButton {...props} label={billBookCopy[getLocale()].create} />;
}

export function FloatingAddButton({
  label,
  accessibilityLabel = label,
  onPress,
  bottomClearance = 0,
  testID,
  disabled = false,
  iconName = "add",
}: FloatingAddProps) {
  const primary = usePrimary();
  const rtl = useIsRTL();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      disabled={disabled}
      accessibilityState={{ disabled }}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        primary.fill,
        rowDir(rtl),
        { bottom: bottomClearance + space.md },
        disabled ? s.disabled : pressed && s.pressed,
      ]}
    >
      <Ionicons name={iconName} size={icon.row} color={colors.textInverted} />
      <Text
        style={rtl ? s.label : [s.label, s.ltrLabel]}
        numberOfLines={1}
        adjustsFontSizeToFit
        maxFontSizeMultiplier={1.7}
      >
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
    paddingHorizontal: space.xl,
    gap: space.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  label: { ...typography.labelBold, flexShrink: 1, color: colors.textInverted },
  // The English glyphs sit high inside Vazirmatn's centered line box.
  ltrLabel: { transform: [{ translateY: 1.5 }] },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.85 },
});
