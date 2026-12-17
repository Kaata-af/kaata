import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { proCopy } from "../lib/pro-copy";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";

export function GoldFeatureButton({
  icon,
  label,
  onPress,
  disabled,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const rtl = useIsRTL();
  const copy = proCopy();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label + " · " + copy.title}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [s.button, rowDir(rtl), (pressed || disabled) && s.dim]}
    >
      <Ionicons name={icon} color={colors.gold} size={19} />
      <Text style={[s.label, textDir(rtl)]}>{label}</Text>
      <View style={[s.badge, rowDir(rtl)]}>
        <Ionicons name="sparkles" color={colors.gold} size={13} />
        <Text style={[s.gold, textDir(rtl)]}>{copy.gold}</Text>
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  button: {
    minHeight: TOUCH_MIN,
    alignItems: "center",
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    gap: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.gold + "55",
    backgroundColor: colors.gold + "0B",
  },
  label: { ...typography.labelBold, color: colors.gold, flex: 1 },
  badge: {
    alignItems: "center",
    gap: space.xs,
    paddingVertical: space.xs,
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.gold + "19",
  },
  gold: { ...typography.caption, color: colors.gold },
  dim: { opacity: 0.55 },
});
