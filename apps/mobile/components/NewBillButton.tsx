import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { billBookCopy } from "../lib/bill-book-copy";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale } from "../lib/i18n";
import { icon, lift, radius, space, typography } from "../lib/tokens";

const HEIGHT = 52;
/** Space occupied above the dock or safe area, before list and toast margins. */
export const FLOATING_ADD_CLEARANCE = HEIGHT + space.md;
export const NEW_BILL_CLEARANCE = FLOATING_ADD_CLEARANCE;

type FloatingAddProps = {
  label: string;
  onPress: () => void;
  bottomClearance?: number;
  testID?: string;
  disabled?: boolean;
  iconName?: "add" | "search-outline";
};

export function NewBillButton(props: Pick<FloatingAddProps, "onPress" | "bottomClearance">) {
  return <FloatingAddButton {...props} label={billBookCopy[getLocale()].create} />;
}

export function FloatingAddButton({
  label,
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
      accessibilityLabel={label}
      disabled={disabled}
      accessibilityState={{ disabled }}
      onPress={onPress}
      style={({ pressed }) => [
        s.floating,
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

export function CustomerSearchButton({
  label,
  accessibilityLabel,
  canAdd,
  onPress,
  bottomClearance = 0,
  testID,
}: Pick<FloatingAddProps, "label" | "onPress" | "bottomClearance" | "testID"> & {
  accessibilityLabel: string;
  canAdd: boolean;
}) {
  const primary = usePrimary();
  const rtl = useIsRTL();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => [
        s.floating,
        s.searchButton,
        rowDir(rtl),
        { bottom: bottomClearance + space.md },
        pressed && s.pressed,
      ]}
    >
      <Ionicons
        name="search-outline"
        size={icon.row}
        color={colors.textSubtle}
        accessible={false}
      />
      <Text
        style={[s.searchLabel, textDir(rtl)]}
        numberOfLines={1}
        adjustsFontSizeToFit
        maxFontSizeMultiplier={1.7}
      >
        {label}
      </Text>
      {canAdd ? (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[s.customerTile, primary.fill]}
        >
          <View style={s.customerMark} />
        </View>
      ) : null}
    </Pressable>
  );
}

const s = StyleSheet.create({
  floating: {
    ...lift,
    position: "absolute",
    right: space.lg,
    height: HEIGHT,
    maxWidth: "90%",
    gap: space.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  button: { borderRadius: radius.pill, paddingHorizontal: space.xl },
  searchButton: {
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgDefault,
    paddingHorizontal: space.sm,
  },
  searchLabel: { ...typography.labelBold, flexShrink: 1, color: colors.textEmphasis },
  customerTile: {
    width: 42,
    height: 42,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
  },
  // The same outlined mark as the old Home button.
  customerMark: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: colors.textInverted,
  },
  label: { ...typography.labelBold, flexShrink: 1, color: colors.textInverted },
  // The English glyphs sit high inside Vazirmatn's centered line box.
  ltrLabel: { transform: [{ translateY: 1.5 }] },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.85 },
});
